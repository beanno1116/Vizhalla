using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using VideoBoard.Core;

namespace VideoBoard.Server;

/// <param name="Format">Goes up when older servers can't read it anymore.</param>
public sealed record BackupInfo(int Format, DateTimeOffset CreatedAt, string Computer);
public sealed record BackupFile(string Id, string Name, long Size);
/// <param name="Last">When the last backup was made, if ever.</param>
/// <param name="CanUndo">When the last restore was, if it can be undone.</param>
public sealed record BackupState(DateTimeOffset? Last, DateTimeOffset? CanUndo);

/// <summary>What a restore does, or would do.</summary>
/// <param name="Added">Names of what is new here.</param>
/// <param name="Changed">Names of what gets the contents of the backup.</param>
/// <param name="Removed">Names of what isn't in the backup, and goes.</param>
public sealed record RestorePart(List<string> Added, List<string> Changed, List<string> Removed);
/// <param name="TurnedOff">Names of screens that come back turned off, because the license doesn't have that many.</param>
public sealed record RestorePlan(RestorePart Decks, RestorePart Items, RestorePart Specials, RestorePart Screens, List<string> TurnedOff);
/// <param name="MissingMedia">Pictures, videos and fonts that decks and items use but that are neither in the backup nor here.</param>
public sealed record BackupReport(string Id, BackupInfo Info, int Decks, int Items, int Specials, int Screens, int Media, long MediaSize, int MissingMedia, RestorePlan Replace, RestorePlan Add);

/// <summary>Everything in one zip file: decks, screens with their schedules, items, specials and media. Not the edit key.</summary>
public sealed partial class BoardStore
{
    private const int BackupFormat = 1;
    private const long LargestDocument = 100 * 1024 * 1024;

    /// <summary>All documents of a store.</summary>
    private sealed record Documents(Dictionary<string, Deck> Decks, List<Item> Items, List<Special> Specials, Dictionary<string, Screen> Screens, Dictionary<string, Release> Releases, SoldOutSettings? SoldOut, Dictionary<string, string>? CategoryNames);

    private string WorkFolder => Path.Combine(_root, "work");
    private string UndoPath => Path.Combine(_root, "before-restore.zip");
    private string LastBackupPath => Path.Combine(_root, "last-backup.txt");
    public static string BackupName(DateTimeOffset at) => $"video-board-{at:yyyy-MM-dd}.zip";

    public BackupState BackupStatus() => new(
        File.Exists(LastBackupPath) ? File.GetLastWriteTimeUtc(LastBackupPath) : null,
        File.Exists(UndoPath) ? File.GetLastWriteTimeUtc(UndoPath) : null);

    public async Task<BackupFile> MakeBackupAsync()
    {
        ClearWork(TimeSpan.FromHours(1));
        var id = Guid.NewGuid().ToString("N");
        var path = Path.Combine(WorkFolder, $"{id}.zip");
        await SaveBackupAsync(path);
        await File.WriteAllTextAsync(LastBackupPath, "The time of this file is when the last backup was made.");
        return new BackupFile(id, BackupName(DateTimeOffset.Now), new FileInfo(path).Length);
    }

    /// <summary>Saves a backup as this file. It only appears there once it's complete.</summary>
    public async Task SaveBackupAsync(string path, CancellationToken ct = default)
    {
        Documents documents = null!;
        await LockedAsync(async () => documents = await ReadAllAsync());
        await WriteBackupAsync(path, documents, withMedia: true, ct);
    }

    /// <summary>All pictures, videos and fonts together. A backup is about this large.</summary>
    public long MediaSize() => new DirectoryInfo(Path.Combine(_root, "media")).EnumerateFiles().Sum(f => f.Length);

    /// <summary>A file in the work folder, by the id it was given.</summary>
    public string? FindWork(string id)
    {
        if (!Guid.TryParseExact(id, "N", out var parsed)) return null;
        var path = Path.Combine(WorkFolder, $"{parsed:N}.zip");
        return File.Exists(path) ? path : null;
    }

