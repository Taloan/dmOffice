using DmOffice.Headlines;
using Xunit;

namespace DmOffice.Tests;

/// <summary>Schlagzeilen (Kennung headlines): Feeds lesen, Feed einer Seite finden, Leseansicht bereinigen.</summary>
public class HeadlinesTests
{
    [Fact]
    public void Rss_liest_Titel_Link_Zeit_und_Text()
    {
        var feed = HeadlinesFetch.Parse("""
            <?xml version="1.0" encoding="UTF-8"?>
            <rss version="2.0"><channel><title>Beispiel-News</title>
              <item><title>Erste &amp; beste</title><link>https://example.org/a?utm_source=x</link><pubDate>Fri, 27 Nov 2026 10:00:00 GMT</pubDate>
                <description><![CDATA[<p>Kurzer <b>Text</b></p>]]></description></item>
              <item><title>Ohne Link</title></item>
              <item><title>Nur guid</title><guid>https://example.org/b</guid></item>
            </channel></rss>
            """);
        Assert.NotNull(feed);
        Assert.Equal("Beispiel-News", feed!.Title);
        Assert.Equal(2, feed.Items.Count);
        Assert.Equal("Erste & beste", feed.Items[0].Title);
        Assert.Equal(new DateTime(2026, 11, 27, 10, 0, 0, DateTimeKind.Utc), feed.Items[0].At);
        Assert.Equal("Kurzer Text", feed.Items[0].Summary);
        Assert.Equal("https://example.org/b", feed.Items[1].Link);
    }

    [Fact]
    public void Atom_liest_alternate_Link()
    {
        var feed = HeadlinesFetch.Parse("""
            <feed xmlns="http://www.w3.org/2005/Atom"><title>Atom</title>
              <entry><title>Eintrag</title><link rel="self" href="https://example.org/self"/><link rel="alternate" href="https://example.org/artikel"/>
                <updated>2026-11-28T08:30:00+01:00</updated></entry>
            </feed>
            """);
        Assert.Equal("https://example.org/artikel", feed!.Items.Single().Link);
        Assert.Equal(new DateTime(2026, 11, 28, 7, 30, 0, DateTimeKind.Utc), feed.Items[0].At);
    }

    // [feature:headviews]
    [Fact]
    public void Rubrik_aus_category()
    {
        var rss = HeadlinesFetch.Parse("""
            <rss xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>T</title>
              <item><title>A</title><link>https://example.org/a</link><category domain="https://example.org/cat">Politik</category><category>Inland</category></item>
              <item><title>B</title><link>https://example.org/b</link><dc:subject>Sport</dc:subject></item>
              <item><title>C</title><link>https://example.org/c</link><category>https://example.org/tag/x</category></item>
              <item><title>D</title><link>https://example.org/d</link></item>
            </channel></rss>
            """);
        Assert.Equal(["Politik", "Sport", null, null], rss!.Items.Select(i => i.Category));
        var atom = HeadlinesFetch.Parse("""
            <feed xmlns="http://www.w3.org/2005/Atom"><title>Atom</title>
              <entry><title>E</title><link href="https://example.org/e"/><category term="tech" label="Technik"/></entry>
              <entry><title>F</title><link href="https://example.org/f"/><category term="wirtschaft"/></entry>
            </feed>
            """);
        Assert.Equal(["Technik", "wirtschaft"], atom!.Items.Select(i => i.Category));
    }
    // [/feature:headviews]

    [Fact]
    public void Kein_Feed_und_keine_externen_Entitaeten()
    {
        Assert.Null(HeadlinesFetch.Parse("<html><body>Seite</body></html>"));
        Assert.Null(HeadlinesFetch.Parse("kein xml"));
        // Externe Entität: wird nicht aufgelöst (DTD ignoriert)
        var feed = HeadlinesFetch.Parse("""
            <?xml version="1.0"?>
            <!DOCTYPE rss [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
            <rss><channel><title>T</title><item><title>A</title><link>https://example.org/</link><description>&xxe;</description></item></channel></rss>
            """);
        Assert.DoesNotContain("root:", feed?.Items.FirstOrDefault()?.Summary ?? "");
    }

