using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using VideoBoard.Core;
using VideoBoard.Server;
using Xunit;

namespace VideoBoard.Tests;

public sealed class LicenseTests : IDisposable
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now = new(2027, 3, 1, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private readonly string _data = Directory.CreateTempSubdirectory("board-").FullName;
    // Its own key for each test, because they share the stand-in for the license server.
    private readonly string _key = Guid.NewGuid().ToString();
    private readonly Clock _clock = new();
    private WebApplicationFactory<Program>? _app;
    private HttpClient _editor = null!, _anyone = null!;

    public void Dispose()
    {
        _app?.Dispose();
        Directory.Delete(_data, recursive: true);
    }

    /// <summary>Starts the board server, the way it is after setup with this key. Without one, it's like a board from before there were licenses.</summary>
    private async Task Start(string? key, int? screens = null)
    {
        if (screens is not null) Sell(screens);
        if (key is not null) File.WriteAllText(Path.Combine(_data, "license-key.txt"), key + "\r\n");
        _app?.Dispose();
        _app = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b
            .UseSetting("Board:DataDirectory", _data)
            .UseSetting("Board:EditKey", "secret")
            .UseSetting("Board:LicenseKey", "")
            .ConfigureTestServices(s => s.AddSingleton<TimeProvider>(_clock)));
        _editor = _app.CreateClient();
        _editor.DefaultRequestHeaders.Add("X-Edit-Key", "secret");
        _anyone = _app.CreateClient();
        await Check();
    }

    private void Sell(object? screens, bool isActive = true, bool planIsActive = true, string entitlement = "boardly.screens.max") =>
        TestLicenseServer.Answers[_key] = (200, TestLicenseServer.Json(_key, screens, isActive, planIsActive, entitlement));
    private void PullThePlug() => TestLicenseServer.Answers[_key] = (503, "");
    private Task Check() => _app!.Services.GetRequiredService<License>().CheckAsync();
    private async Task Pass(double days) { _clock.Now += TimeSpan.FromDays(days); await Check(); }
    private Task<LicenseStatus?> Status() => _editor.GetFromJsonAsync<LicenseStatus>("/api/license");

    private async Task<HttpStatusCode> Add(string id)
    {
        await _editor.PutAsJsonAsync("/api/decks/menu", new Deck { Name = "Menu", Slides = [new Slide { Id = "s1", Elements = [new Element { Id = "e1", Type = "text", W = 10, H = 10, Text = "Soup" }] }] });
        return (await _editor.PutAsJsonAsync($"/api/screens/{id}", new { deckId = "menu" })).StatusCode;
    }
    private async Task AddAndDeploy(params string[] ids)
    {
        foreach (var id in ids) Assert.Equal(HttpStatusCode.OK, await Add(id));
        (await _editor.PostAsJsonAsync("/api/deploy", new { })).EnsureSuccessStatusCode();
    }

    /// <summary>What a player that already shows something gets.</summary>
    private async Task<Release?> Shows(string id)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"/api/screens/{id}/release");
        request.Headers.TryAddWithoutValidation("If-None-Match", "\"earlier\"");
        using var response = await _anyone.SendAsync(request);
        return response.StatusCode == HttpStatusCode.NotFound ? null : await response.Content.ReadFromJsonAsync<Release>();
    }
    private async Task<bool> ShowsSlides(string id) => (await Shows(id))!.Deck.Slides.Any(s => s.Id == "s1");
    private async Task<bool> HasBanner(string id) => (await Shows(id))!.Deck.Slides.All(s => s.Elements.Any(e => e.Id == "license-banner"));
    private async Task<bool> EditorWorks() => (await _editor.GetAsync("/api/decks")).StatusCode == HttpStatusCode.OK;

    [Fact]
    public async Task The_key_from_setup_is_used_and_the_file_goes()
    {
        await Start(_key, 2);
        var status = (await Status())!;
        Assert.Equal(("valid", _key, 2, "Basic"), (status.State, status.Key, status.Screens, status.Plan));
        Assert.False(status.Warn);
        Assert.False(File.Exists(Path.Combine(_data, "license-key.txt")));
        await Start(null);
        Assert.Equal("valid", (await Status())!.State);
    }

    [Fact]
    public async Task No_more_screens_can_be_on_than_the_license_has()
    {
        await Start(_key, 2);
        await AddAndDeploy("a", "b");
        Assert.Equal(HttpStatusCode.Conflict, await Add("c"));
        // One that is there can still change.
        Assert.Equal(HttpStatusCode.OK, await Add("b"));

        (await _editor.PutAsJsonAsync("/api/screens/a/off", new { off = true })).EnsureSuccessStatusCode();
        Assert.Equal("notice-off", (await Shows("a"))!.Id);
        Assert.Equal(HttpStatusCode.OK, await Add("c"));
        // Saving a screen doesn't turn it on, also not when asked to.
        await _editor.PutAsJsonAsync("/api/screens/a", new { deckId = "menu", off = false });
        Assert.Equal("notice-off", (await Shows("a"))!.Id);
        Assert.Equal(HttpStatusCode.Conflict, (await _editor.PutAsJsonAsync("/api/screens/a/off", new { off = false })).StatusCode);

        // More were bought. Nobody has to press a button for it.
        Sell(3);
        (await _editor.PutAsJsonAsync("/api/screens/a/off", new { off = false })).EnsureSuccessStatusCode();
        Assert.True(await ShowsSlides("a"));
    }

    [Fact]
    public async Task With_fewer_screens_none_shows_slides_until_someone_chose()
    {
        await Start(_key, 4);
        await AddAndDeploy("a", "b", "c", "d");
        Sell(2);
        await Check();
        Assert.True((await Status())!.MustChoose);
        foreach (var id in new[] { "a", "b", "c", "d" }) Assert.Equal("notice-choose", (await Shows(id))!.Id);
        Assert.True(await EditorWorks());

        Task<HttpResponseMessage> Choose(string a, string b, string c, string? d) => _editor.PutAsJsonAsync("/api/screens", new[] { ("a", a), ("b", b), ("c", c), ("d", d) }.Where(x => x.Item2 is not null).ToDictionary(x => x.Item1, x => x.Item2));
        Assert.Equal(HttpStatusCode.BadRequest, (await Choose("on", "on", "on", "off")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Choose("on", "on", "off", null)).StatusCode);
        Assert.Equal("notice-choose", (await Shows("a"))!.Id);
        (await Choose("on", "off", "remove", "on")).EnsureSuccessStatusCode();

        Assert.True(await ShowsSlides("a"));
        Assert.True(await ShowsSlides("d"));
        Assert.Equal("notice-off", (await Shows("b"))!.Id);
        Assert.Equal("notice-removed", (await Shows("c"))!.Id);
        Assert.False((await Status())!.MustChoose);
    }

    [Fact]
    public async Task A_removed_screen_stops_but_one_that_was_never_here_keeps_playing()
    {
        await Start(_key, 2);
        await AddAndDeploy("a");
        (await _editor.DeleteAsync("/api/screens/a")).EnsureSuccessStatusCode();
        Assert.Equal("notice-removed", (await Shows("a"))!.Id);
        Assert.Null(await Shows("other"));
        // Its player was set up again, so it has nothing yet.
        Assert.Equal(HttpStatusCode.NotFound, (await _anyone.GetAsync("/api/screens/a/release")).StatusCode);
        await AddAndDeploy("a");
        Assert.True(await ShowsSlides("a"));
    }

    [Fact]
    public async Task Without_an_answer_everything_works_for_14_days_and_then_the_slides_stay_with_a_banner()
    {
        await Start(_key, 2);
        await AddAndDeploy("a", "b");
        PullThePlug();
        await Pass(1);
        Assert.Equal(("unreachable", false), ((await Status())!.State, (await Status())!.Warn));
        await Pass(12.9);
        Assert.True((await Status())!.Warn);
        Assert.True(await EditorWorks());
        Assert.False(await HasBanner("a"));
        Assert.Equal(HttpStatusCode.Conflict, await Add("c"));

        await Pass(0.2);
        Assert.Equal(HttpStatusCode.PaymentRequired, (await _editor.GetAsync("/api/decks")).StatusCode);
        Assert.True(await ShowsSlides("a"));
        Assert.True(await HasBanner("a"));
        Assert.True((await _editor.GetAsync("/api/me")).IsSuccessStatusCode);

        Sell(2);
        (await _editor.PostAsync("/api/license/check", null)).EnsureSuccessStatusCode();
        Assert.True(await EditorWorks());
        Assert.False(await HasBanner("a"));
    }

    public static TheoryData<string> WaysToRefuse => ["off", "plan", "missing", "renamed", "text", "negative", "unknown"];

    private void Refuse(string way)
    {
        switch (way)
        {
            case "off": Sell(2, isActive: false); break;
            case "plan": Sell(2, planIsActive: false); break;
            case "missing": TestLicenseServer.Answers[_key] = (200, TestLicenseServer.Reply(_key, new { licenseKey = _key, isActive = true, plan = new { isActive = true }, values = Array.Empty<object>() })); break;
            case "renamed": Sell(2, entitlement: "other.screens.max"); break;
            case "text": Sell("unlimited"); break;
            case "negative": Sell(-1); break;
            case "unknown": TestLicenseServer.Answers.TryRemove(_key, out _); break;
        }
    }

    [Theory]
    [MemberData(nameof(WaysToRefuse))]
    public async Task A_license_that_stops_working_takes_effect_after_7_days(string way)
    {
        await Start(_key, 2);
        await AddAndDeploy("a");
        await Pass(1);
        Refuse(way);
        await Check();
        var status = (await Status())!;
        Assert.Equal(("refused", true, 2), (status.State, status.Warn, status.Screens));
        await Pass(6.9);
        Assert.True(await EditorWorks());
        Assert.True(await ShowsSlides("a"));
        // Pulling the plug doesn't give more time.
        PullThePlug();
        await Pass(0.2);
        Assert.False(await EditorWorks());
        Assert.Equal("notice-license", (await Shows("a"))!.Id);

        Sell(2);
        await Check();
        Assert.True(await EditorWorks());
        Assert.True(await ShowsSlides("a"));
    }

    [Fact]
    public async Task A_board_that_was_blocked_gets_no_new_time_when_the_answer_is_no()
    {
        await Start(_key, 2);
        PullThePlug();
        await Pass(15);
        Refuse("off");
        await Pass(0.1);
        Assert.False(await EditorWorks());
        // Or with another key that can't be checked.
        var other = Guid.NewGuid().ToString();
        TestLicenseServer.Answers[other] = (503, "");
        (await _editor.PutAsJsonAsync("/api/license", new { key = other })).EnsureSuccessStatusCode();
        Assert.False(await EditorWorks());
        await Start(null);
        Assert.False(await EditorWorks());
    }

    [Fact]
    public async Task A_board_without_a_key_works_for_14_days_and_can_get_one_in_the_editor()
    {
        await Start(null);
        await AddAndDeploy("a");
        // Nobody said how many there may be.
        Assert.Equal(HttpStatusCode.Conflict, await Add("b"));
        await Pass(13);
        await Start(null);
        Assert.Equal(("none", true), ((await Status())!.State, (await Status())!.Warn));
        Assert.True(await EditorWorks());
        await Pass(2);
        Assert.False(await EditorWorks());
        Assert.Equal("notice-license", (await Shows("a"))!.Id);

        var refused = await _editor.PutAsJsonAsync("/api/license", new { key = _key });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Null((await Status())!.Key);
        Sell(5);
        (await _editor.PutAsJsonAsync("/api/license", new { key = $" {_key} " })).EnsureSuccessStatusCode();
        Assert.True(await EditorWorks());
        Assert.True(await ShowsSlides("a"));
    }

    [Fact]
    public async Task Setup_without_internet_gives_14_days_and_the_number_counts_once_it_is_known()
    {
        PullThePlug();
        await Start(_key);
        Assert.Equal(("unreachable", (int?)null), ((await Status())!.State, (await Status())!.Screens));
        await AddAndDeploy("a");
        Assert.Equal(HttpStatusCode.Conflict, await Add("b"));
        Sell(2);
        Assert.Equal(HttpStatusCode.OK, await Add("b"));
        Assert.Equal(HttpStatusCode.Conflict, await Add("c"));
    }

    [Theory]
    [InlineData("<html>Welcome to our Wi-Fi</html>")]
    [InlineData("{}")]
    [InlineData("[]")]
    [InlineData("{\"success\":true,\"data\":{\"licenseKey\":\"other\",\"isActive\":false}}")]
    [InlineData("{\"success\":true,\"data\":null}")]
    [InlineData("{\"success\":false,\"message\":\"Something went wrong\",\"data\":null}")]
    public async Task Another_answer_than_from_the_license_server_is_no_answer(string body)
    {
        await Start(_key, 2);
        TestLicenseServer.Answers[_key] = (200, body);
        await Check();
        Assert.Equal("unreachable", (await Status())!.State);
    }

    [Fact]
    public async Task A_backup_with_too_many_screens_comes_back_with_some_turned_off()
    {
        await Start(_key, 3);
        await AddAndDeploy("a", "b", "c");
        var backup = (await (await _editor.PostAsync("/api/backup", null)).Content.ReadFromJsonAsync<BackupFile>())!;
        var file = await _anyone.GetByteArrayAsync($"/backup/{backup.Id}");
        foreach (var id in new[] { "a", "b" }) await _editor.DeleteAsync($"/api/screens/{id}");
        Sell(2);
        await Check();
        var report = (await (await _editor.PostAsync("/api/restore", new ByteArrayContent(file))).Content.ReadFromJsonAsync<BackupReport>())!;
        Assert.Equal(["b"], report.Replace.TurnedOff);
        (await _editor.PostAsync($"/api/restore/{report.Id}?replace=true", null)).EnsureSuccessStatusCode();
        Assert.False((await Status())!.MustChoose);
        Assert.True(await ShowsSlides("c"));
        Assert.Equal("notice-off", (await Shows("b"))!.Id);
        Assert.NotEqual("notice-removed", (await Shows("a"))!.Id);
    }

    [Fact]
    public async Task The_setup_program_asks_for_the_same_things()
    {
        var folder = new DirectoryInfo(AppContext.BaseDirectory);
        while (!File.Exists(Path.Combine(folder!.FullName, "VideoBoard.slnx"))) folder = folder.Parent;
        var script = await File.ReadAllTextAsync(Path.Combine(folder.FullName, "install/server/common.ps1"));
        Assert.Contains($"$licenseServer = '{LicenseServer.Address}'", script);
        Assert.Contains($"$screensKey = '{LicenseServer.ScreensKey}'", script);
    }

    [Fact]
    public async Task Only_owners_and_support_see_the_key()
    {
        await Start(_key, 2);
        await _editor.PostAsJsonAsync("/api/people", new { name = "Olga", password = "longenough", role = "owner" });
        await _editor.PostAsJsonAsync("/api/people", new { name = "Ed", password = "longenough", role = "editor" });
        var session = (await (await _anyone.PostAsJsonAsync("/api/sign-in", new { name = "Ed", password = "longenough" })).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("session").GetString();
        _anyone.DefaultRequestHeaders.Add("X-Session", session);
        Assert.DoesNotContain(_key, await _anyone.GetStringAsync("/api/license"));
        Assert.Equal(HttpStatusCode.Forbidden, (await _anyone.PutAsJsonAsync("/api/license", new { key = _key })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await _anyone.PutAsJsonAsync("/api/screens/a/off", new { off = true })).StatusCode);
    }
}
