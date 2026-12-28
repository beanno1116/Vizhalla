using System.Text.Json;
using VideoBoard.Core;

namespace VideoBoard.Server;

/// <summary>The slides of a screen as they were deployed. Prices aren't in it: going back uses the ones of now.</summary>
public sealed record DeployedSlides
{
    public string Id { get; init; } = "";
    public DateTimeOffset DeployedAt { get; init; }
    public string DeckId { get; init; } = "";
    public List<ScheduledDeck>? Schedule { get; init; }
    public Dictionary<string, Deck> Decks { get; init; } = [];
}

/// <param name="Id">Null for what the screen has now, if that was deployed by a version that didn't keep it yet.</param>
/// <param name="Deck">The name of the usual deck.</param>
/// <param name="Others">The names of the decks in its schedule.</param>
/// <param name="Slides">In the usual deck.</param>
/// <param name="MissingMedia">How many of its pictures, videos and fonts were deleted since. It can't be put back with any missing.</param>
public sealed record DeploySummary(string? Id, DateTimeOffset DeployedAt, string Deck, List<string> Others, int Slides, int MissingMedia);

/// <param name="Earlier">What it showed before, newest first.</param>
public sealed record ScreenDeploys(string ScreenId, string Name, DeploySummary Current, List<DeploySummary> Earlier);

public sealed record DeletedDeck(string Id, string DeckId, DateTimeOffset DeletedAt, Deck Deck);
public sealed record DeletedDeckSummary(string Id, string Name, int Slides, string? ScreenShape, DateTimeOffset DeletedAt, DateTimeOffset KeptUntil, int MissingMedia);

/// <summary>What can be brought back: the slides that screens showed before, and decks that were deleted.</summary>
public sealed partial class BoardStore
{
    /// <summary>For each screen, not counting what it shows now.</summary>
    public const int EarlierDeploysKept = 10;
    public const int DeletedDecksKeptDays = 90;

    private string EarlierFolder(string screenId) => Path.Combine("earlier-deploys", screenId);
    private const string DeletedFolder = "deleted-decks";

    // ---- Earlier deploys

    public async Task<List<ScreenDeploys>> ListDeploysAsync()
    {
        var all = new List<ScreenDeploys>();
        await LockedAsync(async () =>
        {
            foreach (var screen in await ListScreensAsync())
            {
                if (await GetReleaseAsync(screen.Id) is not { } release) continue;
                var kept = await KeptDeploysAsync(screen.Id);
                var now = SlidesOf(release);
                var current = kept.Find(k => SameSlides(k, now));
                all.Add(new ScreenDeploys(screen.Id, screen.Name, Summary(current ?? now) with { Id = current?.Id }, [.. kept.Where(k => k != current).Select(Summary)]));
            }
        });
        return all;
    }

    public async Task<DeployedSlides?> GetEarlierDeployAsync(string screenId, string id) =>
        Ids.IsValid(screenId) ? await ReadAsync<DeployedSlides>(EarlierFolder(screenId), id) : null;

    /// <summary>
    /// Puts slides from an earlier deploy back on screens, with the prices, specials and sold out items of now.
    /// The decks in the editor stay as they are. As with a deploy, a mistake stops all of it.
    /// </summary>
    /// <param name="chosen">The id of the earlier deploy for each screen.</param>
    public async Task<List<Release>> GoBackAsync(IReadOnlyDictionary<string, string> chosen)
    {
        if (chosen.Count == 0) throw new BoardException(400, "Choose at least one screen.");
        var releases = new List<Release>();
        await LockedAsync(async () =>
        {
            var errors = new List<string>();
            var screens = new List<Screen>();
            var items = await ListItemsAsync();
            var specials = await ListSpecialsAsync();
            var soldOut = HowToShow(await GetSoldOutSettingsAsync());
            foreach (var (screenId, id) in chosen)
            {
                if (await GetScreenAsync(screenId) is not { } screen || await GetReleaseAsync(screenId) is not { } shown) { errors.Add($"Screen '{screenId}' doesn't exist, or nothing was deployed to it."); continue; }
                if (await GetEarlierDeployAsync(screenId, id) is not { } earlier) { errors.Add($"This earlier deploy of {screen.Name} isn't kept anymore."); continue; }
                if (MissingMedia(earlier.Decks.Values) > 0) { errors.Add($"{screen.Name} can't go back to this deploy, because a picture, video or font in it was deleted."); continue; }
                releases.Add(await BuildReleaseAsync(screenId, earlier.Decks, earlier.DeckId, earlier.Schedule, items, specials, soldOut, errors));

                // The screen gets its old deck and schedule back too, so the next deploy doesn't repeat the mistake.
                // Not if someone already chose something else for it since, or if a deck is gone.
                var asDeployed = shown.DeckId == screen.DeckId && AsJson(shown.Schedule ?? []).AsSpan().SequenceEqual(AsJson(screen.Schedule ?? []));
                if (asDeployed && earlier.Decks.Keys.All(deckId => File.Exists(PathFor("decks", deckId)))) screens.Add(screen with { DeckId = earlier.DeckId, Schedule = earlier.Schedule });
            }
            if (errors.Count > 0) throw new BoardException(400, [.. errors.Distinct()]);
            await PublishAsync(releases);
            foreach (var screen in screens) await WriteAsync(PathFor("screens", screen.Id), screen);
        });
        return releases;
    }

