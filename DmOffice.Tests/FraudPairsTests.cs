// [feature:fraudpairs]
using System.Text;
using DmOffice.Core;
using DmOffice.Mail;
using DmOffice.Pim;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Kennung fraudpairs: Verbindungen von Absenderdomain und Linkziel - bilden, melden, laden, auswerten.</summary>
[Collection("server")]
public sealed class FraudPairsTests : IDisposable
{
    private const string Pass = "dmarc=pass header.from=paketdienst.example", Shop = "info@paketdienst.example";
    private const string Link = """<p><a href="https://www.paketdienst-verfolgung.example/x">www.paketdienst-status.example</a></p>""";
    private static readonly string Pair = FraudMarks.Hash("pair", "paketdienst.example|paketdienst-verfolgung.example");
    private static readonly FraudClient.Tally J = new(1, 0, 0), P = new(0, 1, 0), G = new(0, 0, 1);

    private readonly List<string> _before = Features.InReleaseOff.ToList();
    private readonly FraudShare? _shared = FraudShare.Shared;
    private readonly string _dir = Directory.CreateTempSubdirectory("dmpairs").FullName;
    private readonly FraudService _service = new();
    private readonly FraudShare _share;
    private readonly ServerConfig _config;
    private readonly UserSpace _anna, _ben;
    private DateTimeOffset _now = DateTimeOffset.FromUnixTimeSeconds(1797940800);
    private readonly MailAccount _account = new() { Id = "a", Email = "anna@eigen.example", ImapHost = "imap.eigen.example" };

    public FraudPairsTests()
    {
        Features.Set([]);
        UserSpace Space(string login)
        {
            var s = new UserSpace(new UserRecord { Login = login }, new UserDb(Path.Combine(_dir, login + ".db"), new byte[32], login));
            s.UpdateSettings(x => { x.MailAccounts.Add(_account); x.Spam.FraudShare = true; });
            MailStore.ReplaceFolders(s.Db, "a", [("INBOX", "INBOX", "/", "inbox", true)]);
            return s;
        }
        (_anna, _ben) = (Space("anna"), Space("ben"));
        var paths = new DataPaths(Path.Combine(_dir, "server"));
        Directory.CreateDirectory(paths.Root);
        var vault = new Vault(paths, "test-" + Guid.NewGuid());
        _config = new ServerConfig(paths, vault);
        _share = new FraudShare(paths, vault, _config, () => [(_anna.User.Id, _anna), (_ben.User.Id, _ben)], new FraudClient(_service.Url) { Bits = 1 }) { Now = () => _now };
        FraudShare.Shared = _share;
    }

    public void Dispose()
    {
        FraudShare.Shared = _shared;
        Features.Set(_before);
        _service.Dispose();
        try { Directory.Delete(_dir, true); } catch (IOException) { }
    }

    private async Task Send() { _now += TimeSpan.FromSeconds(61); await _share.WorkAsync(default); }
    private async Task Load() { _now += TimeSpan.FromMinutes(11); await _share.Refresh(); }
    private Dictionary<(string, string), FraudClient.Tally> Votes => _service.Votes.ToDictionary(x => (x.Key.K, x.Key.H), x => x.Value);
    private FraudClient.Tally? PairVote => Votes.TryGetValue(("pair", Pair), out var v) ? v : null;

    private static MimeMessage Mail(string html = Link, string from = Shop, string? auth = Pass, string name = "Paketdienst", string? replyTo = null, string headers = "", string? id = null)
    {
        var sb = new StringBuilder();
        if (auth != null) sb.Append($"Authentication-Results: imap.eigen.example; {auth}\r\n");
        sb.Append($"From: {name} <{from}>\r\n{headers}");
        if (replyTo != null) sb.Append($"Reply-To: {replyTo}\r\n");
        sb.Append($"To: anna@eigen.example\r\nSubject: Sendung\r\nMessage-ID: <{id ?? Guid.NewGuid().ToString("N")}@x>\r\nDate: Thu, 24 Dec 2026 09:00:00 +0100\r\nContent-Type: text/html; charset=utf-8\r\n\r\n{html}\r\n");
        return MimeMessage.Load(new MemoryStream(Encoding.UTF8.GetBytes(sb.ToString())));
    }

