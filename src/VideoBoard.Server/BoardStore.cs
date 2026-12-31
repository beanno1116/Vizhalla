using System.Security.Cryptography;
using System.Text.Json;
using VideoBoard.Core;

namespace VideoBoard.Server;

public sealed class BoardException(int status, params string[] errors) : Exception(string.Join(" ", errors))
{
    public int Status { get; } = status;
    public string[] Errors { get; } = errors;
}

public sealed record DeckSummary(string Id, string Name, int Slides, string? ScreenShape = null);

/// <summary>Keeps decks, screens, media and releases as plain files in one folder.</summary>
public sealed partial class BoardStore
{
    private readonly string _root;
    private readonly JsonSerializerOptions _json;
    private readonly SemaphoreSlim _writes = new(1, 1);

    private readonly string _timeZone;

    /// <param name="timeZone">The store's time zone, such as "America/New_York". Schedules follow it.</param>
    public BoardStore(string root, JsonSerializerOptions json, string timeZone)
    {
        _timeZone = timeZone;
        _root = root;
        _json = json;
        foreach (var folder in new[] { "decks", "screens", "releases", "media", "media-info", DeletedFolder })
            Directory.CreateDirectory(Path.Combine(root, folder));
        foreach (var leftover in Directory.GetFiles(Path.Combine(root, "media"), "*.upload"))
            File.Delete(leftover);
        ClearWork(TimeSpan.Zero);
    }

    public Task<Deck?> GetDeckAsync(string id) => ReadAsync<Deck>("decks", id);

    /// <summary>Changes whenever the saved deck changes. Null if there is no such deck.</summary>
    public async Task<string?> GetDeckTagAsync(string id)
    {
        if (!Ids.IsValid(id) || !File.Exists(PathFor("decks", id))) return null;
        await using var stream = OpenShared(PathFor("decks", id));
        return Convert.ToHexStringLower(await SHA256.HashDataAsync(stream));
    }

    /// <param name="expectedTag">
    /// The tag of the version being edited, or "*" when the deck must be new. The save is refused if
    /// someone else got there first. Null saves regardless.
    /// </param>
    public async Task<string> SaveDeckAsync(string id, Deck deck, string? expectedTag = null)
    {
        RequireId(id);
        if (DeckValidator.Validate(deck) is { Count: > 0 } errors) throw new BoardException(400, [.. errors]);
        string? tag = null;
        await LockedAsync(async () =>
        {
            if (expectedTag is not null)
            {
                var current = await GetDeckTagAsync(id);
                if (expectedTag == "*" ? current is not null : current != expectedTag)
                    throw new BoardException(412, current is null ? "This deck was deleted." : "Someone else changed this deck.");
            }
            await WriteAsync(PathFor("decks", id), deck);
            tag = await GetDeckTagAsync(id);
        });
        return tag!;
    }

    public async Task DeleteDeckAsync(string id)
    {
        RequireId(id);
        await LockedAsync(async () =>
        {
            var users = (await ListScreensAsync()).Where(s => s.DeckIds().Contains(id)).Select(s => s.Name).ToList();
            if (users.Count > 0) throw new BoardException(409, $"This deck is used by {string.Join(", ", users)}.");
            await KeepDeletedAsync(id);
            File.Delete(PathFor("decks", id));
        });
    }

    public async Task<List<DeckSummary>> ListDecksAsync()
    {
        var decks = new List<DeckSummary>();
        foreach (var id in ListIds("decks").ToList())
            if (await GetDeckAsync(id) is { } deck) decks.Add(new DeckSummary(id, string.IsNullOrWhiteSpace(deck.Name) ? id : deck.Name, deck.Slides.Count, deck.ScreenShape));
        return decks;
    }

    public Task<Screen?> GetScreenAsync(string id) => ReadAsync<Screen>("screens", id);

    public async Task<List<Screen>> ListScreensAsync()
    {
        var screens = new List<Screen>();
        foreach (var id in ListIds("screens"))
            if (await GetScreenAsync(id) is { } screen) screens.Add(screen);
        return screens;
    }

