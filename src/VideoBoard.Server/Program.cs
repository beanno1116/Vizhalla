using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.Json;
using Microsoft.Extensions.Hosting.WindowsServices;
using Microsoft.Extensions.Options;
using VideoBoard.Core;
using VideoBoard.Server;

var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    // A Windows service starts in System32, so point at the program folder instead.
    ContentRootPath = WindowsServiceHelpers.IsWindowsService() ? AppContext.BaseDirectory : null,
});
builder.Services.AddWindowsService(o => o.ServiceName = "GLDS Video Board Server");
builder.Services.Configure<JsonOptions>(o =>
{
    o.SerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
    // A misspelled property should be an error, not silently dropped.
    o.SerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow;
    o.SerializerOptions.RespectNullableAnnotations = true;
});
// Without this, a mistake in a request is only explained in development.
builder.Services.Configure<RouteHandlerOptions>(o => o.ThrowOnBadRequest = true);

var dataDirectory = BoardPaths.DataDirectory(builder.Configuration["Board:DataDirectory"], builder.Environment.ContentRootPath, "Server");
builder.Services.AddSingleton(sp => new BoardStore(dataDirectory, sp.GetRequiredService<IOptions<JsonOptions>>().Value.SerializerOptions, StoreTimeZone(builder.Configuration["Board:TimeZone"])));
builder.Services.AddSingleton<NightlyBackup>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<NightlyBackup>());
builder.Services.AddSingleton<Players>();
builder.Services.AddSingleton<ScreenAlerts>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<ScreenAlerts>());

var app = builder.Build();
app.Services.GetRequiredService<BoardStore>();
var editKey = Encoding.UTF8.GetBytes(EditKey(app.Configuration["Board:EditKey"], dataDirectory, app.Logger));
app.Logger.LogInformation("Video board server {Version}", ProductVersion.Current);
var players = app.Services.GetRequiredService<Players>();

app.Use(async (context, next) =>
{
    try { await next(context); }
    catch (BoardException e)
    {
        context.Response.StatusCode = e.Status;
        await context.Response.WriteAsJsonAsync(new { errors = e.Errors });
    }
    // The disk is full, by its Windows and Linux numbers.
    catch (IOException e) when (!context.Response.HasStarted && (e.HResult & 0xFFFF) is 0x27 or 0x70 or 28)
    {
        context.Response.StatusCode = 507;
        await context.Response.WriteAsJsonAsync(new { errors = new[] { "There isn't enough room on the board server's disk." } });
    }
    catch (BadHttpRequestException e)
    {
        context.Response.StatusCode = e.StatusCode;
        await context.Response.WriteAsJsonAsync(new { errors = new[] { (e.InnerException as JsonException)?.Message ?? e.Message } });
    }
});

// Players: no key, because they only read what their screen shows.
app.MapGet("/api/version", () => new { Version = ProductVersion.Current });
// The setup program of a player lets someone pick the screen by its name.
app.MapGet("/api/screen-list", async (BoardStore store) => (await store.ListScreensAsync()).Select(s => new { s.Id, s.Name }));
app.MapGet("/api/screens/{id}/release", async (string id, BoardStore store, HttpContext context) =>
{
    if (await store.GetReleaseAsync(id) is not { } saved) return Results.NotFound();
    var release = SoldOut.For(saved, ProductVersion.Read(context.Request.Headers[ProductVersion.PlayerHeader]));
    var tag = $"\"{release.Id}\"";
    context.Response.Headers.ETag = tag;
    if (context.Request.Headers.IfNoneMatch == tag) return Results.StatusCode(304);
    // Only players send their version, so a script or a browser that looks here doesn't count.
    if (context.Request.Headers.ContainsKey(ProductVersion.PlayerHeader)) players.Fetched[id] = DateTimeOffset.UtcNow;
    return Results.Ok(release with { Source = null });
});
app.MapPost("/api/screens/{id}/heartbeat", async (string id, Heartbeat beat, BoardStore store, HttpContext context) =>
{
    if (await store.GetScreenAsync(id) is null) return Results.NotFound();
    players.Status[id] = new PlayerStatus(DateTimeOffset.UtcNow, beat.ReleaseId, beat.Version, ProductVersion.Read(context.Request.Headers[ProductVersion.PlayerHeader]));
    return Results.NoContent();
});
app.MapGet("/media/{id}", (string id, BoardStore store, HttpContext context) =>
{
    if (store.FindMedia(id) is not { } item) return Results.NotFound();
    // The id is the file's hash, so what it points to never changes.
    context.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
    return Results.Stream(BoardStore.OpenShared(store.MediaPath(id)), item.ContentType, enableRangeProcessing: true);
});

// A backup that was just made. Its id can't be guessed, and it's gone after an hour, so the browser can download it by itself.
app.MapGet("/backup/{id}", (string id, BoardStore store) =>
    store.FindWork(id) is { } path ? Results.File(path, "application/zip", BoardStore.BackupName(DateTimeOffset.Now), enableRangeProcessing: true) : Results.NotFound());

