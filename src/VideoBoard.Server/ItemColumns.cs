using VideoBoard.Core;

namespace VideoBoard.Server;

/// <param name="Column">What the file calls it.</param>
/// <param name="Field">What the board calls it: "code", "name", "price" and so on, or a field of the store's own.</param>
public sealed record ColumnMatch(string Column, string Field);
/// <summary>Which column of another system's files is which field of an item. Columns that aren't here are left out.</summary>
/// <param name="Headings">False if the first line of a CSV file is an item already.</param>
/// <param name="Count">Without headings, how many columns there must be. With another number they may have moved.</param>
public sealed record ColumnSetup(List<ColumnMatch> Match, bool Headings = true, int Count = 0);
/// <param name="Suggested">The field that this probably is, if the name says so.</param>
public sealed record ColumnInfo(string Name, List<string> Samples, string? Suggested);
public sealed record ColumnReport(List<ColumnInfo> Columns, int Items, bool IsCsv);

/// <summary>Translates files from other systems to the fields of an item.</summary>
public static class ItemColumns
{
    // What other systems call these fields, best one first. F numbers are LOC SMS.
    private static readonly (string Field, string[] Names)[] Usual =
    [
        ("code", ["code", "upc", "id", "itemcode", "upccode", "itemnumber", "itemno", "plu", "sku", "barcode", "gtin", "itemid", "productcode", "f01"]),
        ("name", ["name", "itemname", "productname", "itemdescription", "posdescription", "expandeddescription", "desc", "f29", "f02", "description"]),
        ("price", ["price", "regularprice", "regprice", "retail", "retailprice", "unitprice", "sellingprice", "baseprice", "activeprice", "f30"]),
        ("sale price", ["saleprice", "promoprice", "promotionprice", "specialprice", "tprprice"]),
        ("sale start", ["salestart", "salestartdate", "promostart", "startdate"]),
        ("sale end", ["saleend", "saleenddate", "promoend", "enddate"]),
        ("category", ["category", "department", "dept", "departmentname", "subdepartment"]),
        ("size", ["size", "itemsize", "packsize", "sizedescription"]),
        ("description", ["description", "longdescription"]),
    ];

    private static string Simple(string name) => new([.. name.Where(char.IsLetterOrDigit).Select(char.ToLowerInvariant)]);

    /// <summary>What's in a sample file, for someone to match.</summary>
    public static ColumnReport Look(byte[] file, bool headings)
    {
        var table = ItemFile.ReadAny(file, headings);
        var suggested = new Dictionary<string, string>();
        foreach (var (field, names) in Usual)
            if (names.Select(n => table.Columns.Find(c => Simple(c) == n && !suggested.ContainsKey(c))).FirstOrDefault(c => c is not null) is { } column) suggested[column] = field;
        // Only from the start of the file, because it can have many thousands of items.
        var rows = table.Rows.Take(200).ToList();
        return new ColumnReport([.. table.Columns.Take(200).Select(c => new ColumnInfo(c,
            [.. rows.SelectMany(r => r.Values).Where(v => v.Key == c && v.Value.Trim() != "").Select(v => v.Value.Trim()).Distinct().Take(3).Select(v => v.Length > 60 ? $"{v[..60]}\u2026" : v)],
            suggested.GetValueOrDefault(c)))], table.Rows.Count, table.IsCsv);
    }

    public static List<string> Mistakes(ColumnSetup setup)
    {
        var errors = new List<string>();
        if (setup.Match.Count > 200) errors.Add("At most 200 columns can be matched.");
        static string Key(string field) => ItemFields.Key(field) is "id" or "upc" ? "code" : ItemFields.Key(field);
        if (!setup.Match.Any(m => Key(m.Field) == "code")) errors.Add("Choose which column has the code of the item. Without it, the board can't tell which item a price is for.");
        foreach (var twice in setup.Match.GroupBy(m => Key(m.Field)).Where(g => g.Count() > 1)) errors.Add($"The field '{twice.First().Field}' is chosen for more than one column.");
        foreach (var twice in setup.Match.GroupBy(m => m.Column, StringComparer.OrdinalIgnoreCase).Where(g => g.Count() > 1)) errors.Add($"The column '{twice.Key}' is there more than once.");
        foreach (var field in setup.Match.Select(m => m.Field).Where(f => !ItemFields.IsBuiltIn(f)))
            if (ItemFields.NameProblem(field) is { } problem) errors.Add(problem);
        return errors;
    }

    /// <summary>Reads a file with the fields of an item, whatever the file calls them.</summary>
    /// <exception cref="BoardException">The file can't be read, or it has other columns than when they were matched.</exception>
    public static List<ItemRow> Read(byte[] file, ColumnSetup? setup)
    {
        if (setup is null) return ItemFile.Read(file);
        var table = ItemFile.ReadAny(file, setup.Headings);
        if (table.IsCsv && !setup.Headings && table.Columns.Count != setup.Count)
            throw new BoardException(400, $"This file has {table.Columns.Count} columns, and it was {setup.Count} when the columns were set up. They may have moved, so set them up again.");
        var fields = setup.Match.ToDictionary(m => m.Column, m => m.Field, StringComparer.OrdinalIgnoreCase);
        // An item in JSON or XML can leave out what it doesn't have, such as a sale price. That isn't a mistake.
        var missing = setup.Match.Where(m => (table.IsCsv || ItemFields.Key(m.Field) is "code" or "price") && !table.Columns.Contains(m.Column, StringComparer.OrdinalIgnoreCase)).Select(m => $"There is no column '{m.Column}' in this file, which was set up as the {m.Field}.").ToArray();
        if (missing.Length > 0) throw new BoardException(400, missing);
        return [.. table.Rows.Select(row => WithoutEmptySale(new ItemRow(row.Label, [.. row.Values.Where(v => fields.ContainsKey(v.Key)).Select(v => KeyValuePair.Create(fields[v.Key], v.Value))])))];
    }

    /// <summary>Many systems write a sale price of 0 when there is no sale. Nothing is on sale for nothing.</summary>
    private static ItemRow WithoutEmptySale(ItemRow row)
    {
        static bool Is(string field, string key) => ItemFields.Key(field) == key;
        if (!row.Values.Any(v => Is(v.Key, "saleprice") && ItemFile.TryPrice(v.Value.Trim(), out var price) && price == 0)) return row;
        return row with { Values = [.. row.Values.Where(v => ItemFields.Key(v.Key) is not ("saleprice" or "salestart" or "saleend")), new("sale price", ""), new("sale start", ""), new("sale end", "")] };
    }
}
