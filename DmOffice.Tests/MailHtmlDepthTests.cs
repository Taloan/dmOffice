using AngleSharp.Dom;
using DmOffice.Mail;

namespace DmOffice.Tests;

/// <summary>
/// Sehr tief verschachteltes HTML: Der Parser begrenzt die Tiefe des Aufbaus. Darauf verlässt sich alles, was ihn rekursiv durchläuft
/// (Text, Bereinigen, Schreiben). Die Tiefe wird zuerst ohne Rekursion gemessen: Ein Überlauf des Stapels beendete den Testlauf.
/// </summary>
public class MailHtmlDepthTests
{
    private const int Most = 600;

    private static int Depth(INode top)
    {
        var most = 0;
        var open = new Stack<(INode Node, int Level)>([(top, 0)]);
        while (open.TryPop(out var x))
        {
            most = Math.Max(most, x.Level);
            for (var c = x.Node.FirstChild; c != null; c = c.NextSibling) open.Push((c, x.Level + 1));
        }
        return most;
    }

    [Theory]
    [InlineData("<div>")]
    [InlineData("<b>")]
    [InlineData("<ul><li>")]
    [InlineData("<svg><foreignObject><div>")]
    public void Tiefe_bleibt_begrenzt_und_der_Text_vollstaendig(string open)
    {
        foreach (var times in new[] { 700, 2_000 })
        {
            var html = "<p>Anfang</p>" + string.Concat(Enumerable.Repeat(open, times)) + "ganz innen" + "<!-- " + open + times + " -->";
            using var doc = MailHtml.Read(html, budget: TimeSpan.FromMinutes(2));
            Assert.NotNull(doc);
            Assert.InRange(Depth(doc), 100, Most);

            // Mit kleinem Stapel: Text, Bereinigen und Schreiben kommen damit aus
            string? text = null, shown = null;
            Exception? error = null;
            var thread = new Thread(() =>
            {
                try
                {
                    text = MailHtml.TextOf(doc);
                    shown = MailHtml.Sanitize(html, true, _ => null, budget: TimeSpan.FromMinutes(2)).Html;
                }
                catch (Exception e) { error = e; }
            }, 512 * 1024);
            thread.Start();
            thread.Join();
            Assert.Null(error);
            Assert.StartsWith("Anfang", text);
            Assert.Contains("ganz innen", text);
            Assert.Contains("ganz innen", shown);
        }
    }
}
