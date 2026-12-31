using System.Globalization;

namespace VideoBoard.Core;

public static class DeckValidator
{
    public static readonly string[] ElementTypes = ["text", "image", "video", "table", "qr", "section", "shape"];
    // The drawings are in shapes.js.
    private static readonly string[] Shapes = ["square", "circle", "triangle", "diamond", "polygon", "star", "burst", "heart", "tag", "arrow", "bubble", "ribbon"];
    private static readonly string[] Days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
    private static readonly string[] Lists = ["bullet", "number"];
    public static readonly string[] TransitionTypes = ["none", "fade", "slide-left", "slide-up", "zoom"];
    public static readonly string[] EnterTypes = ["fade", "from-left", "from-right", "from-top", "from-bottom", "zoom", "bounce", "wipe", "spin"];
    public static readonly string[] LoopTypes = ["pulse", "float", "sway", "flicker", "blink", "shake", "spin"];
    private static readonly string[] ScreenShapes = ["16:9", "9:16", "4:3"];
    private static readonly string[] ItemSorts = ["name", "price"];
    private static readonly string[] Fits = ["contain", "cover", "fill"];
    private static readonly string[] Aligns = ["left", "center", "right"];
    private static readonly string[] VerticalAligns = ["top", "middle", "bottom"];

    /// <summary>Returns every problem found, or an empty list when the deck is valid.</summary>
    public static List<string> Validate(Deck deck)
    {
        var errors = new List<string>();
        if (deck.SchemaVersion != Deck.CurrentSchemaVersion)
            errors.Add($"schemaVersion {deck.SchemaVersion} is not supported; expected {Deck.CurrentSchemaVersion}.");

        if (deck.ScreenShape is not null && !ScreenShapes.Contains(deck.ScreenShape)) errors.Add($"screenShape must be one of {string.Join(", ", ScreenShapes)}.");

        AddDuplicateIds(errors, "slide", deck.Slides.Select(s => s.Id));

        AddDuplicateIds(errors, "font", deck.Fonts.Select(f => f.Family));
        foreach (var font in deck.Fonts)
        {
            if (!Ids.IsValid(font.Family)) errors.Add($"Font '{font.Name}': family must be {Ids.Rule}.");
            if (!Ids.IsValidFont(font.MediaId)) errors.Add($"Font '{font.Name}': mediaId must be an uploaded font.");
        }

        foreach (var slide in deck.Slides)
        {
            var at = $"Slide '{slide.Id}'";
            if (!Ids.IsValid(slide.Id)) errors.Add($"{at}: id must be {Ids.Rule}.");
            if (!(slide.DurationSeconds is >= 1 and <= 86400)) errors.Add($"{at}: durationSeconds must be from 1 to 86400.");
            if (!TransitionTypes.Contains(slide.Transition.Type)) errors.Add($"{at}: transition type must be one of {string.Join(", ", TransitionTypes)}.");
            if (slide.Transition.DurationMs < 0 || slide.Transition.DurationMs > 10000 || slide.Transition.DurationMs > slide.DurationSeconds * 1000)
                errors.Add($"{at}: transition durationMs must be from 0 to 10000 and no longer than the slide.");

            if (slide.When is not null) errors.AddRange(Validate(slide.When).Select(e => $"{at}: {e}"));

            AddDuplicateIds(errors, $"{at}: element", slide.Elements.Select(e => e.Id));
            foreach (var element in slide.Elements)
                ValidateElement(errors, $"{at}, element '{element.Id}'", element);
        }
        return errors;
    }

