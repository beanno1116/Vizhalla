using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using VideoBoard.Core;
using VideoBoard.Server;
using Xunit;

namespace VideoBoard.Tests;

public sealed class NightlyBackupTests : IDisposable
{
    private readonly string _data = Directory.CreateTempSubdirectory("board-").FullName;
    private readonly string _elsewhere = Directory.CreateTempSubdirectory("board-usb-").FullName;
    private WebApplicationFactory<Program> _app;
    private HttpClient _editor;

    public NightlyBackupTests() => (_app, _editor) = Start();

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
        Directory.Delete(_data, recursive: true);
        Directory.Delete(_elsewhere, recursive: true);
    }

    private NightlyBackup Nightly => _app.Services.GetRequiredService<NightlyBackup>();
    private string[] Files(string? folder = null) => Directory.Exists(folder ??= Path.Combine(_data, "backups")) ? [.. Directory.GetFiles(folder).Select(f => Path.GetFileName(f)).Order()] : [];
    private static string Ending(string file) => file[^19..];
    private static DateTimeOffset Utc(string time) => DateTimeOffset.Parse(time + "Z", System.Globalization.CultureInfo.InvariantCulture);
    private Task Change(NightlySettings settings, string now) => Nightly.ChangeAsync(settings, Utc(now));

    /// <summary>Turns it off and on, so that it starts to count from this time.</summary>
    private async Task StartAt(string now, NightlySettings? settings = null)
    {
        await Change(new NightlySettings(On: false), now);
        await Change(settings ?? new NightlySettings(), now);
    }

    [Fact]
    public async Task It_runs_once_a_night_in_the_time_zone_of_the_store()
    {
        await StartAt("2030-01-10T17:00");
        await Nightly.CheckAsync(Utc("2030-01-11T06:59"));
        Assert.Empty(Files());
        await Nightly.CheckAsync(Utc("2030-01-11T07:00"));
        Assert.Equal("2030-01-11-0200.zip", Ending(Assert.Single(Files())));
        await Nightly.CheckAsync(Utc("2030-01-11T07:01"));
        await Nightly.CheckAsync(Utc("2030-01-12T06:59"));
        Assert.Single(Files());
        await Nightly.CheckAsync(Utc("2030-01-12T07:00"));
        Assert.Equal(2, Files().Length);
        Assert.Equal(Utc("2030-01-12T07:00"), Nightly.Status().Last);
    }

    [Fact]
    public async Task A_missed_night_is_made_up_for_after_a_restart()
    {
        await StartAt("2030-01-10T17:00");
        _app.Dispose();
        (_app, _editor) = Start();
        // Off for three nights: that's one backup, not three.
        await Nightly.CheckAsync(Utc("2030-01-13T13:00"));
        await Nightly.CheckAsync(Utc("2030-01-13T13:01"));
        Assert.Equal("2030-01-13-0800.zip", Ending(Assert.Single(Files())));
    }

    [Theory]
    // On this night 02:00 to 03:00 doesn't exist, so 02:30 is 03:30.
    [InlineData("2030-03-09T17:00", "2030-03-10T07:29", "2030-03-10T07:30")]
    // On this night 01:30 comes twice. It runs at the second one, and once.
    [InlineData("2030-11-02T17:00", "2030-11-03T06:29", "2030-11-03T06:30", "01:30")]
    public async Task It_runs_once_when_the_clock_changes(string start, string before, string at, string time = "02:30")
    {
        await StartAt(start, new NightlySettings(Time: time));
        await Nightly.CheckAsync(Utc(before));
        Assert.Empty(Files());
        await Nightly.CheckAsync(Utc(at));
        await Nightly.CheckAsync(Utc(at).AddHours(1));
        await Nightly.CheckAsync(Utc(at).AddHours(20));
        Assert.Single(Files());
    }

    [Fact]
    public async Task Only_its_own_older_files_are_deleted()
    {
        string[] others = ["holiday.zip", "video-board-2020-01-01.zip", "video-board-nightly-OTHER-STORE-2020-01-01-0200.zip"];
        foreach (var name in others) await File.WriteAllTextAsync(Path.Combine(_elsewhere, name), "keep");
        await StartAt("2030-01-01T17:00", new NightlySettings(Keep: 2, Folder: _elsewhere));
        for (var day = 2; day <= 6; day++) await Nightly.CheckAsync(Utc($"2030-01-0{day}T07:00"));
        var own = Files(_elsewhere).Except(others).ToList();
        Assert.Equal(["2030-01-05-0200.zip", "2030-01-06-0200.zip"], own.Select(Ending));
        Assert.Equal(others.Length + 2, Files(_elsewhere).Length);
        Assert.Empty(Files());
        Assert.Equal(own.AsEnumerable().Reverse(), (await _editor.GetFromJsonAsync<List<NightlyFile>>("/api/nightly-backup/files"))!.Select(f => f.Name));
    }

    [Fact]
    public async Task A_failure_is_shown_tried_again_and_deletes_nothing()
    {
        var usb = Path.Combine(_elsewhere, "usb");
        await StartAt("2030-01-10T17:00", new NightlySettings(Keep: 1, Folder: usb));
        await Nightly.CheckAsync(Utc("2030-01-11T07:00"));
        // The drive is gone. A file in its place can't be used as a folder.
        Directory.Move(usb, usb + "-old");
        await File.WriteAllTextAsync(usb, "");

        await Nightly.CheckAsync(Utc("2030-01-12T07:00"));
        var status = (await _editor.GetFromJsonAsync<NightlyStatus>("/api/nightly-backup"))!;
        Assert.Contains(usb, status.Problem);
        Assert.Equal((Utc("2030-01-11T07:00"), Utc("2030-01-12T07:00")), (status.Last, status.ProblemAt));
        // It's still known after a restart.
        _app.Dispose();
        (_app, _editor) = Start();
        Assert.Contains(usb, Nightly.Status().Problem);

        File.Delete(usb);
        Directory.Move(usb + "-old", usb);
        await Nightly.CheckAsync(Utc("2030-01-12T07:30"));
        Assert.Equal("2030-01-11-0200.zip", Ending(Assert.Single(Files(usb))));
        await Nightly.CheckAsync(Utc("2030-01-12T08:00"));
        Assert.Equal("2030-01-12-0300.zip", Ending(Assert.Single(Files(usb))));
        Assert.Null(Nightly.Status().Problem);
    }

    [Fact]
    public async Task Another_folder_after_a_failure_is_used_right_away()
    {
        var usb = Path.Combine(_elsewhere, "usb");
        await StartAt("2030-01-10T17:00", new NightlySettings(Folder: usb));
        Directory.Delete(usb);
        await File.WriteAllTextAsync(usb, "");
        await Nightly.CheckAsync(Utc("2030-01-11T07:00"));
        Assert.NotNull(Nightly.Status().Problem);
        await Change(new NightlySettings(), "2030-01-11T07:10");
        await Nightly.CheckAsync(Utc("2030-01-11T07:11"));
        Assert.Single(Files());
    }

    [Fact]
    public async Task Turned_off_it_does_nothing_and_a_new_time_starts_the_next_night()
    {
        await Change(new NightlySettings(On: false), "2030-01-10T17:00");
        await Nightly.CheckAsync(Utc("2030-01-12T07:00"));
        Assert.Empty(Files());
        await StartAt("2030-01-10T17:00");
        // 09:00 in the store is already over.
        await Change(new NightlySettings(Time: "09:00"), "2030-01-10T18:00");
        await Nightly.CheckAsync(Utc("2030-01-10T18:01"));
        Assert.Empty(Files());
        await Nightly.CheckAsync(Utc("2030-01-11T14:00"));
        Assert.Single(Files());
    }

    [Fact]
    public async Task Wrong_settings_are_refused_and_change_nothing()
    {
        var file = Path.Combine(_elsewhere, "file");
        await File.WriteAllTextAsync(file, "");
        foreach (var wrong in new[] { new NightlySettings(Time: "25:00"), new(Keep: 0), new(Keep: 61), new(Folder: "backups"), new(Folder: _data), new(Folder: Path.Combine(_data, "media")), new(Folder: Path.Combine(file, "sub")) })
            Assert.Equal(HttpStatusCode.BadRequest, (await _editor.PutAsJsonAsync("/api/nightly-backup", wrong)).StatusCode);
        Assert.Equal(new NightlySettings(), Nightly.Status().Settings);
        // Typing the standard folder is the same as leaving it out.
        (await _editor.PutAsJsonAsync("/api/nightly-backup", new NightlySettings(Folder: Path.Combine(_data, "backups") + Path.DirectorySeparatorChar))).EnsureSuccessStatusCode();
        Assert.Null(Nightly.Status().Settings.Folder);
        Assert.Empty(Files());
    }

    [Fact]
    public async Task A_damaged_settings_file_does_not_stop_the_server()
    {
        _app.Dispose();
        await File.WriteAllTextAsync(Path.Combine(_data, "nightly-backup.json"), """{"settings":{"keep":0}}""");
        (_app, _editor) = Start();
        Assert.Equal(new NightlySettings(), Nightly.Status().Settings);
    }

    [Fact]
    public async Task It_can_be_restored_and_what_was_left_half_done_goes()
    {
        await _editor.PutAsJsonAsync("/api/items/1", new Item { Name = "Soup", Price = 4m });
        (await _editor.PostAsync("/api/nightly-backup", null)).EnsureSuccessStatusCode();
        var name = Assert.Single(Files());
        await File.WriteAllTextAsync(Path.Combine(_data, "backups", $"{name}.{Guid.NewGuid():N}.tmp"), "half");
        await Nightly.RunAsync(Utc("2030-01-11T07:00"));
        Assert.Equal(2, Files().Length);

        (await _editor.DeleteAsync("/api/items/1")).EnsureSuccessStatusCode();
        var report = await (await _editor.PostAsync($"/api/nightly-backup/files/{name}", null)).Content.ReadFromJsonAsync<BackupReport>();
        Assert.Equal("Soup", Assert.Single(report!.Replace.Items.Added));
        (await _editor.PostAsync($"/api/restore/{report.Id}?replace=true", null)).EnsureSuccessStatusCode();
        Assert.Equal("Soup", Assert.Single((await _editor.GetFromJsonAsync<List<Item>>("/api/items"))!).Name);
        Assert.Contains(name, Files());

        foreach (var other in new[] { "edit-key.txt", "..%2Fedit-key.txt", name.Replace(".zip", ".txt"), name.Replace(name[^19..], "2001-01-01-0200.zip") })
            Assert.Equal(HttpStatusCode.NotFound, (await _editor.PostAsync($"/api/nightly-backup/files/{other}", null)).StatusCode);
    }
}
