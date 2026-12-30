using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using VideoBoard.Core;

namespace VideoBoard.Server;

/// <summary>What someone may do. Each one may also do what the ones before it may.</summary>
[JsonConverter(typeof(RoleConverter))]
public enum Role
{
    /// <summary>Items, prices, specials and sold out, and sending those to the screens.</summary>
    Prices = 1,
    /// <summary>Also decks, pictures, schedules and deploying.</summary>
    Editor,
    /// <summary>Everything except managing people. Nobody gets this one in the list of people: it comes with a support code.</summary>
    Support,
    Owner,
}
public sealed class RoleConverter() : JsonStringEnumConverter<Role>(JsonNamingPolicy.CamelCase, allowIntegerValues: false);

/// <summary>Who may use an action of the editor. Without it, the action is for owners only.</summary>
public sealed record Needs(Role Role);

/// <summary>Who is asking.</summary>
/// <param name="PersonId">Null with the edit key or a support code.</param>
/// <param name="Session">Null with the edit key.</param>
public sealed record Caller(Role Role, string Name, string? PersonId = null, string? Session = null)
{
    public static ValueTask<Caller?> BindAsync(HttpContext context) => ValueTask.FromResult(context.Items[typeof(Caller)] as Caller);
}

public sealed record PersonSummary(string Id, string Name, Role Role);
/// <param name="Until">When support's access ends by itself.</param>
/// <param name="Used">When the code was used. It works once.</param>
public sealed record SupportStatus(DateTimeOffset Until, DateTimeOffset? Used);
public sealed record PeopleStatus(List<PersonSummary> People, SupportStatus? Support);
/// <param name="Name">Null when changing someone keeps it. The same goes for the others.</param>
public sealed record PersonRequest(string? Name = null, string? Password = null, Role? Role = null);
/// <param name="Code">The code of an owner who allows support, instead of a name and password.</param>
public sealed record SignInRequest(string? Name = null, string? Password = null, string? Code = null);
/// <param name="Session">Goes with every request from now on. The board server itself only keeps its hash.</param>
public sealed record SignedIn(string Session, Role Role, string Name);
/// <param name="Code">Shown once. The board server only keeps its hash.</param>
public sealed record SupportCode(string Code, DateTimeOffset Until);

/// <summary>The people who can sign in to the editor. Without any, the edit key is the only way in.</summary>
public sealed class People
{
    public static readonly TimeSpan SupportLasts = TimeSpan.FromHours(24);
    /// <summary>Someone who hasn't used the editor for this long signs in again.</summary>
    public static readonly TimeSpan SessionLasts = TimeSpan.FromDays(30);
    private const int ShortestPassword = 8, LongestPassword = 200, SessionsEach = 20, MostPeople = 200;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    private sealed record Person(string Id, string Name, Role Role, string Password);
    /// <param name="PersonId">Null for support.</param>
    private sealed record Session(string Hash, string? PersonId, DateTimeOffset LastUsed);
    private sealed record Support(string Code, DateTimeOffset Until, DateTimeOffset? Used = null);
    private sealed record State(List<Person> People, List<Session> Sessions, Support? Support = null);

    private readonly string _path;
    private readonly byte[] _editKey;
    private readonly ILogger<People> _log;
    private readonly SemaphoreSlim _one = new(1, 1);
    // Checking a password takes a lot of work on purpose. This leaves some of the computer for the rest.
    private readonly SemaphoreSlim _checking = new(2, 2);
    private readonly ConcurrentDictionary<string, DateTimeOffset> _used = new();
    private readonly Guesses _guesses = new();
    private volatile State _state;

    public People(string root, string editKey, ILogger<People> log)
    {
        // Not in a backup: that has a list of what goes in, and this isn't on it.
        _path = Path.Combine(root, "people.json");
        _editKey = Encoding.UTF8.GetBytes(editKey);
        _log = log;
        _state = Load();
    }

    /// <summary>False when the edit key is the only way in.</summary>
    public bool Any => _state.People.Count > 0;

