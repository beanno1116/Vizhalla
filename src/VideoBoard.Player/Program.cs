using Microsoft.Extensions.Hosting.WindowsServices;
using Microsoft.Extensions.Options;
using VideoBoard.Core;
using VideoBoard.Player;

var builder = WebApplication.CreateBuilder(new WebApplicationOptions
{
    Args = args,
    ContentRootPath = WindowsServiceHelpers.IsWindowsService() ? AppContext.BaseDirectory : null,
});
builder.Services.AddWindowsService(o => o.ServiceName = "GLDS Video Board Player");
builder.Services.AddOptions<PlayerOptions>().BindConfiguration("Player")
    .Validate(o => Uri.TryCreate(o.ServerUrl, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https", "Player:ServerUrl must be an http or https address.")
    .Validate(o => Ids.IsValid(o.ScreenId), $"Player:ScreenId must be {Ids.Rule}.")
    .ValidateOnStart();
builder.Services.AddHttpClient("board", (services, client) =>
{
    client.BaseAddress = new Uri(services.GetRequiredService<IOptions<PlayerOptions>>().Value.ServerUrl.TrimEnd('/') + "/");
    client.Timeout = TimeSpan.FromSeconds(30);
    client.DefaultRequestHeaders.Add(ProductVersion.PlayerHeader, ProductVersion.Current);
});
builder.Services.AddSingleton(services => new ReleaseCache(
    BoardPaths.DataDirectory(services.GetRequiredService<IOptions<PlayerOptions>>().Value.DataDirectory, builder.Environment.ContentRootPath, "Player"),
    services.GetRequiredService<ILogger<ReleaseCache>>()));
builder.Services.AddSingleton<StoreClock>();
builder.Services.AddHostedService<SyncWorker>();

var app = builder.Build();
app.Logger.LogInformation("Video board player {Version}", ProductVersion.Current);

app.MapGet("/local/release", (ReleaseCache cache, StoreClock clock, IOptions<PlayerOptions> options, HttpContext context) =>
{
    context.Response.Headers.CacheControl = "no-store";
    context.Response.Headers["X-Clock-Ahead"] = clock.AheadMs.ToString(System.Globalization.CultureInfo.InvariantCulture);
    context.Response.Headers["X-Screen-Id"] = options.Value.ScreenId;
    context.Response.Headers[ProductVersion.PlayerHeader] = ProductVersion.Current;
    if (cache.Active is not { } release) return Results.NoContent();
    return context.Request.Query["have"] == release.Id ? Results.StatusCode(304) : Results.Bytes(release.Json, "application/json");
});
app.MapGet("/media/{id}", (string id, ReleaseCache cache) =>
{
    if (cache.MediaPath(id) is not { } path) return Results.NotFound();
    // Share delete access so an old file can be cleaned up while the browser has it open.
    var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
    return Results.Stream(stream, WebFiles.ContentType(id), enableRangeProcessing: true);
});

var files = new WebFiles(typeof(Program).Assembly);
app.MapGet("/{file=index.html}", (string file, HttpContext context) =>
{
    // Check for a newer page each time, so an upgraded player doesn't run an old one.
    context.Response.Headers.CacheControl = "no-cache";
    return files.Open(file) is { } stream ? Results.Stream(stream, WebFiles.ContentType(file)) : Results.NotFound();
});

app.Run();

public partial class Program;
