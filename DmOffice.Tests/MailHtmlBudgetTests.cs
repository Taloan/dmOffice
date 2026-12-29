using System.Diagnostics;
using AngleSharp.Dom;
using DmOffice.Mail;
using Ganss.Xss;

namespace DmOffice.Tests;

/// <summary>
/// Das Lesen einer HTML-Mail hat ein Ende: Reicht die Zeit nicht, kommt nur der Text, und dieselbe Mail wird danach nicht
/// noch einmal gelesen. Gewöhnliche Mails sehen aus wie zuvor.
/// </summary>
public class MailHtmlBudgetTests
{
    private static readonly TimeSpan Short = TimeSpan.FromMilliseconds(300);

    /// <summary>Sehr viele ineinander geöffnete Elemente; <paramref name="mark"/> macht jede Mail im Test einmalig.</summary>
    private static string Nested(int depth, string mark) =>
        $"<p>Vorweg {mark}</p>" + string.Concat(Enumerable.Repeat("<div>", depth)) + $"Der Text &amp; mehr <b>bleibt</b> {mark}<style>p{{color:red}}</style><script>alert(1)</script>";

    [Fact]
    public void Reicht_die_Zeit_nicht_kommt_nur_der_Text_und_dieselbe_Mail_wird_nicht_noch_einmal_gelesen()
    {
        var html = Nested(40_000, "anzeige");
        var sw = Stopwatch.StartNew();
        var first = MailHtml.Sanitize(html, false, _ => null, budget: Short);
        var took = sw.Elapsed;
        Assert.True(took < TimeSpan.FromSeconds(4), $"erster Aufruf: {took.TotalSeconds:0.0} s");
        Assert.Contains("Vorweg anzeige", first.Html);
        Assert.Contains("Der Text &amp; mehr bleibt anzeige", first.Html);
        // Nur Text: kein Aufbau, kein Stil, kein Skript, nichts zum Nachladen
        Assert.DoesNotContain("<div><div>", first.Html);
        Assert.DoesNotContain("<b>", first.Html);
        Assert.DoesNotContain("color:red", first.Html);
        Assert.DoesNotContain("alert", first.Html);
        Assert.False(first.HasRemoteImages);
        Assert.True(first.TextOnly);

        // Auch mit reichlich Zeit beginnt der zweite Aufruf nicht von vorn
        sw.Restart();
        var second = MailHtml.Sanitize(html, true, _ => null, budget: TimeSpan.FromMinutes(10));
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(2), $"zweiter Aufruf: {sw.Elapsed.TotalSeconds:0.0} s");
        Assert.Equal(first.Html, second.Html);
        Assert.True(second.TextOnly);
        sw.Restart();
        Assert.Contains("Der Text & mehr bleibt anzeige", MailHtml.ToText(html));
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(2), $"Text: {sw.Elapsed.TotalSeconds:0.0} s");
    }

    [Fact]
    public void Auch_sehr_viele_Elemente_nebeneinander_enden_mit_der_Zeitgrenze()
    {
        // Nicht erlaubte Elemente entfernen und die übrigen schreiben: beides kostet je Nachbar mehr. Die Zeit reicht für das
        // Lesen und läuft danach ab
        foreach (var part in new[] { "<x>y</x>", "<p>y" })
        {
            var html = "<p>nebeneinander</p>" + string.Concat(Enumerable.Repeat(part, 100_000));
            var sw = Stopwatch.StartNew();
            var shown = MailHtml.Sanitize(html, false, _ => null, budget: TimeSpan.FromSeconds(3));
            Assert.True(sw.Elapsed < TimeSpan.FromSeconds(10), $"{part}: {sw.Elapsed.TotalSeconds:0.0} s");
            Assert.True(shown.TextOnly);
        }
    }

    [Fact]
    public void Text_aus_dem_Aufbau_waechst_nur_mit_der_Laenge()
    {
        var html = "<h1>" + string.Concat(Enumerable.Repeat("x<br>", 300_000));
        using var doc = new AngleSharp.Html.Parser.HtmlParser().ParseDocument(html);
        var sw = Stopwatch.StartNew();
        var text = MailHtml.TextOf(doc);
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(3), $"{sw.Elapsed.TotalSeconds:0.0} s");
        Assert.StartsWith("x\nx\n", text);
    }

    [Theory]
    [MemberData(nameof(Samples))]
    [InlineData("<p>eins<br>zwei</p><div>drei<ul><li>a<li>b</ul></div>vier")]
    [InlineData("<h1>Titel</h1><table><tr><td>a<td>b<tr><td>c</table><blockquote>Zitat<p>innen</blockquote>")]
    [InlineData("<!-- weg --><p>a &amp; b</p>\r\n\r\n<p></p><p></p><span>c</span><template><p>t</p></template><script>s()</script>")]
    public void Text_aus_dem_Aufbau_ist_der_Textinhalt_mit_Zeilen_nach_jedem_Absatz(string html)
    {
        // Dasselbe über den Aufbau selbst: Zeilenumbrüche als Text eingesetzt, dann der Textinhalt des Ganzen
        using var doc = new AngleSharp.Html.Parser.HtmlParser().ParseDocument(html);
        foreach (var br in doc.QuerySelectorAll("br").ToList()) br.Replace(doc.CreateTextNode("\n"));
        foreach (var block in doc.QuerySelectorAll("p,div,li,tr,h1,h2,h3,h4,blockquote").ToList()) block.Append(doc.CreateTextNode("\n"));
        var expected = System.Text.RegularExpressions.Regex.Replace(doc.Body!.TextContent.Replace("\r", ""), "\n{3,}", "\n\n").Trim();
        Assert.Equal(expected, MailHtml.ToText(html));
    }

    [Fact]
    public void Textfassung_hat_dieselbe_Grenze()
    {
        var html = Nested(40_000, "textfassung");
        var sw = Stopwatch.StartNew();
        var text = MailHtml.ToText(html, Short);
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(4), $"{sw.Elapsed.TotalSeconds:0.0} s");
        Assert.StartsWith("Vorweg textfassung", text);
        Assert.Contains("Der Text & mehr bleibt textfassung", text);
        Assert.DoesNotContain("color:red", text);
        Assert.DoesNotContain("alert", text);
    }

    [Fact]
    public void Text_ohne_Aufbau_laesst_Tags_Stil_und_Skript_weg_und_setzt_Zeilen()
    {
        var text = MailHtml.CrudeText("<html><head><title>Titel</title><STYLE type=\"text/css\">a{b:c}</STYLE></head><body><p>Erste Zeile</p>Zweite<br>Dritte &uuml;ber <a href=\"https://example.org/?a=1&amp;b=2\">Link</a><script>x()</script> Ende <unfertig");
        Assert.Equal("Erste Zeile\nZweite\nDritte über Link Ende", text);
        Assert.Equal("", MailHtml.CrudeText(""));
        Assert.Equal("nur Text", MailHtml.CrudeText("nur Text"));
    }

    public static TheoryData<string> Samples => new()
    {
        "<p>Hallo <b>Welt</b></p>",
        "<html><head><meta charset=\"iso-8859-1\"><title>T</title><style>p{color:red}</style></head><body><p>Grüße aus Köln – 😀 &amp; &uuml;</p></body></html>",
        "<table><tr><td>a<td>b<tr><td><img src=\"https://fern.example/p.gif\" onerror=\"x()\"></table><script>alert(1)</script>",
        "<div style=\"background:url(https://fern.example/b.png);color:red\"><a href=\"javascript:alert(1)\">x</a><a href=\"https://example.org/?a=1&amp;b=2\">y</a></div>",
        "Text ohne Tags, mit < und > und &",
        "<!-- Kommentar --><p>eins<p>zwei</p><ul><li>a<li>b</ul><font color=red><center>alt</center></font>",
        "<form action=\"/x\"><input name=a><button>Senden</button></form><svg><circle r=1 /></svg><math><mi>x</mi></math>",
        "",
        "   \n",
        "<body bgcolor=\"#fff\"><p>Im Rumpf</p></body><p>dahinter</p>",
    };

    [Theory]
    [MemberData(nameof(Samples))]
    public void Mit_Zeitgrenze_kommt_dasselbe_heraus_wie_ohne(string html)
    {
        static HtmlSanitizer New()
        {
            var s = new HtmlSanitizer();
            s.AllowedTags.Add("style");
            s.AllowedSchemes.Add("data");
            s.KeepChildNodes = true;
            return s;
        }
        Assert.Equal(New().Sanitize(html), MailHtml.Within(New(), html, CancellationToken.None));
        using var limit = new CancellationTokenSource(TimeSpan.FromMinutes(10));
        Assert.Equal(new HtmlSanitizer().Sanitize(html), MailHtml.Within(new HtmlSanitizer(), html, limit.Token));
    }

    [Fact]
    public void Gewoehnliche_grosse_Mail_bleibt_mit_der_Vorgabe_unveraendert_HTML()
    {
        // Ein Rundbrief mit einigen tausend Elementen und üblicher Verschachtelung
        var row = "<tr><td style=\"padding:4px\"><table><tr><td><a href=\"https://example.org/a\"><img src=\"https://example.org/i.png\" width=\"40\"></a></td><td><p><span>Artikel</span> mit <b>Text</b></p></td></tr></table></td></tr>";
        var html = "<html><body><center><table>" + string.Concat(Enumerable.Repeat(row, 800)) + "</table></center></body></html>";
        var result = MailHtml.Sanitize(html, false, _ => null);
        Assert.True(result.HasRemoteImages);
        Assert.False(result.TextOnly);
        Assert.Contains("<table>", result.Html);
        Assert.Contains("data-remote-src=\"https://example.org/i.png\"", result.Html);
        Assert.StartsWith("Artikel mit Text", MailHtml.ToText(html));
        Assert.True(MailHtml.Budget >= TimeSpan.FromSeconds(2));
    }
}
