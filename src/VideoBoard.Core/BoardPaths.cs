namespace VideoBoard.Core;

public static class BoardPaths
{
    /// <summary>
    /// Uses the configured folder if there is one. Otherwise ProgramData on Windows, so an upgrade
    /// that replaces the program folder leaves the data alone.
    /// </summary>
    public static string DataDirectory(string? configured, string contentRoot, string name)
    {
        if (!string.IsNullOrWhiteSpace(configured)) return Path.GetFullPath(configured, contentRoot);
        return OperatingSystem.IsWindows()
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "GLDS", "VideoBoard", name)
            : Path.Combine(contentRoot, "data");
    }
}