    /// <param name="onlyDeck">Only change what it plays: the screen must be there already, and keeps its name.</param>
    public async Task<Screen> SaveScreenAsync(string id, Screen screen, bool onlyDeck = false)
    {
        RequireId(id);
        foreach (var deckId in screen.DeckIds())
            if (await GetDeckAsync(deckId) is null) throw new BoardException(400, $"Deck '{deckId}' doesn't exist.");
        if (screen.Schedule?.SelectMany(s => DeckValidator.Validate(s.When)).ToArray() is { Length: > 0 } mistakes) throw new BoardException(400, mistakes);
        var saved = screen with { Id = id, Name = string.IsNullOrWhiteSpace(screen.Name) ? id : screen.Name };
        await LockedAsync(async () =>
        {
            // Leaving the schedule out keeps it, so a script that only knows about decks can't wipe it.
            var before = await GetScreenAsync(id);
            if (onlyDeck) saved = saved with { Name = before?.Name ?? throw new BoardException(403, "Only an owner can add a screen.") };
            saved = saved with { Schedule = saved.Schedule ?? before?.Schedule };
            await WriteAsync(PathFor("screens", id), saved);
        });
        return saved;
    }

    /// <summary>Forgets a screen. Its player keeps showing what it already has.</summary>
    public async Task DeleteScreenAsync(string id)
    {
        RequireId(id);
        await LockedAsync(() =>
        {
            File.Delete(PathFor("screens", id));
            File.Delete(PathFor("releases", id));
            var earlier = Path.Combine(_root, EarlierFolder(id));
            if (Directory.Exists(earlier)) Directory.Delete(earlier, recursive: true);
            return Task.CompletedTask;
        });
    }

    public Task<Release?> GetReleaseAsync(string screenId) => ReadAsync<Release>("releases", screenId);

    /// <summary>
    /// Publishes each screen's current deck. Every screen is checked before any is changed,
    /// so a mistake in one deck doesn't leave the store half updated.
    /// </summary>
    public async Task<List<Release>> DeployAsync(IReadOnlyCollection<string>? screenIds)
    {
        var releases = new List<Release>();
        await LockedAsync(async () =>
        {
            var errors = new List<string>();
            var targets = screenIds is null
                ? (await ListScreensAsync()).Where(s => s.DeckId is not null).Select(s => s.Id).ToList()
                : screenIds.Distinct().ToList();
            if (targets.Count == 0) errors.Add("There are no screens with a deck to deploy.");
            var items = await ListItemsAsync();
            var specials = await ListSpecialsAsync();
            var soldOut = HowToShow(await GetSoldOutSettingsAsync());

            foreach (var screenId in targets)
            {
                if (await GetScreenAsync(screenId) is not { } screen) { errors.Add($"Screen '{screenId}' doesn't exist."); continue; }
                if (screen.DeckId is null || await GetDeckAsync(screen.DeckId) is null) { errors.Add($"Screen '{screenId}' has no deck."); continue; }

                var decks = new Dictionary<string, Deck>();
                foreach (var deckId in screen.DeckIds())
                    if (await GetDeckAsync(deckId) is { } deck) decks[deckId] = deck;
                    else errors.Add($"Deck '{deckId}' in the schedule of '{screenId}' doesn't exist.");
                foreach (var (deckId, _) in decks.Where(d => d.Value.Slides.Count == 0)) errors.Add($"Deck '{deckId}' has no slides.");
                releases.Add(await BuildReleaseAsync(screenId, decks, screen.DeckId, screen.Schedule, items, specials, soldOut, errors));
            }

            if (errors.Count > 0) throw new BoardException(400, [.. errors.Distinct()]);
            await PublishAsync(releases);
        });
        return releases;
    }

    private async Task<Release> BuildReleaseAsync(string screenId, Dictionary<string, Deck> decks, string deckId, List<ScheduledDeck>? schedule, List<Item> items, List<Special> specials, string? soldOut, List<string> errors)
    {
        var media = new List<MediaItem>();
        foreach (var deck in decks.Values)
        {
            foreach (var mediaId in DeckValidator.MediaIds(deck).Concat(ItemFiller.PictureIds(deck, items, specials)).Except(media.Select(m => m.Id)).ToList())
            {
                if (FindMedia(mediaId) is { } item) media.Add(item);
                else errors.Add($"Deck '{deck.Name}' uses media '{mediaId}', which isn't uploaded.");
            }
            ItemFiller.Fill(deck, items, errors);
        }
        var (shown, offered) = ItemsFor(decks.Values, items, specials);
        foreach (var special in offered)
        {
            if (shown.FirstOrDefault(i => SameItem(i.Id, special.ItemId)) is not { } item) errors.Add($"The special '{special.ItemId}' isn't in the item list.");
            else if ((special.Price ?? item.SalePrice) is null) errors.Add($"The special {item.Name} has no price. Give the item a sale price, or give the special its own.");
        }
        return new Release
        {
            Id = Guid.NewGuid().ToString("N"),
            Version = ((await GetReleaseAsync(screenId))?.Version ?? 0) + 1,
            ScreenId = screenId,
            CreatedAt = DateTimeOffset.UtcNow,
            Deck = ItemFiller.Fill(decks[deckId], items, []),
            Decks = decks,
            DeckId = deckId,
            Schedule = schedule,
            Items = shown,
            Specials = offered,
            SoldOut = soldOut,
            ItemFields = [.. ItemFields.Custom(items).Values],
            TimeZone = _timeZone,
            Media = media,
        };
    }

