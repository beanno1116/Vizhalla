using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using VideoBoard.Core;
using VideoBoard.Server;
using Xunit;

namespace VideoBoard.Tests;

public sealed class ItemTests : IDisposable
{
    private readonly string _data = Directory.CreateTempSubdirectory("board-").FullName;
    private readonly WebApplicationFactory<Program> _app;
    private readonly HttpClient _editor;

    public ItemTests()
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

    private static readonly Item Burger = new() { Id = "0001", Name = "Burger", Category = "Grill", Price = 8.5m };

    private static Deck DeckOf(params Element[] elements) => new() { Name = "Menu", Slides = [new Slide { Id = "s1", Elements = [.. elements] }] };
    private static Element Line(string itemId, string text = "{name} ${price}") => new() { Id = "e1", Type = "text", W = 10, H = 10, ItemId = itemId, Text = text };

    private async Task Save(Item item) => (await _editor.PutAsJsonAsync($"/api/items/{item.Id}", item)).EnsureSuccessStatusCode();
    private async Task SaveDeck(Deck deck)
    {
        (await _editor.PutAsJsonAsync("/api/decks/menu", deck)).EnsureSuccessStatusCode();
        (await _editor.PutAsJsonAsync("/api/screens/front", new Screen { Name = "Front", DeckId = "menu" })).EnsureSuccessStatusCode();
    }
    private Task<HttpResponseMessage> Deploy() => _editor.PostAsJsonAsync("/api/deploy", new { });
    private Task<HttpResponseMessage> UpdateScreens() => _editor.PostAsync("/api/item-updates", null);
    private async Task<int> OldScreens() => (await _editor.GetFromJsonAsync<List<Screen>>("/api/item-updates"))!.Count;
    private async Task<Release> Released() => (await _editor.GetFromJsonAsync<Release>("/api/screens/front/release"))!;
    private async Task<string?> Shown() => (await Released()).Deck.Slides[0].Elements[0].Text;

    [Fact]
    public async Task Screens_get_plain_text()
    {
        await Save(Burger);
        await SaveDeck(DeckOf(Line("0001"), new Element { Id = "e2", Type = "text", W = 1, H = 1, ItemId = "0001", Runs = [new TextRun { Text = "{Name}" }, new TextRun { Text = " {PRICE}", Color = "red" }] }));
        (await Deploy()).EnsureSuccessStatusCode();

        var release = await Released();
        Assert.Null(release.Source);
        Assert.Equal("Burger $8.50", release.Deck.Slides[0].Elements[0].Text);
        Assert.Null(release.Deck.Slides[0].Elements[0].ItemId);
        Assert.Equal(new TextRun { Text = " 8.50", Color = "red" }, release.Deck.Slides[0].Elements[1].Runs![1]);
    }

