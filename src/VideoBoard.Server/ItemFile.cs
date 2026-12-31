using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace VideoBoard.Server;

/// <param name="Label">Where it is in the file, for messages: "Line 3" or "Item 2".</param>
/// <param name="Values">What the file says, by field name. A field the file leaves out isn't here, and one it leaves empty is "".</param>
public sealed record ItemRow(string Label, List<KeyValuePair<string, string>> Values);
/// <param name="Columns">Every column name in the file, in order.</param>
/// <param name="IsCsv">In CSV every line has every column. In JSON and XML an item can leave some out.</param>
public sealed record ItemTable(List<string> Columns, List<ItemRow> Rows, bool IsCsv);

/// <summary>Reads an item file. It can be CSV, JSON or XML, which is worked out from the content.</summary>
public static partial class ItemFile
{
    /// <exception cref="BoardException">The file can't be read at all.</exception>
    public static List<ItemRow> Read(byte[] content) => Read(content, any: false, headings: true).Rows;

    /// <summary>
    /// Reads a file from any other system, whose columns still have to be matched with the fields of an item. Column names can be
    /// anything, the list of items can be somewhere inside the file, and values that aren't simple text or numbers are left out.
    /// </summary>
    /// <param name="headings">False if the first line of a CSV file is an item already. The columns are then called "Column 1", "Column 2" and so on.</param>
    /// <exception cref="BoardException">The file can't be read at all.</exception>
    public static ItemTable ReadAny(byte[] content, bool headings) => Read(content, any: true, headings);

    private static ItemTable Read(byte[] content, bool any, bool headings)
    {
        var text = Decode(content);
        try
        {
            var start = text.AsSpan().TrimStart();
            var isCsv = start is not ['[' or '{' or '<', ..];
            var rows = isCsv ? ReadCsv(text, any, headings) : start[0] == '<' ? ReadXml(text, any) : ReadJson(text, any);
            if (rows.Count == 0) throw new BoardException(400, "There are no items in this file.");
            return new ItemTable([.. (isCsv ? rows.Take(1) : rows).SelectMany(r => r.Values).Select(v => v.Key).Distinct()], rows, isCsv);
        }
        catch (JsonException e) { throw new BoardException(400, $"This JSON file has a mistake on line {e.LineNumber + 1}."); }
        catch (XmlException e) { throw new BoardException(400, $"This XML file can't be read: {e.Message}"); }
    }

    private static string Decode(byte[] content)
    {
        try
        {
            // Finds UTF-8 and UTF-16 by their marks, and otherwise expects UTF-8.
            using var reader = new StreamReader(new MemoryStream(content), new UTF8Encoding(false, throwOnInvalidBytes: true));
            var text = reader.ReadToEnd();
            return text.Contains('\0') ? throw new BoardException(400, "This isn't a CSV, JSON or XML file. From Excel, save it as CSV first.") : text;
        }
        // Excel's plain "CSV" is saved in the Windows character set.
        catch (DecoderFallbackException) when (!content.Contains((byte)0)) { return CodePagesEncodingProvider.Instance.GetEncoding(1252)!.GetString(content); }
        catch (DecoderFallbackException) { throw new BoardException(400, "This isn't a CSV, JSON or XML file. From Excel, save it as CSV first."); }
    }

    private static List<ItemRow> ReadJson(string text, bool any)
    {
        using var document = JsonDocument.Parse(text);
        var root = document.RootElement;
        if (root.ValueKind == JsonValueKind.Object && root.TryGetProperty("items", out var inner)) root = inner;
        if (any && root.ValueKind == JsonValueKind.Object && Lists(root).MaxBy(l => l.GetArrayLength()) is { ValueKind: JsonValueKind.Array } longest) root = longest;
        if (root.ValueKind != JsonValueKind.Array) throw new BoardException(400, "A JSON file must be a list of items: [ { \"code\": ... }, ... ]");

        var rows = new List<ItemRow>();
        foreach (var item in root.EnumerateArray())
        {
            var label = $"Item {rows.Count + 1}";
            if (item.ValueKind != JsonValueKind.Object) throw new BoardException(400, $"{label} isn't an item.");
            rows.Add(new ItemRow(label, [.. item.EnumerateObject().Where(p => !any || p.Value.ValueKind is not (JsonValueKind.Object or JsonValueKind.Array)).Select(p => KeyValuePair.Create(p.Name.Trim(), p.Value.ValueKind switch
            {
                JsonValueKind.Null => "",
                JsonValueKind.String => p.Value.GetString()!,
                JsonValueKind.Object or JsonValueKind.Array => throw new BoardException(400, $"{label}: '{p.Name}' must be a single value."),
                _ => p.Value.GetRawText(),
            }))]));
        }
        return rows;
    }

    /// <summary>Every list of objects inside this one, however deep.</summary>
    private static IEnumerable<JsonElement> Lists(JsonElement element) => element.EnumerateObject().Select(p => p.Value).SelectMany(value => value.ValueKind switch
    {
        JsonValueKind.Object => Lists(value),
        JsonValueKind.Array when value.GetArrayLength() > 0 && value.EnumerateArray().All(v => v.ValueKind == JsonValueKind.Object) => [value],
        _ => [],
    });

