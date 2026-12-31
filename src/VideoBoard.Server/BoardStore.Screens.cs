using System.Text.Json;
using VideoBoard.Core;

namespace VideoBoard.Server;

/// <summary>Turning screens on and off, so there are never more on than the license has.</summary>
public sealed partial class BoardStore
{
    /// <summary>How many screens can be on. The license sets it. Without one, none can be added.</summary>
    public Func<int> ScreensAllowed { get; set; } = () => 0;

    private string RemovedPath => Path.Combine(_root, "removed-screens.json");

    private static bool IsOn(Screen screen) => screen.Off != true;

    /// <summary>Refuses one more screen if all of the license are in use.</summary>
    private async Task RequireRoomAsync()
    {
        var most = ScreensAllowed();
        if ((await ListScreensAsync()).Count(IsOn) < most) return;
        throw new BoardException(409, $"All screens of the license are in use ({most}). Turn off or remove another screen first, or contact GLDS for more screens.");
    }

    public async Task<Screen> TurnScreenAsync(string id, bool off)
    {
        Screen? saved = null;
        await LockedAsync(async () =>
        {
            var screen = await GetScreenAsync(id) ?? throw new BoardException(404, "There is no such screen.");
            if (!off && !IsOn(screen)) await RequireRoomAsync();
            await WriteAsync(PathFor("screens", id), saved = screen with { Off = off ? true : null });
        });
        return saved!;
    }

    /// <summary>Settles in one step which screens stay when the license has fewer than there are.</summary>
    /// <param name="choices">"on", "off" or "remove" for every screen that is on now.</param>
    public async Task ChooseScreensAsync(Dictionary<string, string> choices)
    {
        await LockedAsync(async () =>
        {
            var screens = await ListScreensAsync();
            if (choices.Values.Any(c => c is not ("on" or "off" or "remove"))) throw new BoardException(400, "Choose on, off or remove for each screen.");
            if (screens.Any(s => IsOn(s) && !choices.ContainsKey(s.Id)) || choices.Keys.Any(id => !screens.Exists(s => s.Id == id))) throw new BoardException(409, "The screens changed in the meantime. Choose again.");
            var most = ScreensAllowed();
            var on = choices.Count(c => c.Value == "on");
            if (on > most) throw new BoardException(400, $"The license has {most} {(most == 1 ? "screen" : "screens")}, and you chose {on}.");
            foreach (var screen in screens.Where(s => choices.ContainsKey(s.Id)))
            {
                if (choices[screen.Id] == "remove") await RemoveScreenAsync(screen.Id);
                else await WriteAsync(PathFor("screens", screen.Id), screen with { Off = choices[screen.Id] == "off" ? true : null });
            }
        });
    }

    private async Task RemoveScreenAsync(string id)
    {
        if (File.Exists(PathFor("screens", id))) await RememberRemovedAsync([id], []);
        File.Delete(PathFor("screens", id));
        File.Delete(PathFor("releases", id));
        var earlier = Path.Combine(_root, EarlierFolder(id));
        if (Directory.Exists(earlier)) Directory.Delete(earlier, recursive: true);
    }

    /// <summary>
    /// True if someone removed this screen. Its player then stops showing slides. One that this server never knew keeps playing:
    /// after a crash, a new server doesn't know any screen until the backup is restored.
    /// </summary>
    public async Task<bool> WasRemovedAsync(string id) => (await RemovedAsync()).Contains(id);

    private async Task<List<string>> RemovedAsync()
    {
        if (!File.Exists(RemovedPath)) return [];
        await using var stream = OpenShared(RemovedPath);
        return await JsonSerializer.DeserializeAsync<List<string>>(stream, _json) ?? [];
    }

    private async Task RememberRemovedAsync(IEnumerable<string> gone, IEnumerable<string> back)
    {
        var before = await RemovedAsync();
        var after = before.Union(gone).Except(back).ToList();
        if (!after.SequenceEqual(before)) await WriteAsync(RemovedPath, after);
    }

    /// <summary>A backup can have more screens than the license. The ones that are on here go first, and what doesn't fit comes back turned off.</summary>
    private Documents WithinLicense(Documents here, Documents next)
    {
        bool IsOnHere(Screen screen) => here.Screens.TryGetValue(screen.Id, out var now) && IsOn(now);
        var on = next.Screens.Values.Where(IsOn).OrderBy(s => IsOnHere(s) ? 0 : 1).ToList();
        var fits = Math.Max(ScreensAllowed(), on.Count(IsOnHere));
        var off = on.Skip(fits).Select(s => s.Id).ToHashSet();
        return off.Count == 0 ? next : next with { Screens = next.Screens.ToDictionary(s => s.Key, s => off.Contains(s.Value.Id) ? s.Value with { Off = true } : s.Value) };
    }
}
