using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using VideoBoard.Core;
using Xunit;

namespace VideoBoard.Tests;

public sealed class ServerTests : IDisposable
{
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];
    private readonly string _data = Directory.CreateTempSubdirectory("board-").FullName;
    private readonly WebApplicationFactory<Program> _app;
    private readonly HttpClient _editor;
    private readonly HttpClient _anyone;

    public ServerTests()
    {
        _app = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b
            .UseSetting("Board:DataDirectory", _data)
            .UseSetting("Board:EditKey", "secret"));
        _editor = _app.CreateClient();
        _editor.DefaultRequestHeaders.Add("X-Edit-Key", "secret");
        _anyone = _app.CreateClient();
    }

    public void Dispose()
    {
        _app.Dispose();
        Directory.Delete(_data, recursive: true);
    }

    private static Deck TextDeck(string text) => new()
    {
        Name = text,
        Slides = [new Slide { Id = "s1", Elements = [new Element { Id = "e1", Type = "text", W = 10, H = 10, Text = text }] }],
    };

    private async Task AddScreen(string id, Deck deck)
    {
        (await _editor.PutAsJsonAsync($"/api/decks/{id}-deck", deck)).EnsureSuccessStatusCode();
        (await _editor.PutAsJsonAsync($"/api/screens/{id}", new Screen { DeckId = $"{id}-deck" })).EnsureSuccessStatusCode();
    }

    private Task<Release?> Released(string id) => _anyone.GetFromJsonAsync<Release>($"/api/screens/{id}/release");

    [Theory]
    [InlineData("menu")]
    [InlineData("deli")]
    [InlineData("sale")]
    [InlineData("announcements")]
    [InlineData("menu-upright")]
    [InlineData("deli-upright")]
    [InlineData("sale-upright")]
    [InlineData("announcements-upright")]
    public async Task A_starter_template_can_be_saved_and_deployed_in_a_new_store(string name)
    {
        var response = await _anyone.GetAsync($"/template-{name}.json");
        response.EnsureSuccessStatusCode();
        Assert.Equal("application/json", response.Content.Headers.ContentType!.MediaType);
        (await _editor.PutAsync("/api/decks/new", response.Content)).EnsureSuccessStatusCode();
        (await _editor.PutAsJsonAsync("/api/screens/front", new Screen { DeckId = "new" })).EnsureSuccessStatusCode();
        (await _editor.PostAsJsonAsync("/api/deploy", new { })).EnsureSuccessStatusCode();

        var release = (await Released("front"))!;
        Assert.Equal(3, release.Deck.Slides.Count);
        Assert.Equal(name.EndsWith("-upright") ? "9:16" : null, (await _editor.GetFromJsonAsync<Deck>("/api/decks/new"))!.ScreenShape);
        // A new store has no items, and there is nothing to upload.
        Assert.Empty(release.Items ?? []);
        Assert.Empty(release.Media);
    }

    [Fact]
    public async Task A_deck_is_made_for_a_known_screen_shape()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await _editor.PutAsJsonAsync("/api/decks/odd", TextDeck("Odd") with { ScreenShape = "3:1" })).StatusCode);
        (await _editor.PutAsJsonAsync("/api/decks/tall", TextDeck("Tall") with { ScreenShape = "9:16" })).EnsureSuccessStatusCode();
        Assert.Contains("\"screenShape\":\"9:16\"", await _editor.GetStringAsync("/api/decks"));
    }

    [Fact]
    public async Task Deploy_gives_each_screen_its_own_deck()
    {
        await AddScreen("front", TextDeck("Front"));
        await AddScreen("deli", TextDeck("Deli"));
        (await _editor.PostAsJsonAsync("/api/deploy", new { })).EnsureSuccessStatusCode();

        Assert.Equal("Front", (await Released("front"))!.Deck.Name);
        Assert.Equal("Deli", (await Released("deli"))!.Deck.Name);
    }

    [Fact]
    public async Task Saved_edits_stay_off_the_screen_until_deployed()
    {
        await AddScreen("front", TextDeck("Old"));
        await _editor.PostAsJsonAsync("/api/deploy", new { });
        await AddScreen("front", TextDeck("New"));
        Assert.Equal("Old", (await Released("front"))!.Deck.Name);

        await _editor.PostAsJsonAsync("/api/deploy", new { screens = new[] { "front" } });
        var release = await Released("front");
        Assert.Equal(("New", 2), (release!.Deck.Name, release.Version));
    }

    [Fact]
    public async Task A_bad_deck_blocks_the_whole_deploy()
    {
        await AddScreen("a", TextDeck("Good"));
        await AddScreen("b", new Deck { Slides = [new Slide { Id = "s1", BackgroundMediaId = $"{new string('0', 64)}.png" }] });
        var response = await _editor.PostAsJsonAsync("/api/deploy", new { });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("isn't uploaded", await response.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.NotFound, (await _anyone.GetAsync("/api/screens/a/release")).StatusCode);
    }

    [Fact]
    public async Task Unchanged_release_answers_304()
    {
        await AddScreen("front", TextDeck("Front"));
        await _editor.PostAsJsonAsync("/api/deploy", new { });
        var request = new HttpRequestMessage(HttpMethod.Get, "/api/screens/front/release");
        request.Headers.IfNoneMatch.Add(new EntityTagHeaderValue($"\"{(await Released("front"))!.Id}\""));
        Assert.Equal(HttpStatusCode.NotModified, (await _anyone.SendAsync(request)).StatusCode);
    }

    [Theory]
    [InlineData("GET", "/api/decks")]
    [InlineData("PUT", "/api/decks/x")]
    [InlineData("GET", "/api/screens")]
    [InlineData("PUT", "/api/screens/x")]
    [InlineData("DELETE", "/api/decks/x")]
    [InlineData("DELETE", "/api/screens/x")]
    [InlineData("GET", "/api/media")]
    [InlineData("POST", "/api/media")]
    [InlineData("DELETE", "/api/media/x")]
    [InlineData("POST", "/api/deploy")]
    [InlineData("GET", "/api/items")]
    [InlineData("PUT", "/api/items/x")]
    [InlineData("DELETE", "/api/items/x")]
    [InlineData("GET", "/api/item-updates")]
    [InlineData("POST", "/api/item-import")]
    [InlineData("GET", "/api/specials")]
    [InlineData("GET", "/api/backup")]
    [InlineData("POST", "/api/backup")]
    [InlineData("GET", "/api/nightly-backup")]
    [InlineData("PUT", "/api/nightly-backup")]
    [InlineData("POST", "/api/nightly-backup")]
    [InlineData("GET", "/api/nightly-backup/files")]
    [InlineData("POST", "/api/nightly-backup/files/x")]
    [InlineData("POST", "/api/restore")]
    [InlineData("POST", "/api/restore/x")]
    [InlineData("POST", "/api/restore/undo")]
    [InlineData("PUT", "/api/specials/x")]
    [InlineData("DELETE", "/api/specials/x")]
    [InlineData("POST", "/api/item-updates")]
    public async Task Editing_needs_the_key(string method, string path)
    {
        var request = new HttpRequestMessage(new HttpMethod(method), path);
        if (method != "GET") request.Content = JsonContent.Create(new { });
        Assert.Equal(HttpStatusCode.Unauthorized, (await _anyone.SendAsync(request)).StatusCode);
    }

    [Fact]
    public async Task Uploads_are_stored_by_content_and_only_as_media()
    {
        var first = await (await _editor.PostAsync("/api/media", new ByteArrayContent(Png))).Content.ReadFromJsonAsync<MediaItem>();
        var again = await (await _editor.PostAsync("/api/media", new ByteArrayContent(Png))).Content.ReadFromJsonAsync<MediaItem>();
        Assert.Equal(first, again);
        Assert.Equal(Png, await _anyone.GetByteArrayAsync($"/media/{first!.Id}"));

        var script = await _editor.PostAsync("/api/media", new StringContent("<script>alert(1)</script>"));
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, script.StatusCode);
        Assert.Single(Directory.GetFiles(Path.Combine(_data, "media")));
    }

    [Theory]
    [InlineData("""{"slides":[{"id":"a"},{"id":"a"}]}""", "more than once")]
    [InlineData("""{"slides":[{"id":"a","durationSeconds":0}]}""", "durationSeconds")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"text","w":1,"h":1}]}]}""", "needs text")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"marquee","w":1,"h":1}]}]}""", "type must be")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"section","w":1,"h":1,"animation":{"enter":{"type":"explode"}}}]}]}""", "enter animation type")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"section","w":1,"h":1,"animation":{"loop":{"type":"pulse","durationMs":5}}}]}]}""", "loop animation durationMs")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"text","w":1,"h":1,"runs":[{"text":"x","loop":{"type":"hop"}}]}]}]}""", "loop animation type")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"section","w":1,"h":1,"animation":{"enter":{"type":"fade","letterDelayMs":50}}}]}]}""", "only text and shapes")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"text","text":"x","w":1,"h":1,"animation":{"enter":{"type":"fade","letterDelayMs":-1}}}]}]}""", "letterDelayMs must be")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"text","text":"x","w":1,"h":1,"style":{"textShadow":{"distance":101}}}]}]}""", "textShadow distance")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"text","text":"x","w":1,"h":1,"animation":{"enter":{"type":"fade","letterDelayMs":50,"letterOrder":"up"}}}]}]}""", "letterOrder must be")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"text","text":"x","w":1,"h":1,"animation":{"enter":{"type":"fade","letterOrder":"right-to-left"}}}]}]}""", "letterOrder needs")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"text","text":"x","w":1,"h":1,"style":{"textShadow":{"blur":-1}}}]}]}""", "textShadow blur")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"text","text":"x","w":1,"h":1,"style":{"textShadow":{"angle":400}}}]}]}""", "textShadow angle")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"section","w":1,"h":1,"style":{"boxShadow":{"distance":21}}}]}]}""", "boxShadow distance")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"section","w":1,"h":1,"style":{"boxShadow":{"blur":-1}}}]}]}""", "boxShadow blur")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"section","w":1,"h":1,"style":{"boxShadow":{"angle":400}}}]}]}""", "boxShadow angle")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"text","text":"x","w":1,"h":1,"style":{"boxShadow":{}}}]}]}""", "only a section")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"text","text":"x","w":1,"h":1,"style":{"inset":50}}]}]}""", "inset must be")]
    [InlineData("""{"fonts":[{"family":"f","name":"F","mediaId":"x.png"}]}""", "uploaded font")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"section","w":1,"h":1,"group":"A B"}]}]}""", "group must be")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"shape","w":1,"h":1,"shape":"blob"}]}]}""", "shape must be")]
    [InlineData("""{"slides":[{"id":"a","elements":[{"id":"e","type":"shape","w":1,"h":1,"shape":"star","points":2}]}]}""", "points must be")]
    [InlineData("""{"slides":[{"id":"a","when":{"days":["monday"]}}]}""", "days must be")]
    [InlineData("""{"slides":[{"id":"a","when":{"from":"6:00"}}]}""", "'6:00' isn't a time")]
    [InlineData("""{"slides":[{"id":"a","when":{"startDate":"2026-02-30"}}]}""", "isn't a date")]
    [InlineData("""{"slides":[{"id":"a","when":{"startDate":"2026-12-26","endDate":"2026-12-20"}}]}""", "before the first day")]
    [InlineData("""{"slides":[{"id":"a","colour":"red"}]}""", "colour")]
    public async Task Mistakes_in_a_deck_are_explained(string json, string expected)
    {
        var response = await _editor.PutAsync("/api/decks/d", new StringContent(json, null, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains(expected, System.Text.RegularExpressions.Regex.Unescape(await response.Content.ReadAsStringAsync()));
    }

    [Theory]
    [InlineData("deli")]
    [InlineData("grill-menu")]
    [InlineData("grill-animated")]
    public async Task Sample_decks_can_be_deployed_as_they_are(string name)
    {
        var samples = Path.Combine(AppContext.BaseDirectory, "samples");
        var body = new StringContent(File.ReadAllText(Path.Combine(samples, $"{name}.json")), null, "application/json");
        var saved = await _editor.PutAsync($"/api/decks/{name}", body);
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
        (await _editor.PutAsJsonAsync("/api/screens/front", new Screen { DeckId = name })).EnsureSuccessStatusCode();
        (await _editor.PostAsJsonAsync("/api/deploy", new { })).EnsureSuccessStatusCode();
    }

    [Theory]
    [InlineData("..%2Fescape")]
    [InlineData("nul")]
    [InlineData("Upper")]
    public async Task Unsafe_ids_are_refused(string id) =>
        Assert.Equal(HttpStatusCode.BadRequest, (await _editor.PutAsJsonAsync($"/api/decks/{id}", TextDeck("x"))).StatusCode);

    [Theory]
    [InlineData("heic")]
    [InlineData("mif1")]
    [InlineData("avif")]
    public async Task Phone_photos_are_refused_with_a_reason(string brand)
    {
        var response = await _editor.PostAsync("/api/media", new ByteArrayContent([0, 0, 0, 24, .. "ftyp"u8, .. System.Text.Encoding.ASCII.GetBytes(brand), 0, 0, 0, 0]));
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, response.StatusCode);
        Assert.Contains("Save it as a JPEG", await response.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("1.2.3", "1.2.3")]
    [InlineData("<b>1.2.3</b>", null)]
    [InlineData(null, null)]
    public async Task The_editor_sees_which_version_a_player_is(string? sent, string? shown)
    {
        await _editor.PutAsJsonAsync("/api/screens/front", new Screen { Name = "Front" });
        using var beat = new HttpRequestMessage(HttpMethod.Post, "/api/screens/front/heartbeat") { Content = JsonContent.Create(new Heartbeat(null, null)) };
        if (sent is not null) beat.Headers.TryAddWithoutValidation(ProductVersion.PlayerHeader, sent);
        (await _anyone.SendAsync(beat)).EnsureSuccessStatusCode();

        var screen = (await _editor.GetFromJsonAsync<JsonElement>("/api/screens"))[0];
        Assert.True(screen.GetProperty("online").GetBoolean());
        Assert.Equal(shown, screen.TryGetProperty("playerVersion", out var version) ? version.GetString() : null);
    }

    [Fact]
    public async Task The_server_tells_its_version()
    {
        Assert.Equal(ProductVersion.Current, ProductVersion.Read(ProductVersion.Current));
        Assert.Equal($"{{\"version\":\"{ProductVersion.Current}\"}}", await _anyone.GetStringAsync("/api/version"));
    }

    [Fact]
    public async Task A_player_setup_can_list_the_screens_without_the_key()
    {
        await _editor.PutAsJsonAsync("/api/screens/front", new Screen { Name = "Front counter" });
        Assert.Equal("[{\"id\":\"front\",\"name\":\"Front counter\"}]", await _anyone.GetStringAsync("/api/screen-list"));
    }

    [Fact]
    public async Task Uploads_can_be_deleted_only_when_nothing_uses_them()
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/media") { Content = new ByteArrayContent(Png) };
        request.Headers.Add("X-File-Name", "caf%C3%A9.png");
        var item = await (await _editor.SendAsync(request)).Content.ReadFromJsonAsync<MediaItem>();
        Assert.Equal("caf\u00e9.png", (await _editor.GetFromJsonAsync<List<MediaItem>>("/api/media"))!.Single().Name);

        await AddScreen("front", new Deck { Name = "Menu", Slides = [new Slide { Id = "s1", BackgroundMediaId = item!.Id }] });
        await _editor.PostAsJsonAsync("/api/deploy", new { });
        var inDeck = await _editor.DeleteAsync($"/api/media/{item.Id}");
        Assert.Equal(HttpStatusCode.Conflict, inDeck.StatusCode);
        Assert.Contains("Menu", await inDeck.Content.ReadAsStringAsync());

        // Gone from the deck, but the screen still plays it until the next deploy.
        await AddScreen("front", TextDeck("Plain"));
        Assert.Equal(HttpStatusCode.Conflict, (await _editor.DeleteAsync($"/api/media/{item.Id}")).StatusCode);
        await _editor.PostAsJsonAsync("/api/deploy", new { });
        Assert.True((await _editor.DeleteAsync($"/api/media/{item.Id}")).IsSuccessStatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _anyone.GetAsync($"/media/{item.Id}")).StatusCode);
        Assert.Empty(Directory.GetFiles(Path.Combine(_data, "media-info")));
    }

    [Fact]
    public async Task Fonts_are_sent_to_the_screens_that_use_them()
    {
        var font = await (await _editor.PostAsync("/api/media", new ByteArrayContent([.. "wOF2"u8, 1, 2, 3]))).Content.ReadFromJsonAsync<MediaItem>();
        Assert.EndsWith(".woff2", font!.Id);
        await AddScreen("front", TextDeck("Menu") with { Fonts = [new DeckFont("board-1", "Neon", font.Id)] });
        await _editor.PostAsJsonAsync("/api/deploy", new { });
        Assert.Equal(font.Id, (await Released("front"))!.Media.Single().Id);
    }

    private Task<HttpResponseMessage> Save(string id, Deck deck, string header, string value)
    {
        var request = new HttpRequestMessage(HttpMethod.Put, $"/api/decks/{id}") { Content = JsonContent.Create(deck) };
        request.Headers.TryAddWithoutValidation(header, value);
        return _editor.SendAsync(request);
    }

    [Fact]
    public async Task Two_editors_cannot_overwrite_each_other()
    {
        var created = await Save("menu", TextDeck("One"), "If-None-Match", "*");
        var tag = created.Headers.ETag!.Tag;
        Assert.Equal(tag, (await _editor.GetAsync("/api/decks/menu")).Headers.ETag!.Tag);
        Assert.Equal(HttpStatusCode.PreconditionFailed, (await Save("menu", TextDeck("Clash"), "If-None-Match", "*")).StatusCode);

        Assert.True((await Save("menu", TextDeck("Two"), "If-Match", tag)).IsSuccessStatusCode);
        Assert.Equal(HttpStatusCode.PreconditionFailed, (await Save("menu", TextDeck("Late"), "If-Match", tag)).StatusCode);
        Assert.Equal("Two", (await _editor.GetFromJsonAsync<Deck>("/api/decks/menu"))!.Name);
    }

    [Fact]
    public async Task A_deck_in_use_cannot_be_deleted()
    {
        await AddScreen("front", TextDeck("Front"));
        Assert.Equal(HttpStatusCode.Conflict, (await _editor.DeleteAsync("/api/decks/front-deck")).StatusCode);
        Assert.True((await _editor.DeleteAsync("/api/screens/front")).IsSuccessStatusCode);
        Assert.True((await _editor.DeleteAsync("/api/decks/front-deck")).IsSuccessStatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _editor.GetAsync("/api/decks/front-deck")).StatusCode);
    }

    [Fact]
    public async Task Screen_list_shows_what_is_playing()
    {
        await AddScreen("front", TextDeck("Front"));
        await _editor.PostAsJsonAsync("/api/deploy", new { });
        var release = await Released("front");
        await _anyone.PostAsJsonAsync("/api/screens/front/heartbeat", new Heartbeat(release!.Id, release.Version));

        var screen = (await _editor.GetFromJsonAsync<JsonElement>("/api/screens"))[0];
        Assert.True(screen.GetProperty("online").GetBoolean());
        Assert.True(screen.GetProperty("upToDate").GetBoolean());
    }

    private async Task<ScheduledDeck> Breakfast()
    {
        (await _editor.PutAsJsonAsync("/api/decks/breakfast", TextDeck("Breakfast"))).EnsureSuccessStatusCode();
        return new ScheduledDeck("breakfast", new When { Days = ["mon"], From = "06:00", To = "10:30" });
    }

    [Fact]
    public async Task A_schedule_brings_its_decks_along()
    {
        await AddScreen("front", TextDeck("Lunch"));
        await _editor.PutAsJsonAsync("/api/screens/front", new Screen { DeckId = "front-deck", Schedule = [await Breakfast()] });
        (await _editor.PostAsJsonAsync("/api/deploy", new { })).EnsureSuccessStatusCode();

        var release = (await Released("front"))!;
        Assert.Equal("front-deck", release.DeckId);
        Assert.Equal("breakfast,front-deck", string.Join(",", release.Decks!.Keys.Order()));
        Assert.Equal("10:30", release.Schedule!.Single().When.To);
        Assert.Equal("Lunch", release.Deck.Name);
        Assert.Contains("/", release.TimeZone + "/");
        Assert.Equal(HttpStatusCode.Conflict, (await _editor.DeleteAsync("/api/decks/breakfast")).StatusCode);
    }

    [Fact]
    public async Task Changing_the_usual_deck_keeps_the_schedule()
    {
        await AddScreen("front", TextDeck("Lunch"));
        await _editor.PutAsJsonAsync("/api/screens/front", new Screen { DeckId = "front-deck", Schedule = [await Breakfast()] });
        await _editor.PutAsJsonAsync("/api/screens/front", new { deckId = "breakfast" });
        async Task<int> Count() => (await _editor.GetFromJsonAsync<JsonElement>("/api/screens"))[0].GetProperty("schedule").GetArrayLength();
        Assert.Equal(1, await Count());
        await _editor.PutAsJsonAsync("/api/screens/front", new { deckId = "breakfast", schedule = Array.Empty<object>() });
        Assert.Equal(0, await Count());

        var wrong = await _editor.PutAsJsonAsync("/api/screens/front", new Screen { DeckId = "breakfast", Schedule = [new ScheduledDeck("gone", new When())] });
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
    }

    [Fact]
    public async Task Screens_from_before_schedules_can_still_get_new_prices()
    {
        // What the first installed version saved.
        await AddScreen("front", TextDeck("Edited since"));
        await _editor.PutAsJsonAsync("/api/items/1", new Item { Name = "Soup", Price = 4m });
        const string element = """{"id":"e1","type":"text","x":0,"y":0,"w":10,"h":10,"style":{},""";
        await File.WriteAllTextAsync(Path.Combine(_data, "releases", "front.json"), """
            {"id":"old","version":7,"screenId":"front","createdAt":"2026-12-27T00:00:00+00:00","media":[],
             "deck":{"name":"Menu","slides":[{"id":"s1","elements":[ELEMENT"text":"Soup 3.00"}]}]},
             "source":{"name":"Menu","slides":[{"id":"s1","elements":[ELEMENT"text":"{name} {price}","itemId":"1"}]}]}}
            """.Replace("ELEMENT", element));
        Assert.Single((await _editor.GetFromJsonAsync<List<Screen>>("/api/item-updates"))!);
        (await _editor.PostAsync("/api/item-updates", null)).EnsureSuccessStatusCode();
        var release = (await Released("front"))!;
        Assert.Equal((8, "Soup 4.00"), (release.Version, release.Deck.Slides[0].Elements[0].Text));
        Assert.Empty((await _editor.GetFromJsonAsync<List<Screen>>("/api/item-updates"))!);
        Assert.Equal("1", release.Items!.Single().Id);
    }
}
