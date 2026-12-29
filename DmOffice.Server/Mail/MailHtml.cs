using System.Text.RegularExpressions;
using AngleSharp.Dom;
using AngleSharp.Html.Parser;
using Ganss.Xss;

namespace DmOffice.Mail;

/// <summary>
/// HTML einer Mail fuer die Anzeige: ohne Skripte und Formulare, Links in
/// neuem Fenster, entfernte Bilder auf Wunsch gesperrt (Zaehlpixel). Die
/// Oberflaeche zeigt das Ergebnis zusaetzlich in einem iframe ohne Skripte.
/// </summary>
public static partial class MailHtml
{
    /// <param name="Trackers">Entfernte Zählpixel (nur mit Tracker-Schutz, sonst 0).</param>
    /// <param name="CleanedLinks">Links, aus denen Angaben zur Nachverfolgung entfernt wurden.</param>
    /// <param name="TextOnly">Die Zeit reichte nicht (<see cref="Budget"/>): nur der Text, ohne Gestaltung, Bilder und Links.</param>
    public sealed record Result(string Html, bool HasRemoteImages, int Trackers = 0, int CleanedLinks = 0, bool TextOnly = false);

    /// <param name="junk">Junk: auch eingebettete Bilder (cid:, data:) sperren und Links nicht anklickbar machen -
    /// wie in Outlook ohne Ausnahme; freigegeben wird erst, wenn die Mail als "Kein Junk" im Posteingang liegt.</param>
    /// <param name="trackers">Tracker-Schutz (<see cref="MailTrackers"/>): Zählpixel entfernen, Links bereinigen.</param>
    /// <param name="budget">Zeit für diese Mail, Vorgabe <see cref="Budget"/>. Reicht sie nicht, kommt nur der Text.</param>
    public static Result Sanitize(string html, bool allowRemote, Func<string, string?> cidUrl, bool junk = false, bool trackers = false, TimeSpan? budget = null)
    {
        // Eine Mail, für die die Zeit schon einmal nicht reichte, wird nicht noch einmal gelesen
        var original = html;
        if (Slow.Contains(original)) return new Result(TextOnly(original), false, TextOnly: true);
        using var limit = new CancellationTokenSource(budget ?? BudgetFor(original));
        var within = limit.Token;
        bool lockAll = junk;
        int pixels = 0, links = 0;
        if (junk) allowRemote = false;
        bool remote = false;
        var sanitizer = new HtmlSanitizer();
        sanitizer.AllowedTags.Add("style");
        sanitizer.AllowedTags.Add("center");
        sanitizer.AllowedTags.Add("font");
        sanitizer.AllowedAttributes.Add("class");
        sanitizer.AllowedAttributes.Add("bgcolor");
        sanitizer.AllowedAttributes.Add("color");
        sanitizer.AllowedAttributes.Add("face");
        sanitizer.AllowedAttributes.Add("data-remote-src");
        sanitizer.AllowedSchemes.Add("data");
        sanitizer.AllowedSchemes.Add("mailto");
        sanitizer.AllowedSchemes.Add("tel");
        sanitizer.AllowedAtRules.Add(AngleSharp.Css.Dom.CssRuleType.Media);
        sanitizer.AllowDataAttributes = false;
        sanitizer.KeepChildNodes = true;
        // Keine Formulare: absenden laesst sich zwar nirgends (Rahmen ohne allow-forms, App-WebView), aber ein
        // echt aussehendes Anmeldeformular mit Passwortfeld taugt als Phishing-Kulisse. Beschriftungen
        // (Knopftext) bleiben als Text, die Eingabefelder selbst fallen weg.
        foreach (var tag in new[] { "form", "input", "button", "select", "option", "optgroup", "textarea", "datalist", "output", "keygen" })
            sanitizer.AllowedTags.Remove(tag);
        // Inhalt von Skripten (auch JSON-LD aus Buchungsmails), Titel und Vorlagen ist kein
        // lesbarer Text - diese Elemente samt Inhalt entfernen statt nur das Tag. Ebenso Auswahl- und
        // Textfelder (ihr Inhalt waere nur vorbelegter Formulartext).
        sanitizer.RemovingTag += (_, e) =>
        {
            if (e.Tag.LocalName is "script" or "style" or "title" or "template" or "xml" or "head"
                or "select" or "textarea" or "datalist")
            {
                e.Tag.Remove();
                e.Cancel = true;
            }
        };

        // cid: vor dem Bereinigen auf die eigene Adresse umschreiben - die
        // Bereinigung kennt das Schema nicht und wuerde die Bilder entfernen.
        // Die so erzeugten Adressen sind die einzigen eigenen, die ein Bild laden darf.
        var own = new HashSet<string>(StringComparer.Ordinal);
        html = CidRx().Replace(html, m =>
        {
            var url = cidUrl(m.Groups[2].Value);
            if (url == null) return m.Value;
            own.Add(url);
            return m.Groups[1].Value + url.Replace("&", "&amp;");
        });

        // Adresse in url(...) eines Stils: eingebettet bleibt, aus dem Netz nur wenn erlaubt, alles andere
        // (eigene Server-Adressen, fremde Schemata) lädt nichts.
        string Css(string css) => ReplaceCssUrls(css, (target, whole) =>
        {
            switch (Kind(target, own))
            {
                case Source.Embedded: return whole;
                case Source.Remote:
                    remote = true;
                    return allowRemote ? whole : "none";
                default: return "none";
            }
        });

        sanitizer.PostProcessNode += (_, e) =>
        {
            if (e.Node is not IElement el) return;
            // Klickbereiche einer Bildkarte (area) sind Links wie a: gleiche Sperren, Tracker-Bereinigung und Ziel-Hinweis
            if (el.LocalName is "a" or "area")
            {
                el.SetAttribute("target", "_blank");
                el.SetAttribute("rel", "noopener noreferrer");
                // data:-Links sind nur fuer Bilder da - als Link koennten sie eine fremde Seite aufmachen
                if (el.GetAttribute("href") is { } target && target.TrimStart().StartsWith("data:", StringComparison.OrdinalIgnoreCase))
                    el.RemoveAttribute("href");
                if (trackers && el.GetAttribute("href") is { Length: > 0 } link && MailTrackers.CleanLink(link) is { } cleaned)
                {
                    el.SetAttribute("href", cleaned);
                    links++;
                }
                // Junk: Ziel nur als Hinweis zeigen, nicht klickbar
                if (lockAll && el.GetAttribute("href") is { Length: > 0 } href)
                {
                    el.RemoveAttribute("href");
                    el.SetAttribute("title", href);
                    remote = true;
                }
            }
            else if (el.LocalName == "img")
            {
                // Adresse so lesen, wie der Browser sie liest: Tab, CR und LF fallen überall weg,
                // Steuerzeichen und Leerzeichen am Anfang und Ende ebenso
                var raw = el.GetAttribute("src");
                var src = NormalizeUrl(raw);
                if (raw != null && raw != src) el.SetAttribute("src", src);
                if (lockAll && src.Length > 0)
                {
                    // Junk: kein Bild, auch kein eingebettetes - ein Bild des Absenders ist oft der eigentliche Koeder
                    remote = true;
                    el.RemoveAttribute("src");
                    el.RemoveAttribute("srcset");
                    el.SetAttribute("alt", "[Bild gesperrt]");
                }
                else if (Kind(src, own) == Source.Other)
                {
                    // Eigene Server-Adressen (relativ) und fremde Schemata: kein Bild - sonst ruft die Mail
                    // Adressen dieses Servers mit der Anmeldung des Lesers auf
                    el.RemoveAttribute("src");
                }
                else if (Kind(src, own) == Source.Remote)
                {
                    // Zählpixel: fällt ganz weg, auch wenn entfernte Bilder erlaubt sind (zählt nicht als Bild zum Nachladen)
                    if (trackers && MailTrackers.IsPixel(el, src))
                    {
                        pixels++;
                        el.RemoveAttribute("src");
                        el.RemoveAttribute("srcset");
                        el.SetAttribute("alt", "");
                        el.SetAttribute("style", "display:none");
                        return;
                    }
                    remote = true;
                    if (!allowRemote)
                    {
                        el.SetAttribute("data-remote-src", src);
                        el.RemoveAttribute("src");
                        el.RemoveAttribute("srcset");
                    }
                }
            }
            // Bildauswahl je Auflösung: lässt sich nicht einzeln prüfen
            el.RemoveAttribute("srcset");
            if (el.GetAttribute("style") is { } style)
            {
                var cleaned = Css(style);
                if (cleaned != style) el.SetAttribute("style", cleaned);
            }
            if (el.GetAttribute("background") is { Length: > 0 } background)
            {
                var kind = Kind(background, own);
                if (kind == Source.Remote) remote = true;
                if (kind == Source.Other || (kind == Source.Remote && !allowRemote)) el.RemoveAttribute("background");
            }
        };

        string clean;
        var started = System.Diagnostics.Stopwatch.GetTimestamp();
        try { clean = Within(sanitizer, html, within); }
        catch (OperationCanceledException)
        {
            Slow.Add(original);
            return new Result(TextOnly(original), false, TextOnly: true);
        }
        Slow.Spent(original, System.Diagnostics.Stopwatch.GetElapsedTime(started));
        // url(...) in <style>-Bloecken
        clean = StyleBlockRx().Replace(clean, m => m.Groups[1].Value + Css(m.Groups[2].Value) + m.Groups[3].Value);
        return new Result(clean, remote, pixels, links);
    }

