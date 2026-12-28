namespace VideoBoard.Core;

/// <summary>
/// Puts item values into the slides that are linked to them, to check a deck before it's deployed. The players and the
/// editor do the same in fill.js, which also knows about sales and specials. Keep the two in step.
/// </summary>
public static class ItemFiller
{
    public static bool HasLinks(Deck deck) => deck.Slides.SelectMany(s => s.Elements).Any(e => e.ItemId is not null || e.ItemsFrom is not null || e.Special == true);

    public static bool HasSpecials(Deck deck) => deck.Slides.Any(s => s.Elements.Any(e => e.Special == true));

    /// <summary>True if the deck has a place where this special shows.</summary>
    public static bool Shows(Deck deck, Special special) =>
        deck.Slides.Any(s => s.Elements.Any(e => Shows(e, special)));

    private static bool Shows(Element element, Special special) =>
        element.Special == true && (element.SpecialKind is null || string.Equals(element.SpecialKind, special.Kind, StringComparison.OrdinalIgnoreCase));

    /// <summary>The item pictures that a deck can show, now or during a later special.</summary>
    public static IEnumerable<string> PictureIds(Deck deck, IReadOnlyCollection<Item> items, IReadOnlyCollection<Special> specials)
    {
        var images = deck.Slides.SelectMany(s => s.Elements).Where(e => e.Type == "image" || e.Style.Picture is not null).ToList();
        var ids = images.Select(e => e.ItemId).Concat(specials.Where(s => images.Exists(e => Shows(e, s))).Select(s => s.ItemId)).OfType<string>().ToHashSet(StringComparer.OrdinalIgnoreCase);
        return items.Where(i => ids.Contains(i.Id)).Select(i => i.MediaId).OfType<string>().Distinct();
    }

    public static IEnumerable<string> ItemIds(Deck deck) => deck.Slides.SelectMany(s => s.Elements).Select(e => e.ItemId).OfType<string>().Distinct();

    /// <summary>The items that a deck is linked to, one by one or through a category.</summary>
    public static IEnumerable<Item> ItemsIn(Deck deck, IReadOnlyCollection<Item> items)
    {
        var elements = deck.Slides.SelectMany(s => s.Elements).ToList();
        var ids = elements.Select(e => e.ItemId).OfType<string>().ToHashSet(StringComparer.OrdinalIgnoreCase);
        var categories = elements.Select(e => e.ItemsFrom?.Category).OfType<string>().ToHashSet(StringComparer.OrdinalIgnoreCase);
        return items.Where(i => ids.Contains(i.Id) || i.Category is not null && categories.Contains(i.Category));
    }

    /// <summary>Returns the deck with every link replaced by plain text. Anything that can't be filled in is added to <paramref name="errors"/>.</summary>
    public static Deck Fill(Deck deck, IReadOnlyCollection<Item> items, List<string> errors, IEnumerable<string>? fields = null)
    {
        if (!HasLinks(deck)) return deck;
        var custom = (fields ?? ItemFields.Custom(items).Values).Select(ItemFields.Key).ToHashSet();
        bool IsKnown(string field) => ItemFields.IsBuiltIn(field) || custom.Contains(ItemFields.Key(field));
        var byId = items.ToDictionary(i => i.Id, StringComparer.OrdinalIgnoreCase);
        bool IsSpecial(Element element, Slide slide, int index)
        {
            foreach (var name in element.Special != true ? [] : (element.Runs?.Select(r => r.Text) ?? [element.Text ?? ""]).SelectMany(Fields).Where(f => !IsKnown(f) && ItemFields.Key(f) != "special"))
                errors.Add($"Deck '{deck.Name}', {slide.Name ?? $"slide {index + 1}"}: items have no '{name}'.");
            return element.Special == true;
        }
        return deck with
        {
            Slides = [.. deck.Slides.Select((slide, index) => slide with
            {
                // Which special it is depends on the time, so only a player can fill that in.
                Elements = [.. slide.Elements.Where(e => !IsSpecial(e, slide, index)).Select(e => FillElement(e, byId, IsKnown, $"Deck '{deck.Name}', {slide.Name ?? $"slide {index + 1}"}", errors))],
            })],
        };
    }

    private static Element FillElement(Element element, Dictionary<string, Item> items, Func<string, bool> isKnown, string at, List<string> errors)
    {
        if (element.ItemsFrom is { } source)
        {
            var found = InCategory(items.Values, source);
            if (found.Count == 0) errors.Add($"{at}: there are no items in the category '{source.Category}'.");
            foreach (var name in source.Cells.SelectMany(Fields).Where(f => !isKnown(f)).Distinct()) errors.Add($"{at}: items have no '{name}'.");
            return element with
            {
                ItemsFrom = null,
                Rows = [.. found.Select(item => source.Cells.Select(cell => Replace(cell, item) ?? "").ToList())],
            };
        }

        if (element.ItemId is null) return element;
        if (!items.TryGetValue(element.ItemId, out var linked))
        {
            errors.Add($"{at}: item '{element.ItemId}' doesn't exist.");
            return element;
        }

        if (element.Type == "image")
        {
            if (linked.MediaId is null) errors.Add($"{at}: {linked.Name} has no picture.");
            return element with { ItemId = null, MediaId = linked.MediaId };
        }

        string Text(string text)
        {
            foreach (var name in Fields(text).Where(f => ItemFields.Value(linked, f) is null)) errors.Add(isKnown(name) ? $"{at}: {linked.Name} has no {Label(name)}." : $"{at}: items have no '{name}'.");
            return Replace(text, linked) ?? text;
        }
        // Not every item has a description. Leave its line out then, instead of stopping the deploy.
        bool IsOptional(TextRun run) => run.NewLine == true && Fields(run.Text).Any(f => ItemFields.Value(linked, f) is null) && Fields(run.Text).All(isKnown);
        return element with
        {
            ItemId = null,
            // Unlike an image, the text is still worth showing without a picture.
            MediaId = element.Style.Picture is null ? element.MediaId : linked.MediaId,
            Text = element.Text is null ? null : Text(element.Text),
            Runs = element.Runs is null ? null : [.. element.Runs.Where((r, i) => i == 0 || !IsOptional(r)).Select(r => r with { Text = Text(r.Text) })],
        };
    }

    private static List<Item> InCategory(IEnumerable<Item> items, ItemSource source)
    {
        var found = items.Where(i => string.Equals(i.Category, source.Category, StringComparison.OrdinalIgnoreCase));
        var ordered = source.Sort == "price" ? found.OrderBy(i => i.Price ?? decimal.MaxValue).ThenBy(i => i.Name, StringComparer.OrdinalIgnoreCase) : found.OrderBy(i => i.Name, StringComparer.OrdinalIgnoreCase);
        return [.. ordered.ThenBy(i => i.Id, StringComparer.OrdinalIgnoreCase)];
    }

    /// <summary>Null when the item lacks one of the values, so "$" isn't left standing alone.</summary>
    private static string? Replace(string text, Item item) =>
        Fields(text).Any(f => ItemFields.Value(item, f) is null) ? null : ItemFields.Placeholder().Replace(text, m => ItemFields.Value(item, m.Groups[1].Value)!);

    private static IEnumerable<string> Fields(string text) => ItemFields.Placeholder().Matches(text).Select(m => m.Groups[1].Value);
    private static string Label(string field) => ItemFields.Key(field) == "saleprice" ? "sale price" : field.ToLowerInvariant();
}
