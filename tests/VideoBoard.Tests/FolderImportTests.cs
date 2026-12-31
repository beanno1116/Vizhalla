using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using VideoBoard.Core;
using VideoBoard.Server;
using Xunit;

namespace VideoBoard.Tests;

public sealed class FolderImportTests : IDisposable
{
    private readonly string _data = Directory.CreateTempSubdirectory("board-").FullName;
    private readonly string _folder = Directory.CreateTempSubdirectory("prices-").FullName;
    private readonly TestMailServer _mail = new();
    private WebApplicationFactory<Program> _app;
    private HttpClient _editor;
    private DateTimeOffset _now = new(2030, 1, 10, 17, 0, 0, TimeSpan.Zero);

    public FolderImportTests() => (_app, _editor) = Start();

    private (WebApplicationFactory<Program>, HttpClient) Start()
    {
        var app = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b
            .UseSetting("Board:DataDirectory", _data).UseSetting("Board:EditKey", "secret").UseSetting("Board:TimeZone", "America/New_York"));
        var editor = app.CreateClient();
        editor.DefaultRequestHeaders.Add("X-Edit-Key", "secret");
        return (app, editor);
    }

    public void Dispose()
    {
        _app.Dispose();
        _mail.Dispose();
        Directory.Delete(_data, recursive: true);
        if (Directory.Exists(_folder)) Directory.Delete(_folder, recursive: true);
    }

    private FolderImport Import => _app.Services.GetRequiredService<FolderImport>();
    private FolderSettings Settings => new(true, _folder);
    private static ColumnSetup Columns(params string[] match) => new([.. match.Select(m => m.Split('=')).Select(m => new ColumnMatch(m[0], m[1]))]);

    /// <summary>A store with two items that a screen shows.</summary>
    private async Task Begin(FolderSettings? settings = null)
    {
        await Item("00012", "Cheeseburger", 8.99m);
        await Item("00013", "Hot dog", 4.50m);
        (await _editor.PutAsJsonAsync("/api/decks/menu", new { name = "Menu", slides = new[] { new { id = "s1", elements = new[] { new { id = "e1", type = "text", x = 0, y = 0, w = 50, h = 10, itemId = "00012", text = "{name} {price}" } } } } })).EnsureSuccessStatusCode();
        (await _editor.PutAsJsonAsync("/api/screens/front", new { name = "Front", deckId = "menu" })).EnsureSuccessStatusCode();
        (await _editor.PostAsJsonAsync("/api/deploy", new { })).EnsureSuccessStatusCode();
        await Import.ChangeAsync(new FolderRequest(settings ?? Settings));
    }
    private async Task Item(string id, string name, decimal price) => (await _editor.PutAsJsonAsync($"/api/items/{id}", new { name, price })).EnsureSuccessStatusCode();
    private void Drop(string name, string content) => File.WriteAllText(Path.Combine(_folder, name), content);
    private async Task Check(int times = 1) { for (; times > 0; times--) await Import.CheckAsync(_now = _now.AddMinutes(1)); }
    private async Task<FolderEntry> Take(string name, string content) { Drop(name, content); await Check(2); return Import.Status().Recent[0]; }
    private async Task<decimal?> Price(string id) => (await _editor.GetFromJsonAsync<List<Item>>("/api/items"))!.Single(i => i.Id == id).Price;
    private async Task<string> OnScreen() => (await _editor.GetFromJsonAsync<JsonElement>("/api/screens/front/release")).GetProperty("deck").GetProperty("slides")[0].GetProperty("elements")[0].GetProperty("text").GetString()!;
    private string[] In(string folder) => [.. new DirectoryInfo(Path.Combine(_folder, folder)).GetFiles().Select(f => f.Name).Order()];

    [Fact]
    public async Task A_file_is_imported_sent_to_the_screens_and_moved()
    {
        await Begin();
        Drop("prices.csv", "code,price\n00012,9.49\n");
        await Check();
        Assert.Equal(8.99m, await Price("00012"));
        await Check();
        Assert.Equal("Cheeseburger 9.49", await OnScreen());
        Assert.Equal(4.50m, await Price("00013"));
        var entry = Assert.Single(Import.Status().Recent);
        Assert.Equal(("prices.csv", "imported", 1, 1), (entry.File, entry.Outcome, entry.Changed, entry.Screens));
        Assert.Empty(In("."));
        Assert.Equal(["prices 2030-01-10 1202.csv"], In("Done"));
        // The next file has the same name.
        Assert.Equal("imported", (await Take("prices.csv", "code,price\n00012,9.59\n")).Outcome);
        Assert.Equal(2, In("Done").Length);
    }

    [Fact]
    public async Task Slides_that_are_not_deployed_stay_private()
    {
        await Begin();
        (await _editor.PutAsJsonAsync("/api/decks/menu", new { name = "Menu", slides = new[] { new { id = "s1", elements = new[] { new { id = "e1", type = "text", x = 0, y = 0, w = 50, h = 10, itemId = "00012", text = "New look {price}" } } } } })).EnsureSuccessStatusCode();
        await Take("prices.csv", "code,price\n00012,9.49\n");
        Assert.Equal("Cheeseburger 9.49", await OnScreen());
    }

    [Fact]
    public async Task A_file_that_is_still_growing_or_open_waits()
    {
        await Begin();
        Drop("prices.csv", "code,price\n00012,9");
        await Check();
        Drop("prices.csv", "code,price\n00012,9.49\n00013,4.75");
        await Check();
        Assert.Equal(8.99m, await Price("00012"));
        using (new FileStream(Path.Combine(_folder, "prices.csv"), FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            await Check(2);
            Assert.Empty(Import.Status().Recent);
            Assert.Null(Import.Status().Problem);
            await Check(20);
            Assert.Contains("another program keeps it open", Import.Status().Problem);
        }
        await Check();
        Assert.Equal(4.75m, await Price("00013"));
        Assert.Null(Import.Status().Problem);
    }

    [Fact]
    public async Task A_mistake_keeps_the_whole_file_out_and_says_why()
    {
        await Begin();
        var entry = await Take("prices.csv", "code,price\n00012,9.49\n00013,cheap\n");
        Assert.Equal("failed", entry.Outcome);
        Assert.Contains("'cheap' isn't a price", entry.Messages![0]);
        Assert.Equal(8.99m, await Price("00012"));
        Assert.Equal(["prices.csv"], Import.Status().Failed);
        Assert.Equal(["prices 2030-01-10 1202.csv", "prices 2030-01-10 1202.csv.problem.txt"], In("Problems"));
        Assert.Contains("'cheap' isn't a price", File.ReadAllText(Path.Combine(_folder, "Problems", "prices 2030-01-10 1202.csv.problem.txt")));
        // Another file that is fine doesn't hide it. The corrected one does.
        await Take("other.csv", "code,price\n00013,4.60\n");
        Assert.Single(Import.Status().Failed);
        await Take("prices.csv", "code,price\n00012,9.49\n");
        Assert.Empty(Import.Status().Failed);
        await Take("empty.csv", "");
        Assert.Equal(["empty.csv"], Import.Status().Failed);
        (await _editor.DeleteAsync("/api/folder-import/failed")).EnsureSuccessStatusCode();
        Assert.Empty(Import.Status().Failed);
    }

    [Theory]
    [InlineData("code,price\n00012,89.90\n", "Price")]
    [InlineData("code,price\n00012,4.49\n", "Price")]
    [InlineData("code,price\n00012,0\n", "Price")]
    [InlineData("code,price\n00012,\n", "Price")]
    [InlineData("code,sale price\n00012,0.75\n", "Sale price")]
    [InlineData("code,name,price\n00099,Salad,0\n", "Price")]
    public async Task A_strange_price_waits(string file, string field)
    {
        await Begin();
        Assert.Equal("waiting", (await Take("prices.csv", file)).Outcome);
        Assert.Equal("Cheeseburger 8.99", await OnScreen());
        var waiting = Assert.Single(Import.Status().Waiting);
        var report = await _editor.GetFromJsonAsync<FolderReport>($"/api/folder-import/waiting/{waiting.Id}");
        Assert.Equal(field, Assert.Single(report!.Alarms).Field);
        Assert.Single(In("Waiting"));
    }

    [Theory]
    [InlineData("code,price\n00012,13.48\n")]
    [InlineData("code,price\n00012,4.50\n")]
    [InlineData("code,sale price\n00012,5\n")]
    public async Task An_ordinary_change_does_not_wait(string file)
    {
        await Begin();
        Assert.Equal("imported", (await Take("prices.csv", file)).Outcome);
    }

    [Fact]
    public async Task The_limit_can_be_changed_or_turned_off()
    {
        await Begin(Settings with { Limit = 10 });
        Assert.Equal("waiting", (await Take("a.csv", "code,price\n00012,9.99\n")).Outcome);
        await Import.ChangeAsync(new FolderRequest(Settings with { Limit = 0 }));
        Assert.Equal("imported", (await Take("b.csv", "code,price\n00012,0\n")).Outcome);
    }

    [Fact]
    public async Task Someone_says_yes_or_no_to_a_file_that_waits()
    {
        await Begin();
        await Take("a.csv", "code,price\n00012,20\n");
        var url = $"/api/folder-import/waiting/{Import.Status().Waiting[0].Id}";
        var report = (await _editor.GetFromJsonAsync<FolderReport>(url))!;
        // Something changed after they looked.
        await Item("00012", "Cheeseburger", 9.25m);
        Assert.Equal(HttpStatusCode.Conflict, (await _editor.PostAsJsonAsync(url, new { report.Tag })).StatusCode);
        Assert.Equal(9.25m, await Price("00012"));
        report = (await _editor.GetFromJsonAsync<FolderReport>(url))!;
        (await _editor.PostAsJsonAsync(url, new { report.Tag })).EnsureSuccessStatusCode();
        Assert.Equal("Cheeseburger 20.00", await OnScreen());
        Assert.Equal("imported", Assert.Single(Import.Status().Recent).Outcome);
        Assert.Empty(In("Waiting"));
        Assert.Single(In("Done"));
        Assert.Equal(HttpStatusCode.NotFound, (await _editor.GetAsync(url)).StatusCode);

        await Take("b.csv", "code,price\n00012,200\n");
        (await _editor.DeleteAsync($"/api/folder-import/waiting/{Import.Status().Waiting[0].Id}")).EnsureSuccessStatusCode();
        Assert.Equal(20m, await Price("00012"));
        Assert.Equal("rejected", Import.Status().Recent[0].Outcome);
        Assert.Equal(2, In("Problems").Length);
    }

    [Fact]
    public async Task A_newer_file_replaces_one_that_waits_and_others_warn()
    {
        await Begin();
        await Take("a.csv", "code,price\n00012,20\n");
        await Take("b.csv", "code,price\n00013,4.60\n");
        Assert.True(Assert.Single(Import.Status().Waiting).Newer);
        await Take("a.csv", "code,price\n00012,9.10\n");
        Assert.Empty(Import.Status().Waiting);
        Assert.Contains(Import.Status().Recent, e => e.Outcome == "replaced");
        Assert.Equal(9.10m, await Price("00012"));
        Assert.Empty(In("Waiting"));
    }

    [Fact]
    public async Task A_waiting_file_survives_a_restart_but_not_a_change()
    {
        await Begin();
        await Take("a.csv", "code,price\n00012,20\n");
        _app.Dispose();
        (_app, _editor) = Start();
        var url = $"/api/folder-import/waiting/{Assert.Single(Import.Status().Waiting).Id}";
        Assert.Equal(HttpStatusCode.OK, (await _editor.GetAsync(url)).StatusCode);
        Assert.Equal(_folder, Import.Status().Settings.Folder);
        File.WriteAllText(Path.Combine(_folder, "Waiting", In("Waiting")[0]), "code,price\n00012,30\n");
        Assert.Equal(HttpStatusCode.BadRequest, (await _editor.GetAsync(url)).StatusCode);
    }

    [Fact]
    public async Task Columns_of_another_system_are_matched()
    {
        await Begin(Settings with { Columns = Columns("F01=code", "F29=name", "F30=price", "Promo $=sale price", "Cal=Calories") });
        var entry = await Take("sms.csv", "F01,F29,F30,Promo $,Cal,F1000,\"Weird: {name}!\"\n0000000000012,Cheeseburger XL,9.4900,0.00,740,PAL,x\n0000000000077,Salad,7.25,5.00,,PAL,x\n");
        Assert.True(entry.Outcome == "imported", string.Join(" ", entry.Messages ?? []));
        var items = (await _editor.GetFromJsonAsync<List<Item>>("/api/items"))!;
        Assert.Equal(["00012", "00013", "0000000000077"], items.Select(i => i.Id));
        Assert.Equal(("Cheeseburger XL", 9.49m, null, "740"), (items[0].Name, items[0].Price, items[0].SalePrice, items[0].Fields!["Calories"]));
        Assert.Equal(5m, items[2].SalePrice);
        entry = await Take("sms.csv", "F01,F29,PRICE,Promo $,Cal\n12,Cheeseburger,9.49,0,740\n");
        Assert.Contains("no column 'F30'", entry.Messages![0]);
    }

    [Fact]
    public async Task A_file_without_headings_goes_by_position()
    {
        await Begin(Settings with { Columns = Columns("Column 1=code", "Column 3=price") with { Headings = false, Count = 3 } });
        Assert.Equal("imported", (await Take("a.txt", "12|CHEESEBURGER|9.10\n13|HOT DOG|4.60\n")).Outcome);
        Assert.Equal((9.10m, 4.60m), (await Price("00012"), await Price("00013")));
        Assert.Contains("4 columns", (await Take("a.txt", "12|X|CHEESEBURGER|9.10\n")).Messages![0]);
    }

    // The layout of a real LOC SMS export, straight from its database, with other items in it.
    private const string Loc = "\uFEFF0000000000012,6 OZ,\"CHEESEBURGER \",CHEESEBURGER  6 OZ,8.99,1,NULL,NULL\r\n0000000000013,,HOT DOG,\"HOT DOG \",5.00,3,NULL,NULL\r\n"
        + "0000000000021,12.5 OZ,PI\u00D1A CAKE,PI\u00D1A CAKE,4.19,1,10.00,3\r\n0000000000022,16.00 OZ,LEMON CAKE,LEMON CAKE 16 OZ,6.49,1,4.99,1\r\n";
    private static ColumnSetup LocColumns => Columns("Column 1=code", "Column 2=size", "Column 3=name", "Column 5=price", "Column 6=price quantity", "Column 7=sale price", "Column 8=sale price quantity") with { Headings = false, Count = 8, SaleNow = true };
    private static string Today => TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "America/New_York").ToString("yyyy-MM-dd");
    private async Task<Item> Get(string id) => (await _editor.GetFromJsonAsync<List<Item>>("/api/items"))!.Single(i => i.Id == id);

    [Fact]
    public async Task The_columns_of_a_database_export_are_recognized()
    {
        async Task<ColumnReport> Look(string text, string query = "") => (await (await _editor.PostAsync($"/api/folder-import/columns{query}", new StringContent(text))).Content.ReadFromJsonAsync<ColumnReport>())!;
        var report = await Look(Loc);
        Assert.False(report.Headings);
        Assert.Equal(4, report.Items);
        Assert.Equal(["code", "size", "name", null, "price", "price quantity", "sale price", "sale price quantity"], report.Columns.Select(c => c.Suggested));
        Assert.Equal(["10.00", "4.99"], report.Columns[6].Samples);
        // With the number of a department at the end, which is the same on many items.
        var lines = Loc.Trim().Split("\r\n").Select((line, i) => $"{line},{(i < 3 ? 14 : 27)}");
        Assert.Equal("category", (await Look(string.Join("\r\n", lines))).Columns[8].Suggested);
        // With the days of the sale.
        var dated = string.Join("\r\n", Loc.Trim().Split("\r\n").Select(l => l + (l.Contains("NULL") ? ",NULL,NULL,14" : ",2026-08-14 00:00:00.000,2026-08-20 00:00:00.000,14")));
        Assert.Equal(["sale start", "sale end", "category"], (await Look(dated)).Columns.Skip(8).Select(c => c.Suggested));
        // Someone can say otherwise.
        Assert.Equal(3, (await Look(Loc, "?headings=true")).Items);
        Assert.True((await Look("UPC,Price 2,F30\n1,2,3\n")).Headings);
    }

    [Fact]
    public async Task A_database_export_is_imported()
    {
        await Begin(Settings with { Columns = LocColumns });
        var entry = await Take("loc.csv", Loc);
        Assert.Equal(("waiting", 2), (entry.Outcome, entry.Several));
        // 3 for 5.00 is 1.67 each, which is far below what the hot dog was.
        var url = $"/api/folder-import/waiting/{Import.Status().Waiting[0].Id}";
        var report = (await _editor.GetFromJsonAsync<FolderReport>(url))!;
        Assert.Equal(("Price", 4.50m, 1.67m), (report.Alarms.Single().Field, report.Alarms[0].From, report.Alarms[0].To));
        (await _editor.PostAsJsonAsync(url, new { report.Tag })).EnsureSuccessStatusCode();

        Assert.Equal(("CHEESEBURGER", 8.99m, null, null), ((await Get("00012")).Name, (await Get("00012")).Price, (await Get("00012")).SalePrice, (await Get("00012")).SaleStart));
        var cake = await Get("0000000000021");
        Assert.Equal((new Deal(3, 5m), null, new Deal(3, 10m)), ((await Get("00013")).Deal, cake.Deal, cake.SaleDeal));
        Assert.Equal(("PI\u00D1A CAKE", 4.19m, 3.34m, Today, null, "12.5 OZ"), (cake.Name, cake.Price, cake.SalePrice, cake.SaleStart, cake.SaleEnd, cake.Size));
        // The same file again changes nothing.
        entry = await Take("loc.csv", Loc);
        Assert.Equal(("imported", 0, 0), (entry.Outcome, entry.Added, entry.Changed));
        // The sale is over once the file no longer has it.
        entry = await Take("loc.csv", Loc.Replace("10.00,3", "NULL,NULL"));
        cake = await Get("0000000000021");
        Assert.Equal((1, null, null, null), (entry.Changed, cake.SalePrice, cake.SaleDeal, cake.SaleStart));
    }

    [Theory]
    [InlineData("2020-01-01", null, "2020-01-01")]
    [InlineData("2020-01-01", "2020-01-05", "today")]
    [InlineData("2099-01-01", "2099-01-05", "today")]
    [InlineData(null, "2099-01-05", null)]
    public async Task A_sale_without_dates_keeps_the_dates_that_count_today(string? start, string? end, string? expected)
    {
        await Begin(Settings with { Columns = Columns("a=code", "b=sale price") with { SaleNow = true } });
        (await _editor.PutAsJsonAsync("/api/items/00012", new { name = "Cheeseburger", price = 8.99, salePrice = 7, saleStart = start, saleEnd = end })).EnsureSuccessStatusCode();
        await Take("a.csv", "a,b\n12,6.99\n");
        var item = await Get("00012");
        Assert.Equal((6.99m, expected == "today" ? Today : expected, expected == "today" ? null : end), (item.SalePrice, item.SaleStart, item.SaleEnd));
    }

    [Theory]
    [InlineData("12,9.00,1.000", 9.00)]
    [InlineData("12,9.00,0", 9.00)]
    [InlineData("12,9.00,NULL", 9.00)]
    [InlineData("12,17.99,2", 9.00)]
    [InlineData("12,25,3", 8.34)]
    public async Task A_price_for_more_than_one_becomes_the_price_of_one(string line, double expected)
    {
        await Begin(Settings with { Columns = Columns("a=code", "b=price", "c=price quantity") });
        await Take("a.csv", $"a,b,c\n{line}\n");
        Assert.Equal((decimal)expected, await Price("00012"));
    }

    [Fact]
    public async Task A_quantity_that_makes_no_sense_is_a_mistake()
    {
        await Begin(Settings with { Columns = Columns("a=code", "b=price", "c=price quantity") });
        Assert.Contains("Line 2: '1.5' can't be how many", (await Take("a.csv", "a,b,c\n12,9,1.5\n")).Messages![0]);
        await Assert.ThrowsAsync<BoardException>(() => Import.ChangeAsync(new FolderRequest(Settings with { Columns = Columns("a=code", "c=price quantity") })));
    }

    [Fact]
    public async Task Items_that_are_not_in_the_list_can_be_left_out()
    {
        await Begin(Settings with { AddNew = false });
        var entry = await Take("all.csv", "code,price\n12,9.10\n500,\n501,3\n");
        Assert.Equal(("imported", 1, 0, 2), (entry.Outcome, entry.Changed, entry.Added, entry.Skipped));
        Assert.Contains("None of the codes", (await Take("all.csv", "code,price\n500,1\n")).Messages![0]);
    }

    [Theory]
    [InlineData("""{"export":{"store":"001","rows":[{"plu":"12","amount":9.10,"tags":["a"]},{"plu":"13","amount":4.6}]}}""")]
    [InlineData("""<Export><Header store="001" date="2030"/><Rows><Row plu="12"><amount>9.10</amount><tags><t>1</t></tags></Row><Row plu="13"><amount>4.60</amount></Row></Rows></Export>""")]
    public async Task Items_deep_inside_a_file_are_found(string file)
    {
        await Begin(Settings with { Columns = Columns("plu=code", "amount=price", "promo=sale price") });
        Assert.Equal("imported", (await Take("a.xml", file)).Outcome);
        Assert.Equal((9.10m, 4.60m), (await Price("00012"), await Price("00013")));
    }

    [Fact]
    public async Task The_columns_of_a_sample_are_suggested()
    {
        async Task<ColumnReport> Look(string text, string query = "") => (await (await _editor.PostAsync($"/api/folder-import/columns{query}", new StringContent(text))).Content.ReadFromJsonAsync<ColumnReport>())!;
        var sms = await Look("F01,F29,F30,Price,,Price\n12,Burger,8.99,1,2,3\n13,Dog,4.5,1,2,3\n");
        Assert.Equal(["F01", "F29", "F30", "Price", "Column 5", "Price (2)"], sms.Columns.Select(c => c.Name));
        Assert.Equal(["code", "name", null, "price", null, null], sms.Columns.Select(c => c.Suggested));
        Assert.Equal(["8.99", "4.5"], sms.Columns[2].Samples);
        var none = await Look("12,Burger,8.99\n", "?headings=false");
        Assert.Equal(("Column 1,Column 2,Column 3", 1), (string.Join(',', none.Columns.Select(c => c.Name)), none.Items));
        // A description on its own is the name. With a name next to it, it's the description.
        Assert.Equal(["code", "name"], (await Look("UPC;Description\n1;a\n")).Columns.Select(c => c.Suggested));
        Assert.Equal(["code", "description", "name"], (await Look("UPC;Description;Item Name\n1;a;b\n")).Columns.Select(c => c.Suggested));
    }

    [Fact]
    public async Task The_settings_are_checked()
    {
        async Task<string> Refused(FolderSettings settings, int status = 400)
        {
            var response = await _editor.PutAsJsonAsync("/api/folder-import", new { settings });
            Assert.Equal(status, (int)response.StatusCode);
            return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errors").ToString();
        }
        Assert.Contains("Enter the folder", await Refused(new(true)));
        Assert.Contains("whole folder", await Refused(new(true, "prices")));
        Assert.Contains("own files", await Refused(new(true, Path.Combine(_data, "prices"))));
        Assert.Contains("limit", await Refused(Settings with { Limit = 501 }));
        Assert.Contains("code of the item", await Refused(Settings with { Columns = Columns("a=price") }));
        Assert.Contains("more than one column", await Refused(Settings with { Columns = Columns("a=code", "b=UPC") }));
        Assert.Contains("can't be a field name", await Refused(Settings with { Columns = Columns("a=code", "b=$$") }));
        Drop("old.csv", "code,price\n00012,1\n");
        Assert.Contains("1 price file in this folder: old.csv", (await Refused(Settings, 409)));
        Assert.False(Import.Status().Settings.On);
        (await _editor.PutAsJsonAsync("/api/folder-import", new { settings = Settings, alsoExisting = true })).EnsureSuccessStatusCode();
        // Only turning it on or another folder asks again.
        (await _editor.PutAsJsonAsync("/api/folder-import", new { settings = Settings with { Limit = 20 } })).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task A_missing_folder_is_a_problem_until_it_is_back()
    {
        await Begin();
        await SetUpMail();
        Directory.Move(_folder, _folder + "-away");
        await Check();
        Assert.Contains("can't find", Import.Status().Problem);
        Assert.Empty(_mail.Mails);
        _now = _now.AddHours(25);
        await Check(3);
        Assert.Contains("No price files can be imported", Assert.Single(_mail.Mails));
        Directory.Move(_folder + "-away", _folder);
        await Check();
        Assert.Null(Import.Status().Problem);
    }

    private Task SetUpMail() => _app.Services.GetRequiredService<ScreenAlerts>().ChangeAsync(new AlertRequest(new AlertSettings
    {
        On = true, To = ["owner@example.com"], When = new When { From = "09:00", To = "17:00" }, Store = "Main Street", Mail = new MailServer("127.0.0.1", _mail.Port, "none", Sender: "board@example.com"),
    }), _now);

    [Fact]
    public async Task Failures_are_emailed_at_most_once_an_hour()
    {
        await Begin();
        await SetUpMail();
        await Take("a.csv", "code,price\n00012,x\n");
        Assert.Contains("a.csv isn't imported", Assert.Single(_mail.Mails));
        await Take("b.csv", "code,price\n00012,50\n");
        await Take("c.csv", "code,price\n00012,9\n");
        Assert.Single(_mail.Mails);
        _now = _now.AddHours(1);
        await Check(2);
        Assert.Equal(2, _mail.Mails.Count);
        Assert.Contains("b.csv waits", _mail.Mails[1]);
        Assert.Contains("Subject: A price file needs attention (Main Street)", _mail.Mails[1]);
        Assert.DoesNotContain("c.csv", _mail.Mails[1]);
    }

    [Fact]
    public async Task Without_emails_nothing_is_kept_for_later()
    {
        await Begin();
        await Take("a.csv", "code,price\n00012,x\n");
        await SetUpMail();
        await Check(2);
        Assert.Empty(_mail.Mails);
    }

    [Fact]
    public async Task Prices_that_cannot_be_sent_are_sent_later()
    {
        await Begin();
        // A special without a price stops the screens from being updated.
        await Item("00012", "Cheeseburger", 8.99m);
        (await _editor.PutAsJsonAsync("/api/items/00012", new { name = "Cheeseburger", price = 8.99, salePrice = 5 })).EnsureSuccessStatusCode();
        (await _editor.PutAsJsonAsync("/api/specials/tue", new { itemId = "00012" })).EnsureSuccessStatusCode();
        var entry = await Take("a.csv", "code,price,sale price\n00012,9.10,\n");
        Assert.Equal("imported", entry.Outcome);
        Assert.Contains("can't be sent to the screens", Import.Status().Problem);
        Assert.Equal("Cheeseburger 8.99", await OnScreen());
        (await _editor.DeleteAsync("/api/specials/tue")).EnsureSuccessStatusCode();
        await Check();
        Assert.Null(Import.Status().Problem);
        Assert.Equal("Cheeseburger 9.10", await OnScreen());
    }

    [Fact]
    public async Task A_file_that_cannot_be_moved_is_imported_once()
    {
        await Begin();
        // A file in the place of the folder, so nothing can be moved there.
        Directory.Delete(Path.Combine(_folder, "Done"));
        Drop("Done", "");
        await Take("a.csv", "code,price\n00012,9.10\n");
        await Item("00012", "Cheeseburger", 9.20m);
        await Check(3);
        Assert.Equal(9.20m, await Price("00012"));
        Assert.Single(Import.Status().Recent);
        Assert.Contains("can't be moved", Import.Status().Problem);
        File.Delete(Path.Combine(_folder, "Done"));
        await Check(2);
        Assert.Null(Import.Status().Problem);
        Assert.Single(In("Done"));
        Assert.Equal(9.20m, await Price("00012"));
    }

    [Fact]
    public async Task Old_files_are_deleted_and_others_are_left_alone()
    {
        await Begin();
        foreach (var name in new[] { "a 2029-12-01 1200.csv", "a 2029-12-20 1200.csv", "a 2029-11-01.csv", "mine.csv" }) Drop(Path.Combine("Done", name), "x");
        Drop(Path.Combine("Problems", "a 2029-12-01 1200 (2).csv.problem.txt"), "x");
        Drop("photo.png", "x");
        Drop(".hidden.csv", "x");
        await Check(3);
        Assert.Equal(["a 2029-11-01.csv", "a 2029-12-20 1200.csv", "mine.csv"], In("Done"));
        Assert.Empty(In("Problems"));
        Assert.Equal(2, In(".").Length);
    }

    [Fact]
    public async Task Damaged_settings_are_noticed()
    {
        _app.Dispose();
        File.WriteAllText(Path.Combine(_data, "folder-import.json"), "{ nonsense");
        (_app, _editor) = Start();
        Assert.Contains("damaged", Import.Status().Problem);
        Assert.Equal(HttpStatusCode.OK, (await _editor.GetAsync("/api/folder-import")).StatusCode);
        await Task.CompletedTask;
    }
}