    /// <summary>
    /// So lange darf das Lesen einer Mail dauern. Der Aufwand hängt nicht nur von der Länge ab: Sehr viele ineinander
    /// geöffnete Elemente kosten ein Vielfaches. Gewöhnliche Mails, auch große, brauchen einen Bruchteil davon.
    /// </summary>
    internal static readonly TimeSpan Budget = TimeSpan.FromSeconds(5);

    /// <summary>
    /// Zeit für dieses HTML. Unter 20.000 Zeichen kostet auch der ungünstigste Aufbau wenig: Dauert es dort länger, ist der Server
    /// gerade ausgelastet oder eben erst gestartet, und daran soll eine kleine Mail nicht scheitern.
    /// </summary>
    internal static TimeSpan BudgetFor(string html) => html.Length < 20_000 ? Budget * 6 : Budget;

    /// <summary>
    /// Bereinigen wie <see cref="HtmlSanitizer.Sanitize(string, string, AngleSharp.IMarkupFormatter)"/>, aber mit Ende: Lesen,
    /// Bereinigen und Schreiben brechen mit <see cref="OperationCanceledException"/> ab, sobald <paramref name="within"/> abläuft.
    /// </summary>
    /// <param name="sanitizer">Für diesen Aufruf angelegt: Er sieht danach bei jedem Schritt nach <paramref name="within"/>.</param>
    internal static string Within(HtmlSanitizer sanitizer, string html, CancellationToken within)
    {
        using var dom = sanitizer.HtmlParserFactory().ParseDocumentAsync("<!doctype html><html><body>" + html, within).GetAwaiter().GetResult();
        if (dom.Body == null) return "";
        // Auch das Entfernen nicht erlaubter Elemente kostet bei sehr vielen Nachbarn ein Vielfaches
        sanitizer.RemovingTag += (_, _) => within.ThrowIfCancellationRequested();
        sanitizer.RemovingAttribute += (_, _) => within.ThrowIfCancellationRequested();
        sanitizer.RemovingComment += (_, _) => within.ThrowIfCancellationRequested();
        sanitizer.PostProcessNode += (_, _) => within.ThrowIfCancellationRequested();
        sanitizer.SanitizeDom(dom, dom.Body);
        return Inner(dom.Body, within, sanitizer.OutputFormatter);
    }

