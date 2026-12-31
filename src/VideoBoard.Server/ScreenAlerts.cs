using System.Globalization;
using System.Text;
using System.Text.Json;
using VideoBoard.Core;

namespace VideoBoard.Server;

/// <param name="AfterMinutes">How long a screen must be offline. A restart or a short hiccup is no reason for an email.</param>
/// <param name="When">When screens should be on. Outside these times nothing is sent. Null for always.</param>
/// <param name="Store">What the emails call this store. Null for the name of the computer.</param>
public sealed record AlertSettings
{
    public bool On { get; init; }
    public List<string> To { get; init; } = [];
    public int AfterMinutes { get; init; } = 10;
    public When? When { get; init; } = new() { From = "09:00", To = "17:00" };
    public string? Store { get; init; }
    public MailServer Mail { get; init; } = new();
}
/// <param name="Password">Null keeps the one that was saved.</param>
public sealed record AlertRequest(AlertSettings Settings, string? Password = null);
/// <param name="HasPassword">The password itself never leaves the board server.</param>
/// <param name="Last">When the last email about a screen went out, if ever.</param>
/// <param name="LastAbout">Its subject.</param>
/// <param name="Problem">Why the last email didn't go out, if it didn't.</param>
public sealed record AlertStatus(AlertSettings Settings, bool HasPassword, string Computer, DateTimeOffset? Last, string? LastAbout, DateTimeOffset? ProblemAt, string? Problem);

/// <summary>
/// Sends an email when a screen that should be on hasn't been heard from for a while. One email covers all screens that
/// went off together, and a screen isn't mentioned again until it has been back on.
/// </summary>
public sealed class ScreenAlerts : BackgroundService
{
    private static readonly TimeSpan Pace = TimeSpan.FromSeconds(30);
    // After a longer pause this computer was asleep, so nobody could be heard.
    private static readonly TimeSpan Asleep = TimeSpan.FromMinutes(3);
    private static readonly TimeSpan LongestDownload = TimeSpan.FromHours(1);
    private static readonly TimeSpan SaveEvery = TimeSpan.FromMinutes(10);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    /// <param name="Reported">When an email said that it's offline. Null once it's back.</param>
    private sealed record Seen(DateTimeOffset LastSeen, DateTimeOffset? Reported = null);
    /// <param name="Password">Not readable as it is. See <see cref="Secret"/>.</param>
    /// <param name="Screens">Only those that were ever on, so a screen that still waits for its player isn't missed.</param>
    private sealed record State(AlertSettings Settings, string? Password, Dictionary<string, Seen> Screens, DateTimeOffset? Last = null, string? LastAbout = null, DateTimeOffset? ProblemAt = null, string? Problem = null);

    private readonly BoardStore _store;
    private readonly Players _players;
    private readonly ILogger<ScreenAlerts> _log;
    private readonly TimeZoneInfo _zone;
    private readonly SemaphoreSlim _one = new(1, 1);
    private readonly Dictionary<string, DateTimeOffset> _backSince = [];
    private State _state;
    private DateTimeOffset _listeningSince, _nextTry, _saved;
    private DateTimeOffset? _lastCheck;
    private int _failures;

    public ScreenAlerts(BoardStore store, Players players, ILogger<ScreenAlerts> log)
    {
        _store = store;
        _players = players;
        _log = log;
        _zone = TimeZoneInfo.FindSystemTimeZoneById(store.TimeZone);
        _state = Load();
    }

    // Not in a backup: that has a list of what goes in, and this isn't on it.
    private string StatePath => Path.Combine(_store.Root, "alerts.json");

