using System.Security.Cryptography;
using System.Text.Json;
using VideoBoard.Core;

namespace VideoBoard.Player;

/// <summary>
/// The player's own copy of what it plays. A release only becomes active once all of its media is
/// on disk and matches its hash, so the screen never shows a half-finished download.
/// </summary>
public sealed class ReleaseCache
{
    private readonly string _root;
    private readonly ILogger<ReleaseCache> _log;
    private volatile CachedRelease? _active;

    public ReleaseCache(string root, ILogger<ReleaseCache> log)
    {
        _root = root;
        _log = log;
        Directory.CreateDirectory(MediaFolder);
        _active = Load();
    }

    public CachedRelease? Active => _active;
    private string MediaFolder => Path.Combine(_root, "media");
    private string ActivePath => Path.Combine(_root, "active.json");

    public string? MediaPath(string id)
    {
        var path = Ids.IsValidMedia(id) ? Path.Combine(MediaFolder, id) : null;
        return File.Exists(path) ? path : null;
    }

    /// <param name="download">Opens the content of a media file by id.</param>
    public async Task ActivateAsync(byte[] json, Func<string, CancellationToken, Task<Stream>> download, CancellationToken ct)
    {
        var release = CachedRelease.Parse(json);
        foreach (var id in release.MediaIds)
            if (MediaPath(id) is null) await FetchAsync(id, download, ct);

        var previous = _active;
        await AtomicFile.WriteAsync(ActivePath, json, ct);
        _active = release;
        _log.LogInformation("Now playing version {Version}", release.Version);
        // Keep the previous release's files too: the page may still be showing it.
        RemoveUnused([.. release.MediaIds, .. previous?.MediaIds ?? []]);
    }

    private async Task FetchAsync(string id, Func<string, CancellationToken, Task<Stream>> download, CancellationToken ct)
    {
        if (!Ids.IsValidMedia(id)) throw new InvalidDataException($"'{id}' is not a valid media id.");
        var temp = Path.Combine(MediaFolder, $"{id}.part");
        try
        {
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            // Give up when nothing arrives for a while, however long the whole file takes.
            using var stall = CancellationTokenSource.CreateLinkedTokenSource(ct);
            stall.CancelAfter(TimeSpan.FromSeconds(30));
            await using (var source = await download(id, stall.Token))
            await using (var file = File.Create(temp))
            {
                var buffer = new byte[81920];
                int read;
                while ((read = await source.ReadAsync(buffer, stall.Token)) > 0)
                {
                    stall.CancelAfter(TimeSpan.FromSeconds(30));
                    hash.AppendData(buffer, 0, read);
                    await file.WriteAsync(buffer.AsMemory(0, read), ct);
                }
                file.Flush(flushToDisk: true);
            }
            if (Convert.ToHexStringLower(hash.GetHashAndReset()) != Path.GetFileNameWithoutExtension(id))
                throw new InvalidDataException($"The download of '{id}' was damaged.");
            File.Move(temp, Path.Combine(MediaFolder, id), overwrite: true);
        }
        finally
        {
            File.Delete(temp);
        }
    }

    private void RemoveUnused(HashSet<string> keep)
    {
        foreach (var file in Directory.GetFiles(MediaFolder).Where(f => !keep.Contains(Path.GetFileName(f))))
        {
            // On Windows a file still being played can't be deleted. It goes after a later deploy.
            try { File.Delete(file); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { _log.LogDebug(e, "Kept {File}", file); }
        }
    }

    private CachedRelease? Load()
    {
        try
        {
            return File.Exists(ActivePath) ? CachedRelease.Parse(File.ReadAllBytes(ActivePath)) : null;
        }
        catch (Exception e) when (e is JsonException or InvalidDataException or IOException)
        {
            _log.LogError(e, "The saved release can't be read. Waiting for the server.");
            return null;
        }
    }
}

/// <summary>A release as the server sent it. Only the fields the cache needs are read; the page gets the rest untouched.</summary>
public sealed record CachedRelease(string Id, int Version, string[] MediaIds, byte[] Json)
{
    public static CachedRelease Parse(byte[] json)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            var root = document.RootElement;
            return new CachedRelease(
                root.GetProperty("id").GetString()!,
                root.GetProperty("version").GetInt32(),
                [.. root.GetProperty("media").EnumerateArray().Select(m => m.GetProperty("id").GetString()!)],
                json);
        }
        catch (Exception e) when (e is KeyNotFoundException or InvalidOperationException)
        {
            throw new InvalidDataException("The release is missing required fields.", e);
        }
    }
}