    private void ClearWork(TimeSpan olderThan)
    {
        Directory.CreateDirectory(WorkFolder);
        foreach (var file in new DirectoryInfo(WorkFolder).EnumerateFiles().Where(f => DateTime.UtcNow - f.LastWriteTimeUtc >= olderThan).ToList())
        {
            // Someone may still be downloading it. It goes the next time.
            try { file.Delete(); } catch (IOException) { }
        }
    }

    private async Task<Documents> ReadAllAsync()
    {
        async Task<Dictionary<string, T>> All<T>(string folder) where T : class
        {
            var all = new Dictionary<string, T>();
            foreach (var id in ListIds(folder).ToList()) if (await ReadAsync<T>(folder, id) is { } one) all[id] = one;
            return all;
        }
        return new Documents(await All<Deck>("decks"), await ListItemsAsync(), await ListSpecialsAsync(), await All<Screen>("screens"), await All<Release>("releases"), await ReadSoldOutSettingsAsync(), await GetCategoryNamesAsync());
    }

    private async Task WriteBackupAsync(string path, Documents documents, bool withMedia, CancellationToken ct = default)
    {
        var temp = $"{path}.{Guid.NewGuid():N}.tmp";
        try
        {
            using (var zip = ZipFile.Open(temp, ZipArchiveMode.Create))
            {
                async Task Add<T>(string name, T value)
                {
                    await using var stream = zip.CreateEntry(name).Open();
                    await JsonSerializer.SerializeAsync(stream, value, _json);
                }
                await Add("backup.json", new BackupInfo(BackupFormat, DateTimeOffset.Now, Environment.MachineName));
                foreach (var (id, deck) in documents.Decks) await Add($"decks/{id}.json", deck);
                foreach (var (id, screen) in documents.Screens) await Add($"screens/{id}.json", screen);
                foreach (var (id, release) in documents.Releases) await Add($"releases/{id}.json", release);
                await Add("items.json", documents.Items);
                await Add("specials.json", documents.Specials);
                if (documents.SoldOut is not null) await Add("sold-out.json", documents.SoldOut);
                if (documents.CategoryNames is { Count: > 0 }) await Add("category-names.json", documents.CategoryNames);
                foreach (var item in withMedia ? await ListMediaAsync() : [])
                {
                    // Pictures and videos are already compressed.
                    await using (var stream = zip.CreateEntry($"media/{item.Id}", CompressionLevel.NoCompression).Open())
                    await using (var source = OpenShared(MediaPath(item.Id)))
                        await source.CopyToAsync(stream, ct);
                    if (item.Name is not null) await Add($"media-info/{item.Id}.json", new MediaInfo(item.Name));
                }
            }
            File.Move(temp, path, overwrite: true);
        }
        finally { File.Delete(temp); }
    }

    /// <summary>Keeps an uploaded backup for a while and tells what's in it. Changes nothing yet.</summary>
    public async Task<BackupReport> CheckBackupAsync(Stream content, CancellationToken ct)
    {
        ClearWork(TimeSpan.FromHours(1));
        var id = Guid.NewGuid().ToString("N");
        var path = Path.Combine(WorkFolder, $"{id}.zip");
        var keep = false;
        try
        {
            await using (var file = File.Create(path)) await content.CopyToAsync(file, ct);
            var (info, backup) = await ReadBackupAsync(path);
            using var zip = ZipFile.OpenRead(path);
            var media = zip.Entries.Where(e => MediaIdOf(e) is not null).ToList();
            var known = media.Select(e => MediaIdOf(e)!).ToHashSet();
            var missing = backup.Decks.Values.SelectMany(DeckValidator.MediaIds).Concat(backup.Items.Select(i => i.MediaId).OfType<string>()).Distinct().Count(m => !known.Contains(m) && FindMedia(m) is null);
            var here = await ReadAllAsync();
            keep = true;
            return new BackupReport(id, info, backup.Decks.Count, backup.Items.Count, backup.Specials.Count, backup.Screens.Count, media.Count, media.Sum(e => e.Length), missing,
                Compare(here, WithinLicense(here, Replace(here, backup))), Compare(here, Combine(here, backup)));
        }
        finally { if (!keep) File.Delete(path); }
    }

