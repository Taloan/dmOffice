using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Mail;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Nachgebauter Dienst auf 127.0.0.1: prüft Unterschrift, Arbeitsnachweis und Aufbau wie im Protokoll, merkt sich die Stimmen und liefert eine
/// Liste mit Versionen. Lässt sich verlangsamen, stören und sperren.</summary>
public sealed class FraudService : IDisposable
{
    private readonly WebApplication _app;
    private readonly Dictionary<(string K, string H), (string C, int Count, long Version)> _list = new();
    private readonly List<(long Version, string K, string H)> _gone = new();
    private readonly object _lock = new();
    public string Url { get; }
    public string Epoch = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
    public long Version = 1;
    public int Bits = 1;
    public ConcurrentDictionary<string, byte[]> Keys { get; } = new();
    public ConcurrentDictionary<(string Id, string K, string H), FraudClient.Tally> Votes { get; } = new();
    public ConcurrentQueue<string> Lists { get; } = new();
    public ConcurrentQueue<string> Reports { get; } = new();
    public ConcurrentQueue<string> Problems { get; } = new();
    public int Registrations;
    public TimeSpan Slow = TimeSpan.Zero;
    public int Fail;
    /// <summary>Verarbeitet die nächste Meldung, die Antwort geht verloren.</summary>
    public bool Lose;
    /// <summary>So viele Merkmale nimmt der Dienst noch an, dann 429; größere Meldungen als MaxItems: 413.</summary>
    public int Allowance = int.MaxValue, MaxItems = 200;
    public bool Blocked;
    /// <summary>false: wie ein Dienst vor den Paaren - lehnt jede Meldung ab, in der eines steht, und übergeht „pairs=1“.</summary>
    public bool Pairs = true;
    public string? Garbage;
    public int Total => Lists.Count + Reports.Count + Registrations;

    public FraudService()
    {
        var b = WebApplication.CreateSlimBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        b.Logging.ClearProviders();
        b.WebHost.UseUrls("http://127.0.0.1:0");
        _app = b.Build();
        _app.MapPost("/api/fraud/register", Register);
        _app.MapPost("/api/fraud/reports", Report);
        _app.MapGet("/api/fraud/list", List);
        _app.Start();
        Url = _app.Urls.First();
    }

    public void Put(string k, string h, string c = "junk", int count = 3) { lock (_lock) _list[(k, h)] = (c, count, ++Version); }
    public void Put(IEnumerable<FraudMark> marks, string c = "junk") { foreach (var m in marks) Put(m.Kind, m.Hash, c); }
    public void Remove(string k, string h) { lock (_lock) if (_list.Remove((k, h))) _gone.Add((++Version, k, h)); }

    private async Task<bool> Trouble(HttpContext x)
    {
        // Nichts, was die Installation sonst verriete
        foreach (var k in x.Request.Headers.Keys.Except(["Host", "Accept-Encoding", "Content-Type", "Content-Length", "X-Fraud-Signature", "X-Fraud-Id", "X-Fraud-Time"], StringComparer.OrdinalIgnoreCase))
            Problems.Enqueue("Kopfzeile " + k);
        if (Slow > TimeSpan.Zero) await Task.Delay(Slow, x.RequestAborted);
        if (Fail == 0) return false;
        x.Response.StatusCode = Fail;
        return true;
    }

    private static async Task Error(HttpContext x, int status, string code) { x.Response.StatusCode = status; await x.Response.WriteAsJsonAsync(new { error = code, message = code }); }

    private static async Task<byte[]> Body(HttpContext x) { var ms = new MemoryStream(); await x.Request.Body.CopyToAsync(ms); return ms.ToArray(); }

    private static bool Signed(byte[] spki, string prefix, string at, byte[] body, string? signature)
    {
        using var key = ECDsa.Create();
        key.ImportSubjectPublicKeyInfo(spki, out _);
        return key.VerifyData(Encoding.UTF8.GetBytes($"{prefix}\n{at}\n{Convert.ToHexString(SHA256.HashData(body)).ToLowerInvariant()}"), Convert.FromBase64String(signature ?? ""), HashAlgorithmName.SHA256);
    }

    private async Task Register(HttpContext x)
    {
        Interlocked.Increment(ref Registrations);
        if (await Trouble(x)) return;
        if (Blocked) { await Error(x, 403, "fraud-blocked"); return; }
        var body = await Body(x);
        var o = JsonDocument.Parse(body).RootElement;
        var spki = Convert.FromBase64String(o.GetProperty("key").GetString()!);
        var at = o.GetProperty("at").GetInt64();
        if (o.EnumerateObject().Count() != 4) Problems.Enqueue("Felder");
        if (!Signed(spki, "dmoffice-fraud-register-v1", at.ToString(), body, x.Request.Headers["X-Fraud-Signature"])) { Problems.Enqueue("Unterschrift"); await Error(x, 401, "fraud-signature"); return; }
        if (FraudClient.Proof(spki, at, Bits) is var p && p > o.GetProperty("proof").GetInt64()) { Problems.Enqueue("Nachweis"); await Error(x, 400, "proof"); return; }
        var id = Convert.ToHexString(SHA256.HashData(spki)).ToLowerInvariant()[..32];
        Keys[id] = spki;
        await x.Response.WriteAsJsonAsync(new { v = 1, id });
    }

    private async Task Report(HttpContext x)
    {
        var body = await Body(x);
        Reports.Enqueue(Encoding.UTF8.GetString(body));
        if (await Trouble(x)) return;
        if (Blocked) { await Error(x, 403, "fraud-blocked"); return; }
        var id = x.Request.Headers["X-Fraud-Id"].ToString();
        if (!Keys.TryGetValue(id, out var spki)) { await Error(x, 401, "fraud-unknown"); return; }
        if (!Signed(spki, "dmoffice-fraud-report-v1", x.Request.Headers["X-Fraud-Time"].ToString(), body, x.Request.Headers["X-Fraud-Signature"])) { Problems.Enqueue("Unterschrift"); await Error(x, 401, "fraud-signature"); return; }
        var items = JsonDocument.Parse(body).RootElement.GetProperty("items");
        if (items.GetArrayLength() is 0 or > 200) Problems.Enqueue("Anzahl");
        if (items.GetArrayLength() > MaxItems) { await Error(x, 413, "size"); return; }
        if (items.EnumerateArray().Any(i => i.GetProperty("k").GetString() is var k && k is not ("sender" or "link" or "phone" or "text" or "file") && !(k == "pair" && Pairs))) { await Error(x, 400, "request"); return; }
        if (items.GetArrayLength() > Allowance) { x.Response.Headers.RetryAfter = "3600"; await Error(x, 429, "rate-limit"); return; }
        Allowance -= items.GetArrayLength();
        foreach (var i in items.EnumerateArray())
        {
            if (string.Join(',', i.EnumerateObject().Select(p => p.Name)) != "k,h,junk,phishing,good") Problems.Enqueue("Felder");
            var key = (id, i.GetProperty("k").GetString()!, i.GetProperty("h").GetString()!);
            var v = new FraudClient.Tally(i.GetProperty("junk").GetInt32(), i.GetProperty("phishing").GetInt32(), i.GetProperty("good").GetInt32());
            if (v.Junk < 0 || v.Phishing < 0 || v.Good < 0) Problems.Enqueue("Zahl");
            if (v.Empty) Votes.TryRemove(key, out _); else Votes[key] = v;
        }
        if (Lose) { Lose = false; x.Abort(); return; }
        x.Response.StatusCode = 204;
    }

    private async Task List(HttpContext x)
    {
        Lists.Enqueue(x.Request.QueryString.Value ?? "");
        if (x.Request.Headers.Keys.Any(k => k.StartsWith("X-Fraud", StringComparison.OrdinalIgnoreCase))) Problems.Enqueue("Kennung beim Laden");
        if (await Trouble(x)) return;
        if (Garbage != null) { await x.Response.WriteAsync(Garbage); return; }
        object answer;
        lock (_lock)
        {
            var known = x.Request.Query["epoch"] == Epoch && long.TryParse(x.Request.Query["since"], out _);
            var since = known ? long.Parse(x.Request.Query["since"]!) : 0;
            if (known && since == Version) { x.Response.StatusCode = 204; return; }
            var pairs = Pairs && x.Request.Query["pairs"] == "1";
            var set = _list.Where(e => e.Value.Version > since && (pairs || e.Key.K != "pair")).Select(e => new object[] { e.Key.K, e.Key.H, e.Value.C, e.Value.Count });
            answer = known ? new { v = 1, epoch = Epoch, version = Version, from = since, set = set.ToList(), del = _gone.Where(g => g.Version > since && (pairs || g.K != "pair") && !_list.ContainsKey((g.K, g.H))).Select(g => new[] { g.K, g.H }).ToList() }
                : new { v = 1, epoch = Epoch, version = Version, from = 0, full = true, set = set.ToList(), del = Array.Empty<string[]>() };
        }
        await x.Response.WriteAsJsonAsync(answer);
    }

    public void Dispose() { _app.StopAsync(TimeSpan.FromSeconds(1)).GetAwaiter().GetResult(); ((IDisposable)_app).Dispose(); }
}

/// <summary>Server mit vier Benutzern, dessen Fraud &amp; Junk Prevention nur den nachgebauten Dienst kennt - nie den echten.</summary>
public sealed class FraudFixture : IDisposable
{
    public FraudService Service { get; } = new();
    public ChatFixture Server { get; }
    public FraudFixture()
    {
        Environment.SetEnvironmentVariable(FraudClient.EnvVar, Service.Url);
        Server = new ChatFixture();
        // Der Client liest die Adresse beim Start
        _ = Server.Factory.Services.GetRequiredService<FraudShare>();
        Environment.SetEnvironmentVariable(FraudClient.EnvVar, null);
    }
    public void Dispose() { Server.Dispose(); Service.Dispose(); }
}

/// <summary>Kennung fraudshare: „dmOffice Fraud &amp; Junk Prevention“ - melden, laden, werten, nachprüfen.</summary>
[Collection("server")]
public sealed class FraudShareTests : IClassFixture<FraudFixture>, IDisposable
{
    private readonly FraudFixture _all;
    private readonly ChatFixture _fx;
    private readonly List<string> _before = Features.InReleaseOff.ToList();
    private readonly FraudShare? _shared = FraudShare.Shared;
    private readonly List<IDisposable> _open = [];

    public FraudShareTests(FraudFixture all)
    {
        (_all, _fx) = (all, all.Server);
        Features.Set([]);
        FraudShare.Shared = null;
        foreach (var login in new[] { "anna", "ben", "cleo", "dora" }) Join(login, false);
    }

    public void Dispose()
    {
        FraudShare.Shared = _shared;
        foreach (var login in new[] { "anna", "ben", "cleo", "dora" }) Join(login, false);
        foreach (var o in _open) o.Dispose();
        Features.Set(_before);
    }

    private void Join(string login, bool on) => _fx.Space(login).UpdateSettings(s => s.Spam.FraudShare = on);

    /// <summary>Eine Installation mit eigener Datenbank, eigener Kennung und eigener Uhr.</summary>
    private sealed class Rig : IDisposable
    {
        public required FraudShare Share;
        public required FraudService Service;
        public required string Dir;
        public DateTimeOffset Now = DateTimeOffset.FromUnixTimeSeconds(1797940800);
        public ServerConfig? Config;
        public void Later(TimeSpan t) => Now += t;
        public async Task Send() { Later(TimeSpan.FromSeconds(61)); await Share.WorkAsync(default); }
        public async Task Load() { Later(TimeSpan.FromMinutes(11)); await Share.Refresh(); }
        public Dictionary<(string, string), FraudClient.Tally> Votes => Service.Votes.ToDictionary(x => (x.Key.K, x.Key.H), x => x.Value);
        public void Dispose() { Service.Dispose(); try { Directory.Delete(Dir, true); } catch (IOException) { } }
    }

    private Rig New(params string[] on) => New(null, null, on);
    private Rig New(FraudService? service, TimeSpan? wait, params string[] on)
    {
        foreach (var login in on) Join(login, true);
        var dir = Directory.CreateTempSubdirectory("dmfraud").FullName;
        var paths = new DataPaths(dir);
        var vault = new Vault(paths, "test-" + Guid.NewGuid());
        service ??= new FraudService();
        var config = new ServerConfig(paths, vault);
        Rig? rig = null;
        var share = new FraudShare(paths, vault, config, () => new[] { "anna", "ben", "cleo" }.Select(x => (_fx.Id(x), (UserSpace?)_fx.Space(x))), new FraudClient(service.Url) { Bits = 1 })
        { Now = () => rig!.Now, WaitLimit = wait ?? TimeSpan.FromSeconds(3) };
        rig = new Rig { Share = share, Service = service, Dir = dir, Config = config };
        _open.Add(rig);
        return rig;
    }

    private const string Scam = "Ihr Konto wurde vorübergehend eingeschränkt, weil bei einer Prüfung ungewöhnliche Zugriffe aufgefallen sind. Bitte bestätigen Sie Ihre Angaben innerhalb von zwei Tagen, sonst wird der Zugang gesperrt.";
    private static readonly MailAccount Account = new() { Id = "acc-fraud", Name = "Privat", Email = "dora@mailbox.example", ImapHost = "imap.mailbox.example" };

    private static MimeMessage Mail(string from = "service@betrug.example", string body = "Hallo", string? id = null, string? auth = null)
    {
        var sb = new StringBuilder();
        if (auth != null) sb.Append($"Authentication-Results: imap.mailbox.example; {auth}\r\n");
        sb.Append($"From: Service <{from}>\r\nTo: dora@mailbox.example\r\nSubject: Hinweis\r\nMessage-ID: <{id ?? Guid.NewGuid().ToString("N")}@x>\r\nDate: Tue, 22 Dec 2026 09:00:00 +0100\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n{body}\r\n");
        return MimeMessage.Load(new MemoryStream(Encoding.UTF8.GetBytes(sb.ToString())));
    }

