using System.Text.RegularExpressions;
using AngleSharp.Dom;
using AngleSharp.Html.Parser;

namespace DmOffice.Headlines;

/// <summary>Bereinigte Leseansicht eines Artikels.</summary>
public sealed record HlPage(string Title, string Site, string Url, string Html, string? Image, string? Byline, int Removed);

/// <summary>
/// Leseansicht: aus einer Artikelseite den Hauptinhalt nehmen (article, main oder der Block mit dem meisten Fließtext), Skripte,
/// Formulare, eingebettete Fremdinhalte und Zählpixel entfernen, Links ohne Angaben zur Nachverfolgung. Bilder laufen über den
/// Server (/api/headlines/image), damit fremde Server die Leser nicht sehen. Mit Werbefilter fallen zusätzlich Bilder und Links
/// zu Adressen weg, die in den Filterlisten des GateKeepers stehen.
/// </summary>
public static partial class HeadlinesReader
{
    private static readonly string[] Tags =
        ["p", "br", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "a", "img", "figure", "figcaption", "strong", "b", "em", "i", "u",
         "s", "sub", "sup", "small", "mark", "pre", "code", "hr", "table", "thead", "tbody", "tr", "td", "th", "caption", "dl", "dt", "dd", "div", "span", "section"];

    internal const string TooComplex = "Diese Seite ist zu umfangreich aufgebaut und lässt sich nur im Original öffnen.";

    private static Ganss.Xss.HtmlSanitizer Create()
    {
        var s = new Ganss.Xss.HtmlSanitizer();
        s.AllowedTags.Clear();
        foreach (var t in Tags) s.AllowedTags.Add(t);
        s.AllowedAttributes.Clear();
        foreach (var a in new[] { "href", "src", "alt", "title", "colspan", "rowspan" }) s.AllowedAttributes.Add(a);
        s.AllowedCssProperties.Clear();
        s.AllowedSchemes.Clear();
        foreach (var x in new[] { "http", "https", "mailto" }) s.AllowedSchemes.Add(x);
        s.AllowedAtRules.Clear();
        s.AllowedClasses.Clear();
        s.AllowDataAttributes = false;
        // Hüllen wie article, main oder header fallen weg, ihr Inhalt bleibt (Skripte und Stile sind vorher entfernt)
        s.KeepChildNodes = true;
        return s;
    }

    // Elemente ohne Leseinhalt
    private const string Drop = "script,style,noscript,iframe,frame,frameset,object,embed,form,input,button,select,textarea,nav,aside,footer,svg,canvas,"
        + "template,video,audio,source,picture>source,link,meta,dialog,[hidden],[aria-hidden=true],[role=navigation],[role=complementary],[role=banner],"
        + "[role=contentinfo],[role=dialog],[role=alert]";

    // Klassen und Kennungen typischer Nebenbereiche (Teilen, Kommentare, Werbung, Newsletter, Cookie-Hinweise)
    [GeneratedRegex(@"(^|[\s_-])(share|sharing|social|comment|comments|related|recommend|newsletter|subscribe|paywall|cookie|consent|banner|advert|advertisement|ad|ads|adslot|sponsor|sponsored|promo|outbrain|taboola|popup|modal|breadcrumb|sidebar|toolbar|skip|teaser-list|more-articles|read-more)([\s_-]|$)", RegexOptions.IgnoreCase)]
    private static partial Regex NoiseRx();

    /// <summary>
    /// Leseansicht bauen. image: macht aus einer Bildadresse die Adresse über den Server. blocked: Werbefilter (null = aus).
    /// Die Seite kommt von außen, und der Aufwand hängt nicht nur von ihrer Länge ab: Reicht <paramref name="budget"/> (Vorgabe
    /// wie bei Mails, <see cref="DmOffice.Mail.MailHtml.BudgetFor"/>) nicht, endet das Lesen mit <see cref="TooComplex"/>; bricht der Aufrufer ab, endet es ebenso.
    /// </summary>
    public static HlPage Build(string html, Uri page, Func<string, string> image, Func<Uri, bool>? blocked, CancellationToken ct = default, TimeSpan? budget = null)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(budget ?? DmOffice.Mail.MailHtml.BudgetFor(html));
        try { return Build(html, page, image, blocked, limit.Token); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { throw new InvalidOperationException(TooComplex); }
    }