// The editor page itself is open. It asks for the key before it can do anything.
var page = new WebFiles(typeof(Program).Assembly);
app.MapGet("/{file=index.html}", (string file, HttpContext context) =>
{
    if (page.Open(file) is not { } stream) return Results.NotFound();
    context.Response.Headers.CacheControl = "no-cache";
    context.Response.Headers.ContentSecurityPolicy = "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
    return Results.Stream(stream, WebFiles.ContentType(file));
});

// Editing: everything here needs the key.
var edit = app.MapGroup("/api").AddEndpointFilter(async (context, next) =>
{
    var given = Encoding.UTF8.GetBytes(context.HttpContext.Request.Headers["X-Edit-Key"].ToString());
    return CryptographicOperations.FixedTimeEquals(given, editKey) ? await next(context) : Results.Unauthorized();
});
edit.MapGet("/decks", (BoardStore store) => store.ListDecksAsync());
edit.MapGet("/decks/{id}", async (string id, BoardStore store, HttpContext context) =>
{
    // Read the tag first. If the deck changes in between, the next save is refused instead of undoing that change.
    var tag = await store.GetDeckTagAsync(id);
    if (tag is null || await store.GetDeckAsync(id) is not { } deck) return Results.NotFound();
    context.Response.Headers.ETag = $"\"{tag}\"";
    return Results.Ok(deck);
});
edit.MapPut("/decks/{id}", async (string id, Deck deck, BoardStore store, HttpContext context) =>
{
    var headers = context.Request.Headers;
    var expected = headers.IfNoneMatch == "*" ? "*" : headers.IfMatch.Count > 0 ? headers.IfMatch.ToString().Trim('"') : null;
    context.Response.Headers.ETag = $"\"{await store.SaveDeckAsync(id, deck, expected)}\"";
    return Results.NoContent();
});
edit.MapDelete("/decks/{id}", async (string id, BoardStore store) => { await store.DeleteDeckAsync(id); return Results.NoContent(); });
edit.MapGet("/deleted-decks", (BoardStore store) => store.ListDeletedDecksAsync());
edit.MapPost("/deleted-decks/{id}", (string id, BoardStore store) => store.RecoverDeckAsync(id));
edit.MapGet("/screens", async (BoardStore store) =>
{
    var result = new List<object>();
    foreach (var screen in await store.ListScreensAsync())
    {
        var release = await store.GetReleaseAsync(screen.Id);
        var status = players.Status.GetValueOrDefault(screen.Id);
        result.Add(new
        {
            screen.Id,
            screen.Name,
            screen.DeckId,
            screen.Schedule,
            DeployedVersion = release?.Version,
            PlayingVersion = status?.Version,
            status?.LastSeen,
            status?.PlayerVersion,
            Online = status?.IsOnline(DateTimeOffset.UtcNow) ?? false,
            UpToDate = release is not null && SoldOut.IsSame(status?.ReleaseId, release),
        });
    }
    return result;
});
edit.MapPut("/screens/{id}", (string id, Screen screen, BoardStore store) => store.SaveScreenAsync(id, screen));
edit.MapDelete("/screens/{id}", async (string id, BoardStore store) =>
{
    await store.DeleteScreenAsync(id);
    players.Forget(id);
    return Results.NoContent();
});
edit.MapGet("/media", (BoardStore store) => store.ListMediaAsync());
edit.MapDelete("/media/{id}", async (string id, BoardStore store) => { await store.DeleteMediaAsync(id); return Results.NoContent(); });
// Earlier slides and deleted decks don't stop that, but the editor tells which can't be brought back afterwards.
edit.MapGet("/media/{id}/lost", (string id, BoardStore store) => store.LostWithoutAsync(id));
edit.MapPost("/media", async (HttpContext context, BoardStore store, IConfiguration config) =>
{
    var limit = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
    if (limit is { IsReadOnly: false }) limit.MaxRequestBodySize = config.GetValue("Board:MaxUploadMegabytes", 500L) * 1024 * 1024;
    return await store.AddMediaAsync(context.Request.Body, Uri.UnescapeDataString(context.Request.Headers["X-File-Name"].ToString()), context.RequestAborted);
});
edit.MapGet("/items", (BoardStore store) => store.ListItemsAsync());
edit.MapPut("/items/{id}", (string id, Item item, BoardStore store, HttpContext context) => store.SaveItemAsync(id, item, context.Request.Headers.IfNoneMatch == "*"));
edit.MapDelete("/items/{id}", async (string id, BoardStore store) => { await store.DeleteItemAsync(id); return Results.NoContent(); });
// Sold out or back again. This one doesn't wait for a button: it's on the screens within seconds.
edit.MapPut("/items/{id}/sold-out", async (string id, SoldOutRequest request, BoardStore store) => Changed(await store.SetSoldOutAsync(id, request.SoldOut)));
edit.MapGet("/sold-out", (BoardStore store) => store.GetSoldOutSettingsAsync());
edit.MapPut("/sold-out", async (SoldOutSettings settings, BoardStore store) => Changed(await store.SaveSoldOutSettingsAsync(settings)));
edit.MapGet("/specials", async (BoardStore store) => new { store.TimeZone, Specials = await store.ListSpecialsAsync() });
edit.MapPut("/specials/{id}", (string id, Special special, BoardStore store) => store.SaveSpecialAsync(id, special));
edit.MapDelete("/specials/{id}", async (string id, BoardStore store) => { await store.DeleteSpecialAsync(id); return Results.NoContent(); });
// Reports what an item file would change. With ?save=true it also saves it.
edit.MapPost("/item-import", async (HttpContext context, BoardStore store, bool save = false) =>
{
    var file = new MemoryStream();
    await context.Request.Body.CopyToAsync(file, context.RequestAborted);
    return await store.ImportItemsAsync(file.ToArray(), save);
});
// Which screens show older prices, and the button that updates them.
edit.MapGet("/item-updates", (BoardStore store) => store.ScreensWithOldItemsAsync());
edit.MapPost("/item-updates", async (BoardStore store) => Changed(await store.UpdateItemsOnScreensAsync()));
edit.MapGet("/backup", (BoardStore store) => store.BackupStatus());
edit.MapPost("/backup", (BoardStore store) => store.MakeBackupAsync());
edit.MapGet("/nightly-backup", (NightlyBackup nightly) => nightly.Status());
edit.MapPut("/nightly-backup", (NightlySettings settings, NightlyBackup nightly) => nightly.ChangeAsync(settings, DateTimeOffset.UtcNow));
edit.MapPost("/nightly-backup", (NightlyBackup nightly) => nightly.RunAsync(DateTimeOffset.UtcNow));
edit.MapGet("/nightly-backup/files", (NightlyBackup nightly) => nightly.ListAsync());
// Like sending a file to /restore: it only tells what would change.
edit.MapPost("/nightly-backup/files/{name}", (string name, NightlyBackup nightly, HttpContext context) => nightly.OpenAsync(name, context.RequestAborted));
// Emails about screens that are offline.
edit.MapGet("/alerts", (ScreenAlerts alerts) => alerts.Status());
edit.MapPut("/alerts", (AlertRequest request, ScreenAlerts alerts) => alerts.ChangeAsync(request, DateTimeOffset.UtcNow));
edit.MapPost("/alerts/test", (ScreenAlerts alerts, HttpContext context) => alerts.TestAsync(DateTimeOffset.UtcNow, context.RequestAborted));
// Restoring takes two steps: send the file to see what it would do, and then choose. Nothing changes in the first.
edit.MapPost("/restore", async (HttpContext context, BoardStore store) =>
{
    var limit = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
    if (limit is { IsReadOnly: false }) limit.MaxRequestBodySize = null;
    return await store.CheckBackupAsync(context.Request.Body, context.RequestAborted);
});
edit.MapPost("/restore/undo", (BoardStore store) => store.UndoRestoreAsync());
edit.MapPost("/restore/{id}", (string id, BoardStore store, bool replace = false) => store.RestoreAsync(id, replace));
edit.MapPost("/deploy", async (DeployRequest request, BoardStore store) => Changed(await store.DeployAsync(request.Screens)));
// What screens showed before, and the way back to it.
edit.MapGet("/earlier-deploys", (BoardStore store) => store.ListDeploysAsync());
edit.MapGet("/earlier-deploys/{screen}/{id}", async (string screen, string id, BoardStore store) => await store.GetEarlierDeployAsync(screen, id) is { } slides ? Results.Ok(slides) : Results.NotFound());
edit.MapPost("/earlier-deploys", async (GoBackRequest request, BoardStore store) => Changed(await store.GoBackAsync(request.Screens ?? [])));

