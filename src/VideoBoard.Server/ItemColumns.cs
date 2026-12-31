using System.Text.RegularExpressions;
using VideoBoard.Core;

namespace VideoBoard.Server;

/// <param name="Column">What the file calls it.</param>
/// <param name="Field">What the board calls it: "code", "name", "price" and so on, or a field of the store's own.</param>
public sealed record ColumnMatch(string Column, string Field);
/// <summary>Which column of another system's files is which field of an item. Columns that aren't here are left out.</summary>
/// <param name="Headings">False if the first line of a CSV file is an item already.</param>
/// <param name="Count">Without headings, how many columns there must be. With another number they may have moved.</param>
/// <param name="SaleNow">A sale price without dates counts from the day it comes until a file no longer has it. Otherwise it's only for specials.</param>
public sealed record ColumnSetup(List<ColumnMatch> Match, bool Headings = true, int Count = 0, bool SaleNow = false);
/// <param name="Suggested">The field that this probably is, if the name says so.</param>
public sealed record ColumnInfo(string Name, List<string> Samples, string? Suggested);
/// <param name="Headings">Whether the first line was read as the names of the columns.</param>
public sealed record ColumnReport(List<ColumnInfo> Columns, int Items, bool IsCsv, bool Headings);

/// <summary>Translates files from other systems to the fields of an item.</summary>
public static partial class ItemColumns
{
    // With a quantity of 3, a price of 5.00 means 3 for 5.00.
    private const string Quantity = "price quantity", SaleQuantity = "sale price quantity";

    // What other systems call these fields, best one first. F numbers are LOC SMS.
    private static readonly (string Field, string[] Names)[] Usual =
    [
        ("code", ["code", "upc", "id", "itemcode", "upccode", "itemnumber", "itemno", "plu", "sku", "barcode", "gtin", "itemid", "productcode", "f01"]),
        ("name", ["name", "itemname", "productname", "itemdescription", "posdescription", "expandeddescription", "desc", "f29", "f02", "description"]),
        ("price", ["price", "regularprice", "regprice", "retail", "retailprice", "unitprice", "sellingprice", "baseprice", "activeprice", "f30"]),
        ("sale price", ["saleprice", "promoprice", "promotionprice", "specialprice", "tprprice"]),
        ("sale start", ["salestart", "salestartdate", "promostart", "startdate"]),
        ("sale end", ["saleend", "saleenddate", "promoend", "enddate"]),
        (Quantity, ["pricequantity", "priceqty", "pricemultiple", "f31"]),
        (SaleQuantity, ["salepricequantity", "salepriceqty", "saleqty", "salequantity", "salepricemultiple"]),
        ("category", ["category", "department", "dept", "departmentname", "subdepartment", "subdepartmentnumber", "departmentnumber", "f04"]),
        ("size", ["size", "itemsize", "packsize", "sizedescription"]),
        ("description", ["description", "longdescription"]),
    ];

    private static string Simple(string name) => new([.. name.Where(char.IsLetterOrDigit).Select(char.ToLowerInvariant)]);

    /// <summary>What's in a sample file, for someone to match.</summary>
    /// <param name="headings">Null to work out whether the first line has the names of the columns.</param>
    public static ColumnReport Look(byte[] file, bool? headings)
    {
        var table = ItemFile.ReadAny(file, headings ?? true);
        // Columns are called "F30" or "Price 2", but not "8.99" or "0000000000012".
        var named = headings ?? !(table.IsCsv && table.Columns.Any(c => Digits().IsMatch(c)));
        if (!named && headings is null) table = ItemFile.ReadAny(file, false);
        var suggested = new Dictionary<string, string>();
        foreach (var (field, names) in Usual)
            if (names.Select(n => table.Columns.Find(c => Simple(c) == n && !suggested.ContainsKey(c))).FirstOrDefault(c => c is not null) is { } column) suggested[column] = field;
        var values = table.Columns.ToDictionary(c => c, _ => new List<string>());
        foreach (var (column, value) in table.Rows.SelectMany(r => r.Values))
            if (Text(value) is { Length: > 0 } text) values[column].Add(text);
        if (table.IsCsv && !named) suggested = Guess(table.Columns, values, table.Rows.Count);
        return new ColumnReport([.. table.Columns.Take(200).Select(c => new ColumnInfo(c,
            [.. values[c].Distinct().Take(3).Select(v => v.Length > 60 ? $"{v[..60]}\u2026" : v)], suggested.GetValueOrDefault(c)))], table.Rows.Count, table.IsCsv, named);
    }

