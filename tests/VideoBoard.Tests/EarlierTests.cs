using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using VideoBoard.Core;
using VideoBoard.Server;
using Xunit;

namespace VideoBoard.Tests;

public sealed class EarlierTests : IDisposable
{
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];
    private readonly string _data = Directory.CreateTempSubdirectory("board-").FullName;
    private readonly WebApplicationFactory<Program> _app;
    private readonly HttpClient _editor;

    public EarlierTests()
    {
        _app = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b
            .UseSetting("Board:DataDirectory", _data)
            .UseSetting("Board:EditKey", "secret"));
        _editor = _app.CreateClient();
        _editor.DefaultRequestHeaders.Add("X-Edit-Key", "secret");
        // A player from before 1.1.0 wouldn't get items that are sold out.
        _editor.DefaultRequestHeaders.Add(ProductVersion.PlayerHeader, "1.1.0");
    }

    public void Dispose()
    {
        _app.Dispose();
        Directory.Delete(_data, recursive: true);
    }

    private static Element Text(string text, string? itemId = null) => new() { Id = "e", Type = "text", W = 10, H = 10, Text = text, ItemId = itemId };
    private static Deck DeckOf(string name, params Element[] elements) => new() { Name = name, Slides = [new Slide { Id = "s", Elements = [.. elements] }] };
    private async Task Put(string path, object body)
    {
        var response = await _editor.PutAsJsonAsync($"/api/{path}", body);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }
    private Task Assign(string screen, string deck, List<ScheduledDeck>? schedule = null) => Put($"screens/{screen}", new Screen { Name = screen, DeckId = deck, Schedule = schedule });
    private async Task Deploy(params string[] screens) => (await _editor.PostAsJsonAsync("/api/deploy", screens.Length == 0 ? new { } : (object)new { screens })).EnsureSuccessStatusCode();
    private async Task Show(string text)
    {
        await Put("decks/menu", DeckOf("Menu", Text(text)));
        await Deploy();
    }
    private async Task<Release> Released(string screen = "front") => (await _editor.GetFromJsonAsync<Release>($"/api/screens/{screen}/release"))!;
    private async Task<string?> Shown(string screen = "front") => (await Released(screen)).Deck.Slides[0].Elements[0].Text;
    private async Task<ScreenDeploys> Deploys(string screen = "front") => (await _editor.GetFromJsonAsync<List<ScreenDeploys>>("/api/earlier-deploys"))!.Single(s => s.ScreenId == screen);
    private Task<HttpResponseMessage> GoBack(params (string Screen, string? Id)[] to) => _editor.PostAsJsonAsync("/api/earlier-deploys", new { screens = to.ToDictionary(t => t.Screen, t => t.Id) });
    private async Task Undo(string screen = "front") => (await GoBack((screen, (await Deploys(screen)).Earlier[0].Id))).EnsureSuccessStatusCode();
    private async Task<Screen> ScreenNow() => (await _editor.GetFromJsonAsync<List<System.Text.Json.JsonElement>>("/api/screens"))!.Select(s => new Screen { Id = s.GetProperty("id").GetString()!, DeckId = s.GetProperty("deckId").GetString() }).Single(s => s.Id == "front");
    private Task<List<DeletedDeckSummary>?> Deleted() => _editor.GetFromJsonAsync<List<DeletedDeckSummary>>("/api/deleted-decks");
    private async Task<string> Upload() => (await (await _editor.PostAsync("/api/media", new ByteArrayContent(Png))).Content.ReadFromJsonAsync<MediaItem>())!.Id;

    [Fact]
    public async Task A_deploy_can_be_undone_and_that_can_be_undone_too()
    {
        await Put("decks/menu", DeckOf("Menu", Text("one")));
        await Assign("front", "menu");
        Assert.Empty((await _editor.GetFromJsonAsync<List<ScreenDeploys>>("/api/earlier-deploys"))!);
        await Deploy();
        Assert.Empty((await Deploys()).Earlier);
        await Show("two");

        var before = await Released();
        await Undo();
        var after = await Released();
        Assert.Equal("one", await Shown());
        Assert.Equal(before.Version + 1, after.Version);
        Assert.NotEqual(before.Id, after.Id);
        // The editor still has the newest work, which the next deploy sends.
        Assert.Equal("two", (await _editor.GetFromJsonAsync<Deck>("/api/decks/menu"))!.Slides[0].Elements[0].Text);

        await Undo();
        Assert.Equal("two", await Shown());
        Assert.Single((await Deploys()).Earlier);
        await Deploy();
        Assert.Single((await Deploys()).Earlier);
    }

    [Fact]
    public async Task Earlier_slides_get_the_prices_and_sold_out_items_of_now()
    {
        await Put("items/1", new Item { Name = "Ribs", Price = 12m });
        await Put("decks/menu", DeckOf("Menu", Text("{name} ${price}", "1")));
        await Assign("front", "menu");
        await Deploy();
        await Put("decks/menu", DeckOf("Menu", Text("Mistake")));
        await Deploy();
        await Put("items/1", new Item { Name = "Ribs", Price = 14m });
        await Put("items/1/sold-out", new { soldOut = true });

        await Undo();
        var release = await Released();
        Assert.Equal((14m, true), (release.Items!.Single().Price, release.Items!.Single().SoldOut));
        Assert.Equal("Ribs $14.00", release.Deck.Slides[0].Elements[0].Text);
        Assert.Empty((await _editor.GetFromJsonAsync<List<Screen>>("/api/item-updates"))!);

        // Prices and the switch aren't deploys, so they don't fill the list or change its times.
        var then = (await Deploys()).Current.DeployedAt;
        await Put("items/1/sold-out", new { soldOut = false });
        await Put("items/1", new Item { Name = "Ribs", Price = 15m });
        (await _editor.PostAsync("/api/item-updates", null)).EnsureSuccessStatusCode();
        Assert.Equal((then, 1), ((await Deploys()).Current.DeployedAt, (await Deploys()).Earlier.Count));
    }

    [Fact]
    public async Task An_item_that_is_gone_stops_it_for_all_screens()
    {
        await Put("items/1", new Item { Name = "Ribs", Price = 12m });
        await Put("decks/menu", DeckOf("Menu", Text("{name}", "1")));
        await Put("decks/deli", DeckOf("Deli", Text("one")));
        await Assign("front", "menu");
        await Assign("deli", "deli");
        await Deploy();
        await Put("decks/menu", DeckOf("Menu", Text("two")));
        await Put("decks/deli", DeckOf("Deli", Text("two")));
        await Deploy();
        (await _editor.DeleteAsync("/api/items/1")).EnsureSuccessStatusCode();

        var response = await GoBack(("deli", (await Deploys("deli")).Earlier[0].Id), ("front", (await Deploys()).Earlier[0].Id));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("item '1' doesn't exist", (await response.Content.ReadAsStringAsync()).Replace("\\u0027", "'"));
        Assert.Equal(("two", "two"), (await Shown("deli"), await Shown()));
        await Undo("deli");
        Assert.Equal(("one", "two"), (await Shown("deli"), await Shown()));
    }

    [Fact]
    public async Task The_screen_gets_its_old_deck_back_unless_something_else_was_chosen_since()
    {
        await Put("decks/menu", DeckOf("Menu", Text("menu")));
        await Put("decks/deli", DeckOf("Deli", Text("deli")));
        await Put("decks/sale", DeckOf("Sale", Text("sale")));
        await Assign("front", "menu", [new ScheduledDeck("sale", new When { Days = ["tue"] })]);
        await Deploy();
        await Assign("front", "deli", []);
        await Deploy();
        var earlier = Assert.Single((await Deploys()).Earlier);
        Assert.Equal(("Menu", "Sale"), (earlier.Deck, Assert.Single(earlier.Others)));

        await Undo();
        Assert.Equal("menu", (await ScreenNow()).DeckId);
        await Deploy();
        Assert.Equal("menu", await Shown());
        Assert.Equal("sale", Assert.Single((await Released()).Schedule!).DeckId);

        // Chosen, but not deployed yet.
        await Assign("front", "sale", []);
        await Undo();
        Assert.Equal("deli", await Shown());
        Assert.Equal("sale", (await ScreenNow()).DeckId);

        // The deck of the earlier slides doesn't have to exist anymore.
        await Deploy();
        (await _editor.DeleteAsync("/api/decks/deli")).EnsureSuccessStatusCode();
        await Undo();
        Assert.Equal("deli", await Shown());
        Assert.Equal("sale", (await ScreenNow()).DeckId);
    }

    [Fact]
    public async Task The_last_ten_are_kept_and_deploying_the_same_slides_again_does_not_count()
    {
        await Put("decks/menu", DeckOf("Menu", Text("0")));
        await Assign("front", "menu");
        for (var n = 0; n <= 12; n++) { await Show($"{n}"); await Deploy(); }
        var deploys = await Deploys();
        Assert.Equal(BoardStore.EarlierDeploysKept, deploys.Earlier.Count);
        Assert.Equal(deploys.Earlier.OrderByDescending(e => e.DeployedAt), deploys.Earlier);
        (await GoBack(("front", deploys.Earlier[^1].Id))).EnsureSuccessStatusCode();
        Assert.Equal("2", await Shown());
    }

    [Fact]
    public async Task What_was_deployed_before_the_update_is_kept_at_the_next_deploy()
    {
        await Put("decks/menu", DeckOf("Menu", Text("old")));
        await Assign("front", "menu");
        await Deploy();
        Directory.Delete(Path.Combine(_data, "earlier-deploys"), recursive: true);
        Assert.Null((await Deploys()).Current.Id);

        await Show("new");
        // A damaged file doesn't get in the way.
        File.WriteAllText(Path.Combine(_data, "earlier-deploys", "front", "damaged.json"), "{");
        await Undo();
        Assert.Equal("old", await Shown());
    }

    [Fact]
    public async Task Wrong_requests_change_nothing()
    {
        await Put("decks/menu", DeckOf("Menu", Text("one")));
        await Assign("front", "menu");
        await Deploy();
        Assert.Equal(HttpStatusCode.BadRequest, (await GoBack()).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _editor.PostAsJsonAsync("/api/earlier-deploys", new { })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await GoBack(("front", "nothing"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await GoBack(("nobody", "nothing"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await GoBack(("..", "../../screens/front"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _editor.GetAsync("/api/earlier-deploys/front/nothing")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _editor.PostAsync("/api/deleted-decks/nothing", null)).StatusCode);
        Assert.Equal(1, (await Released()).Version);
        foreach (var path in new[] { "earlier-deploys", "deleted-decks" }) Assert.Equal(HttpStatusCode.Unauthorized, (await _app.CreateClient().GetAsync($"/api/{path}")).StatusCode);
    }

    [Fact]
    public async Task A_removed_screen_starts_over()
    {
        await Put("decks/menu", DeckOf("Menu", Text("one")));
        await Assign("front", "menu");
        await Deploy();
        await Show("two");
        (await _editor.DeleteAsync("/api/screens/front")).EnsureSuccessStatusCode();
        await Assign("front", "menu");
        await Deploy();
        Assert.Empty((await Deploys()).Earlier);
    }

    [Fact]
    public async Task A_deleted_deck_can_be_brought_back()
    {
        await Put("decks/menu", DeckOf("Menu", Text("one")) with { ScreenShape = "9:16" });
        Assert.Empty((await Deleted())!);
        (await _editor.DeleteAsync("/api/decks/menu")).EnsureSuccessStatusCode();
        (await _editor.DeleteAsync("/api/decks/menu")).EnsureSuccessStatusCode();
        var deleted = Assert.Single((await Deleted())!);
        Assert.Equal(("Menu", 1, "9:16", 90), (deleted.Name, deleted.Slides, deleted.ScreenShape, (deleted.KeptUntil - deleted.DeletedAt).Days));

        // Another deck took its place.
        await Put("decks/menu", DeckOf("Menu", Text("two")));
        var back = (await (await _editor.PostAsync($"/api/deleted-decks/{deleted.Id}", null)).Content.ReadFromJsonAsync<DeckSummary>())!;
        Assert.Equal(("menu-2", "Menu (2)"), (back.Id, back.Name));
        Assert.Equal("one", (await _editor.GetFromJsonAsync<Deck>("/api/decks/menu-2"))!.Slides[0].Elements[0].Text);
        Assert.Equal("two", (await _editor.GetFromJsonAsync<Deck>("/api/decks/menu"))!.Slides[0].Elements[0].Text);
        Assert.Empty((await Deleted())!);
        Assert.Equal(HttpStatusCode.NotFound, (await _editor.PostAsync($"/api/deleted-decks/{deleted.Id}", null)).StatusCode);
    }

    [Fact]
    public async Task A_deleted_deck_goes_after_ninety_days()
    {
        await Put("decks/menu", DeckOf("Menu", Text("one")));
        (await _editor.DeleteAsync("/api/decks/menu")).EnsureSuccessStatusCode();
        var file = Assert.Single(Directory.GetFiles(Path.Combine(_data, "deleted-decks")));
        void Age(int days) => File.WriteAllText(file, System.Text.RegularExpressions.Regex.Replace(File.ReadAllText(file), "\"deletedAt\":\"[^\"]*\"", $"\"deletedAt\":\"{DateTimeOffset.UtcNow.AddDays(-days):O}\""));
        Age(89);
        Assert.Single((await Deleted())!);
        Age(91);
        Assert.Empty((await Deleted())!);
        Assert.False(File.Exists(file));
    }

    [Fact]
    public async Task What_is_kept_does_not_stop_a_file_from_being_deleted()
    {
        var picture = await Upload();
        await Put("decks/menu", DeckOf("Menu", new Element { Id = "e", Type = "image", W = 10, H = 10, MediaId = picture }));
        await Put("decks/copy", DeckOf("Copy", new Element { Id = "e", Type = "image", W = 10, H = 10, MediaId = picture }));
        await Assign("front", "menu");
        await Deploy();
        await Show("two");
        (await _editor.DeleteAsync("/api/decks/copy")).EnsureSuccessStatusCode();
        Assert.Equal(["earlier slides of front", "the deleted deck Copy"], (await _editor.GetFromJsonAsync<List<string>>($"/api/media/{picture}/lost"))!);

        (await _editor.DeleteAsync($"/api/media/{picture}")).EnsureSuccessStatusCode();
        var earlier = Assert.Single((await Deploys()).Earlier);
        Assert.Equal(1, earlier.MissingMedia);
        var response = await GoBack(("front", earlier.Id));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("was deleted", await response.Content.ReadAsStringAsync());
        Assert.Equal(1, Assert.Single((await Deleted())!).MissingMedia);
        Assert.Equal("two", await Shown());
    }

    [Fact]
    public async Task Restoring_a_backup_leaves_what_is_kept_alone()
    {
        await Put("decks/menu", DeckOf("Menu", Text("one")));
        await Assign("front", "menu");
        await Deploy();
        await Show("two");
        var made = (await (await _editor.PostAsync("/api/backup", null)).Content.ReadFromJsonAsync<BackupFile>())!;
        var file = await _editor.GetByteArrayAsync($"/backup/{made.Id}");
        await Show("three");
        await Put("decks/other", DeckOf("Other", Text("x")));
        (await _editor.DeleteAsync("/api/decks/other")).EnsureSuccessStatusCode();

        var report = (await (await _editor.PostAsync("/api/restore", new ByteArrayContent(file))).Content.ReadFromJsonAsync<BackupReport>())!;
        (await _editor.PostAsync($"/api/restore/{report.Id}?replace=true", null)).EnsureSuccessStatusCode();
        Assert.Equal(2, (await Deploys()).Earlier.Count);
        Assert.Single((await Deleted())!);
        await Undo();
        Assert.Equal("two", await Shown());
    }
}