    /// <summary>The items that decks can show, and the specials that change what they show.</summary>
    private static (List<Item> Items, List<Special> Specials) ItemsFor(IReadOnlyCollection<Deck> decks, List<Item> items, List<Special> specials)
    {
        var linked = decks.SelectMany(d => ItemFiller.ItemsIn(d, items)).DistinctBy(i => i.Id).ToList();
        var offered = specials.Where(s => linked.Any(i => SameItem(i.Id, s.ItemId)) || decks.Any(d => ItemFiller.Shows(d, s))).ToList();
        return ([.. linked.Union(items.Where(i => offered.Any(s => SameItem(s.ItemId, i.Id))))], offered);
    }

    /// <summary>What sales and specials do to these decks, to compare what a screen has with what's saved.</summary>
    private byte[] Offers(IReadOnlyCollection<Deck> decks, List<Item> items, List<Special> specials)
    {
        var (shown, offered) = ItemsFor(decks, items, specials);
        var hasSpecials = decks.Any(ItemFiller.HasSpecials);
        var parts = new
        {
            Sales = shown.Where(i => (i.SaleStart ?? i.SaleEnd) is not null).Select(i => new { i.Id, i.SalePrice, i.SaleStart, i.SaleEnd }).OrderBy(i => i.Id, StringComparer.Ordinal),
            Deals = shown.Where(i => (i.Deal ?? i.SaleDeal) is not null).Select(i => new { i.Id, i.Deal, i.SaleDeal }).OrderBy(i => i.Id, StringComparer.Ordinal),
            Specials = offered.Select(s =>
            {
                var item = shown.FirstOrDefault(i => SameItem(i.Id, s.ItemId));
                return new { s.ItemId, s.Kind, Price = s.Price ?? item?.SalePrice, s.When, Item = hasSpecials && item is not null ? item with { SoldOut = null } : null };
            }),
        };
        return JsonSerializer.SerializeToUtf8Bytes(parts, _json);
    }

    public async Task<List<Special>> ListSpecialsAsync()
    {
        if (!File.Exists(SpecialsPath)) return [];
        await using var stream = OpenShared(SpecialsPath);
        return await JsonSerializer.DeserializeAsync<List<Special>>(stream, _json) ?? [];
    }

    public async Task<Special> SaveSpecialAsync(string id, Special special)
    {
        RequireId(id);
        var errors = DeckValidator.Validate(special.When);
        if (special.Price is { } p && (p is < 0 or > 999999.99m || decimal.Round(p, 2) != p)) errors.Add("The price must be from 0 to 999999.99, with at most two decimals.");
        if (special.Kind?.Trim().Length > 40) errors.Add("The kind of special can have at most 40 characters.");
        await LockedAsync(async () =>
        {
            var item = (await ListItemsAsync()).Find(i => SameItem(i.Id, special.ItemId));
            if (item is null) errors.Add($"Item '{special.ItemId}' doesn't exist.");
            else if ((special.Price ?? item.SalePrice) is null) errors.Add($"{item.Name} has no sale price. Enter a price for this special.");
            if (errors.Count > 0) throw new BoardException(400, [.. errors]);

            special = special with { Id = id, ItemId = item!.Id, Kind = string.IsNullOrWhiteSpace(special.Kind) ? null : special.Kind.Trim() };
            var specials = await ListSpecialsAsync();
            var index = specials.FindIndex(s => s.Id == id);
            if (index < 0) specials.Add(special); else specials[index] = special;
            await WriteAsync(SpecialsPath, specials);
        });
        return special;
    }