    /// <param name="replace">True makes this server like the backup. False only adds what isn't here yet.</param>
    public async Task<RestorePlan> RestoreAsync(string id, bool replace)
    {
        if (FindWork(id) is not { } path) throw new BoardException(404, "This backup isn't here anymore. Choose the file again.");
        var (_, backup) = await ReadBackupAsync(path);
        // Media comes first. It only adds files, so if this stops halfway nothing is lost.
        await RestoreMediaAsync(path);
        var plan = await ApplyAsync(here => replace ? Replace(here, backup) : Combine(here, backup));
        File.Delete(path);
        return plan;
    }

    /// <summary>Goes back to how it was before the last restore. Doing it twice brings the restore back.</summary>
    public async Task<RestorePlan> UndoRestoreAsync()
    {
        if (!File.Exists(UndoPath)) throw new BoardException(404, "There is no restore to undo.");
        var (_, before) = await ReadBackupAsync(UndoPath);
        return await ApplyAsync(here => Replace(here, before));
    }

    private async Task<RestorePlan> ApplyAsync(Func<Documents, Documents> change)
    {
        RestorePlan plan = null!;
        await LockedAsync(async () =>
        {
            var here = await ReadAllAsync();
            var next = WithinLicense(here, change(here));
            await WriteBackupAsync(UndoPath, here, withMedia: false);

            foreach (var (id, deck) in next.Decks) await WriteAsync(PathFor("decks", id), deck);
            await WriteAsync(ItemsPath, next.Items);
            await WriteAsync(SpecialsPath, next.Specials);
            if (next.SoldOut is not null) await WriteAsync(SoldOutPath, next.SoldOut);
            if (next.CategoryNames is not null) await WriteAsync(CategoryNamesPath, next.CategoryNames);
            foreach (var (id, screen) in next.Screens) await WriteAsync(PathFor("screens", id), screen);
            foreach (var (id, release) in next.Releases) await WriteAsync(PathFor("releases", id), release);
            foreach (var id in here.Releases.Keys.Except(next.Releases.Keys)) File.Delete(PathFor("releases", id));
            foreach (var id in here.Screens.Keys.Except(next.Screens.Keys)) File.Delete(PathFor("screens", id));
            foreach (var id in here.Decks.Keys.Except(next.Decks.Keys)) File.Delete(PathFor("decks", id));
            await RememberRemovedAsync(here.Screens.Keys.Except(next.Screens.Keys), next.Screens.Keys);
            plan = Compare(here, next);
        });
        return plan;
    }

    /// <summary>The backup, except that screens which already show something keep showing it until the next deploy.</summary>
    private static Documents Replace(Documents here, Documents backup)
    {
        var releases = new Dictionary<string, Release>();
        foreach (var id in backup.Screens.Keys)
            if ((here.Releases.GetValueOrDefault(id) ?? backup.Releases.GetValueOrDefault(id)) is { } release) releases[id] = release;
        return backup with { Releases = releases, SoldOut = backup.SoldOut ?? here.SoldOut, CategoryNames = backup.CategoryNames ?? here.CategoryNames };
    }

