using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using VideoBoard.Core;
using VideoBoard.Server;
using Xunit;

namespace VideoBoard.Tests;

/// <summary>Just enough of a mail server to receive what the board sends. Nothing leaves this computer.</summary>
internal sealed class TestMailServer : IDisposable
{
    private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
    public List<string> Mails { get; } = [];
    /// <summary>Addresses that it doesn't accept.</summary>
    public HashSet<string> Unknown { get; } = [];
    public bool RefuseAll { get; set; }
    public int Tries { get; private set; }
    public int Port { get; }

    public TestMailServer()
    {
        _listener.Start();
        Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
        _ = Task.Run(async () =>
        {
            try { while (true) await ServeAsync(await _listener.AcceptTcpClientAsync()); }
            catch (Exception e) when (e is SocketException or ObjectDisposedException or InvalidOperationException) { }
        });
    }

    private async Task ServeAsync(TcpClient client)
    {
        using var _ = client;
        using var reader = new StreamReader(client.GetStream(), Encoding.UTF8);
        await using var writer = new StreamWriter(client.GetStream(), new UTF8Encoding(false)) { NewLine = "\r\n", AutoFlush = true };
        Tries++;
        await writer.WriteLineAsync("220 test");
        while (await reader.ReadLineAsync() is { } line)
        {
            if (line.StartsWith("EHLO")) await writer.WriteLineAsync("250-test\r\n250 8BITMIME");
            else if (line.StartsWith("MAIL") && RefuseAll) await writer.WriteLineAsync("451 Too busy today");
            else if (line.StartsWith("RCPT") && Unknown.Any(line.Contains)) await writer.WriteLineAsync("550 No such person");
            else if (line == "DATA")
            {
                await writer.WriteLineAsync("354 Go on");
                var mail = new StringBuilder();
                while (await reader.ReadLineAsync() is { } part && part != ".") mail.AppendLine(part);
                Mails.Add(mail.ToString());
                await writer.WriteLineAsync("250 Thanks");
            }
            else if (line == "QUIT") { await writer.WriteLineAsync("221 Bye"); return; }
            else await writer.WriteLineAsync("250 Fine");
        }
    }

    public void Dispose() => _listener.Dispose();
}

public sealed class ScreenAlertsTests : IDisposable
{
    private readonly string _data = Directory.CreateTempSubdirectory("board-").FullName;
    private readonly TestMailServer _mail = new();
    private WebApplicationFactory<Program> _app;
    private HttpClient _editor;
    private DateTimeOffset _now;
    private readonly HashSet<string> _on = [];

    public ScreenAlertsTests() => (_app, _editor) = Start();

