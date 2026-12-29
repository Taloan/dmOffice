using System.Text;
using DmOffice.Storage;

namespace DmOffice.Tests;

/// <summary>Test gegen einen echten SFTP-Server: Ohne DMOFFICE_SFTP_TEST erscheint er im Ergebnis als übersprungen, nicht als bestanden.</summary>
public sealed class SftpServerFactAttribute : FactAttribute
{
    public const string Variable = "DMOFFICE_SFTP_TEST";
    public SftpServerFactAttribute()
    {
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable(Variable))) Skip = "braucht einen SFTP-Server in " + Variable + " (sftp://benutzer:passwort@server:port/ordner)";
    }
}

/// <summary>Wie <see cref="SftpServerFactAttribute"/>, dazu ein privater SSH-Schlüssel für dasselbe Konto (Datei).</summary>
public sealed class SftpKeyFactAttribute : FactAttribute
{
    public const string Variable = "DMOFFICE_SFTP_TEST_KEY";
    public SftpKeyFactAttribute()
    {
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable(Variable)) || string.IsNullOrEmpty(Environment.GetEnvironmentVariable(SftpServerFactAttribute.Variable)))
            Skip = $"braucht {SftpServerFactAttribute.Variable} und in {Variable} die Datei mit dem privaten Schlüssel";
    }
}

/// <summary>
/// SFTP-Treiber: Adressen, Verbindungszahl, Schlüsselpaar, gemerkte Server-Schlüssel. Der echte Durchlauf läuft nur mit
/// DMOFFICE_SFTP_TEST=„sftp://benutzer:passwort@server:port/ordner“ (etwa ein atmoz/sftp-Container), sonst wird er übersprungen.
/// </summary>
[Collection("server")]
public class SftpDriverTests
{
    [Fact]
    public void Adresse_zerlegen_mit_Port_Ordner_und_Verbindungen()
    {
        Assert.True(SftpDriver.TryParse("sftp://box.example.org:23/backup/dm?connections=6", out var h, out var p, out var r, out var c));
        Assert.Equal(("box.example.org", 23, "/backup/dm", 6), (h, p, r, c));
        Assert.True(SftpDriver.TryParse("sftp://nas.example.org/~/dmoffice", out h, out p, out r, out c));
        Assert.Equal(("nas.example.org", 22, "dmoffice", SftpDriver.DefaultConnections), (h, p, r, c));
        Assert.True(SftpDriver.TryParse("sftp://nas.example.org?connections=99", out _, out _, out r, out c));
        Assert.Equal(("", SftpDriver.MaxConnections), (r, c));
        Assert.False(SftpDriver.TryParse("https://nas.example.org/dav", out _, out _, out _, out _));
        Assert.Contains("connections=3", SftpDriver.WithConnections("sftp://nas.example.org/x?connections=9", 3));
        Assert.DoesNotContain("connections=9", SftpDriver.WithConnections("sftp://nas.example.org/x?connections=9", 3));
        Assert.True(RemoteDrivers.IsSftp(" SFTP://x"));
    }

    [Fact]
    public void Eigene_SFTP_Ordner_haben_einen_eigenen_Schalter()
    {
        var before = DmOffice.Core.Features.InReleaseOff.ToList();
        DmOffice.Core.Features.Set(before.Where(x => x != DmOffice.Core.Features.Sftp));
        try
        {
            var s = new DmOffice.Core.ServerSettings { ExternalWebDavForUsers = true, ExternalSftpForUsers = false };
            Assert.True(ExternalFolders.KindAllowed(s, "https://cloud.example.org/dav/"));
            Assert.False(ExternalFolders.KindAllowed(s, "sftp://nas.example.org/x"));
            s.ExternalWebDavForUsers = false; s.ExternalSftpForUsers = true;
            Assert.False(ExternalFolders.KindAllowed(s, "https://cloud.example.org/dav/"));
            Assert.True(ExternalFolders.KindAllowed(s, "sftp://nas.example.org/x"));
            // Ohne freigeschaltete Funktion nie
            DmOffice.Core.Features.Set([.. before, DmOffice.Core.Features.Sftp]);
            Assert.False(ExternalFolders.KindAllowed(s, "sftp://nas.example.org/x"));
        }
        finally { DmOffice.Core.Features.Set(before); }
    }