    private string Kinds(MimeMessage m, UserSpace? space = null) => string.Join(',', PhishCheck.Check(space ?? _anna, _account, m).Select(f => f.Kind));
    private int Pairs(MimeMessage m, string cls = "good", UserSpace? space = null) => _share.PairsOf(space ?? _anna, _account, m, cls).Count;
    private async Task Release(params string[] pairs) { foreach (var p in pairs) _service.Put("pair", FraudMarks.Hash("pair", p), "good", 1); await Load(); }
    private Task Release() => Release("paketdienst.example|paketdienst-verfolgung.example");

    // ---------------- Bilden ----------------

    [Fact]
    public void Merkmal_wie_im_Protokoll()
    {
        Assert.Equal("c0968768b03ad2efae9c2255f498fff3", Pair);
        Assert.Equal("7be0b574356e4ac455af9f9a7b75c5b6", FraudMarks.Hash("pair", "paketdienst-verfolgung.example|paketdienst.example"));
        Assert.Equal("paketdienst.example|paketdienst-verfolgung.example", FraudPairs.Value("news.Paketdienst.example", "www.paketdienst-verfolgung.example.", "/", FraudMarks.Own.None));
        Assert.Equal("xn--bcher-kva.example|ziel.example", FraudPairs.Value("bücher.example", "ziel.example", "/", FraudMarks.Own.None));
    }

    [Theory]
    [InlineData("www.shop.example", "shop.example")]            // gleiche Domain
    [InlineData("gmail.com", "ziel.example")]                    // Freemail
    [InlineData("shop.example", "gmx.de")]
    [InlineData("shop.example", "paypal.com")]                   // Ausnahmeliste
    [InlineData("firma.onmicrosoft.com", "ziel.example")]
    [InlineData("shop.example", "firma.onmicrosoft.com")]
    [InlineData("shop.example", "x.list-manage.com")]            // Versender, dieselbe Domain für Tausende Firmen
    [InlineData("shop.example", "seite.pages.dev")]              // gemietete Seiten
    [InlineData("shop.example", "seite.netlify.app")]
    [InlineData("shop.example", "eimer.s3.eu-west-3.amazonaws.com")]
    [InlineData("seite.herokuapp.com", "ziel.example")]
    [InlineData("shop.example", "bit.ly")]                       // Kurzlinks
    [InlineData("shop.example", "t.co")]
    [InlineData("shop.example", "www.google.de", "/url")]        // Weiterleiter
    [InlineData("shop.example", "docs.google.com", "/forms/x")]
    [InlineData("simplelogin.co", "ziel.example")]               // Alias-Dienst
    [InlineData("shop.example", "www.eigen.example")]            // eigene Domain
    [InlineData("post.eigen.example", "ziel.example")]
    [InlineData("shop.example", "irgendwer.uk.com")]             // Endung mit vielen Inhabern
    [InlineData("shop.example", "192.0.2.7")]
    [InlineData("shop.example", "nas.local")]
    [InlineData("shop.example", null)]
    public void Kein_Paar(string? sender, string? target, string path = "/") =>
        Assert.Null(FraudPairs.Value(sender, target, path, FraudMarks.OwnOf(_anna)));