    private static readonly FraudClient.Tally J = new(1, 0, 0), P = new(0, 1, 0), G = new(0, 0, 1);
    private static FraudMark Mark(string kind, string value) => new(kind, FraudMarks.Hash(kind, value));
    private static readonly (string, string) Sender = ("sender", FraudMarks.Hash("sender", "betrug.example"));

    /// <summary>Eine ganze Mail melden: Einzelne Merkmale zählen nie ohne ihren Inhalt.</summary>
    private static void PutMail(FraudService s, MimeMessage m, string c = "phishing", int n = 3) { foreach (var x in FraudMarks.Of(m, FraudMarks.Own.None)) s.Put(x.Kind, x.Hash, c, n); }

    // [feature:fraudbox]
    [Fact]
    public async Task Gemeldete_Mail_belastet_andere_Mails_derselben_Domain_nicht()
    {
        var r = New("anna", "ben");
        FraudShare.Shared = r.Share;
        var (anna, ben) = (_fx.Space("anna"), _fx.Space("ben"));
        // Junk an eine Sammeladresse, Absender aus der eigenen Domain
        MimeMessage Bad() => Mail("info@meine-seite.example", Scam + " https://meine-seite.example/x https://ziel.example/ Tel. 030 1234567");
        r.Share.Report(anna, Bad(), FraudShare.Junk);
        await r.Send();
        PutMail(r.Service, Bad(), "junk", 1);
        await r.Load();
        // Dieselbe Mail noch einmal: Junk
        Assert.Equal("fraud-junk", SpamSignals.Judge(anna, Account, Bad(), null).Rule);
        Assert.Equal(new("junk", "own", 0, false, false), r.Share.BoxOf(anna, Account, Bad()));
        Assert.Equal(new("junk", "others", 1, false, false), r.Share.BoxOf(ben, Account, Bad()));
        // Andere Mails derselben Domain: kein Hinweis, kein Kasten, kein Wert
        foreach (var body in new[] { "Hallo! Einige Plugins auf deiner Website https://meine-seite.example wurden automatisch auf die jeweils neueste Version aktualisiert. Es ist keine weitere Aktion deinerseits erforderlich.", "Mehr unter https://ziel.example/ und https://meine-seite.example/, Tel. 030 1234567" })
            foreach (var who in new[] { anna, ben })
            {
                var good = Mail("wordpress@meine-seite.example", body);
                Assert.Equal(FraudShare.Rating.None, SpamSignals.Judge(who, Account, good, null).Signals.Fraud.Level);
                Assert.Null(r.Share.BoxOf(who, Account, good));
                Assert.Null(r.Share.TellOf(who, Account, good));
            }
    }

    [Fact]
    public async Task Gleiche_Vorlage_einer_anderen_Website_ist_hoechstens_unsicher()
    {
        var r = New("anna");
        FraudShare.Shared = r.Share;
        var anna = _fx.Space("anna");
        MimeMessage Update(string site, string plugin) => Mail($"wordpress@{site}.example", $"Hallo! Einige Plugins auf deiner Website https://{site}.example wurden automatisch auf die jeweils neueste Version aktualisiert. Es ist keine weitere Aktion deinerseits erforderlich.\n\nDiese Plugins sind jetzt auf dem neuesten Stand:\n- {plugin} (von Version 4.7.6 auf 4.7.7) : https://wordpress.org/plugins/x/\n\nFalls du Probleme hast oder Unterstützung benötigst, helfen dir die freiwilligen Helfer in den WordPress.org-Supportforen gerne weiter.\nhttps://de.wordpress.org/support/\n\nDas WordPress-Team");
        // Jemand anderes hat die Meldung seiner Website als Junk gemeldet
        PutMail(r.Service, Update("fremde-seite", "Formular Neun"), "junk", 1);
        await r.Load();
        var mine = Update("meine-seite", "Zehn Beste");
        var j = SpamSignals.Judge(anna, Account, mine, null);
        Assert.Equal("fraud-uncertain", j.Rule);
        Assert.True(j.Score < anna.Settings.Spam.SpamCutoff);
        // Der Kasten nennt nur, was andere gemeldet haben; eigene Meldung oder Bestätigung gibt es nicht
        Assert.Equal(new("junk", "others", 1, false, false), r.Share.BoxOf(anna, Account, mine));
        Assert.DoesNotContain(PhishCheck.Check(anna, Account, mine), f => f.Kind == "fraudshare");
        // Dieselbe Website: Junk
        Assert.Equal("fraud-junk", SpamSignals.Judge(anna, Account, Update("fremde-seite", "Zehn Beste"), null).Rule);
    }

    [Fact]
    public async Task Kasten_zaehlt_die_eigene_Stimme_nicht_mit()
    {
        using var r = New("anna", "ben");
        var (anna, ben) = (_fx.Space("anna"), _fx.Space("ben"));
        // Weder im Adressbuch noch schon angeschrieben: Jeder Absender ist neu
        MimeMessage From(string domain) => Mail($"a@{domain}.example", string.Join(' ', Scam.TrimEnd('.').Split(' ').Select(w => w + domain)));
        FraudShare.Box? Of(UserSpace who, MimeMessage m) => r.Share.BoxOf(who, Account, m);
        void Listed(string domain, int n, string c = "phishing") => PutMail(r.Service, From(domain), c, n);

        Assert.Null(Of(anna, From("sieben")));
        Listed("sieben", 7); Listed("viele", 21, "junk"); Listed("einer", 1);
        await r.Load();
        Assert.Equal(new("phishing", "others", 7, false, false), Of(anna, From("sieben")));
        Assert.Equal(new("junk", "others", 20, true, false), Of(anna, From("viele")));
        Assert.Equal(new("phishing", "others", 1, false, false), Of(anna, From("einer")));

        // Bestätigt, aber noch nicht in der Liste: Die Zahl der anderen bleibt
        var mail = From("sieben");
        r.Later(TimeSpan.FromSeconds(5));
        r.Share.Report(anna, mail, FraudShare.Phishing);
        Assert.Equal(new("phishing", "others", 7, false, true), Of(anna, mail));
        // Eine andere Mail mit gleichem Merkmal ist nicht bestätigt
        Assert.Equal(new("phishing", "others", 7, false, false), Of(anna, From("sieben")));
        await r.Send();
        Assert.Equal(7, Of(anna, mail)!.Count);
        // Jetzt zählt die Liste die eigene Stimme mit
        Listed("sieben", 8);
        await r.Load();
        Assert.Equal(new("phishing", "others", 7, false, true), Of(anna, mail));
        Assert.Equal(8, Of(ben, From("sieben"))!.Count);
        // Unmittelbar nach dem Senden geladen: Ob sie schon mitzählt, ist offen
        var soon = From("bald");
        r.Share.Report(anna, soon, FraudShare.Phishing);
        await r.Send();
        Listed("bald", 3);
        r.Later(TimeSpan.FromSeconds(30));
        await r.Share.Refresh(force: true);
        Assert.Equal("unsure", Of(anna, soon)!.Who);
        await r.Load();
        Assert.Equal(new("phishing", "others", 2, false, true), Of(anna, soon));

        // Niemand sonst
        var only = From("allein");
        r.Share.Report(anna, only, FraudShare.Phishing);
        await r.Send();
        Listed("allein", 1);
        await r.Load();
        Assert.Equal(new("phishing", "own", 0, false, true), Of(anna, only));
        Assert.Equal(new("phishing", "own", 0, false, false), Of(anna, From("allein")));
        Assert.Equal(new("phishing", "others", 1, false, false), Of(ben, From("allein")));

        // Als Junk gemeldet, die Liste sagt Phishing: nicht „Du hast … als Phishing gemeldet“
        var other = From("anders");
        r.Share.Report(anna, other, FraudShare.Junk);
        await r.Send();
        Listed("anders", 1);
        await r.Load();
        Assert.Equal(new("phishing", "unsure", 0, false, false), Of(anna, other));

        // Mehrere von diesem Server oder eine vergröberte Zahl: keine Zahl
        foreach (var who in new[] { anna, ben }) r.Share.Report(who, From("beide"), FraudShare.Phishing);
        var big = From("viele");
        r.Share.Report(anna, big, FraudShare.Junk);
        await r.Send();
        Listed("beide", 4);
        await r.Load();
        Assert.Equal("unsure", Of(anna, From("beide"))!.Who);
        Assert.Equal(new("junk", "unsure", 0, false, true), Of(anna, big));

        // Nach einem Widerspruch und ohne Teilnahme kein Kasten
        r.Share.Clear(anna, mail);
        Assert.Null(Of(anna, mail));
        Features.Set([Features.FraudBox]);
        Assert.Null(Of(ben, From("sieben")));
        Features.Set([]);
        Join("ben", false);
        Assert.Null(Of(ben, From("sieben")));
    }
    // [/feature:fraudbox]

    // ---------------- Melden ----------------

    [Fact]
    public async Task Jeder_Benutzer_hat_eine_Stimme_je_Merkmal()
    {
        var r = New("anna", "ben", "cleo");
        var (anna, ben, cleo) = (_fx.Space("anna"), _fx.Space("ben"), _fx.Space("cleo"));
        // Viele Mails desselben Absenders von einer Benutzerin: eine Stimme
        for (int i = 0; i < 5; i++) Assert.Equal(FraudShare.Filed.Reported, r.Share.Report(anna, Mail(id: "a" + i), FraudShare.Junk));
        r.Share.Report(ben, Mail(id: "b"), FraudShare.Junk);
        r.Share.Report(cleo, Mail(id: "c"), FraudShare.Phishing);
        await r.Send();
        Assert.Equal(new(2, 1, 0), Assert.Single(r.Votes).Value);
        Assert.Single(r.Service.Reports);
        Assert.Single(r.Service.Keys);
        // Je Benutzer zählt die jüngste Einstufung, auch innerhalb derselben Sekunde
        r.Share.Report(ben, Mail(id: "b2"), FraudShare.Phishing);
        r.Share.Report(anna, Mail(id: "a9"), FraudShare.Phishing);
        r.Share.Report(anna, Mail(id: "a10"), FraudShare.Junk);
        await r.Send();
        Assert.Equal(new(1, 2, 0), r.Votes[Sender]);
        // Zurückgenommen: die vorige Einstufung des Benutzers gilt wieder
        r.Share.Withdraw(ben, [SpamFilter.KeyOfId("b2@x")]);
        await r.Send();
        Assert.Equal(new(2, 1, 0), r.Votes[Sender]);
        // „Kein Junk“ zu einer anderen Mail desselben Absenders
        r.Share.Clear(ben, Mail(id: "b3"));
        await r.Send();
        Assert.Equal(new(1, 1, 1), r.Votes[Sender]);
        r.Share.Withdraw(ben, [SpamFilter.KeyOfId("b3@x")], good: true);
        r.Share.Withdraw(ben, [SpamFilter.KeyOfId("b@x")]);
        r.Share.Withdraw(cleo, [SpamFilter.KeyOfId("c@x")]);
        r.Share.Withdraw(anna, Enumerable.Range(0, 11).Select(i => SpamFilter.KeyOfId($"a{i}@x")));
        await r.Send();
        Assert.Empty(r.Votes);
        // Kein Wort über Benutzer
        Assert.DoesNotContain(r.Service.Reports, x => new[] { "anna", "ben", "cleo" }.Any(u => x.Contains(_fx.Id(u))));
        Assert.Empty(r.Service.Problems);
    }

    [Fact]
    public async Task Jede_Mail_nur_einmal()
    {
        var r = New("anna", "ben");
        var (anna, ben) = (_fx.Space("anna"), _fx.Space("ben"));
        MimeMessage M() => Mail(id: "eins", body: Scam);
        Assert.Equal(FraudShare.Filed.Reported, r.Share.Report(anna, M(), FraudShare.Junk));
        // Kopie, anderes Konto, neu geladen: dieselbe Mail
        Assert.Equal(FraudShare.Filed.Same, r.Share.Report(anna, M(), FraudShare.Junk));
        await r.Send();
        Assert.Single(r.Service.Reports);
        Assert.Equal(FraudShare.Filed.Same, r.Share.Report(anna, M(), FraudShare.Junk));
        await r.Send();
        Assert.Single(r.Service.Reports);
        // Auch nach dem Verfall
        r.Later(TimeSpan.FromDays(200));
        await r.Share.WorkAsync(default);
        Assert.Equal(FraudShare.Filed.Same, r.Share.Report(anna, M(), FraudShare.Junk));
        // Eine andere Einstufung ersetzt sie
        Assert.Equal(FraudShare.Filed.Reported, r.Share.Report(anna, M(), FraudShare.Phishing));
        Assert.Equal(FraudShare.Filed.Reported, r.Share.Report(ben, M(), FraudShare.Phishing));
        await r.Send();
        Assert.All(r.Votes.Values, v => Assert.Equal(new(0, 2, 0), v));
        // Gleichzeitig, auch über mehrere Verbindungen: genau eine Meldung
        for (int round = 0; round < 5; round++)
        {
            var id = "gleichzeitig" + round;
            var filed = await Task.WhenAll(Enumerable.Range(0, 16).Select(_ => Task.Run(() => r.Share.Report(anna, Mail("a@viele.example", id: id), FraudShare.Junk))));
            Assert.Equal(1, filed.Count(f => f == FraudShare.Filed.Reported));
            Assert.Equal(15, filed.Count(f => f == FraudShare.Filed.Same));
        }
        await r.Send();
        Assert.Equal(J, r.Votes[("sender", FraudMarks.Hash("sender", "viele.example"))]);
    }

