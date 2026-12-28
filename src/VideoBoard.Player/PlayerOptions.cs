namespace VideoBoard.Player;

public sealed class PlayerOptions
{
    public string ServerUrl { get; set; } = "";
    public string ScreenId { get; set; } = "";
    public double PollSeconds { get; set; } = 5;
    public string DataDirectory { get; set; } = "";
}