    private static HlPage Build(string html, Uri page, Func<string, string> image, Func<Uri, bool>? blocked, CancellationToken within)
    {
        // Jeder Durchgang durch viele Elemente sieht je Element nach der Zeit: Entfernen und Umhängen kosten bei sehr vielen Nachbarn ein Vielfaches
        IEnumerable<T> Each<T>(IEnumerable<T> list) { foreach (var x in list) { within.ThrowIfCancellationRequested(); yield return x; } }
        using var doc = new HtmlParser().ParseDocumentAsync(html, within).GetAwaiter().GetResult();
        string? Meta(string key) => (doc.QuerySelector($"meta[property='{key}']") ?? doc.QuerySelector($"meta[name='{key}']"))?.GetAttribute("content")?.Trim();
        var title = Meta("og:title") ?? doc.QuerySelector("h1")?.TextContent.Trim() ?? doc.Title?.Trim() ?? page.Host;
        var site = Meta("og:site_name") ?? Regex.Replace(page.Host, "^www\\.", "");
        var byline = Meta("author");
        string? lead = Meta("og:image") is { } og && Uri.TryCreate(page, og, out var ogu) && ogu.Scheme is "http" or "https" ? ogu.AbsoluteUri : null;

        foreach (var e in Each(doc.QuerySelectorAll(Drop).ToList())) e.Remove();
        var body = doc.Body;
        if (body == null) return new HlPage(Clean(title), site, page.AbsoluteUri, "", lead, byline, 0);
        foreach (var e in Each(Each(body.QuerySelectorAll("*")).Where(e => e.LocalName is not ("body" or "article" or "main")
            && NoiseRx().IsMatch((e.ClassName ?? "") + " " + e.Id)).ToList())) e.Remove();

        var root = Pick(body, within);
        // Überschrift steht schon oben: die Überschrift des Artikels vor dem ersten Absatz fällt weg - das h1 der Seite (oft mit
        // Dachzeile und anderem Wortlaut als og:title) oder eine Überschrift mit (fast) demselben Text wie der Titel
        if (LeadHeading(root, title, within) is { } lh) lh.Remove();
        foreach (var h in root.QuerySelectorAll("h1").ToList()) Rename(h, "h2", within);

        var removed = 0;
        foreach (var img in Each(root.QuerySelectorAll("img").ToList()))
        {
            var src = ImageSource(img);
            if (src == null || !Uri.TryCreate(page, src, out var u) || u.Scheme is not ("http" or "https")
                || DmOffice.Mail.MailTrackers.IsPixel(img, u.AbsoluteUri))
            { img.Remove(); continue; }
            if (blocked != null && blocked(u)) { img.Remove(); removed++; continue; }
            foreach (var a in img.Attributes.Select(a => a.Name).ToList()) if (a is not ("alt" or "title")) img.RemoveAttribute(a);
            img.SetAttribute("src", image(u.AbsoluteUri));
            if (lead != null && SameImage(u.AbsoluteUri, lead)) lead = null;
        }
        foreach (var a in Each(root.QuerySelectorAll("a").ToList()))
        {
            var href = a.GetAttribute("href");
            if (href == null || href.StartsWith('#') || !Uri.TryCreate(page, href, out var u) || u.Scheme is not ("http" or "https" or "mailto"))
            { Unwrap(a, within); continue; }
            if (blocked != null && u.Scheme != "mailto" && blocked(u)) { Unwrap(a, within); removed++; continue; }
            a.SetAttribute("href", DmOffice.Mail.MailTrackers.CleanLink(u.AbsoluteUri) ?? u.AbsoluteUri);
        }
        if (lead != null && blocked != null && Uri.TryCreate(lead, UriKind.Absolute, out var lu) && blocked(lu)) { lead = null; removed++; }

        var clean = DmOffice.Mail.MailHtml.Within(Create(), DmOffice.Mail.MailHtml.Inner(root, within), within).Trim();
        // Leere Hüllen entfernen
        clean = Regex.Replace(clean, @"<(div|span|section|p|figure)>\s*</\1>", "", RegexOptions.IgnoreCase);
        return new HlPage(Clean(title), site, page.AbsoluteUri, clean, lead is { } l ? image(l) : null, byline, removed);
    }