    public static List<string> Validate(When when)
    {
        var errors = new List<string>();
        foreach (var day in when.Days ?? []) if (!Days.Contains(day)) errors.Add($"days must be from {string.Join(", ", Days)}.");
        foreach (var time in new[] { when.From, when.To }.OfType<string>())
            if (!TimeOnly.TryParseExact(time, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)) errors.Add($"'{time}' isn't a time. Write it like 18:30.");
        foreach (var date in new[] { when.StartDate, when.EndDate }.OfType<string>())
            if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)) errors.Add($"'{date}' isn't a date. Write it like 2026-12-31.");
        if (errors.Count == 0 && when is { StartDate: { } start, EndDate: { } end } && string.CompareOrdinal(end, start) < 0) errors.Add("the last day is before the first day.");
        return errors;
    }

    public static IEnumerable<string> MediaIds(Deck deck) =>
        deck.Slides
            .SelectMany(s => s.Elements.Select(e => e.MediaId).Append(s.BackgroundMediaId))
            .Concat(deck.Fonts.Select(f => f.MediaId))
            .OfType<string>()
            .Distinct();

    private static void ValidateElement(List<string> errors, string at, Element e)
    {
        if (!Ids.IsValid(e.Id)) errors.Add($"{at}: id must be {Ids.Rule}.");
        if (e.Group is not null && !Ids.IsValid(e.Group)) errors.Add($"{at}: group must be {Ids.Rule}.");
        // Elements may hang off the edge, but not be placed far outside the screen.
        if (!(Within(e.X, -100, 200) && Within(e.Y, -100, 200))) errors.Add($"{at}: x and y must be from -100 to 200.");
        if (!(e.W > 0 && e.W <= 300 && e.H > 0 && e.H <= 300)) errors.Add($"{at}: w and h must be above 0 and at most 300.");

        switch (e.Type)
        {
            case "text" or "shape" when e.Runs is { Count: > 0 } && e.Text is not null:
                errors.Add($"{at}: use either text or runs, not both.");
                break;
            case "text" when e.Runs is { Count: > 0 }:
                break;
            case "text" or "qr" when string.IsNullOrEmpty(e.Text):
                errors.Add($"{at}: {e.Type} needs text.");
                break;
            // Byte capacity of the largest QR code at medium error correction.
            case "qr" when System.Text.Encoding.UTF8.GetByteCount(e.Text!) > 2331:
                errors.Add($"{at}: text is too long for a QR code.");
                break;
            case "shape" when e.Shape is null || !Shapes.Contains(e.Shape):
                errors.Add($"{at}: shape must be one of {string.Join(", ", Shapes)}.");
                break;
            case "image" when e.ItemId is not null || e.Special == true:
                if (e.MediaId is not null) errors.Add($"{at}: use either mediaId or a link to an item, not both.");
                break;
            case "image" or "video" when e.MediaId is null:
                errors.Add($"{at}: {e.Type} needs mediaId.");
                break;
            case "table" when e.Rows is null && e.ItemsFrom is null:
                errors.Add($"{at}: table needs rows.");
                break;
            case "table" when e.Rows is not null && e.ItemsFrom is not null:
                errors.Add($"{at}: use either rows or itemsFrom, not both.");
                break;
            default:
                if (!ElementTypes.Contains(e.Type)) errors.Add($"{at}: type must be one of {string.Join(", ", ElementTypes)}.");
                break;
        }

        if (e.ItemId is not null && e.Type is not ("text" or "shape" or "image")) errors.Add($"{at}: only text, shapes and images can have an itemId.");
        if (e.ItemId is not null && !Ids.IsValidItem(e.ItemId)) errors.Add($"{at}: itemId must be {Ids.ItemRule}.");
        if (e.Special == true && (e.Type is not ("text" or "shape" or "image") || e.ItemId is not null)) errors.Add($"{at}: special is for text, shapes and images without an itemId.");
        if (e.SpecialKind is not null && e.Special != true) errors.Add($"{at}: specialKind needs special.");
        if (e.ItemsFrom is { } source)
        {
            if (e.Type != "table") errors.Add($"{at}: only a table can have itemsFrom.");
            if (string.IsNullOrWhiteSpace(source.Category)) errors.Add($"{at}: itemsFrom needs a category.");
            if (source.Cells.Count == 0) errors.Add($"{at}: itemsFrom needs cells.");
            OneOf(errors, at, "itemsFrom sort", source.Sort, ItemSorts);
        }
        OneOf(errors, at, "fit", e.Fit, Fits);
        OneOf(errors, at, "list", e.Style.List, Lists);
        OneOf(errors, at, "sale", e.Style.Sale, ["only"]);
        OneOf(errors, at, "deal", e.Style.Deal, ["each"]);
        OneOf(errors, at, "picture", e.Style.Picture, ["left"]);
        if (e.Style.Picture is not null && e.Type != "text") errors.Add($"{at}: only text can have a picture beside it.");
        if (e.Style.PictureSize is { } width && !Within(width, 1, 100)) errors.Add($"{at}: pictureSize must be from 1 to 100.");
        if (e.Points is < 3 or > 60) errors.Add($"{at}: points must be from 3 to 60.");
        if (e.Depth is { } depth && !Within(depth, 1, 95)) errors.Add($"{at}: depth must be from 1 to 95.");
        if (e.Style.BorderWidth is { } border && !Within(border, 0, 20)) errors.Add($"{at}: borderWidth must be from 0 to 20.");
        if (e.Style.Rotate is { } turn && !Within(turn, -360, 360)) errors.Add($"{at}: rotate must be from -360 to 360.");
        if (e.Style.TextShadow is { } shadow)
        {
            if (!Within(shadow.Distance, 0, 100)) errors.Add($"{at}: textShadow distance must be from 0 to 100.");
            if (!Within(shadow.Blur, 0, 100)) errors.Add($"{at}: textShadow blur must be from 0 to 100.");
            if (!Within(shadow.Angle, 0, 360)) errors.Add($"{at}: textShadow angle must be from 0 to 360.");
        }
        if (e.Style.BoxShadow is { } behind)
        {
            if (e.Type != "section") errors.Add($"{at}: only a section can have a boxShadow.");
            if (!Within(behind.Distance, 0, 20)) errors.Add($"{at}: boxShadow distance must be from 0 to 20.");
            if (!Within(behind.Blur, 0, 20)) errors.Add($"{at}: boxShadow blur must be from 0 to 20.");
            if (!Within(behind.Angle, 0, 360)) errors.Add($"{at}: boxShadow angle must be from 0 to 360.");
        }
        if (e.Style.Inset is { } inset && !Within(inset, 1, 20)) errors.Add($"{at}: inset must be from 1 to 20.");
        OneOf(errors, at, "align", e.Style.Align, Aligns);
        OneOf(errors, at, "verticalAlign", e.Style.VerticalAlign, VerticalAligns);
        foreach (var size in (e.Runs ?? []).Select(r => r.FontSize).Append(e.Style.FontSize))
            if (size is not null && !(size is > 0 and <= 100)) errors.Add($"{at}: fontSize must be above 0 and at most 100.");
        if (e.Animation?.Enter is { } enter)
        {
            OneOf(errors, at, "enter animation type", enter.Type, EnterTypes);
            if (enter.DurationMs is < 0 or > 10000) errors.Add($"{at}: enter animation durationMs must be from 0 to 10000.");
            if (enter.DelayMs is < 0 or > 600000) errors.Add($"{at}: enter animation delayMs must be from 0 to 600000.");
            if (enter.LetterDelayMs is < 0 or > 5000) errors.Add($"{at}: enter animation letterDelayMs must be from 0 to 5000.");
            OneOf(errors, at, "enter animation letterOrder", enter.LetterOrder, ["left-to-right", "right-to-left"]);
            if (enter.LetterOrder is not null && enter.LetterDelayMs is null) errors.Add($"{at}: letterOrder needs letterDelayMs.");
            if (enter.LetterDelayMs is not null && e.Type is not ("text" or "shape")) errors.Add($"{at}: only text and shapes can have letterDelayMs.");
        }
        foreach (var loop in (e.Runs ?? []).Select(r => r.Loop).Append(e.Animation?.Loop).OfType<LoopAnimation>())
        {
            OneOf(errors, at, "loop animation type", loop.Type, LoopTypes);
            if (loop.DurationMs is < 200 or > 60000) errors.Add($"{at}: loop animation durationMs must be from 200 to 60000.");
        }
        if (e.Style.Opacity is { } opacity && !Within(opacity, 0, 1)) errors.Add($"{at}: opacity must be from 0 to 1.");
    }

    private static bool Within(double value, double min, double max) => value >= min && value <= max;

    private static void OneOf(List<string> errors, string at, string name, string? value, string[] allowed)
    {
        if (value is not null && !allowed.Contains(value)) errors.Add($"{at}: {name} must be one of {string.Join(", ", allowed)}.");
    }

    private static void AddDuplicateIds(List<string> errors, string what, IEnumerable<string> ids)
    {
        foreach (var id in ids.GroupBy(i => i).Where(g => g.Count() > 1).Select(g => g.Key))
            errors.Add($"{what} id '{id}' is used more than once.");
    }
}