    public PeopleStatus Status(DateTimeOffset now)
    {
        var state = _state;
        return new PeopleStatus([.. state.People.Select(p => new PersonSummary(p.Id, p.Name, p.Role)).OrderBy(p => p.Name, StringComparer.CurrentCultureIgnoreCase)],
            state.Support is { } support && support.Until > now ? new SupportStatus(support.Until, support.Used) : null);
    }

    // ---- Who is asking

    /// <summary>Who has this session, or null if it has ended.</summary>
    public async Task<Caller?> FindAsync(string session, DateTimeOffset now)
    {
        var hash = Hash(session);
        var state = _state;
        if (state.Sessions.Find(s => s.Hash == hash) is not { } found) return null;
        if (found.PersonId is null) return state.Support?.Until > now ? new Caller(Role.Support, "Support", null, hash) : null;
        var used = LastUsed(found);
        if (now - used > SessionLasts || state.People.Find(p => p.Id == found.PersonId) is not { } person) return null;
        _used[hash] = now;
        // Once a day is often enough on the disk to know who was away for a month.
        if (now - found.LastUsed > TimeSpan.FromDays(1))
        {
            try { await ChangeAsync(s => s with { Sessions = [.. s.Sessions.Select(x => x with { LastUsed = LastUsed(x) })] }); }
            // A full disk is no reason to keep someone out.
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { _log.LogError(e, "Can't save who uses the editor."); }
        }
        return new Caller(person.Role, person.Name, person.Id, hash);
    }

    private DateTimeOffset LastUsed(Session session) => _used.TryGetValue(session.Hash, out var used) && used > session.LastUsed ? used : session.LastUsed;

    /// <summary>The edit key is an owner's way in, also when every password is lost. Null if this isn't it.</summary>
    public Caller? WithKey(string given, string address, DateTimeOffset now)
    {
        if (given.Length == 0) return null;
        var bytes = Encoding.UTF8.GetBytes(given);
        return _guesses.IsRight($"key {address}", Hash(given), () => CryptographicOperations.FixedTimeEquals(bytes, _editKey), now) ? new Caller(Role.Owner, "Edit key") : null;
    }

    // ---- Signing in and out

    public async Task<SignedIn> SignInAsync(SignInRequest request, string address, DateTimeOffset now) =>
        request.Code is not null ? await UseCodeAsync(request.Code, address, now) : await UsePasswordAsync(request.Name ?? "", request.Password ?? "", address, now);

    private async Task<SignedIn> UsePasswordAsync(string name, string password, string address, DateTimeOffset now)
    {
        name = Clean(name);
        string[] guesses = [$"address {address}", $"name {Hash(name.ToUpperInvariant())}"];
        _guesses.Begin(guesses, now);
        var person = _state.People.Find(p => Same(p.Name, name));
        // Someone who doesn't exist takes as long, so that the time doesn't tell who does.
        if (!await IsRightAsync(password, person?.Password) || person is null) throw new BoardException(401, "This name and password don't belong together.");
        _guesses.Forget(guesses);
        var session = NewSession();
        await ChangeAsync(state =>
        {
            // It may have changed while the password was being checked.
            if (state.People.Find(p => p.Id == person.Id)?.Password != person.Password) throw new BoardException(401, "This name and password don't belong together.");
            var own = state.Sessions.Where(s => s.PersonId == person.Id).OrderByDescending(LastUsed).Skip(SessionsEach - 1).ToHashSet();
            return state with { Sessions = [.. state.Sessions.Where(s => !own.Contains(s) && !IsOver(state, s, now)), new Session(Hash(session), person.Id, now)] };
        });
        return new SignedIn(session, person.Role, person.Name);
    }

