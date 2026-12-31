using System.Globalization;
using System.Text.RegularExpressions;

namespace VideoBoard.Core;

/// <summary>
/// The fields every item has, plus the custom ones a store adds. Upper and lower case, spaces, hyphens and
/// underscores make no difference in a field's name, so "Sale price", "sale_price" and "salePrice" are the same.
/// </summary>
public static partial class ItemFields
{
    public const string NameRule = "1 to 40 letters, digits, spaces, hyphens or underscores, starting with a letter";
    private const string Name = @"\p{L}[\p{L}\p{N} _-]{0,39}";

    [GeneratedRegex($@"\A{Name}\z")]
    private static partial Regex ValidName();

    [GeneratedRegex(@"[ _-]")]
    private static partial Regex Separators();

    /// <summary>A field in text on a slide, such as {price}.</summary>
    [GeneratedRegex($@"\{{({Name})\}}")]
    public static partial Regex Placeholder();

    public static string Key(string field) => Separators().Replace(field, "").ToLowerInvariant();

    public static bool IsBuiltIn(string field) => Key(field) is "code" or "id" or "upc" or "name" or "price" or "saleprice" or "salestart" or "saleend" or "category" or "size" or "description" or "pricequantity" or "salepricequantity";

    /// <summary>The value as text, or null if the item has none.</summary>
    public static string? Value(Item item, string field) => Key(field) switch
    {
        "code" or "id" or "upc" => item.Id,
        "name" => item.Name,
        "category" => item.Category,
        "price" => Money(item.Price),
        "saleprice" => Money(item.SalePrice),
        "pricequantity" => item.Deal?.Quantity.ToString(CultureInfo.InvariantCulture),
        "salepricequantity" => item.SaleDeal?.Quantity.ToString(CultureInfo.InvariantCulture),
        "salestart" => item.SaleStart,
        "saleend" => item.SaleEnd,
        "size" => item.Size,
        "description" => item.Description,
        var key => item.Fields?.FirstOrDefault(f => Key(f.Key) == key).Value,
    };

    private static string? Money(decimal? value) => value?.ToString("0.00", CultureInfo.InvariantCulture);

    /// <summary>The custom fields in use, by <see cref="Key"/>, with the name as it was first written.</summary>
    public static Dictionary<string, string> Custom(IEnumerable<Item> items)
    {
        var names = new Dictionary<string, string>();
        foreach (var name in items.SelectMany(i => i.Fields?.Keys ?? Enumerable.Empty<string>())) names.TryAdd(Key(name), name);
        return names;
    }

    /// <summary>Trims the text and leaves out what's empty.</summary>
    public static Item Clean(Item item)
    {
        static string? Text(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();
        var fields = item.Fields?.Where(f => !string.IsNullOrWhiteSpace(f.Value) && !WasCustom(f.Key)).ToDictionary(f => f.Key, f => f.Value.Trim());
        // A field of the store's own from before the board knew prices for more than one.
        static bool WasCustom(string field) => Key(field) is "pricequantity" or "salepricequantity";
        // For one, a price is just a price.
        static Deal? Several(Deal? deal) => deal?.Quantity == 1 ? null : deal;
        static decimal? Each(decimal? price, Deal? deal) => price is null && deal is { Quantity: > 0 } ? deal.Each() : price;
        item = item with { Price = Each(item.Price, item.Deal), SalePrice = Each(item.SalePrice, item.SaleDeal), Deal = Several(item.Deal), SaleDeal = Several(item.SaleDeal) };
        return item with { Name = item.Name.Trim(), Category = Text(item.Category), SaleStart = Text(item.SaleStart), SaleEnd = Text(item.SaleEnd), Size = Text(item.Size), Description = Text(item.Description), Fields = fields is { Count: > 0 } ? fields : null };
    }

    /// <summary>Returns every problem found, or an empty list when the item is valid.</summary>
    public static List<string> Validate(Item item)
    {
        var errors = new List<string>();
        if (!Ids.IsValidItem(item.Id)) errors.Add($"The code must be {Ids.ItemRule}.");
        if (string.IsNullOrWhiteSpace(item.Name)) errors.Add("The item needs a name.");
        foreach (var (label, price) in new[] { ("price", item.Price), ("sale price", item.SalePrice) })
            if (price is { } p && (p is < 0 or > 999999.99m || decimal.Round(p, 2) != p)) errors.Add($"The {label} must be from 0 to 999999.99, with at most two decimals.");
        foreach (var (label, price, deal) in new[] { ("price", item.Price, item.Deal), ("sale price", item.SalePrice, item.SaleDeal) })
        {
            if (deal is null) continue;
            if (deal.Quantity is < 2 or > 999) errors.Add($"The {label} can be for 1 to 999.");
            else if (deal.Price is < 0 or > 999999.99m || decimal.Round(deal.Price, 2) != deal.Price) errors.Add($"The {label} must be from 0 to 999999.99, with at most two decimals.");
            else if (price != deal.Each()) errors.Add(FormattableString.Invariant($"The {label} of one doesn't match {deal.Quantity} for {deal.Price:0.00}. Leave it out to have it worked out."));
        }
        errors.AddRange(DeckValidator.Validate(new When { StartDate = item.SaleStart, EndDate = item.SaleEnd }).Select(e => $"The sale: {e}"));
        if (item.SalePrice is null && (item.SaleStart ?? item.SaleEnd) is not null) errors.Add("A sale with dates needs a sale price.");
        if (item.MediaId is not null && !Ids.IsValidPicture(item.MediaId)) errors.Add("The picture must be an uploaded PNG, JPEG, GIF or WebP file.");
        foreach (var name in item.Fields?.Keys ?? Enumerable.Empty<string>())
            if (NameProblem(name) is { } problem) errors.Add(problem);
        foreach (var twice in (item.Fields?.Keys ?? Enumerable.Empty<string>()).GroupBy(Key).Where(g => g.Count() > 1)) errors.Add($"The field '{twice.First()}' is there more than once.");
        return errors;
    }

    /// <summary>Says what's wrong with a custom field's name, or null if nothing is.</summary>
    public static string? NameProblem(string name) =>
        !ValidName().IsMatch(name) ? $"'{name}' can't be a field name. Use {NameRule}."
        : IsBuiltIn(name) ? $"Every item already has a field called '{name}'."
        : null;
}
