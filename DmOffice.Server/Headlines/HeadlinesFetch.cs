using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace DmOffice.Headlines;

/// <summary>Eine Schlagzeile aus einem Feed.</summary>
public sealed record HlItem(string Title, string Link, DateTime? At, string? Summary, string? Image = null
    , string? Category = null // [feature:headviews]
    );

/// <summary>Ein gelesener Feed: Name aus dem Feed selbst und seine Schlagzeilen.</summary>
public sealed record HlFeed(string? Title, List<HlItem> Items);

/// <summary>
/// Abruf für die Schlagzeilen (Kennung headlines): Feeds und Seiten nur von öffentlichen Adressen (kein Heimnetz, nicht der Server
/// selbst) - geprüft bei jeder Verbindung, auch nach Weiterleitungen und gegen DNS-Rebinding, wie beim Rezept-Import.
/// </summary>
public static class HeadlinesFetch
{
    public const long MaxFeed = 4 * 1024 * 1024, MaxPage = 5 * 1024 * 1024, MaxImage = 8 * 1024 * 1024;
    private static readonly TimeSpan CacheFor = TimeSpan.FromMinutes(10);
    private static readonly ConcurrentDictionary<string, (DateTime At, HlFeed Feed)> Cache = new();
    /// <summary>Höchstens so viele Feeds im Zwischenspeicher (alle Benutzer zusammen).</summary>
    internal const int MaxCached = 500;
    /// <summary>Gesamtzeit eines Abrufs einschließlich Inhalt (HttpClient.Timeout endet mit den Kopfzeilen).</summary>
    private static readonly TimeSpan Total = TimeSpan.FromSeconds(30);
    /// <summary>Grenze für reguläre Ausdrücke auf fremden Inhalten (manche Muster wachsen quadratisch mit der Länge).</summary>
    internal static readonly TimeSpan RxTimeout = TimeSpan.FromSeconds(1);

