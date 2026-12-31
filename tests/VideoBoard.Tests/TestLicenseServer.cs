using System.Collections.Concurrent;
using System.Net;
using System.Runtime.CompilerServices;
using System.Text;

namespace VideoBoard.Tests;

/// <summary>Answers like the license server of GLDS. Every test uses it, so none calls the real one.</summary>
internal static class TestLicenseServer
{
    /// <summary>What every board in the tests has, unless it has another one in its data folder.</summary>
    public const string AnyKey = "00000000-0000-4000-8000-000000000001";

    private static readonly HttpListener Listener = new();
    /// <summary>The status and body for each key. An unknown one gets a 400.</summary>
    public static ConcurrentDictionary<string, (int Status, string Body)> Answers { get; } = new();

    public static string Json(string key, object? screens, bool isActive = true, bool planIsActive = true, string entitlement = "boardly.screens.max") => Reply(key, new
    {
        licenseKey = key,
        appId = "a",
        orgId = "o",
        isActive,
        activationDate = "2026-01-01T00:00:00",
        deactivationDate = (string?)null,
        plan = new { planId = "p", displayName = "Basic", isActive = planIsActive },
        entitlements = Array.Empty<string>(),
        values = new[] { new { entitlementKey = entitlement, valueType = "integer", value = screens } },
    });

    /// <summary>The license is inside the reply. The real message has the key in it too, so it must not end up in a log.</summary>
    public static string Reply(string key, object? data, bool success = true) => System.Text.Json.JsonSerializer.Serialize(new { success, message = $"Selected application license with key {key}", data });

    [ModuleInitializer]
    internal static void Start()
    {
        for (var port = 21000 + Environment.ProcessId % 20000; !Listener.IsListening; port++)
        {
            Listener.Prefixes.Clear();
            Listener.Prefixes.Add($"http://127.0.0.1:{port}/");
            try { Listener.Start(); } catch (HttpListenerException) { continue; }
            Environment.SetEnvironmentVariable("Board__LicenseUrl", $"http://127.0.0.1:{port}/license");
            break;
        }
        Environment.SetEnvironmentVariable("Board__LicenseKey", AnyKey);
        Answers[AnyKey] = (200, Json(AnyKey, 100));
        _ = Task.Run(async () =>
        {
            while (true)
            {
                var context = await Listener.GetContextAsync();
                // A board that stops doesn't wait for its answer. The others still want theirs.
                try { Answer(context); } catch (HttpListenerException) { }
            }
        });
    }

    private static void Answer(HttpListenerContext context)
    {
        var query = context.Request.QueryString;
        var (status, body) = query["type"] == "app" && Answers.TryGetValue(query["licenseKey"] ?? "", out var known) ? known : (400, Reply(query["licenseKey"] ?? "", null, success: false));
        context.Response.StatusCode = status;
        context.Response.Close(Encoding.UTF8.GetBytes(body), willBlock: false);
    }
}
