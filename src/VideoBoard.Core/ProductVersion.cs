using System.Reflection;
using System.Text.RegularExpressions;

namespace VideoBoard.Core;

/// <summary>
/// The version of the server, the players and their setup programs. It's set in one place, in Directory.Build.props.
/// The first two numbers go up when a server and its players should be updated together. The last is for fixes.
/// </summary>
public static partial class ProductVersion
{
    /// <summary>A player says which version it is with this header. In the body, an older server would refuse it.</summary>
    public const string PlayerHeader = "X-Player-Version";

    public static string Current { get; } = typeof(ProductVersion).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()!.InformationalVersion;

    [GeneratedRegex(@"\A\d{1,5}\.\d{1,5}\.\d{1,5}\z")]
    private static partial Regex Valid();

    /// <summary>The version as it was given, or null if it isn't one.</summary>
    public static string? Read(string? text) => text is not null && Valid().IsMatch(text) ? text : null;
}