app.Run();

static IEnumerable<object> Changed(List<Release> releases) => releases.Select(r => new { r.ScreenId, r.Version, r.Id });

// Players need the name that browsers know. Windows has its own names.
static string StoreTimeZone(string? configured)
{
    var zone = string.IsNullOrWhiteSpace(configured) ? TimeZoneInfo.Local : TimeZoneInfo.FindSystemTimeZoneById(configured);
    return zone.HasIanaId ? zone.Id : TimeZoneInfo.TryConvertWindowsIdToIanaId(zone.Id, out var name) ? name : "UTC";
}

// Uses the configured key, or makes one on first run and keeps it in the data folder.
static string EditKey(string? configured, string dataDirectory, ILogger log)
{
    if (!string.IsNullOrWhiteSpace(configured)) return configured;
    var path = Path.Combine(dataDirectory, "edit-key.txt");
    if (!File.Exists(path)) File.WriteAllText(path, Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16)));
    log.LogInformation("The edit key is in {Path}", path);
    return File.ReadAllText(path).Trim();
}

/// <param name="Screens">Which screens to update. Leave out to update every screen that has a deck.</param>
internal sealed record DeployRequest(List<string>? Screens = null);
/// <param name="Screens">The id of an earlier deploy for each screen.</param>
internal sealed record GoBackRequest(Dictionary<string, string>? Screens = null);
internal sealed record SoldOutRequest(bool SoldOut);

public partial class Program;