    /// <summary>Without names above the columns, what's in them has to tell. Someone checks this, so it only says what's likely.</summary>
    private static Dictionary<string, string> Guess(List<string> columns, Dictionary<string, List<string>> values, int rows)
    {
        var guess = new Dictionary<string, string>();
        bool All(string column, Func<string, bool> test) => values[column].Count > 0 && values[column].All(test);
        void Is(string? column, string field) { if (column is not null) guess[column] = field; }
        bool IsMoney(string column) => All(column, v => ItemFile.TryPrice(v, out _)) && values[column].Any(v => v.Contains('.'));
        bool IsCount(string column) => All(column, v => v.Length <= 2 && v.All(char.IsAsciiDigit));

        Is(columns.Find(c => values[c].Count == rows && All(c, v => v.Length <= 14 && v.All(char.IsAsciiDigit)) && values[c].Distinct().Count() == rows && values[c].Any(v => v.Length > 2)), "code");
        var prices = columns.Where(IsMoney).ToList();
        // The regular price is on every item, and a sale price on only a few.
        var price = prices.Find(c => values[c].Count == rows);
        var sale = price is null ? null : prices.Find(c => c != price && values[c].Count < rows);
        Is(price, "price");
        Is(sale, "sale price");
        foreach (var (money, field) in new[] { (price, Quantity), (sale, SaleQuantity) })
            if (money is not null && columns.ElementAtOrDefault(columns.IndexOf(money) + 1) is { } next && IsCount(next) && values[next].Count == values[money].Count) Is(next, field);
        // Two columns with dates, on the items with a sale price: the first and the last day.
        var dates = sale is null ? [] : columns.Where(c => values[c].Count <= values[sale].Count && All(c, v => v.Any(ch => ch is '-' or '/') && ItemFile.TryDate(v, out _))).ToList();
        if (dates is [var start, var end]) { Is(start, "sale start"); Is(end, "sale end"); }
        Is(columns.Find(c => !guess.ContainsKey(c) && values[c].Count == rows && values[c].Count(v => v.Any(char.IsLetter) && !Amount().IsMatch(v)) > rows * 0.8), "name");
        // Such as a department number: on every item, and the same few over and over.
        Is(columns.Find(c => !guess.ContainsKey(c) && values[c].Count == rows && All(c, v => v.Length is > 1 and <= 6 && v.All(char.IsAsciiDigit)) && values[c].Distinct().Count() <= Math.Max(1, rows / 2)), "category");
        Is(columns.Find(c => !guess.ContainsKey(c) && values[c].Count(v => Amount().IsMatch(v)) > values[c].Count * 0.6), "size");
        return guess;
    }

    [GeneratedRegex(@"\A[\d.,$ ]*\d[\d.,$ ]*\z")]
    private static partial Regex Digits();
    [GeneratedRegex(@"\A\d*\.?\d+\s*[A-Za-z]+\.?\z")]
    private static partial Regex Amount();

    /// <summary>A database writes NULL for a value that isn't there.</summary>
    private static string Text(string value) => value.Trim() is "NULL" ? "" : value.Trim();

    public static List<string> Mistakes(ColumnSetup setup)
    {
        var errors = new List<string>();
        if (setup.Match.Count > 200) errors.Add("At most 200 columns can be matched.");
        static string Key(string field) => ItemFields.Key(field) is "id" or "upc" ? "code" : ItemFields.Key(field);
        if (!setup.Match.Any(m => Key(m.Field) == "code")) errors.Add("Choose which column has the code of the item. Without it, the board can't tell which item a price is for.");
        foreach (var twice in setup.Match.GroupBy(m => Key(m.Field)).Where(g => g.Count() > 1)) errors.Add($"The field '{twice.First().Field}' is chosen for more than one column.");
        foreach (var twice in setup.Match.GroupBy(m => m.Column, StringComparer.OrdinalIgnoreCase).Where(g => g.Count() > 1)) errors.Add($"The column '{twice.Key}' is there more than once.");
        foreach (var (quantity, price) in new[] { (Quantity, "price"), (SaleQuantity, "sale price") })
            if (setup.Match.Any(m => Key(m.Field) == Key(quantity)) && !setup.Match.Any(m => Key(m.Field) == Key(price))) errors.Add($"There is a column for the {quantity}, but none for the {price}.");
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
        var missing = setup.Match.Where(m => (table.IsCsv || ItemFields.Key(m.Field) is "code" or "price" or "pricequantity") && !table.Columns.Contains(m.Column, StringComparer.OrdinalIgnoreCase)).Select(m => $"There is no column '{m.Column}' in this file, which was set up as the {m.Field}.").ToArray();
        if (missing.Length > 0) throw new BoardException(400, missing);
        return [.. table.Rows.Select(row => WithoutEmptySale(row with { Values = [.. row.Values.Where(v => fields.ContainsKey(v.Key)).Select(v => KeyValuePair.Create(fields[v.Key], Text(v.Value)))] }))];
    }

    /// <summary>
    /// Gives sale prices that come without dates a sale that starts today, unless the item already has one that counts today. It ends
    /// when a file comes in which the sale price is empty.
    /// </summary>
    public static List<ItemRow> StartSales(List<ItemRow> rows, List<Item> current, string today)
    {
        var known = current.ToDictionary(i => i.Id, StringComparer.OrdinalIgnoreCase);
        static bool Before(string? a, string? b) => a is not null && b is not null && string.CompareOrdinal(a, b) < 0;
        return [.. rows.Select(row =>
        {
            string? Value(string key) => row.Values.FirstOrDefault(v => ItemFields.Key(v.Key) == key).Value;
            if (string.IsNullOrEmpty(Value("saleprice")) || (Value("salestart") ?? Value("saleend")) is not null) return row;
            var code = row.Values.First(v => ItemFields.Key(v.Key) is "code" or "id" or "upc").Value;
            if (known.GetValueOrDefault(code) is { } item && (item.SaleStart ?? item.SaleEnd) is not null && !Before(today, item.SaleStart) && !Before(item.SaleEnd, today)) return row;
            return row with { Values = [.. row.Values, new("sale start", today), new("sale end", "")] };
        })];
    }

    /// <summary>Many systems write a sale price of 0 when there is no sale. Nothing is on sale for nothing. The dates go along, because a sale needs a price.</summary>
    private static ItemRow WithoutEmptySale(ItemRow row)
    {
        static bool Is(string field, string key) => ItemFields.Key(field) == key;
        if (!row.Values.Any(v => Is(v.Key, "saleprice") && (v.Value == "" || ItemFile.TryPrice(v.Value, out var price) && price == 0))) return row;
        return row with { Values = [.. row.Values.Where(v => ItemFields.Key(v.Key) is not ("saleprice" or "salepricequantity" or "salestart" or "saleend")), new("sale price", ""), new("sale start", ""), new("sale end", "")] };
    }
}