    [Fact]
    public void Alle_Mietseiten_und_Kurzlinks_der_Betrugspruefung_sind_ausgenommen()
    {
        string[] List(string name) => (string[])typeof(PhishCheck).GetField(name, System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!.GetValue(null)!;
        foreach (var host in List("HostedSites").Concat(List("Redirectors")).Concat(FraudMarks.Excluded).Concat(SafeList.Freemail).Concat(PhishCheck.Brands))
        {
            Assert.Null(FraudPairs.Value("shop.example", host, "/", FraudMarks.Own.None));
            Assert.Null(FraudPairs.Value(host, "ziel.example", "/", FraudMarks.Own.None));
        }
    }

    // ---------------- Melden ----------------

    [Fact]
    public async Task Als_vertrauenswuerdig_meldet_das_Paar_in_eigener_Meldung()
    {
        var m = Mail(id: "eins");
        Assert.Equal("link", Kinds(m));
        _share.Clear(_anna, m, _share.PairsOf(_anna, _account, m, FraudShare.Good));
        await Send();
        Assert.Equal(G, PairVote);
        Assert.Equal(["link", "pair", "sender"], Votes.Keys.Select(k => k.Item1).Order());
        Assert.Equal(2, _service.Reports.Count);
        Assert.All(_service.Reports, x => Assert.True(!x.Contains("\"pair\"") || !x.Contains("\"sender\"")));
        Assert.DoesNotContain(_service.Reports, x => x.Contains("paketdienst"));
        // Rückgängig nimmt es zurück
        _share.Withdraw(_anna, [SpamFilter.KeyOf(m)], good: true, undo: true);
        await Send();
        Assert.Empty(Votes);
        Assert.Empty(_service.Problems);
    }

    [Fact]
    public void Nur_mit_bestaetigtem_Absender_und_nur_zu_Hinweisen()
    {
        Assert.Equal(1, Pairs(Mail()));
        Assert.Equal(1, Pairs(Mail(auth: "dmarc=none; dkim=pass header.d=paketdienst.example")));
        foreach (var cls in new[] { "good", "junk", "phishing" })
        {
            Assert.Equal(0, Pairs(Mail(auth: null), cls));
            Assert.Equal(0, Pairs(Mail(auth: "dmarc=fail"), cls));
            Assert.Equal(0, Pairs(Mail(auth: "dmarc=fail; dkim=pass header.d=paketdienst.example"), cls));
            Assert.Equal(0, Pairs(Mail(auth: "spf=pass; dkim=pass header.d=versender.example"), cls));
            // Zweiter Absender: Die Bestätigung sagt nicht, für welchen sie gilt
            Assert.Equal(0, Pairs(Mail(headers: "From: Zweiter <x@andere.example>\r\n"), cls));
            // Prüfvermerk eines fremden Servers
            Assert.Equal(0, Pairs(MimeMessage.Load(new MemoryStream(Encoding.UTF8.GetBytes($"Authentication-Results: mx.fremd.example; {Pass}\r\nFrom: <{Shop}>\r\nContent-Type: text/html\r\n\r\n{Link}"))), cls));
            // Kein Hinweis: Linktext ohne Adresse, gleiche Domain
            Assert.Equal(0, Pairs(Mail("""<a href="https://anders.example/">Zur Sendung</a><a href="https://www.paketdienst.example/">www.paketdienst.example</a>"""), cls));
            // Freemail als Absender, Kurzlink als Ziel
            Assert.Equal(0, Pairs(Mail(from: "wer@gmail.com", auth: "dmarc=pass"), cls));
            Assert.Equal(0, Pairs(Mail("""<a href="https://bit.ly/x">www.paketdienst.example</a>"""), cls));
        }
        // Antwortadresse auf anderer Domain; dieselbe Domain wie im Link ergibt kein zweites
        Assert.Equal(1, Pairs(Mail("<p>Hallo</p>", replyTo: "hilfe@hilfe-dienst.example")));
        Assert.Equal(2, Pairs(Mail(replyTo: "hilfe@hilfe-dienst.example")));
        Assert.Equal(1, Pairs(Mail(replyTo: "hilfe@paketdienst-verfolgung.example")));
        Assert.Equal(0, Pairs(Mail("<p>Hallo</p>", replyTo: "wer@gmail.com")));
        // Bekannter Absender: kein Hinweis, also nichts freizugeben. Als Phishing gemeldet zählt es trotzdem
        SafeList.Add(_ben.Db, SafeList.Inspect(_ben.Db, Mail(), SpamSignals.Of(Mail(), ["imap.eigen.example"])), "domain");
        Assert.Equal((0, 1), (Pairs(Mail(), space: _ben), Pairs(Mail(), "phishing", _ben)));
        // Ohne Teilnahme, ohne die Funktion
        _anna.UpdateSettings(s => s.Spam.FraudShare = false);
        Assert.Equal(0, Pairs(Mail()));
        _anna.UpdateSettings(s => s.Spam.FraudShare = true);
        Features.Set([Features.FraudPairs]);
        Assert.Equal(0, Pairs(Mail()));
    }

    [Fact]
    public async Task Phishing_und_Junk_melden_auch_das_gerade_freigegebene_Paar()
    {
        await Release();
        var many = Mail(Link + string.Concat(Enumerable.Range(0, 5).Select(i => $"<a href=\"https://ziel{i}.example/\">www.anzeige{i}.example</a>")));
        // Als „Kein Betrug“ nur die drei gezeigten Hinweise, das freigegebene nicht noch einmal
        Assert.Equal(3, Pairs(many));
        Assert.DoesNotContain(_share.PairsOf(_anna, _account, many, "good"), x => x.Hash == Pair);
        Assert.Equal(6, Pairs(many, "phishing"));
        var m = Mail();
        _share.Report(_anna, m, "phishing", _share.PairsOf(_anna, _account, m, "phishing"));
        await Send();
        Assert.Equal(P, PairVote);
        _share.Report(_anna, m, "junk", _share.PairsOf(_anna, _account, m, "junk"));
        await Send();
        Assert.Equal(J, PairVote);
    }

    [Fact]
    public async Task Dienst_ohne_Paare_nimmt_alles_andere_an()
    {
        _service.Pairs = false;
        var m = Mail();
        _share.Clear(_anna, m, _share.PairsOf(_anna, _account, m, "good"));
        await Send();
        Assert.Equal(["link", "sender"], Votes.Keys.Select(k => k.Item1).Order());
        var sent = _service.Reports.Count;
        Assert.Equal(2, sent);
        // Nicht dauernd wieder, aber noch einmal, sobald der Dienst Paare kennt
        await Send();
        Assert.Equal(sent, _service.Reports.Count);
        _service.Pairs = true;
        _now += FraudShare.PairRetry;
        await Send();
        Assert.Equal(G, PairVote);
        Assert.Equal(0, _share.Status().Waiting);
    }

    [Fact]
    public async Task Teilnahme_beenden_bei_einem_Dienst_ohne_Paare()
    {
        _service.Pairs = false;
        var m = Mail();
        _share.Clear(_anna, m, _share.PairsOf(_anna, _account, m, "good"));
        await Send();
        Assert.NotEmpty(Votes);
        foreach (var s in new[] { _anna, _ben }) { s.UpdateSettings(x => x.Spam.FraudShare = false); _share.Left(s.User.Id); }
        await _share.WorkAsync(default);
        Assert.Empty(Votes);
        Assert.Equal(0, _share.Status().Waiting);
    }

    // ---------------- Laden ----------------

    [Fact]
    public async Task Bestand_ohne_Paare_wird_einmal_ganz_geladen()
    {
        _service.Put("sender", FraudMarks.Hash("sender", "betrug.example"));
        _service.Put("pair", Pair, "good", 1);
        Features.Set([Features.FraudPairs]);
        await Load();
        Assert.Equal("", _service.Lists.Last());
        Assert.Equal(1, _share.Status().Entries);
        Features.Set([]);
        Assert.Equal("link", Kinds(Mail()));
        // Gescheitert: beim nächsten Mal wieder ganz
        _service.Fail = 500;
        await Load();
        _service.Fail = 0;
        await Load();
        Assert.Equal("?pairs=1", _service.Lists.Last());
        Assert.Equal("", Kinds(Mail()));
        // Die Zahl der Einträge nennt nur Gemeldetes
        Assert.Equal(1, _share.Status().Entries);
        await Load();
        Assert.Equal($"?epoch={_service.Epoch}&since={_service.Version}&pairs=1", _service.Lists.Last());
        // Fällt heraus
        _service.Remove("pair", Pair);
        await Load();
        Assert.Equal("link", Kinds(Mail()));
        // Abgeschaltet: Die Einträge verschwinden, eingeschaltet kommt der ganze Bestand
        await Release();
        Features.Set([Features.FraudPairs]);
        await Load();
        Assert.DoesNotContain("pairs", _service.Lists.Last());
        Features.Set([]);
        Assert.Equal("link", Kinds(Mail()));
        await Load();
        Assert.Equal(("?pairs=1", ""), (_service.Lists.Last(), Kinds(Mail())));
    }

    [Fact]
    public void Good_nur_bei_Paaren_und_Paare_nur_auf_Anfrage()
    {
        string e = new('a', 32), h = new('b', 32);
        FraudClient.Changes? Parse(string set, string del, bool pairs) =>
            FraudClient.Parse(Encoding.UTF8.GetBytes($$"""{"v":1,"epoch":"{{e}}","version":4,"from":3,"set":[{{set}}],"del":[{{del}}]}"""), e, 3, pairs);
        var good = $"[\"pair\",\"{h}\",\"good\",1]";
        Assert.Equal(new("pair", h, "good", 1), Parse(good, "", true)!.Set.Single());
        Assert.NotNull(Parse("", $"[\"pair\",\"{h}\"]", true));
        Assert.Null(Parse(good, "", false));
        Assert.Null(Parse("", $"[\"pair\",\"{h}\"]", false));
        Assert.Null(Parse($"[\"pair\",\"{h}\",\"junk\",1]", "", true));
        Assert.Null(Parse($"[\"sender\",\"{h}\",\"good\",1]", "", true));
    }

    // ---------------- Auswerten ----------------

    [Fact]
    public async Task Unterdrueckt_nur_den_Hinweis_zu_genau_diesem_Paar()
    {
        var reply = Mail("<p>Hallo</p>", replyTo: "hilfe@paketdienst-verfolgung.example");
        Assert.Equal(("link", "replyto"), (Kinds(Mail()), Kinds(reply)));
        await Release();
        Assert.Equal(("", ""), (Kinds(Mail()), Kinds(reply)));
        Assert.True(PhishCheck.Clean(_anna, _account, Mail()));
        // Für das automatische Abmelden bleibt es beim Hinweis
        Assert.False(PhishCheck.Clean(_anna, _account, Mail(), pairs: false));
        // Anderes Ziel, anderer Absender, umgekehrte Richtung
        Assert.Equal("link", Kinds(Mail(Link.Replace("www.paketdienst-verfolgung", "www.woanders"))));
        Assert.Equal("link", Kinds(Mail(from: "info@fremd.example")));
        Assert.Equal("link", Kinds(Mail("""<a href="https://paketdienst.example/">www.paketdienst-status.example</a>""", from: "x@paketdienst-verfolgung.example")));
        Assert.Equal("replyto", Kinds(Mail("<p>Hallo</p>", replyTo: "hilfe@woanders.example")));
        // Drei freigegebene Links verdecken den vierten nicht, auch nicht bei mehreren Antwortadressen
        var hidden = string.Concat(Enumerable.Range(0, 6).Select(i => $"""<a href="https://s{i}.paketdienst-verfolgung.example/">www.anzeige{i}.example</a>"""));
        var f = Assert.Single(PhishCheck.Check(_anna, _account, Mail(hidden + """<a href="https://boese.example/">www.bank.example</a>""")));
        Assert.Equal(("link", true, "boese.example"), (f.Kind, f.Strong, f.Target));
        Assert.Equal("replyto", Kinds(Mail("<p>Hallo</p>", replyTo: "a@paketdienst-verfolgung.example, b@boese.example")));
    }

    [Fact]
    public async Task Ohne_bestaetigten_Absender_keine_Wirkung()
    {
        await Release();
        Assert.Equal("", Kinds(Mail()));
        Assert.Equal("link", Kinds(Mail(auth: null)));
        Assert.Equal("link", Kinds(Mail(auth: "dmarc=none")));
        Assert.Equal("link", Kinds(Mail(auth: "spf=pass; dkim=pass header.d=versender.example")));
        Assert.Equal("auth,link", Kinds(Mail(auth: "dmarc=fail")));
        Assert.Equal("auth,link", Kinds(Mail(auth: "dmarc=fail; dkim=pass header.d=paketdienst.example")));
        Assert.Equal("auth,link", Kinds(Mail(auth: "spf=fail")));
        Assert.Contains("link", Kinds(Mail(headers: "From: Zweiter <x@andere.example>\r\n")));
        Assert.Equal("replyto", Kinds(Mail("<p>Hallo</p>", auth: "dmarc=none", replyTo: "hilfe@paketdienst-verfolgung.example")));
    }

    [Fact]
    public async Task Nie_unterdrueckt()
    {
        // Jeder andere Hinweis bleibt, der Reihe nach mit und ohne Freigabe verglichen
        var mails = new Dictionary<string, MimeMessage>
        {
            ["impersonate"] = Mail(name: "PayPal Sicherheit"),
            ["impersonate "] = Mail(name: "Finanzamt"),
            ["lookalike"] = Mail(Link + """<a href="https://paypa1.com/">hier</a>"""),
            ["lookalike "] = Mail(Link.Replace("www.paketdienst-verfolgung.example", "paypal.com.paketdienst-verfolgung.example")),
            ["hosted"] = Mail(Link + """<a href="https://seite.pages.dev/x">Zur Sendung</a>"""),
            ["redirect"] = Mail(Link + """<a href="https://bit.ly/x">Zur Sendung</a>"""),
            ["newsender"] = Mail(Link + """<a href="https://www.paketdienst-verfolgung.example/login">Jetzt anmelden</a>"""),
            ["pressure"] = Mail(Link + "<p>Ihr Konto wird gesperrt, wenn Sie nicht innerhalb von 2 Tagen antworten.</p>"),
            ["lure"] = Mail(Link + "<p>Ihre Erstattung liegt bereit. Bitte geben Sie bis zum 28. Dezember Ihre Bankverbindung an.</p>"),
            ["brandlogo"] = Mail(Link + """<p>Ihr Paket mit DHL</p><img src="https://www.dhl.de/logo.png">"""),
            ["myaddress"] = Mail(Link.Replace("/x", "/x?r=" + Convert.ToBase64String(Encoding.UTF8.GetBytes("anna@eigen.example"))), auth: "dkim=pass header.d=paketdienst.example"),
            ["filler"] = Mail(Link + string.Concat(Enumerable.Repeat("<p>&nbsp;</p>", 40)) + "<p>" + string.Concat(Enumerable.Repeat("Fülltext aus einem fremden Rundbrief. ", 20)) + "</p>"),
        };
        var before = mails.ToDictionary(x => x.Key, x => PhishCheck.Check(_anna, _account, x.Value));
        await Release();
        foreach (var (kind, m) in mails)
        {
            var after = PhishCheck.Check(_anna, _account, m);
            Assert.Contains(after, f => f.Kind == kind.Trim());
            Assert.Contains(before[kind], f => f.Kind == "link");
            Assert.Equal(before[kind].Where(f => f.Kind != "link"), after);
        }
    }

    [Fact]
    public async Task Angezeigte_Marke_oder_Behoerde_bleibt_ein_Hinweis()
    {
        await Release("paketdienst.example|paketdienst-verfolgung.example", "sparkasse-musterstadt.example|paketdienst-verfolgung.example");
        Assert.DoesNotContain("link", Kinds(Mail()));
        foreach (var shown in new[] { "www.paypal.com", "www.sparkasse.de", "www.elster.de", "www.otto.de", "www.polizei.bayern.de" })
            Assert.Contains("link", Kinds(Mail(Link.Replace("www.paketdienst-status.example", shown))));
        // Die Bank selbst: Absender und angezeigte Domain gehören zur selben Marke
        Assert.DoesNotContain("link", Kinds(Mail(Link.Replace("www.paketdienst-status.example", "www.sparkasse.de"), from: "info@sparkasse-musterstadt.example", auth: "dmarc=pass header.from=sparkasse-musterstadt.example")));
    }

    [Theory]
    [InlineData("max@tutamail.com", "paketdienst-verfolgung.example")]
    [InlineData("max@fastmail.com", "paketdienst-verfolgung.example")]
    [InlineData("info@yahoo.fr", "paketdienst-verfolgung.example")]
    [InlineData("info@paketdienst.example", "w01.kasserver.com")]
    [InlineData("info@paketdienst.example", "verein.blogspot.de")]
    [InlineData("info@paketdienst.example", "a.squarespace.com")]
    public async Task Ausnahmen_des_Dienstes_gelten_beim_Melden_und_Auswerten(string from, string target)
    {
        var domain = from.Split('@')[1];
        var mail = Mail(Link.Replace("www.paketdienst-verfolgung.example", target), from: from, auth: "dmarc=pass header.from=" + domain);
        Assert.Equal(0, Pairs(mail));
        await Release(domain + "|" + PhishCheck.Registrable(target));
        Assert.Contains("link", Kinds(mail));
    }

    [Fact]
    public async Task Gemietete_Seiten_wirken_auch_als_Eintrag_nicht()
    {
        // Selbst wenn der Dienst solche Paare lieferte
        await Release("paketdienst.example|pages.dev", "paketdienst.example|bit.ly", "gmail.com|paketdienst-verfolgung.example", "paketdienst.example|eigen.example", "paketdienst.example|google.de");
        Assert.Contains("link", Kinds(Mail("""<a href="https://seite.pages.dev/">www.paketdienst.example</a>""")));
        Assert.Contains("link", Kinds(Mail("""<a href="https://bit.ly/x">www.paketdienst.example</a>""")));
        Assert.Contains("link", Kinds(Mail("""<a href="https://www.google.de/url?q=x">www.paketdienst.example</a>""")));
        Assert.Contains("link", Kinds(Mail(from: "wer@gmail.com", auth: "dmarc=pass")));
        Assert.Contains("link", Kinds(Mail("""<a href="https://www.eigen.example/">www.paketdienst-status.example</a>""")));
    }

    [Theory]
    [InlineData("sender", "paketdienst.example", "phishing")]
    [InlineData("link", "paketdienst-verfolgung.example", "junk")]
    [InlineData("link", "paketdienst.example", "junk")]
    [InlineData("sender", "paketdienst-verfolgung.example", "phishing")]
    public async Task Negativliste_geht_vor(string kind, string domain, string cls)
    {
        await Release();
        Assert.Equal("", Kinds(Mail()));
        _service.Put(kind, FraudMarks.Hash(kind, domain), cls);
        await Load();
        Assert.Contains("link", Kinds(Mail()));
        _service.Remove(kind, FraudMarks.Hash(kind, domain));
        await Load();
        Assert.Equal("", Kinds(Mail()));
    }

    [Fact]
    public async Task Nur_bei_Teilnehmern_und_nur_mit_gueltigem_Bestand()
    {
        await Release();
        Assert.Equal("", Kinds(Mail()));
        _ben.UpdateSettings(s => s.Spam.FraudShare = false);
        Assert.Equal("link", Kinds(Mail(), _ben));
        _config.Update(c => c.FraudShareOff = true);
        Assert.Equal("link", Kinds(Mail()));
        _config.Update(c => c.FraudShareOff = false);
        Assert.Equal("", Kinds(Mail()));
        // Älter als sieben Tage
        _now += TimeSpan.FromDays(7.1);
        Assert.Equal("link", Kinds(Mail()));
    }

    [Fact]
    public async Task Keine_Wirkung_auf_den_Spamwert()
    {
        var m = Mail();
        var before = SpamSignals.Judge(_anna, _account, m, 0.6);
        await Release();
        var after = SpamSignals.Judge(_anna, _account, m, 0.6);
        Assert.Equal((before.Score, before.Rule), (after.Score, after.Rule));
        Assert.Equal(FraudShare.Rating.None, _share.Check(_anna, m, SpamSignals.Of(m)).Level);
        Assert.Empty(_share.Check(_anna, m, SpamSignals.Of(m)).Hits);
    }

    // [feature:smarthold]
    [Fact]
    public async Task Zurueckgehaltener_Termin_kommt_mit_der_Freigabe()
    {
        var m = Mail("<p>Hallo, Ihre Sendung 00340434161234567891 kommt heute zwischen 10:30 und 13:30 Uhr.</p>" + Link, id: "paket");
        (m.Date, m.Subject) = (DateTimeOffset.UtcNow, "Ihre Sendung mit DPD");
        _anna.Db.Exec("INSERT INTO mail(account,folder,uid,message_id,subject,from_name,from_addr,date,size) VALUES('a','INBOX',1,$m,'s','x',$f,$d,100)",
            ("$m", m.MessageId), ("$f", Shop), ("$d", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
        using var ms = new MemoryStream();
        m.WriteTo(ms);
        MailStore.StoreRaw(_anna.Db, "a", "INBOX", 1, ms.ToArray(), m);
        MailStore.SetSpamScore(_anna.Db, "a", "INBOX", 1, 0.1);
        int Entries() => PimStore.Objects(_anna.Db, SmartMail.CalendarFor(_anna.Db).Id).Count();
        Assert.Equal(0, SmartMail.Scan(_anna, _account));
        Assert.Equal(0, Entries());
        Assert.Equal(1L, _anna.Db.Scalar("SELECT COUNT(*) FROM smart_held"));
        await Release();
        // Läuft im Hintergrund weiter, wenn der Bestand schon übernommen ist
        for (var i = 0; i < 100 && Entries() == 0; i++) await Task.Delay(50);
        Assert.Equal(1, Entries());
    }
    // [/feature:smarthold]
}
// [/feature:fraudpairs]