    [Fact]
    public async Task Gleiche_Einstufung_einer_anderen_Mail_verlaengert_die_Frist()
    {
        var r = New("anna", "ben");
        r.Share.Report(_fx.Space("anna"), Mail(), FraudShare.Phishing);
        await r.Send();
        r.Share.Report(_fx.Space("anna"), Mail(), FraudShare.Phishing);
        await r.Send();
        Assert.Equal(2, r.Service.Reports.Count);
        Assert.Equal(P, r.Votes[Sender]);
        // Läuft eine Einstufung nur durch Zeit ab, geht nichts hinaus
        r.Later(TimeSpan.FromDays(31));
        await r.Share.WorkAsync(default);
        Assert.Equal(2, r.Service.Reports.Count);
        // In den neuen Stand zählt sie nicht mehr
        r.Share.Report(_fx.Space("ben"), Mail(id: "neu"), FraudShare.Junk);
        await r.Send();
        Assert.Equal(J, r.Votes[Sender]);
        // Bleibt nur die ältere übrig, gilt sie weiter: Beim Dienst kann sie 180 Tage zählen
        r.Share.Withdraw(_fx.Space("ben"), [SpamFilter.KeyOfId("neu@x")]);
        await r.Send();
        Assert.Equal(P, r.Votes[Sender]);
        r.Later(TimeSpan.FromDays(150));
        await r.Share.WorkAsync(default);
        r.Share.Report(_fx.Space("ben"), Mail(id: "neu2"), FraudShare.Junk);
        r.Share.Withdraw(_fx.Space("ben"), [SpamFilter.KeyOfId("neu2@x")]);
        await r.Send();
        Assert.Empty(r.Votes);
    }

    [Fact]
    public async Task Rueckgaengig_innerhalb_einer_Minute_geht_nicht_hinaus()
    {
        var r = New("anna");
        var anna = _fx.Space("anna");
        var m = Mail(body: Scam);
        r.Share.Report(anna, m, FraudShare.Phishing);
        r.Later(TimeSpan.FromSeconds(20));
        // Noch zu früh
        var next = await r.Share.WorkAsync(default);
        Assert.InRange(next!.Value.TotalSeconds, 30, 60);
        Assert.Empty(r.Service.Reports);
        r.Share.Withdraw(anna, [SpamFilter.KeyOfId(m.MessageId)]);
        await r.Send();
        Assert.Empty(r.Service.Reports);
        // Erneut gemeldet und erst danach zurückgenommen: alles 0 für jedes Merkmal
        r.Share.Report(anna, m, FraudShare.Junk);
        await r.Send();
        Assert.Equal(13, r.Votes.Count);
        r.Share.Withdraw(anna, [SpamFilter.KeyOf(m)]);
        await r.Send();
        Assert.Empty(r.Votes);
        Assert.Equal(2, r.Service.Reports.Count);
        Assert.DoesNotContain(r.Service.Reports, x => x.Contains("betrug") || x.Contains("konto", StringComparison.OrdinalIgnoreCase) || x.Contains("dora"));
        // Nichts mehr zu tun: kein Zeitgeber
        Assert.Null(await r.Share.WorkAsync(default));
    }

    [Fact]
    public async Task Kein_Junk_meldet_immer_good()
    {
        var r = New("anna", "ben");
        var (anna, ben) = (_fx.Space("anna"), _fx.Space("ben"));
        const string body = Scam + " Tel. 030 1234567, https://shop-harmlos.example/";
        (string, string)[] three = [Sender, ("link", FraudMarks.Hash("link", "shop-harmlos.example")), ("phone", FraudMarks.Hash("phone", "+49301234567"))];
        // Nicht auffällig: trotzdem, aber nur Absender, Link und Nummer, kein Text einer erwünschten Mail
        Assert.Equal(FraudShare.Filed.Reported, r.Share.Clear(anna, Mail(body: body, id: "gut")));
        Assert.Equal(FraudShare.Filed.Same, r.Share.Clear(anna, Mail(body: body, id: "gut")));
        await r.Send();
        Assert.Equal(three.Order(), r.Votes.Keys.Order());
        Assert.All(r.Votes.Values, v => Assert.Equal(G, v));
        // Nichts Meldbares: gemerkt, aber nichts gemeldet
        Assert.Equal(FraudShare.Filed.Noted, r.Share.Clear(anna, Mail("freund@gmail.com", Scam)));
        // Erst Junk gemeldet, dann „Kein Junk“: good ersetzt die Meldung, auch beim Text, denn den hat der Dienst schon von hier
        r.Share.Report(ben, Mail(body: body, id: "irrtum"), FraudShare.Junk);
        await r.Send();
        Assert.Equal(15, r.Votes.Count);
        Assert.Equal(new(1, 0, 1), r.Votes[Sender]);
        r.Share.Clear(ben, Mail(body: body, id: "irrtum"));
        await r.Send();
        Assert.Equal(new(0, 0, 2), r.Votes[Sender]);
        Assert.Equal((15, 12), (r.Votes.Count, r.Votes.Count(v => v.Key.Item1 == "text" && v.Value == G)));
        // Nicht mehr gemeldete Merkmale nimmt sie zurück: innerhalb der Minute hat der Dienst vom Text nichts
        r.Share.Report(anna, Mail("a@kurz.example", Scam.ToUpperInvariant() + " Anderer Inhalt dieser Nachricht", id: "kurz"), FraudShare.Junk);
        r.Share.Clear(anna, Mail("a@kurz.example", Scam.ToUpperInvariant() + " Anderer Inhalt dieser Nachricht", id: "kurz"));
        await r.Send();
        Assert.Equal(16, r.Votes.Count);
        // Text, der in der Liste steht, gehört dazu
        const string letter = "Dieser Rundbrief erscheint einmal im Monat und enthält Termine, Berichte aus den Gruppen, Fotos vom Sommerfest und eine Übersicht aller Veranstaltungen der kommenden Wochen.";
        var listed = FraudMarks.Of(Mail(body: letter), FraudMarks.Own.None).Where(m => m.Kind == "text").Take(4).ToList();
        r.Service.Put(listed, "phishing");
        await r.Load();
        var m = Mail(body: letter);
        Assert.True(r.Share.Check(anna, m, SpamSignals.Of(m)).Phishing);
        r.Share.Clear(anna, m);
        await r.Send();
        Assert.All(listed, x => Assert.Equal(G, r.Votes[(x.Kind, x.Hash)]));
        Assert.Equal(20, r.Votes.Count);
        // Für diese Mail ist Schluss mit dem Hinweis, für andere gilt die Liste weiter
        Assert.Equal(FraudShare.Rating.None, r.Share.Check(anna, m, SpamSignals.Of(m)).Level);
        var other = Mail(body: letter);
        Assert.Equal(FraudShare.Rating.Uncertain, r.Share.Check(anna, other, SpamSignals.Of(other)).Level);
        Assert.Empty(r.Service.Problems);
    }

    [Fact]
    public async Task Stoerung_Neuanmeldung_und_Verfall()
    {
        var r = New("anna");
        var anna = _fx.Space("anna");
        r.Service.Fail = 503;
        r.Share.Report(anna, Mail(), FraudShare.Junk);
        r.Later(TimeSpan.FromSeconds(61));
        Assert.NotNull(await r.Share.WorkAsync(default));
        var tried = r.Service.Total;
        // Wartezeit einhalten
        await r.Share.WorkAsync(default);
        Assert.Equal(tried, r.Service.Total);
        r.Service.Fail = 0;
        r.Later(TimeSpan.FromHours(1));
        await r.Share.WorkAsync(default);
        Assert.Equal(J, r.Votes[Sender]);
        // Beim Dienst gelöscht: neu anmelden, geltende Einstufungen erneut melden
        r.Service.Keys.Clear(); r.Service.Votes.Clear();
        r.Share.Report(anna, Mail("x@neu.example"), FraudShare.Junk);
        await r.Send();
        await r.Share.WorkAsync(default);
        Assert.Equal(2, r.Votes.Count);
        Assert.Single(r.Service.Keys);
        // Sieben Tage nicht abzusetzen: verworfen
        r.Service.Fail = 500;
        r.Share.Report(anna, Mail("x@spaet.example"), FraudShare.Junk);
        await r.Send();
        r.Service.Fail = 0;
        r.Later(TimeSpan.FromDays(7.1));
        var sent = r.Service.Reports.Count;
        await r.Share.WorkAsync(default);
        Assert.Equal(sent, r.Service.Reports.Count);
        Assert.Equal(2, r.Votes.Count);
    }

    [Fact]
    public async Task Grenze_des_Dienstes_verwirft_nichts()
    {
        var r = New("anna");
        var anna = _fx.Space("anna");
        r.Service.Allowance = 200;
        for (int i = 0; i < 450; i++) r.Share.Report(anna, Mail($"a@seite{i}.example"), FraudShare.Junk);
        r.Later(TimeSpan.FromSeconds(61));
        // Tagesgrenze: Der Rest bleibt liegen, die Wartezeit nennt der Dienst
        Assert.Equal(TimeSpan.FromHours(1), await r.Share.WorkAsync(default));
        Assert.Equal((200, 250), (r.Votes.Count, r.Share.Status().Waiting));
        foreach (var status in new[] { 429, 503 })
        {
            r.Service.Fail = status;
            r.Later(TimeSpan.FromDays(8));
            await r.Share.WorkAsync(default);
            Assert.Equal(250, r.Share.Status().Waiting);
        }
        // Wieder erreichbar, aber gestört: ab jetzt läuft die Frist
        r.Service.Fail = 500;
        r.Later(TimeSpan.FromDays(2));
        await r.Share.WorkAsync(default);
        r.Later(TimeSpan.FromDays(6));
        await r.Share.WorkAsync(default);
        Assert.Equal(250, r.Share.Status().Waiting);
        // Zu groß: aufteilen
        (r.Service.Fail, r.Service.Allowance, r.Service.MaxItems) = (0, int.MaxValue, 60);
        r.Later(TimeSpan.FromHours(23));
        await r.Share.WorkAsync(default);
        Assert.Equal((450, 0), (r.Votes.Count, r.Share.Status().Waiting));
        Assert.Empty(r.Service.Problems);
    }

    [Fact]
    public async Task Antwort_verloren_dann_zurueckgenommen()
    {
        var r = New("anna");
        var m = Mail();
        r.Share.Report(_fx.Space("anna"), m, FraudShare.Junk);
        r.Service.Lose = true;
        await r.Send();
        // Der Dienst hat die Meldung, hier weiß es niemand
        Assert.Equal(J, r.Votes[Sender]);
        r.Share.Withdraw(_fx.Space("anna"), [SpamFilter.KeyOf(m)]);
        r.Later(TimeSpan.FromHours(1));
        await r.Share.WorkAsync(default);
        Assert.Empty(r.Votes);
    }

    [Fact]
    public async Task Fremdes_403_sperrt_nicht()
    {
        var r = New("anna");
        r.Service.Fail = 403;
        r.Share.Report(_fx.Space("anna"), Mail(), FraudShare.Junk);
        await r.Send();
        Assert.False(r.Share.Status().Blocked);
        r.Service.Fail = 0;
        r.Later(TimeSpan.FromHours(1));
        await r.Share.WorkAsync(default);
        Assert.Equal(J, r.Votes[Sender]);
    }

    [Fact]
    public async Task Gesperrt_keine_weiteren_Versuche()
    {
        var r = New("anna");
        var anna = _fx.Space("anna");
        r.Share.Report(anna, Mail(), FraudShare.Junk);
        await r.Send();
        Assert.False(r.Share.Status().Blocked);
        Assert.Equal(r.Service.Keys.Keys.Single(), r.Share.Status().Id);
        r.Service.Blocked = true;
        r.Share.Report(anna, Mail("a@zwei.example"), FraudShare.Junk);
        await r.Send();
        Assert.True(r.Share.Status().Blocked);
        var n = r.Service.Reports.Count;
        r.Share.Report(anna, Mail("a@drei.example"), FraudShare.Junk);
        r.Later(TimeSpan.FromDays(1));
        Assert.Null(await r.Share.WorkAsync(default));
        Assert.Equal(n, r.Service.Reports.Count);
    }

    [Fact]
    public async Task Meldungen_in_Paketen_zu_200()
    {
        var r = New("anna");
        for (int i = 0; i < 230; i++) r.Share.Report(_fx.Space("anna"), Mail($"a@seite{i}.example"), FraudShare.Junk);
        await r.Send();
        Assert.Equal(2, r.Service.Reports.Count);
        Assert.Equal(230, r.Votes.Count);
        Assert.Empty(r.Service.Problems);
    }

    [Fact]
    public async Task Anmeldung_erst_mit_der_ersten_faelligen_Meldung()
    {
        var r = New("anna");
        var anna = _fx.Space("anna");
        string[] Id() => Directory.GetFiles(r.Dir, "fraudshare-id*", SearchOption.AllDirectories);
        PutMail(r.Service, Mail(body: Scam));
        r.Share.Joined();
        await r.Load();
        Assert.Null(await r.Share.WorkAsync(default));
        // Der Bestand ist geladen und wirkt, eine Kennung gibt es nicht
        Assert.Equal((13, (string?)null), (r.Share.Status().Entries, r.Share.Status().Id));
        var m = Mail(body: Scam);
        Assert.Equal(FraudShare.Rating.Junk, r.Share.Check(anna, m, SpamSignals.Of(m)).Level);
        // Innerhalb der Minute zurückgenommen: weiter keine
        r.Share.Report(anna, m, FraudShare.Junk);
        Assert.NotNull(await r.Share.WorkAsync(default));
        r.Share.Withdraw(anna, [SpamFilter.KeyOf(m)]);
        await r.Send();
        Assert.Equal((0, 0), (r.Service.Registrations, r.Service.Reports.Count));
        Assert.Empty(Id());
        // Beenden, ohne je angemeldet gewesen zu sein - auch mit einer Meldung, die noch wartet: nichts geht hinaus
        r.Share.Report(anna, m, FraudShare.Junk);
        Join("anna", false); r.Share.Left(_fx.Id("anna"));
        Assert.Null(await r.Share.WorkAsync(default));
        Assert.Null(r.Share.Status().Version);
        Assert.Equal((0, 0), (r.Service.Registrations, r.Service.Reports.Count));
        Assert.Empty(Id());
        // Wieder dabei: Die erste fällige Meldung meldet an
        Join("anna", true); r.Share.Joined();
        r.Share.Report(anna, Mail(), FraudShare.Junk);
        await r.Send();
        Assert.Equal((1, 1), (r.Service.Registrations, r.Service.Reports.Count));
        var id = r.Share.Status().Id;
        Assert.Equal(r.Service.Keys.Keys.Single(), id);
        Assert.Single(Id());
        // Angemeldet bleibt angemeldet, mit derselben Kennung
        r.Share.Report(anna, Mail("a@zwei.example"), FraudShare.Junk);
        await r.Send();
        Assert.Equal((1, 2, id), (r.Service.Registrations, r.Service.Reports.Count, r.Share.Status().Id));
        Assert.Empty(r.Service.Problems);
    }

