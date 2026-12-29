using DmOffice.Core;

namespace DmOffice.Headlines;

/// <summary>
/// /api/headlines (Kennung headlines, 2.3): RSS- und Atom-Feeds je Benutzer abonnieren, Schlagzeilen gesammelt lesen und Artikel in
/// einer bereinigten Leseansicht öffnen. Alle Abrufe laufen über den Server (nur öffentliche Adressen). Die Quellen liegen in den
/// Benutzereinstellungen ("headlines"); die Schnittstelle dient Web und App.
/// </summary>
public static class HeadlinesApi
{
    public const string Key = "headlines";
    public const int MaxSources = 100;

    public sealed class HlSource
    {
        public string Id { get; set; } = "";
        public string Url { get; set; } = "";
        public string Name { get; set; } = "";
        /// <summary>Stichwörter nur für diese Quelle: mindestens eines muss vorkommen (leer: alle) bzw. keines darf vorkommen.</summary>
        public List<string> Include { get; set; } = [];
        public List<string> Exclude { get; set; } = [];
    }

    public sealed class HlSettings
    {
        public List<HlSource> Sources { get; set; } = [];
        /// <summary>Werbefilter in der Leseansicht (Filterlisten des GateKeepers)</summary>
        public bool AdBlock { get; set; }
        /// <summary>Stichwörter für alle Quellen: mindestens eines muss vorkommen (leer: alle) bzw. keines darf vorkommen.</summary>
        public List<string> Include { get; set; } = [];
        public List<string> Exclude { get; set; } = [];
    }

    /// <summary>Gelesene Artikel (Kurzwert der Adresse), älteste zuerst; eigener Schlüssel, damit die Quellen klein bleiben.</summary>
    public sealed class HlRead
    {
        public List<string> Links { get; set; } = [];
    }

    public const string ReadKey = "headlines.read";
    public const int MaxRead = 5000;

    /// <summary>Vorschlag für eine Quelle; Lang: Sprache der Oberfläche, in der er angeboten wird (de, en).</summary>
    public sealed record HlPreset(string Id, string Name, string Url, string Lang);

    /// <summary>Deutsche Vorschläge wie im Pukki-Briefing, dazu englischsprachige öffentliche Feeds.</summary>
    public static readonly HlPreset[] Presets =
    [
        .. DmOffice.Chat.PukkiBriefing.Presets.Select(p => new HlPreset(p.Id, p.Name, p.Url, "de")),
        new("bbc", "BBC News", "https://feeds.bbci.co.uk/news/rss.xml", "en"),
        new("guardian", "The Guardian", "https://www.theguardian.com/uk/rss", "en"),
        new("sky", "Sky News", "https://feeds.skynews.com/feeds/rss/home.xml", "en"),
        new("npr", "NPR", "https://feeds.npr.org/1001/rss.xml", "en"),
        new("aljazeera", "Al Jazeera", "https://www.aljazeera.com/xml/rss/all.xml", "en"),
        new("dw-en", "DW", "https://rss.dw.com/rdf/rss-en-all", "en"),
        new("ars", "Ars Technica", "https://feeds.arstechnica.com/arstechnica/index", "en"),
        new("register", "The Register", "https://www.theregister.com/headlines.atom", "en"),
        new("google-en", "Google News", "https://news.google.com/rss?hl=en-GB&gl=GB&ceid=GB:en", "en"),
    ];

    public record SourceBody(string? Url, string? Preset, string? Name);
    public record SeenBody(List<string>? Links, bool? Read);
    public record RenameBody(string? Name, List<string>? Include = null, List<string>? Exclude = null);
    public record SettingsBody(bool? AdBlock, List<string>? Include = null, List<string>? Exclude = null);
    public record FitItem(string? Link, string? Title, string? Summary, string? Source);
    public record FitBody(List<FitItem>? Items, int Fit);

    private static readonly object Lock = new();
    // 1×1 durchsichtiges GIF für Schlagzeilen ohne Bild
    private static readonly byte[] NoImage = Convert.FromBase64String("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7");

    internal static HlSettings Of(UserDb db) => db.GetJson<HlSettings>(Key);