    public AlertStatus Status()
    {
        var state = _state;
        return new AlertStatus(state.Settings, state.Password is not null, Environment.MachineName, state.Last, state.LastAbout, state.ProblemAt, state.Problem);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Pace);
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try { await CheckAsync(DateTimeOffset.UtcNow, stoppingToken); }
                // An error that gets out of here would stop the whole board server.
                catch (Exception e) when (e is not OperationCanceledException) { _log.LogError(e, "Checking which screens are offline failed."); }
            }
        }
        catch (OperationCanceledException) { }
    }

    /// <summary>Remembers which screens are on, and sends an email if one has been off for too long.</summary>
    public async Task CheckAsync(DateTimeOffset now, CancellationToken ct = default)
    {
        await _one.WaitAsync(ct);
        try
        {
            if (_lastCheck is not { } last || now < last || now - last > Asleep) _listeningSince = now;
            _lastCheck = now;
            // Nobody misses a screen that is turned off in the editor.
            var screens = (await _store.ListScreensAsync()).Where(s => s.Off != true).ToList();
            await RememberAsync(screens, now);
            if (!_state.Settings.On || now < _nextTry || Opened(_state.Settings.When, now) is not { } opened) return;

            var after = TimeSpan.FromMinutes(_state.Settings.AfterMinutes);
            var off = screens.Where(s => _state.Screens.ContainsKey(s.Id) && !IsOnline(s.Id, now)).ToList();
            var missed = off.Where(s => _state.Screens[s.Id].Reported is null).ToDictionary(s => s, s => now - OffSince(s.Id, opened));
            if (!missed.Values.Any(time => time >= after)) return;
            // Screens that lose power together aren't noticed at the very same moment. They belong in one email.
            var news = missed.Where(m => m.Value >= after - TimeSpan.FromMinutes(1)).Select(m => m.Key).ToList();
            await ReportAsync(news, [.. off.Where(s => _state.Screens[s.Id].Reported is not null)], everyone: off.Count == _state.Screens.Count, now, ct);
        }
        finally { _one.Release(); }
    }

    private bool IsOnline(string id, DateTimeOffset now) => _players.Status.GetValueOrDefault(id)?.IsOnline(now) ?? false;

    /// <summary>From when on a screen counts as missing: not before the board server could hear it, or before the store opened.</summary>
    private DateTimeOffset OffSince(string id, DateTimeOffset opened)
    {
        var since = _state.Screens[id].LastSeen;
        if (_players.Fetched.TryGetValue(id, out var fetched) && !(_players.Status.GetValueOrDefault(id)?.LastSeen > fetched)) since = fetched + LongestDownload;
        return new[] { since, _listeningSince, opened }.Max();
    }

    private async Task RememberAsync(List<Screen> screens, DateTimeOffset now)
    {
        var after = TimeSpan.FromMinutes(_state.Settings.AfterMinutes);
        var seen = new Dictionary<string, Seen>();
        var changed = false;
        foreach (var id in screens.Select(s => s.Id))
        {
            var before = _state.Screens.GetValueOrDefault(id);
            var heard = _players.Status.GetValueOrDefault(id)?.LastSeen;
            if ((heard ?? before?.LastSeen) is not { } lastSeen) continue;
            var reported = before?.Reported;
            if (IsOnline(id, now))
            {
                _backSince.TryAdd(id, now);
                // One that goes on and off all the time is still the same problem.
                if (now - _backSince[id] >= after) reported = null;
            }
            else changed |= _backSince.Remove(id);
            seen[id] = new Seen(lastSeen, reported);
            changed |= before is null || before.Reported != reported;
        }
        changed |= seen.Count != _state.Screens.Count;
        var state = _state with { Screens = seen };
        // The times also go to the disk now and then, for after a power cut.
        if (changed || now < _saved || now - _saved >= SaveEvery && _backSince.Count > 0) { await SaveAsync(state); _saved = now; }
        else _state = state;
    }

    private async Task ReportAsync(List<Screen> news, List<Screen> known, bool everyone, DateTimeOffset now, CancellationToken ct)
    {
        var (subject, body) = Write(news, known, everyone, now);
        try
        {
            var refused = await Mailer.SendAsync(_state.Settings.Mail, ReadPassword(), _state.Settings.To, subject, body, ct);
            var screens = new Dictionary<string, Seen>(_state.Screens);
            foreach (var screen in news) screens[screen.Id] = screens[screen.Id] with { Reported = now };
            var problem = Partly(refused);
            _failures = 0;
            await SaveAsync(_state with { Screens = screens, Last = now, LastAbout = subject, ProblemAt = problem is null ? null : now, Problem = problem });
            _log.LogInformation("Sent an email: {Subject}", subject);
        }
        catch (BoardException e) { await FailedAsync(subject, e, now); }
    }

    private async Task FailedAsync(string subject, BoardException e, DateTimeOffset now)
    {
        // Not too often: some mail services lock an account after many wrong passwords.
        _nextTry = now + TimeSpan.FromMinutes(Math.Min(60, 5 << Math.Min(_failures++, 4)));
        _log.LogError("The email '{Subject}' can't be sent. {Problem}", subject, e.Message);
        await SaveAsync(_state with { ProblemAt = now, Problem = e.Message });
    }

    private static string? Partly(List<string> refused) => refused.Count == 0 ? null : $"The mail server doesn't accept {string.Join(", ", refused)}. The others got the email.";

    private string StoreName => _state.Settings.Store ?? Environment.MachineName;

    private (string Subject, string Body) Write(List<Screen> news, List<Screen> known, bool everyone, DateTimeOffset now)
    {
        string Line(Screen screen) => $"- {screen.Name}, last heard from {Moment(_state.Screens[screen.Id].LastSeen, now)}";
        var one = news.Count == 1;
        var body = new StringBuilder()
            .AppendLine(one ? $"The board server at {StoreName} doesn't hear from this screen:" : $"The board server at {StoreName} doesn't hear from these {news.Count} screens:")
            .AppendLine().AppendJoin(Environment.NewLine, news.Select(Line)).AppendLine().AppendLine();
        if (known.Count > 0) body.AppendLine("Still offline, from an earlier email:").AppendLine().AppendJoin(Environment.NewLine, known.Select(Line)).AppendLine().AppendLine();
        if (everyone && news.Count > 1) body.AppendLine("That is every screen. Then it's usually the power or the network in the store, and not the screens.").AppendLine();
        body.AppendLine("What to check:").AppendLine()
            .AppendLine("1. Does the player, the small computer behind the TV, have power?")
            .AppendLine("2. Is its network cable in, or does the Wi-Fi work?")
            .AppendLine("3. Turn the player off and on, and wait two minutes.").AppendLine()
            .AppendLine("If only the network is down, the TV keeps showing its last slides. It updates by itself when it's back.").AppendLine()
            .AppendLine(one ? "There is no other email about this screen until it has been back on." : "There is no other email about these screens until they have been back on.")
            .AppendLine($"The board server on {Environment.MachineName} sent this. Change it in the editor, under Alerts.");
        return ($"{(one ? $"{news[0].Name} is offline" : $"{news.Count} screens are offline")} ({StoreName})", body.ToString());
    }

    private string Moment(DateTimeOffset at, DateTimeOffset now)
    {
        var local = TimeZoneInfo.ConvertTime(at, _zone);
        var format = local.Date == TimeZoneInfo.ConvertTime(now, _zone).Date ? "'at' h:mm tt" : "'on' ddd, MMM d 'at' h:mm tt";
        return local.ToString(format, CultureInfo.InvariantCulture);
    }

    /// <summary>When the time that screens should be on began, or null if it isn't such a time now.</summary>
    private DateTimeOffset? Opened(When? when, DateTimeOffset now)
    {
        if (when?.From is null && when?.To is null && when?.Days is not { Count: > 0 }) return DateTimeOffset.MinValue;
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, _zone).DateTime);
        var (from, to) = Range(when);
        // Yesterday's can go on past midnight.
        foreach (var day in new[] { today, today.AddDays(-1) })
        {
            if (when.Days is { Count: > 0 } days && !days.Contains(day.DayOfWeek.ToString()[..3].ToLowerInvariant())) continue;
            var start = At(day, from);
            if (start <= now && now < At(day, to)) return start;
        }
        return null;
    }

    /// <summary>In time since midnight. The end is more than a day if it's past midnight.</summary>
    private static (TimeSpan From, TimeSpan To) Range(When when)
    {
        static TimeSpan? Of(string? time) => time is null ? null : TimeOnly.ParseExact(time, "HH:mm", CultureInfo.InvariantCulture).ToTimeSpan();
        var from = Of(when.From) ?? TimeSpan.Zero;
        var to = Of(when.To) ?? TimeSpan.FromDays(1);
        return (from, to > from ? to : to + TimeSpan.FromDays(1));
    }

    private DateTimeOffset At(DateOnly day, TimeSpan time)
    {
        var local = day.ToDateTime(TimeOnly.MinValue) + time;
        // When the clock goes forward this time may not exist, so then it's an hour later.
        if (_zone.IsInvalidTime(local)) local = local.AddHours(1);
        return new DateTimeOffset(local, _zone.GetUtcOffset(local));
    }

    public async Task<AlertStatus> ChangeAsync(AlertRequest request, DateTimeOffset now)
    {
        var settings = Clean(request.Settings);
        await _one.WaitAsync();
        try
        {
            var before = _state;
            var password = settings.Mail.User is null || request.Password == "" ? null : request.Password is { } given ? Secret.Protect(given) : before.Password;
            // Otherwise someone could have the saved password sent to a computer of their own.
            if (request.Password is null && password is not null && (settings.Mail with { Sender = null }) != (before.Settings.Mail with { Sender = null }))
                throw new BoardException(400, "Enter the password again, because the mail server or the user name changed.");
            if (Mistakes(settings, password is not null) is { Count: > 0 } mistakes) throw new BoardException(400, [.. mistakes]);
            var state = before with { Settings = settings, Password = password, ProblemAt = null, Problem = null };
            if (settings.On && !before.Settings.On)
            {
                state = state with { Screens = before.Screens.ToDictionary(s => s.Key, s => s.Value with { Reported = null }) };
                _listeningSince = now;
            }
            await SaveAsync(state, must: true);
            _nextTry = default;
            _failures = 0;
            return Status();
        }
        finally { _one.Release(); }
    }

    /// <summary>Sends one right away, with the saved settings.</summary>
    public async Task<AlertStatus> TestAsync(DateTimeOffset now, CancellationToken ct = default)
    {
        await _one.WaitAsync(ct);
        try
        {
            if (Mistakes(_state.Settings with { On = true }, _state.Password is not null) is { Count: > 0 } mistakes) throw new BoardException(400, [.. mistakes]);
            string? problem;
            try
            {
                problem = Partly(await Mailer.SendAsync(_state.Settings.Mail, ReadPassword(), _state.Settings.To, $"Test from the video board ({StoreName})",
                    $"This is a test from the board server at {StoreName}. It works: an email like this comes when a screen is offline for {_state.Settings.AfterMinutes} minutes.{Environment.NewLine}{(_state.Settings.On ? "" : $"{Environment.NewLine}These emails are turned off now. Turn them on in the editor, under Alerts.{Environment.NewLine}")}", ct));
            }
            catch (BoardException e)
            {
                _log.LogError("The test email can't be sent. {Problem}", e.Message);
                if (_state.Settings.On) await SaveAsync(_state with { ProblemAt = now, Problem = e.Message });
                throw;
            }
            _nextTry = default;
            _failures = 0;
            await SaveAsync(_state with { ProblemAt = problem is null ? null : now, Problem = problem });
            return Status();
        }
        finally { _one.Release(); }
    }

    /// <summary>Sends news about something else than screens, to the same people. The hours that screens should be on don't matter for it.</summary>
    /// <returns>Null if these emails are off, and false if it can't be sent now.</returns>
    public async Task<bool?> TellAsync(string subject, string body, DateTimeOffset now, CancellationToken ct = default)
    {
        await _one.WaitAsync(ct);
        try
        {
            if (!_state.Settings.On) return null;
            if (now < _nextTry) return false;
            subject = $"{subject} ({StoreName})";
            try
            {
                var problem = Partly(await Mailer.SendAsync(_state.Settings.Mail, ReadPassword(), _state.Settings.To, subject, $"{body}{Environment.NewLine}The board server on {Environment.MachineName} sent this.{Environment.NewLine}", ct));
                _failures = 0;
                await SaveAsync(_state with { Last = now, LastAbout = subject, ProblemAt = problem is null ? null : now, Problem = problem });
                return true;
            }
            catch (BoardException e)
            {
                await FailedAsync(subject, e, now);
                return false;
            }
        }
        finally { _one.Release(); }
    }

    private const string UnreadablePassword = "The password was saved on another computer, so it can't be used here. Enter it again.";

    private string? ReadPassword()
    {
        if (_state.Password is null) return null;
        return Secret.Read(_state.Password) ?? throw new BoardException(400, UnreadablePassword);
    }

    private static AlertSettings Clean(AlertSettings settings)
    {
        static string? Text(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();
        return settings with
        {
            To = [.. settings.To.Select(a => a.Trim()).Where(a => a.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase)],
            // Left out of an answer, null would come back as the standard times.
            When = settings.When ?? new(),
            Store = Text(settings.Store),
            Mail = settings.Mail with { Server = settings.Mail.Server.Trim(), User = Text(settings.Mail.User), Sender = Text(settings.Mail.Sender) },
        };
    }

    /// <summary>What's wrong with the settings. While it's off, they may be unfinished.</summary>
    private static List<string> Mistakes(AlertSettings settings, bool hasPassword)
    {
        var mail = settings.Mail;
        var errors = new List<string>();
        foreach (var address in settings.To.Where(a => !Mailer.IsAddress(a))) errors.Add($"{address} isn't an email address.");
        if (settings.To.Count > 10) errors.Add("Enter at most 10 email addresses.");
        if (settings.AfterMinutes is < 2 or > 240) errors.Add("Choose from 2 to 240 minutes.");
        if (settings.Store?.Length > 60) errors.Add("The name of the store can have at most 60 characters.");
        if (settings.When is { } when)
        {
            if (when.StartDate is not null || when.EndDate is not null) errors.Add("These emails can't have a first or last day.");
            if (DeckValidator.Validate(when) is { Count: > 0 } wrong) errors.AddRange(wrong);
            else if (Range(when) is var (from, to) && to - from <= TimeSpan.FromMinutes(settings.AfterMinutes)) errors.Add("The time that the screens should be on is too short.");
        }
        if (mail.Server.Length > 0 && Uri.CheckHostName(mail.Server) == UriHostNameType.Unknown) errors.Add($"{mail.Server} isn't the name of a mail server. It looks like smtp.example.com.");
        if (mail.Port is < 1 or > 65535) errors.Add("The port must be from 1 to 65535. Usually it's 587.");
        if (mail.Security is not ("starttls" or "tls" or "none")) errors.Add("security must be starttls, tls or none.");
        if (mail.Security == "none" && mail.User is not null) errors.Add("A password is only sent over a secure connection. Choose another one under Security, or leave the user name empty.");
        if (mail.Sender is not null && !Mailer.IsAddress(mail.Sender)) errors.Add($"{mail.Sender} isn't an email address.");
        if (!settings.On) return errors;
        if (settings.To.Count == 0) errors.Add("Enter who gets the emails.");
        if (mail.Server.Length == 0) errors.Add("Enter the mail server.");
        if (mail.User is not null && !hasPassword) errors.Add("Enter the password of the mail account.");
        if (mail.From is null || mail.Sender is null && !Mailer.IsAddress(mail.From)) errors.Add("Enter the address that the emails come from.");
        return errors;
    }

    private State Load()
    {
        try
        {
            if (!File.Exists(StatePath)) return new State(new AlertSettings(), null, []);
            if (JsonSerializer.Deserialize<State>(File.ReadAllText(StatePath), Json) is { Settings: { To: not null, Mail: { Server: not null, Security: not null } }, Screens: not null } state
                && Mistakes(state.Settings, state.Password is not null).Count == 0 && state.Screens.Values.All(s => s is not null))
                return state.Settings.On && state.Password is not null && Secret.Read(state.Password) is null ? state with { ProblemAt = DateTimeOffset.UtcNow, Problem = UnreadablePassword } : state;
            _log.LogError("The settings in {Path} are damaged.", StatePath);
        }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException) { _log.LogError(e, "Can't read {Path}.", StatePath); }
        // It must not go unnoticed that there are no emails anymore.
        return new State(new AlertSettings(), null, [], ProblemAt: DateTimeOffset.UtcNow, Problem: "The settings of these emails were damaged, so they are off. Enter them again.");
    }

    /// <param name="must">Fail if it can't be saved. Otherwise it's only remembered until the server stops, such as when the disk is full.</param>
    private async Task SaveAsync(State state, bool must = false)
    {
        try
        {
            await AtomicFile.WriteAsync(StatePath, JsonSerializer.SerializeToUtf8Bytes(state, Json));
            if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(StatePath, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }
        catch (Exception e) when (!must && (e is IOException or UnauthorizedAccessException)) { _log.LogError(e, "Can't save which screens are offline."); }
        _state = state;
    }
}
