using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using VideoBoard.Core;

namespace VideoBoard.Server;

/// <param name="AddNew">False to only change items that are in the list already, for a system that sends everything it has.</param>
/// <param name="Limit">A price that changes by more than this many percent waits for someone's OK, and so does a price of zero. 0 turns that off.</param>
/// <param name="Columns">Null if the files use the board's own names, like Import a file does.</param>
public sealed record FolderSettings(bool On = false, string? Folder = null, bool AddNew = true, int Limit = 50, ColumnSetup? Columns = null);
/// <param name="AlsoExisting">Go ahead even though there are files in the folder already.</param>
public sealed record FolderRequest(FolderSettings Settings, bool AlsoExisting = false);
/// <param name="Outcome">"imported", "waiting", "failed", "rejected", or "replaced" if a newer file with the same name came before anyone said yes.</param>
/// <param name="Skipped">Items in the file that aren't in the list, if those aren't added.</param>
/// <param name="Screens">How many screens got new prices.</param>
/// <param name="Several">Prices for more than one, such as 3 for 5.00.</param>
public sealed record FolderEntry(string Id, DateTimeOffset At, string File, string Outcome, int Added = 0, int Changed = 0, int Skipped = 0, int Screens = 0, List<string>? Messages = null, int Several = 0);
/// <param name="Newer">True if other files were imported after this one came, so it may bring back older prices.</param>
public sealed record WaitingFile(string Id, string File, DateTimeOffset At, int ToCheck, bool Newer);
public sealed record PriceAlarm(string Id, string Name, string Field, decimal? From, decimal? To);
/// <param name="Tag">Changes when the report does.</param>
public sealed record FolderReport(string File, DateTimeOffset At, bool Newer, ImportReport Import, int Skipped, List<PriceAlarm> Alarms, string Tag, int Several = 0);
/// <param name="Failed">Files that went wrong and that nobody has looked at yet.</param>
/// <param name="Problem">Why files can't be imported at all at the moment.</param>
public sealed record FolderStatus(FolderSettings Settings, List<WaitingFile> Waiting, List<string> Failed, List<FolderEntry> Recent, DateTimeOffset? ProblemAt, string? Problem, bool Emails);

/// <summary>
/// Imports the item files that appear in a folder and sends the new prices to the screens. A file with a strange price waits
/// for someone's OK. Files that are done go to a folder inside it, so what's left there still has to be imported.
/// </summary>
public sealed partial class FolderImport : BackgroundService
{
    private const string Done = "Done", Problems = "Problems", ToApprove = "Waiting";
    private const string Rejected = "Someone looked at this file in the editor and chose not to import it.";
    private const long Largest = 30 * 1024 * 1024;
    private static readonly TimeSpan EmailEvery = TimeSpan.FromHours(1), KeepFor = TimeSpan.FromDays(30);
    // A computer that is off at night is no reason for an email.
    private static readonly TimeSpan MissingFor = TimeSpan.FromHours(24), BusyFor = TimeSpan.FromMinutes(15);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    private sealed record Held(string Id, string File, string Path, string Hash, DateTimeOffset At, int ToCheck, bool Newer = false);
    /// <summary>A file that is finished but can't be moved. It must not be imported again.</summary>
    /// <param name="To">The folder it should go to. Null to leave it here.</param>
    private sealed record Stuck(string File, long Length, DateTime Modified, string? To);
    /// <param name="News">What still has to be emailed.</param>
    /// <param name="SendDue">Set before items are saved, so that a power cut in between can't keep new prices from the screens.</param>
    private sealed record State(FolderSettings Settings, List<Held> Held, List<string> Failed, List<FolderEntry> Recent, List<string> News, List<Stuck> Stuck,
        DateTimeOffset? EmailedAt = null, bool SendDue = false, string? SendProblem = null, DateTimeOffset? ProblemAt = null, string? Problem = null, bool ProblemTold = false);
    private sealed record Seen(long Length, DateTime Modified, DateTimeOffset? BusySince = null);
    private sealed record Outcome(FolderReport? Report, List<string> Problems, bool Saved);

    private readonly BoardStore _store;
    private readonly ScreenAlerts _alerts;
    private readonly ILogger<FolderImport> _log;
    private readonly TimeZoneInfo _zone;
    private readonly TimeSpan _pace;
    private readonly TimeProvider _time;
    private readonly SemaphoreSlim _one = new(1, 1);
    private Dictionary<string, Seen> _seen = [];
    private DateOnly _cleaned;
    private State _state;