    private async Task<SignedIn> UseCodeAsync(string code, string address, DateTimeOffset now)
    {
        code = string.Concat(code.Where(char.IsAsciiLetterOrDigit)).ToUpperInvariant();
        string[] guesses = [$"support {address}"];
        _guesses.Begin(guesses, now);
        const string Wrong = "This code doesn't work. A code works once, for 24 hours. Ask the owner for a new one.";
        var support = _state.Support;
        if (!await IsRightAsync(code, support?.Code) || support is null) throw new BoardException(401, Wrong);
        var session = NewSession();
        await ChangeAsync(state => state.Support is { Used: null } open && open == support && open.Until > now
            ? state with { Support = open with { Used = now }, Sessions = [.. state.Sessions, new Session(Hash(session), null, now)] }
            : throw new BoardException(401, Wrong));
        _guesses.Forget(guesses);
        _log.LogInformation("Support signed in from {Address}.", address);
        return new SignedIn(session, Role.Support, "Support");
    }

    public Task SignOutAsync(Caller caller) => caller.Session is null ? Task.CompletedTask
        : ChangeAsync(state => state with { Sessions = [.. state.Sessions.Where(s => s.Hash != caller.Session)] });

    /// <summary>Someone's own password. Their other browsers are signed out.</summary>
    public async Task ChangePasswordAsync(Caller caller, string before, string after, DateTimeOffset now)
    {
        if (_state.People.Find(p => p.Id == caller.PersonId) is not { } person) throw new BoardException(400, "Only someone who signed in with a name and password has a password to change.");
        // A computer that was left signed in is no way to guess it either.
        string[] guesses = [$"change {person.Id}"];
        _guesses.Begin(guesses, now);
        if (!await IsRightAsync(before, person.Password)) throw new BoardException(400, "The current password isn't right.");
        _guesses.Forget(guesses);
        RequirePassword(after, person.Name);
        await SetAsync(person.Id, new PersonRequest(Password: after), caller);
    }

    // ---- Managing people

    public async Task<PersonSummary> AddAsync(PersonRequest request)
    {
        var name = Clean(request.Name);
        RequireName(name);
        RequirePassword(request.Password, name);
        var role = RequireRole(request.Role);
        var person = new Person(Guid.NewGuid().ToString("N"), name, role, await ProtectAsync(request.Password!));
        await ChangeAsync(state =>
        {
            // Otherwise everyone would sign in, and only the edit key could manage them.
            if (state.People.Count == 0 && role != Role.Owner) throw new BoardException(400, "The first person must be an owner.");
            if (state.People.Count >= MostPeople) throw new BoardException(400, $"There can be at most {MostPeople} people.");
            RequireFree(state, name, null);
            return state with { People = [.. state.People, person] };
        });
        return new PersonSummary(person.Id, name, role);
    }

    /// <summary>Changes a name, role or password. A new password signs that person out everywhere, except where it was changed.</summary>
    public async Task<PersonSummary> SetAsync(string id, PersonRequest request, Caller caller)
    {
        var name = request.Name is null ? null : Clean(request.Name);
        if (name is not null) RequireName(name);
        if (request.Role is not null) RequireRole(request.Role);
        string? password = null;
        if (request.Password is not null)
        {
            RequirePassword(request.Password, name ?? _state.People.Find(p => p.Id == id)?.Name);
            password = await ProtectAsync(request.Password);
        }
        Person? saved = null;
        await ChangeAsync(state =>
        {
            var person = state.People.Find(p => p.Id == id) ?? throw new BoardException(404, "This person was removed.");
            saved = person with { Name = name ?? person.Name, Role = request.Role ?? person.Role, Password = password ?? person.Password };
            RequireFree(state, saved.Name, id);
            if (person.Role == Role.Owner && saved.Role != Role.Owner) RequireOtherOwner(state, person);
            return state with
            {
                People = [.. state.People.Select(p => p.Id == id ? saved : p)],
                Sessions = password is null ? state.Sessions : [.. state.Sessions.Where(s => s.PersonId != id || s.Hash == caller.Session)],
            };
        });
        return new PersonSummary(id, saved!.Name, saved.Role);
    }

    /// <summary>Removes someone, and signs them out right away.</summary>
    public Task RemoveAsync(string id) => ChangeAsync(state =>
    {
        var person = state.People.Find(p => p.Id == id) ?? throw new BoardException(404, "This person was already removed.");
        if (person.Role == Role.Owner && state.People.Count > 1) RequireOtherOwner(state, person);
        return state with { People = [.. state.People.Where(p => p.Id != id)], Sessions = [.. state.Sessions.Where(s => s.PersonId != id)] };
    });

