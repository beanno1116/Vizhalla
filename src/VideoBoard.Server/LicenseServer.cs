using System.Net;
using System.Text.Json;

namespace VideoBoard.Server;

/// <summary>What the license server said about a key.</summary>
/// <param name="Refused">Why the key isn't valid, for people to read.</param>
/// <param name="Unreachable">Why there was no useful answer. Then nothing is known about the key.</param>
/// <param name="Screens">How many screens the license has, if it's valid.</param>
public sealed record LicenseAnswer(int Screens = 0, string? Plan = null, string? Refused = null, string? Unreachable = null);

/// <summary>Asks the license server of GLDS about a key. The setup program does the same, in install/server/common.ps1.</summary>
public sealed class LicenseServer
{
    /// <summary>The name of this product in the license server. A value's name starts with it.</summary>
    public const string Product = "boardly";
    public const string ScreensKey = Product + ".screens.max";
    public const string Address = "https://license.gldstools.com/license";

    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(10);
    // Not from IHttpClientFactory, because that writes addresses to the log, and this one has the key in it.
    private static readonly HttpClient Http = new(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(5) }) { Timeout = Patience, MaxResponseContentBufferSize = 1024 * 1024 };
    private readonly string _address = Address;

    public LicenseServer(IConfiguration config)
    {
        // Only for tests and development. In what stores get, no setting can point to another license server.
#if DEBUG
        _address = config["Board:LicenseUrl"] ?? Address;
#endif
    }

    public async Task<LicenseAnswer> AskAsync(string key, CancellationToken ct = default)
    {
        try
        {
            using var response = await Http.GetAsync($"{_address}?licenseKey={Uri.EscapeDataString(key)}&type=app", ct);
            if (response.StatusCode == HttpStatusCode.BadRequest) return new(Refused: "The license server doesn't know this license key.");
            if (response.StatusCode != HttpStatusCode.OK) return new(Unreachable: $"The license server answered with an error ({(int)response.StatusCode}).");
            return Read(await response.Content.ReadAsStringAsync(ct), key);
        }
        catch (Exception e) when (e is HttpRequestException or IOException || e is OperationCanceledException && !ct.IsCancellationRequested)
        {
            return new(Unreachable: "The license server can't be reached. Does this computer have internet?");
        }
    }

    /// <summary>Reads what the license server knows about a key. It may tell more over time, so what isn't needed is ignored.</summary>
    public static LicenseAnswer Read(string json, string key)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            var reply = document.RootElement;
            // It answered, but not about the license. An unknown key is a 400, so this doesn't say that the key is wrong.
            // The reply's own message isn't shown or logged, because it has the key in it.
            if (!reply.GetProperty("success").GetBoolean()) return new(Unreachable: "The license server couldn't look up the license.");
            var license = reply.GetProperty("data");
            // The sign-in page of a guest network, for example, also answers.
            if (!string.Equals(license.GetProperty("licenseKey").GetString(), key, StringComparison.OrdinalIgnoreCase)) return Strange;
            var isActive = license.GetProperty("isActive").GetBoolean();
            if (!isActive) return new(Refused: "This license is turned off, or it has ended.");
            if (!license.TryGetProperty("plan", out var plan) || plan.ValueKind != JsonValueKind.Object || !plan.GetProperty("isActive").GetBoolean()) return new(Refused: "The plan of this license isn't active.");
            var name = plan.TryGetProperty("displayName", out var text) && text.ValueKind == JsonValueKind.String ? text.GetString() : null;
            // Without a number it could be any number of screens, so that's a mistake and never unlimited.
            return Screens(license) is { } screens ? new(screens, name) : new(Refused: "This license doesn't say how many screens it has.");
        }
        catch (Exception e) when (e is JsonException or KeyNotFoundException or InvalidOperationException) { return Strange; }
    }

    private static LicenseAnswer Strange => new(Unreachable: "Something else than the license server answered. Is this computer behind a sign-in page for the internet?");

    private static int? Screens(JsonElement license)
    {
        if (!license.TryGetProperty("values", out var values) || values.ValueKind != JsonValueKind.Array) return null;
        foreach (var value in values.EnumerateArray())
            if (value.TryGetProperty("entitlementKey", out var key) && key.ValueKind == JsonValueKind.String && key.GetString() == ScreensKey)
                return value.TryGetProperty("value", out var number) && number.ValueKind == JsonValueKind.Number && number.TryGetInt32(out var screens) && screens >= 0 ? screens : null;
        return null;
    }
}