    private static readonly HttpClient Http = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = true, MaxAutomaticRedirections = 5, AutomaticDecompression = DecompressionMethods.All, UseCookies = false,
        ConnectCallback = async (ctx, ct) =>
        {
            var addrs = await Dns.GetHostAddressesAsync(ctx.DnsEndPoint.Host, ct);
            var ip = addrs.FirstOrDefault(DmOffice.Notes.RecipeImport.IsPublic) ?? throw new HttpRequestException(Blocked);
            var socket = new Socket(ip.AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
            try { await socket.ConnectAsync(new IPEndPoint(ip, ctx.DnsEndPoint.Port), ct); return new NetworkStream(socket, ownsSocket: true); }
            catch { socket.Dispose(); throw; }
        },
    }) { Timeout = TimeSpan.FromSeconds(20) };

    static HeadlinesFetch()
    {
        // Manche Seiten liefern Programmen ohne Browserkennung nur eine Fehlerseite
        Http.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (compatible; dmOffice-Schlagzeilen/1.0)");
        Http.DefaultRequestHeaders.AcceptLanguage.ParseAdd("de-DE,de;q=0.9,en;q=0.5");
    }

    /// <summary>Adresse prüfen: nur http/https; ohne Angabe gilt https.</summary>
    public static Uri ParseUrl(string? url)
    {
        var s = (url ?? "").Trim();
        if (s.Length > 0 && !s.Contains("://")) s = "https://" + s;
        if (!Uri.TryCreate(s, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https") || string.IsNullOrEmpty(uri.Host))
            throw new ArgumentException("Bitte eine Adresse mit http:// oder https:// angeben.");
        return uri;
    }

    /// <summary>Verständlicher Grund, warum eine Quelle nicht lesbar ist (statt der Meldung des Netzwerks).</summary>
    public static string Explain(Exception e) => e switch
    {
        TaskCanceledException => "Die Quelle antwortet nicht.",
        HttpRequestException h when (h.InnerException ?? h).Message.StartsWith(Blocked) => Blocked,
        HttpRequestException => "Die Quelle ist nicht erreichbar.",
        _ => e.Message,
    };

    private const string Blocked = "Diese Adresse ist nicht erlaubt.";

    /// <summary>
    /// Inhalt holen (Größe begrenzt); gibt Daten, Inhaltstyp und die endgültige Adresse nach Weiterleitungen zurück.
    /// head: nur den Anfang bis <paramref name="max"/> lesen statt bei Überlänge abzubrechen (Kopf einer Seite).
    /// </summary>
    public static async Task<(byte[] Data, string? Type, Uri Final)> GetAsync(Uri uri, long max, CancellationToken ct, string? accept = null, bool head = false)
    {
        // Gesamtzeit auch für den Inhalt: ein tröpfelnder Server hielte sonst einen der Abrufplätze beliebig lange fest
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(Total);
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, uri);
            if (accept != null) req.Headers.Accept.ParseAdd(accept);
            using var res = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cts.Token);
            if (!res.IsSuccessStatusCode) throw new InvalidOperationException($"Die Adresse ist nicht abrufbar, Statuscode: {(int)res.StatusCode}");
            if (!head && res.Content.Headers.ContentLength > max) throw new InvalidOperationException("Der Inhalt ist zu groß.");
            await using var s = await res.Content.ReadAsStreamAsync(cts.Token);
            using var ms = new MemoryStream();
            var buf = new byte[81920];
            int n;
            while ((n = await s.ReadAsync(buf, cts.Token)) > 0)
            {
                ms.Write(buf, 0, n);
                if (head && ms.Length >= max) break;
                if (ms.Length > max) throw new InvalidOperationException("Der Inhalt ist zu groß.");
            }
            return (ms.ToArray(), res.Content.Headers.ContentType?.ToString(), res.RequestMessage?.RequestUri ?? uri);
        }
        catch (OperationCanceledException e) when (e is not TaskCanceledException && !ct.IsCancellationRequested)
        {
            throw new TaskCanceledException("Die Quelle antwortet nicht.", e);
        }
    }

    /// <summary>Text mit der angegebenen Zeichenkodierung (Inhaltstyp, XML-Kopf oder meta charset; sonst UTF-8).</summary>
    public static string Decode(byte[] data, string? contentType)
    {
        var cs = contentType != null && Regex.Match(contentType, @"charset\s*=\s*""?([\w-]+)", RegexOptions.IgnoreCase) is { Success: true } m ? m.Groups[1].Value : null;
        if (cs == null)
        {
            var head = Encoding.ASCII.GetString(data, 0, Math.Min(data.Length, 2048));
            if (Regex.Match(head, @"(?:encoding|charset)\s*=\s*[""']?([\w-]+)", RegexOptions.IgnoreCase) is { Success: true } x) cs = x.Groups[1].Value;
        }
        try { if (cs != null) return Encoding.GetEncoding(cs).GetString(data).TrimStart('﻿'); }
        catch (ArgumentException) { }
        return Encoding.UTF8.GetString(data).TrimStart('﻿');
    }

    /// <summary>Feed lesen (10 Minuten zwischengespeichert). fresh = Zwischenspeicher übergehen.</summary>
    public static async Task<HlFeed> FeedAsync(string url, bool fresh, CancellationToken ct)
    {
        if (!fresh && Cache.TryGetValue(url, out var c) && DateTime.UtcNow - c.At < CacheFor) return c.Feed;
        var (data, type, _) = await GetAsync(ParseUrl(url), MaxFeed, ct, "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5");
        var feed = Parse(Decode(data, type)) ?? throw new InvalidOperationException("Unter dieser Adresse liegt kein RSS- oder Atom-Feed.");
        Remember(url, feed);
        return feed;
    }

    internal static void Remember(string url, HlFeed feed)
    {
        Cache[url] = (DateTime.UtcNow, feed);
        if (Cache.Count <= MaxCached) return;
        foreach (var k in Cache.Where(kv => DateTime.UtcNow - kv.Value.At > CacheFor).Select(kv => kv.Key).ToList()) Cache.TryRemove(k, out _);
        // Alles noch frisch: die ältesten Einträge weichen, damit der Speicher nicht mit jeder neuen Adresse wächst
        if (Cache.Count > MaxCached)
            foreach (var k in Cache.OrderBy(kv => kv.Value.At).Take(Cache.Count - MaxCached).Select(kv => kv.Key).ToList()) Cache.TryRemove(k, out _);
    }

    internal static int CachedCount => Cache.Count;

    /// <summary>
    /// Feed zu einer Adresse finden: ist die Adresse selbst ein Feed, diese; bei einer Webseite der dort angegebene Feed
    /// (&lt;link rel="alternate" type="application/rss+xml"&gt;). Gibt die Feed-Adresse und den gelesenen Feed zurück.
    /// </summary>
    public static async Task<(string Url, HlFeed Feed)> DiscoverAsync(string url, CancellationToken ct)
    {
        var uri = ParseUrl(url);
        var (data, type, final) = await GetAsync(uri, MaxPage, ct);
        var text = Decode(data, type);
        if (Parse(text) is { } feed) { Remember(uri.AbsoluteUri, feed); return (uri.AbsoluteUri, feed); }
        foreach (var link in FeedLinks(text, final).Take(3))
        {
            try { return (link, await FeedAsync(link, true, ct)); }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException or InvalidOperationException or ArgumentException) { }
        }
        throw new InvalidOperationException("Unter dieser Adresse liegt kein RSS- oder Atom-Feed.");
    }

    /// <summary>Feed-Adressen, die eine Webseite in ihrem Kopf angibt.</summary>
    internal static List<string> FeedLinks(string html, Uri page)
    {
        var list = new List<string>();
        try
        {
            foreach (Match m in Regex.Matches(html, @"<link\b[^>]*>", RegexOptions.IgnoreCase, RxTimeout))
            {
                var tag = m.Value;
                string? Attr(string name) => Regex.Match(tag, @"\b" + name + @"\s*=\s*(?:""([^""]*)""|'([^']*)'|([^\s>]+))", RegexOptions.IgnoreCase, RxTimeout) is { Success: true } a
                    ? WebUtility.HtmlDecode(a.Groups[1].Success ? a.Groups[1].Value : a.Groups[2].Success ? a.Groups[2].Value : a.Groups[3].Value) : null;
                if (!(Attr("rel") ?? "").Contains("alternate", StringComparison.OrdinalIgnoreCase)) continue;
                if (Attr("type") is not { } t || !Regex.IsMatch(t, @"application/(rss|atom)\+xml", RegexOptions.IgnoreCase)) continue;
                if (Attr("href") is { } href && Uri.TryCreate(page, href, out var abs) && abs.Scheme is "http" or "https" && !list.Contains(abs.AbsoluteUri))
                    list.Add(abs.AbsoluteUri);
            }
        }
        catch (RegexMatchTimeoutException) { } // präparierte Seite: was bis dahin gefunden ist, gilt
        return list;
    }

    /// <summary>RSS (item) oder Atom (entry) lesen; null, wenn der Text kein Feed ist. Ohne DTD und externe Verweise.</summary>
    internal static HlFeed? Parse(string xml)
    {
        XDocument doc;
        try
        {
            var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Ignore, XmlResolver = null, MaxCharactersFromEntities = 1024, MaxCharactersInDocument = 20_000_000 };
            doc = DmOffice.Core.XmlDepth.Load(xml.TrimStart(), settings);
        }
        catch (XmlException) { return null; }
        try { return Read(doc); }
        catch (RegexMatchTimeoutException) { return null; } // präparierter Inhalt: gilt als kein lesbarer Feed
    }

    private static HlFeed? Read(XDocument doc)
    {
        var root = doc.Root;
        if (root == null || root.Name.LocalName is not ("rss" or "feed" or "RDF")) return null;
        string? Text(XElement e, string local) => e.Elements().FirstOrDefault(x => x.Name.LocalName == local)?.Value;
        DateTime? When(string? s)
        {
            if (string.IsNullOrWhiteSpace(s)) return null;
            s = s.Trim();
            if (DateTimeOffset.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var o)) return o.UtcDateTime;
            // RFC 822 mit Zonennamen (GMT, CEST …): Zone weglassen
            var t = Regex.Replace(s, @"\s+[A-Z]{2,5}$", "", RegexOptions.None, RxTimeout);
            return DateTime.TryParse(t, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var d) ? d : null;
        }
        var channel = root.Elements().FirstOrDefault(x => x.Name.LocalName == "channel") ?? root;
        var title = Clean(Text(channel, "title"));
        var items = new List<HlItem>();
        foreach (var e in root.Descendants().Where(x => x.Name.LocalName is "item" or "entry"))
        {
            var t = Clean(Text(e, "title"));
            var link = e.Name.LocalName == "item"
                ? (Text(e, "link")?.Trim() is { Length: > 0 } l ? l : e.Elements().FirstOrDefault(x => x.Name.LocalName == "guid" && (string?)x.Attribute("isPermaLink") != "false")?.Value.Trim())
                : (e.Elements().Where(x => x.Name.LocalName == "link").FirstOrDefault(x => (string?)x.Attribute("rel") is null or "alternate")
                   ?? e.Elements().FirstOrDefault(x => x.Name.LocalName == "link"))?.Attribute("href")?.Value;
            if (string.IsNullOrEmpty(t) || link == null || !Uri.TryCreate(link.Trim(), UriKind.Absolute, out var lu) || lu.Scheme is not ("http" or "https")) continue;
            var summary = Clean(Text(e, "description") ?? Text(e, "summary") ?? Text(e, "content"));
            if (summary.Length > 300) summary = summary[..297].TrimEnd() + "…";
            items.Add(new HlItem(t, lu.AbsoluteUri, When(Text(e, "pubDate") ?? Text(e, "published") ?? Text(e, "updated") ?? Text(e, "date")),
                summary.Length > 0 && summary != t ? summary : null, ImageOf(e, lu)
                , CategoryOf(e) // [feature:headviews]
                ));
            if (items.Count >= 300) break;
        }
        return new HlFeed(title.Length > 0 ? title : null, items);
    }

    // [feature:headviews]
    /// <summary>
    /// Rubrik eines Eintrags für die Ansicht „Nach Themen“: die erste Kategorie (RSS &lt;category&gt;, Atom category mit label oder
    /// term, dc:subject). Adressen und überlange Angaben zählen nicht als Rubrik.
    /// </summary>
    internal static string? CategoryOf(XElement item)
    {
        foreach (var el in item.Elements().Where(x => x.Name.LocalName is "category" or "subject"))
        {
            var c = Clean((string?)el.Attribute("label") ?? (el.Value.Trim().Length > 0 ? el.Value : (string?)el.Attribute("term")));
            if (c.Length is > 0 and <= 40 && !c.Contains("://")) return c;
        }
        return null;
    }
    // [/feature:headviews]

    private static readonly Regex Img = new(@"<img\b[^>]*?\ssrc\s*=\s*[""']([^""']+)[""']", RegexOptions.IgnoreCase, RxTimeout);

    /// <summary>
    /// Bild eines Eintrags (wie im Watcher): media:thumbnail, media:content oder enclosure mit Bildtyp, sonst das erste &lt;img&gt;
    /// in Anriss oder Inhalt. Nur http(s); relative Angaben bezogen auf den Artikel.
    /// </summary>
    internal static string? ImageOf(XElement item, Uri link)
    {
        string? Abs(string? u) => !string.IsNullOrWhiteSpace(u) && Uri.TryCreate(link, WebUtility.HtmlDecode(u.Trim()), out var a) && a.Scheme is "http" or "https" ? a.AbsoluteUri : null;
        foreach (var el in item.Descendants())
        {
            var name = el.Name.LocalName;
            var url = (string?)el.Attribute("url") ?? (name == "link" && (string?)el.Attribute("rel") == "enclosure" ? (string?)el.Attribute("href") : null) ?? "";
            var type = (string?)el.Attribute("type") ?? (string?)el.Attribute("medium") ?? "";
            if (name == "thumbnail" && Abs(url) is { } th) return th;
            if (name is "content" or "enclosure" or "link" && url.Length > 0 && (type.StartsWith("image") || Regex.IsMatch(url, @"\.(jpe?g|png|webp|gif|avif)(\?|$)", RegexOptions.IgnoreCase))
                && Abs(url) is { } c) return c;
        }
        foreach (var el in item.Elements())
            if (Img.Match(el.Value) is { Success: true } m && Abs(m.Groups[1].Value) is { } i && !i.Contains("feeds.feedburner.com") && !Regex.IsMatch(i, @"[?&](w|width)=1\b")) return i;
        return null;
    }

    /// <summary>Aufmacherbild einer Seite (og:image, twitter:image) aus ihrem Kopf.</summary>
    internal static string? LeadImage(string html, Uri page)
    {
        try
        {
            foreach (Match m in Regex.Matches(html, @"<meta\b[^>]*>", RegexOptions.IgnoreCase, RxTimeout))
            {
                var tag = m.Value;
                string? Attr(string name) => Regex.Match(tag, @"\b" + name + @"\s*=\s*(?:""([^""]*)""|'([^']*)')", RegexOptions.IgnoreCase, RxTimeout) is { Success: true } a
                    ? WebUtility.HtmlDecode(a.Groups[1].Success ? a.Groups[1].Value : a.Groups[2].Value) : null;
                var key = (Attr("property") ?? Attr("name") ?? "").ToLowerInvariant();
                if (key is not ("og:image" or "og:image:url" or "og:image:secure_url" or "twitter:image" or "twitter:image:src")) continue;
                if (Attr("content") is { Length: > 0 } c && Uri.TryCreate(page, c.Trim(), out var u) && u.Scheme is "http" or "https") return u.AbsoluteUri;
            }
        }
        catch (RegexMatchTimeoutException) { } // präparierte Seite: kein Aufmacherbild
        return null;
    }

    private static string Clean(string? s) =>
        s == null ? "" : Regex.Replace(WebUtility.HtmlDecode(Regex.Replace(s, "<[^>]+>", " ", RegexOptions.None, RxTimeout)), @"\s+", " ", RegexOptions.None, RxTimeout).Trim();
}
