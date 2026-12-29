using System.Diagnostics;
using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>
/// Alles, was im HTML einer Mail sucht (Prüfung der Links, sichtbarer Text, Antworterwartung, Merkmale zum Melden), hat dieselbe
/// Zeitgrenze und dieselbe Merkliste wie die Anzeige. Reicht die Zeit nicht, wird ohne den Aufbau weitergearbeitet: Der Text
/// und die Ziele der Links bleiben.
/// </summary>
public class MailHtmlReadTests
{
    private static readonly TimeSpan Short = TimeSpan.FromMilliseconds(300);

    /// <summary>Ein Link, Text und dann sehr viele ineinander geöffnete Elemente; <paramref name="mark"/> macht jede Mail im Test einmalig.</summary>
    private static string Nested(int depth, string mark) =>
        $"<p>Bitte bis morgen antworten {mark}. <a href=\"https://paypal.com.konto-check.example/login?a=1&amp;b=2\">Hier</a></p>"
        + string.Concat(Enumerable.Repeat("<div>", depth)) + $"ganz innen {mark}";

    private static MimeMessage Mail(string html, string subject = "Test")
    {
        var m = new MimeMessage();
        m.From.Add(new MailboxAddress("", "info@shop.example"));
        m.To.Add(new MailboxAddress("Ich", "ich@beispiel.de"));
        m.Subject = subject;
        m.Body = new TextPart("html") { Text = html };
        return m;
    }