    /// <summary>
    /// What's here, plus what the backup has more. Nothing that's here changes: an item with the same code stays as it is,
    /// and a deck that's different comes in under another name. Screens are left alone.
    /// </summary>
    private Documents Combine(Documents here, Documents backup)
    {
        var decks = new Dictionary<string, Deck>(here.Decks);
        foreach (var (id, deck) in backup.Decks)
        {
            for (var n = 1; ; n++)
            {
                var name = n == 1 ? deck.Name : $"{deck.Name} ({n})";
                var suffix = n == 1 ? "" : $"-{n}";
                var nextId = id[..Math.Min(id.Length, 64 - suffix.Length)] + suffix;
                var copy = deck with { Name = name };
                if (decks.TryGetValue(nextId, out var other)) { if (Same(other, copy)) break; continue; }
                decks[nextId] = copy;
                break;
            }
        }
        // What another store ran out of is still here.
        var items = here.Items.Concat(backup.Items.Where(i => !here.Items.Exists(h => SameItem(h.Id, i.Id))).Select(i => i with { SoldOut = null })).ToList();

        var specials = here.Specials.ToList();
        foreach (var special in backup.Specials)
        {
            if (specials.Exists(s => AsJson(s with { Id = "" }).AsSpan().SequenceEqual(AsJson(special with { Id = "" })))) continue;
            var id = special.Id;
            for (var n = 1; specials.Exists(s => s.Id == id); n++) id = $"special-{n}";
            specials.Add(special with { Id = id });
        }
        var names = new Dictionary<string, string>(here.CategoryNames ?? [], StringComparer.OrdinalIgnoreCase);
        foreach (var (category, name) in backup.CategoryNames ?? []) names.TryAdd(category, name);
        return here with { Decks = decks, Items = items, Specials = specials, CategoryNames = names };
    }

    private byte[] AsJson<T>(T value) => JsonSerializer.SerializeToUtf8Bytes(value, _json);

    private RestorePlan Compare(Documents here, Documents next)
    {
        RestorePart Part<T>(IEnumerable<(string Id, T Value)> before, IEnumerable<(string Id, T Value)> after, Func<T, string> name)
        {
            var old = before.ToDictionary(x => x.Id, x => x.Value, StringComparer.OrdinalIgnoreCase);
            var now = after.ToDictionary(x => x.Id, x => x.Value, StringComparer.OrdinalIgnoreCase);
            return new RestorePart(
                [.. now.Where(x => !old.ContainsKey(x.Key)).Select(x => name(x.Value))],
                [.. now.Where(x => old.TryGetValue(x.Key, out var was) && !AsJson(was).AsSpan().SequenceEqual(AsJson(x.Value))).Select(x => name(x.Value))],
                [.. old.Where(x => !now.ContainsKey(x.Key)).Select(x => name(x.Value))]);
        }
        string ItemName(string id) => next.Items.Concat(here.Items).FirstOrDefault(i => SameItem(i.Id, id))?.Name ?? id;
        return new RestorePlan(
            Part(here.Decks.Select(d => (d.Key, d.Value)), next.Decks.Select(d => (d.Key, d.Value)), d => d.Name),
            Part(here.Items.Select(i => (i.Id, i)), next.Items.Select(i => (i.Id, i)), i => i.Name),
            Part(here.Specials.Select(s => (s.Id, s)), next.Specials.Select(s => (s.Id, s)), s => ItemName(s.ItemId)),
            Part(here.Screens.Select(s => (s.Key, s.Value)), next.Screens.Select(s => (s.Key, s.Value)), s => s.Name),
            [.. next.Screens.Values.Where(s => !IsOn(s) && !(here.Screens.TryGetValue(s.Id, out var now) && !IsOn(now))).Select(s => s.Name)]);
    }