    /// <summary>Inhalt eines Elements als HTML wie InnerHtml, aber mit Ende: Auch das Schreiben kostet bei sehr vielen Nachbarn ein Vielfaches.</summary>
    internal static string Inner(INode element, CancellationToken within, AngleSharp.IMarkupFormatter? formatter = null)
    {
        using var writer = new CheckedWriter(within);
        foreach (var node in element.ChildNodes) node.ToHtml(writer, formatter ?? AngleSharp.Html.HtmlMarkupFormatter.Instance);
        return writer.ToString();
    }

    /// <summary>Schreibt in den Speicher und sieht dabei regelmäßig nach, ob die Zeit abgelaufen ist.</summary>
    private sealed class CheckedWriter(CancellationToken within) : StringWriter
    {
        private int _writes;
        private void Check() { if ((++_writes & 0x3FF) == 0) within.ThrowIfCancellationRequested(); }
        public override void Write(char value) { Check(); base.Write(value); }
        public override void Write(string? value) { Check(); base.Write(value); }
        public override void Write(char[] buffer, int index, int count) { Check(); base.Write(buffer, index, count); }
        public override void Write(ReadOnlySpan<char> buffer) { Check(); base.Write(buffer); }
    }

    /// <summary>
    /// Aufbau des HTML einer Mail, für alles, was darin sucht (Links, Bilder, sichtbarer Text). Dieselbe Zeitgrenze und dieselbe
    /// Merkliste wie die Anzeige: Reicht die Zeit nicht oder reichte sie für diese Mail schon einmal nicht, kommt null, und der
    /// Aufrufer arbeitet mit <see cref="CrudeText"/> und <see cref="CrudeLinks"/> weiter.
    /// </summary>
    /// <param name="of">Das ganze HTML der Mail, wenn <paramref name="html"/> nur ein Teil davon ist: Die Merkliste gilt je Mail.</param>
    internal static AngleSharp.Html.Dom.IHtmlDocument? Read(string html, string? of = null, TimeSpan? budget = null)
    {
        var whole = of ?? html;
        if (Slow.Contains(whole)) return null;
        using var limit = new CancellationTokenSource(budget ?? BudgetFor(whole));
        var started = System.Diagnostics.Stopwatch.GetTimestamp();
        try
        {
            var doc = new HtmlParser().ParseDocumentAsync(html, limit.Token).GetAwaiter().GetResult();
            Slow.Spent(whole, System.Diagnostics.Stopwatch.GetElapsedTime(started));
            return doc;
        }
        catch (OperationCanceledException)
        {
            Slow.Add(whole);
            return null;
        }
    }