    [Fact]
    public void Pruefung_der_Links_endet_mit_der_Zeitgrenze_und_liest_dieselbe_Mail_nicht_noch_einmal()
    {
        var ctx = new PhishCheck.Context { KnownDomains = new HashSet<string> { "paypal.com" }, OwnHosts = ["beispiel.de"] };
        var html = Nested(60_000, "pruefung");
        var sw = Stopwatch.StartNew();
        var first = PhishCheck.Analyze(Mail(html), ctx);
        Assert.True(sw.Elapsed < MailHtml.Budget + TimeSpan.FromSeconds(5), $"erste Prüfung: {sw.Elapsed.TotalSeconds:0.0} s");
        // Das Ziel des Links wird trotzdem geprüft
        Assert.Contains(first, f => f.Kind == "lookalike" && f.Like == "paypal.com" && f.Domain == "paypal.com.konto-check.example");

        // Danach kostet dieselbe Mail nichts mehr: weder die Prüfung noch der sichtbare Text noch die Anzeige
        sw.Restart();
        var second = PhishCheck.Analyze(Mail(html), ctx);
        var (visible, _) = PhishCheck.Visible(Mail(html));
        var shown = MailHtml.Sanitize(html, true, _ => null, budget: TimeSpan.FromMinutes(10));
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(3), $"danach: {sw.Elapsed.TotalSeconds:0.0} s");
        Assert.Equal(first.Select(f => f.Kind), second.Select(f => f.Kind));
        Assert.Contains("ganz innen pruefung", visible);
        Assert.DoesNotContain("<div><div>", shown.Html);
    }

    [Fact]
    public void Antworterwartung_und_Merkmale_zum_Melden_lesen_eine_zu_aufwendige_Mail_nicht_noch_einmal()
    {
        var html = Nested(60_000, "nebenwege");
        Assert.Null(MailHtml.Read(html, budget: Short));

        var sw = Stopwatch.StartNew();
        var text = ReplyExpectation.BodyText(Mail(html));
        // [feature:fraudshare]
        var marks = FraudMarks.Of(Mail(html), FraudMarks.Own.None);
        // [/feature:fraudshare]
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(3), $"{sw.Elapsed.TotalSeconds:0.0} s");
        Assert.StartsWith("Bitte bis morgen antworten nebenwege", text);
        Assert.Contains("ganz innen nebenwege", text);
        // [feature:fraudshare]
        // Die Domain des Links zählt weiter als Merkmal
        var withLink = FraudMarks.Of(Mail("<p>Bitte bis morgen antworten nebenwege. <a href=\"https://paypal.com.konto-check.example/login\">Hier</a></p>"), FraudMarks.Own.None);
        Assert.Contains(withLink, x => x.Kind == FraudMarks.Link);
        Assert.Equal(withLink.Where(x => x.Kind == FraudMarks.Link).Select(x => x.Hash), marks.Where(x => x.Kind == FraudMarks.Link).Select(x => x.Hash));
        // [/feature:fraudshare]
    }

    [Fact]
    public void Die_Merkliste_gilt_je_Mail_auch_wenn_nur_ein_Teil_gelesen_wird()
    {
        var html = Nested(60_000, "teil");
        Assert.Null(MailHtml.Read(html, budget: Short));
        var sw = Stopwatch.StartNew();
        Assert.Null(MailHtml.Read(html[..(html.Length - 5)], of: html, budget: TimeSpan.FromMinutes(10)));
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(2), $"{sw.Elapsed.TotalSeconds:0.0} s");
    }

    [Fact]
    public void Lange_Durchgaenge_einer_Mail_zaehlen_zusammen_kurze_nie()
    {
        // Gewöhnliche Mail: beliebig oft gelesen, bleibt HTML
        var usual = "<p>Gewöhnliche Mail zusammen <a href=\"https://example.org/\">Link</a></p>";
        for (var i = 0; i < 200; i++) MailHtml.Spent(usual, MailHtml.Budget / 10);
        using (var doc = MailHtml.Read(usual)) Assert.NotNull(doc);

        // Bleibt eine Mail jedes Mal knapp unter der Grenze, reicht es nach wenigen Durchgängen
        var costly = "<p>Aufwendige Mail zusammen</p><!--" + new string('x', 20_000) + "-->";
        MailHtml.Spent(costly, MailHtml.Budget / 2 - TimeSpan.FromMilliseconds(100));
        using (var doc = MailHtml.Read(costly)) Assert.NotNull(doc);
        MailHtml.Spent(costly, MailHtml.Budget / 2 + TimeSpan.FromMilliseconds(200));
        Assert.Null(MailHtml.Read(costly));
        Assert.DoesNotContain("<p>", MailHtml.Sanitize(costly, true, _ => null).Html);
        Assert.Equal("Aufwendige Mail zusammen", MailHtml.ToText(costly));
    }

    [Fact]
    public void Eine_kleine_Mail_scheitert_nicht_an_einem_ausgelasteten_Server()
    {
        // Dreimal fast die ganze gewöhnliche Zeit gebraucht: Das liegt am Server, nicht an der Mail
        var small = "<p>Kleine Mail <b>ausgelastet</b></p>";
        for (var i = 0; i < 3; i++) MailHtml.Spent(small, MailHtml.Budget - TimeSpan.FromMilliseconds(100));
        Assert.Contains("<b>ausgelastet</b>", MailHtml.Sanitize(small, true, _ => null).Html);

        // Mehr Zeit ist hier ungefährlich: Auch der ungünstigste Aufbau dieser Länge ist weit vor der gewöhnlichen Grenze fertig
        foreach (var part in new[] { "<b>", "<div>", "<a>", "<x>", "<p>y", "<table>", "<b><p>", "<i><div></i>", "<a href=x><p>", "<li>", "<b>a<p>b</b>" })
        {
            var html = string.Concat(Enumerable.Repeat(part, 19_990 / part.Length));
            var sw = Stopwatch.StartNew();
            var shown = MailHtml.Sanitize(html, false, _ => null);
            Assert.False(shown.TextOnly);
            Assert.True(sw.Elapsed < MailHtml.Budget, $"{part}: {sw.Elapsed.TotalSeconds:0.0} s");
        }
    }

    [Fact]
    public void Ziele_der_Links_ohne_Aufbau()
    {
        var links = MailHtml.CrudeLinks("<a href=\"https://a.example/?x=1&amp;y=2\">a</a><A HREF='https://b.example/'>b</A><area href=https://c.example/k alt=x><a name=\"ohne\">d</a><a href=\"\">leer</a>");
        Assert.Equal(["https://a.example/?x=1&y=2", "https://b.example/", "https://c.example/k"], links);
        Assert.Equal(3, MailHtml.CrudeLinks(string.Concat(Enumerable.Repeat("<a href=\"https://a.example/\">a</a>", 10)), 3).Count);
        Assert.Empty(MailHtml.CrudeLinks("Text ohne Links"));
    }
}
