using System.Text.Json;
using VideoBoard.Core;

namespace VideoBoard.Server;

/// <summary>The switch for items that are sold out. Unlike a price, it goes to the screens right away.</summary>
public sealed partial class BoardStore
{
    private string SoldOutPath => Path.Combine(_root, "sold-out.json");

    public async Task<SoldOutSettings> GetSoldOutSettingsAsync() => await ReadSoldOutSettingsAsync() ?? new();

    private async Task<SoldOutSettings?> ReadSoldOutSettingsAsync()
    {
        if (!File.Exists(SoldOutPath)) return null;
        await using var stream = OpenShared(SoldOutPath);
        return await JsonSerializer.DeserializeAsync<SoldOutSettings>(stream, _json);
    }

    /// <summary>Changes what screens do with everything that is sold out. Returns the screens that change.</summary>
    public async Task<List<Release>> SaveSoldOutSettingsAsync(SoldOutSettings settings)
    {
        if (settings.Show is not (SoldOutSettings.Mark or SoldOutSettings.Hide)) throw new BoardException(400, "Items that are sold out can be shown with \"mark\" or \"hide\".");
        var releases = new List<Release>();
        await LockedAsync(async () =>
        {
            await WriteAsync(SoldOutPath, settings);
            releases = await SendSoldOutAsync(await ListItemsAsync(), settings);
        });
        return releases;
    }

    /// <summary>Turns the switch of one item. Returns the screens that change.</summary>
    public async Task<List<Release>> SetSoldOutAsync(string id, bool soldOut)
    {
        var releases = new List<Release>();
        await LockedAsync(async () =>
        {
            var items = await ListItemsAsync();
            var index = items.FindIndex(i => SameItem(i.Id, id));
            if (index < 0) throw new BoardException(404, "There is no such item.");
            items[index] = items[index] with { SoldOut = soldOut ? true : null };
            await WriteAsync(ItemsPath, items);
            releases = await SendSoldOutAsync(items, await GetSoldOutSettingsAsync());
        });
        return releases;
    }

    /// <summary>Changes nothing else on the screens: new prices still wait for their button, and slides for a deploy.</summary>
    private async Task<List<Release>> SendSoldOutAsync(List<Item> items, SoldOutSettings settings)
    {
        var soldOut = items.Where(i => i.SoldOut == true).Select(i => i.Id).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var changed = new List<Release>();
        foreach (var screen in await ListScreensAsync())
        {
            if (await GetReleaseAsync(screen.Id) is not { Items: { } shown } release) continue;
            var next = release with
            {
                Items = [.. shown.Select(i => i with { SoldOut = soldOut.Contains(i.Id) ? true : null })],
                SoldOut = HowToShow(settings),
            };
            if (SoldOutOn(next) == SoldOutOn(release)) continue;
            next = next with { Id = Guid.NewGuid().ToString("N"), Version = release.Version + 1, CreatedAt = DateTimeOffset.UtcNow };
            await WriteAsync(PathFor("releases", screen.Id), next);
            changed.Add(next);
        }
        return changed;
    }

    private static string? HowToShow(SoldOutSettings settings) => settings.Show == SoldOutSettings.Hide ? SoldOutSettings.Hide : null;

    /// <summary>What a screen does with items that are sold out, to compare. How doesn't matter while there are none.</summary>
    private static string SoldOutOn(Release release) => SoldOutOn(release.Items ?? [], release.SoldOut);
    private static string SoldOutOn(IEnumerable<Item> items, string? show)
    {
        var ids = string.Join(' ', items.Where(i => i.SoldOut == true).Select(i => i.Id.ToUpperInvariant()).Order(StringComparer.Ordinal));
        return ids == "" ? "" : $"{show} {ids}";
    }
}
