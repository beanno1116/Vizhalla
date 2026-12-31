using System.Text.Json;

namespace VideoBoard.Server;

/// <summary>
/// Names for categories, for systems that only export a number: 12 is Deli. Items and slides keep the number, so a name can
/// change without breaking a table that shows the category, and an import doesn't undo it.
/// </summary>
public sealed partial class BoardStore
{
    private string CategoryNamesPath => Path.Combine(_root, "category-names.json");

    public async Task<Dictionary<string, string>> GetCategoryNamesAsync()
    {
        if (!File.Exists(CategoryNamesPath)) return [];
        await using var stream = OpenShared(CategoryNamesPath);
        return await JsonSerializer.DeserializeAsync<Dictionary<string, string>>(stream, _json) ?? [];
    }

    /// <param name="names">All of them. A category that is left out, or has an empty name, goes by its own again.</param>
    public async Task<Dictionary<string, string>> SaveCategoryNamesAsync(Dictionary<string, string> names)
    {
        var saved = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (category, name) in names)
            if (!string.IsNullOrWhiteSpace(category) && !string.IsNullOrWhiteSpace(name) && name.Trim() != category.Trim()) saved[category.Trim()] = name.Trim();
        if (saved.Values.Any(n => n.Length > 60)) throw new BoardException(400, "The name of a category can have at most 60 characters.");
        await LockedAsync(() => WriteAsync(CategoryNamesPath, saved));
        return saved;
    }
}
