namespace VideoBoard.Core;

/// <summary>An ordered set of slides that loops on a screen.</summary>
public sealed record Deck
{
    public const int CurrentSchemaVersion = 1;

    public int SchemaVersion { get; init; } = CurrentSchemaVersion;
    public string Name { get; init; } = "";

    /// <summary>The shape of the screens it's made for: "9:16" for upright ones, or "4:3". Wide, 16:9, if left out. Only the editor uses it: a screen always fills itself.</summary>
    public string? ScreenShape { get; init; }
    public List<Slide> Slides { get; init; } = [];

    /// <summary>Uploaded fonts the slides use. Styles refer to them by <see cref="DeckFont.Family"/>.</summary>
    public List<DeckFont> Fonts { get; init; } = [];
}

public sealed record DeckFont(string Family, string Name, string MediaId);

public sealed record Slide
{
    public string Id { get; init; } = "";
    public string? Name { get; init; }
    public double DurationSeconds { get; init; } = 10;

    /// <summary>When the slide shows. Always, if left out.</summary>
    public When? When { get; init; }

    /// <summary>Skips the slide while there is no special.</summary>
    public bool? NeedsSpecial { get; init; }
    public Transition Transition { get; init; } = new();
    public string? BackgroundColor { get; init; }
    public Gradient? BackgroundGradient { get; init; }
    public string? BackgroundMediaId { get; init; }

    /// <summary>Drawn in order, so later elements sit on top.</summary>
    public List<Element> Elements { get; init; } = [];
}

/// <summary>
/// Limits on when something shows, in the store's time. Anything left out is no limit. The players apply them, in schedule.js.
/// A time range past midnight, such as 22:00 to 02:00, belongs to the day it starts on.
/// </summary>
public sealed record When
{
    /// <summary>"mon" to "sun".</summary>
    public List<string>? Days { get; init; }
    public string? From { get; init; }
    public string? To { get; init; }
    public string? StartDate { get; init; }

    /// <summary>The last day, that day included.</summary>
    public string? EndDate { get; init; }
}

/// <param name="Angle">Direction in degrees: 180 runs from top to bottom, 90 from left to right.</param>
public sealed record Gradient(string From, string To, double Angle = 180);

/// <summary>How a slide enters the screen.</summary>
public sealed record Transition
{
    public string Type { get; init; } = "fade";
    public int DurationMs { get; init; } = 600;
}

/// <summary>
/// One item on a slide. X, Y, W and H are percentages of the screen, so a slide adapts to any resolution.
/// Font size, padding and corner radius are percentages of the screen's shorter side.
/// </summary>
public sealed record Element
{
    public string Id { get; init; } = "";
    public string Type { get; init; } = "";
    public double X { get; init; }
    public double Y { get; init; }
    public double W { get; init; }
    public double H { get; init; }

    /// <summary>Items on a slide with the same group move together in the editor. Screens ignore it.</summary>
    public string? Group { get; init; }

    /// <summary>Text for "text", or the encoded value for "qr".</summary>
    public string? Text { get; init; }

    /// <summary>
    /// For "text": pieces that each have their own look, such as an item name and its price on one line.
    /// Used instead of <see cref="Text"/>.
    /// </summary>
    public List<TextRun>? Runs { get; init; }

    /// <summary>Uploaded file for "image" and "video". An image linked to an item or a special shows that item's picture instead.</summary>
    public string? MediaId { get; init; }

    /// <summary>"contain", "cover" or "fill" for images and videos.</summary>
    public string? Fit { get; init; }

    /// <summary>For "shape": which one, such as "star". A shape can also have text, like a "text" element.</summary>
    public string? Shape { get; init; }

    /// <summary>For shapes such as a star: how many points or sides.</summary>
    public int? Points { get; init; }

    /// <summary>For shapes such as a star or an arrow: how deep the points are cut, or how long the head is, in percent.</summary>
    public double? Depth { get; init; }

    /// <summary>Column headings for "table". Optional.</summary>
    public List<string>? Columns { get; init; }
    public List<List<string>>? Rows { get; init; }

    /// <summary>For "text" and "shape": the item that {name}, {price} and so on in the text stand for. For "image": the item whose picture it shows.</summary>
    public string? ItemId { get; init; }

    /// <summary>For "text", "shape" and "image": like <see cref="ItemId"/>, but for whatever is the special at that moment. Hidden without one.</summary>
    public bool? Special { get; init; }

    /// <summary>With <see cref="Special"/>: only specials of this kind, such as "Dessert". All of them, if left out.</summary>
    public string? SpecialKind { get; init; }

    /// <summary>For "table": fills the rows with a category of items. Used instead of <see cref="Rows"/>.</summary>
    public ItemSource? ItemsFrom { get; init; }

