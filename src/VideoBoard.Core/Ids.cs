using System.Text.RegularExpressions;

namespace VideoBoard.Core;

/// <summary>Ids become file names, so only a safe set of characters is allowed.</summary>
public static partial class Ids
{
    public const string Rule = "1 to 64 lowercase letters, digits or hyphens, starting with a letter or digit";

    [GeneratedRegex(@"\A[a-z0-9][a-z0-9-]{0,63}\z")]
    private static partial Regex Id();

    [GeneratedRegex(@"\A[0-9a-f]{64}\.(png|jpg|gif|webp|mp4|webm|woff2|woff|ttf|otf)\z")]
    private static partial Regex Media();

    // "con", "nul" and similar are device names on Windows, even with an extension.
    [GeneratedRegex(@"\A(con|prn|aux|nul|com[0-9]|lpt[0-9])\z")]
    private static partial Regex Reserved();

    public static bool IsValid(string? id) => id is not null && Id().IsMatch(id) && !Reserved().IsMatch(id);

    public const string ItemRule = "1 to 64 letters, digits, dots, hyphens or underscores, starting with a letter or digit";

    [GeneratedRegex(@"\A[A-Za-z0-9][A-Za-z0-9._-]{0,63}\z")]
    private static partial Regex ItemCode();

    /// <summary>Item codes never become file names, so they can be looser than other ids.</summary>
    public static bool IsValidItem(string? id) => id is not null && ItemCode().IsMatch(id);

    public static bool IsValidFont(string? id) => IsValidMedia(id) && Path.GetExtension(id) is (".woff2" or ".woff" or ".ttf" or ".otf");

    public static bool IsValidPicture(string? id) => IsValidMedia(id) && Path.GetExtension(id) is (".png" or ".jpg" or ".gif" or ".webp");

    /// <summary>Media ids are the file's SHA-256 plus its extension.</summary>
    public static bool IsValidMedia(string? id) => id is not null && Media().IsMatch(id);
}
