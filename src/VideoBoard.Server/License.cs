using System.Text.Json;
using VideoBoard.Core;

namespace VideoBoard.Server;

/// <param name="State">"none" without a key, "new" before the first answer about it, "valid", "unreachable" or "refused".</param>
/// <param name="Key">Null for someone who may not change it.</param>
/// <param name="Screens">How many screens the license has. Null until the license server said so once.</param>
/// <param name="Used">The screens that are turned on.</param>
/// <param name="Confirmed">When the license server last said that the license is valid.</param>
/// <param name="Problem">Why it isn't valid now, if it isn't.</param>
/// <param name="Ends">When the editor is blocked if nothing changes. Null while the license is valid.</param>
/// <param name="Warn">True if people should do something about it.</param>
/// <param name="Blocked">The time to solve it is over.</param>
/// <param name="ScreensStopped">Blocked, and the screens don't show slides either.</param>
/// <param name="MustChoose">There are more screens on than the license has. None shows slides until someone chose which ones stay.</param>
public sealed record LicenseStatus(string State, string? Key, string? Plan, int? Screens, int Used, DateTimeOffset? Confirmed, DateTimeOffset? Tried, string? Problem, DateTimeOffset? Ends, bool Warn, bool Blocked, bool ScreensStopped, bool MustChoose);

/// <summary>
/// The license of this store. The board server asks the license server about it once a day, and the screens follow the board server.
/// A license that stops working doesn't stop the store right away: there is some time to solve it first.
/// </summary>
public sealed class License : BackgroundService
{
    /// <summary>How long everything goes on when the license server can't be reached, or when there is no key yet.</summary>
    public static readonly TimeSpan Grace = TimeSpan.FromDays(14);
    /// <summary>How long everything goes on after a license that worked is turned off.</summary>
    public static readonly TimeSpan RefusedGrace = TimeSpan.FromDays(7);
    /// <summary>What happens on the screens after that time when the license is turned off or was never entered: true stops the slides, false only shows the banner.
    /// When the license server can't be reached it's always the banner.</summary>
    private const bool RefusedStopsScreens = true;
    /// <summary>How many screens someone can add before the license server said how many there may be.</summary>
    private const int ScreensBeforeAnswer = 1;
    private static readonly TimeSpan Between = TimeSpan.FromHours(24), BetweenTries = TimeSpan.FromHours(1);
    // One missed day is no reason to worry anyone.
    private static readonly TimeSpan Quiet = TimeSpan.FromDays(2);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    /// <param name="Since">When this server first ran without a valid license. The time to solve that counts from here.</param>
    /// <param name="Screens">From the last time that a license was valid, also if the key changed since.</param>
    /// <param name="RefusedSince">Stays while the license server can't be reached, so pulling the plug doesn't help.</param>
    private sealed record Saved(DateTimeOffset Since, string? Key = null, DateTimeOffset? Confirmed = null, int? Screens = null, string? Plan = null, DateTimeOffset? RefusedSince = null, string? Refused = null, string? Unreachable = null, DateTimeOffset? Tried = null)
    {
        public string State => Key is null ? "none" : RefusedSince is not null && Refused is not null ? "refused" : Unreachable is not null ? "unreachable" : Tried is null ? "new" : "valid";

        public DateTimeOffset Ends
        {
            get
            {
                var ends = (Confirmed ?? Since) + Grace;
                return Confirmed is not null && RefusedSince is { } refused && refused + RefusedGrace < ends ? refused + RefusedGrace : ends;
            }
        }
    }

    private readonly BoardStore _store;
    private readonly LicenseServer _server;
    private readonly TimeProvider _time;
    private readonly ILogger<License> _log;
    private readonly SemaphoreSlim _one = new(1, 1);
    private Saved _saved;

    public License(BoardStore store, LicenseServer server, TimeProvider time, IConfiguration config, ILogger<License> log)
    {
        _store = store;
        _server = server;
        _time = time;
        _log = log;
        _saved = Load();
        if (KeyFromSetup() is { } key && !string.Equals(key, _saved.Key, StringComparison.OrdinalIgnoreCase)) _saved = WithKey(key);
#if DEBUG
        if (_saved.Key is null && config["Board:LicenseKey"] is { Length: > 0 } configured) _saved = WithKey(configured);
#endif
        Save(_saved);
        // Only once it's safely in the other file.
        File.Delete(SetupPath);
        store.ScreensAllowed = () => _saved.Screens ?? ScreensBeforeAnswer;
    }

    // Not in a backup: that has a list of what goes in, and this isn't on it.
    private string StatePath => Path.Combine(_store.Root, "license.json");
    /// <summary>The setup program leaves the key here.</summary>
    private string SetupPath => Path.Combine(_store.Root, "license-key.txt");

    private DateTimeOffset Now => _time.GetUtcNow();
    /// <summary>The time to solve it is over, so the editor doesn't open.</summary>
    public bool IsBlocked => _saved is { State: not "valid" } saved && Now >= saved.Ends;
    /// <summary>The screens don't show slides anymore. Otherwise, they have a banner while the editor is blocked.</summary>
    public bool StopsScreens => RefusedStopsScreens && IsBlocked && (_saved.Key is null || _saved.RefusedSince is not null);

    /// <summary>True if more screens are on than the license has.</summary>
    public bool HasTooMany(IEnumerable<Screen> screens) => _saved.Screens is { } most && screens.Count(s => s.Off != true) > most;

