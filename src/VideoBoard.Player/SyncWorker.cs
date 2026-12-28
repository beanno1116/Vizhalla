using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Options;
using VideoBoard.Core;

namespace VideoBoard.Player;

/// <summary>Checks the board server for new releases. When it can't be reached, the saved release keeps playing.</summary>
public sealed class SyncWorker(ReleaseCache cache, StoreClock clock, IHttpClientFactory clients, IOptions<PlayerOptions> options, ILogger<SyncWorker> log) : BackgroundService
{
    private string? _lastProblem;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await SyncAsync(stoppingToken);
                Report(null);
            }
            catch (Exception e) when (!stoppingToken.IsCancellationRequested &&
                e is HttpRequestException or OperationCanceledException or IOException or InvalidDataException or JsonException or UnauthorizedAccessException)
            {
                Report(e.Message);
            }
            await Task.Delay(TimeSpan.FromSeconds(Math.Max(0.2, options.Value.PollSeconds)), stoppingToken).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
        }
    }

    private async Task SyncAsync(CancellationToken ct)
    {
        using var client = clients.CreateClient("board");
        var screen = $"api/screens/{Uri.EscapeDataString(options.Value.ScreenId)}";

        using var request = new HttpRequestMessage(HttpMethod.Get, $"{screen}/release");
        if (cache.Active is { } active) request.Headers.TryAddWithoutValidation("If-None-Match", $"\"{active.Id}\"");
        using var response = await client.SendAsync(request, ct);
        clock.Set(response.Headers.Date);

        if (response.StatusCode == HttpStatusCode.OK)
        {
            await cache.ActivateAsync(await response.Content.ReadAsByteArrayAsync(ct), (id, token) => client.GetStreamAsync($"media/{id}", token), ct);
        }
        // 404 means nothing has been deployed here yet. Anything already saved keeps playing.
        else if (response.StatusCode is not (HttpStatusCode.NotModified or HttpStatusCode.NotFound))
        {
            response.EnsureSuccessStatusCode();
        }

        using var beat = await client.PostAsJsonAsync($"{screen}/heartbeat", new Heartbeat(cache.Active?.Id, cache.Active?.Version), ct);
    }

    // Logs a problem once, not on every poll.
    private void Report(string? problem)
    {
        if (problem == _lastProblem) return;
        if (problem is null) log.LogInformation("Connected to the board server");
        else log.LogWarning("Can't sync with the board server: {Problem}", problem);
        _lastProblem = problem;
    }
}