    private static List<ItemRow> ReadXml(string text, bool any)
    {
        using var reader = XmlReader.Create(new StringReader(text.TrimStart()), new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null });
        // XML names can't have spaces, so an underscore stands for one.
        static string Name(XName name) => name.LocalName.Replace('_', ' ');
        var root = XDocument.Load(reader).Root!;
        if (any) root = ListIn(root);
        return [.. root.Elements().Select((item, i) =>
        {
            var label = $"Item {i + 1}";
            if (!any && item.Elements().FirstOrDefault(e => e.HasElements) is { } nested) throw new BoardException(400, $"{label}: '{nested.Name.LocalName}' must be a single value.");
            return new ItemRow(label, [
                .. item.Attributes().Where(a => !a.IsNamespaceDeclaration).Select(a => KeyValuePair.Create(Name(a.Name), a.Value)),
                .. item.Elements().Where(e => !e.HasElements).Select(e => KeyValuePair.Create(Name(e.Name), e.Value))]);
        })];
    }

    /// <summary>The element that holds the most items. In many files there is something around it, or a header before it.</summary>
    private static XElement ListIn(XElement root)
    {
        static bool IsItem(XElement e) => e.Attributes().Count(a => !a.IsNamespaceDeclaration) + e.Elements().Count(c => !c.HasElements) >= 2;
        var (best, most) = (root, 0);
        foreach (var element in root.DescendantsAndSelf())
            if (element.Elements().Count(IsItem) is var items && items > 0 && items >= most) (best, most) = (element, items);
        return best;
    }

    private static List<ItemRow> ReadCsv(string text, bool any, bool hasHeadings)
    {
        var lines = SplitCsv(text);
        if (lines.Count == 0) return [];
        if (!hasHeadings) lines.Insert(0, (0, [.. Enumerable.Range(1, lines.Max(l => l.Cells.Count)).Select(ColumnName)]));
        var headings = lines[0].Cells.Select(c => c.Trim()).ToList();
        // Spreadsheets often leave empty columns at the end.
        while (headings.Count > 0 && headings[^1] == "") headings.RemoveAt(headings.Count - 1);
        if (any)
        {
            var taken = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (var i = 0; i < headings.Count; i++)
            {
                var name = headings[i] == "" ? ColumnName(i + 1) : headings[i];
                for (var n = 2; !taken.Add(headings[i] = n == 2 ? name : $"{name} ({n - 1})"); n++) { }
            }
        }
        if (headings.Contains("")) throw new BoardException(400, "A column in the first line has no heading.");
        return [.. lines.Skip(1).Select(line =>
        {
            if (line.Cells.Skip(headings.Count).Any(c => c.Trim() != ""))
                throw new BoardException(400, $"Line {line.Number} has more values than there are headings. Put quotes around text that has a comma in it.");
            return new ItemRow($"Line {line.Number}", [.. headings.Select((name, i) => KeyValuePair.Create(name, line.Cells.ElementAtOrDefault(i) ?? ""))]);
        })];
    }

    private static string ColumnName(int number) => $"Column {number}";

    private static List<(int Number, List<string> Cells)> SplitCsv(string text)
    {
        // Excel uses semicolons in some countries. Whatever separates the headings separates the rest.
        var first = text.Split('\n').FirstOrDefault(l => !string.IsNullOrWhiteSpace(l)) ?? "";
        var separator = new[] { ',', ';', '\t', '|' }.MaxBy(c => first.Count(x => x == c));

        var lines = new List<(int, List<string>)>();
        var cells = new List<string>();
        var cell = new StringBuilder();
        int number = 1, start = 1;
        var quoted = false;

        void EndLine()
        {
            cells.Add(cell.ToString());
            cell.Clear();
            if (cells.Any(c => !string.IsNullOrWhiteSpace(c))) lines.Add((start, cells));
            cells = [];
        }
        for (var i = 0; i < text.Length; i++)
        {
            var c = text[i];
            if (c == '\n') number++;
            if (quoted)
            {
                if (c != '"') cell.Append(c);
                else if (i + 1 < text.Length && text[i + 1] == '"') { cell.Append('"'); i++; }
                else quoted = false;
            }
            else if (c == '"' && string.IsNullOrWhiteSpace(cell.ToString())) { cell.Clear(); quoted = true; }
            else if (c == separator) { cells.Add(cell.ToString()); cell.Clear(); }
            else if (c == '\n') { EndLine(); start = number; }
            else if (c != '\r') cell.Append(c);
        }
        if (quoted) throw new BoardException(400, $"The quotes that open on line {start} are never closed.");
        EndLine();
        return lines;
    }

    /// <summary>Reads "8.99", "$8.99" and "1,234.50". Not "8,99", which could be meant in two ways.</summary>
    public static bool TryPrice(string text, out decimal price) =>
        decimal.TryParse(Price().IsMatch(text) ? text.Replace("$", "").Replace(",", "") : "", System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out price);

    private static readonly string[] Dates = ["M/d/yyyy", "yyyyMMdd", "yyyy-MM-dd", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd'T'HH:mm:ss.FFFFFFFK", "yyyy-MM-dd HH:mm", "yyyy-MM-dd HH:mm:ss.FFFFFFFK", "yyyy-MM-dd HH:mm:ss.FFFFFFF zzz", "M/d/yyyy h:mm:ss tt", "M/d/yyyy H:mm:ss"];

    /// <summary>Excel changes 2026-12-31 to 12/31/2026 when it opens a CSV file, and other systems add a time. Anything else is left for the check afterwards.</summary>
    public static string Date(string text) => TryDate(text, out var date) ? date : text;

    /// <summary>The day as it's written, whatever the time zone behind it.</summary>
    public static bool TryDate(string text, out string date)
    {
        var known = DateTimeOffset.TryParseExact(text, Dates, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal, out var day);
        date = known ? day.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture) : "";
        return known;
    }

    [GeneratedRegex(@"\A\$?\s*(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?\z")]
    private static partial Regex Price();

    /// <summary>What Excel makes of a long code, such as 1.23E+11. The real digits are gone.</summary>
    [GeneratedRegex(@"\A\d([.,]\d+)?E\+\d+\z", RegexOptions.IgnoreCase)]
    public static partial Regex ShortenedCode();
}