    /// <summary>Makes a code for support. It replaces an earlier one, and ends what that one gave access to.</summary>
    public async Task<SupportCode> AllowSupportAsync(DateTimeOffset now)
    {
        // Without letters and digits that look alike.
        var code = RandomNumberGenerator.GetString("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 8);
        var support = new Support(await ProtectAsync(code), now + SupportLasts);
        await ChangeAsync(state => WithoutSupport(state) with { Support = support });
        _log.LogInformation("An owner allowed support until {Until}.", support.Until);
        return new SupportCode($"{code[..4]}-{code[4..]}", support.Until);
    }

    public async Task StopSupportAsync()
    {
        await ChangeAsync(WithoutSupport);
        _log.LogInformation("An owner ended the access for support.");
    }

    private static State WithoutSupport(State state) => state with { Support = null, Sessions = [.. state.Sessions.Where(s => s.PersonId is not null)] };

    private bool IsOver(State state, Session session, DateTimeOffset now) => session.PersonId is null ? !(state.Support?.Until > now) : now - LastUsed(session) > SessionLasts;

    // ---- What is allowed

    private static bool Same(string a, string b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
    private static string Clean(string? name) => string.Join(' ', (name ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)).Normalize();

    private static void RequireName(string name)
    {
        if (name.Length == 0) throw new BoardException(400, "Enter a name.");
        if (name.Length > 40 || name.Any(char.IsControl)) throw new BoardException(400, "A name can have at most 40 characters.");
    }

    private static void RequireFree(State state, string name, string? id)
    {
        if (state.People.Any(p => p.Id != id && Same(p.Name, name))) throw new BoardException(409, $"There is already someone named {name}.");
    }

    private static void RequirePassword(string? password, string? name)
    {
        if (password is null || password.Length < ShortestPassword) throw new BoardException(400, $"The password must have at least {ShortestPassword} characters.");
        if (password.Length > LongestPassword) throw new BoardException(400, $"The password can have at most {LongestPassword} characters.");
        if (name is not null && Same(password, name)) throw new BoardException(400, "The password can't be the same as the name.");
    }

    private static Role RequireRole(Role? role) => role is Role.Owner or Role.Editor or Role.Prices ? role.Value : throw new BoardException(400, "The role must be owner, editor or prices.");

    private static void RequireOtherOwner(State state, Person person)
    {
        if (!state.People.Any(p => p.Id != person.Id && p.Role == Role.Owner)) throw new BoardException(409, $"{person.Name} is the only owner. Make someone else an owner first.");
    }

    // ---- Passwords

    private const string Kind = "pbkdf2-sha256";
    private const int Rounds = 600_000;
    private static readonly string Nobody = Protect("nobody has this password");

    private static string NewSession() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
    /// <summary>Enough for what can't be guessed, such as a session. A password needs <see cref="Protect"/>.</summary>
    private static string Hash(string text) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));

    private static byte[] Derive(string password, byte[] salt, int rounds) => Rfc2898DeriveBytes.Pbkdf2(password.Normalize(), salt, rounds, HashAlgorithmName.SHA256, 32);

    private static string Protect(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        return $"{Kind}:{Rounds}:{Convert.ToBase64String(salt)}:{Convert.ToBase64String(Derive(password, salt, Rounds))}";
    }

    private static bool IsRight(string password, string kept)
    {
        var parts = kept.Split(':');
        return parts.Length == 4 && parts[0] == Kind && CryptographicOperations.FixedTimeEquals(Derive(password, Convert.FromBase64String(parts[2]), int.Parse(parts[1])), Convert.FromBase64String(parts[3]));
    }

    private Task<string> ProtectAsync(string password) => WorkAsync(() => Protect(password));
    private async Task<bool> IsRightAsync(string password, string? kept) => await WorkAsync(() => IsRight(password.Length > LongestPassword ? "" : password, kept ?? Nobody)) && kept is not null;