    public async Task<LicenseStatus> StatusAsync(bool withKey)
    {
        var saved = _saved;
        var screens = await _store.ListScreensAsync();
        var (state, isBlocked) = (saved.State, IsBlocked);
        var problem = state switch
        {
            "none" => "There is no license key yet.",
            "refused" => saved.Refused,
            "unreachable" => saved.Unreachable,
            _ => null,
        };
        var warn = state is "none" or "refused" || isBlocked || state == "unreachable" && (saved.Confirmed is null || Now - saved.Confirmed >= Quiet);
        return new LicenseStatus(state, withKey ? saved.Key : null, saved.Plan, saved.Screens, screens.Count(s => s.Off != true), saved.Confirmed, saved.Tried, problem,
            state == "valid" ? null : saved.Ends, warn, isBlocked, StopsScreens, HasTooMany(screens));
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Checked when the server starts, and then every so often. A computer that slept also catches up this way.
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        try
        {
            await TryAsync(stoppingToken);
            while (await timer.WaitForNextTickAsync(stoppingToken))
                if (IsTime()) await TryAsync(stoppingToken);
        }
        catch (OperationCanceledException) { }
    }

    private async Task TryAsync(CancellationToken ct)
    {
        try { await CheckAsync(ct); }
        // An error that gets out of here would stop the whole board server.
        catch (Exception e) when (e is not OperationCanceledException) { _log.LogError(e, "Checking the license failed."); }
    }

    private bool IsTime()
    {
        var saved = _saved;
        if (saved.Key is null) return false;
        // The clock may have been set back.
        return saved.Tried is not { } tried || tried > Now || Now - tried >= (saved.State == "valid" ? Between : BetweenTries);
    }

    /// <summary>Asks the license server now.</summary>
    public async Task CheckAsync(CancellationToken ct = default)
    {
        await _one.WaitAsync(ct);
        try
        {
            if (_saved.Key is { } key) Keep(After(_saved, await _server.AskAsync(key, ct)));
        }
        finally { _one.Release(); }
    }

    /// <summary>Starts to use another key. One that the license server refuses changes nothing. If it can't be reached, the key is checked later, and the time to do that doesn't start over.</summary>
    public async Task SetKeyAsync(string key, CancellationToken ct = default)
    {
        key = key.Trim();
        if (!IsKey(key)) throw new BoardException(400, "A license key has only letters, digits and hyphens. Copy it as you got it from GLDS.");
        await _one.WaitAsync(ct);
        try
        {
            var answer = await _server.AskAsync(key, ct);
            if (answer.Refused is not null) throw new BoardException(400, $"{answer.Refused} Check the key, or contact GLDS.");
            Keep(After(string.Equals(key, _saved.Key, StringComparison.OrdinalIgnoreCase) ? _saved : WithKey(key), answer));
        }
        finally { _one.Release(); }
    }

    /// <summary>The limit may be higher by now, so nobody has to press a button after buying more screens.</summary>
    public async Task MakeRoomAsync(string id, CancellationToken ct = default)
    {
        var screens = await _store.ListScreensAsync();
        if (!screens.Exists(s => s.Id == id && s.Off != true) && screens.Count(s => s.Off != true) >= _store.ScreensAllowed()) await CheckAsync(ct);
    }

    private Saved After(Saved saved, LicenseAnswer answer)
    {
        saved = saved with { Tried = Now };
        if (answer.Unreachable is not null) return saved with { Unreachable = answer.Unreachable };
        if (answer.Refused is not null) return saved with { RefusedSince = saved.RefusedSince ?? Now, Refused = answer.Refused, Unreachable = null };
        return saved with { Confirmed = Now, Screens = answer.Screens, Plan = answer.Plan, RefusedSince = null, Refused = null, Unreachable = null };
    }

    /// <summary>What was known about the old key counts until there is an answer about the new one.</summary>
    private Saved WithKey(string key) => _saved with { Key = key, Refused = null, Unreachable = null, Tried = null };

    private void Keep(Saved saved)
    {
        var before = _saved;
        // It counts right away, also if it can't be saved.
        _saved = saved;
        if (saved.State != before.State || saved.Screens != before.Screens)
        {
            if (saved.State == "valid") _log.LogInformation("The license is valid, for {Screens} screens.", saved.Screens);
            else _log.LogWarning("The license can't be confirmed: {Problem} The editor is blocked from {Ends:u}.", saved.Refused ?? saved.Unreachable, saved.Ends);
        }
        Save(saved);
    }

    private void Save(Saved saved)
    {
        try
        {
            var temp = StatePath + ".tmp";
            File.WriteAllBytes(temp, JsonSerializer.SerializeToUtf8Bytes(saved, Json));
            File.Move(temp, StatePath, overwrite: true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { _log.LogError(e, "Can't save {Path}.", StatePath); }
    }

    private Saved Load()
    {
        try
        {
            if (File.Exists(StatePath) && JsonSerializer.Deserialize<Saved>(File.ReadAllText(StatePath), Json) is { } saved && saved.Since != default) return saved;
            if (File.Exists(StatePath)) _log.LogError("{Path} is damaged. Enter the license key again.", StatePath);
        }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException) { _log.LogError(e, "Can't read {Path}. Enter the license key again.", StatePath); }
        return new Saved(Now);
    }

    private string? KeyFromSetup()
    {
        try
        {
            if (!File.Exists(SetupPath)) return null;
            var key = File.ReadAllText(SetupPath).Trim();
            if (IsKey(key)) return key;
            _log.LogError("There is no license key in {Path}.", SetupPath);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { _log.LogError(e, "Can't read {Path}.", SetupPath); }
        return null;
    }

    private static bool IsKey(string key) => key.Length is >= 8 and <= 100 && key.All(c => char.IsAsciiLetterOrDigit(c) || c == '-');
}
