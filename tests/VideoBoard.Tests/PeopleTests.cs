using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using VideoBoard.Core;
using VideoBoard.Server;
using Xunit;

namespace VideoBoard.Tests;

/// <summary>Signing in, and who may do what. The windows for it are in people.mjs.</summary>
public sealed class PeopleTests : IDisposable
{
    private const string Password = "correct horse";
    private readonly string _data = Directory.CreateTempSubdirectory("board-").FullName;
    private readonly WebApplicationFactory<Program> _app;
    private readonly HttpClient _key;

    public PeopleTests()
    {
        _app = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b.UseSetting("Board:DataDirectory", _data).UseSetting("Board:EditKey", "secret"));
        _key = Client("X-Edit-Key", "secret");
    }

    public void Dispose()
    {
        _app.Dispose();
        Directory.Delete(_data, recursive: true);
    }

    private HttpClient Client(string header, string value)
    {
        var client = _app.CreateClient();
        client.DefaultRequestHeaders.Add(header, value);
        return client;
    }

    private async Task<string> Add(string name, string role, HttpClient? by = null)
    {
        var response = await (by ?? _key).PostAsJsonAsync("/api/people", new { name, password = Password, role });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
    }

    private Task<HttpResponseMessage> TrySignIn(object request) => _app.CreateClient().PostAsJsonAsync("/api/sign-in", request);

    private async Task<HttpClient> SignIn(string name, string password = Password) => await SignIn(new { name, password });
    private async Task<HttpClient> SignIn(object request)
    {
        var response = await TrySignIn(request);
        response.EnsureSuccessStatusCode();
        return Client("X-Session", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("session").GetString()!);
    }

    private async Task<string> AllowSupport(HttpClient? by = null) =>
        (await (await (by ?? _key).PostAsync("/api/support", null)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString()!;

    private static async Task<HttpStatusCode> Me(HttpClient client) => (await client.GetAsync("/api/me")).StatusCode;
    private static async Task<string> Error(HttpResponseMessage response) => (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errors")[0].GetString()!;

    // Written out, so that a change in who may do what is a choice and not an accident.
    private static readonly string[] Open =
    [
        "GET /api/version", "GET /api/screen-list", "GET /api/screens/{id}/release", "POST /api/screens/{id}/heartbeat", "GET /api/sign-in", "POST /api/sign-in",
        "GET /media/{id}", "GET /backup/{id}", "GET /{file=index.html}",
    ];
    private static readonly Dictionary<string, string[]> Allowed = new()
    {
        ["prices"] =
        [
            "GET /api/me", "POST /api/me/password", "POST /api/sign-out", "GET /api/license",
            "GET /api/items", "PUT /api/items/{id}", "DELETE /api/items/{id}", "PUT /api/items/{id}/sold-out", "GET /api/sold-out", "PUT /api/sold-out", "GET /api/category-names", "PUT /api/category-names",
            "GET /api/specials", "PUT /api/specials/{id}", "DELETE /api/specials/{id}", "POST /api/item-import", "GET /api/item-updates", "POST /api/item-updates",
            "GET /api/folder-import", "GET /api/folder-import/waiting/{id}", "POST /api/folder-import/waiting/{id}", "DELETE /api/folder-import/waiting/{id}", "DELETE /api/folder-import/failed",
        ],
        ["editor"] =
        [
            "GET /api/decks", "GET /api/decks/{id}", "PUT /api/decks/{id}", "DELETE /api/decks/{id}", "GET /api/deleted-decks", "POST /api/deleted-decks/{id}",
            "GET /api/media", "POST /api/media", "DELETE /api/media/{id}", "GET /api/media/{id}/lost", "GET /api/screens", "PUT /api/screens/{id}",
            "POST /api/deploy", "GET /api/earlier-deploys", "GET /api/earlier-deploys/{screen}/{id}", "POST /api/earlier-deploys",
        ],
        ["support"] =
        [
            "DELETE /api/screens/{id}", "PUT /api/screens/{id}/off", "PUT /api/screens", "PUT /api/license", "POST /api/license/check", "GET /api/backup", "POST /api/backup", "GET /api/nightly-backup", "PUT /api/nightly-backup", "POST /api/nightly-backup",
            "GET /api/nightly-backup/files", "POST /api/nightly-backup/files/{name}", "GET /api/alerts", "PUT /api/alerts", "POST /api/alerts/test",
            "POST /api/restore", "POST /api/restore/undo", "POST /api/restore/{id}",
            "PUT /api/folder-import", "POST /api/folder-import/columns",
        ],
        ["owner"] = ["GET /api/people", "POST /api/people", "PUT /api/people/{id}", "DELETE /api/people/{id}", "POST /api/support", "DELETE /api/support"],
    };
    private static readonly string[] Roles = ["prices", "editor", "support", "owner"];

    private List<string> Actions() => [.. _app.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
        .SelectMany(e => e.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods.Select(m => $"{m} /{e.RoutePattern.RawText!.TrimStart('/')}"))];

    [Fact]
    public async Task Every_action_is_only_for_the_roles_that_may_use_it()
    {
        _ = _key.BaseAddress;
        var actions = Actions();
        // A new action must be added to a list here.
        Assert.Equal(Open.Concat(Allowed.Values.SelectMany(a => a)).Order(), actions.Order());

        await Add("Olive", "owner");
        await Add("Ed", "editor");
        await Add("Pat", "prices");
        var clients = new Dictionary<string, HttpClient>
        {
            ["prices"] = await SignIn("Pat"), ["editor"] = await SignIn("Ed"), ["support"] = await SignIn(new { code = await AllowSupport() }), ["owner"] = await SignIn("Olive"),
        };
        // An action that is allowed must not change who is signed in while this runs.
        string[] ends = ["POST /api/sign-out", "DELETE /api/support", "POST /api/support"];
        foreach (var (needs, list) in Allowed)
        {
            foreach (var action in list)
            {
                // What it gets makes no sense, so an action that is allowed answers with another error.
                HttpRequestMessage Request() => new(new HttpMethod(action.Split(' ')[0]), action.Split(' ')[1].Replace("{id}", "nothing").Replace("{name}", "nothing").Replace("{screen}", "nothing")) { Content = new StringContent("[", null, "application/json") };
                Assert.True((await _app.CreateClient().SendAsync(Request())).StatusCode == HttpStatusCode.Unauthorized, $"{action} without signing in");
                foreach (var role in Roles)
                {
                    var may = Array.IndexOf(Roles, role) >= Array.IndexOf(Roles, needs);
                    if (may && ends.Contains(action)) continue;
                    var status = (await clients[role].SendAsync(Request())).StatusCode;
                    Assert.True(may ? status is not (HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized) : status == HttpStatusCode.Forbidden, $"{action} as {role}: {status}");
                }
            }
        }
    }

    [Fact]
    public async Task Without_people_the_edit_key_opens_everything_as_before()
    {
        Assert.False((await _key.GetFromJsonAsync<JsonElement>("/api/sign-in")).GetProperty("people").GetBoolean());
        Assert.Equal(HttpStatusCode.OK, (await _key.GetAsync("/api/decks")).StatusCode);
        Assert.Equal("owner", (await _key.GetFromJsonAsync<JsonElement>("/api/me")).GetProperty("role").GetString());
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(Client("X-Edit-Key", "wrong")));
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(Client("X-Session", "wrong")));
        Assert.Equal(HttpStatusCode.Unauthorized, (await TrySignIn(new { name = "nobody", password = Password })).StatusCode);
        Assert.False(File.Exists(Path.Combine(_data, "people.json")));
    }

    [Fact]
    public async Task The_first_person_is_an_owner_and_the_key_still_works_after_that()
    {
        var response = await _key.PostAsJsonAsync("/api/people", new { name = "Pat", password = Password, role = "prices" });
        Assert.Equal("The first person must be an owner.", await Error(response));
        await Add("Olive", "owner");
        Assert.True((await _key.GetFromJsonAsync<JsonElement>("/api/sign-in")).GetProperty("people").GetBoolean());
        Assert.Equal(HttpStatusCode.OK, (await _key.GetAsync("/api/people")).StatusCode);
        // Capital letters and extra spaces in a name don't matter. In a password they do.
        Assert.Equal(HttpStatusCode.OK, await Me(await SignIn("  oLIVE ")));
        Assert.Equal(HttpStatusCode.Unauthorized, (await TrySignIn(new { name = "Olive", password = Password.ToUpperInvariant() })).StatusCode);
    }

    [Theory]
    [InlineData("Pat", "short", "prices", "at least 8")]
    [InlineData("Patricia", "patricia", "prices", "same as the name")]
    [InlineData(" ", Password, "prices", "Enter a name")]
    [InlineData("olive", Password, "prices", "already someone named")]
    [InlineData("Pat", Password, "support", "role must be")]
    [InlineData("Pat", Password, null, "role must be")]
    public async Task Someone_needs_a_free_name_a_good_password_and_a_role(string name, string password, string? role, string problem)
    {
        await Add("Olive", "owner");
        Assert.Contains(problem, await Error(await _key.PostAsJsonAsync("/api/people", new { name, password, role })));
        Assert.Single((await _key.GetFromJsonAsync<JsonElement>("/api/people")).GetProperty("people").EnumerateArray());
    }

    [Fact]
    public async Task Removing_someone_or_a_new_role_or_password_counts_right_away()
    {
        await Add("Olive", "owner");
        var id = await Add("Ed", "editor");
        var owner = await SignIn("Olive");
        var ed = await SignIn("Ed");
        Assert.Equal(HttpStatusCode.OK, (await ed.GetAsync("/api/decks")).StatusCode);

        (await owner.PutAsJsonAsync($"/api/people/{id}", new { role = "prices" })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Forbidden, (await ed.GetAsync("/api/decks")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await ed.GetAsync("/api/items")).StatusCode);

        (await owner.PutAsJsonAsync($"/api/people/{id}", new { password = "another horse" })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(ed));
        Assert.Equal(HttpStatusCode.Unauthorized, (await TrySignIn(new { name = "Ed", password = Password })).StatusCode);
        ed = await SignIn("Ed", "another horse");

        (await owner.DeleteAsync($"/api/people/{id}")).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(ed));
        Assert.Equal(HttpStatusCode.Unauthorized, (await TrySignIn(new { name = "Ed", password = "another horse" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, await Me(owner));
    }

    [Fact]
    public async Task There_is_always_an_owner_as_long_as_there_are_people()
    {
        var olive = await Add("Olive", "owner");
        var pat = await Add("Pat", "prices");
        Assert.Equal(HttpStatusCode.Conflict, (await _key.DeleteAsync($"/api/people/{olive}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await _key.PutAsJsonAsync($"/api/people/{olive}", new { role = "editor" })).StatusCode);
        (await _key.DeleteAsync($"/api/people/{pat}")).EnsureSuccessStatusCode();
        (await _key.DeleteAsync($"/api/people/{olive}")).EnsureSuccessStatusCode();
        Assert.False((await _key.GetFromJsonAsync<JsonElement>("/api/sign-in")).GetProperty("people").GetBoolean());
    }

    [Fact]
    public async Task Someone_can_change_their_own_password_and_sign_out()
    {
        await Add("Olive", "owner");
        await Add("Pat", "prices");
        var here = await SignIn("Pat");
        var elsewhere = await SignIn("Pat");
        Assert.Contains("current password", await Error(await here.PostAsJsonAsync("/api/me/password", new { before = "wrong", after = "another horse" })));
        (await here.PostAsJsonAsync("/api/me/password", new { before = Password, after = "another horse" })).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.OK, await Me(here));
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(elsewhere));
        await SignIn("Pat", "another horse");
        (await here.PostAsync("/api/sign-out", null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(here));
    }

    [Fact]
    public async Task Someone_for_prices_cannot_change_a_picture_and_an_editor_cannot_add_or_rename_a_screen()
    {
        await Add("Olive", "owner");
        await Add("Ed", "editor");
        await Add("Pat", "prices");
        var (ed, pat) = (await SignIn("Ed"), await SignIn("Pat"));
        var upload = await ed.PostAsync("/api/media", new ByteArrayContent([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1]));
        var mediaId = (await upload.Content.ReadFromJsonAsync<MediaItem>())!.Id;
        (await ed.PutAsJsonAsync("/api/items/100", new { id = "100", name = "Soup", price = 3, mediaId })).EnsureSuccessStatusCode();
        (await pat.PutAsJsonAsync("/api/items/100", new { id = "100", name = "Soup", price = 4 })).EnsureSuccessStatusCode();
        (await pat.PutAsJsonAsync("/api/items/200", new { id = "200", name = "Pie", mediaId })).EnsureSuccessStatusCode();
        var items = (await pat.GetFromJsonAsync<List<Item>>("/api/items"))!;
        Assert.Equal((4m, mediaId), (items[0].Price, items[0].MediaId));
        Assert.Null(items[1].MediaId);

        (await ed.PutAsJsonAsync("/api/decks/lunch", new Deck { Name = "Lunch", Slides = [new Slide { Id = "s1" }] })).EnsureSuccessStatusCode();
        Assert.Equal("Only an owner can add a screen.", await Error(await ed.PutAsJsonAsync("/api/screens/front", new { name = "Front", deckId = "lunch" })));
        Assert.Empty((await _key.GetFromJsonAsync<JsonElement>("/api/screens")).EnumerateArray());
        (await _key.PutAsJsonAsync("/api/screens/front", new { name = "Front" })).EnsureSuccessStatusCode();
        var saved = await (await ed.PutAsJsonAsync("/api/screens/front", new { name = "Mine", deckId = "lunch" })).Content.ReadFromJsonAsync<Screen>();
        Assert.Equal(("Front", "lunch"), (saved!.Name, saved.DeckId));
        (await ed.PostAsJsonAsync("/api/deploy", new { })).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task A_support_code_works_once_until_an_owner_ends_it()
    {
        await Add("Olive", "owner");
        var code = await AllowSupport();
        Assert.Matches("^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$", code);
        // However it's typed.
        var support = await SignIn(new { code = $" {code.Replace("-", "").ToLowerInvariant()} " });
        Assert.Equal(HttpStatusCode.OK, (await support.GetAsync("/api/alerts")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await support.GetAsync("/api/people")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await TrySignIn(new { code })).StatusCode);

        var next = await AllowSupport();
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(support));
        support = await SignIn(new { code = next });
        (await _key.DeleteAsync("/api/support")).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(support));

        var unused = await AllowSupport();
        (await _key.DeleteAsync("/api/support")).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Unauthorized, (await TrySignIn(new { code = unused })).StatusCode);
    }

    private People OpenPeople(string? data = null) => new(data ?? _data, "secret", NullLogger<People>.Instance);

    [Fact]
    public async Task Access_ends_by_itself()
    {
        var people = OpenPeople();
        var now = DateTimeOffset.UtcNow;
        await people.AddAsync(new PersonRequest("Olive", Password, Role.Owner));
        var late = await people.AllowSupportAsync(now);
        await Assert.ThrowsAsync<BoardException>(() => people.SignInAsync(new SignInRequest(Code: late.Code), "", now.AddHours(24)));
        var code = await people.AllowSupportAsync(now);
        // The 24 hours count from the moment that the owner allowed it.
        var support = await people.SignInAsync(new SignInRequest(Code: code.Code), "", now.AddHours(20));
        Assert.Equal(Role.Support, (await people.FindAsync(support.Session, now.AddHours(23.9)))!.Role);
        Assert.Null(await people.FindAsync(support.Session, now.AddHours(24)));
        Assert.Null(people.Status(now.AddHours(24)).Support);

        var olive = await people.SignInAsync(new SignInRequest("Olive", Password), "", now);
        Assert.NotNull(await people.FindAsync(olive.Session, now.AddDays(29)));
        // Using it keeps it alive, also when the board server restarts.
        people = OpenPeople();
        Assert.NotNull(await people.FindAsync(olive.Session, now.AddDays(58)));
        Assert.Null(await people.FindAsync(olive.Session, now.AddDays(89)));
    }

    [Fact]
    public async Task Guessing_gets_slower_and_slower()
    {
        var people = OpenPeople();
        var now = DateTimeOffset.UtcNow;
        await people.AddAsync(new PersonRequest("Olive", Password, Role.Owner));
        async Task<int> Try(string name, string password, string address, DateTimeOffset at)
        {
            try { await people.SignInAsync(new SignInRequest(name, password), address, at); return 200; }
            catch (BoardException e) { return e.Status; }
        }
        for (var i = 0; i < 6; i++) Assert.Equal(401, await Try("Olive", $"wrong {i}", $"computer {i}", now));
        // Also from another computer, and with the right password.
        Assert.Equal(429, await Try("Olive", Password, "computer 9", now));
        Assert.Equal(200, await Try("Olive", Password, "computer 9", now.AddSeconds(5)));

        for (var i = 0; i < 6; i++) Assert.Equal(401, await Try($"someone {i}", "wrong", "one computer", now));
        Assert.Equal(429, await Try("Olive", Password, "one computer", now));
        Assert.Equal(200, await Try("Olive", Password, "another computer", now));

        // The same goes for the edit key. A script that keeps using an old one isn't guessing.
        for (var i = 0; i < 20; i++) Assert.Null(people.WithKey("old key", "here", now));
        Assert.NotNull(people.WithKey("secret", "here", now));
        for (var i = 0; i < 6; i++) Assert.Null(people.WithKey($"guess {i}", "here", now));
        Assert.Equal(429, Assert.Throws<BoardException>(() => people.WithKey("secret", "here", now)).Status);
        Assert.NotNull(people.WithKey("secret", "there", now));
        Assert.NotNull(people.WithKey("secret", "here", now.AddMinutes(1)));
    }

    [Fact]
    public async Task Many_guesses_at_the_same_moment_do_not_help()
    {
        var people = OpenPeople();
        await people.AddAsync(new PersonRequest("Olive", Password, Role.Owner));
        var now = DateTimeOffset.UtcNow;
        var results = await Task.WhenAll(Enumerable.Range(0, 30).Select(async i =>
        {
            try { await people.SignInAsync(new SignInRequest("Olive", $"wrong {i}"), "", now); return 200; }
            catch (BoardException e) { return e.Status; }
        }));
        Assert.Equal(6, results.Count(r => r == 401));
        Assert.Equal(24, results.Count(r => r == 429));
    }

    [Fact]
    public async Task Passwords_codes_and_sessions_are_not_in_the_files_or_a_backup()
    {
        await Add("Olive", "owner");
        var code = await AllowSupport();
        var response = await TrySignIn(new { name = "Olive", password = Password });
        var session = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("session").GetString()!;
        var kept = await File.ReadAllTextAsync(Path.Combine(_data, "people.json"));
        Assert.Contains("Olive", kept);
        foreach (var secret in new[] { Password, code, code.Replace("-", ""), session }) Assert.DoesNotContain(secret, kept);
        Assert.DoesNotContain("pbkdf2", await _key.GetStringAsync("/api/people"));

        var file = (await (await _key.PostAsync("/api/backup", null)).Content.ReadFromJsonAsync<BackupFile>())!;
        using var zip = new System.IO.Compression.ZipArchive(await _key.GetStreamAsync($"/backup/{file.Id}"));
        Assert.DoesNotContain(zip.Entries, e => e.FullName.Contains("people"));
    }

    [Fact]
    public async Task A_damaged_list_is_kept_and_the_key_still_works()
    {
        await File.WriteAllTextAsync(Path.Combine(_data, "people.json"), "{ \"people\": [");
        var people = OpenPeople();
        Assert.False(people.Any);
        Assert.NotNull(people.WithKey("secret", "", DateTimeOffset.UtcNow));
        Assert.Equal("{ \"people\": [", await File.ReadAllTextAsync(Path.Combine(_data, "people.json.damaged")));
        await people.AddAsync(new PersonRequest("Olive", Password, Role.Owner));
        Assert.True(OpenPeople().Any);
    }
}
