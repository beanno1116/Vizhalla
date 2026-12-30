using System.Collections.Concurrent;

namespace VideoBoard.Server;

/// <param name="Version">Of the slides it plays.</param>
/// <param name="PlayerVersion">Of the program itself. Null for players from before they told.</param>
public sealed record PlayerStatus(DateTimeOffset LastSeen, string? ReleaseId, int? Version, string? PlayerVersion)
{
    public bool IsOnline(DateTimeOffset now) => now - LastSeen < TimeSpan.FromSeconds(30);
}

/// <summary>What the players told since the board server started, by the id of their screen.</summary>
public sealed class Players
{
    public ConcurrentDictionary<string, PlayerStatus> Status { get; } = new();
    /// <summary>When a player last got new slides. It says nothing while it downloads their videos, which can take long.</summary>
    public ConcurrentDictionary<string, DateTimeOffset> Fetched { get; } = new();

    public void Forget(string id)
    {
        Status.TryRemove(id, out _);
        Fetched.TryRemove(id, out _);
    }
}