    /// <summary>Uploads something that starts like a PNG. Different numbers make different files.</summary>
    private async Task<string> Upload(byte number)
    {
        var response = await _editor.PostAsync("/api/media", new ByteArrayContent([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, number]));
        return (await response.Content.ReadFromJsonAsync<MediaItem>())!.Id;
    }
    private static Element Picture(string? itemId) => new() { Id = "p1", Type = "image", W = 10, H = 10, ItemId = itemId, Special = itemId is null ? true : null };
    private static async Task<string> Problem(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        return System.Text.RegularExpressions.Regex.Unescape(await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_screen_gets_the_picture_of_a_linked_item()
    {
        var first = await Upload(1);
        var second = await Upload(2);
        await Save(Burger);
        await SaveDeck(DeckOf(Picture("0001")));
        Assert.Contains("Burger has no picture", await Problem(await Deploy()));

        await Save(Burger with { MediaId = first });
        (await Deploy()).EnsureSuccessStatusCode();
        var release = await Released();
        Assert.Equal(first, release.Deck.Slides[0].Elements[0].MediaId);
        Assert.Equal(first, release.Media.Single().Id);

        // Another picture reaches the screens the same way as another price.
        await Save(Burger with { MediaId = second });
        Assert.Equal(1, await OldScreens());
        (await UpdateScreens()).EnsureSuccessStatusCode();
        Assert.Equal(second, (await Released()).Media.Single().Id);
        Assert.Equal(0, await OldScreens());
    }

    [Fact]
    public async Task A_screen_gets_the_pictures_of_the_specials_it_can_show()
    {
        var burger = await Upload(1);
        var pie = await Upload(2);
        await Upload(3);
        await Save(Burger with { MediaId = burger, SalePrice = 5m });
        await Save(new Item { Id = "2", Name = "Pie", MediaId = pie, SalePrice = 2m });
        await Save(new Item { Id = "3", Name = "Soup", SalePrice = 1m });
        foreach (var (id, item, kind) in new[] { ("a", "0001", "Lunch"), ("b", "2", "Dessert"), ("c", "3", "Lunch") })
            (await _editor.PutAsJsonAsync($"/api/specials/{id}", new Special { ItemId = item, Kind = kind, When = new When { Days = ["tue"] } })).EnsureSuccessStatusCode();

        await SaveDeck(DeckOf(Picture(null) with { SpecialKind = "lunch" }));
        (await Deploy()).EnsureSuccessStatusCode();
        Assert.Equal(burger, (await Released()).Media.Single().Id);

        await SaveDeck(DeckOf(Picture(null)));
        (await Deploy()).EnsureSuccessStatusCode();
        Assert.Equal(2, (await Released()).Media.Count);
    }

    [Fact]
    public async Task A_menu_item_can_have_its_picture_beside_it()
    {
        var picture = await Upload(1);
        var line = Line("0001") with { Style = new ElementStyle { Picture = "left" } };
        await Save(Burger);
        await SaveDeck(DeckOf(line));
        // The text is fine without one.
        (await Deploy()).EnsureSuccessStatusCode();
        Assert.Empty((await Released()).Media);

        await Save(Burger with { MediaId = picture });
        Assert.Equal(1, await OldScreens());
        (await UpdateScreens()).EnsureSuccessStatusCode();
        Assert.Equal(picture, (await Released()).Media.Single().Id);

        // Without the option the screen doesn't need it.
        await SaveDeck(DeckOf(Line("0001")));
        (await Deploy()).EnsureSuccessStatusCode();
        Assert.Empty((await Released()).Media);
        Assert.Contains("only text", await Problem(await _editor.PutAsJsonAsync("/api/decks/menu", DeckOf(Picture("0001") with { Style = line.Style }))));
    }

    [Fact]
    public async Task Pictures_of_items_are_checked_and_kept()
    {
        var picture = await Upload(1);
        Assert.Contains("isn't uploaded", await Problem(await _editor.PutAsJsonAsync("/api/items/0001", Burger with { MediaId = new string('a', 64) + ".png" })));
        Assert.Contains("must be an uploaded PNG", await Problem(await _editor.PutAsJsonAsync("/api/items/0001", Burger with { MediaId = new string('a', 64) + ".mp4" })));
        Assert.Contains("not both", await Problem(await _editor.PutAsJsonAsync("/api/decks/menu", DeckOf(Picture("0001") with { MediaId = picture }))));

        await Save(Burger with { MediaId = picture });
        var refused = await _editor.DeleteAsync($"/api/media/{picture}");
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Contains("the item Burger", await refused.Content.ReadAsStringAsync());

        // A file with only prices leaves the picture alone.
        (await _editor.PostAsync("/api/item-import?save=true", new StringContent("code,name,price\n0001,Burger,9.99"))).EnsureSuccessStatusCode();
        var item = (await _editor.GetFromJsonAsync<List<Item>>("/api/items"))!.Single();
        Assert.Equal((9.99m, picture), (item.Price, item.MediaId));
    }

    [Fact]
    public async Task New_prices_wait_for_the_button_and_leave_unfinished_edits_out()
    {
        await Save(Burger);
        await SaveDeck(DeckOf(Line("0001")));
        await Deploy();
        Assert.Equal(0, await OldScreens());

        await Save(Burger with { Price = 9.25m });
        await SaveDeck(DeckOf(Line("0001", "UNFINISHED {price}")));
        Assert.Equal(1, await OldScreens());
        Assert.Equal("Burger $8.50", await Shown());

        (await UpdateScreens()).EnsureSuccessStatusCode();
        Assert.Equal("Burger $9.25", await Shown());
        Assert.Equal(2, (await Released()).Version);
        Assert.Equal(0, await OldScreens());

        // Pressing it again changes nothing, and a later change still works.
        (await UpdateScreens()).EnsureSuccessStatusCode();
        Assert.Equal(2, (await Released()).Version);
        await Save(Burger with { Price = 10m });
        await UpdateScreens();
        Assert.Equal("Burger $10.00", await Shown());
    }

    [Fact]
    public async Task A_table_follows_its_category()
    {
        await Save(Burger);
        await Save(new Item { Id = "0002", Name = "apple pie", Category = "grill" });
        await Save(new Item { Id = "0003", Name = "Soda", Category = "Drinks", Price = 1m });
        var table = new Element { Id = "e1", Type = "table", W = 10, H = 10, ItemsFrom = new ItemSource("Grill", ["{name}", "${price}"]) };
        await SaveDeck(DeckOf(table));
        (await Deploy()).EnsureSuccessStatusCode();
        // An item without a price gets an empty cell, not a lonely "$".
        Assert.Equal("apple pie|;Burger|$8.50", await Rows());

        await Save(new Item { Id = "0004", Name = "Hot dog", Category = "Grill", Price = 4m });
        (await UpdateScreens()).EnsureSuccessStatusCode();
        Assert.Equal("apple pie|;Burger|$8.50;Hot dog|$4.00", await Rows());

        await SaveDeck(DeckOf(table with { ItemsFrom = table.ItemsFrom! with { Sort = "price" } }));
        (await Deploy()).EnsureSuccessStatusCode();
        Assert.Equal("Hot dog|$4.00;Burger|$8.50;apple pie|", await Rows());

        async Task<string> Rows() => string.Join(";", (await Released()).Deck.Slides[0].Elements[0].Rows!.Select(r => string.Join("|", r)));
    }

    [Theory]
    [InlineData("0009", "{name}", "doesn't exist")]
    [InlineData("0001", "{salePrice}", "Burger has no sale price")]
    [InlineData("0001", "{prize}", "items have no 'prize'")]
    public async Task What_cannot_be_filled_in_stops_the_deploy(string itemId, string text, string expected)
    {
        await Save(Burger);
        await SaveDeck(DeckOf(Line(itemId, text)));
        var response = await Deploy();
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains(expected, System.Text.RegularExpressions.Regex.Unescape(await response.Content.ReadAsStringAsync()));
    }

    [Fact]
    public async Task A_description_line_is_left_out_when_the_item_has_none()
    {
        var line = new Element { Id = "e1", Type = "text", W = 10, H = 10, ItemId = "0001", Style = new ElementStyle { Spread = true }, Runs = [new TextRun { Text = "{name}" }, new TextRun { Text = "{price}" }, new TextRun { Text = "{description}", NewLine = true }] };
        await Save(Burger);
        await SaveDeck(DeckOf(line));
        (await Deploy()).EnsureSuccessStatusCode();
        Assert.Equal("Burger|8.50", await Pieces());

        await Save(Burger with { Description = "With pickles" });
        (await UpdateScreens()).EnsureSuccessStatusCode();
        Assert.Equal("Burger|8.50|With pickles", await Pieces());

        // A field that no item has is a typing mistake, not a missing description.
        await SaveDeck(DeckOf(line with { Runs = [new TextRun { Text = "{name}" }, new TextRun { Text = "{descripton}", NewLine = true }] }));
        Assert.Equal(HttpStatusCode.BadRequest, (await Deploy()).StatusCode);

        async Task<string> Pieces() => string.Join("|", (await Released()).Deck.Slides[0].Elements[0].Runs!.Select(r => r.Text));
    }

    [Fact]
    public async Task A_price_that_was_removed_stops_the_update()
    {
        await Save(Burger);
        await SaveDeck(DeckOf(Line("0001")));
        await Deploy();
        await Save(Burger with { Price = null });
        Assert.Equal(HttpStatusCode.BadRequest, (await UpdateScreens()).StatusCode);
        Assert.Equal("Burger $8.50", await Shown());
    }

    [Fact]
    public async Task An_item_in_use_cannot_be_deleted()
    {
        await Save(Burger);
        await SaveDeck(DeckOf(Line("0001")));
        await Deploy();
        Assert.Equal(HttpStatusCode.Conflict, (await _editor.DeleteAsync("/api/items/0001")).StatusCode);
        // Gone from the deck, but still on the screen.
        await SaveDeck(DeckOf(new Element { Id = "e1", Type = "text", W = 1, H = 1, Text = "Plain" }));
        Assert.Equal(HttpStatusCode.Conflict, (await _editor.DeleteAsync("/api/items/0001")).StatusCode);
        await Deploy();
        Assert.True((await _editor.DeleteAsync("/api/items/0001")).IsSuccessStatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _editor.DeleteAsync("/api/items/0001")).StatusCode);
    }

    [Theory]
    [InlineData("a", """{"name":""}""", "needs a name")]
    [InlineData("a%20b", """{"name":"x"}""", "code must be")]
    [InlineData("a", """{"name":"x","price":-1}""", "price must be")]
    [InlineData("a", """{"name":"x","salePrice":1.005}""", "sale price must be")]
    [InlineData("a", """{"name":"x","saleEnd":"2026-12-31"}""", "needs a sale price")]
    [InlineData("a", """{"name":"x","salePrice":1,"saleStart":"2026-12-31","saleEnd":"2026-12-01"}""", "before the first day")]
    [InlineData("a", """{"name":"x","fields":{"Sale price":"1"}}""", "already has a field")]
    [InlineData("a", """{"name":"x","fields":{"{x}":"1"}}""", "be a field name")]
    [InlineData("a", """{"name":"x","fields":{"Spice level":"1","spice_level":"2"}}""", "more than once")]
    public async Task Mistakes_in_an_item_are_explained(string id, string json, string expected)
    {
        var response = await _editor.PutAsync($"/api/items/{id}", new StringContent(json, null, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains(expected, await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Adding_an_item_cannot_replace_another()
    {
        await Save(Burger);
        var request = new HttpRequestMessage(HttpMethod.Put, "/api/items/0001") { Content = JsonContent.Create(new Item { Name = "Other" }) };
        request.Headers.TryAddWithoutValidation("If-None-Match", "*");
        Assert.Equal(HttpStatusCode.PreconditionFailed, (await _editor.SendAsync(request)).StatusCode);
        Assert.Equal(Burger, (await _editor.GetFromJsonAsync<List<Item>>("/api/items"))!.Single());
    }

    private async Task<(HttpStatusCode Status, string Body, ImportReport? Report)> Import(byte[] file, bool save = true)
    {
        var response = await _editor.PostAsync($"/api/item-import?save={save}", new ByteArrayContent(file));
        var body = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, body, response.IsSuccessStatusCode ? await response.Content.ReadFromJsonAsync<ImportReport>() : null);
    }
    private Task<(HttpStatusCode Status, string Body, ImportReport? Report)> Import(string file, bool save = true) => Import(System.Text.Encoding.UTF8.GetBytes(file), save);
    private async Task<List<Item>> Items() => (await _editor.GetFromJsonAsync<List<Item>>("/api/items"))!;

    [Fact]
    public async Task Custom_fields_can_be_shown()
    {
        await Save(Burger with { Fields = new() { ["Spice level"] = "Hot", ["Empty"] = " " } });
        Assert.Equal("Spice level", string.Join(",", (await Items()).Single().Fields!.Keys));
        await SaveDeck(DeckOf(Line("0001", "{name} ({spice_level})")));
        (await Deploy()).EnsureSuccessStatusCode();
        Assert.Equal("Burger (Hot)", await Shown());
    }

    [Fact]
    public async Task The_same_items_can_come_from_csv_json_or_xml()
    {
        byte[] Sample(string type) => File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "samples", $"items.{type}"));
        var first = (await Import(Sample("csv"))).Report!;
        Assert.Equal(4, first.Added.Count);
        Assert.Equal("Calories,Spice level", string.Join(",", first.NewFields));
        var spicy = (await Items()).Single(i => i.Id == "00014");
        Assert.Equal((9.49m, "Hot", "680"), (spicy.Price!.Value, spicy.Fields!["Spice level"], spicy.Fields["Calories"]));

        foreach (var type in new[] { "csv", "json", "xml" })
        {
            var again = (await Import(Sample(type))).Report!;
            Assert.Equal((0, 0, 4), (again.Added.Count, again.Changed.Count, again.Unchanged));
        }
    }

    [Fact]
    public async Task Looking_at_a_file_saves_nothing()
    {
        await Save(Burger);
        var report = (await Import("code,price\n0001,9.00", save: false)).Report!;
        Assert.Equal(new FieldChange("Price", "8.50", "9.00"), report.Changed.Single().Fields.Single());
        Assert.Equal(8.5m, (await Items()).Single().Price);
    }

    [Fact]
    public async Task A_file_only_changes_what_it_mentions()
    {
        await Save(Burger with { Fields = new() { ["Calories"] = "700" } });
        await Save(new Item { Id = "0002", Name = "Soda", Size = "20 oz" });
        var report = (await Import("UPC;Price;CALORIES;Size\r\n0001;\"$1,234.50\";;\r\n;;;\r\n")).Report!;
        Assert.Equal("0002", report.NotInFile.Single().Id);
        Assert.Empty(report.NewFields);
        var burger = (await Items()).Single(i => i.Id == "0001");
        // An empty cell clears the value. A missing column leaves it alone.
        Assert.Equal(Burger with { Price = 1234.5m }, burger);
        Assert.Equal(2, (await Items()).Count);
    }

    [Fact]
    public async Task Quotes_and_Windows_characters_are_read()
    {
        await Import([.. "code,name,description\n1,Kid"u8, 0x92, .. "s caf"u8, 0xE9, .. ",\"Big, \"\"best\"\"\nburger\"\n2,Next,"u8]);
        var items = await Items();
        Assert.Equal(("Kid\u2019s caf\u00e9", "Big, \"best\"\nburger"), (items[0].Name, items[0].Description));
        Assert.Equal("Next", items[1].Name);
    }

    [Theory]
    [InlineData("code,name\n1.23E+11,Soup", "shortened by Excel")]
    [InlineData("code,name\n1,Soup\n1,Stew", "Line 3: the code 1 is also on line 2")]
    [InlineData("code,name\n,Soup", "Line 2 has no code")]
    [InlineData("code,price\n1,2.00", "needs a name")]
    [InlineData("code,name,price\n1,Soup,\"8,99\"", "'8,99' isn't a price")]
    [InlineData("code,name,price\n1,Soup,1.999", "at most two decimals")]
    [InlineData("code,name\n1,Soup,with bread", "more values than")]
    [InlineData("code,name\n1,\"Soup", "never closed")]
    [InlineData("code,name,\u20ac\n1,Soup,2", "be a field name")]
    [InlineData("code,upc,name\n1,2,Soup", "more than once")]
    [InlineData("code,name", "no items")]
    [InlineData("[{\"code\":1,\"name\":", "JSON file has a mistake")]
    [InlineData("[{\"code\":1,\"name\":[1]}]", "single value")]
    [InlineData("<items><item><code>1</code></items>", "XML file")]
    [InlineData("PK\u0003\u0004\u0000\u0000", "save it as CSV")]
    public async Task A_file_with_a_mistake_imports_nothing(string file, string expected)
    {
        await Save(Burger);
        var (status, body, _) = await Import(file);
        Assert.Equal(HttpStatusCode.BadRequest, status);
        Assert.Contains(expected, System.Text.RegularExpressions.Regex.Unescape(body));
        Assert.Equal(Burger, (await Items()).Single());
    }

    [Fact]
    public async Task Warns_when_zeros_seem_to_be_missing()
    {
        await Save(Burger);
        Assert.Contains("you already have 0001 (Burger)", (await Import("code,name\n1,Burger", save: false)).Report!.Warnings.Single());
    }

    private static readonly Special Tuesday = new() { ItemId = "0001", Price = 5m, When = new When { Days = ["tue"] } };
    private Task<HttpResponseMessage> SaveSpecial(Special special, string id = "s1") => _editor.PutAsJsonAsync($"/api/specials/{id}", special);

    [Fact]
    public async Task Specials_go_to_the_screens_that_show_their_item()
    {
        await Save(Burger);
        await Save(new Item { Id = "0002", Name = "Soup", Price = 4m });
        await SaveDeck(DeckOf(Line("0001")));
        (await SaveSpecial(Tuesday)).EnsureSuccessStatusCode();
        (await SaveSpecial(Tuesday with { ItemId = "0002" }, "s2")).EnsureSuccessStatusCode();
        (await Deploy()).EnsureSuccessStatusCode();
        Assert.Equal("0001", (await Released()).Specials!.Single().ItemId);
        // Players from before there were specials keep the regular price.
        Assert.Equal("Burger $8.50", await Shown());

        // A slide for today's special needs them all.
        await SaveDeck(DeckOf(new Element { Id = "e1", Type = "text", W = 1, H = 1, Special = true, Text = "{name} {price}" }));
        (await Deploy()).EnsureSuccessStatusCode();
        var release = await Released();
        Assert.Equal(2, release.Specials!.Count);
        Assert.Equal("Burger,Soup", string.Join(",", release.Items!.Select(i => i.Name).Order()));
        Assert.Empty(release.Deck.Slides[0].Elements);
    }

    [Fact]
    public async Task A_place_for_one_kind_of_special_gets_only_those()
    {
        await Save(Burger);
        await Save(new Item { Id = "0002", Name = "Pie", Price = 4m });
        await SaveSpecial(Tuesday with { Kind = " Lunch " });
        await SaveSpecial(Tuesday with { ItemId = "0002", Kind = "Dessert" }, "s2");
        await SaveDeck(DeckOf(new Element { Id = "e1", Type = "text", W = 1, H = 1, Special = true, SpecialKind = "dessert", Text = "{special}: {name}" }));
        (await Deploy()).EnsureSuccessStatusCode();
        Assert.Equal("Dessert", (await Released()).Specials!.Single().Kind);
        // Another lunch doesn't concern this screen, another dessert does.
        await SaveSpecial(Tuesday with { Kind = "Lunch", Price = 4m });
        Assert.Equal(0, await OldScreens());
        await SaveSpecial(Tuesday with { ItemId = "0002", Kind = "Dessert", Price = 3m }, "s2");
        Assert.Equal(1, await OldScreens());
    }

    [Fact]
    public async Task Changed_specials_wait_for_the_button()
    {
        await Save(Burger);
        await Save(new Item { Id = "0002", Name = "Soup", Price = 4m, SalePrice = 3m });
        await SaveDeck(DeckOf(Line("0001")));
        await Deploy();
        Assert.Equal(0, await OldScreens());
        // Nothing on this screen is about soup.
        await SaveSpecial(Tuesday with { ItemId = "0002" }, "s2");
        Assert.Equal(0, await OldScreens());

        await SaveSpecial(Tuesday);
        Assert.Equal(1, await OldScreens());
        (await UpdateScreens()).EnsureSuccessStatusCode();
        Assert.Equal(0, await OldScreens());
        Assert.Equal(5m, (await Released()).Specials!.Single().Price);
        await _editor.DeleteAsync("/api/specials/s1");
        Assert.Equal(1, await OldScreens());

        await UpdateScreens();
        await Save(Burger with { SalePrice = 7m });
        Assert.Equal(0, await OldScreens());
        await Save(Burger with { SalePrice = 7m, SaleEnd = "2026-12-31" });
        Assert.Equal(1, await OldScreens());
    }

    [Fact]
    public async Task A_special_needs_an_item_and_a_price()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await SaveSpecial(Tuesday)).StatusCode);
        await Save(Burger);
        Assert.Contains("no sale price", await (await SaveSpecial(Tuesday with { Price = null })).Content.ReadAsStringAsync());
        await Save(Burger with { SalePrice = 7m });
        (await SaveSpecial(Tuesday with { Price = null })).EnsureSuccessStatusCode();
        Assert.Contains("the specials", await (await _editor.DeleteAsync("/api/items/0001")).Content.ReadAsStringAsync());

