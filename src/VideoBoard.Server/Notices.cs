using VideoBoard.Core;

namespace VideoBoard.Server;

/// <summary>
/// What a screen gets instead of its slides, or on top of them, because of the license. It's made as an ordinary release,
/// so players of every version show it without an update. They keep the files of their real slides meanwhile.
/// </summary>
public static class Notices
{
    public const string Off = "off", Removed = "removed", License = "license", Choose = "choose";

    /// <summary>Why this screen doesn't show its slides, or null if it does.</summary>
    public static string? Why(Screen screen, bool stopped, bool tooMany) => screen.Off == true ? Off : stopped ? License : tooMany ? Choose : null;

    public static Release Instead(string why, string screenId, string timeZone, Release? saved)
    {
        var (title, text) = why switch
        {
            Off => ("This screen is turned off", "Turn it on in the editor, under Deploy."),
            Removed => ("This screen was removed", "Add it again in the editor, under Deploy, or turn this TV off."),
            Choose => ("Too many screens for the license", "An owner can choose in the editor which screens stay on."),
            _ => ("The license isn't valid", "An owner can see in the editor what to do."),
        };
        return new Release
        {
            Id = $"notice-{why}",
            Version = saved?.Version ?? 1,
            ScreenId = screenId,
            TimeZone = timeZone,
            Deck = new Deck
            {
                Name = title,
                Slides = [new Slide
                {
                    Id = "notice",
                    BackgroundColor = "#111827",
                    Elements =
                    [
                        new Element { Id = "title", Type = "text", X = 5, Y = 35, W = 90, H = 15, Text = title, Style = new() { FontSize = 6, Color = "#e5e7eb", Align = "center", VerticalAlign = "bottom" } },
                        new Element { Id = "text", Type = "text", X = 5, Y = 52, W = 90, H = 15, Text = text, Style = new() { FontSize = 3, Color = "#9ca3af", Align = "center" } },
                    ],
                }],
            },
        };
    }

    /// <summary>The same slides, with a small line in the bottom right corner.</summary>
    public static Release WithBanner(Release release) => release with
    {
        // The start of the id stays, so the editor still sees that the screen is up to date. See SoldOut.IsSame.
        Id = release.Id + "-without-license",
        Deck = WithBanner(release.Deck),
        Decks = release.Decks?.ToDictionary(d => d.Key, d => WithBanner(d.Value)),
    };

    private static Deck WithBanner(Deck deck) => deck with
    {
        Slides = [.. deck.Slides.Select(s => s with { Elements = [.. s.Elements, new Element
        {
            Id = "license-banner", Type = "text", X = 60, Y = 94, W = 39, H = 5, Text = "Video board license not valid",
            Style = new() { FontSize = 2, Color = "#ffffff", BackgroundColor = "#000000b3", Align = "center", VerticalAlign = "middle", Radius = 0.6 },
        }] })],
    };
}