    /// <summary>Reads and checks all documents of a backup. Names in the file are never used as paths, only ids that are valid.</summary>
    private async Task<(BackupInfo Info, Documents Documents)> ReadBackupAsync(string path)
    {
        ZipArchive zip;
        try { zip = ZipFile.OpenRead(path); }
        catch (InvalidDataException) { throw new BoardException(400, "This isn't a backup of a video board, or the file is damaged."); }
        using (zip)
        {
            async Task<T?> Read<T>(ZipArchiveEntry? entry) where T : class
            {
                if (entry is null) return null;
                if (entry.Length > LargestDocument) throw new BoardException(400, $"'{entry.FullName}' in this backup is too large.");
                try
                {
                    await using var stream = entry.Open();
                    return await JsonSerializer.DeserializeAsync<T>(stream, _json);
                }
                catch (Exception e) when (e is JsonException or InvalidDataException)
                {
                    throw new BoardException(400, $"'{entry.FullName}' in this backup can't be read. The file is damaged, or it's from a newer version. Update this server first in that case.");
                }
            }
            async Task<Dictionary<string, T>> All<T>(string folder) where T : class
            {
                var all = new Dictionary<string, T>();
                foreach (var entry in zip.Entries)
                {
                    if (!entry.FullName.StartsWith($"{folder}/", StringComparison.Ordinal) || !entry.FullName.EndsWith(".json", StringComparison.Ordinal)) continue;
                    var id = entry.FullName[(folder.Length + 1)..^5];
                    if (Ids.IsValid(id) && await Read<T>(entry) is { } value) all[id] = value;
                }
                return all;
            }

            var info = await Read<BackupInfo>(zip.GetEntry("backup.json")) ?? throw new BoardException(400, "This isn't a backup of a video board.");
            if (info.Format > BackupFormat) throw new BoardException(400, "This backup is from a newer version. Update this server first.");
            var documents = new Documents(await All<Deck>("decks"), [.. (await Read<List<Item>>(zip.GetEntry("items.json")) ?? []).Select(ItemFields.Clean)], await Read<List<Special>>(zip.GetEntry("specials.json")) ?? [],
                await All<Screen>("screens"), await All<Release>("releases"), await Read<SoldOutSettings>(zip.GetEntry("sold-out.json")), await Read<Dictionary<string, string>>(zip.GetEntry("category-names.json")));

            var errors = documents.Decks.Values.SelectMany(d => DeckValidator.Validate(d).Select(e => $"{d.Name}: {e}"))
                .Concat(documents.Items.SelectMany(i => ItemFields.Validate(i).Select(e => $"{i.Name}: {e}")))
                .Concat(documents.Specials.Where(s => !Ids.IsValid(s.Id)).Select(s => $"The special '{s.Id}' has a wrong id."))
                .Concat(documents.Items.GroupBy(i => i.Id, StringComparer.OrdinalIgnoreCase).Where(g => g.Count() > 1).Select(g => $"The code {g.Key} is there twice."))
                .Concat(documents.Specials.GroupBy(s => s.Id).Where(g => g.Count() > 1).Select(g => $"The special '{g.Key}' is there twice."))
                .Take(5).ToArray();
            if (errors.Length > 0) throw new BoardException(400, ["This backup has mistakes in it.", .. errors]);
            return (info, documents);
        }
    }

    private static string? MediaIdOf(ZipArchiveEntry entry) =>
        entry.FullName.StartsWith("media/", StringComparison.Ordinal) && Ids.IsValidMedia(entry.FullName[6..]) ? entry.FullName[6..] : null;

    private async Task RestoreMediaAsync(string path)
    {
        using var zip = ZipFile.OpenRead(path);
        foreach (var entry in zip.Entries)
        {
            if (MediaIdOf(entry) is not { } id) continue;
            if (FindMedia(id) is null)
            {
                var temp = Path.Combine(_root, "media", $"{Guid.NewGuid():N}.upload");
                try
                {
                    try
                    {
                        await using var stream = entry.Open();
                        await using var file = File.Create(temp);
                        await stream.CopyToAsync(file);
                    }
                    catch (InvalidDataException) { throw new BoardException(400, "A picture or video in this backup is damaged. Nothing was restored."); }
                    // The id is the hash of the file, so a damaged one shows itself.
                    string hash;
                    await using (var file = File.OpenRead(temp)) hash = Convert.ToHexStringLower(await SHA256.HashDataAsync(file));
                    if (hash != Path.GetFileNameWithoutExtension(id)) throw new BoardException(400, "A picture or video in this backup is damaged. Nothing was restored.");
                    File.Move(temp, MediaPath(id), overwrite: true);
                }
                finally { File.Delete(temp); }
            }
            if (!File.Exists(MediaInfoPath(id)) && zip.GetEntry($"media-info/{id}.json") is { Length: < 10_000 } nameEntry)
            {
                await using var stream = nameEntry.Open();
                if (await JsonSerializer.DeserializeAsync<MediaInfo>(stream, _json) is { } name) await WriteAsync(MediaInfoPath(id), name);
            }
        }
    }
}
