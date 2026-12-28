using VideoBoard.Core;

namespace VideoBoard.Server;

public sealed record ItemChange(string Id, string Name, List<FieldChange> Fields);
public sealed record FieldChange(string Field, string? From, string? To);
public sealed record ItemName(string Id, string Name);

/// <summary>What importing a file does, or would do. With any problems, nothing is imported.</summary>
public sealed record ImportReport(
    List<ItemName> Added, List<ItemChange> Changed, int Unchanged, List<ItemName> NotInFile, List<string> NewFields, List<string> Warnings, List<string> Problems);

public static class ItemImport
{
    /// <summary>
    /// Works out the item list after an import. Items are matched by code. Fields the file doesn't have stay as they are,
    /// so a file with only codes and prices updates only prices. Items that aren't in the file are kept.
    /// </summary>
    public static (List<Item> Items, ImportReport Report) Plan(List<Item> current, List<ItemRow> rows)
    {
        var report = new ImportReport([], [], 0, [], [], [], []);
        var items = current.ToList();
        var index = items.Select((item, i) => (item.Id, i)).ToDictionary(x => x.Id, x => x.i, StringComparer.OrdinalIgnoreCase);
        var custom = ItemFields.Custom(current);
        var withoutZeros = current.Where(i => i.Id.StartsWith('0') && i.Id.All(char.IsAsciiDigit)).ToLookup(i => i.Id.TrimStart('0'));
        var seen = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var unchanged = 0;

        // The same bad heading would otherwise be reported for every line.
        foreach (var name in rows.SelectMany(r => r.Values).Select(v => v.Key).Distinct())
        {
            if (ItemFields.IsBuiltIn(name)) continue;
            if (ItemFields.NameProblem(name) is { } problem) report.Problems.Add(problem);
            else if (custom.TryAdd(ItemFields.Key(name), name)) report.NewFields.Add(name);
        }
        if (report.Problems.Count > 0) return (current, report);

        foreach (var row in rows)
        {
            var values = new Dictionary<string, string>();
            foreach (var (name, value) in row.Values)
                if (!values.TryAdd(ItemFields.Key(name) is "id" or "upc" ? "code" : ItemFields.Key(name), value.Trim())) report.Problems.Add($"{row.Label}: '{name}' is there more than once.");

            var code = values.GetValueOrDefault("code", "");
            if (code == "") { report.Problems.Add($"{row.Label} has no code."); continue; }
            if (ItemFile.ShortenedCode().IsMatch(code)) { report.Problems.Add($"{row.Label}: the code {code} was shortened by Excel. Format that column as text and save the file again."); continue; }
            if (!seen.TryAdd(code, row.Label)) { report.Problems.Add($"{row.Label}: the code {code} is also on {seen[code].ToLowerInvariant()}."); continue; }

            var isNew = !index.TryGetValue(code, out var at);
            var before = isNew ? new Item { Id = code } : items[at];
            var after = before with { Fields = before.Fields is null ? [] : new(before.Fields) };
            foreach (var (key, value) in values)
            {
                switch (key)
                {
                    case "code": break;
                    case "name": after = after with { Name = value }; break;
                    case "category": after = after with { Category = value }; break;
                    case "salestart": after = after with { SaleStart = ItemFile.Date(value) }; break;
                    case "saleend": after = after with { SaleEnd = ItemFile.Date(value) }; break;
                    case "size": after = after with { Size = value }; break;
                    case "description": after = after with { Description = value }; break;
                    case "price" or "saleprice":
                        decimal? price = null;
                        if (ItemFile.TryPrice(value, out var read)) price = read;
                        else if (value != "") { report.Problems.Add($"{row.Label}: '{value}' isn't a price. Write it like 8.99."); break; }
                        after = key == "price" ? after with { Price = price } : after with { SalePrice = price };
                        break;
                    default:
                        foreach (var old in after.Fields!.Keys.Where(f => ItemFields.Key(f) == key).ToList()) after.Fields.Remove(old);
                        after.Fields[custom[key]] = value;
                        break;
                }
            }
            after = ItemFields.Clean(after);
            foreach (var error in ItemFields.Validate(after)) report.Problems.Add($"{row.Label}: {error}");

            if (isNew)
            {
                report.Added.Add(new ItemName(after.Id, after.Name));
                items.Add(after);
                if (code.All(char.IsAsciiDigit) && withoutZeros[code].FirstOrDefault() is { } similar)
                    report.Warnings.Add($"{row.Label}: {code} is new, but you already have {similar.Id} ({similar.Name}). Excel may have removed the zeros in front.");
                continue;
            }
            var names = new[] { "Name", "Category", "Price", "Sale price", "Sale start", "Sale end", "Size", "Description" }.Concat(custom.Values);
            var changes = names.Select(f => new FieldChange(f, ItemFields.Value(before, f), ItemFields.Value(after, f))).Where(c => c.From != c.To).ToList();
            if (changes.Count == 0) { unchanged++; continue; }
            report.Changed.Add(new ItemChange(after.Id, after.Name, changes));
            items[at] = after;
        }
        report.NotInFile.AddRange(current.Where(i => !seen.ContainsKey(i.Id)).Select(i => new ItemName(i.Id, i.Name)));
        return (items, report with { Unchanged = unchanged });
    }
}
