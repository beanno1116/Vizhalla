using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using VideoBoard.Core;
using VideoBoard.Server;
using Xunit;

namespace VideoBoard.Tests;

public sealed class DealTests : IDisposable
{
    private readonly string _data = Directory.CreateTempSubdirectory("board-").FullName;
    private readonly WebApplicationFactory<Program> _app;
    private readonly HttpClient _editor;

    public DealTests()
    {
        _app = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b.UseSetting("Board:DataDirectory", _data).UseSetting("Board:EditKey", "secret"));
        _editor = _app.CreateClient();
        _editor.DefaultRequestHeaders.Add("X-Edit-Key", "secret");
    }

    public void Dispose()
    {
        _app.Dispose();
        Directory.Delete(_data, recursive: true);
    }

    private Task<HttpResponseMessage> Put(object item) => _editor.PutAsJsonAsync("/api/items/1", item);
    private async Task<Item> Get(string id = "1") => (await _editor.GetFromJsonAsync<List<Item>>("/api/items"))!.Single(i => i.Id == id);
    private async Task<ImportReport> Import(string file, bool save = true) =>
        (await (await _editor.PostAsync($"/api/item-import?save={save}", new StringContent(file))).EnsureSuccessStatusCode().Content.ReadFromJsonAsync<ImportReport>())!;
    private async Task<int> OldScreens() => (await _editor.GetFromJsonAsync<List<Screen>>("/api/item-updates"))!.Count;
    private async Task<Release> Released(string? player)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, "/api/screens/front/release");
        if (player is not null) request.Headers.Add(ProductVersion.PlayerHeader, player);
        return (await (await _editor.SendAsync(request)).EnsureSuccessStatusCode().Content.ReadFromJsonAsync<Release>())!;
    }

    private async Task Deploy(string? deal = null)
    {
        (await Put(new { name = "Donut", category = "14", deal = new { quantity = 3, price = 5 } })).EnsureSuccessStatusCode();
        var line = new Element { Id = "e", Type = "text", W = 10, H = 10, ItemId = "1", Text = "{name} ${price}", Style = new ElementStyle { Deal = deal } };
        (await _editor.PutAsJsonAsync("/api/decks/menu", new Deck { Name = "Menu", Slides = [new Slide { Id = "s", Elements = [line] }] })).EnsureSuccessStatusCode();
        (await _editor.PutAsJsonAsync("/api/screens/front", new Screen { Name = "Front", DeckId = "menu" })).EnsureSuccessStatusCode();
        (await _editor.PostAsJsonAsync("/api/deploy", new { })).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task The_price_of_one_is_worked_out()
    {
        (await Put(new { name = "Donut", deal = new { quantity = 3, price = 5 }, salePrice = 0.5, saleDeal = new { quantity = 4, price = 2 } })).EnsureSuccessStatusCode();
        var item = await Get();
        Assert.Equal((1.67m, new Deal(3, 5m), 0.5m, new Deal(4, 2m)), (item.Price, item.Deal, item.SalePrice, item.SaleDeal));
        (await Put(new { name = "Donut", deal = new { quantity = 1, price = 5 } })).EnsureSuccessStatusCode();
        Assert.Equal((5m, null), ((await Get()).Price, (await Get()).Deal));
    }

    [Theory]
    [InlineData(0, 5, null)]
    [InlineData(-2, 5, null)]
    [InlineData(1000, 5, null)]
    [InlineData(3, -5, null)]
    [InlineData(3, 5.001, null)]
    [InlineData(3, 5, 2.0)]
    public async Task A_deal_that_makes_no_sense_is_refused(int quantity, double price, double? one) =>
        Assert.Equal(HttpStatusCode.BadRequest, (await Put(new { name = "Donut", price = one, deal = new { quantity, price } })).StatusCode);

    [Fact]
    public async Task A_file_can_have_deals()
    {
        var report = await Import("code,name,price,price quantity,sale price,sale price quantity\n1,Donut,5.00,3,4.00,3\n2,Bagel,0.99,1,,\n");
        Assert.Empty(report.NewFields);
        Assert.Equal((new Deal(3, 5m), new Deal(3, 4m), null), ((await Get()).Deal, (await Get()).SaleDeal, (await Get("2")).Deal));

        // The price of one that is already there says nothing about the deal, and another price ends it.
        await Import("code,name,price\n1,Glazed donut,1.67\n");
        Assert.Equal(("Glazed donut", new Deal(3, 5m)), ((await Get()).Name, (await Get()).Deal));
        var change = Assert.Single(Assert.Single((await Import("code,price,price quantity\n1,6,4\n", save: false)).Changed).Fields);
        Assert.Equal(("Price", "3 for 5.00", "4 for 6.00"), (change.Field, change.From, change.To));
        await Import("code,price\n1,1.50\n");
        Assert.Equal((1.50m, null), ((await Get()).Price, (await Get()).Deal));

        Assert.Contains("can't be how many", Assert.Single((await Import("code,price,price quantity\n1,6,x\n", save: false)).Problems));
        Assert.Contains("but not the price", Assert.Single((await Import("code,price quantity\n1,3\n", save: false)).Problems));
    }

    [Fact]
    public async Task A_deal_with_the_same_price_of_one_still_goes_to_the_screens()
    {
        await Deploy();
        Assert.Equal(0, await OldScreens());
        (await Put(new { name = "Donut", category = "14", deal = new { quantity = 6, price = 10 } })).EnsureSuccessStatusCode();
        Assert.Equal(1, await OldScreens());
        await _editor.PostAsync("/api/item-updates", null);
        Assert.Equal((0, new Deal(6, 10m)), (await OldScreens(), (await Released("1.2.0")).Items!.Single().Deal));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("1.1.7")]
    public async Task An_older_player_gets_the_price_of_one(string? player)
    {
        await Deploy("each");
        var full = await Released("1.2.0");
        Assert.Equal((new Deal(3, 5m), "each"), (full.Items!.Single().Deal, full.Decks!["menu"].Slides[0].Elements[0].Style.Deal));

        var old = await Released(player);
        Assert.NotEqual(full.Id, old.Id);
        Assert.Equal((1.67m, null), (old.Items!.Single().Price, old.Items!.Single().Deal));
        Assert.All(old.Decks!.Values.Append(old.Deck), d => Assert.Null(d.Slides[0].Elements[0].Style.Deal));
        await _editor.PostAsJsonAsync("/api/screens/front/heartbeat", new Heartbeat(old.Id, old.Version));
        Assert.Contains("\"upToDate\":true", await _editor.GetStringAsync("/api/screens"));

        // Also when something is sold out, which the oldest players don't know either.
        (await _editor.PutAsJsonAsync("/api/items/1/sold-out", new { soldOut = true })).EnsureSuccessStatusCode();
        old = await Released(player);
        await _editor.PostAsJsonAsync("/api/screens/front/heartbeat", new Heartbeat(old.Id, old.Version));
        Assert.Contains("\"upToDate\":true", await _editor.GetStringAsync("/api/screens"));
    }

    [Fact]
    public async Task Slides_can_only_choose_what_exists()
    {
        var line = new Element { Id = "e", Type = "text", W = 10, H = 10, Text = "a", Style = new ElementStyle { Deal = "all" } };
        Assert.Equal(HttpStatusCode.BadRequest, (await _editor.PutAsJsonAsync("/api/decks/menu", new Deck { Name = "Menu", Slides = [new Slide { Id = "s", Elements = [line] }] })).StatusCode);
    }

    [Fact]
    public async Task Categories_have_names_that_an_import_keeps()
    {
        async Task<Dictionary<string, string>> Names() => (await _editor.GetFromJsonAsync<Dictionary<string, string>>("/api/category-names"))!;
        Assert.Empty(await Names());
        (await _editor.PutAsJsonAsync("/api/category-names", new Dictionary<string, string> { ["14"] = " Bakery ", ["15"] = "", ["Deli"] = "Deli" })).EnsureSuccessStatusCode();
        Assert.Equal(new Dictionary<string, string> { ["14"] = "Bakery" }, await Names());
        await Import("code,name,category\n1,Donut,14\n");
        Assert.Equal(("14", "Bakery"), ((await Get()).Category, (await Names())["14"]));
        Assert.Equal(HttpStatusCode.BadRequest, (await _editor.PutAsJsonAsync("/api/category-names", new Dictionary<string, string> { ["14"] = new('x', 61) })).StatusCode);

        // They are in a backup. One that is added to what's here doesn't change a name.
        var file = await (await _editor.PostAsync("/api/backup", null)).Content.ReadFromJsonAsync<BackupFile>();
        var backup = await _editor.GetByteArrayAsync($"/backup/{file!.Id}");
        async Task Restore(bool replace)
        {
            var report = await (await _editor.PostAsync("/api/restore", new ByteArrayContent(backup))).EnsureSuccessStatusCode().Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
            (await _editor.PostAsync($"/api/restore/{report.GetProperty("id").GetString()}?replace={replace}", null)).EnsureSuccessStatusCode();
        }
        await _editor.PutAsJsonAsync("/api/category-names", new Dictionary<string, string> { ["14"] = "Bread", ["27"] = "Deli" });
        await Restore(replace: false);
        Assert.Equal("Bread", (await Names())["14"]);
        await Restore(replace: true);
        Assert.Equal(new Dictionary<string, string> { ["14"] = "Bakery" }, await Names());
    }
}