    /// <summary>Kurzwert einer Artikeladresse für die Liste der gelesenen Artikel.</summary>
    internal static string Mark(string link) => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(link)), 0, 8);

    /// <summary>Artikel als gelesen oder ungelesen markieren; die ältesten fallen über <see cref="MaxRead"/> heraus.</summary>
    internal static void SetRead(UserDb db, IEnumerable<string> links, bool read)
    {
        lock (Lock)
        {
            var r = db.GetJson<HlRead>(ReadKey);
            var marks = links.Where(l => !string.IsNullOrWhiteSpace(l)).Select(Mark).Distinct().ToList();
            r.Links.RemoveAll(marks.Contains);
            if (read) r.Links.AddRange(marks);
            if (r.Links.Count > MaxRead) r.Links.RemoveRange(0, r.Links.Count - MaxRead);
            db.SetJson(ReadKey, r);
        }
    }

    /// <summary>Ist der Werbefilter verfügbar? GateKeeper eingeschaltet und Filterlisten geladen.</summary>
    private static DmOffice.GateKeeper.GateKeeperLists? Lists(HttpContext http) =>
        Features.On(Features.GateKeeper) && http.RequestServices.GetService<DmOffice.GateKeeper.GateKeeperLists>() is { } l && l.Current.Count > 0 ? l : null;

    private static Func<Uri, bool>? Filter(HttpContext http, HlSettings s)
    {
        if (!s.AdBlock || Lists(http) is not { } lists) return null;
        var rules = http.RequestServices.GetRequiredService<DmOffice.GateKeeper.GateKeeperStore>().RulesOf(http.Space().User.Id);
        return u => DmOffice.GateKeeper.GateKeeperFilter.Check(u.Host, lists.Current, rules.Allow, rules.Block).Blocked;
    }

    private static object View(HttpContext http, HlSettings s) => new
    {
        sources = s.Sources,
        adBlock = s.AdBlock,
        include = s.Include,
        exclude = s.Exclude,
        adBlockAvailable = Lists(http) != null,
        presets = Presets.Where(p => s.Sources.All(x => x.Url != p.Url)).Select(p => new { p.Id, p.Name, p.Url, p.Lang }),
    };

    public static void Map(WebApplication app)
    {
        var api = app.MapGroup("/api/headlines").RequireAuthorization();

        api.MapGet("", (HttpContext http) => Results.Ok(View(http, Of(http.Space().Db))));

        // Quelle hinzufügen: Vorschlag oder Adresse (Feed oder Webseite mit Feed); wird dabei einmal gelesen
        api.MapPost("/sources", async (SourceBody body, HttpContext http, CancellationToken ct) =>
        {
            var db = http.Space().Db;
            string url; string? name = body.Name?.Trim();
            if (body.Preset is { Length: > 0 } pid)
            {
                var p = Presets.FirstOrDefault(x => x.Id == pid) ?? throw new ArgumentException("Diesen Vorschlag gibt es nicht.");
                url = p.Url; name = string.IsNullOrEmpty(name) ? p.Name : name;
            }
            else
            {
                (string, HlFeed) r;
                try { r = await HeadlinesFetch.DiscoverAsync(body.Url ?? "", ct); }
                catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
                { throw new ArgumentException(HeadlinesFetch.Explain(e)); }
                var (found, feed) = r;
                url = found;
                if (string.IsNullOrEmpty(name)) name = feed.Title ?? new Uri(found).Host;
            }
            lock (Lock)
            {
                var s = Of(db);
                if (s.Sources.Any(x => x.Url == url)) throw new ArgumentException("Diese Quelle ist schon abonniert.");
                if (s.Sources.Count >= MaxSources) throw new ArgumentException($"Es lassen sich höchstens {MaxSources} Quellen abonnieren.");
                var src = new HlSource { Id = Guid.NewGuid().ToString("N")[..12], Url = url, Name = Trim(name!) };
                s.Sources.Add(src);
                db.SetJson(Key, s);
                return Results.Ok(src);
            }
        });

        api.MapPatch("/sources/{id}", (string id, RenameBody body, HttpContext http) =>
        {
            var db = http.Space().Db;
            lock (Lock)
            {
                var s = Of(db);
                var src = s.Sources.FirstOrDefault(x => x.Id == id);
                if (src == null) return Results.NotFound();
                if (body.Name != null)
                {
                    if (string.IsNullOrWhiteSpace(body.Name)) throw new ArgumentException("Bitte einen Namen angeben.");
                    src.Name = Trim(body.Name);
                }
                if (body.Include != null) src.Include = HeadlinesFit.CleanWords(body.Include);
                if (body.Exclude != null) src.Exclude = HeadlinesFit.CleanWords(body.Exclude);
                db.SetJson(Key, s);
                return Results.Ok(src);
            }
        });

        api.MapDelete("/sources/{id}", (string id, HttpContext http) =>
        {
            var db = http.Space().Db;
            lock (Lock)
            {
                var s = Of(db);
                if (s.Sources.RemoveAll(x => x.Id == id) == 0) return Results.NotFound();
                db.SetJson(Key, s);
                return Results.NoContent();
            }
        });

        // Reihenfolge der Quellen (Kennungen in der neuen Reihenfolge)
        api.MapPut("/sources/order", (List<string> ids, HttpContext http) =>
        {
            var db = http.Space().Db;
            lock (Lock)
            {
                var s = Of(db);
                s.Sources = s.Sources.OrderBy(x => ids.IndexOf(x.Id) is var i && i < 0 ? int.MaxValue : i).ToList();
                db.SetJson(Key, s);
                return Results.Ok(s.Sources);
            }
        });

        // Gelesen/ungelesen (Web und App gleich): geöffnete Artikel erscheinen in der Liste in normaler Schrift
        api.MapPost("/seen", (SeenBody body, HttpContext http) =>
        {
            if (body.Links is not { Count: > 0 } links) return Results.NoContent();
            if (links.Count > 1000) throw new ArgumentException("Zu viele Artikel auf einmal.");
            SetRead(http.Space().Db, links, body.Read ?? true);
            return Results.NoContent();
        });

        // Bewerten: passt (1), passt nicht (-1), Bewertung entfernen (0); Titel, Anriss und Quelle bleiben zum Lernen
        api.MapPost("/fit", (FitBody body, HttpContext http) =>
        {
            if (body.Items is not { Count: > 0 } list) return Results.NoContent();
            if (list.Count > 1000) throw new ArgumentException("Zu viele Artikel auf einmal.");
            HeadlinesFit.Rate(http.Space().Db, list.Where(i => !string.IsNullOrWhiteSpace(i.Link))
                .Select(i => new HeadlinesFit.HlRating { Mark = Mark(i.Link!), Title = i.Title ?? "", Summary = i.Summary, Source = i.Source ?? "" }), body.Fit);
            return Results.NoContent();
        });

        // Mini-Vorschaubild für die Liste: Bild aus dem Feed (i) oder Aufmacherbild der Seite, einmal geholt und gemerkt
        // [feature:headviews]
        // s=l: größeres Bild für die Ansichten Kacheln, Große Zeilen und Nach Themen
        api.MapGet("/thumb", async (HttpContext http, string u, string? i, string? s, CancellationToken ct) =>
        // [feature:headviews:else]
        // api.MapGet("/thumb", async (HttpContext http, string u, string? i, CancellationToken ct) =>
        // [/feature:headviews]
        {
            HeadlinesFetch.ParseUrl(u);
            var data = await HeadlinesThumbs.GetAsync(http.Space().Db, u, i, Filter(http, Of(http.Space().Db)), ct
                , large: s == "l" // [feature:headviews]
                );
            http.Response.Headers.XContentTypeOptions = "nosniff";
            // Ohne Bild ein leeres, durchsichtiges Bild statt 404, damit die Browser-Konsole nicht je Zeile einen Fehler meldet
            if (data == null)
            {
                http.Response.Headers.CacheControl = "private, max-age=3600";
                return Results.File(NoImage, "image/gif");
            }
            http.Response.Headers.CacheControl = "private, max-age=604800";
            return Results.File(data, "image/webp");
        });

        api.MapPut("/settings", (SettingsBody body, HttpContext http) =>
        {
            var db = http.Space().Db;
            lock (Lock)
            {
                var s = Of(db);
                if (body.AdBlock is { } a) s.AdBlock = a;
                if (body.Include != null) s.Include = HeadlinesFit.CleanWords(body.Include);
                if (body.Exclude != null) s.Exclude = HeadlinesFit.CleanWords(body.Exclude);
                db.SetJson(Key, s);
                return Results.Ok(View(http, s));
            }
        });

        // Schlagzeilen aller (oder einer) Quelle, neueste zuerst; Quellen, die nicht gehen, stehen in errors
        api.MapGet("/items", async (HttpContext http, string? source, string? q, bool? refresh, CancellationToken ct) =>
        {
            var s = Of(http.Space().Db);
            var read = http.Space().Db.GetJson<HlRead>(ReadKey).Links.ToHashSet();
            var sources = s.Sources.Where(x => source == null || x.Id == source).ToList();
            var errors = new List<object>();
            var results = await Task.WhenAll(sources.Select(async src =>
            {
                try { return (src, (await HeadlinesFetch.FeedAsync(src.Url, refresh == true, ct)).Items, (string?)null); }
                catch (Exception e) when (e is HttpRequestException or TaskCanceledException or InvalidOperationException or ArgumentException)
                { return (src, new List<HlItem>(), HeadlinesFetch.Explain(e)); }
            }));
            foreach (var (src, _, err) in results) if (err != null) errors.Add(new { source = src.Id, error = err });
            var words = (q ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            var seen = new HashSet<string>();
            var ratings = http.Space().Db.GetJson<HeadlinesFit.HlRatings>(HeadlinesFit.Key).Items;
            var fits = ratings.GroupBy(r => r.Mark).ToDictionary(g => g.Key, g => g.Last().Fit);
            var learner = HeadlinesFit.Learner.Train(ratings, s.Include.Concat(s.Sources.SelectMany(x => x.Include)));
            var items = results
                .SelectMany(r => r.Item2.Select(i => (r.src, i)))
                .Where(x => words.All(w => x.i.Title.Contains(w, StringComparison.OrdinalIgnoreCase) || (x.i.Summary?.Contains(w, StringComparison.OrdinalIgnoreCase) ?? false)))
                .OrderByDescending(x => x.i.At ?? DateTime.MinValue)
                .Where(x => seen.Add(x.i.Link))
                .Take(1000)
                .Select(x =>
                {
                    var mark = Mark(x.i.Link);
                    var fit = fits.GetValueOrDefault(mark);
                    var guess = fit == 0 ? learner.Predict(x.i.Title, x.i.Summary, x.src.Id) : null;
                    var blocked = HeadlinesFit.Blocked(x.i.Title + "\n" + x.i.Summary, s.Include, s.Exclude, x.src.Include, x.src.Exclude);
                    // Aussortiert: Stichwörter, selbst als unpassend bewertet oder klar unpassend geschätzt
                    var hidden = blocked is { } b ? new { kind = b.Kind, word = b.Word }
                        : fit < 0 ? new { kind = "rated", word = (string?)null }
                        : guess is { P: < HeadlinesFit.HideBelow } ? new { kind = "guess", word = (string?)null } : null;
                    return new
                    {
                        title = x.i.Title, link = x.i.Link, at = x.i.At, summary = x.i.Summary, source = x.src.Id, sourceName = x.src.Name,
                        read = read.Contains(mark), image = x.i.Image, fit, guess = guess?.P, pro = guess?.Pro, contra = guess?.Contra, hidden,
                        category = x.i.Category, // [feature:headviews]
                    };
                })
                .ToList();
            return Results.Ok(new { items, errors, learn = new { positive = learner.Positive, negative = learner.Negative, ready = learner.Ready } });
        });

        // Leseansicht eines Artikels
        api.MapGet("/read", async (HttpContext http, string u, CancellationToken ct) =>
        {
            var uri = HeadlinesFetch.ParseUrl(u);
            var s = Of(http.Space().Db);
            var (data, type, final) = await HeadlinesFetch.GetAsync(uri, HeadlinesFetch.MaxPage, ct, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5");
            if (type != null && !type.Contains("html", StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Diese Adresse ist keine Webseite und lässt sich nur im Original öffnen.");
            var page = HeadlinesReader.Build(HeadlinesFetch.Decode(data, type), final, ImageUrl, Filter(http, s), ct);
            return Results.Ok(page);
        });

        // Bilder der Leseansicht über den Server: nur echte Bilder (ohne SVG), höchstens 8 MB
        api.MapGet("/image", async (HttpContext http, string u, CancellationToken ct) =>
        {
            var uri = HeadlinesFetch.ParseUrl(u);
            if (Filter(http, Of(http.Space().Db)) is { } blocked && blocked(uri)) return Results.NotFound();
            try
            {
                var (data, type, _) = await HeadlinesFetch.GetAsync(uri, HeadlinesFetch.MaxImage, ct, "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8");
                var mime = (type ?? "").Split(';')[0].Trim().ToLowerInvariant();
                if (!mime.StartsWith("image/") || mime.Contains("svg")) return Results.NotFound();
                http.Response.Headers.CacheControl = "private, max-age=86400";
                http.Response.Headers.XContentTypeOptions = "nosniff";
                http.Response.Headers.ContentSecurityPolicy = "default-src 'none'; sandbox";
                return Results.File(data, mime);
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException or InvalidOperationException) { return Results.NotFound(); }
        });
    }

    internal static string ImageUrl(string url) => "/api/headlines/image?u=" + Uri.EscapeDataString(url);

    private static string Trim(string s) { s = s.Trim(); return s.Length > 120 ? s[..120] : s; }
}