    public Task DeleteSpecialAsync(string id) => LockedAsync(async () =>
    {
        var specials = await ListSpecialsAsync();
        if (specials.RemoveAll(s => s.Id == id) == 0) throw new BoardException(404, "There is no such special.");
        await WriteAsync(SpecialsPath, specials);
    });

    private string SpecialsPath => Path.Combine(_root, "specials.json");
    public string TimeZone => _timeZone;
    /// <summary>The data folder.</summary>
    public string Root => _root;

    /// <summary>The decks of a release with their links to items, also if it's from before there were schedules.</summary>
    private static Dictionary<string, Deck> DecksIn(Release release) => release.Decks ?? new() { [OldDeckId] = release.Source ?? release.Deck };
    private const string OldDeckId = "deck";

    public async Task<List<Item>> ListItemsAsync()
    {
        if (!File.Exists(ItemsPath)) return [];
        await using var stream = OpenShared(ItemsPath);
        return await JsonSerializer.DeserializeAsync<List<Item>>(stream, _json) ?? [];
    }

    /// <param name="mustBeNew">Refuse if the code is taken, so adding an item can't replace another one.</param>
    /// <param name="keepPicture">Ignore the picture that comes along, for someone who only changes prices.</param>
    public async Task<Item> SaveItemAsync(string id, Item item, bool mustBeNew, bool keepPicture = false)
    {
        var saved = ItemFields.Clean(item with { Id = id });
        if (ItemFields.Validate(saved) is { Count: > 0 } errors) throw new BoardException(400, [.. errors]);
        await LockedAsync(async () =>
        {
            var items = await ListItemsAsync();
            var index = items.FindIndex(i => SameItem(i.Id, id));
            if (keepPicture) saved = saved with { MediaId = index < 0 ? null : items[index].MediaId };
            else if (saved.MediaId is not null && FindMedia(saved.MediaId) is null) throw new BoardException(400, "This picture isn't uploaded.");
            if (index >= 0 && mustBeNew) throw new BoardException(412, $"The code {id} is already used by {items[index].Name}.");
            // Only the switch changes this. An item can be saved from a window that was opened before it was sold out.
            saved = saved with { SoldOut = index < 0 ? null : items[index].SoldOut };
            if (index < 0) items.Add(saved);
            // Keep the code as it was first written, because slides refer to it.
            else items[index] = saved = saved with { Id = items[index].Id };
            await WriteAsync(ItemsPath, items);
        });
        return saved;
    }

    /// <param name="save">False only reports what would change.</param>
    public async Task<ImportReport> ImportItemsAsync(byte[] file, bool save)
    {
        var rows = ItemFile.Read(file);
        ImportReport? report = null;
        await LockedAsync(async () =>
        {
            (var items, report) = ItemImport.Plan(await ListItemsAsync(), rows);
            if (!save) return;
            if (report.Problems.Count > 0) throw new BoardException(400, [.. report.Problems]);
            await WriteAsync(ItemsPath, items);
        });
        return report!;
    }

    /// <summary>Lets someone decide about an import while nothing else can change the items.</summary>
    /// <param name="decide">Gets the items as they are now. Returns the new list, or null to leave it alone, and whatever the caller wants to know.</param>
    public async Task<T> ImportItemsAsync<T>(Func<List<Item>, (List<Item>? Items, T Result)> decide)
    {
        T result = default!;
        await LockedAsync(async () =>
        {
            (var items, result) = decide(await ListItemsAsync());
            if (items is not null) await WriteAsync(ItemsPath, items);
        });
        return result;
    }

    /// <summary>Deletes an item, unless a slide or a screen is linked to it.</summary>
    public async Task DeleteItemAsync(string id) => await LockedAsync(async () =>
    {
        var items = await ListItemsAsync();
        if (items.RemoveAll(i => SameItem(i.Id, id)) == 0) throw new BoardException(404, "There is no such item.");
        var users = new List<string>();
        foreach (var deckId in ListIds("decks").ToList())
            if (await GetDeckAsync(deckId) is { } deck && ItemFiller.ItemIds(deck).Any(i => SameItem(i, id))) users.Add($"the deck {deck.Name}");
        // Without the item, prices on these screens could no longer be updated.
        foreach (var screen in await ListScreensAsync())
            if (await GetReleaseAsync(screen.Id) is { } release && DecksIn(release).Values.SelectMany(ItemFiller.ItemIds).Any(i => SameItem(i, id))) users.Add($"what's playing on {screen.Name}");
        if ((await ListSpecialsAsync()).Any(s => SameItem(s.ItemId, id))) users.Add("the specials");
        if (users.Count > 0) throw new BoardException(409, $"This item is used in {string.Join(", ", users)}.");
        await WriteAsync(ItemsPath, items);
    });