    /// <summary>Hauptinhalt: das article- oder main-Element mit dem meisten Text, sonst der Block mit dem meisten Absatztext.</summary>
    internal static IElement Pick(IElement body, CancellationToken within = default)
    {
        int Len(IElement e) => e.QuerySelectorAll("p").Sum(p => { within.ThrowIfCancellationRequested(); return p.TextContent.Trim().Length; });
        var best = body.QuerySelectorAll("article, main, [role=main], [itemprop=articleBody]").OrderByDescending(Len).FirstOrDefault();
        if (best != null && Len(best) > 200) return best;
        // Eltern der Absätze bewerten
        var score = new Dictionary<IElement, int>();
        foreach (var p in body.QuerySelectorAll("p"))
        {
            within.ThrowIfCancellationRequested();
            var n = p.TextContent.Trim().Length;
            if (n < 40 || p.ParentElement is not { } parent) continue;
            score[parent] = score.GetValueOrDefault(parent) + n;
            if (parent.ParentElement is { } grand && grand != body.ParentElement) score[grand] = score.GetValueOrDefault(grand) + n / 2;
        }
        return score.Count > 0 ? score.MaxBy(kv => kv.Value).Key : body;
    }

    /// <summary>Überschrift am Anfang des Inhalts, die den Titel wiederholt: h1 oder eine Überschrift mit demselben Text.</summary>
    internal static IElement? LeadHeading(IElement root, string title, CancellationToken within = default)
    {
        foreach (var e in root.QuerySelectorAll("*"))
        {
            within.ThrowIfCancellationRequested();
            if (e.LocalName is "h1" or "h2" or "h3")
                return e.LocalName == "h1" || Similar(e.TextContent, title) ? e : null;
            // Fließtext vor der Überschrift: sie gehört zum Inhalt
            if (e.LocalName == "p" && e.TextContent.Trim().Length >= 80) return null;
        }
        return null;
    }

    /// <summary>Gleicher Text bis auf Satzzeichen, Groß/klein oder einen Zusatz (Dachzeile, Name der Seite).</summary>
    internal static bool Similar(string a, string b)
    {
        static string[] Words(string s) => Regex.Split(Clean(s).ToLowerInvariant(), @"[^\p{L}\p{N}]+").Where(w => w.Length > 0).ToArray();
        var x = Words(a); var y = Words(b);
        if (x.Length == 0 || y.Length == 0) return false;
        var (shortW, longW) = x.Length <= y.Length ? (x, y) : (y, x);
        var set = longW.ToHashSet();
        return shortW.Count(set.Contains) >= Math.Ceiling(shortW.Length * 0.8);
    }

    /// <summary>Bildquelle samt nachgeladenen Bildern (data-src, srcset): die größte angebotene.</summary>
    private static string? ImageSource(IElement img)
    {
        foreach (var a in new[] { "data-src", "data-lazy-src", "data-original" })
            if (img.GetAttribute(a) is { Length: > 0 } v && !v.StartsWith("data:")) return v;
        var set = img.GetAttribute("srcset") ?? img.GetAttribute("data-srcset");
        if (!string.IsNullOrWhiteSpace(set))
        {
            var best = set.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(x => x.Split(' ', StringSplitOptions.RemoveEmptyEntries))
                .Where(x => x.Length > 0)
                .Select(x => (Url: x[0], W: x.Length > 1 && int.TryParse(x[1].TrimEnd('w', 'x'), out var w) ? w : 0))
                .MaxBy(x => x.W);
            if (best.Url is { Length: > 0 }) return best.Url;
        }
        var src = img.GetAttribute("src");
        return string.IsNullOrWhiteSpace(src) || src.StartsWith("data:") ? null : src;
    }

    private static bool SameImage(string a, string b) => Path.GetFileNameWithoutExtension(new Uri(a).AbsolutePath) == Path.GetFileNameWithoutExtension(new Uri(b).AbsolutePath);

    private static void Unwrap(IElement e, CancellationToken within)
    {
        var parent = e.Parent;
        if (parent == null) return;
        while (e.FirstChild is { } c) { within.ThrowIfCancellationRequested(); parent.InsertBefore(c, e); }
        e.Remove();
    }

    private static void Rename(IElement e, string tag, CancellationToken within)
    {
        var n = e.Owner!.CreateElement(tag);
        while (e.FirstChild is { } c) { within.ThrowIfCancellationRequested(); n.AppendChild(c); }
        e.Replace(n);
    }

    private static string Clean(string s) => Regex.Replace(System.Net.WebUtility.HtmlDecode(s), @"\s+", " ").Trim();
}