    /// <summary>Sends slides to screens, and keeps the ones they replace.</summary>
    private async Task PublishAsync(List<Release> releases)
    {
        // First what the screens have now. A version from before earlier deploys were kept may have put it there.
        foreach (var release in releases)
            if (await GetReleaseAsync(release.ScreenId) is { } shown && !(await KeptDeploysAsync(release.ScreenId)).Exists(k => SameSlides(k, SlidesOf(shown))))
                await KeepAsync(release.ScreenId, SlidesOf(shown));
        foreach (var release in releases) await WriteAsync(PathFor("releases", release.ScreenId), release);
        // The same time for all, so the editor can tell which screens were deployed together.
        var at = DateTimeOffset.UtcNow;
        foreach (var release in releases)
        {
            // The screens have it already. If this fails, the next deploy still keeps it.
            try { await KeepAsync(release.ScreenId, SlidesOf(release) with { DeployedAt = at }); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
    }

    /// <summary>Keeps these slides as the newest. The same slides from before go, so deploying twice doesn't fill the list.</summary>
    private async Task KeepAsync(string screenId, DeployedSlides slides)
    {
        var folder = EarlierFolder(screenId);
        Directory.CreateDirectory(Path.Combine(_root, folder));
        var before = await KeptDeploysAsync(screenId);
        await WriteAsync(PathFor(folder, slides.Id), slides);
        var others = before.Where(k => !SameSlides(k, slides)).ToList();
        foreach (var old in before.Except(others).Concat(others.Skip(EarlierDeploysKept))) File.Delete(PathFor(folder, old.Id));
    }

    /// <summary>Newest first.</summary>
    private async Task<List<DeployedSlides>> KeptDeploysAsync(string screenId)
    {
        var folder = EarlierFolder(screenId);
        var kept = new List<DeployedSlides>();
        if (!Directory.Exists(Path.Combine(_root, folder))) return kept;
        foreach (var id in ListIds(folder).ToList())
        {
            // One that can't be read, such as after going back to an older version, shouldn't stop a deploy.
            try { if (await ReadAsync<DeployedSlides>(folder, id) is { } one) kept.Add(one); }
            catch (JsonException) { }
        }
        return [.. kept.OrderByDescending(k => k.DeployedAt)];
    }

    private static DeployedSlides SlidesOf(Release release) => new()
    {
        Id = Guid.NewGuid().ToString("N"),
        DeployedAt = release.CreatedAt,
        DeckId = release.DeckId ?? OldDeckId,
        Schedule = release.Schedule,
        Decks = DecksIn(release),
    };

    private bool SameSlides(DeployedSlides a, DeployedSlides b)
    {
        byte[] Content(DeployedSlides s) => AsJson(new { s.DeckId, Schedule = s.Schedule ?? [], Decks = s.Decks.OrderBy(d => d.Key, StringComparer.Ordinal) });
        return Content(a).AsSpan().SequenceEqual(Content(b));
    }

    private static string NameOf(DeployedSlides slides, string deckId) => slides.Decks.GetValueOrDefault(deckId)?.Name is { Length: > 0 } name ? name : deckId;

    private DeploySummary Summary(DeployedSlides slides) => new(slides.Id, slides.DeployedAt, NameOf(slides, slides.DeckId),
        [.. slides.Decks.Keys.Where(id => id != slides.DeckId).Select(id => NameOf(slides, id))], slides.Decks.GetValueOrDefault(slides.DeckId)?.Slides.Count ?? 0, MissingMedia(slides.Decks.Values));

    private int MissingMedia(IEnumerable<Deck> decks) => decks.SelectMany(DeckValidator.MediaIds).Distinct().Count(id => FindMedia(id) is null);

    // ---- Deleted decks

    /// <summary>Newest first.</summary>
    public async Task<List<DeletedDeckSummary>> ListDeletedDecksAsync()
    {
        var all = new List<DeletedDeckSummary>();
        await LockedAsync(async () => all = [.. (await DeletedDecksAsync()).Select(d => new DeletedDeckSummary(d.Id, DeckNameOf(d), d.Deck.Slides.Count, d.Deck.ScreenShape, d.DeletedAt, d.DeletedAt.AddDays(DeletedDecksKeptDays), MissingMedia([d.Deck])))]);
        return all;
    }

    /// <summary>Brings a deleted deck back. It gets a number if another deck has its name by now.</summary>
    public async Task<DeckSummary> RecoverDeckAsync(string id)
    {
        DeckSummary result = null!;
        await LockedAsync(async () =>
        {
            if ((await DeletedDecksAsync()).Find(d => d.Id == id) is not { } deleted) throw new BoardException(404, "This deck isn't kept anymore.");
            var names = (await ListDecksAsync()).Select(d => d.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var name = DeckNameOf(deleted);
            for (var n = 2; names.Contains(name); n++) name = $"{DeckNameOf(deleted)} ({n})";
            var deckId = deleted.DeckId;
            for (var n = 2; File.Exists(PathFor("decks", deckId)); n++) deckId = $"{deleted.DeckId[..Math.Min(deleted.DeckId.Length, 60)]}-{n}";
            var deck = deleted.Deck with { Name = name };
            await WriteAsync(PathFor("decks", deckId), deck);
            File.Delete(PathFor(DeletedFolder, id));
            result = new DeckSummary(deckId, name, deck.Slides.Count, deck.ScreenShape);
        });
        return result;
    }

    private static string DeckNameOf(DeletedDeck deleted) => string.IsNullOrWhiteSpace(deleted.Deck.Name) ? deleted.DeckId : deleted.Deck.Name;

    private async Task KeepDeletedAsync(string deckId)
    {
        if (await GetDeckAsync(deckId) is not { } deck) return;
        var id = Guid.NewGuid().ToString("N");
        await WriteAsync(PathFor(DeletedFolder, id), new DeletedDeck(id, deckId, DateTimeOffset.UtcNow, deck));
    }

    /// <summary>Also clears out the ones that were kept long enough.</summary>
    private async Task<List<DeletedDeck>> DeletedDecksAsync()
    {
        var kept = new List<DeletedDeck>();
        foreach (var id in ListIds(DeletedFolder).ToList())
        {
            DeletedDeck? one;
            try { one = await ReadAsync<DeletedDeck>(DeletedFolder, id); }
            catch (JsonException) { continue; }
            if (one is null) continue;
            if (DateTimeOffset.UtcNow - one.DeletedAt > TimeSpan.FromDays(DeletedDecksKeptDays)) File.Delete(PathFor(DeletedFolder, id));
            else kept.Add(one);
        }
        return [.. kept.OrderByDescending(d => d.DeletedAt)];
    }

    /// <summary>What can't be brought back anymore without this file. None of it stops the file from being deleted.</summary>
    public async Task<List<string>> LostWithoutAsync(string mediaId)
    {
        var lost = new List<string>();
        await LockedAsync(async () =>
        {
            foreach (var screen in await ListScreensAsync())
                if ((await KeptDeploysAsync(screen.Id)).Exists(k => k.Decks.Values.SelectMany(DeckValidator.MediaIds).Contains(mediaId))) lost.Add($"earlier slides of {screen.Name}");
            foreach (var deleted in await DeletedDecksAsync())
                if (DeckValidator.MediaIds(deleted.Deck).Contains(mediaId)) lost.Add($"the deleted deck {DeckNameOf(deleted)}");
        });
        return lost;
    }
}