    /// <summary>Tief verschachteltes XML: kein Stapelüberlauf (XElement.Value ist rekursiv), gilt als kein Feed.</summary>
    [Fact]
    public void Tief_verschachtelter_Feed_wird_abgewiesen()
    {
        const int depth = 200_000;
        var xml = "<rss><channel><item><title>" + string.Concat(Enumerable.Repeat("<a>", depth)) + "x" + string.Concat(Enumerable.Repeat("</a>", depth))
            + "</title><link>https://example.org/1</link></item></channel></rss>";
        Assert.Null(HeadlinesFetch.Parse(xml));
        Assert.Throws<System.Xml.XmlException>(() => DmOffice.Chat.PukkiBriefing.Parse(xml, "A"));
    }

    /// <summary>Viele offene „&lt;“ ohne „&gt;“: die Bereinigung bricht nach der Zeitgrenze ab, statt quadratisch lange zu rechnen.</summary>
    [Fact]
    public void Praeparierter_Inhalt_rechnet_nicht_endlos()
    {
        var bomb = string.Concat(Enumerable.Repeat("&lt;b ", 200_000));
        var xml = "<rss><channel><item><title>T</title><link>https://example.org/1</link><description>" + bomb + "</description></item></channel></rss>";
        var sw = System.Diagnostics.Stopwatch.StartNew();
        HeadlinesFetch.Parse(xml);
        HeadlinesFetch.FeedLinks(string.Concat(Enumerable.Repeat("<link ", 200_000)), new Uri("https://example.org/"));
        Assert.Null(HeadlinesFetch.LeadImage(string.Concat(Enumerable.Repeat("<meta ", 200_000)), new Uri("https://example.org/")));
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(20), $"dauerte {sw.Elapsed}");
    }

    /// <summary>Der Zwischenspeicher wächst nicht mit jeder neuen Adresse, auch wenn alle Einträge frisch sind.</summary>
    [Fact]
    public void Zwischenspeicher_ist_begrenzt()
    {
        var feed = new HlFeed("T", []);
        for (var i = 0; i < HeadlinesFetch.MaxCached + 50; i++) HeadlinesFetch.Remember($"https://cache-test.example/{i}", feed);
        Assert.True(HeadlinesFetch.CachedCount <= HeadlinesFetch.MaxCached);
    }

    [Fact]
    public void Feed_einer_Webseite_finden()
    {
        var links = HeadlinesFetch.FeedLinks("""
            <head><link rel="stylesheet" href="/a.css"><link rel="alternate" type="application/rss+xml" title="RSS" href="/feed.xml">
            <link type='application/atom+xml' rel='alternate' href='https://other.example/atom'></head>
            """, new Uri("https://example.org/news/"));
        Assert.Equal(["https://example.org/feed.xml", "https://other.example/atom"], links);
    }

    [Theory]
    [InlineData("example.org", "https://example.org/")]
    [InlineData("http://example.org/x", "http://example.org/x")]
    public void Adresse_pruefen(string input, string expected) => Assert.Equal(expected, HeadlinesFetch.ParseUrl(input).AbsoluteUri);

    [Theory]
    [InlineData("ftp://example.org/")]
    [InlineData("javascript:alert(1)")]
    [InlineData("")]
    public void Adresse_ablehnen(string input) => Assert.Throws<ArgumentException>(() => HeadlinesFetch.ParseUrl(input));

    [Fact]
    public async Task Interne_Adresse_wird_verstaendlich_abgelehnt()
    {
        var e = await Assert.ThrowsAsync<HttpRequestException>(() => HeadlinesFetch.DiscoverAsync("http://127.0.0.1:9/", CancellationToken.None));
        Assert.Equal("Diese Adresse ist nicht erlaubt.", HeadlinesFetch.Explain(e));
        Assert.Equal("Die Quelle antwortet nicht.", HeadlinesFetch.Explain(new TaskCanceledException()));
    }

    private const string Article = """
        <html><head><title>Seite</title><meta property="og:title" content="Großer Artikel"><meta property="og:site_name" content="Beispiel">
        <script>alert(1)</script></head><body>
        <nav><a href="/">Start</a></nav>
        <div class="share-buttons">Teilen</div>
        <article>
          <h1>Großer Artikel</h1>
          <p onclick="x()">Erster Absatz mit genug Text, damit die Erkennung des Hauptinhalts ihn sicher findet und nimmt. Noch mehr Text folgt hier.</p>
          <p>Zweiter Absatz <a href="https://example.org/mehr?utm_source=feed&amp;id=4">mehr</a> und <a href="javascript:evil()">böse</a>.</p>
          <img src="/bilder/foto.jpg" alt="Foto">
          <img data-src="https://cdn.example.org/lazy.jpg" src="data:image/gif;base64,R0lGOD">
          <img src="https://ads.tracker.example/banner.png">
          <img src="https://example.org/pixel.gif" width="1" height="1">
          <iframe src="https://video.example/embed"></iframe>
          <form><input name="q"></form>
          <p style="color:red">Dritter Absatz.</p>
        </article>
        <footer>Impressum</footer>
        </body></html>
        """;

    [Fact]
    public void Leseansicht_bereinigt_Artikel()
    {
        var page = HeadlinesReader.Build(Article, new Uri("https://example.org/artikel"), u => "/img?u=" + Uri.EscapeDataString(u), null);
        Assert.Equal("Großer Artikel", page.Title);
        Assert.Equal("Beispiel", page.Site);
        Assert.Contains("Erster Absatz", page.Html);
        Assert.Contains("Dritter Absatz", page.Html);
        Assert.DoesNotContain("<script", page.Html);
        Assert.DoesNotContain("alert", page.Html);
        Assert.DoesNotContain("onclick", page.Html);
        Assert.DoesNotContain("style=", page.Html);
        Assert.DoesNotContain("iframe", page.Html);
        Assert.DoesNotContain("<input", page.Html);
        Assert.DoesNotContain("Teilen", page.Html);
        Assert.DoesNotContain("Impressum", page.Html);
        Assert.DoesNotContain("javascript", page.Html);
        Assert.DoesNotContain("<h1", page.Html);
        // Links ohne Nachverfolgung, Bilder über den Server, Zählpixel weg
        Assert.Contains("href=\"https://example.org/mehr?id=4\"", page.Html);
        Assert.Contains("/img?u=" + Uri.EscapeDataString("https://example.org/bilder/foto.jpg"), page.Html);
        Assert.Contains("/img?u=" + Uri.EscapeDataString("https://cdn.example.org/lazy.jpg"), page.Html);
        Assert.DoesNotContain("pixel.gif", page.Html);
        Assert.DoesNotContain("data:image", page.Html);
        Assert.Equal(0, page.Removed);
    }

    [Fact]
    public void Leseansicht_behaelt_Text_in_Huellen()
    {
        // main mit article darin (Aufbau großer Nachrichtenseiten): der Artikeltext bleibt, Skripttext erscheint nie
        var html = "<html><body><main><div class=\"wrap\"><article><p>" + new string('a', 120) + " Absatz eins.</p><p>" + new string('b', 120)
            + " Absatz zwei.</p><script>geheim()</script></article></div><div><a href=\"/\">Zur Startseite</a></div></main></body></html>";
        var page = HeadlinesReader.Build(html, new Uri("https://example.org/a"), u => u, null);
        Assert.Contains("Absatz eins.", page.Html);
        Assert.Contains("Absatz zwei.", page.Html);
        Assert.DoesNotContain("geheim", page.Html);
        Assert.DoesNotContain("<article", page.Html);
    }

    [Fact]
    public void Werbefilter_entfernt_gesperrte_Bilder_und_Links()
    {
        var lists = DmOffice.GateKeeper.GateKeeperFilter.Parse("tracker.example\n");
        Func<Uri, bool> blocked = u => DmOffice.GateKeeper.GateKeeperFilter.Check(u.Host, lists, new HashSet<string>(), new HashSet<string>()).Blocked;
        var page = HeadlinesReader.Build(Article, new Uri("https://example.org/artikel"), u => u, blocked);
        Assert.DoesNotContain("banner.png", page.Html);
        Assert.Contains("https://example.org/bilder/foto.jpg", page.Html);
        Assert.Equal(1, page.Removed);
    }

    [Fact]
    public void Leseansicht_ohne_doppelte_Ueberschrift()
    {
        // Aufbau wie bei der tagesschau: h1 mit Dachzeile und anderem Wortlaut als og:title, danach der Text
        var html = "<html><head><meta property=\"og:title\" content=\"Kritik an den Plänen\"></head><body><article>"
            + "<h1><span>Dachzeile</span><span>Ganz andere Überschrift</span></h1><p>" + new string('a', 150) + "</p>"
            + "<h2>Zwischenüberschrift</h2><p>" + new string('b', 150) + "</p></article></body></html>";
        var page = HeadlinesReader.Build(html, new Uri("https://example.org/a"), u => u, null);
        Assert.Equal("Kritik an den Plänen", page.Title);
        Assert.DoesNotContain("Ganz andere Überschrift", page.Html);
        Assert.DoesNotContain("Dachzeile", page.Html);
        Assert.Contains("Zwischenüberschrift", page.Html);

        // h2 mit demselben Text wie der Titel (samt Zusatz) fällt weg, eine Überschrift nach dem ersten Absatz bleibt
        html = "<html><head><title>Großer Artikel | Beispiel</title></head><body><article><h2>Großer Artikel</h2><p>" + new string('a', 150)
            + "</p><h2>Großer Artikel</h2><p>" + new string('b', 150) + "</p></article></body></html>";
        page = HeadlinesReader.Build(html, new Uri("https://example.org/b"), u => u, null);
        Assert.Single(System.Text.RegularExpressions.Regex.Matches(page.Html, "<h2>"));
        Assert.True(page.Html.IndexOf("<h2>", StringComparison.Ordinal) > page.Html.IndexOf("aaa", StringComparison.Ordinal));

        Assert.True(HeadlinesReader.Similar("Kritik an Plänen – Beispiel", "kritik an plänen"));
        Assert.False(HeadlinesReader.Similar("Wetter morgen", "Kritik an den Plänen"));
    }

    /// <summary>
    /// Die Seite kommt von außen: Sehr viele ineinander geöffnete oder aneinandergereihte Elemente kosten ein Vielfaches ihrer
    /// Länge. Das Lesen endet dann mit einer Meldung, egal in welchem Schritt die Zeit abläuft.
    /// </summary>
    [Theory]
    [InlineData("<div>", 40_000)]
    [InlineData("<x>y</x>", 200_000)]
    [InlineData("<a>x</a>", 200_000)]
    [InlineData("<p>x", 300_000)]
    public void Zu_umfangreiche_Seite_endet_mit_einer_Meldung(string part, int count)
    {
        var html = "<article><p>" + new string('a', 300) + "</p>" + string.Concat(Enumerable.Repeat(part, count));
        var sw = System.Diagnostics.Stopwatch.StartNew();
        var e = Assert.Throws<InvalidOperationException>(() =>
            HeadlinesReader.Build(html, new Uri("https://example.org/a"), u => u, null, budget: TimeSpan.FromSeconds(1.5)));
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(9), $"dauerte {sw.Elapsed}");
        // Die Meldung kommt so bei der Oberfläche an, die daneben „Original öffnen“ anbietet
        Assert.Equal(HeadlinesReader.TooComplex, HeadlinesFetch.Explain(e));

        // Bricht der Leser vorher ab, ist das kein Befund über die Seite
        Assert.ThrowsAny<OperationCanceledException>(() =>
            HeadlinesReader.Build(html, new Uri("https://example.org/a"), u => u, null, new CancellationToken(true)));
    }

    [Fact]
    public void Langer_gewoehnlicher_Artikel_bleibt_lesbar()
    {
        var html = "<html><body><article>" + string.Concat(Enumerable.Range(1, 2000).Select(i =>
            $"<div class=\"text\"><p>Absatz {i} mit <b>etwas</b> Text und einem <a href=\"/{i}\">Link</a>.</p></div>")) + "</article></body></html>";
        var page = HeadlinesReader.Build(html, new Uri("https://example.org/a"), u => u, null);
        Assert.Contains("Absatz 1 mit <b>etwas</b> Text", page.Html);
        Assert.Contains("<a href=\"https://example.org/2000\">Link</a>", page.Html);
        Assert.True(DmOffice.Mail.MailHtml.Budget >= TimeSpan.FromSeconds(2));
    }

    [Fact]
    public void Gelesene_Artikel_je_Benutzer()
    {
        var db = new DmOffice.Core.UserDb(Path.Combine(Directory.CreateTempSubdirectory("hlread").FullName, "u.db"), new byte[32], "t");
        HeadlinesApi.SetRead(db, ["https://example.org/1", "https://example.org/2"], true);
        HeadlinesApi.SetRead(db, ["https://example.org/1"], true);
        var r = db.GetJson<HeadlinesApi.HlRead>(HeadlinesApi.ReadKey);
        Assert.Equal(2, r.Links.Count);
        Assert.Contains(HeadlinesApi.Mark("https://example.org/2"), r.Links);
        HeadlinesApi.SetRead(db, ["https://example.org/2"], false);
        r = db.GetJson<HeadlinesApi.HlRead>(HeadlinesApi.ReadKey);
        Assert.Equal([HeadlinesApi.Mark("https://example.org/1")], r.Links);
        // Obergrenze: die ältesten fallen heraus
        HeadlinesApi.SetRead(db, Enumerable.Range(0, HeadlinesApi.MaxRead + 10).Select(i => "https://example.org/x" + i), true);
        r = db.GetJson<HeadlinesApi.HlRead>(HeadlinesApi.ReadKey);
        Assert.Equal(HeadlinesApi.MaxRead, r.Links.Count);
        Assert.DoesNotContain(HeadlinesApi.Mark("https://example.org/1"), r.Links);
    }

    [Fact]
    public void Vorschlaege_in_beiden_Sprachen_eindeutig()
    {
        Assert.Contains(HeadlinesApi.Presets, p => p.Lang == "de");
        Assert.Contains(HeadlinesApi.Presets, p => p.Lang == "en");
        Assert.Equal(HeadlinesApi.Presets.Length, HeadlinesApi.Presets.Select(p => p.Id).Distinct().Count());
        Assert.Equal(HeadlinesApi.Presets.Length, HeadlinesApi.Presets.Select(p => p.Url).Distinct().Count());
    }

    [Fact]
    public void Bild_aus_dem_Feed()
    {
        var feed = HeadlinesFetch.Parse("""
            <rss xmlns:media="http://search.yahoo.com/mrss/"><channel><title>T</title>
              <item><title>Mit Vorschau</title><link>https://example.org/a</link><media:thumbnail url="https://img.example.org/a.jpg"/></item>
              <item><title>Mit Anhang</title><link>https://example.org/b</link><enclosure url="https://img.example.org/b.webp" type="image/webp"/></item>
              <item><title>Bild im Text</title><link>https://example.org/c/</link><description><![CDATA[<p><img src="bilder/c.png"> Text</p>]]></description></item>
              <item><title>Ohne Bild</title><link>https://example.org/d</link><enclosure url="https://example.org/d.mp3" type="audio/mpeg"/></item>
            </channel></rss>
            """);
        Assert.Equal(["https://img.example.org/a.jpg", "https://img.example.org/b.webp", "https://example.org/c/bilder/c.png", null], feed!.Items.Select(i => i.Image));
    }

    [Fact]
    public void Aufmacherbild_einer_Seite()
    {
        Assert.Equal("https://example.org/og.jpg", HeadlinesFetch.LeadImage("""<head><meta name="x" content="y"><meta content="/og.jpg" property="og:image"></head>""", new Uri("https://example.org/a/b")));
        Assert.Null(HeadlinesFetch.LeadImage("<head><title>x</title></head>", new Uri("https://example.org/")));
        Assert.Null(HeadlinesFetch.LeadImage("""<meta property="og:image" content="javascript:alert(1)">""", new Uri("https://example.org/")));
    }

    [Theory]
    [InlineData("E-Auto", "Neues E Auto vorgestellt", true)]
    [InlineData("E-Auto", "Das EAuto kommt", true)]
    [InlineData("Bahn", "Die Bahnstrecke ist gesperrt", false)]
    [InlineData("Bahn*", "Die Bahnstrecke ist gesperrt", true)]
    [InlineData("bahn", "DEUTSCHE BAHN streikt", true)]
    [InlineData("KI", "Kinder spielen", false)]
    public void Stichwort_findet_ganze_Woerter(string term, string text, bool hit) => Assert.Equal(hit, HeadlinesFit.Build(term).IsMatch(text));

    [Fact]
    public void Stichwoerter_ein_und_ausschliessen()
    {
        string[] none = [];
        Assert.Null(HeadlinesFit.Blocked("Wetter in Ulm", none, none, none, none));
        Assert.Equal(("exclude", "Fußball"), HeadlinesFit.Blocked("Fußball in Ulm", none, ["Fußball"], none, none));
        Assert.Equal(("exclude", "Ulm"), HeadlinesFit.Blocked("Fußball in Ulm", ["Fußball"], none, none, ["Ulm"]));
        Assert.Equal(("include", (string?)null), HeadlinesFit.Blocked("Wetter in Ulm", ["Neu-Ulm", "Augsburg"], none, none, none));
        Assert.Null(HeadlinesFit.Blocked("Wetter in Neu Ulm", ["Neu-Ulm", "Augsburg"], none, none, none));
        // Global und je Quelle: aus beiden Listen muss eines vorkommen
        Assert.Null(HeadlinesFit.Blocked("Wetter in Augsburg", ["Augsburg"], none, ["Wetter*", "Unfall"], none));
        Assert.Null(HeadlinesFit.Blocked("Wetterwarnung in Augsburg", ["Augsburg"], none, ["Wetter*"], none));
        Assert.NotNull(HeadlinesFit.Blocked("Theater in Augsburg", ["Augsburg"], none, ["Wetter*"], none));
    }

    [Fact]
    public void Stichwoerter_bereinigen() =>
        Assert.Equal(["Ulm", "Augsburg"], HeadlinesFit.CleanWords([" Ulm ", "", "ulm", "Augsburg"]));

    private static HeadlinesFit.HlRating R(int fit, string title, string source = "s") => new() { Mark = title, Fit = fit, Title = title, Source = source };

    [Fact]
    public void Lernen_aus_Bewertungen()
    {
        // Ohne zwei Beispiele je Seite keine Schätzung
        var few = HeadlinesFit.Learner.Train([R(1, "Neue Kamera von Nikon"), R(-1, "Fußball Bundesliga Ergebnis")]);
        Assert.False(few.Ready);
        Assert.Null(few.Predict("Kamera", null, "s"));

        var l = HeadlinesFit.Learner.Train([
            R(1, "Nikon stellt neue Kamera vor"), R(1, "Kamera Test: Sony Objektiv überzeugt"), R(1, "Objektiv für Nikon Kamera angekündigt"),
            R(-1, "Bundesliga: Bayern gewinnt Fußball Spiel"), R(-1, "Fußball WM Qualifikation verloren"), R(-1, "Bundesliga Fußball Tabelle"),
        ]);
        Assert.True(l.Ready);
        var good = l.Predict("Neue Kamera mit Objektiv", null, "s")!;
        var bad = l.Predict("Fußball Bundesliga am Wochenende", null, "s")!;
        Assert.True(good.P > 0.75, good.P.ToString());
        Assert.True(bad.P < HeadlinesFit.HideBelow, bad.P.ToString());
        Assert.Contains("kamera", good.Pro);
        Assert.Contains("fußball", bad.Contra);
    }

    [Fact]
    public void Lernen_ohne_eigene_Stichwoerter()
    {
        // „Ulm“ steht als Stichwort in jeder Schlagzeile und sagt nichts darüber, ob sie passt
        var l = HeadlinesFit.Learner.Train([R(1, "Ulm Theater Premiere"), R(1, "Ulm Konzert"), R(-1, "Ulm Unfall"), R(-1, "Ulm Unfall Autobahn")], ["Ulm"]);
        var g = l.Predict("Ulm", null, "x")!;
        Assert.Empty(g.Pro.Concat(g.Contra));
    }

    [Fact]
    public void Bewertungen_je_Benutzer()
    {
        var db = new DmOffice.Core.UserDb(Path.Combine(Directory.CreateTempSubdirectory("hlfit").FullName, "u.db"), new byte[32], "t");
        HeadlinesFit.Rate(db, [R(0, "a"), R(0, "b")], 1);
        HeadlinesFit.Rate(db, [R(0, "a")], -1);
        var r = db.GetJson<HeadlinesFit.HlRatings>(HeadlinesFit.Key).Items;
        Assert.Equal([("b", 1), ("a", -1)], r.Select(x => (x.Mark, x.Fit)));
        HeadlinesFit.Rate(db, [R(0, "b")], 0);
        Assert.Single(db.GetJson<HeadlinesFit.HlRatings>(HeadlinesFit.Key).Items);
    }

    [Fact]
    public void Vorschaubild_wird_gemerkt()
    {
        var db = new DmOffice.Core.UserDb(Path.Combine(Directory.CreateTempSubdirectory("hlthumb").FullName, "u.db"), new byte[32], "t");
        Assert.Null(HeadlinesThumbs.Stored(db, "m"));
        HeadlinesThumbs.Store(db, "m", [1, 2, 3]);
        Assert.Equal([1, 2, 3], HeadlinesThumbs.Stored(db, "m"));
        // Kein Bild wird ebenfalls gemerkt (leer)
        HeadlinesThumbs.Store(db, "n", []);
        Assert.Empty(HeadlinesThumbs.Stored(db, "n")!);
    }
}
