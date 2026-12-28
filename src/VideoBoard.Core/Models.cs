namespace VideoBoard.Core;

/// <summary>An ordered set of slides that loops on a screen.</summary>
public sealed record Deck
{
    public const int CurrentSchemaVersion = 1;

    public int SchemaVersion { get; init; } = CurrentSchemaVersion;
    public string Name { get; init; } = "";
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
    public Transition Transition { get; init; } = new();
    public string? BackgroundColor { get; init; }
    public Gradient? BackgroundGradient { get; init; }
    public string? BackgroundMediaId { get; init; }

    /// <summary>Drawn in order, so later elements sit on top.</summary>
    public List<Element> Elements { get; init; } = [];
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

    /// <summary>Text for "text", or the encoded value for "qr".</summary>
    public string? Text { get; init; }

    /// <summary>
    /// For "text": pieces that each have their own look, such as an item name and its price on one line.
    /// Used instead of <see cref="Text"/>.
    /// </summary>
    public List<TextRun>? Runs { get; init; }

    /// <summary>Uploaded file for "image" and "video".</summary>
    public string? MediaId { get; init; }

    /// <summary>"contain", "cover" or "fill" for images and videos.</summary>
    public string? Fit { get; init; }

    /// <summary>Column headings for "table". Optional.</summary>
    public List<string>? Columns { get; init; }
    public List<List<string>>? Rows { get; init; }

    /// <summary>For "text": the item that {name}, {price} and so on in the text stand for.</summary>
    public string? ItemId { get; init; }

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
    public string? Size { get; init; }
    public string? Description { get; init; }

    /// <summary>The store's own fields, such as "Calories". See <see cref="ItemFields"/>.</summary>
    public Dictionary<string, string>? Fields { get; init; }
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
}

/// <param name="DurationMs">How long one round takes.</param>
public sealed record LoopAnimation(string Type, int DurationMs = 2000);

/// <summary>A piece of text. Anything left out comes from the element's style.</summary>
public sealed record TextRun
{
    public string Text { get; init; } = "";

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
    public string? Align { get; init; }
    public string? VerticalAlign { get; init; }
    public double? Padding { get; init; }
    public double? Radius { get; init; }
    public double? Opacity { get; init; }
}

public sealed record Screen
{
    public string Id { get; init; } = "";
    public string Name { get; init; } = "";
    public string? DeckId { get; init; }
}

/// <param name="Name">The name of the file as it was uploaded, if known.</param>
public sealed record MediaItem(string Id, string ContentType, long Size, string? Name = null);

/// <summary>An immutable snapshot of what a screen should play.</summary>
public sealed record Release
{
    public string Id { get; init; } = "";
    public int Version { get; init; }
    public string ScreenId { get; init; } = "";
    public DateTimeOffset CreatedAt { get; init; }
    public Deck Deck { get; init; } = new();

    /// <summary>
    /// The deck before item values were filled in, if it has any. Kept on the server, so prices can be
    /// updated on a screen without also publishing edits that aren't finished.
    /// </summary>
    public Deck? Source { get; init; }
    public List<MediaItem> Media { get; init; } = [];
}

/// <summary>What a player reports about itself.</summary>
public sealed record Heartbeat(string? ReleaseId, int? Version);