        // Taking the sale price away later is caught before it reaches a screen.
        await SaveDeck(DeckOf(Line("0001")));
        await Save(Burger);
        Assert.Contains("has no price", await (await Deploy()).Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("2026-08-14 00:00:00.000", "2026-08-20 00:00:00.000")]
    [InlineData("2026-08-14T00:00:00.0000000Z", "2026-08-20 23:59:59.997")]
    [InlineData("2026-08-14 00:00:00.0000000 +02:00", "2026-08-20T23:00:00-05:00")]
    [InlineData("2026-08-14 00:00", "20260820")]
    public async Task Dates_can_have_a_time(string start, string end)
    {
        var (_, _, report) = await Import($"code,name,price,sale price,sale start,sale end\n1,Soup,4,3,{start},{end}\n");
        Assert.Empty(report!.Problems);
        var soup = (await _editor.GetFromJsonAsync<List<Item>>("/api/items"))!.Single(i => i.Id == "1");
        Assert.Equal(("2026-08-14", "2026-08-20"), (soup.SaleStart, soup.SaleEnd));
    }

    [Fact]
    public async Task Sale_dates_can_be_imported_as_Excel_writes_them()
    {
        var (_, _, report) = await Import("code,name,price,sale price,sale start,Sale_End\n1,Soup,4,3,12/1/2026,2026-12-31");
        Assert.Empty(report!.NewFields);
        var soup = (await Items()).Single();
        Assert.Equal(("2026-12-01", "2026-12-31"), (soup.SaleStart, soup.SaleEnd));
    }
}