    /// <summary>The screens that show older item values than the ones saved now.</summary>
    public async Task<List<Screen>> ScreensWithOldItemsAsync()
    {
        var items = await ListItemsAsync();
        var specials = await ListSpecialsAsync();
        var soldOut = HowToShow(await GetSoldOutSettingsAsync());
        var old = new List<Screen>();
        foreach (var screen in await ListScreensAsync())
        {
            if (await GetReleaseAsync(screen.Id) is not { } release) continue;
            Deck Shown(Deck deck) => release.Decks is null ? release.Deck : ItemFiller.Fill(deck, release.Items ?? [], [], release.ItemFields);
            var decks = DecksIn(release).Values;
            if (release.Items is not null && SoldOutOn(release) != SoldOutOn(ItemsFor(decks, items, specials).Items, soldOut)
                || decks.Any(deck => ItemFiller.HasLinks(deck) && !Same(Shown(deck), ItemFiller.Fill(deck, items, [])))
                || !Offers(decks, release.Items ?? [], release.Specials ?? []).AsSpan().SequenceEqual(Offers(decks, items, specials))) old.Add(screen);
        }
        return old;
    }

    /// <summary>
    /// Puts the current item values on every screen that shows older ones. The slides stay as they were deployed,
    /// so edits made since then aren't published. As with a deploy, a mistake stops all of it.
    /// </summary>
    public async Task<List<Release>> UpdateItemsOnScreensAsync()
    {
        var releases = new List<Release>();
        await LockedAsync(async () =>
        {
            var errors = new List<string>();
            var items = await ListItemsAsync();
            var specials = await ListSpecialsAsync();
            var soldOut = HowToShow(await GetSoldOutSettingsAsync());
            foreach (var screen in await ScreensWithOldItemsAsync())
            {
                var shown = (await GetReleaseAsync(screen.Id))!;
                releases.Add(await BuildReleaseAsync(screen.Id, DecksIn(shown), shown.DeckId ?? OldDeckId, shown.Schedule, items, specials, soldOut, errors));
            }
            if (errors.Count > 0) throw new BoardException(400, [.. errors.Distinct()]);
            foreach (var release in releases) await WriteAsync(PathFor("releases", release.ScreenId), release);
        });
        return releases;
    }