    [Fact]
    public async Task Teilnahme_beenden_nimmt_alles_zurueck_und_trennt_die_Verbindung()
    {
        var r = New("anna", "ben");
        var (anna, ben) = (_fx.Space("anna"), _fx.Space("ben"));
        r.Share.Report(anna, Mail(), FraudShare.Junk);
        r.Share.Report(ben, Mail("a@ben.example"), FraudShare.Junk);
        await r.Send();
        Assert.Equal(2, r.Votes.Count);
        // Wartende Meldung von Ben geht nicht mehr hinaus, seine Stimme wird zurückgenommen
        r.Share.Report(ben, Mail("a@wartet.example"), FraudShare.Junk);
        Join("ben", false); r.Share.Left(_fx.Id("ben"));
        await r.Share.WorkAsync(default);
        await r.Send();
        Assert.Equal(Sender, Assert.Single(r.Votes).Key);
        Assert.DoesNotContain(r.Service.Reports, x => x.Contains(FraudMarks.Hash("sender", "wartet.example")));
        // Der letzte geht: einmal zurücknehmen, dann keine Verbindung mehr
        await r.Load();
        Join("anna", false); r.Share.Left(_fx.Id("anna"));
        await r.Share.WorkAsync(default);
        Assert.Empty(r.Votes);
        var n = r.Service.Total;
        r.Share.Report(anna, Mail(), FraudShare.Junk);
        r.Share.Opened(anna);
        await r.Load(); await r.Send();
        await r.Share.BeforeCheck(anna, default);
        Assert.Equal(n, r.Service.Total);
        Assert.Null(r.Share.Status().Version);
        // Wieder dabei: dieselbe Kennung
        Join("anna", true); r.Share.Joined();
        r.Share.Report(anna, Mail(), FraudShare.Junk);
        await r.Send();
        Assert.Single(r.Service.Keys);
    }

    [Theory]
    [InlineData(503), InlineData(500), InlineData(429)]
    public async Task Letzter_geht_waehrend_einer_Stoerung(int status)
    {
        var r = New("anna");
        var anna = _fx.Space("anna");
        for (int i = 0; i < 230; i++) r.Share.Report(anna, Mail($"a@seite{i}.example"), FraudShare.Junk);
        await r.Send();
        Assert.Equal(230, r.Votes.Count);
        r.Service.Fail = status;
        Join("anna", false); r.Share.Left(_fx.Id("anna"));
        Assert.NotNull(await r.Share.WorkAsync(default));
        // Wartezeit einhalten
        var n = r.Service.Total;
        Assert.NotNull(await r.Share.WorkAsync(default));
        Assert.Equal(n, r.Service.Total);
        r.Later(TimeSpan.FromDays(6));
        Assert.NotNull(await r.Share.WorkAsync(default));
        Assert.Equal(230, r.Votes.Count);
        r.Service.Fail = 0;
        r.Later(TimeSpan.FromHours(23));
        Assert.Null(await r.Share.WorkAsync(default));
        Assert.Empty(r.Votes);
        // Danach ist Schluss
        n = r.Service.Total;
        await r.Send();
        Assert.Equal((n, 0), (r.Service.Total, r.Share.Status().Waiting));
    }

    [Theory]
    [InlineData(500), InlineData(429)]
    public async Task Ruecknahme_endet_nach_sieben_Tagen(int status)
    {
        var r = New("anna");
        r.Share.Report(_fx.Space("anna"), Mail(), FraudShare.Junk);
        await r.Send();
        r.Service.Fail = status;
        Join("anna", false); r.Share.Left(_fx.Id("anna"));
        Assert.NotNull(await r.Share.WorkAsync(default));
        r.Later(TimeSpan.FromDays(7.1));
        Assert.Null(await r.Share.WorkAsync(default));
        Assert.Equal(0, r.Share.Status().Waiting);
        var n = r.Service.Total;
        r.Later(TimeSpan.FromDays(1));
        Assert.Null(await r.Share.WorkAsync(default));
        Assert.Equal(n, r.Service.Total);
    }

    [Fact]
    public async Task Teilnahme_beendet_waehrend_der_Dienst_abgeschaltet_ist()
    {
        var r = New("anna");
        r.Share.Report(_fx.Space("anna"), Mail(), FraudShare.Junk);
        await r.Send();
        r.Config!.Update(s => s.FraudShareOff = true);
        Join("anna", false); r.Share.Left(_fx.Id("anna"));
        // Die Rücknahme braucht keinen wieder eingeschalteten Dienst
        Assert.True(await Woken(r.Share));
        Assert.Null(await r.Share.WorkAsync(default));
        Assert.Empty(r.Votes);
        var n = r.Service.Total;
        await r.Share.WorkAsync(default);
        Assert.Equal(n, r.Service.Total);
    }

    [Fact]
    public async Task Abgeschaltet_nimmt_nur_die_Stimmen_des_Beendenden_zurueck()
    {
        var r = New("anna", "ben");
        r.Share.Report(_fx.Space("anna"), Mail(), FraudShare.Junk);
        r.Share.Report(_fx.Space("ben"), Mail(), FraudShare.Junk);
        r.Share.Report(_fx.Space("ben"), Mail("a@nurben.example"), FraudShare.Junk);
        await r.Send();
        var ben = ("sender", FraudMarks.Hash("sender", "nurben.example"));
        Assert.Equal((2, J), (r.Votes[Sender].Junk, r.Votes[ben]));
        r.Share.Report(_fx.Space("anna"), Mail("a@wartet.example"), FraudShare.Junk);
        r.Config!.Update(s => s.FraudShareOff = true);
        Join("ben", false); r.Share.Left(_fx.Id("ben"));
        var lists = r.Service.Lists.Count;
        // Störung: später erneut
        r.Service.Fail = 500;
        Assert.NotNull(await r.Share.WorkAsync(default));
        r.Service.Fail = 0;
        r.Later(TimeSpan.FromHours(2));
        await r.Share.WorkAsync(default);
        Assert.False(r.Votes.ContainsKey(ben));
        // Annas wartende Meldung geht nicht hinaus, geladen wird nichts
        Assert.False(r.Votes.ContainsKey(("sender", FraudMarks.Hash("sender", "wartet.example"))));
        Assert.Equal(lists, r.Service.Lists.Count);
        r.Config.Update(s => s.FraudShareOff = false);
        r.Share.Reopened();
        await r.Share.WorkAsync(default);
        Assert.Equal(J, r.Votes[Sender]);
    }

    private static async Task<bool> Woken(FraudShare share)
    {
        using var stop = new CancellationTokenSource(200);
        try { await share.WaitForWork(null, stop.Token); return true; }
        catch (OperationCanceledException) { return false; }
    }

    [Fact]
    public async Task Wieder_dabei_waehrend_der_letzten_Ruecknahme()
    {
        var r = New("anna");
        var anna = _fx.Space("anna");
        r.Share.Report(anna, Mail(), FraudShare.Junk);
        await r.Send(); await r.Load();
        Join("anna", false); r.Share.Left(_fx.Id("anna"));
        r.Service.Slow = TimeSpan.FromMilliseconds(1500);
        var before = r.Service.Reports.Count;
        var work = Task.Run(() => r.Share.WorkAsync(default));
        await Until(() => r.Service.Reports.Count > before);
        Join("anna", true); r.Share.Joined();
        r.Share.Report(anna, Mail("a@zwei.example"), FraudShare.Junk);
        await work;
        r.Service.Slow = TimeSpan.Zero;
        Assert.NotNull(r.Share.Status().Version);
        await r.Send();
        Assert.Equal(("sender", FraudMarks.Hash("sender", "zwei.example")), Assert.Single(r.Votes).Key);
    }

    [Fact]
    public async Task Ohne_Teilnehmer_weder_Datenbank_noch_Verbindung()
    {
        var r = New();
        var anna = _fx.Space("anna");
        r.Share.Report(anna, Mail(), FraudShare.Junk);
        r.Share.Clear(anna, Mail());
        r.Share.Withdraw(anna, ["x"]);
        r.Share.Opened(anna);
        r.Share.Reopened();
        r.Share.Remember(anna, Account, "INBOX", 1, Mail(), 0);
        await r.Share.BeforeCheck(anna, default);
        Assert.Null(await r.Share.WorkAsync(default));
        Assert.Equal(0, r.Service.Total);
        Assert.Empty(Directory.GetFiles(r.Dir, "fraudshare*", SearchOption.AllDirectories));
    }

    // ---------------- Liste ----------------

    [Fact]
    public async Task Abfrage_nur_bei_neuer_Mail_nach_mehr_als_zehn_Minuten()
    {
        var r = New("anna");
        var anna = _fx.Space("anna");
        r.Service.Put("sender", FraudMarks.Hash("sender", "alt.example"));
        await r.Share.BeforeCheck(anna, default);
        // [feature:fraudpairs]
        Assert.Equal(["?pairs=1"], r.Service.Lists);
        // [feature:fraudpairs:else]
        // Assert.Equal([""], r.Service.Lists);
        // [/feature:fraudpairs]
        Assert.Equal(1, r.Share.Status().Entries);
        r.Later(TimeSpan.FromMinutes(9));
        await r.Share.BeforeCheck(anna, default);
        r.Later(TimeSpan.FromMinutes(1));
        await r.Share.BeforeCheck(anna, default);
        Assert.Single(r.Service.Lists);
        // Die Zeit allein löst nichts aus
        r.Later(TimeSpan.FromHours(5));
        await r.Share.WorkAsync(default);
        Assert.Single(r.Service.Lists);
        // Neue Mail: erst laden, dann prüfen - mit der eigenen Version, das Neue gilt schon für diese Mail
        PutMail(r.Service, Mail(body: Scam));
        var m = Mail(body: Scam);
        await r.Share.BeforeCheck(anna, default);
        Assert.Equal(FraudShare.Rating.Junk, r.Share.Check(anna, m, SpamSignals.Of(m)).Level);
        Assert.StartsWith($"?epoch={r.Service.Epoch}&since=2", r.Service.Lists.Last());
        Assert.Equal(15, r.Share.Status().Version);
        // Nichts Neues (204) aktualisiert den Zeitpunkt
        await r.Load();
        Assert.Equal((15L, r.Now), (r.Share.Status().Version!.Value, r.Share.Status().Updated!.Value));
        // E-Mail-Modul geöffnet: derselbe Abstand
        r.Share.Opened(anna);
        Assert.Equal(3, r.Service.Lists.Count);
        r.Later(TimeSpan.FromMinutes(11));
        r.Share.Opened(anna);
        await r.Share.Refresh();
        Assert.Equal(4, r.Service.Lists.Count);
        // Wer nicht teilnimmt, löst nichts aus
        r.Later(TimeSpan.FromMinutes(11));
        await r.Share.BeforeCheck(_fx.Space("ben"), default);
        Assert.Equal(4, r.Service.Lists.Count);
        Assert.Empty(r.Service.Problems);
    }

    [Fact]
    public async Task Gleichzeitige_Eingaenge_loesen_eine_Abfrage_aus_und_warten_auf_sie()
    {
        var r = New("anna", "ben");
        r.Service.Slow = TimeSpan.FromMilliseconds(400);
        PutMail(r.Service, Mail(body: Scam));
        var levels = await Task.WhenAll(Enumerable.Range(0, 12).Select(i => Task.Run(async () =>
        {
            var space = _fx.Space(i % 2 == 0 ? "anna" : "ben");
            await r.Share.BeforeCheck(space, default);
            var m = Mail(body: Scam);
            return r.Share.Check(space, m, SpamSignals.Of(m)).Level;
        })));
        Assert.All(levels, l => Assert.Equal(FraudShare.Rating.Junk, l));
        Assert.Single(r.Service.Lists);
    }

    [Fact]
    public async Task Keine_Kennung_der_ausloesenden_Anfrage()
    {
        // Im Server läuft das Laden innerhalb einer Anfrage; .NET hängte ihr „traceparent“ an, und Anfragen ließen sich zusammenführen
        var r = New("anna");
        using var activity = new System.Diagnostics.Activity("PUT /api/settings/fraud").SetIdFormat(System.Diagnostics.ActivityIdFormat.W3C).Start();
        await r.Load();
        r.Share.Report(_fx.Space("anna"), Mail(), FraudShare.Junk);
        await r.Send();
        Assert.True(r.Service.Lists.Count > 0 && r.Service.Registrations == 1 && r.Service.Reports.Count == 1);
        Assert.Empty(r.Service.Problems);
    }

