using DmOffice.Core;

namespace DmOffice.Tests;

/// <summary>Bedienung von „restore“: benutzer:/pfad wie rclone und Wahl des Stands nach Datum.</summary>
public class RestoreToolTests
{
    [Fact]
    public void Restore_bereitet_Unterordner_vor()
    {
        var root = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N"));
        try
        {
            var target = Path.Combine(root, "first", "second");
            Assert.True(RestoreTool.RestoreDirectory(target));
            Assert.True(Directory.Exists(target));
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void Restore_ueberspringt_Verzeichnisverweise()
    {
        if (!OperatingSystem.IsLinux()) return;
        var root = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N"));
        var other = Path.Combine(root, "other");
        Directory.CreateDirectory(other);
        try
        {
            var link = Path.Combine(root, "link");
            Directory.CreateSymbolicLink(link, other);
            Assert.False(RestoreTool.RestoreDirectory(Path.Combine(link, "child")));
            Assert.False(Directory.Exists(Path.Combine(other, "child")));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Theory]
    [InlineData("anna:/Verträge/x.pdf", "anna", "/Verträge/x.pdf")]
    [InlineData("anna:", "anna", "")]
    [InlineData("anna:Verträge", "anna", "Verträge")]
    public void Benutzer_und_Pfad(string arg, string user, string path) => Assert.Equal((user, path), RestoreTool.UserPath(arg));

    [Theory]
    [InlineData("werkzeug/probe.txt")]
    [InlineData(@"C:\out")]
    [InlineData("C:/out")]
    [InlineData(":ohne")]
    public void Kein_Benutzer(string arg) => Assert.Null(RestoreTool.UserPath(arg));

    [Fact]
    public void Stand_nach_Datum()
    {
        var a = new S3Backup.Stand("k1", "a", new DateTime(2026, 11, 3, 2, 0, 0, DateTimeKind.Utc), 1);
        var b = new S3Backup.Stand("k2", "b", new DateTime(2026, 11, 4, 2, 0, 0, DateTimeKind.Utc), 1);
        var c = new S3Backup.Stand("k3", "c", new DateTime(2026, 11, 6, 2, 0, 0, DateTimeKind.Utc), 1);
        List<S3Backup.Stand> all = [a, b, c];
        Assert.Equal("c", RestoreTool.Pick(all, null)!.Name);
        Assert.Equal("b", RestoreTool.Pick(all, "2026-11-05")!.Name);
        Assert.Equal("b", RestoreTool.Pick(all, "2026-11-04")!.Name);
        Assert.Null(RestoreTool.Pick(all, "2026-11-01"));
        Assert.Throws<ArgumentException>(() => RestoreTool.Pick(all, "gestern"));
    }

    /// <summary>Ein Tag mit Zeitzone reicht bis zu seinem Ende; eine Uhrzeit ohne Tag ist keine Angabe.</summary>
    [Fact]
    public void Stand_nach_Tag_mit_Zeitzone_und_Uhrzeit_ohne_Tag()
    {
        var a = new S3Backup.Stand("k1", "a", new DateTime(2026, 11, 3, 14, 0, 0, DateTimeKind.Utc), 1);
        var b = new S3Backup.Stand("k2", "b", new DateTime(2026, 11, 4, 14, 0, 0, DateTimeKind.Utc), 1);
        var c = new S3Backup.Stand("k3", "c", new DateTime(2026, 11, 5, 14, 0, 0, DateTimeKind.Utc), 1);
        List<S3Backup.Stand> all = [a, b, c];
        foreach (var at in new[] { "2026-11-04Z", "2026-11-04 Z", "2026-11-04+01:00", "2026-11-04T14:00Z", "2026-11-04T15:00+01:00", "2026-11-04T14:00:00Z" }) Assert.Equal("b", RestoreTool.Pick(all, at)?.Name);
        Assert.Equal("a", RestoreTool.Pick(all, "2026-11-04T13:59Z")!.Name);
        foreach (var at in new[] { "03:00", "3:00", "03:00Z", "14:00:00" }) Assert.Throws<ArgumentException>(() => RestoreTool.Pick(all, at));
    }

    /// <summary>Arbeitsordner mit ausgepacktem Stand und Schlüssel: nur für den eigenen Benutzer.</summary>
    [Fact]
    public void Arbeitsordner_nur_fuer_den_eigenen_Benutzer()
    {
        var dir = StandReader.PrivateDir("dmoffice-test-");
        try
        {
            Assert.True(Directory.Exists(dir));
            if (!OperatingSystem.IsWindows()) Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute, File.GetUnixFileMode(dir));
        }
        finally { Directory.Delete(dir); }
    }

    /// <summary>„stands“ zeigt nur Minuten: Mit dieser Angabe kommt genau der angezeigte Stand, mit Sekunden gilt die Sekunde.</summary>
    [Fact]
    public void Stand_nach_Uhrzeit_ohne_Sekunden_gilt_bis_zum_Ende_der_Minute()
    {
        var a = new S3Backup.Stand("k1", "a", new DateTime(2026, 11, 4, 14, 46, 51, DateTimeKind.Utc), 1);
        var b = new S3Backup.Stand("k2", "b", new DateTime(2026, 11, 4, 14, 50, 14, DateTimeKind.Utc), 1);
        List<S3Backup.Stand> all = [a, b];
        foreach (var s in all)
            foreach (var form in new[] { "yyyy-MM-dd HH:mm", "yyyy-MM-ddTHH:mm", "yyyy-MM-ddTHH:mmzzz" })
                Assert.Equal(s.Name, RestoreTool.Pick(all, new DateTimeOffset(s.Created).ToLocalTime().ToString(form, System.Globalization.CultureInfo.InvariantCulture))!.Name);
        string At(DateTime t) => t.ToLocalTime().ToString("yyyy-MM-ddTHH:mm:ss", System.Globalization.CultureInfo.InvariantCulture);
        Assert.Equal("b", RestoreTool.Pick(all, At(b.Created))!.Name);
        Assert.Equal("a", RestoreTool.Pick(all, At(b.Created.AddSeconds(-1)))!.Name);
        Assert.Null(RestoreTool.Pick(all, a.Created.AddMinutes(-1).ToLocalTime().ToString("yyyy-MM-ddTHH:mm", System.Globalization.CultureInfo.InvariantCulture)));
    }
}