    /// <summary>Dauer eines gelungenen Durchgangs durch das HTML einer Mail festhalten (siehe <see cref="Slow"/>).</summary>
    internal static void Spent(string html, TimeSpan took) => Slow.Spent(html, took);

    /// <summary>
    /// Ziele der Links (href) aus HTML, ohne dessen Aufbau zu lesen, höchstens <paramref name="max"/>. Ein Durchgang; für Mails,
    /// deren Aufbau sich in der Zeit nicht lesen lässt: Ihre Links werden trotzdem geprüft.
    /// </summary>
    internal static List<string> CrudeLinks(string html, int max = 500)
    {
        var list = new List<string>();
        foreach (Match m in HrefRx().Matches(html))
        {
            var raw = m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Success ? m.Groups[2].Value : m.Groups[3].Value;
            var target = System.Net.WebUtility.HtmlDecode(raw).Trim();
            if (target.Length > 0) list.Add(target);
            if (list.Count >= max) break;
        }
        return list;
    }

    /// <summary>
    /// Mails, für die die Zeit nicht reichte (Prüfsumme des HTML): Jeder weitere Aufruf bekommt sofort den Text. Dazu zählt auch
    /// eine Mail, die jedes Mal knapp unter der Grenze bleibt: Ihre langen Durchgänge werden zusammengezählt, denn eine Mail wird
    /// beim Öffnen mehrfach gelesen (Anzeige, Textfassung, Prüfung der Links).
    /// </summary>
    private static class Slow
    {
        private const int Max = 512;
        private static readonly HashSet<string> Keys = new(StringComparer.Ordinal);
        private static readonly Dictionary<string, TimeSpan> Long = new(StringComparer.Ordinal);

        /// <summary>Ein Durchgang zählt erst ab dieser Dauer; gewöhnliche Mails, auch große, liegen weit darunter.</summary>
        private static TimeSpan Counted(string html) => BudgetFor(html) / 5;

        /// <summary>Dauer eines gelungenen Durchgangs festhalten. Erreichen die langen Durchgänge einer Mail zusammen die Grenze, gilt sie als zu aufwendig.</summary>
        public static void Spent(string html, TimeSpan took)
        {
            if (took < Counted(html)) return;
            var key = Key(html);
            lock (Keys)
            {
                var sum = Long.GetValueOrDefault(key) + took;
                if (sum < BudgetFor(html))
                {
                    if (Long.Count >= Max) Long.Clear();
                    Long[key] = sum;
                    return;
                }
                Long.Remove(key);
                if (Keys.Count >= Max) Keys.Clear();
                Keys.Add(key);
            }
        }