    [Fact]
    public async Task Langsamer_oder_gestoerter_Dienst_haelt_keine_Mail_auf()
    {
        var r = New(null, TimeSpan.FromMilliseconds(300), "anna");
        var anna = _fx.Space("anna");
        PutMail(r.Service, Mail(body: Scam));
        await r.Load();
        r.Service.Slow = TimeSpan.FromSeconds(3);
        r.Later(TimeSpan.FromMinutes(11));
        var watch = System.Diagnostics.Stopwatch.StartNew();
        await r.Share.BeforeCheck(anna, default);
        Assert.InRange(watch.ElapsedMilliseconds, 200, 2000);
        // Weitere Mails während derselben Abfrage warten nicht noch einmal (Verbundtest: jede hing drei Sekunden)
        watch.Restart();
        for (int i = 0; i < 5; i++) await r.Share.BeforeCheck(anna, default);
        Assert.InRange(watch.ElapsedMilliseconds, 0, 180);
        Assert.False(r.Share.Refresh().IsCompleted);
        // Mit dem vorhandenen Bestand geprüft
        var m = Mail(body: Scam);
        Assert.Equal(FraudShare.Rating.Junk, r.Share.Check(anna, m, SpamSignals.Of(m)).Level);
        await r.Share.Refresh();
        r.Service.Slow = TimeSpan.Zero;
        // Fehlversuch zählt als Abfrage, Version und Bestand bleiben
        r.Service.Fail = 500;
        var version = r.Share.Status().Version;
        await r.Load();
        Assert.True(r.Share.Status().Failed);
        var n = r.Service.Lists.Count;
        r.Later(TimeSpan.FromMinutes(5));
        await r.Share.BeforeCheck(anna, default);
        Assert.Equal(n, r.Service.Lists.Count);
        r.Service.Fail = 0;
        foreach (var bad in new[] { "kein json", "{}", "{\"v\":1,\"epoch\":\"x\",\"version\":9,\"from\":0,\"full\":true,\"set\":[],\"del\":[]}" })
        {
            r.Service.Garbage = bad;
            await r.Load();
            Assert.Equal((version, 13), (r.Share.Status().Version, r.Share.Status().Entries));
        }
        // Standard: höchstens drei Sekunden
        Assert.Equal(3, new FraudShare(new DataPaths(r.Dir), new Vault(new DataPaths(r.Dir), "x"), null, () => [], new FraudClient(r.Service.Url)).WaitLimit.TotalSeconds);
    }

    [Fact]
    public async Task Aenderungen_und_ganzer_Bestand()
    {
        var r = New("anna");
        var anna = _fx.Space("anna");
        var (a, b, c) = (Mark("link", "a.example"), Mark("link", "b.example"), Mark("file", Convert.ToHexString(SHA256.HashData(new byte[2000])).ToLowerInvariant()));
        r.Service.Put([a, b]);
        await r.Load();
        Assert.Equal(2, r.Share.Status().Entries);
        r.Service.Put([c]); r.Service.Remove(a.Kind, a.Hash); r.Service.Put(b.Kind, b.Hash, "phishing", 3);
        await r.Load();
        Assert.Equal((2, r.Service.Version), (r.Share.Status().Entries, r.Share.Status().Version!.Value));
        // Der erste Link ist entfallen, der zweite jetzt Phishing, der Anhang neu
        static MimeMessage WithFile(string body)
        {
            var m = Mail("x@c.example");
            m.Body = new BodyBuilder { TextBody = body, Attachments = { { "a.bin", new byte[2000] } } }.ToMessageBody();
            return m;
        }
        var m = WithFile("https://a.example/ https://b.example/");
        var v = r.Share.Check(anna, m, SpamSignals.Of(m));
        Assert.Equal([new("link", b.Hash, "phishing", 3), new("file", c.Hash, "junk", 3)], v.Hits);
        // Datenbank des Dienstes beginnt neu: ganzer Bestand ersetzt den alten
        r.Service.Epoch = new string('c', 32);
        r.Service.Remove(b.Kind, b.Hash);
        await r.Load();
        Assert.Equal(1, r.Share.Status().Entries);
        // Übersteht einen Neustart
        Assert.Equal(FraudShare.Rating.None, r.Share.Check(anna, m, SpamSignals.Of(m)).Level);
        // Älter als sieben Tage: gilt nicht, nach gelungener Abfrage wieder
        var p = WithFile("https://a.example/");
        r.Service.Put([a]);
        await r.Load();
        Assert.Equal(FraudShare.Rating.Junk, r.Share.Check(anna, p, SpamSignals.Of(p)).Level);
        r.Later(TimeSpan.FromDays(7.1));
        Assert.Equal(FraudShare.Rating.None, r.Share.Check(anna, p, SpamSignals.Of(p)).Level);
        Assert.True(r.Share.Status().Outdated);
        await r.Load();
        Assert.Equal(FraudShare.Rating.Junk, r.Share.Check(anna, p, SpamSignals.Of(p)).Level);
        Assert.False(r.Share.Status().Outdated);
    }

    [Fact]
    public async Task Jetzt_aktualisieren_fragt_auch_vor_Ablauf_der_zehn_Minuten()
    {
        var r = New("anna");
        r.Service.Put([Mark("sender", "a.example")]);
        await r.Load();
        Assert.Equal((1, 1), (r.Share.Status().Entries, r.Service.Lists.Count));
        r.Service.Put([Mark("sender", "b.example")]);
        // Zweimal kurz hintereinander: keine weitere Abfrage
        r.Later(TimeSpan.FromSeconds(5));
        await r.Share.RefreshNow(default);
        Assert.Equal((1, 1), (r.Share.Status().Entries, r.Service.Lists.Count));
        r.Later(TimeSpan.FromSeconds(6));
        await r.Share.RefreshNow(default);
        Assert.Equal((2, 2, false), (r.Share.Status().Entries, r.Service.Lists.Count, r.Share.Status().Failed));
        // Störung: Der Bestand bleibt, der Stand meldet den Fehlversuch
        r.Service.Fail = 500;
        r.Later(TimeSpan.FromSeconds(11));
        await r.Share.RefreshNow(default);
        Assert.Equal((2, true), (r.Share.Status().Entries, r.Share.Status().Failed));
        r.Service.Fail = 0;
        r.Later(TimeSpan.FromSeconds(11));
        await r.Share.RefreshNow(default);
        Assert.False(r.Share.Status().Failed);
    }

    // ---------------- Wertung ----------------

    private static List<FraudShare.Hit> Hits(params (string Kind, int Count)[] h) => h.SelectMany(x => Enumerable.Range(0, x.Count).Select(i => new FraudShare.Hit(x.Kind, x.Kind + i, "junk", i + 1))).ToList();

    [Fact]
    public void Wertungsgrenzen()
    {
        FraudShare.Rating R(params (string, int)[] h) => FraudShare.Rate(Hits(h)).Level;
        Assert.Equal(FraudShare.Rating.None, R());
        // Kein Merkmal zählt für sich allein, gleich wie gemeldet
        foreach (var kind in new[] { "sender", "link", "phone", "file", "text" })
        {
            Assert.Equal(FraudShare.Rating.None, R((kind, 1)));
            Assert.Equal(FraudShare.Rating.None, FraudShare.Rate([new(kind, "x", "phishing", 50)]).Level);
        }
        // Mehrere Links sind weiter nur eine Art; Domains und Nummern zählen auch zusammen nicht ohne Inhalt
        Assert.Equal(FraudShare.Rating.None, R(("link", 20)));
        Assert.Equal(FraudShare.Rating.None, R(("sender", 1), ("link", 5), ("text", 3)));
        Assert.Equal(FraudShare.Rating.None, FraudShare.Rate([new("sender", "a", "phishing", 9), new("link", "b", "phishing", 9), new("phone", "c", "phishing", 9), new("text", "d", "phishing", 9)]).Level);
        Assert.Equal(FraudShare.Rating.None, R(("text", 3)));
        // Nur gleicher Text (Vorlagen): höchstens unsicher, mit jedem weiteren Merkmal Junk
        Assert.Equal(FraudShare.Rating.Uncertain, R(("text", 4)));
        Assert.Equal(FraudShare.Rating.Uncertain, R(("text", 12)));
        Assert.Equal(FraudShare.Rating.Uncertain, FraudShare.Rate([.. Hits(("text", 12)).Select(h => h with { Class = "phishing" })]).Level);
        foreach (var kind in new[] { "sender", "link", "phone", "file" }) Assert.Equal(FraudShare.Rating.Junk, R(("text", 4), (kind, 1)));
        Assert.Equal(FraudShare.Rating.Junk, R(("file", 1), ("text", 1)));
        Assert.Equal(FraudShare.Rating.Junk, R(("file", 1), ("link", 1)));
        Assert.Equal(FraudShare.Rating.None, R(("sender", 1), ("phone", 1), ("link", 3), ("text", 3)));
        // Absender und Link derselben Domain sind eine Art, der Link auf eine andere zählt daneben
        List<FraudShare.Hit> same = [new("sender", "a", "junk", 40), new("link", "a", "junk", 40, OfSender: true)];
        Assert.Equal(FraudShare.Rating.None, FraudShare.Rate(same).Level);
        Assert.Equal(FraudShare.Rating.None, FraudShare.Rate([.. same.Select(h => h with { Class = "phishing" })]).Level);
        // Echte Mail einer Marke: Texte, Nummer und fremde Links höchstens unsicher, ein Anhang bleibt Junk
        Assert.Equal(FraudShare.Rating.Uncertain, FraudShare.Rate(Hits(("text", 12), ("phone", 1), ("link", 1)), brand: true).Level);
        Assert.Equal(FraudShare.Rating.Junk, FraudShare.Rate(Hits(("file", 1), ("text", 4)), brand: true).Level);
        // Einzelne Textabschnitte (Fußzeile) sind neben dem Absender kein Inhalt, auch nicht als Phishing
        Assert.Equal(FraudShare.Rating.None, R(("sender", 1), ("text", 3)));
        Assert.Equal(FraudShare.Rating.Junk, R(("sender", 1), ("text", 4)));
        Assert.Equal(FraudShare.Rating.None, FraudShare.Rate([.. Hits(("sender", 1)), new("text", "x", "phishing", 1)]).Level);
        // Bestätigter Absender: ohne Phishing-Treffer höchstens unsicher, außer bei einem Anhang
        Assert.Equal(FraudShare.Rating.Uncertain, FraudShare.Rate(Hits(("sender", 1), ("phone", 1), ("link", 2), ("text", 9)), real: true).Level);
        Assert.Equal(FraudShare.Rating.Junk, FraudShare.Rate(Hits(("sender", 1), ("file", 1)), real: true).Level);
        // Bestätigt, aber nicht die gelistete Domain: Spam über wechselnde Domains
        Assert.Equal(FraudShare.Rating.Junk, FraudShare.Rate(Hits(("text", 4), ("link", 1)), real: true).Level);
        Assert.Equal(FraudShare.Rating.Junk, FraudShare.Rate([.. Hits(("sender", 1)), .. Hits(("text", 4)).Select(h => h with { Class = "phishing" })], real: true).Level);
        // Eine als Phishing gemeldete Domain hebt die Grenze nicht auf
        Assert.Equal(FraudShare.Rating.Uncertain, FraudShare.Rate([.. Hits(("sender", 1), ("text", 4)), new("link", "x", "phishing", 1)], real: true).Level);
        // Phishing nur, wenn die Phishing-Treffer für sich zählen
        var mixed = Hits(("link", 1)); mixed.Add(new("text", "x", "phishing", 1));
        Assert.False(FraudShare.Rate(mixed).Phishing);
        Assert.False(FraudShare.Rate([.. Hits(("text", 4)), new("link", "x", "phishing", 1)]).Phishing);
        Assert.True(FraudShare.Rate([.. Hits(("text", 4)).Select(h => h with { Class = "phishing" })]).Phishing);
    }

    [Fact]
    public void Zahl_der_Benutzer()
    {
        FraudShare.Told? T(params FraudShare.Hit[] h) => FraudShare.Rate([.. h]).Told;
        Assert.Null(T());
        // Ein Textabschnitt allein ist kein Befund
        Assert.Null(T(new FraudShare.Hit("text", "x", "junk", 50)));
        // Die höchste Zahl eines Merkmals, keine Summe
        Assert.Equal(new("junk", 7, false), T(new("file", "a", "junk", 7), new("phone", "b", "junk", 4)));
        // Die Zahl der Domain sagt nichts über diese Mail
        Assert.Equal(new("junk", 4, false), T(new("sender", "a", "junk", 90), new("file", "b", "junk", 4)));
        Assert.Equal(new("junk", 1, false), T(new("file", "a", "junk", 1), new("link", "b", "junk", 1)));
        Assert.Equal(new("junk", 10, false), T(new("file", "a", "junk", 10), new("link", "b", "junk", 1)));
        Assert.Equal(new("junk", 10, true), T(new("file", "a", "junk", 11), new("link", "b", "junk", 1)));
        Assert.Equal(new("junk", 200, true), T(new("file", "a", "junk", 201), new("link", "b", "junk", 1)));
        // Als Phishing nur, was als Phishing gemeldet ist
        Assert.Equal(new("phishing", 3, false), T(new("link", "a", "junk", 90), new("file", "b", "phishing", 3)));
    }

    [Fact]
    public async Task Newsletter_mit_gemeldeter_Domain_bleibt_im_Posteingang()
    {
        var r = New("anna");
        FraudShare.Shared = r.Share;
        var anna = _fx.Space("anna");
        r.Service.Put("sender", FraudMarks.Hash("sender", "laden.example"), "junk", 21);
        r.Service.Put("link", FraudMarks.Hash("link", "laden.example"), "junk", 21);
        r.Service.Put("link", FraudMarks.Hash("link", "fremd.example"));
        r.Service.Put("phone", FraudMarks.Hash("phone", "+49301234567"));
        await r.Load();
        string? Rule(string body) => SpamSignals.Judge(anna, Account, Mail("news@post.laden.example", body), null).Rule;
        const string news = "Neu: https://www.laden.example/a und https://laden.example/abmelden";
        Assert.DoesNotContain("fraud", Rule(news) ?? "");
        Assert.DoesNotContain("fraud", Rule(news + " https://fremd.example/") ?? "");
        Assert.Null(r.Share.TellOf(anna, Account, Mail("news@laden.example", news)));
        Assert.DoesNotContain("fraud", Rule(news + " https://fremd.example/ Tel. 030 1234567") ?? "");
        Assert.Null(r.Share.TellOf(_fx.Space("ben"), Account, Mail("news@laden.example", news)));
        // Auch als Phishing gemeldet zählt die Domain nicht allein
        r.Service.Put("sender", FraudMarks.Hash("sender", "laden.example"), "phishing", 21);
        await r.Load();
        Assert.DoesNotContain(PhishCheck.Check(anna, Account, Mail("news@laden.example", news)), f => f.Kind == "fraudshare");
        Assert.DoesNotContain("fraud", Rule(news) ?? "");
        Assert.DoesNotContain("fraud", Rule(news + " https://fremd.example/ Tel. 030 1234567") ?? "");
    }

