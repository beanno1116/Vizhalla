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
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<FolderImport>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<FolderImport>());
builder.Services.AddSingleton<LicenseServer>();
builder.Services.AddSingleton<License>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<License>());
builder.Services.AddSingleton(sp => new People(dataDirectory, EditKey(builder.Configuration["Board:EditKey"], dataDirectory, sp.GetRequiredService<ILogger<People>>()), sp.GetRequiredService<ILogger<People>>()));
builder.Services.AddHostedService(sp => sp.GetRequiredService<ScreenAlerts>());

var app = builder.Build();
app.Services.GetRequiredService<BoardStore>();
var people = app.Services.GetRequiredService<People>();
app.Logger.LogInformation("Video board server {Version}", ProductVersion.Current);
var players = app.Services.GetRequiredService<Players>();
var license = app.Services.GetRequiredService<License>();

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

// Everything under /api that isn't marked as open needs someone who may do it. This comes before anything of the request is read.
app.Use(async (context, next) =>
{
    if (context.GetEndpoint()?.Metadata.GetMetadata<Needs>() is { } needs)
    {
        var headers = context.Request.Headers;
        var session = headers["X-Session"].ToString();
        var caller = session.Length > 0 ? await people.FindAsync(session, DateTimeOffset.UtcNow) : people.WithKey(headers["X-Edit-Key"].ToString(), Address(context), DateTimeOffset.UtcNow);
        if (caller is null) throw new BoardException(401, "Sign in first.");
        if (caller.Role < needs.Role) throw new BoardException(403, "Your sign-in doesn't allow this. Ask an owner.");
        // The editor shows what to do about it. The screens don't come through here.
        if (license.IsBlocked && context.GetEndpoint()!.Metadata.GetMetadata<WithoutLicense>() is null) throw new BoardException(402, "The license isn't valid.");
        context.Items[typeof(Caller)] = caller;
    }
    await next(context);
});