        private static string Key(string html) =>
            Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Runtime.InteropServices.MemoryMarshal.AsBytes(html.AsSpan())));

        public static bool Contains(string html)
        {
            lock (Keys) if (Keys.Count == 0) return false;
            var key = Key(html);
            lock (Keys) return Keys.Contains(key);
        }

        public static void Add(string html)
        {
            var key = Key(html);
            lock (Keys)
            {
                if (Keys.Count >= Max) Keys.Clear();
                Keys.Add(key);
            }
        }
    }

    /// <summary>Nur der Text einer Mail, als HTML ohne Links, Bilder und Gestaltung.</summary>
    private static string TextOnly(string html) =>
        "<div style=\"white-space:pre-wrap;font-family:inherit\">" + System.Net.WebUtility.HtmlEncode(CrudeText(html)) + "</div>";

    private static readonly string[] NoText = ["style", "script", "title"];
    private static readonly string[] LineTags = ["br", "p", "div", "li", "tr", "h1", "h2", "h3", "h4", "blockquote"];

    /// <summary>
    /// Text aus HTML ohne dessen Aufbau zu lesen: Tags fallen weg, ebenso der Inhalt von Stil und Skript; Absätze und Zeilen
    /// werden zu Zeilenumbrüchen. Ein Durchgang, der Aufwand wächst nur mit der Länge.
    /// </summary>
    internal static string CrudeText(string html)
    {
        static bool Is(string html, int at, string name) =>
            string.Compare(html, at, name, 0, name.Length, StringComparison.OrdinalIgnoreCase) == 0
            && (at + name.Length >= html.Length || !char.IsAsciiLetterOrDigit(html[at + name.Length]));

        var sb = new System.Text.StringBuilder();
        for (var i = 0; i < html.Length;)
        {
            var open = html.IndexOf('<', i);
            if (open < 0) { sb.Append(html, i, html.Length - i); break; }
            sb.Append(html, i, open - i);
            var close = html.IndexOf('>', open);
            if (close < 0) break;
            var name = open + 1 < html.Length && html[open + 1] == '/' ? open + 2 : open + 1;
            if (NoText.FirstOrDefault(t => Is(html, open + 1, t)) is { } hidden)
            {
                var end = html.IndexOf("</" + hidden, close, StringComparison.OrdinalIgnoreCase);
                close = end < 0 ? html.Length - 1 : html.IndexOf('>', end) is >= 0 and var found ? found : html.Length - 1;
            }
            else if (LineTags.Any(t => Is(html, name, t))) sb.Append('\n');
            i = close + 1;
        }
        return MultiBlankRx().Replace(System.Net.WebUtility.HtmlDecode(sb.ToString()).Replace("\r", ""), "\n\n").Trim();
    }

    private enum Source { Embedded, Remote, Other }

    /// <summary>
    /// Jedes url(...) eines Stils ersetzen: <paramref name="replace"/> bekommt die Adresse (ohne Anführungszeichen) und die ganze
    /// Fundstelle. Ein Durchgang von links nach rechts - der Aufwand wächst nur mit der Länge des Stils, auch bei unvollständigen
    /// Angaben, wie sie eine Mail von außen enthalten kann.
    /// </summary>
    internal static string ReplaceCssUrls(string css, Func<string, string, string> replace)
    {
        // Ohne schließende Klammer dahinter ist ein url( keine Angabe
        var last = css.LastIndexOf(')');
        System.Text.StringBuilder? sb = null;
        int pos = 0, copied = 0;
        // Das nächste Anführungszeichen je Art, gemerkt: sonst liefe die Suche für jede Fundstelle erneut bis zum selben Zeichen
        int nextDouble = -1, nextSingle = -1;
        while (pos < last)
        {
            var at = css.IndexOf("url(", pos, StringComparison.OrdinalIgnoreCase);
            if (at < 0 || at + 4 > last) break;
            var i = at + 4;
            while (i < last && char.IsWhiteSpace(css[i])) i++;
            int end = -1;
            string? target = null;
            if (css[i] is '"' or '\'')
            {
                ref var next = ref (css[i] == '"' ? ref nextDouble : ref nextSingle);
                if (next <= i) next = css.IndexOf(css[i], i + 1) is >= 0 and var found ? found : int.MaxValue;
                if (next < last)
                {
                    var j = next + 1;
                    while (j < last && char.IsWhiteSpace(css[j])) j++;
                    if (css[j] == ')') (target, end) = (css[(i + 1)..next], j);
                }
            }
            if (target == null)
            {
                end = css.IndexOf(')', i);
                target = css[i..end].TrimEnd();
            }
            sb ??= new System.Text.StringBuilder(css.Length);
            sb.Append(css, copied, at - copied).Append(replace(target, css[at..(end + 1)]));
            pos = copied = end + 1;
        }
        return sb == null ? css : sb.Append(css, copied, css.Length - copied).ToString();
    }

    /// <summary>Woher ein Bild käme: eingebettet (data:, Teil der Mail), aus dem Netz, oder anders (relativ = dieser Server, fremdes Schema).</summary>
    private static Source Kind(string? url, HashSet<string> own)
    {
        var s = NormalizeUrl(url);
        if (s.Length == 0 || own.Contains(s) || s.StartsWith("data:", StringComparison.OrdinalIgnoreCase)) return Source.Embedded;
        // Der Browser liest \ wie / ; "https:/host" und "https:host" führen ebenfalls ins Netz
        var n = s.Replace('\\', '/');
        if (n.StartsWith("http:", StringComparison.OrdinalIgnoreCase) || n.StartsWith("https:", StringComparison.OrdinalIgnoreCase) || n.StartsWith("//"))
            return Source.Remote;
        return Source.Other;
    }

    /// <summary>URL wie im Browser vor dem Auswerten: Tab, CR, LF entfernt, Steuer- und Leerzeichen an den Rändern abgeschnitten.</summary>
    internal static string NormalizeUrl(string? url)
    {
        if (string.IsNullOrEmpty(url)) return "";
        var s = url.Replace("\t", "").Replace("\r", "").Replace("\n", "");
        return s.Trim().Trim(Enumerable.Range(0, 0x21).Select(c => (char)c).ToArray());
    }

    /// <summary>Text aus HTML - fuer die Textfassung einer gesendeten Mail.</summary>
    public static string ToText(string html) => ToText(html, BudgetFor(html));

    /// <summary>Wie oben; reicht <paramref name="budget"/> nicht, kommt der Text ohne den Aufbau des HTML (<see cref="CrudeText"/>).</summary>
    internal static string ToText(string html, TimeSpan budget)
    {
        using var doc = Read(html, budget: budget);
        return doc == null ? CrudeText(html) : TextOf(doc);
    }

    /// <summary>
    /// Text eines schon gelesenen Aufbaus: Zeilenumbrüche und Absätze werden zu Zeilen. Ein Durchgang ohne Änderung am Aufbau,
    /// der Aufwand wächst nur mit der Länge.
    /// </summary>
    internal static string TextOf(AngleSharp.Html.Dom.IHtmlDocument doc)
    {
        var sb = new System.Text.StringBuilder();
        void Add(INode node)
        {
            foreach (var child in node.ChildNodes)
                if (child is IText text) sb.Append(text.Data);
                else if (child is IElement { LocalName: "br" }) sb.Append('\n');
                else if (child is IElement el)
                {
                    Add(el);
                    if (el.LocalName is "p" or "div" or "li" or "tr" or "h1" or "h2" or "h3" or "h4" or "blockquote") sb.Append('\n');
                }
        }
        if (doc.Body is { } body) Add(body);
        return MultiBlankRx().Replace(sb.ToString().Replace("\r", ""), "\n\n").Trim();
    }

    /// <summary>Klartext als HTML, Links anklickbar.</summary>
    public static string FromText(string text)
    {
        var enc = System.Net.WebUtility.HtmlEncode(text);
        enc = LinkRx().Replace(enc, m => $"<a href=\"{m.Value}\">{m.Value}</a>");
        return "<div style=\"white-space:pre-wrap;font-family:inherit\">" + enc + "</div>";
    }

    /// <summary>Klartext für eine ausgehende HTML-Mail: Zeilen mit &lt;br&gt;, Links anklickbar (etwa Bestätigungs- und Statuslinks).</summary>
    public static string TextLines(string text) =>
        LinkRx().Replace(string.Join("<br>", text.Replace("\r", "").Split('\n').Select(System.Net.WebUtility.HtmlEncode)),
            m => $"<a href=\"{m.Value}\">{m.Value}</a>");

    [GeneratedRegex("(src\\s*=\\s*[\"']?)cid:([^\"'\\s>]+)", RegexOptions.IgnoreCase)]
    private static partial Regex CidRx();

    [GeneratedRegex("(<style\\b[^>]*>)(.*?)(</style>)", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex StyleBlockRx();

    [GeneratedRegex("\\n{3,}")]
    private static partial Regex MultiBlankRx();

    [GeneratedRegex("https?://[^\\s<>\"]+")]
    private static partial Regex LinkRx();

    [GeneratedRegex("\\bhref\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s\"'>]+))", RegexOptions.IgnoreCase)]
    private static partial Regex HrefRx();
}