    public FolderImport(BoardStore store, ScreenAlerts alerts, IConfiguration config, TimeProvider time, ILogger<FolderImport> log)
    {
        _time = time;
        _pace = TimeSpan.FromSeconds(Math.Max(1, config.GetValue("Board:ImportSeconds", 60)));
        _store = store;
        _alerts = alerts;
        _log = log;
        _zone = TimeZoneInfo.FindSystemTimeZoneById(store.TimeZone);
        _state = Load();
    }

    // Not in a backup: that has a list of what goes in, and this isn't on it.
    private string StatePath => Path.Combine(_store.Root, "folder-import.json");

    public FolderStatus Status()
    {
        var state = _state;
        return new FolderStatus(state.Settings, [.. state.Held.Select(h => new WaitingFile(h.Id, h.File, h.At, h.ToCheck, h.Newer))], state.Failed, state.Recent,
            state.ProblemAt, state.Problem ?? state.SendProblem, _alerts.Status().Settings.On);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(_pace);
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try { await CheckAsync(DateTimeOffset.UtcNow, stoppingToken); }
                // An error that gets out of here would stop the whole board server.
                catch (Exception e) when (e is not OperationCanceledException) { _log.LogError(e, "Importing files from the folder failed."); }
            }
        }
        catch (OperationCanceledException) { }
    }

    /// <summary>Imports the files that are ready. A file is ready when it's the same as at the last check and no program is writing it.</summary>
    public async Task CheckAsync(DateTimeOffset now, CancellationToken ct = default)
    {
        await _one.WaitAsync(ct);
        try
        {
            // Files on a slow or missing network folder would otherwise hold up the caller.
            if (_state.Settings is { On: true, Folder: { } folder }) await Task.Run(() => ScanAsync(folder, now, ct), ct);
            if (_state.SendDue) await SendAsync([], now);
        }
        finally { _one.Release(); }
        await TellAsync(now, ct);
    }

    private async Task ScanAsync(string folder, DateTimeOffset now, CancellationToken ct)
    {
        string? problem = null;
        var changed = new List<string>();
        try
        {
            var files = Files(folder);
            var seen = new Dictionary<string, Seen>();
            await SettleStuckAsync(folder, files);
            foreach (var file in files.Where(f => !_state.Stuck.Any(s => IsSame(s, f))).OrderBy(f => f.LastWriteTimeUtc).ThenBy(f => f.Name, StringComparer.OrdinalIgnoreCase))
            {
                ct.ThrowIfCancellationRequested();
                var before = _seen.GetValueOrDefault(file.Name);
                var look = new Seen(file.Length, file.LastWriteTimeUtc);
                if (before is null || (before.Length, before.Modified) != (look.Length, look.Modified)) { seen[file.Name] = look; continue; }
                byte[] content;
                try { content = file.Length > Largest ? [] : await ReadAsync(file.FullName, ct); }
                catch (FileNotFoundException) { continue; }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException && Directory.Exists(folder))
                {
                    // Something else still has it open. That's normal for a while.
                    seen[file.Name] = look with { BusySince = before.BusySince ?? now };
                    if (e is UnauthorizedAccessException || now - seen[file.Name].BusySince >= BusyFor) problem = e is UnauthorizedAccessException ? $"The board server isn't allowed to read {file.Name}. Give it permission in {folder}." : $"{file.Name} can't be imported, because another program keeps it open.";
                    continue;
                }
                if (await ImportAsync(file, content, folder, now) is { } id) changed.Add(id);
            }
            _seen = seen;
            if (_state.Stuck.FirstOrDefault(s => s.To is not null) is { } stuck) problem ??= $"{stuck.File} is finished, but it can't be moved to the folder {stuck.To}. Delete it yourself, or allow the board server to move files in {folder}.";
            CleanUp(folder, now);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { problem = Explain(e, folder); _log.LogError(e, "{Problem}", problem); }
        if (changed.Count > 0) await SendAsync(changed, now);
        await RememberProblemAsync(problem, now);
    }

    private async Task RememberProblemAsync(string? problem, DateTimeOffset now)
    {
        DateTimeOffset? since = problem is null ? null : _state.ProblemAt ?? now;
        var tell = problem is not null && !_state.ProblemTold && now - since >= MissingFor;
        if (problem == _state.Problem && !tell) return;
        await SaveAsync(_state with { Problem = problem, ProblemAt = since, ProblemTold = problem is not null && (_state.ProblemTold || tell), News = tell ? [.. _state.News, $"No price files can be imported. {problem}"] : _state.News });
    }

    /// <returns>The id of its entry if items changed.</returns>
    private async Task<string?> ImportAsync(FileInfo file, byte[] content, string folder, DateTimeOffset now)
    {
        var id = Guid.NewGuid().ToString("N");
        var due = _state.SendDue;
        await SaveAsync(_state with { SendDue = true }, must: true);
        Outcome outcome;
        try
        {
            outcome = file.Length > Largest ? new Outcome(null, ["This file is larger than 30 MB. Leave out what the board doesn't need."], false)
                : await DecideAsync(content, new Held(id, file.Name, "", "", now, 0), report => report.Alarms.Count == 0 && report.Import.Warnings.Count == 0 || _state.Settings.Limit == 0);
        }
        catch { await SaveAsync(_state with { SendDue = due }); throw; }
        var changes = outcome.Saved && outcome.Report!.Import is { Added: var added, Changed: var updated } && added.Count + updated.Count > 0;
        if (!changes) await SaveAsync(_state with { SendDue = due });

        if (outcome.Problems.Count > 0)
        {
            var stored = Finish(file, folder, Problems, now, out var stuck);
            if (stored is not null) WriteNote(stored, outcome.Problems);
            _log.LogError("{File} isn't imported. {Problem}", file.Name, outcome.Problems[0]);
            await AddAsync(new FolderEntry(id, now, file.Name, "failed", Messages: Short(outcome.Problems)), stuck, state => state with
            {
                Failed = [.. state.Failed.Where(f => !Same(f, file.Name)).TakeLast(19), file.Name],
                News = [.. state.News, $"{file.Name} isn't imported. {string.Join(" ", outcome.Problems.Take(3))}{(outcome.Problems.Count > 3 ? $" And {outcome.Problems.Count - 3} more." : "")}"],
            });
            return null;
        }
        await ReplaceHeldAsync(file.Name, now);
        var report = outcome.Report!;
        if (!outcome.Saved)
        {
            var stored = Finish(file, folder, ToApprove, now, out var stuck);
            var toCheck = report.Alarms.Count + report.Import.Warnings.Count;
            var held = new Held(id, file.Name, stored ?? file.FullName, Convert.ToHexStringLower(SHA256.HashData(content)), now, toCheck);
            await AddAsync(Entry(id, file.Name, "waiting", report, now), stuck is null ? null : stuck with { To = null }, state => state with
            {
                Held = [.. state.Held, held],
                Failed = [.. state.Failed.Where(f => !Same(f, file.Name))],
                News = [.. state.News, $"{file.Name} waits for someone's OK. {string.Join(" ", report.Alarms.Take(3).Select(Describe).Concat(report.Import.Warnings).Take(3))}{(toCheck > 3 ? $" And {toCheck - 3} more." : "")}"],
            });
            return null;
        }
        Finish(file, folder, Done, now, out var left);
        _log.LogInformation("Imported {File}: {Added} new, {Changed} changed", file.Name, report.Import.Added.Count, report.Import.Changed.Count);
        await AddAsync(Entry(id, file.Name, "imported", report, now), left, state => state with
        {
            Failed = [.. state.Failed.Where(f => !Same(f, file.Name))],
            Held = changes ? [.. state.Held.Select(h => h with { Newer = true })] : state.Held,
        });
        return changes ? id : null;
    }

    private static FolderEntry Entry(string id, string file, string outcome, FolderReport report, DateTimeOffset now) =>
        new(id, now, file, outcome, report.Import.Added.Count, report.Import.Changed.Count, report.Skipped, Several: report.Several);

    /// <summary>Works out what a file does, and does it if that's fine.</summary>
    private async Task<Outcome> DecideAsync(byte[] content, Held held, Func<FolderReport, bool> isFine)
    {
        var settings = _state.Settings;
        List<ItemRow> rows;
        try { rows = ItemColumns.Read(content, settings.Columns); }
        catch (BoardException e) { return new Outcome(null, [.. e.Errors], false); }
        return await _store.ImportItemsAsync(current =>
        {
            var (known, skipped) = Match(rows, current, settings.AddNew);
            if (known.Count == 0) return (null, new Outcome(null, ["None of the codes in this file are in your item list, and new items aren't added. Check which column has the code."], false));
            if (settings.Columns?.SaleNow == true) known = ItemColumns.StartSales(known, current, Today());
            var (items, import) = ItemImport.Plan(current, known);
            if (import.Problems.Count > 0) return (null, new Outcome(null, import.Problems, false));
            var codes = known.Select(r => r.Values.First(v => ItemFields.Key(v.Key) is "code" or "id" or "upc").Value.Trim()).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var several = items.Where(i => codes.Contains(i.Id)).Sum(i => (i.Deal is null ? 0 : 1) + (i.SaleDeal is null ? 0 : 1));
            var report = new FolderReport(held.File, held.At, held.Newer, import, skipped, Alarms(current, items, settings.Limit), "", several);
            // What isn't in the file has no influence on what it does.
            report = report with { Import = import with { NotInFile = [] } };
            report = report with { Tag = Convert.ToHexStringLower(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(report, Json))) };
            var save = isFine(report);
            return (save && import.Added.Count + import.Changed.Count > 0 ? items : null, new Outcome(report, [], save));
        });
    }

    /// <summary>The date in the store.</summary>
    private string Today() => TimeZoneInfo.ConvertTime(_time.GetUtcNow(), _zone).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>
    /// Gives the rows the codes as they are in the list. Systems differ in how many zeros they put in front, so without an exact
    /// match those don't count, unless that could be more than one item.
    /// </summary>
    private static (List<ItemRow> Rows, int Skipped) Match(List<ItemRow> rows, List<Item> current, bool addNew)
    {
        static bool IsCode(string field) => ItemFields.Key(field) is "code" or "id" or "upc";
        static string? Bare(string code) => code.Length > 0 && code.All(char.IsAsciiDigit) ? code.TrimStart('0') : null;
        var exact = current.Select(i => i.Id).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var bare = current.Where(i => Bare(i.Id) is { Length: > 0 }).ToLookup(i => Bare(i.Id)!, i => i.Id);
        var result = new List<ItemRow>();
        var skipped = 0;
        foreach (var row in rows)
        {
            var code = row.Values.FirstOrDefault(v => IsCode(v.Key)).Value?.Trim() ?? "";
            if (code == "" || exact.Contains(code)) { result.Add(row); continue; }
            if (Bare(code) is { Length: > 0 } digits && bare[digits].ToList() is [var known]) result.Add(row with { Values = [.. row.Values.Select(v => IsCode(v.Key) ? new(v.Key, known) : v)] });
            else if (addNew) result.Add(row);
            else skipped++;
        }
        return (result, skipped);
    }

    /// <summary>The prices that look like a mistake, such as a decimal point in the wrong place.</summary>
    private static List<PriceAlarm> Alarms(List<Item> before, List<Item> after, int limit)
    {
        var alarms = new List<PriceAlarm>();
        if (limit == 0) return alarms;
        var old = before.ToDictionary(i => i.Id, StringComparer.OrdinalIgnoreCase);
        bool Strange(decimal? from, decimal? to) => to != from && (to == 0 || from > 0 && to is { } now && Math.Abs(now - from.Value) * 100 > from * limit);
        foreach (var item in after)
        {
            var was = old.GetValueOrDefault(item.Id);
            if (ReferenceEquals(was, item)) continue;
            // A price that disappears leaves a hole in the menu.
            if (Strange(was?.Price, item.Price) || was?.Price > 0 && item.Price is null) alarms.Add(new PriceAlarm(item.Id, item.Name, "Price", was?.Price, item.Price));
            // The first sale price has nothing before it, so then the regular price tells whether it makes sense.
            if (was?.SalePrice != item.SalePrice && Strange(was?.SalePrice ?? item.Price, item.SalePrice)) alarms.Add(new PriceAlarm(item.Id, item.Name, "Sale price", was?.SalePrice, item.SalePrice));
        }
        return alarms;
    }

    private static string Describe(PriceAlarm alarm)
    {
        static string Money(decimal? value) => value?.ToString("0.00", CultureInfo.InvariantCulture) ?? "empty";
        return alarm.From is null ? $"{alarm.Name}: {alarm.Field.ToLowerInvariant()} {Money(alarm.To)}." : $"{alarm.Name}: {alarm.Field.ToLowerInvariant()} from {Money(alarm.From)} to {Money(alarm.To)}.";
    }

    /// <summary>Sends the new prices. If that fails it's tried again at every check, because the items are saved already.</summary>
    private async Task<int> SendAsync(List<string> entries, DateTimeOffset now)
    {
        try
        {
            var releases = await _store.UpdateItemsOnScreensAsync();
            await SaveAsync(_state with { SendDue = false, SendProblem = null, Recent = [.. _state.Recent.Select(e => entries.Contains(e.Id) ? e with { Screens = releases.Count } : e)] });
            return releases.Count;
        }
        catch (Exception e) when (e is BoardException or IOException or UnauthorizedAccessException)
        {
            var problem = $"New prices were imported, but they can't be sent to the screens. {e.Message}";
            if (problem != _state.SendProblem)
            {
                _log.LogError(e, "{Problem}", problem);
                await SaveAsync(_state with { SendProblem = problem, News = [.. _state.News, problem] });
            }
            return 0;
        }
    }

    /// <summary>Emails what happened, if there are emails. At most once an hour, so a system that keeps sending bad files doesn't fill a mailbox.</summary>
    private async Task TellAsync(DateTimeOffset now, CancellationToken ct)
    {
        var news = _state.News;
        if (news.Count == 0 || now - _state.EmailedAt < EmailEvery && now >= _state.EmailedAt) return;
        var body = new StringBuilder().AppendLine("About the price files that the video board imports from a folder:").AppendLine()
            .AppendJoin(Environment.NewLine, news.TakeLast(20).Select(n => $"- {n}")).AppendLine().AppendLine()
            .AppendLine("Open the editor and press Items to see more, and to say yes or no to a file that waits. Until then the TVs keep the prices they have.").AppendLine()
            .AppendLine("A file that isn't imported is in the folder Problems, with a note that says why. Correct it and put it back in the folder above that.");
        var sent = await _alerts.TellAsync(news.Count == 1 ? "A price file needs attention" : "Price files need attention", body.ToString(), now, ct);
        if (sent == false) return;
        await _one.WaitAsync(ct);
        try { await SaveAsync(_state with { News = [.. _state.News.Skip(news.Count)], EmailedAt = sent == true ? now : _state.EmailedAt }); }
        finally { _one.Release(); }
    }

    // ---- What people do in the editor

    /// <summary>Tells what a file that waits would do now.</summary>
    public async Task<FolderReport> LookAsync(string id)
    {
        await _one.WaitAsync();
        try
        {
            var held = Find(id);
            var outcome = await DecideAsync(await ReadHeldAsync(held), held, _ => false);
            return outcome.Report ?? throw new BoardException(400, [.. outcome.Problems]);
        }
        finally { _one.Release(); }
    }

    public async Task<FolderStatus> ApproveAsync(string id, string tag, DateTimeOffset now)
    {
        await _one.WaitAsync();
        try
        {
            var held = Find(id);
            var content = await ReadHeldAsync(held);
            var due = _state.SendDue;
            await SaveAsync(_state with { SendDue = true }, must: true);
            Outcome outcome;
            try { outcome = await DecideAsync(content, held, report => report.Tag == tag); }
            catch { await SaveAsync(_state with { SendDue = due }); throw; }
            if (!outcome.Saved)
            {
                await SaveAsync(_state with { SendDue = due });
                throw outcome.Problems.Count > 0 ? new BoardException(400, [.. outcome.Problems]) : new BoardException(409, "The item list or the settings changed since you opened this. Look at the prices again.");
            }
            await Task.Run(() => MoveHeld(held, Done, now));
            await AddAsync(Entry(held.Id, held.File, "imported", outcome.Report!, now), null, state => state with { Held = [.. state.Held.Where(h => h.Id != id).Select(h => h with { Newer = true })] });
            await SendAsync([held.Id], now);
            return Status();
        }
        finally { _one.Release(); }
    }

    public async Task<FolderStatus> RejectAsync(string id, DateTimeOffset now)
    {
        await _one.WaitAsync();
        try
        {
            var held = Find(id);
            await Task.Run(() => { if (MoveHeld(held, Problems, now) is { } stored) WriteNote(stored, [Rejected]); });
            await AddAsync(new FolderEntry(id, now, held.File, "rejected"), null, state => state with { Held = [.. state.Held.Where(h => h.Id != id)] });
            return Status();
        }
        finally { _one.Release(); }
    }

    /// <summary>Someone knows about the files that failed, so the editor doesn't have to point at them anymore.</summary>
    public async Task<FolderStatus> SeenAsync()
    {
        await _one.WaitAsync();
        try { await SaveAsync(_state with { Failed = [] }); return Status(); }
        finally { _one.Release(); }
    }

    /// <summary>Saves the settings, once it's sure that the folder can be used.</summary>
    public async Task<FolderStatus> ChangeAsync(FolderRequest request)
    {
        var settings = request.Settings with { Folder = string.IsNullOrWhiteSpace(request.Settings.Folder) ? null : request.Settings.Folder.Trim().Trim('"') };
        if (Mistakes(settings) is { Count: > 0 } mistakes) throw new BoardException(400, [.. mistakes]);
        if (settings.Folder is { } chosen)
        {
            if (!Path.IsPathFullyQualified(chosen)) throw new BoardException(400, OperatingSystem.IsWindows() ? @"Enter the whole folder, such as C:\PriceFiles or \\computer\folder." : "Enter the whole folder, such as /srv/prices.");
            try { chosen = Path.TrimEndingDirectorySeparator(Path.GetFullPath(chosen)); }
            catch (Exception e) when (e is ArgumentException or IOException) { throw new BoardException(400, "This isn't a folder name that can be used."); }
            if (NightlyBackup.IsInside(chosen, _store.Root)) throw new BoardException(400, "This folder is for the board server's own files. Choose another one.");
            settings = settings with { Folder = chosen };
        }
        await _one.WaitAsync();
        try
        {
            var before = _state.Settings;
            var starts = settings.On && (!before.On || before.Folder is null || !NightlyBackup.SamePath(before.Folder, settings.Folder!));
            if (settings.On)
            {
                List<FileInfo> files;
                try { files = await Task.Run(() => { TryFolder(settings.Folder!); return Files(settings.Folder!); }); }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException) { throw new BoardException(400, Explain(e, settings.Folder!)); }
                // Someone who picks the wrong folder would otherwise have old files imported and moved.
                if (starts && files.Count > 0 && !request.AlsoExisting)
                    throw new BoardException(409, $"{(files.Count == 1 ? "There is already 1 price file" : $"There are already {files.Count} files")} in this folder: {string.Join(", ", files.Take(5).Select(f => f.Name))}{(files.Count > 5 ? " and more" : "")}. {(files.Count == 1 ? "It will" : "They will")} be imported too.");
            }
            await SaveAsync(_state with { Settings = settings, Problem = null, ProblemAt = null, ProblemTold = false, Stuck = starts ? [] : _state.Stuck }, must: true);
            if (starts) _seen = [];
            return Status();
        }
        finally { _one.Release(); }
    }

    private static List<string> Mistakes(FolderSettings settings)
    {
        var errors = new List<string>();
        if (settings.On && settings.Folder is null) errors.Add("Enter the folder where the files come.");
        if (settings.Limit is < 0 or > 500) errors.Add("The limit must be from 1 to 500 percent, or 0 to turn the check off.");
        if (settings.Columns is { } columns) errors.AddRange(ItemColumns.Mistakes(columns));
        return errors;
    }

    // ---- Files

    private static List<FileInfo> Files(string folder) =>
        [.. new DirectoryInfo(folder).EnumerateFiles().Where(f => f.Extension.ToLowerInvariant() is ".csv" or ".txt" or ".json" or ".xml" && f.Name[0] is not ('.' or '~') && !f.Attributes.HasFlag(FileAttributes.Hidden) && f.LinkTarget is null)];

    private static async Task<byte[]> ReadAsync(string path, CancellationToken ct)
    {
        // Nobody else may have it open, so it isn't read while another program is still writing it.
        await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.None);
        var content = new MemoryStream();
        await stream.CopyToAsync(content, ct);
        return content.ToArray();
    }

    private static bool IsSame(Stuck stuck, FileInfo file) => Same(stuck.File, file.Name) && stuck.Length == file.Length && stuck.Modified == file.LastWriteTimeUtc;
    private static bool Same(string a, string b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);

    /// <summary>Tries again to move files that are finished, and forgets those that are gone or were replaced.</summary>
    private async Task SettleStuckAsync(string folder, List<FileInfo> files)
    {
        if (_state.Stuck.Count == 0) return;
        var left = new List<Stuck>();
        foreach (var stuck in _state.Stuck)
        {
            if (files.Find(f => IsSame(stuck, f)) is not { } file) continue;
            if (stuck.To is null) { if (_state.Held.Any(h => h.Path == file.FullName)) { left.Add(stuck); continue; } }
            if (Finish(file, folder, stuck.To ?? Done, DateTimeOffset.UtcNow, out _) is null) left.Add(stuck with { To = stuck.To ?? Done });
            else files.Remove(file);
        }
        if (!left.SequenceEqual(_state.Stuck)) await SaveAsync(_state with { Stuck = left });
    }

    /// <summary>Moves a file that is finished out of the way.</summary>
    /// <returns>Where it is now, or null if it can't be moved.</returns>
    private string? Finish(FileInfo file, string folder, string to, DateTimeOffset now, out Stuck? stuck)
    {
        stuck = null;
        var (length, modified) = (file.Length, file.LastWriteTimeUtc);
        try { return Move(file.FullName, file.Name, Path.Combine(folder, to), now); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            _log.LogError(e, "Can't move {File} to {Folder}", file.Name, to);
            stuck = new Stuck(file.Name, length, modified, to);
            return null;
        }
    }

    /// <summary>With the time in its name, because the next file often has the same one.</summary>
    private string Move(string path, string name, string folder, DateTimeOffset now)
    {
        Directory.CreateDirectory(folder);
        var stem = $"{Path.GetFileNameWithoutExtension(name)} {TimeZoneInfo.ConvertTime(now, _zone).ToString("yyyy-MM-dd HHmm", CultureInfo.InvariantCulture)}";
        for (var n = 1; ; n++)
        {
            var target = Path.Combine(folder, $"{stem}{(n == 1 ? "" : $" ({n})")}{Path.GetExtension(name)}");
            if (File.Exists(target)) continue;
            File.Move(path, target);
            return target;
        }
    }

    private Held Find(string id) => _state.Held.Find(h => h.Id == id) ?? throw new BoardException(404, "This file doesn't wait anymore. Someone else may have looked at it, or a newer one came.");

    private static async Task<byte[]> ReadHeldAsync(Held held)
    {
        try
        {
            var content = await Task.Run(() => File.ReadAllBytesAsync(held.Path));
            if (Convert.ToHexStringLower(SHA256.HashData(content)) == held.Hash) return content;
            throw new BoardException(400, $"{held.File} was changed while it waited. Choose not to import it, and put the changed file in the folder again.");
        }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { throw new BoardException(400, $"{held.File} isn't in the folder {ToApprove} anymore, so it can't be imported."); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { throw new BoardException(400, $"The board server can't read {held.File}. ({e.Message})"); }
    }

    private string? MoveHeld(Held held, string to, DateTimeOffset now)
    {
        // One that couldn't be moved is still in the folder itself. The next check moves that.
        if (Path.GetDirectoryName(held.Path) is not { } at || !Same(Path.GetFileName(at), ToApprove)) return null;
        try { return Move(held.Path, held.File, Path.Combine(Path.GetDirectoryName(at)!, to), now); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { _log.LogError(e, "Can't move {File} to {Folder}", held.File, to); return null; }
    }

    /// <summary>A newer file with the same name takes the place of one that still waits.</summary>
    private async Task ReplaceHeldAsync(string name, DateTimeOffset now)
    {
        foreach (var held in _state.Held.Where(h => Same(h.File, name)).ToList())
        {
            MoveHeld(held, Done, now);
            await AddAsync(new FolderEntry(held.Id, held.At, held.File, "replaced"), null, state => state with { Held = [.. state.Held.Where(h => h.Id != held.Id)] });
        }
    }

    private void WriteNote(string stored, List<string> problems)
    {
        var text = new StringBuilder().AppendLine($"{Path.GetFileName(stored)} wasn't imported. Nothing in it was changed on the board.").AppendLine()
            .AppendJoin(Environment.NewLine, problems.Select(p => $"- {p}")).AppendLine().AppendLine()
            .AppendLine("Correct the file and put it back in the folder above this one.");
        try { File.WriteAllText($"{stored}.problem.txt", text.ToString()); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { _log.LogError(e, "Can't write why {File} wasn't imported", stored); }
    }

    /// <summary>Deletes files that were moved more than 30 days ago. Only those with a name that this class gave them.</summary>
    private void CleanUp(string folder, DateTimeOffset now)
    {
        var today = DateOnly.FromDateTime(now.UtcDateTime);
        if (_cleaned == today) return;
        foreach (var directory in new[] { Done, Problems }.Select(f => new DirectoryInfo(Path.Combine(folder, f))).Where(d => d.Exists))
            foreach (var file in directory.EnumerateFiles().ToList())
                if (Finished().Match(file.Name) is { Success: true } match && DateTime.TryParseExact(match.Groups[1].Value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var moved) && now.UtcDateTime - moved > KeepFor + TimeSpan.FromDays(1))
                    try { file.Delete(); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { _log.LogError(e, "Can't delete {File}", file.FullName); }
        _cleaned = today;
    }

    [GeneratedRegex(@" (\d{4}-\d\d-\d\d) \d{4}( \(\d+\))?\.(csv|txt|json|xml)(\.problem\.txt)?\z", RegexOptions.IgnoreCase)]
    private static partial Regex Finished();

    /// <summary>Does everything there that an import needs.</summary>
    private static void TryFolder(string folder)
    {
        Directory.CreateDirectory(folder);
        foreach (var inside in new[] { Done, Problems, ToApprove }) Directory.CreateDirectory(Path.Combine(folder, inside));
        var name = $"video-board-test-{Guid.NewGuid():N}.tmp";
        File.WriteAllText(Path.Combine(folder, name), "The board server checks whether it can move files here.");
        File.Move(Path.Combine(folder, name), Path.Combine(folder, Done, name));
        File.Delete(Path.Combine(folder, Done, name));
    }

    private static string Explain(Exception e, string folder) => e switch
    {
        IOException when (e.HResult & 0xFFFF) is 0x27 or 0x70 or 28 => "There isn't enough room on the disk to import files.",
        UnauthorizedAccessException => $"The board server isn't allowed to read and move files in {folder}. Give it permission there, or choose another folder.",
        DirectoryNotFoundException or DriveNotFoundException => $"The board server can't find {folder}. Is the drive connected? For a folder on another computer, enter \\\\computer\\folder instead of a drive letter.",
        _ when folder.StartsWith(@"\\", StringComparison.Ordinal) => $"The board server can't use {folder}. Is that computer on, and may this computer use the folder? ({e.Message})",
        _ => $"The board server can't use {folder}. ({e.Message})",
    };

    // ---- State

    private static List<string> Short(List<string> problems) => problems.Count <= 20 ? problems : [.. problems.Take(20), $"And {problems.Count - 20} more. The note next to the file has them all."];

    private Task AddAsync(FolderEntry entry, Stuck? stuck, Func<State, State> change) => SaveAsync(change(_state with
    {
        Recent = [entry, .. _state.Recent.Where(e => e.Id != entry.Id).Take(19)],
        Stuck = stuck is null ? _state.Stuck : [.. _state.Stuck, stuck],
    }));

    private State Load()
    {
        try
        {
            if (!File.Exists(StatePath)) return new State(new FolderSettings(), [], [], [], [], []);
            if (JsonSerializer.Deserialize<State>(File.ReadAllText(StatePath), Json) is { Settings: not null, Held: not null, Failed: not null, Recent: not null, News: not null, Stuck: not null } state
                && state.Settings.Columns is null or { Match: not null } && Mistakes(state.Settings).Count == 0) return state;
            _log.LogError("The settings in {Path} are damaged.", StatePath);
        }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException) { _log.LogError(e, "Can't read {Path}.", StatePath); }
        // It must not go unnoticed that no files are imported anymore.
        return new State(new FolderSettings(), [], [], [], [], [], ProblemAt: DateTimeOffset.UtcNow, Problem: "The settings for importing from a folder were damaged, so it's off. Enter them again.");
    }

    /// <param name="must">Fail if it can't be saved. Otherwise it's only remembered until the server stops, such as when the disk is full.</param>
    private async Task SaveAsync(State state, bool must = false)
    {
        if (state.News.Count > 50) state = state with { News = [.. state.News.TakeLast(50)] };
        try { await AtomicFile.WriteAsync(StatePath, JsonSerializer.SerializeToUtf8Bytes(state, Json)); }
        catch (Exception e) when (!must && (e is IOException or UnauthorizedAccessException)) { _log.LogError(e, "Can't save which files were imported."); }
        _state = state;
    }
}
