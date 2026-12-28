extern alias player;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using player::VideoBoard.Player;
using Xunit;

namespace VideoBoard.Tests;

public sealed class ReleaseCacheTests : IDisposable
{
    private readonly string _root = Directory.CreateTempSubdirectory("player-").FullName;
    public void Dispose() => Directory.Delete(_root, recursive: true);

    private ReleaseCache Open() => new(_root, NullLogger<ReleaseCache>.Instance);

    private static string IdOf(byte[] content) => $"{Convert.ToHexStringLower(SHA256.HashData(content))}.png";

    private static byte[] Json(int version, params string[] media) => JsonSerializer.SerializeToUtf8Bytes(
        new { id = $"r{version}", version, media = media.Select(id => new { id }) });

    private static Func<string, CancellationToken, Task<Stream>> Serves(byte[] content) => (_, _) => Task.FromResult<Stream>(new MemoryStream(content));

    [Fact]
    public async Task Survives_a_restart()
    {
        byte[] file = [1, 2, 3];
        await Open().ActivateAsync(Json(1, IdOf(file)), Serves(file), default);
        var reopened = Open();
        Assert.Equal(1, reopened.Active!.Version);
        Assert.NotNull(reopened.MediaPath(IdOf(file)));
    }

    [Fact]
    public async Task A_damaged_download_leaves_the_old_release_playing()
    {
        var cache = Open();
        await cache.ActivateAsync(Json(1), Serves([]), default);
        await Assert.ThrowsAsync<InvalidDataException>(() => cache.ActivateAsync(Json(2, IdOf([1, 2, 3])), Serves([9]), default));
        Assert.Equal(1, cache.Active!.Version);
        Assert.Equal(1, Open().Active!.Version);
        Assert.Empty(Directory.GetFiles(Path.Combine(_root, "media")));
    }

    [Fact]
    public async Task Old_media_goes_once_two_releases_no_longer_use_it()
    {
        byte[] file = [1, 2, 3];
        var cache = Open();
        await cache.ActivateAsync(Json(1, IdOf(file)), Serves(file), default);
        await cache.ActivateAsync(Json(2), Serves([]), default);
        Assert.NotNull(cache.MediaPath(IdOf(file)));
        await cache.ActivateAsync(Json(3), Serves([]), default);
        Assert.Null(cache.MediaPath(IdOf(file)));
    }

    [Fact]
    public void A_corrupt_saved_release_is_ignored()
    {
        File.WriteAllText(Path.Combine(_root, "active.json"), "{ not json");
        Assert.Null(Open().Active);
    }
}