    [Fact]
    public void Erzeugter_Schluessel_ist_lesbar_und_oeffentlicher_Teil_im_OpenSSH_Format()
    {
        var (priv, pub) = SftpDriver.NewKeyPair();
        Assert.True(SftpDriver.IsPrivateKey(priv));
        Assert.StartsWith("ssh-rsa AAAA", pub);
        using var key = new Renci.SshNet.PrivateKeyFile(new MemoryStream(Encoding.UTF8.GetBytes(priv)));
        Assert.NotNull(key.Key);
    }

    [Fact]
    public void Server_Schluessel_wird_gemerkt_und_ein_anderer_abgelehnt()
    {
        var before = SftpDriver.KnownHosts;
        SftpDriver.KnownHosts = Path.Combine(Directory.CreateTempSubdirectory("dmsftp").FullName, "hosts.json");
        try
        {
            Assert.True(SftpDriver.TrustHost("Box.example.org", 23, "SHA256:aaa", out var known));
            Assert.Null(known);
            Assert.True(SftpDriver.TrustHost("box.example.org", 23, "SHA256:aaa", out _));
            Assert.False(SftpDriver.TrustHost("box.example.org", 23, "SHA256:bbb", out known));
            Assert.Equal("SHA256:aaa", known);
            Assert.True(SftpDriver.TrustHost("box.example.org", 22, "SHA256:bbb", out _));   // anderer Port: eigener Eintrag
            SftpDriver.ForgetHost("box.example.org", 23);
            Assert.True(SftpDriver.TrustHost("box.example.org", 23, "SHA256:bbb", out _));
        }
        finally { SftpDriver.KnownHosts = before; }
    }