    public ElementStyle Style { get; init; } = new();
    public ElementAnimation? Animation { get; init; }
}

/// <summary>Something the store sells. Slides link to it, so its price only has to be changed here.</summary>
public sealed record Item
{
    /// <summary>A UPC or the store's own code. Text, because UPCs can start with zeros.</summary>
    public string Id { get; init; } = "";
    public string Name { get; init; } = "";
    public string? Category { get; init; }
    public decimal? Price { get; init; }
    public decimal? SalePrice { get; init; }

    /// <summary>For a price like 3 for 5.00. <see cref="Price"/> is then the price of one, for slides that show that and to compare.</summary>
    public Deal? Deal { get; init; }

    /// <summary>The same for <see cref="SalePrice"/>.</summary>
    public Deal? SaleDeal { get; init; }

    /// <summary>The first and last day of the sale. Without dates, the sale price is only used for specials.</summary>
    public string? SaleStart { get; init; }
    public string? SaleEnd { get; init; }
    public string? Size { get; init; }
    public string? Description { get; init; }

    /// <summary>An uploaded picture. Slides that show the item's picture get it from here.</summary>
    public string? MediaId { get; init; }

    /// <summary>Sold out for now. Only the switch in the item list changes it: saving an item or importing a file leaves it as it is.</summary>
    public bool? SoldOut { get; init; }

    /// <summary>The store's own fields, such as "Calories". See <see cref="ItemFields"/>.</summary>
    public Dictionary<string, string>? Fields { get; init; }
}

/// <summary>A price for more than one, such as 3 for 5.00.</summary>
public sealed record Deal(int Quantity, decimal Price)
{
    /// <summary>The price of one, rounded up like a register does.</summary>
    public decimal Each() => decimal.Ceiling(Price / Quantity * 100) / 100;
}

/// <summary>An item with a lower price at certain times, such as every Tuesday from 11 to 2.</summary>
public sealed record Special
{
    public string Id { get; init; } = "";
    public string ItemId { get; init; } = "";

    /// <summary>What it's a special of, such as "Lunch" or "Dessert", so slides can show one kind.</summary>
    public string? Kind { get; init; }

    /// <summary>The item's sale price, if left out.</summary>
    public decimal? Price { get; init; }
    public When When { get; init; } = new();
}

/// <param name="Cells">What goes in each column, such as "{name}" and "${price}".</param>
/// <param name="Sort">"name" or "price".</param>
public sealed record ItemSource(string Category, List<string> Cells, string Sort = "name");

public sealed record ElementAnimation
{
    /// <summary>Plays once, after the slide's own transition.</summary>
    public EnterAnimation? Enter { get; init; }

    /// <summary>Repeats for as long as the slide shows, starting when <see cref="Enter"/> is done.</summary>
    public LoopAnimation? Loop { get; init; }
}

public sealed record EnterAnimation
{
    public string Type { get; init; } = "fade";
    public int DurationMs { get; init; } = 600;
    public int DelayMs { get; init; }

    /// <summary>For "text" and "shape": brings the letters in one by one, this long after each other. All at once, if left out.</summary>
    public int? LetterDelayMs { get; init; }

    /// <summary>With <see cref="LetterDelayMs"/>: "right-to-left" starts with the last letter. The first letter comes first, if left out.</summary>
    public string? LetterOrder { get; init; }
}

/// <param name="DurationMs">How long one round takes.</param>
public sealed record LoopAnimation(string Type, int DurationMs = 2000);

/// <summary>A piece of text. Anything left out comes from the element's style.</summary>
public sealed record TextRun
{
    public string Text { get; init; } = "";

    /// <summary>Starts below the pieces before it, such as a description under a name and price.</summary>
    public bool? NewLine { get; init; }

    /// <summary>Animates just this piece, such as a pulsing price. Starts once the item has appeared.</summary>
    public LoopAnimation? Loop { get; init; }
    public string? Color { get; init; }
    public string? FontFamily { get; init; }
    public double? FontSize { get; init; }
    public int? FontWeight { get; init; }
}

public sealed record ElementStyle
{
    public string? Color { get; init; }
    public string? BackgroundColor { get; init; }
    public string? FontFamily { get; init; }
    public double? FontSize { get; init; }
    public int? FontWeight { get; init; }

    /// <summary>Neon glow around the letters, in this color.</summary>
    public string? Glow { get; init; }

    /// <summary>Draws only the edges of the letters.</summary>
    public bool? Outline { get; init; }

    /// <summary>A shadow behind the letters.</summary>
    public TextShadow? TextShadow { get; init; }

    /// <summary>For "text" and "shape": letters that blend two colors, instead of <see cref="Color"/>. Not with <see cref="Outline"/>.</summary>
    public Gradient? Gradient { get; init; }

