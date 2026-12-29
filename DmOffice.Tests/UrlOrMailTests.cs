using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using DmOffice.Mail;

namespace DmOffice.Tests;

/// <summary>
/// Adressen und Links, die vor den Prüfsummen über den Text einer Mail herausfallen: Es müssen auf jedem Server dieselben Stellen sein,
/// sonst passen die Prüfsummen nicht mehr zusammen. Maßstab ist das einfache Muster; der Aufwand wächst nur mit der Länge.
/// </summary>
public class UrlOrMailTests
{
    private const string Plain = @"https?://\S+|www\.\S+|[\w.+-]+@[\w-]+(\.[\w-]+)+";

    public static TheoryData<bool> Both => new() { true, false };
    private static (Regex Now, Regex Plain) Pair(bool fraud) => fraud
        ? (FraudMarks.UrlOrMail(), new Regex(Plain, RegexOptions.IgnoreCase))
        : (JunkPrints.UrlOrMail(), new Regex(Plain));

    private static string[] Found(Regex rx, string text) => rx.Matches(text).Select(m => m.Index + ":" + m.Value).ToArray();

    [Theory, MemberData(nameof(Both))]
    public void Dieselben_Stellen_in_gewoehnlichen_Texten(bool fraud)
    {
        var (now, plain) = Pair(fraud);
        foreach (var text in new[]
        {
            "", "@", "a@b", "a@b.de", ".a+b-c@sub.beispiel-shop.de, x@y.z", "Bitte an info@beispiel.de schreiben oder https://beispiel.de/a?b=c@d.de öffnen.",
            "a@b.de+x@c.de", "a@b.de.x@c.de", "a@b.de-x@c.de@d.de", "a@b@c.de", "a@b.de@c.de", "ä.ö@grüße.example", "mailto:a@b.de;c@d.example.", "xhttp://a.de y",
            "www.beispiel.de www.a@b.de awww.x@y.de", "HTTPS://BEISPIEL.DE Info@Beispiel.DE", "a..b@c..de", "+@-.-", "a@b.\nc@d.de", "K\u212A@x.de",
        })
            Assert.Equal(Found(plain, text), Found(now, text));
    }

    [Theory, MemberData(nameof(Both))]
    public void Dieselben_Stellen_in_beliebigen_Zeichenfolgen(bool fraud)
    {
        var (now, plain) = Pair(fraud);
        var rnd = new Random(4711);
        string[] parts = ["a", "b", ".", "+", "-", "@", "@", "_", "ü", " ", "\n", ":", "/", "http://", "https://", "www.", "W", "1", "a@b.de", ".de"];
        var hits = 0;
        for (var i = 0; i < 60_000; i++)
        {
            var sb = new StringBuilder();
            for (var n = rnd.Next(1, 24); n > 0; n--) sb.Append(parts[rnd.Next(parts.Length)]);
            var text = sb.ToString();
            var want = Found(plain, text);
            hits += want.Length;
            if (!want.SequenceEqual(Found(now, text))) Assert.Fail($"{text}: {string.Join(" | ", want)} gegen {string.Join(" | ", Found(now, text))}");
        }
        Assert.True(hits > 10_000);
    }

    [Theory, MemberData(nameof(Both))]
    public void Ein_sehr_langes_Wort_kostet_kaum_Zeit(bool fraud)
    {
        var (now, _) = Pair(fraud);
        var word = new string('a', 50_000);
        // Der schnellste von dreien: Der Rechner kann gerade ausgelastet sein
        var best = Enumerable.Range(0, 3).Min(_ =>
        {
            var sw = Stopwatch.StartNew();
            Assert.Equal(word, now.Replace(word, " "));
            return sw.Elapsed;
        });
        Assert.True(best < TimeSpan.FromSeconds(1), $"{best.TotalMilliseconds:0} ms");
    }
}