    private (WebApplicationFactory<Program>, HttpClient) Start()
    {
        var app = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b
            .UseSetting("Board:DataDirectory", _data)
            .UseSetting("Board:EditKey", "secret")
            .UseSetting("Board:TimeZone", "America/New_York"));
        var editor = app.CreateClient();
        editor.DefaultRequestHeaders.Add("X-Edit-Key", "secret");
        return (app, editor);
    }

    public void Dispose()
    {
        _app.Dispose();
        _mail.Dispose();
        Directory.Delete(_data, recursive: true);
    }

    private ScreenAlerts Alerts => _app.Services.GetRequiredService<ScreenAlerts>();
    private Players Players => _app.Services.GetRequiredService<Players>();
    private string SettingsFile => Path.Combine(_data, "alerts.json");
    private static DateTimeOffset Utc(string time) => DateTimeOffset.Parse(time + "Z", System.Globalization.CultureInfo.InvariantCulture);
    private AlertSettings Settings(When? when = null, params string[] to) => new()
    {
        On = true,
        To = to.Length > 0 ? [.. to] : ["owner@example.com"],
        When = when ?? new When(),
        Store = "Main Street",
        Mail = new MailServer("127.0.0.1", _mail.Port, "none", Sender: "board@example.com"),
    };

    /// <summary>Adds screens and has their players on at this time.</summary>
    private async Task Begin(string now, AlertSettings settings, params string[] screens)
    {
        _now = Utc(now);
        foreach (var name in screens)
        {
            (await _editor.PutAsJsonAsync($"/api/screens/{name.ToLowerInvariant()}", new { name })).EnsureSuccessStatusCode();
            _on.Add(name.ToLowerInvariant());
        }
        await Alerts.ChangeAsync(new AlertRequest(settings), _now);
        await Pass(1);
    }

    /// <summary>Lets time go by the way it does in the store: the players that are on check in, and the board server looks now and then.</summary>
    private async Task Pass(double minutes)
    {
        for (var end = _now.AddMinutes(minutes); _now < end;)
        {
            _now = _now.AddSeconds(30);
            foreach (var id in _on) Players.Status[id] = new PlayerStatus(_now, null, null, "1.1.4");
            await Alerts.CheckAsync(_now);
        }
    }

    [Fact]
    public async Task One_email_when_a_screen_is_off_for_long_enough()
    {
        await Begin("2030-01-10T17:00", Settings(), "Front", "Deli");
        await Pass(30);
        Assert.Empty(_mail.Mails);
        _on.Remove("front");
        await Pass(9.5);
        Assert.Empty(_mail.Mails);
        await Pass(1);
        var mail = Assert.Single(_mail.Mails);
        Assert.Contains("Subject: Front is offline (Main Street)", mail);
        Assert.Contains("To: owner@example.com", mail);
        // In the time of the store.
        Assert.Contains("- Front, last heard from at 12:31 PM", mail);
        Assert.DoesNotContain("Deli", mail);
        Assert.DoesNotContain("every screen", mail);
        await Pass(60 * 30);
        Assert.Single(_mail.Mails);
        Assert.Equal("Front is offline (Main Street)", Alerts.Status().LastAbout);
    }

    [Fact]
    public async Task A_restart_of_a_player_is_no_reason_for_an_email()
    {
        await Begin("2030-01-10T17:00", Settings(), "Front");
        for (var i = 0; i < 5; i++)
        {
            _on.Remove("front");
            await Pass(5);
            _on.Add("front");
            await Pass(2);
        }
        Assert.Empty(_mail.Mails);
    }

    [Fact]
    public async Task A_screen_is_only_mentioned_again_after_it_was_really_back()
    {
        await Begin("2030-01-10T17:00", Settings(), "Front");
        _on.Remove("front");
        await Pass(11);
        Assert.Single(_mail.Mails);
        // On for a moment and off again is the same problem.
        _on.Add("front");
        await Pass(3);
        _on.Remove("front");
        await Pass(20);
        Assert.Single(_mail.Mails);
        _on.Add("front");
        await Pass(11);
        _on.Remove("front");
        await Pass(11);
        Assert.Equal(2, _mail.Mails.Count);
    }

    [Fact]
    public async Task Screens_that_go_off_together_are_in_one_email()
    {
        await Begin("2030-01-10T17:00", Settings(), "Front", "Deli", "Bakery");
        _on.Remove("front");
        await Pass(0.5);
        _on.Clear();
        await Pass(30);
        var mail = Assert.Single(_mail.Mails);
        Assert.Contains("Subject: 3 screens are offline (Main Street)", mail);
        foreach (var name in new[] { "Front", "Deli", "Bakery" }) Assert.Contains($"- {name}, last heard from", mail);
        Assert.Contains("That is every screen.", mail);
    }

    [Fact]
    public async Task A_later_email_also_says_what_is_still_offline()
    {
        await Begin("2030-01-10T17:00", Settings(), "Front", "Deli", "Bakery");
        _on.Remove("front");
        await Pass(15);
        _on.Remove("deli");
        await Pass(15);
        Assert.Equal(2, _mail.Mails.Count);
        Assert.Contains("Subject: Deli is offline", _mail.Mails[1]);
        Assert.Matches(@"Still offline, from an earlier email:\s+- Front", _mail.Mails[1]);
    }

    [Fact]
    public async Task Screens_that_are_off_at_night_give_no_email_unless_they_stay_off_in_the_morning()
    {
        // Thursday, 16:00 in the store.
        await Begin("2030-01-10T21:00", Settings(new When { From = "09:00", To = "17:00" }), "Front", "Deli");
        await Pass(75);
        _on.Clear();
        // Until 08:30.
        await Pass(15.25 * 60);
        _on.Add("deli");
        // Until 09:09.
        await Pass(38);
        Assert.Empty(_mail.Mails);
        await Pass(2);
        Assert.Contains("- Front, last heard from on Thu, Jan 10 at 5:16 PM", Assert.Single(_mail.Mails));
        Assert.DoesNotContain("Deli", _mail.Mails[0]);
    }

    [Fact]
    public async Task Days_and_times_past_midnight_count()
    {
        // From Friday 20:00 to Saturday 02:00, and nothing after that. It starts on Friday at 19:00.
        await Begin("2030-01-12T00:00", Settings(new When { Days = ["fri"], From = "20:00", To = "02:00" }), "Front", "Deli");
        await Pass(60 * 5);
        _on.Remove("front");
        await Pass(15);
        Assert.Single(_mail.Mails);
        await Pass(60 * 2);
        _on.Remove("deli");
        await Pass(60 * 24);
        Assert.Single(_mail.Mails);
    }

    [Fact]
    public async Task A_screen_that_was_never_on_is_not_missed_and_a_removed_one_neither()
    {
        await Begin("2030-01-10T17:00", Settings(), "Front");
        (await _editor.PutAsJsonAsync("/api/screens/patio", new { name = "Patio" })).EnsureSuccessStatusCode();
        _on.Remove("front");
        await Pass(5);
        (await _editor.DeleteAsync("/api/screens/front")).EnsureSuccessStatusCode();
        await Pass(60);
        Assert.Empty(_mail.Mails);
    }

    [Fact]
    public async Task Downloading_a_large_video_is_not_offline()
    {
        await Begin("2030-01-10T17:00", Settings(), "Front");
        _on.Remove("front");
        Players.Fetched["front"] = _now.AddSeconds(1);
        await Pass(60);
        Assert.Empty(_mail.Mails);
        // Then it did take too long.
        await Pass(15);
        Assert.Single(_mail.Mails);
    }

    [Fact]
    public async Task Only_a_player_that_gets_new_slides_counts_as_downloading()
    {
        (await _editor.PutAsJsonAsync("/api/decks/menu", new { name = "Menu", slides = new[] { new { id = "s1" } } })).EnsureSuccessStatusCode();
        (await _editor.PutAsJsonAsync("/api/screens/front", new { name = "Front", deckId = "menu" })).EnsureSuccessStatusCode();
        (await _editor.PostAsJsonAsync("/api/deploy", new { })).EnsureSuccessStatusCode();
        await _editor.GetAsync("/api/screens/front/release");
        Assert.Empty(Players.Fetched);
        using var player = _app.CreateClient();
        player.DefaultRequestHeaders.Add(ProductVersion.PlayerHeader, "1.1.4");
        var tag = (await player.GetAsync("/api/screens/front/release")).Headers.ETag!;
        Assert.True(Players.Fetched.TryRemove("front", out _));
        player.DefaultRequestHeaders.IfNoneMatch.Add(tag);
        Assert.Equal(HttpStatusCode.NotModified, (await player.GetAsync("/api/screens/front/release")).StatusCode);
        Assert.Empty(Players.Fetched);
    }

    [Fact]
    public async Task After_a_restart_or_sleep_of_the_server_the_players_get_time_to_come_back()
    {
        await Begin("2030-01-10T17:00", Settings(), "Front", "Deli");
        _app.Dispose();
        (_app, _editor) = Start();
        _now = _now.AddHours(10);
        _on.Remove("front");
        await Pass(9);
        // It slept.
        _now = _now.AddHours(1);
        await Pass(9.5);
        Assert.Empty(_mail.Mails);
        await Pass(1.5);
        Assert.Contains("Front is offline", Assert.Single(_mail.Mails));
        // It remembers that there was an email.
        _app.Dispose();
        (_app, _editor) = Start();
        await Pass(30);
        Assert.Single(_mail.Mails);
    }

    [Fact]
    public async Task A_failure_is_shown_and_tried_again_less_and_less_often()
    {
        await Begin("2030-01-10T17:00", Settings(), "Front");
        _mail.RefuseAll = true;
        _on.Remove("front");
        await Pass(12);
        var status = (await _editor.GetFromJsonAsync<AlertStatus>("/api/alerts"))!;
        Assert.Contains("Too busy today", status.Problem);
        Assert.Null(status.Last);
        await Pass(60 * 5);
        Assert.InRange(_mail.Tries, 5, 10);
        _mail.RefuseAll = false;
        await Pass(61);
        Assert.Single(_mail.Mails);
        Assert.Null(Alerts.Status().Problem);
    }

    [Fact]
    public async Task One_wrong_address_does_not_keep_the_email_from_the_others()
    {
        _mail.Unknown.Add("gone@example.com");
        await Begin("2030-01-10T17:00", Settings(null, "gone@example.com", "owner@example.com"), "Front");
        _on.Remove("front");
        await Pass(60);
        Assert.Single(_mail.Mails);
        Assert.Contains("gone@example.com", Alerts.Status().Problem);
        Assert.NotNull(Alerts.Status().Last);
        _mail.Unknown.Add("owner@example.com");
        var test = await _editor.PostAsync("/api/alerts/test", null);
        Assert.Equal(HttpStatusCode.BadRequest, test.StatusCode);
    }

    [Fact]
    public async Task Off_means_no_emails_and_turned_on_again_it_starts_anew()
    {
        await Begin("2030-01-10T17:00", Settings() with { On = false }, "Front");
        _on.Remove("front");
        await Pass(60);
        Assert.Empty(_mail.Mails);
        await Alerts.ChangeAsync(new AlertRequest(Settings()), _now);
        await Pass(9);
        Assert.Empty(_mail.Mails);
        await Pass(2);
        Assert.Single(_mail.Mails);
    }

    [Fact]
    public async Task A_test_email_works_also_while_it_is_off()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await _editor.PostAsync("/api/alerts/test", null)).StatusCode);
        (await _editor.PutAsJsonAsync("/api/alerts", new AlertRequest(Settings() with { On = false }))).EnsureSuccessStatusCode();
        (await _editor.PostAsync("/api/alerts/test", null)).EnsureSuccessStatusCode();
        Assert.Contains("Subject: Test from the video board (Main Street)", Assert.Single(_mail.Mails));
        Assert.Contains("turned off now", _mail.Mails[0]);
        Assert.Null(Alerts.Status().Last);
    }

    [Fact]
    public async Task The_password_stays_on_the_server()
    {
        var settings = Settings() with { Mail = new MailServer("smtp.example.com", 587, "starttls", "board@example.com") };
        async Task<HttpResponseMessage> Save(AlertSettings changed, string? password = null) => await _editor.PutAsJsonAsync("/api/alerts", new AlertRequest(changed, password));
        Assert.Equal(HttpStatusCode.BadRequest, (await Save(settings)).StatusCode);
        const string password = "correct horse battery";
        var saved = await Save(settings, password);
        saved.EnsureSuccessStatusCode();
        Assert.DoesNotContain(password, await saved.Content.ReadAsStringAsync());
        Assert.DoesNotContain(password, await _editor.GetStringAsync("/api/alerts"));
        Assert.DoesNotContain(password, await File.ReadAllTextAsync(SettingsFile));
        if (OperatingSystem.IsWindows()) Assert.DoesNotContain(Convert.ToBase64String(Encoding.UTF8.GetBytes(password)), await File.ReadAllTextAsync(SettingsFile));
        else Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, File.GetUnixFileMode(SettingsFile));

        // Other settings can change without it, but it never goes to another server or account.
        (await Save(settings with { AfterMinutes = 20 })).EnsureSuccessStatusCode();
        Assert.True(Alerts.Status().HasPassword);
        foreach (var other in new[] { settings.Mail with { Server = "smtp.example.org" }, settings.Mail with { Port = 2525 }, settings.Mail with { User = "x@example.com" }, settings.Mail with { Security = "tls" } })
            Assert.Equal(HttpStatusCode.BadRequest, (await Save(settings with { Mail = other })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Save(settings with { Mail = settings.Mail with { Security = "none" } }, password)).StatusCode);

        // It's still there after a restart, and not in a backup.
        _app.Dispose();
        (_app, _editor) = Start();
        Assert.True(Alerts.Status().HasPassword);
        Assert.Null(Alerts.Status().Problem);
        var backup = await (await _editor.PostAsync("/api/backup", null)).Content.ReadFromJsonAsync<BackupFile>();
        using var zip = new System.IO.Compression.ZipArchive(await _editor.GetStreamAsync($"/backup/{backup!.Id}"));
        Assert.DoesNotContain(zip.Entries, e => e.Name.Contains("alert"));

        (await Save(settings with { Mail = settings.Mail with { User = null, Sender = "board@example.com" } })).EnsureSuccessStatusCode();
        Assert.False(Alerts.Status().HasPassword);
    }

    [Fact]
    public async Task A_password_from_another_computer_or_damaged_settings_do_not_go_unnoticed()
    {
        await Alerts.ChangeAsync(new AlertRequest(Settings() with { Mail = new MailServer("smtp.example.com", User: "board@example.com") }, "pass"), Utc("2030-01-10T17:00"));
        _app.Dispose();
        var saved = await File.ReadAllTextAsync(SettingsFile);
        await File.WriteAllTextAsync(SettingsFile, System.Text.RegularExpressions.Regex.Replace(saved, "\"password\": \".*\"", "\"password\": \"windows:AAAA\""));
        (_app, _editor) = Start();
        Assert.Contains("another computer", Alerts.Status().Problem);
        Assert.True(Alerts.Status().Settings.On);
        _app.Dispose();
        await File.WriteAllTextAsync(SettingsFile, "{");
        (_app, _editor) = Start();
        Assert.Contains("damaged", Alerts.Status().Problem);
    }

    [Fact]
    public async Task Wrong_settings_are_refused_with_a_reason()
    {
        var good = Settings();
        foreach (var wrong in new[]
        {
            good with { To = [] }, good with { To = ["owner"] }, good with { To = ["Owner <owner@example.com>"] }, good with { To = ["a@example.com\r\nBcc: b@example.com"] },
            good with { AfterMinutes = 1 }, good with { AfterMinutes = 241 }, good with { When = new When { From = "9" } }, good with { When = new When { From = "09:00", To = "09:05" } },
            good with { When = new When { StartDate = "2030-01-01" } }, good with { Mail = good.Mail with { Server = "" } }, good with { Mail = good.Mail with { Server = "http://example.com" } },
            good with { Mail = good.Mail with { Port = 0 } }, good with { Mail = good.Mail with { Security = "ssl" } }, good with { Mail = good.Mail with { Sender = null } },
        })
            Assert.Equal(HttpStatusCode.BadRequest, (await _editor.PutAsJsonAsync("/api/alerts", new AlertRequest(wrong))).StatusCode);
        Assert.False(Alerts.Status().Settings.On);
        // Unfinished settings can be saved while it's off.
        (await _editor.PutAsJsonAsync("/api/alerts", new AlertRequest(new AlertSettings()))).EnsureSuccessStatusCode();
        using var anyone = _app.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anyone.GetAsync("/api/alerts")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anyone.PostAsync("/api/alerts/test", null)).StatusCode);
    }

    [Fact]
    public async Task What_goes_wrong_with_the_mail_server_is_explained()
    {
        async Task<string> Problem(MailServer mail)
        {
            var user = mail.User is null ? null : "pass";
            (await _editor.PutAsJsonAsync("/api/alerts", new AlertRequest(Settings() with { Mail = mail with { Sender = "board@example.com" } }, user))).EnsureSuccessStatusCode();
            var answer = await _editor.PostAsync("/api/alerts/test", null);
            Assert.Equal(HttpStatusCode.BadRequest, answer.StatusCode);
            var problem = Alerts.Status().Problem!;
            Assert.Contains(problem[..20], await answer.Content.ReadAsStringAsync());
            return problem;
        }
        Assert.Contains("can't find no-such-server.invalid", await Problem(new MailServer("no-such-server.invalid")));
        Assert.Contains("Try another choice under Security", await Problem(new MailServer("127.0.0.1", _mail.Port, "starttls")));
        Assert.Contains("no secure connection", await Problem(new MailServer("127.0.0.1", _mail.Port, "tls", "board")));
        var closed = new TestMailServer();
        closed.Dispose();
        Assert.Contains("doesn't answer", await Problem(new MailServer("127.0.0.1", closed.Port, "none")));
    }
}