    /// <summary>For "text" and "shape": makes the letters look pressed in, this deep in percent of the letter size. Not with <see cref="Outline"/>.</summary>
    public double? Inset { get; init; }
    public string? Align { get; init; }

    /// <summary>For "text" with runs: puts the last piece of each line at the right edge, so names and prices line up.</summary>
    public bool? Spread { get; init; }
    public string? VerticalAlign { get; init; }
    public double? Padding { get; init; }
    public double? Radius { get; init; }
    public double? Opacity { get; init; }

    /// <summary>For "text" without runs: "bullet" or "number" makes every line an entry in a list.</summary>
    public string? List { get; init; }

    /// <summary>For "text": "left" shows a picture beside the text, centered on it. It's the linked item's, or else the element's own <see cref="Element.MediaId"/>.</summary>
    public string? Picture { get; init; }

    /// <summary>The width of that picture, as a percentage of the screen's shorter side.</summary>
    public double? PictureSize { get; init; }

    /// <summary>"only" shows just the sale price during a sale, without the regular one crossed out.</summary>
    public string? Sale { get; init; }

    /// <summary>"each" shows the price of one for items with a price like 3 for 5.00. The deal shows, if left out.</summary>
    public string? Deal { get; init; }

    /// <summary>For "shape": the line around it. Its width is a percentage of the screen's shorter side.</summary>
    public string? BorderColor { get; init; }
    public double? BorderWidth { get; init; }

    /// <summary>For "shape": degrees clockwise.</summary>
    public double? Rotate { get; init; }

    /// <summary>For "section": a shadow behind the box.</summary>
    public BoxShadow? BoxShadow { get; init; }
}

/// <summary>Distance and blur are percentages of the letter size. The angle is clockwise from straight up, so 135 is to the bottom right.</summary>
public sealed record TextShadow
{
    public string Color { get; init; } = "#000000";
    public double Distance { get; init; } = 6;
    public double Angle { get; init; } = 135;
    public double Blur { get; init; } = 6;
}

/// <summary>Like <see cref="TextShadow"/>, but distance and blur are percentages of the screen's shorter side.</summary>
public sealed record BoxShadow
{
    public string Color { get; init; } = "#000000";
    public double Distance { get; init; } = 1;
    public double Angle { get; init; } = 135;
    public double Blur { get; init; } = 2;
}

public sealed record Screen
{
    public string Id { get; init; } = "";
    public string Name { get; init; } = "";

    /// <summary>What shows whenever nothing in <see cref="Schedule"/> does.</summary>
    public string? DeckId { get; init; }

    /// <summary>Other decks at certain times. The first that applies shows, and ones with dates go before ones without.</summary>
    public List<ScheduledDeck>? Schedule { get; init; }

    /// <summary>Shows no slides, and doesn't count for the license. Everything else about it is kept.</summary>
    public bool? Off { get; init; }

    public IEnumerable<string> DeckIds() => new[] { DeckId }.Concat(Schedule?.Select(s => s.DeckId) ?? []).OfType<string>().Distinct();
}

public sealed record ScheduledDeck(string DeckId, When When);

/// <param name="Name">The name of the file as it was uploaded, if known.</param>
public sealed record MediaItem(string Id, string ContentType, long Size, string? Name = null);

/// <summary>An immutable snapshot of what a screen should play.</summary>
public sealed record Release
{
    public string Id { get; init; } = "";
    public int Version { get; init; }
    public string ScreenId { get; init; } = "";
    public DateTimeOffset CreatedAt { get; init; }

    /// <summary>The usual deck with item values filled in, for players from before there were schedules.</summary>
    public Deck Deck { get; init; } = new();

    /// <summary>Only in releases from before there were schedules: the deck before item values were filled in.</summary>
    public Deck? Source { get; init; }

    /// <summary>Every deck the screen may need, by id, with its links to items.</summary>
    public Dictionary<string, Deck>? Decks { get; init; }
    public string? DeckId { get; init; }
    public List<ScheduledDeck>? Schedule { get; init; }

    /// <summary>The items those decks use, as they were when deployed. Prices can so be updated without publishing unfinished edits.</summary>
    public List<Item>? Items { get; init; }

    /// <summary>The specials that matter to this screen, so its prices change on time by themselves.</summary>
    public List<Special>? Specials { get; init; }

    /// <summary>"hide" leaves out items that are sold out. They show as sold out, if left out.</summary>
    public string? SoldOut { get; init; }

    /// <summary>The names of all custom fields in the store, so a player can tell that an item lacks one.</summary>
    public List<string>? ItemFields { get; init; }

    /// <summary>The store's time zone, such as "America/New_York".</summary>
    public string? TimeZone { get; init; }
    public List<MediaItem> Media { get; init; } = [];
}

/// <summary>What a player reports about itself.</summary>
public sealed record Heartbeat(string? ReleaseId, int? Version);
