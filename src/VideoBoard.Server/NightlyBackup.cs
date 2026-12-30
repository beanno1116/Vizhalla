using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using VideoBoard.Core;

namespace VideoBoard.Server;

/// <param name="Time">In the store's time zone, such as "02:00".</param>
/// <param name="Keep">How many files to keep. Older ones are deleted.</param>
/// <param name="Folder">Null for the folder "backups" in the data folder.</param>
public sealed record NightlySettings(bool On = true, string Time = "02:00", int Keep = 7, string? Folder = null);
/// <param name="DefaultFolder">Where the files go if no folder is chosen.</param>
/// <param name="SameDisk">True if the files are lost too when the server's disk breaks.</param>
/// <param name="Last">When the last one was made, if ever.</param>
/// <param name="Problem">Why the last try didn't work, if it didn't.</param>
public sealed record NightlyStatus(NightlySettings Settings, string DefaultFolder, bool SameDisk, DateTimeOffset? Last, DateTimeOffset? ProblemAt, string? Problem);
public sealed record NightlyFile(string Name, DateTimeOffset CreatedAt, long Size);

/// <summary>Makes a backup every night, or as soon as the server is on again if it was off at that time.</summary>
public sealed class NightlyBackup : BackgroundService
{
    private const long RoomToLeave = 1024L * 1024 * 1024;
    private static readonly TimeSpan RetryAfter = TimeSpan.FromHours(1);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    // Several stores can use the same folder, so the name has the computer in it and only its own files are ever deleted.
    private static readonly string Prefix = $"video-board-nightly-{Regex.Replace(Environment.MachineName, "[^A-Za-z0-9_-]", "-")}-";
    private static readonly Regex OwnFile = new($@"^{Regex.Escape(Prefix)}\d{{4}}-\d\d-\d\d-\d{{4}}\.zip$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    /// <param name="Since">Nights before this don't count as missed.</param>
    private sealed record State(NightlySettings Settings, DateTimeOffset Since, DateTimeOffset? Last = null, DateTimeOffset? ProblemAt = null, string? Problem = null);

    private readonly BoardStore _store;
    private readonly ILogger<NightlyBackup> _log;
    private readonly TimeZoneInfo _zone;
    private readonly SemaphoreSlim _one = new(1, 1);
    private State _state;

    public NightlyBackup(BoardStore store, ILogger<NightlyBackup> log)
    {
        _store = store;
        _log = log;
        _zone = TimeZoneInfo.FindSystemTimeZoneById(store.TimeZone);
        _state = Load() ?? new State(new NightlySettings(), DateTimeOffset.UtcNow);
    }

    private string StatePath => Path.Combine(_store.Root, "nightly-backup.json");
    private string DefaultFolder => Path.Combine(_store.Root, "backups");
    private string FolderOf(NightlySettings settings) => settings.Folder ?? DefaultFolder;

    public NightlyStatus Status()
    {
        var state = _state;
        return new NightlyStatus(state.Settings, DefaultFolder, OnServerDisk(FolderOf(state.Settings)), state.Last, state.ProblemAt, state.Problem);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // So that a server that is off every night still knows, after a restart, that it missed one.
        // Waits its turn, or it could undo settings that someone saves at that very moment.
        await _one.WaitAsync(stoppingToken);
        try { await SaveAsync(_state); }
        finally { _one.Release(); }
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try { await CheckAsync(DateTimeOffset.UtcNow, stoppingToken); }
                // An error that gets out of here would stop the whole board server.
                catch (Exception e) when (e is not OperationCanceledException) { _log.LogError(e, "The nightly backup failed."); }
            }
        }
        catch (OperationCanceledException) { }
    }

    /// <summary>Makes a backup if it's time for one.</summary>
    public async Task CheckAsync(DateTimeOffset now, CancellationToken ct = default)
    {
        var state = _state;
        if (!state.Settings.On) return;
        var done = state.Last > state.Since ? state.Last.Value : state.Since;
        if (LastMoment(state.Settings.Time, now) <= done) return;
        if (state.ProblemAt is { } failed && now >= failed && now - failed < RetryAfter) return;
        try { await RunAsync(now, ct); }
        // It's in the log and in the editor, and the next try comes by itself.
        catch (BoardException) { }
    }

    /// <summary>Makes one right away, with the same settings.</summary>
    public async Task<NightlyStatus> RunAsync(DateTimeOffset now, CancellationToken ct = default)
    {
        await _one.WaitAsync(ct);
        try
        {
            var settings = _state.Settings;
            var folder = FolderOf(settings);
            try
            {
                // Files on a slow or missing network folder would otherwise hold up the caller.
                await Task.Run(async () =>
                {
                    Directory.CreateDirectory(folder);
                    DeleteLeftovers(folder);
                    CheckRoom(folder);
                    var name = $"{Prefix}{TimeZoneInfo.ConvertTime(now, _zone).ToString("yyyy-MM-dd-HHmm", CultureInfo.InvariantCulture)}.zip";
                    await _store.SaveBackupAsync(Path.Combine(folder, name), ct);
                }, ct);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                var problem = Explain(e, folder);
                _log.LogError(e, "The nightly backup failed. {Problem}", problem);
                if (settings.On) await SaveAsync(_state with { ProblemAt = now, Problem = problem });
                throw new BoardException(400, problem);
            }
            string? left = null;
            try { await Task.Run(() => DeleteOld(folder, settings.Keep), ct); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                left = $"The backup was made, but older ones in {folder} can't be deleted. Delete them yourself, or the disk fills up.";
                _log.LogError(e, "{Problem}", left);
            }
            await SaveAsync(_state with { Last = now, ProblemAt = left is null ? null : now, Problem = left });
            _log.LogInformation("Made the nightly backup in {Folder}", folder);
            return Status();
        }
        finally { _one.Release(); }
    }

    /// <summary>Saves the settings, once it's sure that the folder can be used.</summary>
    public async Task<NightlyStatus> ChangeAsync(NightlySettings settings, DateTimeOffset now)
    {
        settings = settings with { Folder = string.IsNullOrWhiteSpace(settings.Folder) ? null : settings.Folder.Trim().Trim('"') };
        if (Mistake(settings) is { } mistake) throw new BoardException(400, mistake);
        if (settings.Folder is { } chosen)
        {
            if (!Path.IsPathFullyQualified(chosen)) throw new BoardException(400, OperatingSystem.IsWindows() ? @"Enter the whole folder, such as E:\Backups or \\computer\folder." : "Enter the whole folder, such as /mnt/backups.");
            try { chosen = Path.TrimEndingDirectorySeparator(Path.GetFullPath(chosen)); }
            catch (Exception e) when (e is ArgumentException or IOException) { throw new BoardException(400, "This isn't a folder name that can be used."); }
            settings = settings with { Folder = SamePath(chosen, DefaultFolder) ? null : chosen };
            if (settings.Folder is not null && IsInside(chosen, _store.Root)) throw new BoardException(400, "This folder is for the board server's own files. Choose another one.");
        }
        if (settings.On)
        {
            var folder = FolderOf(settings);
            try { await Task.Run(() => TryFolder(folder)); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException) { throw new BoardException(400, Explain(e, folder)); }
        }
        await _one.WaitAsync();
        try
        {
            var before = _state;
            // A new time starts with the next night. A new folder doesn't: if the last backup failed, it's tried there right away.
            var since = settings.On && (!before.Settings.On || before.Settings.Time != settings.Time) ? now : before.Since;
            await SaveAsync(before with { Settings = settings, Since = since, ProblemAt = null, Problem = null }, must: true);
            return Status();
        }
        finally { _one.Release(); }
    }

    private static string? Mistake(NightlySettings settings) =>
        !TimeOnly.TryParseExact(settings.Time, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out _) ? "Enter a time, such as 02:00."
        : settings.Keep is < 1 or > 60 ? "Keep from 1 to 60 backups."
        : null;

    /// <summary>The nightly backups of this server, newest first.</summary>
    public async Task<List<NightlyFile>> ListAsync()
    {
        var folder = FolderOf(_state.Settings);
        try { return await Task.Run(() => OwnFiles(folder).Select(f => new NightlyFile(f.Name, f.LastWriteTimeUtc, f.Length)).ToList()); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { throw new BoardException(400, Explain(e, folder)); }
    }

    /// <summary>Tells what a restore of one of them would do. After that it goes like any other backup.</summary>
    public async Task<BackupReport> OpenAsync(string name, CancellationToken ct)
    {
        var folder = FolderOf(_state.Settings);
        if (!OwnFile.IsMatch(name)) throw new BoardException(404, "There is no such backup.");
        try
        {
            await using var file = await Task.Run(() => BoardStore.OpenShared(Path.Combine(folder, name)), ct);
            return await _store.CheckBackupAsync(file, ct);
        }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { throw new BoardException(404, "This backup isn't there anymore."); }
        catch (UnauthorizedAccessException e) { throw new BoardException(400, Explain(e, folder)); }
    }

    /// <summary>The last time, up to now, that a backup should have started.</summary>
    private DateTimeOffset LastMoment(string time, DateTimeOffset now)
    {
        var at = TimeOnly.ParseExact(time, "HH:mm", CultureInfo.InvariantCulture);
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, _zone).DateTime);
        for (var day = today; ; day = day.AddDays(-1))
        {
            var local = day.ToDateTime(at);
            // When the clock goes forward this time may not exist, so then it's an hour later.
            if (_zone.IsInvalidTime(local)) local = local.AddHours(1);
            var moment = new DateTimeOffset(local, _zone.GetUtcOffset(local));
            if (moment <= now) return moment;
        }
    }

    private static List<FileInfo> OwnFiles(string folder)
    {
        var directory = new DirectoryInfo(folder);
        // The time is in the name, so this is by age.
        return directory.Exists ? [.. directory.EnumerateFiles("*.zip").Where(f => OwnFile.IsMatch(f.Name)).OrderByDescending(f => f.Name, StringComparer.OrdinalIgnoreCase)] : [];
    }

    private static void DeleteOld(string folder, int keep)
    {
        foreach (var file in OwnFiles(folder).Skip(keep)) file.Delete();
    }

    /// <summary>Removes half-written files from when the computer was turned off during a backup.</summary>
    private static void DeleteLeftovers(string folder)
    {
        foreach (var file in new DirectoryInfo(folder).EnumerateFiles("*.tmp").Where(f => Regex.Match(f.Name, @"^(.+\.zip)\.[0-9a-f]{32}\.tmp$") is { Success: true } m && OwnFile.IsMatch(m.Groups[1].Value)).ToList())
            try { file.Delete(); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    private static void TryFolder(string folder)
    {
        Directory.CreateDirectory(folder);
        var path = Path.Combine(folder, $"video-board-test-{Guid.NewGuid():N}.tmp");
        File.WriteAllText(path, "The board server checks whether it can save backups here.");
        File.Delete(path);
    }

    /// <summary>A full disk would also stop the board server itself, so it leaves some room on its own.</summary>
    private void CheckRoom(string folder)
    {
        long free;
        try { free = new DriveInfo(folder).AvailableFreeSpace; }
        // Folders on another computer don't say. If there isn't enough room, writing the file fails.
        catch (Exception e) when (e is ArgumentException or IOException or UnauthorizedAccessException) { return; }
        var needed = _store.MediaSize() + (OnServerDisk(folder) ? RoomToLeave : 0);
        if (free < needed) throw new BoardException(400, NoRoom(folder));
    }

    private static string NoRoom(string folder) => $"There isn't enough room in {folder}. Keep fewer backups, delete old files there, or choose another drive.";

    private bool OnServerDisk(string folder) => string.Equals(Path.GetPathRoot(folder), Path.GetPathRoot(_store.Root), StringComparison.OrdinalIgnoreCase);

    internal static bool SamePath(string a, string b) => string.Equals(Path.GetFullPath(a), Path.GetFullPath(b), OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);

    internal static bool IsInside(string folder, string parent)
    {
        for (var at = folder; at is not null; at = Path.GetDirectoryName(at)) if (SamePath(at, parent)) return true;
        return false;
    }

    private static string Explain(Exception e, string folder) => e switch
    {
        BoardException => e.Message,
        // The disk is full, by its Windows and Linux numbers.
        IOException when (e.HResult & 0xFFFF) is 0x27 or 0x70 or 28 => NoRoom(folder),
        UnauthorizedAccessException => $"The board server isn't allowed to save in {folder}. Give it permission there, or choose another folder.",
        FileNotFoundException => "A picture or video was deleted while the backup was made.",
        JsonException => "One of the board server's own files is damaged, so it can't be put in a backup.",
        DirectoryNotFoundException or DriveNotFoundException => $"The board server can't find {folder}. Is the drive connected? For a folder on another computer, enter \\\\computer\\folder instead of a drive letter.",
        _ when folder.StartsWith(@"\\", StringComparison.Ordinal) => $"The board server can't use {folder}. Is that computer on, and may this computer save there? ({e.Message})",
        _ => $"The board server can't save in {folder}. ({e.Message})",
    };

    private State? Load()
    {
        try { return File.Exists(StatePath) && JsonSerializer.Deserialize<State>(File.ReadAllText(StatePath), Json) is { Settings: not null } state && Mistake(state.Settings) is null ? state : null; }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException)
        {
            _log.LogError(e, "The settings of the nightly backup can't be read, so it uses the standard ones.");
            return null;
        }
    }

    /// <param name="must">Fail if it can't be saved. Otherwise it's only remembered until the server stops, such as when the disk is full.</param>
    private async Task SaveAsync(State state, bool must = false)
    {
        try { await AtomicFile.WriteAsync(StatePath, JsonSerializer.SerializeToUtf8Bytes(state, Json)); }
        catch (Exception e) when (!must && (e is IOException or UnauthorizedAccessException)) { _log.LogError(e, "Can't save when the nightly backup was made."); }
        _state = state;
    }
}
