using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using VideoBoard.Core;
using VideoBoard.Server;
using Xunit;

namespace VideoBoard.Tests;

public sealed class BackupTests : IDisposable
{
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];
    private readonly Store _old = new(), _new = new();

    private sealed class Store : IDisposable
    {
        public readonly string Data = Directory.CreateTempSubdirectory("board-").FullName;
        private readonly WebApplicationFactory<Program> _app;
        public readonly HttpClient Editor, Anyone;

        public Store()
        {
            _app = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b
                .UseSetting("Board:DataDirectory", Data)
                .UseSetting("Board:EditKey", "secret"));
            Editor = _app.CreateClient();
            Editor.DefaultRequestHeaders.Add("X-Edit-Key", "secret");
            Anyone = _app.CreateClient();
        }

        public void Dispose()
        {
            _app.Dispose();
            Directory.Delete(Data, recursive: true);
        }

        public async Task Put(string path, object body)
        {
            var response = await Editor.PutAsJsonAsync($"/api/{path}", body);
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        }
        public Task Item(string id, string name, decimal price) => Put($"items/{id}", new Item { Name = name, Price = price, SalePrice = 1m });
        public Task Text(string id, string name, string text) =>
            Put($"decks/{id}", new Deck { Name = name, Slides = [new Slide { Id = "s1", Elements = [new Element { Id = "e1", Type = "text", W = 10, H = 10, Text = text }] }] });
        public Task Deploy() => Editor.PostAsJsonAsync("/api/deploy", new { });

        public async Task<byte[]> Backup()
        {
            var file = await (await Editor.PostAsync("/api/backup", null)).Content.ReadFromJsonAsync<BackupFile>();
            return await Anyone.GetByteArrayAsync($"/backup/{file!.Id}");
        }
        public Task<HttpResponseMessage> Send(byte[] backup) => Editor.PostAsync("/api/restore", new ByteArrayContent(backup));
        public async Task<BackupReport> Check(byte[] backup)
        {
            var response = await Send(backup);
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
            return (await response.Content.ReadFromJsonAsync<BackupReport>())!;
        }
        public Task<HttpResponseMessage> Restore(string id, bool replace) => Editor.PostAsync($"/api/restore/{id}?replace={replace}", null);
        public async Task Restore(byte[] backup, bool replace) => (await Restore((await Check(backup)).Id, replace)).EnsureSuccessStatusCode();

        public async Task<string> Decks() => string.Join(",", (await Editor.GetFromJsonAsync<List<DeckSummary>>("/api/decks"))!.Select(d => $"{d.Id}={d.Name}"));
        public async Task<string> Items() => string.Join(",", (await Editor.GetFromJsonAsync<List<Item>>("/api/items"))!.Select(i => $"{i.Id}={i.Name} {i.Price}"));
        public Task<Release?> Released(string id) => Anyone.GetFromJsonAsync<Release>($"/api/screens/{id}/release");
    }

    public void Dispose()
    {
        _old.Dispose();
        _new.Dispose();
    }

    private async Task<string> FillOldStore()
    {
        var media = await (await _old.Editor.PostAsync("/api/media", new ByteArrayContent(Png))).Content.ReadFromJsonAsync<MediaItem>();
        await _old.Item("1", "Soup", 4m);
        await _old.Put("specials/s1", new Special { ItemId = "1", Kind = "Lunch", When = new When { Days = ["tue"] } });
        await _old.Text("lunch", "Lunch", "Lunch");
        await _old.Put("decks/photo", new Deck { Name = "Photo", Slides = [new Slide { Id = "s1", BackgroundMediaId = media!.Id }] });
        await _old.Put("screens/front", new Screen { Name = "Front", DeckId = "lunch", Schedule = [new ScheduledDeck("photo", new When { From = "06:00" })] });
        await _old.Deploy();
        return media.Id;
    }

    [Fact]
    public async Task A_new_server_becomes_like_the_old_one()
    {
        var media = await FillOldStore();
        var backup = await _old.Backup();
        var report = await _new.Check(backup);
        Assert.Equal((2, 1, 1, 1, 1, 0), (report.Decks, report.Items, report.Specials, report.Screens, report.Media, report.MissingMedia));
        Assert.Equal("", await _new.Decks());

        (await _new.Restore(report.Id, replace: true)).EnsureSuccessStatusCode();
        Assert.Equal("lunch=Lunch,photo=Photo", await _new.Decks());
        Assert.Equal("1=Soup 4", await _new.Items());
        Assert.Equal(Png, await _new.Anyone.GetByteArrayAsync($"/media/{media}"));
        // Players that point here go on with what they had, without a deploy.
        Assert.Equal((await _old.Released("front"))!.Id, (await _new.Released("front"))!.Id);
        await _new.Deploy();
        Assert.Equal(2, (await _new.Released("front"))!.Version);
        Assert.Single((await _new.Released("front"))!.Schedule!);
        // The file is gone once it's used.
        Assert.Equal(HttpStatusCode.NotFound, (await _new.Restore(report.Id, replace: true)).StatusCode);
    }

    [Fact]
    public async Task Replacing_can_be_undone_and_leaves_the_screens_alone()
    {
        await FillOldStore();
        var backup = await _old.Backup();
        await _new.Item("9", "Mine", 1m);
        await _new.Text("mine", "Mine", "Mine");
        await _new.Put("screens/front", new Screen { Name = "My front", DeckId = "mine" });
        await _new.Deploy();
        var showing = (await _new.Released("front"))!.Id;

        var plan = (await _new.Check(backup)).Replace;
        Assert.Equal("Lunch,Photo|Mine", string.Join(",", plan.Decks.Added) + "|" + string.Join(",", plan.Decks.Removed));
        Assert.Equal("Front", plan.Screens.Changed.Single());
        await _new.Restore(backup, replace: true);
        Assert.Equal("lunch=Lunch,photo=Photo", await _new.Decks());
        Assert.Equal(showing, (await _new.Released("front"))!.Id);

        (await _new.Editor.PostAsync("/api/restore/undo", null)).EnsureSuccessStatusCode();
        Assert.Equal("mine=Mine", await _new.Decks());
        Assert.Equal("9=Mine 1", await _new.Items());
        // And back again.
        (await _new.Editor.PostAsync("/api/restore/undo", null)).EnsureSuccessStatusCode();
        Assert.Equal("lunch=Lunch,photo=Photo", await _new.Decks());
    }

    [Fact]
    public async Task Adding_changes_nothing_that_is_here()
    {
        await FillOldStore();
        await _old.Item("2", "Pie", 3m);
        var backup = await _old.Backup();
        await _new.Item("1", "My soup", 5m);
        await _new.Text("lunch", "Lunch", "My own lunch");
        await _new.Put("screens/front", new Screen { Name = "My front", DeckId = "lunch" });

        await _new.Restore(backup, replace: false);
        Assert.Equal("lunch=Lunch,lunch-2=Lunch (2),photo=Photo", await _new.Decks());
        Assert.Equal("1=My soup 5,2=Pie 3", await _new.Items());
        Assert.Equal("My front", (await _new.Editor.GetFromJsonAsync<List<Screen>>("/api/screens", new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web)))!.Single().Name);

        // A second time there is nothing left to add.
        var again = (await _new.Check(backup)).Add;
        Assert.Empty(again.Decks.Added);
        Assert.Empty(again.Items.Added);
        Assert.Empty(again.Specials.Added);
    }

    private static byte[] Change(byte[] backup, Action<ZipArchive> change)
    {
        var stream = new MemoryStream();
        stream.Write(backup);
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Update, leaveOpen: true)) change(zip);
        return stream.ToArray();
    }
    private static void Write(ZipArchive zip, string name, string content)
    {
        zip.GetEntry(name)?.Delete();
        using var writer = new StreamWriter(zip.CreateEntry(name).Open());
        writer.Write(content);
    }

    [Fact]
    public async Task A_wrong_or_damaged_file_changes_nothing()
    {
        var media = await FillOldStore();
        var backup = await _old.Backup();
        await _new.Text("mine", "Mine", "Mine");
        async Task Refused(byte[] file, string expected)
        {
            var response = await _new.Send(file);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.Contains(expected, System.Text.RegularExpressions.Regex.Unescape(await response.Content.ReadAsStringAsync()));
        }
        await Refused(Encoding.UTF8.GetBytes("hello"), "isn't a backup");
        await Refused(backup[..(backup.Length / 2)], "isn't a backup");
        await Refused(Change(backup, z => z.GetEntry("backup.json")!.Delete()), "isn't a backup");
        await Refused(Change(backup, z => Write(z, "backup.json", """{"format":99,"createdAt":"2026-12-28T00:00:00Z","computer":"x"}""")), "newer version");
        await Refused(Change(backup, z => Write(z, "decks/lunch.json", """{"name":"Lunch","holograms":[]}""")), "newer version");
        await Refused(Change(backup, z => Write(z, "decks/lunch.json", """{"name":"Lunch","slides":[{"id":"a","durationSeconds":0}]}""")), "durationSeconds");

        var report = await _new.Check(Change(backup, z => Write(z, $"media/{media}", "something else")));
        var restored = await _new.Restore(report.Id, replace: true);
        Assert.Contains("damaged", await restored.Content.ReadAsStringAsync());
        Assert.Equal("mine=Mine", await _new.Decks());
        Assert.Empty(Directory.GetFiles(Path.Combine(_new.Data, "media")));
        Assert.Equal(1, (await _new.Check(Change(backup, z => z.GetEntry($"media/{media}")!.Delete()))).MissingMedia);
    }

    [Fact]
    public async Task Names_in_the_file_cannot_reach_other_folders()
    {
        await FillOldStore();
        var backup = Change(await _old.Backup(), z =>
        {
            foreach (var name in new[] { "decks/../../evil.json", "../evil.json", "decks/nul.json", "media/../evil.png", "edit-key.txt" }) Write(z, name, """{"name":"evil"}""");
        });
        await _new.Restore(backup, replace: true);
        Assert.Equal("lunch=Lunch,photo=Photo", await _new.Decks());
        Assert.False(File.Exists(Path.Combine(_new.Data, "evil.json")) || File.Exists(Path.Combine(_new.Data, "edit-key.txt")) || File.Exists(Path.Combine(_new.Data, "..", "evil.json")));
    }

    [Fact]
    public async Task The_edit_key_is_not_in_a_backup()
    {
        await File.WriteAllTextAsync(Path.Combine(_old.Data, "edit-key.txt"), "do-not-share");
        await FillOldStore();
        using var zip = new ZipArchive(new MemoryStream(await _old.Backup()));
        Assert.DoesNotContain(zip.Entries, e => e.FullName.Contains("key"));
        Assert.Equal(HttpStatusCode.NotFound, (await _old.Anyone.GetAsync($"/backup/{Guid.NewGuid():N}")).StatusCode);
    }
}
