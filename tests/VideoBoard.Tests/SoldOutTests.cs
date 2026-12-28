using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using VideoBoard.Core;
using Xunit;

namespace VideoBoard.Tests;

public sealed class SoldOutTests : IDisposable
{
    private readonly string _data = Directory.CreateTempSubdirectory("board-").FullName;
    private readonly WebApplicationFactory<Program> _app;
    private readonly HttpClient _editor;

    public SoldOutTests()
    {
        _app = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b
            .UseSetting("Board:DataDirectory", _data)
            .UseSetting("Board:EditKey", "secret"));
        _editor = _app.CreateClient();
        _editor.DefaultRequestHeaders.Add("X-Edit-Key", "secret");
    }

    public void Dispose()
    {
        _app.Dispose();
        Directory.Delete(_data, recursive: true);
    }

    private static readonly Item Ribs = new() { Id = "1", Name = "Ribs", Category = "Grill", Price = 12m };
    private static readonly Item Burger = new() { Id = "2", Name = "Burger", Category = "Grill", Price = 8m };
    private static Element Line(string itemId) => new() { Id = $"e{itemId}", Type = "text", W = 10, H = 10, ItemId = itemId, Text = "{name} ${price}" };
    private static readonly Element Table = new() { Id = "t", Type = "table", W = 10, H = 10, ItemsFrom = new ItemSource("Grill", ["{name}", "{price}"]) };
    private static readonly Element Heading = new() { Id = "h", Type = "text", W = 10, H = 10, Text = "Grill" };

    private async Task Save(Item item) => (await _editor.PutAsJsonAsync($"/api/items/{item.Id}", item)).EnsureSuccessStatusCode();
    private async Task<int> Switch(string id, bool soldOut) => await Count(await _editor.PutAsJsonAsync($"/api/items/{id}/sold-out", new { soldOut }));
    private async Task<int> Show(string show) => await Count(await _editor.PutAsJsonAsync("/api/sold-out", new { show }));
    private static async Task<int> Count(HttpResponseMessage response) => (await response.EnsureSuccessStatusCode().Content.ReadFromJsonAsync<List<Dictionary<string, object>>>())!.Count;
    private async Task<bool?> IsSoldOut(string id) => (await _editor.GetFromJsonAsync<List<Item>>("/api/items"))!.Single(i => i.Id == id).SoldOut;
    private async Task<int> OldScreens() => (await _editor.GetFromJsonAsync<List<Screen>>("/api/item-updates"))!.Count;

    private async Task<Release> Released(string? player = "1.1.0", string screen = "front")
    {
        var request = new HttpRequestMessage(HttpMethod.Get, $"/api/screens/{screen}/release");
        if (player is not null) request.Headers.Add(ProductVersion.PlayerHeader, player);
        return (await (await _editor.SendAsync(request)).EnsureSuccessStatusCode().Content.ReadFromJsonAsync<Release>())!;
    }

    private async Task Deploy(params Slide[] slides)
    {
        await Save(Ribs);
        await Save(Burger);
        await SaveDeck(slides);
        (await _editor.PutAsJsonAsync("/api/screens/front", new Screen { Name = "Front", DeckId = "menu" })).EnsureSuccessStatusCode();
        (await _editor.PostAsJsonAsync("/api/deploy", new { })).EnsureSuccessStatusCode();
    }
    private async Task SaveDeck(params Slide[] slides) => (await _editor.PutAsJsonAsync("/api/decks/menu", new Deck { Name = "Menu", Slides = [.. slides] })).EnsureSuccessStatusCode();
    private static Slide SlideOf(string id, params Element[] elements) => new() { Id = id, Elements = [.. elements] };

    [Fact]
    public async Task The_switch_reaches_only_the_screens_with_the_item_and_sends_nothing_else()
    {
        await Deploy(SlideOf("s", Line("1")));
        (await _editor.PutAsJsonAsync("/api/decks/other", new Deck { Name = "Other", Slides = [SlideOf("s", Line("2"))] })).EnsureSuccessStatusCode();
        (await _editor.PutAsJsonAsync("/api/screens/deli", new Screen { Name = "Deli", DeckId = "other" })).EnsureSuccessStatusCode();
        (await _editor.PostAsJsonAsync("/api/deploy", new { screens = new[] { "deli" } })).EnsureSuccessStatusCode();
        // A new price and an unfinished slide, which both have their own button.
        await Save(Ribs with { Price = 14m });
        await SaveDeck(SlideOf("s", Line("1"), Heading));
        var before = await Released();

        Assert.Equal(1, await Switch("1", true));
        var after = await Released();
        Assert.True(after.Items!.Single().SoldOut);
        Assert.Equal(12m, after.Items!.Single().Price);
        Assert.Single(after.Decks!["menu"].Slides[0].Elements);
        Assert.Equal(before.Version + 1, after.Version);
        Assert.NotEqual(before.Id, after.Id);
        Assert.Equal(1, (await Released(screen: "deli")).Version);

        Assert.Equal(0, await Switch("1", true));
        Assert.Equal(1, await Switch("1", false));
        Assert.Null((await Released()).Items!.Single().SoldOut);
        Assert.Null(await IsSoldOut("1"));
        Assert.Equal(HttpStatusCode.NotFound, (await _editor.PutAsJsonAsync("/api/items/none/sold-out", new { soldOut = true })).StatusCode);
    }

    [Fact]
    public async Task Saving_an_item_or_importing_a_file_keeps_it_sold_out()
    {
        await Deploy(SlideOf("s", Line("1")));
        await Switch("1", true);

        await Save(Ribs with { Price = 13m });
        Assert.True(await IsSoldOut("1"));
        (await _editor.PostAsync("/api/item-import?save=true", new ByteArrayContent(Encoding.UTF8.GetBytes("code,name,price\n1,Ribs,15\n2,Burger,9")))).EnsureSuccessStatusCode();
        Assert.True(await IsSoldOut("1"));
        (await _editor.PostAsync("/api/item-updates", null)).EnsureSuccessStatusCode();
        var item = (await Released()).Items!.Single();
        Assert.Equal((15m, true), (item.Price, item.SoldOut));

        // A deploy keeps it too, and saving an item can't turn it on without telling the screens.
        (await _editor.PostAsJsonAsync("/api/deploy", new { })).EnsureSuccessStatusCode();
        Assert.True((await Released()).Items!.Single().SoldOut);
        await Save(Burger with { SoldOut = true });
        Assert.Null(await IsSoldOut("2"));
        Assert.Equal(0, await OldScreens());
    }

    [Fact]
    public async Task Hiding_is_a_choice_for_the_whole_store()
    {
        await Deploy(SlideOf("s", Line("1")));
        Assert.Equal(0, await Show("hide"));
        Assert.Equal(1, await Switch("1", true));
        Assert.Equal("hide", (await Released()).SoldOut);
        Assert.Equal(1, await Show("mark"));
        Assert.Null((await Released()).SoldOut);
        Assert.Equal(HttpStatusCode.BadRequest, (await _editor.PutAsJsonAsync("/api/sold-out", new { show = "blink" })).StatusCode);
        Assert.Equal("mark", (await _editor.GetFromJsonAsync<SoldOutSettings>("/api/sold-out"))!.Show);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("1.0.3")]
    public async Task An_older_player_gets_the_slides_without_it(string? player)
    {
        await Deploy(SlideOf("both", Heading, Line("1"), Line("2"), Table), SlideOf("ribs", Heading, Line("1")));
        await Switch("1", true);

        var old = await Released(player);
        var slide = Assert.Single(old.Decks!["menu"].Slides);
        Assert.Equal(["h", "e2", "t"], slide.Elements.Select(e => e.Id));
        Assert.Equal(["2"], old.Items!.Select(i => i.Id));
        Assert.Equal("Burger", Assert.Single(old.Deck.Slides[0].Elements[2].Rows!)[0]);

        // It counts as up to date, and gets the rest once it's updated.
        var full = await Released();
        Assert.NotEqual(full.Id, old.Id);
        Assert.Equal(2, full.Decks!["menu"].Slides.Count);
        await _editor.PostAsJsonAsync("/api/screens/front/heartbeat", new Heartbeat(old.Id, old.Version));
        Assert.Contains("\"upToDate\":true", await _editor.GetStringAsync("/api/screens"));

        await Switch("1", false);
        Assert.Equal(2, (await Released(player)).Decks!["menu"].Slides.Count);
    }

    [Fact]
    public async Task An_older_player_is_never_left_without_slides()
    {
        await Deploy(SlideOf("ribs", Heading, Line("1")));
        await Switch("1", true);
        Assert.Equal("h", Assert.Single((await Released(null)).Decks!["menu"].Slides[0].Elements).Id);
    }

    [Fact]
    public async Task A_backup_has_it_but_another_store_does_not_run_out_with_it()
    {
        await Deploy(SlideOf("s", Line("1")));
        await Switch("1", true);
        await Show("hide");
        var made = (await (await _editor.PostAsync("/api/backup", null)).Content.ReadFromJsonAsync<Dictionary<string, object>>())!;
        var file = await _editor.GetByteArrayAsync($"/backup/{made["id"]}");
        async Task Restore(bool replace)
        {
            var report = (await (await _editor.PostAsync("/api/restore", new ByteArrayContent(file))).EnsureSuccessStatusCode().Content.ReadFromJsonAsync<Dictionary<string, object>>())!;
            (await _editor.PostAsync($"/api/restore/{report["id"]}?replace={replace}", null)).EnsureSuccessStatusCode();
        }

        await Switch("1", false);
        await Show("mark");
        await Restore(replace: true);
        Assert.True(await IsSoldOut("1"));
        Assert.Equal("hide", (await _editor.GetFromJsonAsync<SoldOutSettings>("/api/sold-out"))!.Show);
        // As with prices, the screens wait for the button after a restore.
        Assert.Equal(1, await OldScreens());
        (await _editor.PostAsync("/api/item-updates", null)).EnsureSuccessStatusCode();
        Assert.Equal(0, await OldScreens());
        Assert.True((await Released()).Items!.Single().SoldOut);

        File.WriteAllText(Path.Combine(_data, "items.json"), "[]");
        await Restore(replace: false);
        Assert.Null(await IsSoldOut("1"));
    }
}