// Players: no key, because they only read what their screen shows.
app.MapGet("/api/version", () => new { Version = ProductVersion.Current });
// The setup program of a player lets someone pick the screen by its name.
app.MapGet("/api/screen-list", async (BoardStore store) => (await store.ListScreensAsync()).Select(s => new { s.Id, s.Name }));
app.MapGet("/api/screens/{id}/release", async (string id, BoardStore store, HttpContext context) =>
{
    var saved = await store.GetReleaseAsync(id);
    var screens = await store.ListScreensAsync();
    var screen = screens.Find(s => s.Id == id);
    // A player sends this header once it has something to show. One without waits for its first slides.
    var why = screen is not null ? Notices.Why(screen, license.StopsScreens, license.HasTooMany(screens)) : context.Request.Headers.IfNoneMatch.Count > 0 && await store.WasRemovedAsync(id) ? Notices.Removed : null;
    Release release;
    if (why is not null) release = Notices.Instead(why, id, store.TimeZone, saved);
    else if (saved is null) return Results.NotFound();
    else
    {
        var player = ProductVersion.Read(context.Request.Headers[ProductVersion.PlayerHeader]);
        release = Deals.For(SoldOut.For(saved, player), player);
        if (license.IsBlocked) release = Notices.WithBanner(release);
    }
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

// The editor page itself is open. It asks who you are before it can do anything.
var page = new WebFiles(typeof(Program).Assembly);
app.MapGet("/{file=index.html}", (string file, HttpContext context) =>
{
    if (page.Open(file) is not { } stream) return Results.NotFound();
    context.Response.Headers.CacheControl = "no-cache";
    context.Response.Headers.ContentSecurityPolicy = "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
    return Results.Stream(stream, WebFiles.ContentType(file));
});

// Signing in. The page asks first whether that takes a name or the edit key.
app.MapGet("/api/sign-in", () => new { People = people.Any });
app.MapPost("/api/sign-in", (SignInRequest request, HttpContext context) => people.SignInAsync(request, Address(context), DateTimeOffset.UtcNow));

// Editing. What doesn't say who may do it is for owners only.
var edit = app.MapGroup("/api").WithMetadata(new Needs(Role.Owner));
edit.MapGet("/me", (Caller caller) => new { caller.Name, caller.Role, IsPerson = caller.PersonId is not null, People = people.Any }).For(Role.Prices).AlsoWithoutLicense();
edit.MapPost("/me/password", async (PasswordRequest request, Caller caller) => { await people.ChangePasswordAsync(caller, request.Before, request.After, DateTimeOffset.UtcNow); return Results.NoContent(); }).For(Role.Prices);
edit.MapPost("/sign-out", async (Caller caller) => { await people.SignOutAsync(caller); return Results.NoContent(); }).For(Role.Prices).AlsoWithoutLicense();
// Everyone can see that something is wrong with the license. The key is for those who can change it.
edit.MapGet("/license", (Caller caller) => license.StatusAsync(caller.Role >= Role.Support)).For(Role.Prices).AlsoWithoutLicense();
edit.MapPut("/license", async (LicenseRequest request, HttpContext context) => { await license.SetKeyAsync(request.Key, context.RequestAborted); return await license.StatusAsync(withKey: true); }).For(Role.Support).AlsoWithoutLicense();
edit.MapPost("/license/check", async (HttpContext context) => { await license.CheckAsync(context.RequestAborted); return await license.StatusAsync(withKey: true); }).For(Role.Support).AlsoWithoutLicense();
edit.MapGet("/people", () => people.Status(DateTimeOffset.UtcNow));
edit.MapPost("/people", (PersonRequest request) => people.AddAsync(request));
edit.MapPut("/people/{id}", (string id, PersonRequest request, Caller caller) => people.SetAsync(id, request, caller));
edit.MapDelete("/people/{id}", async (string id) => { await people.RemoveAsync(id); return Results.NoContent(); });
edit.MapPost("/support", () => people.AllowSupportAsync(DateTimeOffset.UtcNow));
edit.MapDelete("/support", async () => { await people.StopSupportAsync(); return Results.NoContent(); });
edit.MapGet("/decks", (BoardStore store) => store.ListDecksAsync()).For(Role.Editor);
edit.MapGet("/decks/{id}", async (string id, BoardStore store, HttpContext context) =>
{
    // Read the tag first. If the deck changes in between, the next save is refused instead of undoing that change.
    var tag = await store.GetDeckTagAsync(id);
    if (tag is null || await store.GetDeckAsync(id) is not { } deck) return Results.NotFound();
    context.Response.Headers.ETag = $"\"{tag}\"";
    return Results.Ok(deck);
}).For(Role.Editor);
edit.MapPut("/decks/{id}", async (string id, Deck deck, BoardStore store, HttpContext context) =>
{
    var headers = context.Request.Headers;
    var expected = headers.IfNoneMatch == "*" ? "*" : headers.IfMatch.Count > 0 ? headers.IfMatch.ToString().Trim('"') : null;
    context.Response.Headers.ETag = $"\"{await store.SaveDeckAsync(id, deck, expected)}\"";
    return Results.NoContent();
}).For(Role.Editor);
edit.MapDelete("/decks/{id}", async (string id, BoardStore store) => { await store.DeleteDeckAsync(id); return Results.NoContent(); }).For(Role.Editor);
edit.MapGet("/deleted-decks", (BoardStore store) => store.ListDeletedDecksAsync()).For(Role.Editor);
edit.MapPost("/deleted-decks/{id}", (string id, BoardStore store) => store.RecoverDeckAsync(id)).For(Role.Editor);
edit.MapGet("/screens", async (BoardStore store) =>
{
    var result = new List<object>();
    var screens = await store.ListScreensAsync();
    var (stopped, tooMany) = (license.StopsScreens, license.HasTooMany(screens));
    foreach (var screen in screens)
    {
        var release = await store.GetReleaseAsync(screen.Id);
        var status = players.Status.GetValueOrDefault(screen.Id);
        result.Add(new
        {
            screen.Id,
            screen.Name,
            screen.DeckId,
            screen.Schedule,
            Off = screen.Off == true,
            // Why it doesn't show its slides, if it doesn't.
            Notice = Notices.Why(screen, stopped, tooMany),
            DeployedVersion = release?.Version,
            PlayingVersion = status?.Version,
            status?.LastSeen,
            status?.PlayerVersion,
            Online = status?.IsOnline(DateTimeOffset.UtcNow) ?? false,
            UpToDate = release is not null && SoldOut.IsSame(status?.ReleaseId, release),
        });
    }
    return result;
}).For(Role.Editor);
// An editor chooses what a screen plays. Adding, naming and removing screens is not for them.
edit.MapPut("/screens/{id}", async (string id, Screen screen, Caller caller, BoardStore store, HttpContext context) =>
{
    if (caller.Role >= Role.Support && await store.GetScreenAsync(id) is null) await license.MakeRoomAsync(id, context.RequestAborted);
    return await store.SaveScreenAsync(id, screen, onlyDeck: caller.Role < Role.Support);
}).For(Role.Editor);
edit.MapPut("/screens/{id}/off", async (string id, OffRequest request, BoardStore store, HttpContext context) =>
{
    if (!request.Off) await license.MakeRoomAsync(id, context.RequestAborted);
    return await store.TurnScreenAsync(id, request.Off);
}).For(Role.Support);
// Which screens stay when the license has fewer than there are.
edit.MapPut("/screens", async (Dictionary<string, string> choices, BoardStore store) =>
{
    await store.ChooseScreensAsync(choices);
    foreach (var id in choices.Where(c => c.Value == "remove").Select(c => c.Key)) players.Forget(id);
    return Results.NoContent();
}).For(Role.Support);
edit.MapDelete("/screens/{id}", async (string id, BoardStore store) =>
{
    await store.DeleteScreenAsync(id);
    players.Forget(id);
    return Results.NoContent();
}).For(Role.Support);
edit.MapGet("/media", (BoardStore store) => store.ListMediaAsync()).For(Role.Editor);
edit.MapDelete("/media/{id}", async (string id, BoardStore store) => { await store.DeleteMediaAsync(id); return Results.NoContent(); }).For(Role.Editor);
// Earlier slides and deleted decks don't stop that, but the editor tells which can't be brought back afterwards.
edit.MapGet("/media/{id}/lost", (string id, BoardStore store) => store.LostWithoutAsync(id)).For(Role.Editor);
edit.MapPost("/media", async (HttpContext context, BoardStore store, IConfiguration config) =>
{
    var limit = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
    if (limit is { IsReadOnly: false }) limit.MaxRequestBodySize = config.GetValue("Board:MaxUploadMegabytes", 500L) * 1024 * 1024;
    return await store.AddMediaAsync(context.Request.Body, Uri.UnescapeDataString(context.Request.Headers["X-File-Name"].ToString()), context.RequestAborted);
}).For(Role.Editor);
edit.MapGet("/items", (BoardStore store) => store.ListItemsAsync()).For(Role.Prices);
edit.MapPut("/items/{id}", (string id, Item item, Caller caller, BoardStore store, HttpContext context) => store.SaveItemAsync(id, item, context.Request.Headers.IfNoneMatch == "*", keepPicture: caller.Role < Role.Editor)).For(Role.Prices);
edit.MapDelete("/items/{id}", async (string id, BoardStore store) => { await store.DeleteItemAsync(id); return Results.NoContent(); }).For(Role.Prices);
// Sold out or back again. This one doesn't wait for a button: it's on the screens within seconds.
edit.MapPut("/items/{id}/sold-out", async (string id, SoldOutRequest request, BoardStore store) => Changed(await store.SetSoldOutAsync(id, request.SoldOut))).For(Role.Prices);
edit.MapGet("/sold-out", (BoardStore store) => store.GetSoldOutSettingsAsync()).For(Role.Prices);
edit.MapPut("/sold-out", async (SoldOutSettings settings, BoardStore store) => Changed(await store.SaveSoldOutSettingsAsync(settings))).For(Role.Prices);
// What the store calls its categories, for systems that only export a number.
edit.MapGet("/category-names", (BoardStore store) => store.GetCategoryNamesAsync()).For(Role.Prices);
edit.MapPut("/category-names", (Dictionary<string, string> names, BoardStore store) => store.SaveCategoryNamesAsync(names)).For(Role.Prices);
edit.MapGet("/specials", async (BoardStore store) => new { store.TimeZone, Specials = await store.ListSpecialsAsync() }).For(Role.Prices);
edit.MapPut("/specials/{id}", (string id, Special special, BoardStore store) => store.SaveSpecialAsync(id, special)).For(Role.Prices);
edit.MapDelete("/specials/{id}", async (string id, BoardStore store) => { await store.DeleteSpecialAsync(id); return Results.NoContent(); }).For(Role.Prices);
// Reports what an item file would change. With ?save=true it also saves it.
edit.MapPost("/item-import", async (HttpContext context, BoardStore store, bool save = false) =>
{
    var file = new MemoryStream();
    await context.Request.Body.CopyToAsync(file, context.RequestAborted);
    return await store.ImportItemsAsync(file.ToArray(), save);
}).For(Role.Prices);
// Item files that another system or a person puts in a folder.
edit.MapGet("/folder-import", (FolderImport import) => import.Status()).For(Role.Prices);
edit.MapPut("/folder-import", (FolderRequest request, FolderImport import) => import.ChangeAsync(request)).For(Role.Support);
// Tells which columns a sample has, to match them with the fields of an item. Nothing is kept.
edit.MapPost("/folder-import/columns", async (HttpContext context, bool? headings = null) =>
{
    var file = new MemoryStream();
    await context.Request.Body.CopyToAsync(file, context.RequestAborted);
    return ItemColumns.Look(file.ToArray(), headings);
}).For(Role.Support);
// A file that waits for someone's OK: what it would do, and yes or no.
edit.MapGet("/folder-import/waiting/{id}", (string id, FolderImport import) => import.LookAsync(id)).For(Role.Prices);
edit.MapPost("/folder-import/waiting/{id}", (string id, ApproveRequest request, FolderImport import) => import.ApproveAsync(id, request.Tag, DateTimeOffset.UtcNow)).For(Role.Prices);
edit.MapDelete("/folder-import/waiting/{id}", (string id, FolderImport import) => import.RejectAsync(id, DateTimeOffset.UtcNow)).For(Role.Prices);
// Someone has seen which files failed.
edit.MapDelete("/folder-import/failed", (FolderImport import) => import.SeenAsync()).For(Role.Prices);
// Which screens show older prices, and the button that updates them.
edit.MapGet("/item-updates", (BoardStore store) => store.ScreensWithOldItemsAsync()).For(Role.Prices);
edit.MapPost("/item-updates", async (BoardStore store) => Changed(await store.UpdateItemsOnScreensAsync())).For(Role.Prices);
edit.MapGet("/backup", (BoardStore store) => store.BackupStatus()).For(Role.Support);
edit.MapPost("/backup", (BoardStore store) => store.MakeBackupAsync()).For(Role.Support);
edit.MapGet("/nightly-backup", (NightlyBackup nightly) => nightly.Status()).For(Role.Support);
edit.MapPut("/nightly-backup", (NightlySettings settings, NightlyBackup nightly) => nightly.ChangeAsync(settings, DateTimeOffset.UtcNow)).For(Role.Support);
edit.MapPost("/nightly-backup", (NightlyBackup nightly) => nightly.RunAsync(DateTimeOffset.UtcNow)).For(Role.Support);
edit.MapGet("/nightly-backup/files", (NightlyBackup nightly) => nightly.ListAsync()).For(Role.Support);
// Like sending a file to /restore: it only tells what would change.
edit.MapPost("/nightly-backup/files/{name}", (string name, NightlyBackup nightly, HttpContext context) => nightly.OpenAsync(name, context.RequestAborted)).For(Role.Support);
// Emails about screens that are offline.
edit.MapGet("/alerts", (ScreenAlerts alerts) => alerts.Status()).For(Role.Support);
edit.MapPut("/alerts", (AlertRequest request, ScreenAlerts alerts) => alerts.ChangeAsync(request, DateTimeOffset.UtcNow)).For(Role.Support);
edit.MapPost("/alerts/test", (ScreenAlerts alerts, HttpContext context) => alerts.TestAsync(DateTimeOffset.UtcNow, context.RequestAborted)).For(Role.Support);
// Restoring takes two steps: send the file to see what it would do, and then choose. Nothing changes in the first.
edit.MapPost("/restore", async (HttpContext context, BoardStore store) =>
{
    var limit = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
    if (limit is { IsReadOnly: false }) limit.MaxRequestBodySize = null;
    return await store.CheckBackupAsync(context.Request.Body, context.RequestAborted);
}).For(Role.Support);
edit.MapPost("/restore/undo", (BoardStore store) => store.UndoRestoreAsync()).For(Role.Support);
edit.MapPost("/restore/{id}", (string id, BoardStore store, bool replace = false) => store.RestoreAsync(id, replace)).For(Role.Support);
edit.MapPost("/deploy", async (DeployRequest request, BoardStore store) => Changed(await store.DeployAsync(request.Screens))).For(Role.Editor);
// What screens showed before, and the way back to it.
edit.MapGet("/earlier-deploys", (BoardStore store) => store.ListDeploysAsync()).For(Role.Editor);
edit.MapGet("/earlier-deploys/{screen}/{id}", async (string screen, string id, BoardStore store) => await store.GetEarlierDeployAsync(screen, id) is { } slides ? Results.Ok(slides) : Results.NotFound()).For(Role.Editor);
edit.MapPost("/earlier-deploys", async (GoBackRequest request, BoardStore store) => Changed(await store.GoBackAsync(request.Screens ?? []))).For(Role.Editor);

app.Run();

static string Address(HttpContext context) => context.Connection.RemoteIpAddress?.ToString() ?? "";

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
/// <param name="Tag">From the report that was looked at, so nobody approves something else than they saw.</param>
internal sealed record ApproveRequest(string Tag);
internal sealed record LicenseRequest(string Key);
internal sealed record OffRequest(bool Off);
internal sealed record PasswordRequest(string Before, string After);

internal sealed record WithoutLicense;

internal static class ForRole
{
    /// <summary>Lets this role and the ones above it use an action.</summary>
    public static RouteHandlerBuilder For(this RouteHandlerBuilder action, Role role) => action.WithMetadata(new Needs(role));

    /// <summary>What still works when the editor is blocked.</summary>
    public static RouteHandlerBuilder AlsoWithoutLicense(this RouteHandlerBuilder action) => action.WithMetadata(new WithoutLicense());
}

public partial class Program;