    [Fact]
    public async Task Bestaetigte_Absenderdomain_begrenzt_nur_ihre_eigenen_Junk_Treffer()
    {
        var r = New("anna");
        FraudShare.Shared = r.Share;
        var anna = _fx.Space("anna");
        const string news = Scam + " Tel. 030 1234567, https://www.laden.example/agb und https://partner.example/";
        static string Pass(string d) => $"dkim=pass header.d={d}; dmarc=pass header.from={d}";
        string? Rule(string from, string body = news) => SpamSignals.Judge(anna, Account, Mail(from, body, auth: Pass(from.Split('@')[1])), null).Rule;
        // Jemand hat genau diese Mail gemeldet: Absender, Links, Nummer und Texte stehen in der Liste
        r.Service.Put(FraudMarks.Of(Mail("news@laden.example", news), FraudMarks.Own.None));
        await r.Load();
        // Bestätigter Absender, dessen eigene Domain gelistet ist: höchstens unsicher, ohne Bestätigung Junk
        Assert.Equal("fraud-uncertain", Rule("news@laden.example"));
        Assert.Equal("fraud-junk", SpamSignals.Judge(anna, Account, Mail("news@laden.example", news), null).Rule);
        // Eine eigene Domain mit gültiger Signatur hat auch jeder Spammer: derselbe Inhalt über eine andere Domain bleibt Junk
        Assert.Equal("fraud-junk", Rule("news@wegwerf.example"));
        // Dienste, unter deren Domain jeder senden kann
        foreach (var d in new[] { "betrug-123.firebaseapp.com", "betrug.onmicrosoft.com", "sendgrid.net" }) Assert.Equal("fraud-junk", Rule("info@" + d));
        Assert.Empty(FraudMarks.Of(Mail("info@betrug.onmicrosoft.com"), FraudMarks.Own.None));
        // Nur Absender, eigener Link und Nummer, ohne den gemeldeten Inhalt: zählt nicht
        Assert.DoesNotContain("fraud", Rule("news@laden.example", "https://www.laden.example/agb") ?? "");
        Assert.DoesNotContain("fraud", Rule("news@laden.example", "Tel. 030 1234567") ?? "");
        // Eine als Phishing gemeldete Domain ändert daran nichts, erst als Phishing gemeldeter Inhalt
        r.Service.Put("link", FraudMarks.Hash("link", "partner.example"), "phishing");
        await r.Load();
        Assert.Equal("fraud-uncertain", Rule("news@laden.example"));
        PutMail(r.Service, Mail("news@laden.example", news));
        await r.Load();
        Assert.Equal("fraud-junk", Rule("news@laden.example"));
    }

    private sealed class Keys(Dictionary<string, string> keys) : MimeKit.Cryptography.IDnsResolver
    {
        public int Asked;
        public MimeKit.Cryptography.DnsTxtResponse QueryTxt(string name, CancellationToken ct = default) { Asked++; return new(keys.TryGetValue(name, out var v) ? [v] : []); }
        public Task<MimeKit.Cryptography.DnsTxtResponse> QueryTxtAsync(string name, CancellationToken ct = default) => Task.FromResult(QueryTxt(name, ct));
    }

    [Fact]
    public async Task Echte_Mail_einer_Marke_hoechstens_unsicher_gefaelschter_Pruefvermerk_hilft_nicht()
    {
        var gen = new Org.BouncyCastle.Crypto.Generators.RsaKeyPairGenerator();
        gen.Init(new Org.BouncyCastle.Crypto.KeyGenerationParameters(new Org.BouncyCastle.Security.SecureRandom(), 2048));
        var pair = gen.GenerateKeyPair();
        var pub = "v=DKIM1; k=rsa; p=" + Convert.ToBase64String(Org.BouncyCastle.X509.SubjectPublicKeyInfoFactory.CreateSubjectPublicKeyInfo(pair.Public).GetDerEncoded());
        var r = New("anna");
        var dns = new Keys(new() { ["s._domainkey.paypal.com"] = pub, ["s._domainkey.wegwerf.example"] = pub });
        r.Share.BrandKeys = dns;
        FraudShare.Shared = r.Share;
        var anna = _fx.Space("anna");
        const string text = Scam + " Tel. 030 1234567";
        const string pass = "dkim=pass header.d=paypal.com; dmarc=pass header.from=paypal.com";
        r.Service.Put(FraudMarks.Of(Mail("service@nachgeahmt.example", text), FraudMarks.Own.None), "phishing");
        await r.Load();
        MimeMessage Signed(string domain, string from = "service@paypal.com", string? before = null, string? after = null, long? length = null)
        {
            var m = Mail(from, text);
            new MimeKit.Cryptography.DkimSigner(pair.Private, domain, "s").Sign(m, [HeaderId.From, HeaderId.Subject]);
            if (length != null) m.Headers[HeaderId.DkimSignature] = m.Headers[HeaderId.DkimSignature].Replace("; b=", $"; l={length}; b=");
            var ms = new MemoryStream(); m.WriteTo(ms);
            return MimeMessage.Load(new MemoryStream(Encoding.UTF8.GetBytes((before ?? "") + Encoding.UTF8.GetString(ms.ToArray()) + (after ?? ""))));
        }
        string? Rule(MimeMessage m) => SpamSignals.Judge(anna, Account, m, null).Rule;
        // Der Prüfvermerk allein: Der Absender könnte ihn selbst geschrieben haben, wenn der eigene Mailserver keinen schreibt
        Assert.Equal("fraud-junk", Rule(Mail("service@paypal.com", text, auth: pass)));
        Assert.Equal(0, dns.Asked);
        // Von der Marke unterschrieben: höchstens unsicher, der Betrugshinweis bleibt
        var real = Signed("paypal.com");
        Assert.Equal("fraud-uncertain", Rule(real));
        Assert.Contains(PhishCheck.Check(anna, Account, real), f => f.Kind == "fraudshare");
        Assert.Equal(1, dns.Asked);
        // Verändert, fremde Signatur, zweiter Absender davor oder nur teilweise unterschrieben
        Assert.Equal("fraud-junk", Rule(Signed("paypal.com", after: "Neue Bankverbindung\r\n")));
        Assert.Equal("fraud-junk", Rule(Signed("wegwerf.example")));
        Assert.Equal("fraud-junk", Rule(Signed("paypal.com", before: "From: Service <service@paypal.com>\r\n")));
        Assert.Equal("fraud-junk", Rule(Signed("paypal.com", length: 10)));
        // Keine Marke: Die eigene gültige Signatur hilft nicht
        Assert.Equal("fraud-junk", Rule(Signed("wegwerf.example", "news@wegwerf.example")));
    }

    [Fact]
    public async Task Signal_im_Filter_und_Hinweis_ueber_der_Mail()
    {
        var r = New("anna");
        FraudShare.Shared = r.Share;
        var anna = _fx.Space("anna");
        var spam = anna.Settings.Spam;
        r.Service.Put(Sender.Item1, Sender.Item2);
        await r.Load();
        // Ein Merkmal: ändert nichts, was der Filter sonst sagt
        foreach (var learned in new double?[] { null, 0.01, 0.5 })
            Assert.DoesNotContain("fraud", SpamSignals.Judge(anna, Account, Mail(), learned).Rule ?? "");
        r.Service.Put(Sender.Item1, Sender.Item2, "phishing");
        Assert.DoesNotContain(PhishCheck.Check(anna, Account, Mail()), f => f.Kind == "fraudshare");
        // Der gemeldete Inhalt
        PutMail(r.Service, Mail(body: Scam));
        await r.Load();
        var bad = Mail(body: Scam);
        var junk = SpamSignals.Judge(anna, Account, bad, null);
        Assert.Equal("fraud-junk", junk.Rule);
        Assert.True(junk.Score >= spam.SpamCutoff);
        Assert.Equal("fraudshare", PhishCheck.Check(anna, Account, bad)[0].Kind);
        // Wer nicht teilnimmt, merkt nichts davon
        var ben = SpamSignals.Judge(_fx.Space("ben"), Account, bad, null);
        Assert.Equal(FraudShare.Rating.None, ben.Signals.Fraud.Level);
        Assert.DoesNotContain(PhishCheck.Check(_fx.Space("ben"), Account, bad), f => f.Kind == "fraudshare");
    }

