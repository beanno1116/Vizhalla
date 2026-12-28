namespace VideoBoard.Player;

/// <summary>
/// Follows the board server's clock, so menus switch on time and on every screen at once. A Raspberry Pi can have
/// the wrong time after a power cut. When the server can't be reached, the computer's own clock is all there is.
/// </summary>
public sealed class StoreClock
{
    private long _aheadMs;

    /// <summary>How far the server's clock is ahead of this computer's, in milliseconds.</summary>
    public long AheadMs => Interlocked.Read(ref _aheadMs);

    /// <param name="serverTime">The Date of an answer, which is in whole seconds.</param>
    public void Set(DateTimeOffset? serverTime)
    {
        if (serverTime is not { } time) return;
        var ahead = (long)(time.AddMilliseconds(500) - DateTimeOffset.UtcNow).TotalMilliseconds;
        // Smaller differences come from the rounding and the network.
        Interlocked.Exchange(ref _aheadMs, Math.Abs(ahead) < 3000 ? 0 : ahead);
    }
}
