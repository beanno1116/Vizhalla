namespace VideoBoard.Core;

/// <summary>
/// Players from before there were prices like 3 for 5.00 refuse a release that has them. They get one without, so they show the
/// price of one, as they always did.
/// </summary>
public static class Deals
{
    private static readonly Version FirstPlayer = new(1, 2, 0);
    private const string Suffix = "-without-deals";

    /// <param name="playerVersion">Null for players from before they told.</param>
    public static Release For(Release release, string? playerVersion)
    {
        if (Version.TryParse(playerVersion, out var version) && version >= FirstPlayer) return release;
        static bool InDeck(Deck? deck) => deck?.Slides.Exists(s => s.Elements.Exists(e => e.Style.Deal is not null)) == true;
        if (release.Items?.Exists(i => (i.Deal ?? i.SaleDeal) is not null) != true && !InDeck(release.Deck) && release.Decks?.Values.Any(InDeck) != true) return release;
        return release with
        {
            // Another id, so a player gets the whole release once it's updated.
            Id = release.Id + Suffix,
            Items = release.Items?.Select(i => i with { Deal = null, SaleDeal = null }).ToList(),
            Deck = Without(release.Deck),
            Decks = release.Decks?.ToDictionary(d => d.Key, d => Without(d.Value)),
        };
    }

    private static Deck Without(Deck deck) =>
        deck with { Slides = [.. deck.Slides.Select(s => s with { Elements = [.. s.Elements.Select(e => e.Style.Deal is null ? e : e with { Style = e.Style with { Deal = null } })] })] };
}