    [Fact]
    public async Task Sichere_Absender_Adressbuch_und_Gesendet_gehen_vor()
    {
        var r = New("anna");
        FraudShare.Shared = r.Share;
        var anna = _fx.Space("anna");
        const string ok = "dkim=pass header.d=bekannt.example; dmarc=pass header.from=bekannt.example";
        const string bad = "spf=fail; dmarc=fail header.from=bekannt.example";
        var m = Mail("chef@bekannt.example", Scam, auth: ok);
        r.Service.Put(FraudMarks.Of(m, FraudMarks.Own.None), "phishing");
        await r.Load();
        Assert.Equal("fraud-junk", SpamSignals.Judge(anna, Account, m, null).Rule);
        MailStore.ReplaceFolders(anna.Db, "acc-anna", new() { ("Sent", "Sent", "/", "sent", true) });
        anna.Db.Exec(@"INSERT INTO mail(account,folder,uid,message_id,subject,from_name,from_addr,recipients,date,size,seen,flagged,has_att)
                       VALUES('acc-anna','Sent',1,'<s@test>','Hi','Anna','anna@example.org','{""to"":[{""address"":""chef@bekannt.example""}]}',$d,10,1,0,0)", ("$d", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
        SafeSenders.Forget(anna.Db);
        try
        {
            foreach (var trust in new[] { true, false })
            {
                // Auch wenn „Sichere Absender nie Junk“ aus ist
                anna.UpdateSettings(s => s.Spam.TrustKnown = trust);
                Assert.Equal(FraudShare.Rating.None, SpamSignals.Judge(anna, Account, m, null).Signals.Fraud.Level);
                Assert.DoesNotContain(PhishCheck.Check(anna, Account, m), f => f.Kind == "fraudshare");
            }
            // Nachweislich gefälscht: kein Vorrang
            Assert.Equal("fraud-junk", SpamSignals.Judge(anna, Account, Mail("chef@bekannt.example", Scam, auth: bad), null).Rule);
        }
        finally { anna.Db.Exec("DELETE FROM mail WHERE account='acc-anna'"); SafeSenders.Forget(anna.Db); anna.UpdateSettings(s => s.Spam.TrustKnown = true); }
    }

    // ---------------- Schon zugestellte Mails ----------------

    [Fact]
    public async Task Zugestellte_Mails_der_letzten_48_Stunden()
    {
        var r = New("cleo");
        FraudShare.Shared = r.Share;
        var cleo = _fx.Space("cleo");
        var db = cleo.Db;
        cleo.UpdateSettings(s => { s.MailAccounts.RemoveAll(a => a.Id == Account.Id); s.MailAccounts.Add(Account); });
        MailStore.ReplaceFolders(db, Account.Id, new() { ("INBOX", "Posteingang", "/", "inbox", true), ("Junk", "Junk", "/", "junk", true), ("Archiv", "Archiv", "/", "archive", true) });
        db.Exec("DELETE FROM mail WHERE account=$a", ("$a", Account.Id));
        MimeMessage Put(uint uid, bool seen, string from, string body = "Hallo", string folder = "INBOX")
        {
            var m = Mail(from, body);
            var ms = new MemoryStream(); m.WriteTo(ms);
            db.Exec(@"INSERT INTO mail(account,folder,uid,message_id,subject,from_name,from_addr,recipients,date,size,seen,flagged,has_att,cached) VALUES($a,$f,$u,$id,'Hinweis','x',$from,'{}',$d,10,$s,0,0,1)",
                ("$a", Account.Id), ("$f", folder), ("$u", (long)uid), ("$id", m.MessageId), ("$from", from), ("$d", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()), ("$s", seen ? 1 : 0));
            MailStore.StoreRaw(db, Account.Id, folder, uid, ms.ToArray(), m);
            r.Share.Remember(cleo, Account, folder, uid, m, r.Share.Seq());
            return m;
        }
        var sync = _fx.Factory.Services.GetRequiredService<MailSync>();
        var outbox = _fx.Factory.Services.GetRequiredService<MailOutbox>();
        var found = new List<uint>();
        r.Share.Found = x => { found.Add(x.Uid); FraudShareApi.Found(r.Share, cleo, x, sync, outbox); };

        await r.Load();
        Put(1, false, "a@alt.example");
        r.Later(TimeSpan.FromHours(49));
        const string both = Scam;
        Put(2, false, "a@neu.example", both); Put(3, true, "a@neu.example", both); Put(4, false, "a@neu.example"); Put(5, false, "a@andere.example");
        Put(6, false, "a@neu.example", both); MailStore.SetSpamScore(db, Account.Id, "INBOX", 6, 0);
        var mine = Put(7, false, "a@neu.example", both); r.Share.Clear(cleo, mine);
        var version = sync.Version(cleo.User.Id);

        foreach (var d in new[] { "alt.example", "neu.example" }) r.Service.Put("sender", FraudMarks.Hash("sender", d), "phishing");
        PutMail(r.Service, Mail(body: Scam));
        await r.Load();

        // Nur passende und nur aus den letzten 48 Stunden; was der Benutzer schon entschieden hat, bleibt
        Assert.Equal([2u, 3u, 4u, 6u], found.Order());
        Assert.True(sync.Version(cleo.User.Id) > version);
        var spam = cleo.Settings.Spam;
        MailRow? Row(uint uid) => MailStore.Row(db, Account.Id, "INBOX", uid);
        // Ungelesen: wie beim Eintreffen
        Assert.Null(Row(2));
        // Nur der Absender: bleibt, wie sie ist
        Assert.Null(Row(4)!.Spam);
        // Gelesen: bleibt liegen, mit Hinweis
        Assert.InRange(Row(3)!.Spam!.Value, spam.HamCutoff, spam.SpamCutoff - 0.001);
        Assert.Contains(PhishCheck.Check(cleo, Account, MimeMessage.Load(new MemoryStream(MailStore.Raw(db, Account.Id, "INBOX", 3)!))), f => f.Kind == "fraudshare");
        Assert.Equal(0, Row(6)!.Spam);
        Assert.Null(Row(5)!.Spam);

        // Dieselben Einträge noch einmal (andere Zahl): nicht erneut prüfen
        found.Clear();
        r.Service.Put("sender", FraudMarks.Hash("sender", "neu.example"), "phishing", 2);
        await r.Load();
        Assert.Empty(found);
        cleo.UpdateSettings(s => s.MailAccounts.RemoveAll(a => a.Id == Account.Id));
    }

    // ---------------- Verwaltung ----------------

    [Fact]
    public async Task Admin_schaltet_ab_und_wieder_ein()
    {
        var r = New("anna");
        FraudShare.Shared = r.Share;
        var anna = _fx.Space("anna");
        PutMail(r.Service, Mail(body: Scam));
        await r.Load();
        r.Share.Report(anna, Mail("a@zwei.example"), FraudShare.Junk);
        r.Config!.Update(s => s.FraudShareOff = true);
        var n = r.Service.Total;
        await r.Send(); await r.Load();
        r.Share.Report(anna, Mail("a@drei.example"), FraudShare.Junk);
        await r.Share.BeforeCheck(anna, default);
        Assert.Equal(n, r.Service.Total);
        Assert.False(r.Share.On(anna));
        Assert.Equal(FraudShare.Rating.None, SpamSignals.Judge(anna, Account, Mail(body: Scam), null).Signals.Fraud.Level);
        r.Config.Update(s => s.FraudShareOff = false);
        r.Share.Reopened();
        await r.Share.Refresh();
        Assert.True(r.Service.Total > n);
        Assert.Equal(FraudShare.Rating.Junk, SpamSignals.Judge(anna, Account, Mail(body: Scam), null).Signals.Fraud.Level);
        // Kennung ausgeschaltet
        Features.Set([Features.FraudShare]);
        Assert.False(r.Share.On(anna));
    }

    // ---------------- Schnittstelle ----------------

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        var body = await r.Content.ReadAsStringAsync();
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    private static async Task Until(Func<bool> done, int seconds = 30)
    {
        for (var end = DateTime.UtcNow.AddSeconds(seconds); !done() && DateTime.UtcNow < end; await Task.Delay(50)) { }
        Assert.True(done());
    }

    [Fact]
    public async Task Schnittstelle_fuer_die_Oberflaeche()
    {
        var share = _fx.Factory.Services.GetRequiredService<FraudShare>();
        FraudShare.Shared = share;
        // Merkmale lassen sich sofort absenden, wenn die Uhr vorgeht
        var ahead = TimeSpan.Zero;
        share.Now = () => DateTimeOffset.UtcNow + ahead;
        var service = _all.Service;
        async Task<HttpClient> Login(string login)
        {
            var c = _fx.Factory.CreateClient();
            Assert.True((await c.PostAsJsonAsync("/api/auth/login", new { login, password = "geheim-123456" })).IsSuccessStatusCode);
            return c;
        }
        var (dora, admin) = (await Login("dora"), await Login("anna"));
        var space = _fx.Space("dora");
        var db = space.Db;
        space.UpdateSettings(s => { s.MailAccounts.RemoveAll(a => a.Id == Account.Id); s.MailAccounts.Add(Account); });
        MailStore.ReplaceFolders(db, Account.Id, new() { ("INBOX", "Posteingang", "/", "inbox", true), ("Junk", "Junk", "/", "junk", true), ("Sent", "Gesendet", "/", "sent", true) });
        string Put(string folder, uint uid, string from, string body = "Hallo")
        {
            var m = Mail(from, body);
            var ms = new MemoryStream(); m.WriteTo(ms);
            db.Exec(@"INSERT INTO mail(account,folder,uid,message_id,subject,from_name,from_addr,recipients,date,size,seen,flagged,has_att,cached) VALUES($a,$f,$u,$id,'Hinweis','x',$from,'{}',$d,10,0,0,0,1)",
                ("$a", Account.Id), ("$f", folder), ("$u", (long)uid), ("$id", m.MessageId), ("$from", from), ("$d", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
            MailStore.StoreRaw(db, Account.Id, folder, uid, ms.ToArray(), m);
            return m.MessageId;
        }
        Task<HttpResponseMessage> Click(string what, string folder, params uint[] uids) => dora.PostAsJsonAsync($"/api/mail/{Account.Id}/{what}", new { folder, uids });
        Task<HttpResponseMessage> Report(string @as, string folder, uint uid) => dora.PostAsJsonAsync($"/api/mail/{Account.Id}/report", new { folder, uid, @as });
        async Task<(string?, bool)> Stand(string folder, uint uid)
        {
            var x = await Json(await dora.GetAsync($"/api/mail/{Account.Id}/report?folder={folder}&uid={uid}"));
            return (x.GetProperty("own").GetString(), x.GetProperty("flagged").GetBoolean());
        }
        (string, string) S(string domain) => ("sender", FraudMarks.Hash("sender", domain));
        Dictionary<(string, string), FraudClient.Tally> Votes() => service.Votes.ToDictionary(x => (x.Key.K, x.Key.H), x => x.Value);
        async Task Send() { ahead += TimeSpan.FromSeconds(61); await share.WorkAsync(default); }

        // Vor der Teilnahme
        var s = await Json(await dora.GetAsync("/api/settings/fraud"));
        Assert.Equal((true, false, false), (s.GetProperty("available").GetBoolean(), s.GetProperty("on").GetBoolean(), s.GetProperty("active").GetBoolean()));
        Assert.Equal(JsonValueKind.Null, s.GetProperty("version").ValueKind);
        Assert.False((await Json(await dora.GetAsync("/api/mail/status"))).GetProperty("fraud").GetBoolean());
        Put("INBOX", 1, "a@eins.example");
        Assert.Equal(HttpStatusCode.NotFound, (await Report("phishing", "INBOX", 1)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await dora.PostAsJsonAsync("/api/settings/fraud/refresh", new { })).StatusCode);
        Assert.Equal(0, service.Total);

        // Teilnehmen: ganzer Bestand sofort, im Hintergrund
        s = await Json(await dora.PutAsJsonAsync("/api/settings/fraud", new { on = true }));
        Assert.True(s.GetProperty("active").GetBoolean());
        await Until(() => share.Status().Version != null);
        // Teilnehmen allein meldet die Installation nicht an
        await share.WorkAsync(default);
        Assert.Equal(0, service.Registrations);
        Assert.Equal(JsonValueKind.Null, (await Json(await admin.GetAsync("/api/admin/spamlists"))).GetProperty("fraudId").ValueKind);
        s = await Json(await dora.GetAsync("/api/settings/fraud"));
        Assert.Equal(1, s.GetProperty("version").GetInt64());
        Assert.Equal((share.Status().Entries, false), (s.GetProperty("entries").GetInt32(), s.GetProperty("failed").GetBoolean()));
        Assert.True(s.GetProperty("updated").GetDateTimeOffset() > DateTimeOffset.UtcNow.AddMinutes(-1));
        var loaded = await Json(await dora.PostAsJsonAsync("/api/settings/fraud/refresh", new { }));
        Assert.Equal((1, false), (loaded.GetProperty("version").GetInt64(), loaded.GetProperty("failed").GetBoolean()));
        Assert.Equal(JsonValueKind.Null, s.GetProperty("id").ValueKind);
        Assert.True((await Json(await dora.GetAsync("/api/mail/status"))).GetProperty("fraud").GetBoolean());
        // Speichern der übrigen Junk-Einstellungen (ältere App ohne das Feld) lässt die Teilnahme in Ruhe
        Assert.Equal(HttpStatusCode.OK, (await dora.PutAsJsonAsync("/api/settings/spam", new { enabled = true })).StatusCode);
        Assert.True(space.Settings.Spam.FraudShare);

        // Melden: je Aufruf eine Mail, als Junk gelernt, nach Junk verschoben
        Put("INBOX", 2, "a@zwei.example"); var third = Put("INBOX", 3, "a@drei.example"); Put("Junk", 4, "a@vier.example"); Put("Sent", 5, "a@fuenf.example"); Put("INBOX", 6, "a@sechs.example", Scam);
        Assert.Equal((null, false), await Stand("INBOX", 1));
        foreach (var uid in new uint[] { 1, 2 }) Assert.True((await Json(await Report("phishing", "INBOX", uid))).GetProperty("reported").GetBoolean());
        Assert.Null(MailStore.Row(db, Account.Id, "INBOX", 1));
        Assert.Equal(HttpStatusCode.OK, (await Report("junk", "INBOX", 3)).StatusCode);
        // Im Junk-Ordner bleibt sie liegen
        Assert.Equal((null, true), await Stand("Junk", 4));
        Assert.Equal(HttpStatusCode.OK, (await Report("phishing", "Junk", 4)).StatusCode);
        Assert.NotNull(MailStore.Row(db, Account.Id, "Junk", 4));
        Assert.Equal(("phishing", true), await Stand("Junk", 4));
        // Gesendetes wird nie gemeldet
        Assert.Equal(HttpStatusCode.OK, (await Report("junk", "Sent", 5)).StatusCode);
        // Ohne Hinweis lässt sich nichts als vertrauenswürdig einstufen
        Assert.False((await Json(await Report("good", "INBOX", 6))).GetProperty("changed").GetBoolean());
        Assert.Equal((null, false), await Stand("INBOX", 6));
        Assert.Equal(HttpStatusCode.BadRequest, (await Report("pair", "INBOX", 6)).StatusCode);
        // „Junk“, „Kein Junk“ und Verschieben melden nichts, auch nicht für eine einzelne Mail
        for (uint i = 60; i < 65; i++) Put("INBOX", i, $"a@still{i}.example");
        for (uint i = 65; i < 68; i++) Put("Junk", i, $"a@still{i}.example");
        Assert.Equal(HttpStatusCode.OK, (await Click("junk", "INBOX", 60, 61)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Click("junk", "INBOX", 62)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Click("notjunk", "INBOX", 63)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Click("notjunk", "Junk", 65, 66)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await dora.PostAsJsonAsync($"/api/mail/{Account.Id}/move", new { folder = "INBOX", uids = new[] { 64 }, target = "Junk" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await dora.PostAsJsonAsync($"/api/mail/{Account.Id}/move", new { folder = "Junk", uids = new[] { 67 }, target = "INBOX" })).StatusCode);
        Assert.Null(MailStore.Row(db, Account.Id, "INBOX", 60)); Assert.Null(MailStore.Row(db, Account.Id, "Junk", 66));
        // Die früheren Wege für viele Mails gibt es nicht mehr
        Assert.False((await Click("phishing", "INBOX", 6)).IsSuccessStatusCode);
        // Heraus aus Junk nimmt die eigene Meldung zurück: verschoben oder „Kein Junk“
        foreach (var uid in new uint[] { 70, 71 }) { Put("Junk", uid, $"a@heraus{uid}.example"); await Json(await Report("junk", "Junk", uid)); }
        await Send();
        Assert.Equal((J, J), (Votes()[S("heraus70.example")], Votes()[S("heraus71.example")]));
        Assert.Equal(HttpStatusCode.OK, (await dora.PostAsJsonAsync($"/api/mail/{Account.Id}/move", new { folder = "Junk", uids = new[] { 70 }, target = "INBOX" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Click("notjunk", "Junk", 71)).StatusCode);
        await Send();
        Assert.Equal(new Dictionary<(string, string), FraudClient.Tally> { [S("eins.example")] = P, [S("zwei.example")] = P, [S("drei.example")] = J, [S("vier.example")] = P }, Votes());

        // Rückgängig nimmt die Meldung zurück, „Als vertrauenswürdig einstufen“ ersetzt sie durch good
        await Json(await dora.PostAsJsonAsync($"/api/mail/{Account.Id}/move-back", new { folder = "Junk", target = "INBOX", messageIds = new[] { third }, reported = new[] { third } }));
        Assert.Equal(HttpStatusCode.OK, (await Report("good", "Junk", 4)).StatusCode);
        Assert.Null(MailStore.Row(db, Account.Id, "Junk", 4));
        await Send();
        Assert.Equal(new Dictionary<(string, string), FraudClient.Tally> { [S("eins.example")] = P, [S("zwei.example")] = P, [S("vier.example")] = G }, Votes());

        // Rückgängig danach: Die Meldung von vorher gilt wieder, auch im Junk-Ordner geändert
        var kept = Put("Junk", 40, "a@vierzig.example");
        await Json(await Report("junk", "Junk", 40));
        await Send();
        await Json(await Report("phishing", "Junk", 40));
        await Send();
        Assert.Equal(P, Votes()[S("vierzig.example")]);
        await Json(await dora.PostAsJsonAsync($"/api/mail/{Account.Id}/move-back", new { folder = "Junk", target = "Junk", messageIds = new[] { kept }, reported = new[] { kept } }));
        await Send();
        Assert.Equal(J, Votes()[S("vierzig.example")]);
        var raw40 = MailStore.Raw(db, Account.Id, "Junk", 40)!;
        await Json(await Report("good", "Junk", 40));
        // Der Mailserver fehlt im Test: von Hand wieder in den Junk-Ordner, wie „Rückgängig“ es täte
        db.Exec(@"INSERT INTO mail(account,folder,uid,message_id,subject,from_name,from_addr,recipients,date,size,seen,flagged,has_att,cached) VALUES($a,'Junk',40,$id,'Hinweis','x','x','{}',1,10,0,0,0,1)", ("$a", Account.Id), ("$id", kept));
        MailStore.StoreRaw(db, Account.Id, "Junk", 40, raw40, MimeMessage.Load(new MemoryStream(raw40)));
        await Send();
        Assert.Equal(G, Votes()[S("vierzig.example")]);
        await Json(await dora.PostAsJsonAsync($"/api/mail/{Account.Id}/move-back", new { folder = "INBOX", target = "Junk", messageIds = new[] { kept }, reported = new[] { kept } }));
        await Send();
        Assert.Equal(J, Votes()[S("vierzig.example")]);
        await Json(await dora.PostAsJsonAsync($"/api/mail/{Account.Id}/move-back", new { folder = "Junk", target = "Junk", messageIds = new[] { kept }, reported = new[] { kept } }));
        await Send();
        Assert.DoesNotContain(S("vierzig.example"), Votes().Keys);

        // Warum? nennt die Treffer
        service.Put("sender", S("sechs.example").Item2, "phishing", 21); foreach (var x in FraudMarks.Of(Mail(body: Scam), FraudMarks.Own.None).Where(x => x.Kind == "text")) service.Put(x.Kind, x.Hash, "phishing", 4);
        ahead += TimeSpan.FromMinutes(11);
        Assert.Equal(HttpStatusCode.NoContent, (await dora.PostAsync("/api/mail/fraud/refresh", null)).StatusCode);
        await Until(() => share.Status().Version == service.Version);
        var why = await Json(await dora.GetAsync($"/api/mail/{Account.Id}/spam-why?folder=INBOX&uid=6"));
        Assert.Equal("fraud-junk", why.GetProperty("rule").GetString());
        Assert.Equal("""{"cls":"phishing","count":4,"more":false}""", why.GetProperty("fraud").GetRawText());
        Assert.Equal("""[{"kind":"sender","cls":"phishing","marks":1,"count":20,"more":true},{"kind":"text","cls":"phishing","marks":12,"count":4,"more":false}]""", why.GetProperty("fraudHits").GetRawText());
        // Über der Mail dieselbe Zahl
        var mail = await Json(await dora.GetAsync($"/api/mail/{Account.Id}/message?folder=INBOX&uid=6"));
        Assert.Equal("""{"cls":"phishing","count":4,"more":false}""", mail.GetProperty("fraud").GetRawText());
        Assert.Equal("fraudshare", mail.GetProperty("phish")[0].GetProperty("kind").GetString());
        Assert.Equal("""{"own":null,"flagged":true,"reportable":true}""", mail.GetProperty("report").GetRawText());
        // „Als vertrauenswürdig einstufen“ im Posteingang: good gemeldet, kein Hinweis mehr
        MailStore.SetSpamScore(db, Account.Id, "INBOX", 6, 0.85);
        Assert.True((await Json(await Report("good", "INBOX", 6))).GetProperty("reported").GetBoolean());
        Assert.Equal(0d, MailStore.Row(db, Account.Id, "INBOX", 6)!.Spam);
        Assert.Equal(("good", false), await Stand("INBOX", 6));
        // Nur der Spamfilter war unsicher: auch das ist ein Hinweis
        Put("INBOX", 41, "a@einundvierzig.example");
        MailStore.SetSpamScore(db, Account.Id, "INBOX", 41, 0.3);
        Assert.Equal((null, true), await Stand("INBOX", 41));
        await Send();
        Assert.Equal(G, Votes()[S("sechs.example")]);
        Assert.Equal(JsonValueKind.Null, (await Json(await dora.GetAsync($"/api/mail/{Account.Id}/message?folder=INBOX&uid=6"))).GetProperty("fraud").ValueKind);

        // Rückgängig im Junk-Ordner: die Mail bleibt, die Meldung nicht
        var stays = Put("Junk", 2001, "a@zurueck.example");
        Assert.True((await Json(await Report("phishing", "Junk", 2001))).GetProperty("reported").GetBoolean());
        await Json(await dora.PostAsJsonAsync($"/api/mail/{Account.Id}/move-back", new { folder = "Junk", target = "Junk", messageIds = new[] { stays }, reported = new[] { stays } }));
        Assert.NotNull(MailStore.Row(db, Account.Id, "Junk", 2001));
        // Gleichzeitige Klicks: eine Meldung
        Put("Junk", 2002, "a@doppelt.example");
        var twice = await Task.WhenAll(Enumerable.Range(0, 8).Select(async _ => (await Json(await Report("phishing", "Junk", 2002))).GetProperty("reported").GetBoolean()));
        Assert.Single(twice, x => x);
        // Eine Mail, die es nicht gibt: Fehler wie bisher
        Assert.False((await Click("junk", "INBOX", 999)).IsSuccessStatusCode);
        Assert.False((await Report("junk", "INBOX", 999)).IsSuccessStatusCode);
        await Send();
        Assert.DoesNotContain(S("zurueck.example"), Votes().Keys);
        Assert.Equal(P, Votes()[S("doppelt.example")]);

        // Verwaltung: Kennung zeigen, abschalten
        var lists = await Json(await admin.GetAsync("/api/admin/spamlists"));
        Assert.True(lists.GetProperty("fraudShare").GetBoolean());
        Assert.Equal(service.Keys.Keys.Single(), lists.GetProperty("fraudId").GetString());
        Assert.Equal(HttpStatusCode.Forbidden, (await dora.PutAsJsonAsync("/api/admin/spamlists/fraud", new { on = false })).StatusCode);
        Assert.False((await Json(await admin.PutAsJsonAsync("/api/admin/spamlists/fraud", new { on = false }))).GetProperty("fraudShare").GetBoolean());
        s = await Json(await dora.GetAsync("/api/settings/fraud"));
        Assert.Equal((false, true, false), (s.GetProperty("available").GetBoolean(), s.GetProperty("on").GetBoolean(), s.GetProperty("active").GetBoolean()));
        Assert.False((await Json(await dora.GetAsync("/api/mail/status"))).GetProperty("fraud").GetBoolean());
        Assert.Equal(HttpStatusCode.NotFound, (await Report("phishing", "INBOX", 6)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync("/api/settings/fraud", new { on = true })).StatusCode);
        Assert.True((await Json(await admin.PutAsJsonAsync("/api/admin/spamlists/fraud", new { on = true }))).GetProperty("fraudShare").GetBoolean());

        // Teilnahme beenden: alles zurückgenommen
        s = await Json(await dora.PutAsJsonAsync("/api/settings/fraud", new { on = false }));
        Assert.False(s.GetProperty("active").GetBoolean());
        await Until(() => service.Votes.IsEmpty);

        Features.Set([Features.FraudShare]);
        Assert.Equal(HttpStatusCode.NotFound, (await dora.GetAsync("/api/settings/fraud")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await dora.PostAsync("/api/mail/fraud/refresh", null)).StatusCode);
        Assert.Empty(service.Problems);
        space.UpdateSettings(x => x.MailAccounts.RemoveAll(a => a.Id == Account.Id));
    }

    [Fact]
    public async Task Rueckgaengig_nimmt_nur_zurueck_was_der_Klick_gemeldet_hat()
    {
        var share = New("ben").Share;
        FraudShare.Shared = share;
        var c = _fx.Factory.CreateClient();
        Assert.True((await c.PostAsJsonAsync("/api/auth/login", new { login = "ben", password = "geheim-123456" })).IsSuccessStatusCode);
        var space = _fx.Space("ben");
        MailAccount[] accounts = [new() { Id = "acc-b1", Name = "Eins", Email = "ben@eins.example", ImapHost = "imap.eins.example" }, new() { Id = "acc-b2", Name = "Zwei", Email = "ben@zwei.example", ImapHost = "imap.zwei.example" }];
        space.UpdateSettings(s => s.MailAccounts.AddRange(accounts));
        try
        {
            MimeMessage both = Mail("a@beide.example"), fresh = Mail("a@frisch.example"), textOnly = Mail("wer@gmail.com", Scam);
            void Put(string account, string folder, uint uid, MimeMessage m)
            {
                var ms = new MemoryStream(); m.WriteTo(ms);
                space.Db.Exec(@"INSERT INTO mail(account,folder,uid,message_id,subject,from_name,from_addr,recipients,date,size,seen,flagged,has_att,cached) VALUES($a,$f,$u,$id,'Hinweis','x','x','{}',1,10,0,0,0,1)",
                    ("$a", account), ("$f", folder), ("$u", (long)uid), ("$id", m.MessageId));
                MailStore.StoreRaw(space.Db, account, folder, uid, ms.ToArray(), m);
            }
            foreach (var a in accounts) MailStore.ReplaceFolders(space.Db, a.Id, new() { ("INBOX", "Posteingang", "/", "inbox", true), ("Junk", "Junk", "/", "junk", true) });
            Put("acc-b1", "INBOX", 1, both); Put("acc-b2", "INBOX", 1, both); Put("acc-b2", "INBOX", 2, fresh); Put("acc-b2", "Junk", 3, textOnly);
            async Task<(bool, bool)> Click(string account, string @as, string folder, uint uid)
            {
                var r = await Json(await c.PostAsJsonAsync($"/api/mail/{account}/report", new { folder, uid, @as }));
                return (r.GetProperty("reported").GetBoolean(), r.GetProperty("changed").GetBoolean());
            }
            bool Is(MimeMessage m, string cls) => share.Is(space, SpamFilter.KeyOf(m), cls);

            Assert.Equal((true, true), await Click("acc-b1", "junk", "INBOX", 1));
            // Dieselbe Mail im zweiten Konto: verschoben, nicht noch einmal gemeldet
            Assert.Equal((false, false), await Click("acc-b2", "junk", "INBOX", 1));
            Assert.Null(MailStore.Row(space.Db, "acc-b2", "INBOX", 1));
            Assert.Equal((true, true), await Click("acc-b2", "junk", "INBOX", 2));
            await Json(await c.PostAsJsonAsync("/api/mail/acc-b2/move-back", new { folder = "Junk", target = "INBOX", messageIds = new[] { both.MessageId, fresh.MessageId }, reported = new[] { fresh.MessageId } }));
            Assert.True(Is(both, FraudShare.Junk));
            Assert.False(Is(fresh, FraudShare.Junk));

            // „Als vertrauenswürdig einstufen“ ohne Merkmal für „good“: nicht als Meldung gezählt, Rückgängig stellt die Meldung trotzdem wieder her
            Assert.Equal(FraudShare.Filed.Reported, share.Report(space, textOnly, FraudShare.Phishing));
            Assert.Equal((false, true), await Click("acc-b2", "good", "Junk", 3));
            Assert.True(Is(textOnly, FraudShare.Good));
            await Json(await c.PostAsJsonAsync("/api/mail/acc-b2/move-back", new { folder = "INBOX", target = "Junk", messageIds = new[] { textOnly.MessageId }, reported = new[] { textOnly.MessageId } }));
            Assert.True(Is(textOnly, FraudShare.Phishing));

            // „Als vertrauenswürdig einstufen“ im Posteingang: Die Mail bleibt liegen, Rückgängig stellt Einstufung, Bewertung und Warnung wieder her
            var doubt = Mail("wer@zweifel.example", "Rechnung");
            Put("acc-b1", "INBOX", 7, doubt);
            MailStore.SetSpamScore(space.Db, "acc-b1", "INBOX", 7, 0.42);
            Assert.True((await Click("acc-b1", "good", "INBOX", 7)).Item2);
            Assert.Equal((true, true, 0d), (Is(doubt, FraudShare.Good), PhishDismissed.Of(space.Db, doubt.MessageId), MailStore.Row(space.Db, "acc-b1", "INBOX", 7)!.Spam ?? 0));
            await Json(await c.PostAsJsonAsync("/api/mail/acc-b1/move-back", new { folder = "INBOX", target = "INBOX", messageIds = new[] { doubt.MessageId }, reported = new[] { doubt.MessageId }, spam = 0.42 }));
            Assert.Equal((false, false, 0.42), (Is(doubt, FraudShare.Good), PhishDismissed.Of(space.Db, doubt.MessageId), MailStore.Row(space.Db, "acc-b1", "INBOX", 7)!.Spam ?? 0));
            // Vorher ohne Bewertung: danach auch
            Assert.True((await Click("acc-b1", "good", "INBOX", 7)).Item2);
            await Json(await c.PostAsJsonAsync("/api/mail/acc-b1/move-back", new { folder = "INBOX", target = "INBOX", messageIds = new[] { doubt.MessageId }, reported = new[] { doubt.MessageId }, spam = (double?)null }));
            Assert.Null(MailStore.Row(space.Db, "acc-b1", "INBOX", 7)!.Spam);

            // [feature:smarthold]
            // Der Termin, den die Einstufung freigegeben hat, geht mit „Rückgängig“ wieder
            var parcel = Mail("noreply@dhl.de");
            parcel.Subject = "Ihre Sendung kommt heute";
            parcel.Date = DateTimeOffset.UtcNow;
            parcel.Body = new TextPart("html") { Text = "<p>DHL: Ihre Sendung 00340434161234567890 kommt heute zwischen 10:30 und 13:30 Uhr.</p>" };
            Put("acc-b1", "INBOX", 8, parcel);
            space.Db.Exec("UPDATE mail SET date=$d WHERE account='acc-b1' AND uid=8", ("$d", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
            MailStore.SetSpamScore(space.Db, "acc-b1", "INBOX", 8, 0.42);
            int Entries() => DmOffice.Pim.PimStore.Objects(space.Db, SmartMail.CalendarFor(space.Db).Id).Count;
            Assert.Equal((0, 0), (SmartMail.Scan(space, accounts[0]), Entries()));
            Assert.True((await Click("acc-b1", "good", "INBOX", 8)).Item2);
            Assert.Equal(1, Entries());
            await Json(await c.PostAsJsonAsync("/api/mail/acc-b1/move-back", new { folder = "INBOX", target = "INBOX", messageIds = new[] { parcel.MessageId }, reported = new[] { parcel.MessageId }, spam = 0.42 }));
            Assert.Equal((0, 0), (SmartMail.Scan(space, accounts[0]), Entries()));
            // [/feature:smarthold]
        }
        finally
        {
            space.UpdateSettings(s => s.MailAccounts.RemoveAll(a => a.Id is "acc-b1" or "acc-b2"));
        }
    }
}