    [SftpServerFact]
    public async Task Echter_Server_alle_Operationen_und_Verbindungsgrenze()
    {
        var env = Environment.GetEnvironmentVariable(SftpServerFactAttribute.Variable)!;
        var u = new Uri(env);
        var (user, pass) = (Uri.UnescapeDataString(u.UserInfo.Split(':')[0]), Uri.UnescapeDataString(u.UserInfo.Split(':', 2)[1]));
        var url = $"sftp://{u.Host}:{u.Port}{u.AbsolutePath}?connections=2";
        var before = SftpDriver.KnownHosts;
        SftpDriver.KnownHosts = Path.Combine(Directory.CreateTempSubdirectory("dmsftp").FullName, "hosts.json");
        try
        {
            // [feature:sftptrust]
            if (DmOffice.Core.Features.On(DmOffice.Core.Features.SftpTrust))
            {
                SftpDriver.TryParse(url, out var h, out var p, out _, out _);
                SftpDriver.ConfirmHost(h, p, (await SftpDriver.ProbeHostAsync(h, p, null, default)).Fingerprint);
            }
            // [/feature:sftptrust]
            using var d = new SftpDriver(url, user, pass);
            var dir = "t" + Guid.NewGuid().ToString("N")[..8];
            await d.MkdirAsync(dir + "/a/b", default);
            await d.WriteAsync(dir + "/a/b/x.txt", new MemoryStream(Encoding.UTF8.GetBytes("Hallo SFTP")), default);
            await d.WriteAsync(dir + "/a/b/x.txt", new MemoryStream(Encoding.UTF8.GetBytes("Hallo nochmal")), default);   // ersetzt
            var list = await d.ListAsync(dir + "/a/b", default);
            Assert.Equal("x.txt", Assert.Single(list).Name);   // keine vorläufigen Dateien übrig
            Assert.Equal(13, list[0].Size);
            Assert.Equal("nochmal", Encoding.UTF8.GetString(await d.ReadRangeAsync(dir + "/a/b/x.txt", 6, 7, default)));
            await using (var s = await d.OpenReadAsync(dir + "/a/b/x.txt", default))
                Assert.Equal("Hallo nochmal", await new StreamReader(s).ReadToEndAsync());
            var t = new DateTime(2020, 5, 6, 7, 8, 9, DateTimeKind.Utc);
            await d.SetModifiedAsync(dir + "/a/b/x.txt", t, default);
            Assert.Equal(t, (await d.StatAsync(dir + "/a/b/x.txt", default))!.Modified);
            // Umbenennen scheitert (am Ziel liegt ein Ordner mit Inhalt): Fehler, aber keine Zwischendatei .dmtmp-… bleibt liegen
            await d.WriteAsync(dir + "/z/belegt/f.txt", new MemoryStream(Encoding.UTF8.GetBytes("x")), default);
            await Assert.ThrowsAnyAsync<Exception>(() => d.WriteAsync(dir + "/z/belegt", new MemoryStream(Encoding.UTF8.GetBytes("neu")), default));
            Assert.Equal(["belegt"], (await d.ListAsync(dir + "/z", default)).Select(e => e.Name));
            await d.MoveAsync(dir + "/a/b/x.txt", dir + "/c/y.txt", default);
            Assert.Null(await d.StatAsync(dir + "/a/b/x.txt", default));
            // Mehr gleichzeitige Zugriffe als Verbindungen: warten, nicht scheitern
            await Task.WhenAll(Enumerable.Range(0, 8).Select(i => d.WriteAsync($"{dir}/p/{i}.txt", new MemoryStream(Encoding.UTF8.GetBytes("n" + i)), default)));
            Assert.Equal(8, (await d.ListAsync(dir + "/p", default)).Count);
            await Assert.ThrowsAsync<KeyNotFoundException>(() => d.ListAsync(dir + "/fehlt", default));
            await d.DeleteAsync(dir, default);
            Assert.Null(await d.StatAsync(dir, default));

            // Falsches Passwort: verständlicher Fehler
            using var wrong = new SftpDriver(url, user, "falsch");
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => wrong.ListAsync("", default));
        }
        finally { SftpDriver.KnownHosts = before; }
    }

    /// <summary>Gleichzeitige Anmeldungen mit SSH-Schlüssel stören sich nicht: jede Runde öffnet vier neue Verbindungen auf einmal.</summary>
    [SftpKeyFact]
    public async Task Echter_Server_viele_Anmeldungen_gleichzeitig_mit_Schluessel()
    {
        var u = new Uri(Environment.GetEnvironmentVariable(SftpServerFactAttribute.Variable)!);
        var user = Uri.UnescapeDataString(u.UserInfo.Split(':')[0]);
        var key = (await File.ReadAllTextAsync(Environment.GetEnvironmentVariable(SftpKeyFactAttribute.Variable)!)).Trim();
        var url = $"sftp://{u.Host}:{u.Port}{u.AbsolutePath}?connections=4";
        var before = SftpDriver.KnownHosts;
        SftpDriver.KnownHosts = Path.Combine(Directory.CreateTempSubdirectory("dmsftp").FullName, "hosts.json");
        try
        {
            // [feature:sftptrust]
            if (DmOffice.Core.Features.On(DmOffice.Core.Features.SftpTrust))
                SftpDriver.ConfirmHost(u.Host, u.Port, (await SftpDriver.ProbeHostAsync(u.Host, u.Port, null, default)).Fingerprint);
            // [/feature:sftptrust]
            for (var round = 1; round <= 30; round++)
            {
                // Leerzeilen am Ende: derselbe Schlüssel, für den Treiber aber ein anderes Ziel ohne ruhende Verbindungen
                using var d = new SftpDriver(url, user, key + new string('\n', round));
                await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => d.ListAsync("", default)));
            }
        }
        finally { SftpDriver.KnownHosts = before; }
    }

    [Fact]
    public void Ungueltiger_Schluessel_wird_sofort_gemeldet() =>
        Assert.ThrowsAny<Exception>(() => new SftpDriver("sftp://nas.example.org/x", "u", "-----BEGIN OPENSSH PRIVATE KEY-----\nkaputt\n-----END OPENSSH PRIVATE KEY-----"));

    [Fact]
    public void Loeschen_erkennt_Pfade_die_ueber_eine_Verknuepfung_fuehren()
    {
        // Ohne Verknüpfung liegt der Eintrag unter dem wirklichen Ort der Wurzel - auch im Stamm des Servers und im Arbeitsordner
        Assert.True(SftpDriver.NoLinkOnTheWay("/home/u/dm", "Projekt/a.txt", "/home/u/dm/Projekt/a.txt"));
        Assert.True(SftpDriver.NoLinkOnTheWay("/", "Projekt", "/Projekt"));
        Assert.True(SftpDriver.NoLinkOnTheWay("/home/u/.", "Projekt", "/home/u/Projekt"));
        // Umlaute zerlegt (so nennt sie ein Mac) oder zusammengesetzt: derselbe Ort
        Assert.True(SftpDriver.NoLinkOnTheWay("/home/u/dm", "Bücher/ä.txt", "/home/u/dm/Bu\u0308cher/a\u0308.txt"));
        // Der Eintrag selbst oder ein Ordner auf dem Weg ist eine Verknüpfung: Der wirkliche Ort ist ein anderer
        Assert.False(SftpDriver.NoLinkOnTheWay("/home/u/dm", "Projekt/daten", "/srv/andere"));
        Assert.False(SftpDriver.NoLinkOnTheWay("/home/u/dm", "Projekt/daten/x.txt", "/srv/andere/x.txt"));
        Assert.False(SftpDriver.NoLinkOnTheWay("/home/u/dm", "Projekt/daten", "/home/u/dm/Anderes"));
        Assert.False(SftpDriver.NoLinkOnTheWay("/home/u/dm", "Projekt", "/home/u/dm/projekt"));
    }

    [Fact]
    public void Schreiben_und_Verschieben_nur_wo_keine_Verknuepfung_liegt()
    {
        const string root = "/home/u/dm";
        // Neuer Eintrag in der Wurzel oder in einem Ordner, der dort liegt, wo sein Pfad hinführt
        Assert.True(SftpDriver.NoLinkAt(root, "neu.txt", null, null));
        Assert.True(SftpDriver.NoLinkAt(root, "Projekt/neu.txt", "/home/u/dm/Projekt", null));
        // Vorhandene Datei oder vorhandener Ordner an ihrem Ort: ersetzen und umbenennen erlaubt
        Assert.True(SftpDriver.NoLinkAt(root, "Projekt/a.txt", "/home/u/dm/Projekt", ("/home/u/dm/Projekt/a.txt", false)));
        Assert.True(SftpDriver.NoLinkAt("/home/u/.", "a.txt", null, ("/home/u/a.txt", false)));
        // Unter dem Namen liegt eine Verknüpfung auf eine Datei woanders: Der Server nennt deren Ort
        Assert.False(SftpDriver.NoLinkAt(root, "Projekt/datei", "/home/u/dm/Projekt", ("/srv/andere/bleibt.txt", false)));
        // Eine Verknüpfung, deren Ziel fehlt: Schreiben legte die Datei am Ziel an
        Assert.False(SftpDriver.NoLinkAt(root, "Projekt/datei", "/home/u/dm/Projekt", ("/home/u/dm/Projekt/datei", true)));
        // Der Ordner selbst ist eine Verknüpfung oder liegt hinter einer
        Assert.False(SftpDriver.NoLinkAt(root, "Projekt/daten/neu.txt", "/srv/andere", null));
        Assert.False(SftpDriver.NoLinkAt(root, "Projekt/daten/tief/neu.txt", "/srv/andere/tief", ("/srv/andere/tief/neu.txt", false)));
        // Ohne Angabe zum Ordner wird nicht geschrieben
        Assert.False(SftpDriver.NoLinkAt(root, "Projekt/neu.txt", null, null));
    }

    [SftpServerFact]
    public async Task Echter_Server_Loeschen_folgt_keiner_Verknuepfung()
    {
        var env = Environment.GetEnvironmentVariable(SftpServerFactAttribute.Variable)!;
        var u = new Uri(env);
        var (user, pass) = (Uri.UnescapeDataString(u.UserInfo.Split(':')[0]), Uri.UnescapeDataString(u.UserInfo.Split(':', 2)[1]));
        var url = $"sftp://{u.Host}:{u.Port}{u.AbsolutePath}";
        var before = SftpDriver.KnownHosts;
        SftpDriver.KnownHosts = Path.Combine(Directory.CreateTempSubdirectory("dmsftp").FullName, "hosts.json");
        try
        {
            SftpDriver.TryParse(url, out var h, out var p, out var root, out _);
            // [feature:sftptrust]
            if (DmOffice.Core.Features.On(DmOffice.Core.Features.SftpTrust))
                SftpDriver.ConfirmHost(h, p, (await SftpDriver.ProbeHostAsync(h, p, null, default)).Fingerprint);
            // [/feature:sftptrust]
            using var d = new SftpDriver(url, user, pass);
            var id = Guid.NewGuid().ToString("N")[..8];
            var (dir, outside) = ("projekt" + id, "aussen" + id);
            await d.WriteAsync(outside + "/bleibt.txt", new MemoryStream(Encoding.UTF8.GetBytes("bleibt")), default);
            await d.WriteAsync(outside + "/tief/auch.txt", new MemoryStream(Encoding.UTF8.GetBytes("auch")), default);
            await d.WriteAsync(dir + "/drin.txt", new MemoryStream(Encoding.UTF8.GetBytes("weg")), default);
            await d.WriteAsync(dir + "/unter/drin.txt", new MemoryStream(Encoding.UTF8.GetBytes("weg")), default);

            // Im Ordner liegen Verknüpfungen auf einen Ordner und auf eine Datei außerhalb (der Treiber legt keine an: eigene Verbindung)
            using (var raw = new Renci.SshNet.SftpClient(h, p, user, pass))
            {
                raw.HostKeyReceived += (_, e) => e.CanTrust = true;
                raw.Connect();
                var at = root.Length == 0 ? "" : root + "/";
                void Link(string target, string link)
                {
                    // Server lesen die beiden Angaben in unterschiedlicher Reihenfolge
                    try { raw.SymbolicLink(at + target, at + link); }
                    catch (Renci.SshNet.Common.SshException) { raw.SymbolicLink(at + link, at + target); }
                }
                Link(outside, dir + "/daten");
                Link(outside + "/bleibt.txt", dir + "/unter/datei");
                Assert.Contains(raw.ListDirectory(at + dir), f => f.Name == "daten" && f.IsSymbolicLink);
                Assert.Contains(raw.ListDirectory(at + dir + "/unter"), f => f.Name == "datei" && f.IsSymbolicLink);
            }

            // Schreiben, Ordner anlegen und Verschieben: nie unter dem Namen einer Verknüpfung und nie durch eine hindurch
            static MemoryStream New() => new(Encoding.UTF8.GetBytes("neu"));
            async Task Refused(string message, Func<Task> act) => Assert.Equal(message, (await Assert.ThrowsAsync<UnauthorizedAccessException>(act)).Message);
            await Refused(SftpDriver.LinkInWritePath, () => d.WriteAsync(dir + "/unter/datei", New(), default));
            await Refused(SftpDriver.LinkInWritePath, () => d.WriteAsync(dir + "/daten/neu.txt", New(), default));
            await Refused(SftpDriver.LinkInWritePath, () => d.WriteAsync(dir + "/daten/bleibt.txt", New(), default));
            await Refused(SftpDriver.LinkInWritePath, () => d.MkdirAsync(dir + "/daten/neuer-ordner", default));
            await Refused(SftpDriver.LinkInMovePath, () => d.MoveAsync(dir + "/drin.txt", dir + "/unter/datei", default));
            await Refused(SftpDriver.LinkInMovePath, () => d.MoveAsync(dir + "/unter/datei", dir + "/geholt.txt", default));
            await Refused(SftpDriver.LinkInMovePath, () => d.MoveAsync(dir + "/daten", dir + "/daten2", default));
            await Refused(SftpDriver.LinkInWritePath, () => d.MoveAsync(dir + "/drin.txt", dir + "/daten/drin.txt", default));
            Assert.Equal(["bleibt.txt", "tief"], (await d.ListAsync(outside, default)).Select(e => e.Name).Order());
            await using (var s = await d.OpenReadAsync(outside + "/bleibt.txt", default))
                Assert.Equal("bleibt", await new StreamReader(s).ReadToEndAsync());
            Assert.NotNull(await d.StatAsync(dir + "/drin.txt", default));
            // Daneben geht alles wie gewohnt
            await d.WriteAsync(dir + "/unter/drin.txt", New(), default);
            await d.MoveAsync(dir + "/unter/drin.txt", dir + "/unter/umbenannt.txt", default);
            Assert.Equal(3, (await d.StatAsync(dir + "/unter/umbenannt.txt", default))!.Size);

            // Ein Pfad, der über die Verknüpfung führt, wird nicht gelöscht
            Assert.Equal(SftpDriver.LinkInPath, (await Assert.ThrowsAsync<UnauthorizedAccessException>(() => d.DeleteAsync(dir + "/daten/bleibt.txt", default))).Message);
            Assert.NotNull(await d.StatAsync(outside + "/bleibt.txt", default));

            // Den Ordner löschen: Er ist samt den Verknüpfungen weg, ihre Ziele sind unberührt
            await d.DeleteAsync(dir, default);
            Assert.Null(await d.StatAsync(dir, default));
            Assert.Equal(["bleibt.txt", "tief"], (await d.ListAsync(outside, default)).Select(e => e.Name).Order());
            await using (var s = await d.OpenReadAsync(outside + "/bleibt.txt", default))
                Assert.Equal("bleibt", await new StreamReader(s).ReadToEndAsync());
            Assert.NotNull(await d.StatAsync(outside + "/tief/auch.txt", default));
            await d.DeleteAsync(outside, default);
        }
        finally { SftpDriver.KnownHosts = before; }
    }

    [Fact]
    public void Nachfragen_beim_Ziel_gedrosselt()
    {
        // Weit zurückliegende Zeit: die übrigen Tests räumen diese Einträge beim nächsten Aufruf wieder weg
        var t0 = new DateTime(2001, 1, 1, 12, 0, 0, DateTimeKind.Utc);
        for (var i = 0; i < SftpDriver.MaxProbes; i++) Assert.True(SftpDriver.MayProbe(t0.AddSeconds(i)));
        Assert.False(SftpDriver.MayProbe(t0.AddMinutes(1)));
        Assert.True(SftpDriver.MayProbe(t0 + SftpDriver.ProbeWindow + TimeSpan.FromMinutes(1)));
    }

    [Fact]
    public async Task FTP_Server_an_der_Adresse_wird_erkannt()
    {
        Assert.Null(SftpDriver.OtherServerText("SSH-2.0-OpenSSH_9.6\r\n"));
        Assert.Null(SftpDriver.OtherServerText(""));
        Assert.Contains("FTP-Server", SftpDriver.OtherServerText("220---------- Welcome to Pure-FTPd ----------\r\n"));
        Assert.Contains("kein SFTP-Server", SftpDriver.OtherServerText("HTTP/1.1 400 Bad Request\r\n"));
        // Echter Ablauf: ein Dienst, der sich wie ein FTP-Server meldet
        var listener = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        listener.Start();
        var port = ((System.Net.IPEndPoint)listener.LocalEndpoint).Port;
        var serve = Task.Run(async () =>
        {
            using var c = await listener.AcceptTcpClientAsync();
            var hello = System.Text.Encoding.ASCII.GetBytes("220 FTP ready\r\n");
            await c.GetStream().WriteAsync(hello);
            await Task.Delay(500);
        });
        try { Assert.Contains("FTP-Server", await SftpDriver.OtherServer("127.0.0.1", port, default)); }
        finally { await serve; listener.Stop(); }
    }

    [Fact]
    public void Pause_nach_Fehlversuchen_waechst_bis_zur_Grenze()
    {
        Assert.Equal(TimeSpan.FromSeconds(30), SftpDriver.PauseAfter(1));
        Assert.Equal(TimeSpan.FromSeconds(60), SftpDriver.PauseAfter(2));
        Assert.Equal(SftpDriver.MaxPause, SftpDriver.PauseAfter(8));
        Assert.Equal(SftpDriver.MaxPause, SftpDriver.PauseAfter(500));
    }

    [Fact]
    public async Task Gescheitertes_Ziel_wird_nicht_dauernd_angefragt()
    {
        // Server, der annimmt und gleich schließt: zählt, wie oft dmOffice anklopft
        var listener = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        listener.Start();
        var port = ((System.Net.IPEndPoint)listener.LocalEndpoint).Port;
        int accepted = 0;
        using var stop = new CancellationTokenSource();
        var serve = Task.Run(async () =>
        {
            try { while (true) { using var c = await listener.AcceptTcpClientAsync(stop.Token); Interlocked.Increment(ref accepted); } }
            catch (OperationCanceledException) { }
        });
        try
        {
            var url = $"sftp://127.0.0.1:{port}/x";
            using (var first = new SftpDriver(url, "u", "pw-" + Guid.NewGuid()))
            {
                await Assert.ThrowsAnyAsync<Exception>(() => first.ListAsync("", default));
                var after = Volatile.Read(ref accepted);
                Assert.True(after >= 1);
                // Ein zweiter Treiber zum selben Ziel (andere Funktion) wartet die Pause ab, ohne den Server zu fragen
                var secret = "pw-x";
                using var a = new SftpDriver(url, "v", secret);
                await Assert.ThrowsAnyAsync<Exception>(() => a.ListAsync("", default));
                var afterA = Volatile.Read(ref accepted);
                using var b = new SftpDriver(url, "v", secret);
                var e = await Assert.ThrowsAsync<IOException>(() => b.ListAsync("", default));
                Assert.Contains("nächster Versuch", e.Message);
                Assert.Equal(afterA, Volatile.Read(ref accepted));
                // Auf Wunsch sofort neu versuchen
                b.RetryNow();
                await Assert.ThrowsAnyAsync<Exception>(() => b.ListAsync("", default));
                Assert.True(Volatile.Read(ref accepted) > afterA);
            }
        }
        finally { stop.Cancel(); listener.Stop(); await serve; }
    }
}