    private async Task<T> WorkAsync<T>(Func<T> work)
    {
        await _checking.WaitAsync();
        try { return await Task.Run(work); }
        // Half of a character that takes two, which no keyboard makes.
        catch (ArgumentException) { throw new BoardException(400, "This password has characters that can't be used."); }
        finally { _checking.Release(); }
    }

    // ---- The file

    private State Load()
    {
        if (!File.Exists(_path)) return new State([], []);
        try
        {
            if (JsonSerializer.Deserialize<State>(File.ReadAllText(_path), Json) is { People: not null, Sessions: not null } state
                && state.People.All(p => p is { Id: not null, Name: not null, Password: not null }) && state.Sessions.All(s => s is { Hash: not null })) return state;
        }
        catch (JsonException) { }
        // Keep it, for someone who wants to look. The edit key still opens the editor.
        File.Move(_path, _path + ".damaged", overwrite: true);
        _log.LogError("The list of people in {Path} was damaged, so nobody can sign in with a name anymore. Use the edit key and add them again.", _path);
        return new State([], []);
    }

    private async Task ChangeAsync(Func<State, State> change)
    {
        await _one.WaitAsync();
        try
        {
            var state = change(_state);
            await AtomicFile.WriteAsync(_path, JsonSerializer.SerializeToUtf8Bytes(state, Json));
            if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(_path, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            _state = state;
            foreach (var gone in _used.Keys.Except(state.Sessions.Select(s => s.Hash)).ToList()) _used.TryRemove(gone, out _);
        }
        finally { _one.Release(); }
    }
}

/// <summary>Makes someone who guesses wait longer and longer. A few typing mistakes don't matter.</summary>
internal sealed class Guesses
{
    private const int Free = 5;
    private static readonly TimeSpan Longest = TimeSpan.FromMinutes(1), Remembered = TimeSpan.FromHours(1);

    /// <param name="Last">The hash of the last one. A browser or script that keeps sending the same old key isn't guessing.</param>
    private sealed record Tries(int Count, DateTimeOffset At, DateTimeOffset Until, string? Last = null);
    private readonly Dictionary<string, Tries> _tries = [];
    private readonly Lock _lock = new();

    /// <summary>Counts a try before it's known to be wrong, so that many at the same moment don't help. Fails if it's too soon.</summary>
    public void Begin(string[] what, DateTimeOffset now)
    {
        lock (_lock)
        {
            foreach (var one in what) RequireWaited(one, now);
            foreach (var one in what) Count(one, now, null);
        }
    }

    /// <summary>It was right.</summary>
    public void Forget(string[] what)
    {
        lock (_lock) foreach (var one in what) _tries.Remove(one);
    }

    /// <summary>For what can be checked right away.</summary>
    public bool IsRight(string what, string hash, Func<bool> check, DateTimeOffset now)
    {
        lock (_lock)
        {
            if (_tries.GetValueOrDefault(what)?.Last == hash) return false;
            RequireWaited(what, now);
            if (check()) { _tries.Remove(what); return true; }
            Count(what, now, hash);
            return false;
        }
    }

    private void RequireWaited(string what, DateTimeOffset now)
    {
        // A wait that is longer than any can be means that the clock was set back.
        if (_tries.GetValueOrDefault(what) is { } tries && tries.Until > now && tries.Until - now <= Longest + TimeSpan.FromSeconds(5))
            throw new BoardException(429, $"That was wrong too many times. Try again in {Math.Ceiling((tries.Until - now).TotalSeconds)} seconds.");
    }

    private void Count(string what, DateTimeOffset now, string? hash)
    {
        if (_tries.Count > 10_000) foreach (var old in _tries.Where(t => now - t.Value.At > Remembered).Select(t => t.Key).ToList()) _tries.Remove(old);
        var count = _tries.GetValueOrDefault(what) is { } tries && now - tries.At <= Remembered ? tries.Count + 1 : 1;
        var wait = count <= Free ? TimeSpan.Zero : TimeSpan.FromSeconds(Math.Min(Longest.TotalSeconds, 5 << Math.Min(count - Free - 1, 5)));
        _tries[what] = new Tries(count, now, now + wait, hash);
    }
}
