namespace VideoBoard.Core;

/// <param name="Show">What screens do with items that are sold out: "mark" or "hide".</param>
public sealed record SoldOutSettings(string Show = SoldOutSettings.Mark)
{
    public const string Mark = "mark";
    public const string Hide = "hide";
}

/// <summary>
/// Players mark or hide what is sold out by themselves, in fill.js and program.js. Ones from before they could
/// would show it as if nothing happened, so they get a release without it.
/// </summary>
public static class SoldOut
{
    private static readonly Version FirstPlayer = new(1, 1, 0);
    private const string Suffix = "-without-sold-out";

    /// <param name="playerVersion">Null for players from before they told.</param>
    public static Release For(Release release, string? playerVersion)
    {
        var knows = Version.TryParse(playerVersion, out var version) && version >= FirstPlayer;
        return knows || release.Items?.Exists(i => i.SoldOut == true) != true ? release : Without(release);
    }

    /// <summary>True if this is the id of the release, or of what an older player got instead.</summary>
    public static bool IsSame(string? playing, Release release) => playing == release.Id || playing?.StartsWith(release.Id + "-without-", StringComparison.Ordinal) == true;

    private static Release Without(Release release)
    {
        var gone = release.Items!.Where(i => i.SoldOut == true).Select(i => i.Id).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var items = release.Items!.Where(i => !gone.Contains(i.Id)).ToList();
        var decks = release.Decks?.ToDictionary(d => d.Key, d => Without(d.Value, items, gone));
        return release with
        {
            // Another id, so a player gets the whole release once it's updated.
            Id = release.Id + Suffix,
            Items = items,
            Specials = release.Specials?.Where(s => !gone.Contains(s.ItemId)).ToList(),
            Decks = decks,
            Deck = release.DeckId is not null && decks?.GetValueOrDefault(release.DeckId) is { } usual ? ItemFiller.Fill(usual, items, [], release.ItemFields) : release.Deck,
        };
    }

    private static Deck Without(Deck deck, List<Item> items, HashSet<string> gone)
    {
        bool IsGone(Element e) => e.ItemId is not null && gone.Contains(e.ItemId);
        // A slide with nothing left but its heading. One that shows specials depends on the time, so it stays.
        bool IsEmpty(Slide slide)
        {
            var links = slide.Elements.Where(e => e.ItemId is not null || e.ItemsFrom is not null || e.Special == true).ToList();
            return links.Count > 0 && links.TrueForAll(e => IsGone(e) || e.ItemsFrom is { } source && !items.Exists(i => string.Equals(i.Category, source.Category, StringComparison.OrdinalIgnoreCase)));
        }
        var left = deck.Slides.Where(s => !IsEmpty(s)).ToList();
        // Better than an empty screen.
        if (left.Count == 0) left = deck.Slides;
        return deck with { Slides = [.. left.Select(s => s with { Elements = [.. s.Elements.Where(e => !IsGone(e))] })] };
    }
}