    private string ItemsPath => Path.Combine(_root, "items.json");
    private static bool SameItem(string a, string b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
    private bool Same(Deck a, Deck b) => JsonSerializer.SerializeToUtf8Bytes(a, _json).AsSpan().SequenceEqual(JsonSerializer.SerializeToUtf8Bytes(b, _json));

    /// <summary>Everything uploaded, newest first.</summary>
    public async Task<List<MediaItem>> ListMediaAsync()
    {
        var items = new List<MediaItem>();
        foreach (var file in new DirectoryInfo(Path.Combine(_root, "media")).EnumerateFiles().Where(f => Ids.IsValidMedia(f.Name)).OrderByDescending(f => f.LastWriteTimeUtc))
            items.Add(new MediaItem(file.Name, WebFiles.ContentType(file.Name), file.Length, await MediaNameAsync(file.Name)));
        return items;
    }

    /// <summary>Deletes an upload, unless a deck or a screen still needs it.</summary>
    public async Task DeleteMediaAsync(string id)
    {
        if (!Ids.IsValidMedia(id)) throw new BoardException(404, "There is no such file.");
        await LockedAsync(async () =>
        {
            var users = new List<string>();
            foreach (var deckId in ListIds("decks").ToList())
                if (await GetDeckAsync(deckId) is { } deck && DeckValidator.MediaIds(deck).Contains(id)) users.Add($"the deck {deck.Name}");
            users.AddRange((await ListItemsAsync()).Where(i => i.MediaId == id).Select(i => $"the item {i.Name}"));
            // A screen that was off may still have to download what was deployed to it.
            foreach (var screen in await ListScreensAsync())
                if (await GetReleaseAsync(screen.Id) is { } release && release.Media.Any(m => m.Id == id)) users.Add($"what's playing on {screen.Name}");
            if (users.Count > 0) throw new BoardException(409, $"This file is used in {string.Join(", ", users)}.");
            try { File.Delete(MediaPath(id)); }
            catch (IOException) { throw new BoardException(409, "This file is being read right now. Try again in a moment."); }
            File.Delete(MediaInfoPath(id));
        });
    }

    private string MediaInfoPath(string id) => Path.Combine(_root, "media-info", $"{id}.json");

    private async Task<string?> MediaNameAsync(string id)
    {
        if (!File.Exists(MediaInfoPath(id))) return null;
        await using var stream = OpenShared(MediaInfoPath(id));
        return (await JsonSerializer.DeserializeAsync<MediaInfo>(stream, _json))?.Name;
    }

    private sealed record MediaInfo(string Name);

    public MediaItem? FindMedia(string id)
    {
        if (!Ids.IsValidMedia(id)) return null;
        var file = new FileInfo(MediaPath(id));
        return file.Exists ? new MediaItem(id, WebFiles.ContentType(id), file.Length) : null;
    }

    public string MediaPath(string id) => Path.Combine(_root, "media", id);

    /// <summary>Stores an upload under its own hash, so the same file is only kept once.</summary>
    public async Task<MediaItem> AddMediaAsync(Stream content, string? name, CancellationToken ct)
    {
        var temp = Path.Combine(_root, "media", $"{Guid.NewGuid():N}.upload");
        try
        {
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var header = new MemoryStream();
            await using (var file = File.Create(temp))
            {
                var buffer = new byte[81920];
                int read;
                while ((read = await content.ReadAsync(buffer, ct)) > 0)
                {
                    if (header.Length < 16) header.Write(buffer, 0, Math.Min(read, 16 - (int)header.Length));
                    hash.AppendData(buffer, 0, read);
                    await file.WriteAsync(buffer.AsMemory(0, read), ct);
                }
            }

            if (MediaTypes.IsPhonePhoto(header.ToArray())) throw new BoardException(415, "This photo is in the HEIC or AVIF format, which screens can't show. Save it as a JPEG first. On an iPhone, Settings, Camera, Formats, Most Compatible makes new photos JPEG.");
            var extension = MediaTypes.Detect(header.ToArray())
                ?? throw new BoardException(415, "Upload a PNG, JPEG, GIF, WebP, MP4 or WebM file, or a WOFF, WOFF2, TTF or OTF font.");
            var id = $"{Convert.ToHexStringLower(hash.GetHashAndReset())}.{extension}";
            MediaItem? item = null;
            await LockedAsync(async () =>
            {
                if (!File.Exists(MediaPath(id))) File.Move(temp, MediaPath(id));
                if (!string.IsNullOrWhiteSpace(name)) await WriteAsync(MediaInfoPath(id), new MediaInfo(name.Trim()[..Math.Min(name.Trim().Length, 200)]));
                item = FindMedia(id)! with { Name = await MediaNameAsync(id) };
            });
            return item!;
        }
        finally
        {
            File.Delete(temp);
        }
    }

    private static void RequireId(string id)
    {
        if (!Ids.IsValid(id)) throw new BoardException(400, $"The id must be {Ids.Rule}.");
    }

    private string PathFor(string folder, string id) => Path.Combine(_root, folder, $"{id}.json");

    private IEnumerable<string> ListIds(string folder) =>
        Directory.EnumerateFiles(Path.Combine(_root, folder), "*.json").Select(f => Path.GetFileNameWithoutExtension(f)).Order();

    private async Task<T?> ReadAsync<T>(string folder, string id) where T : class
    {
        if (!Ids.IsValid(id) || !File.Exists(PathFor(folder, id))) return null;
        await using var stream = OpenShared(PathFor(folder, id));
        return await JsonSerializer.DeserializeAsync<T>(stream, _json);
    }

    /// <summary>Allows the file to be replaced or deleted while it's being read.</summary>
    public static FileStream OpenShared(string path) => new(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);

    private Task WriteAsync<T>(string path, T value) => AtomicFile.WriteAsync(path, JsonSerializer.SerializeToUtf8Bytes(value, _json));

    private async Task LockedAsync(Func<Task> action)
    {
        await _writes.WaitAsync();
        try { await action(); }
        finally { _writes.Release(); }
    }
}
