using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice.Gallery;

/// <summary>
/// Zeitleiste der Galerie in Monatsabschnitten wie bei Immich (docs/galerie-zeitleiste-konzept.md): statt aller Fotos auf
/// einmal erst nur die Monate mit Anzahl, dann die Fotos der Monate, die gerade im Bild sind. Quellen wie bisher: eigene
/// Ablage samt der mit mir geteilten Ordner (ohne ausgeschlossene Ordner) und die Galerie-Ordner. Je Benutzer liegt ein
/// Index im Speicher, neu gebaut, wenn sich etwas ändert (Änderungszähler per Trigger, nicht öfter als alle
/// <see cref="Grace"/>); Filter, Sortierung und Stapel rechnet der Server darauf in Millisekunden.
/// </summary>
public static class GalleryTimeline
{
    /// <summary>Ein Foto oder Video, wie die Galerie es zeigt. Id ist der Pfad in der Galerie (eigene Ablage oder „ext:…“).</summary>
    public sealed record Entry(string Id, string Name, long Size, string? Mime, long Modified, string Etag, long FileId, FileMeta.Row? Meta, string? Description,
        bool Favorite = false, bool Link = false, bool People = false, string? Owner = null, bool? CanWrite = null, bool ShowOnly = false, List<Entry>? Stack = null, bool Dupe = false,
        bool Unread = false,
        // [feature:gallerynav]
        long Added = 0, bool Edited = false
        // [/feature:gallerynav]
        )
    {
        /// <summary>Aufnahmezeit, sonst Änderungszeit (ms, UTC) - danach sortiert und gruppiert die Galerie.</summary>
        public long Taken => Meta?.Taken ?? Modified;
        public string Ext => Name.LastIndexOf('.') is > 0 and var d ? Name[d..].ToLowerInvariant() : "";
    }

    /// <summary>
    /// Abfrage einer Ansicht: Sortierung, Richtung, JPG+RAW stapeln, nur eine Dateiendung, Filterleiste (wie Smart-Alben),
    /// Gruppe: „source“ = erst nach Quelle (eigene Ablage, je Galerie-Ordner, je Person mit geteilten Ordnern), darin nach Datum.
    /// </summary>
    public sealed record Query(string Sort, bool Desc, bool Stack, string Ext, string? Filter, string Group = ""
        , string Nav = "" // [feature:gallerynav]
        , bool RawFirst = false // [feature:rawfront]
        );

    public sealed class Bucket(string key, List<Entry> items, string hash, string? label = null)
    {
        public string Key { get; } = key;
        /// <summary>Überschrift bei Gruppierung nach Quelle (Name der Quelle).</summary>
        public string? Label { get; } = label;
        public List<Entry> Items { get; } = items;
        public string Hash { get; } = hash;
        public byte[]? Json;
    }

    public sealed class View
    {
        public required List<Bucket> Buckets { get; init; }
        public required Dictionary<string, Bucket> ByKey { get; init; }
        /// <summary>Alle (nur nach Dateiendung, ohne Filterleiste und Stapel) - für „n von total“.</summary>
        public int Total { get; init; }
        /// <summary>Dateiendungen mit Anzahl über alle Fotos (für die Auswahl „Alle Formate“).</summary>
        public required Dictionary<string, int> Types { get; init; }
        public required List<Entry> Shown { get; init; }
        public byte[]? BucketsJson;
        public byte[]? AllJson;
    }

    private sealed class Index(string tag, DateTime at, List<Entry> items, Dictionary<string, string>? sources = null, Dictionary<string, string>? hashes = null)
    {
        /// <summary>Prüfsummen der Bilddaten möglicher Doppelter (Id → Prüfsumme), siehe <see cref="GalleryDupes"/>.</summary>
        public Dictionary<string, string> Hashes { get; } = hashes ?? [];
        public string Tag { get; } = tag;
        /// <summary>Galerie-Ordner: Kennung → Name für die Gruppierung nach Quelle.</summary>
        public Dictionary<string, string> Sources { get; } = sources ?? [];
        public DateTime At { get; } = at;
        public List<Entry> Items { get; } = items;
        public ConcurrentDictionary<Query, View> Views { get; } = new();
        public ConcurrentDictionary<string, object> Facets { get; } = new();
    }

    private static readonly ConcurrentDictionary<string, Index> Cache = new();
    private static readonly ConcurrentDictionary<string, SemaphoreSlim> Locks = new();
    /// <summary>So lange gilt ein älterer Stand weiter, während eingelesen wird (sonst baute jeder Abruf neu). Tests: 0.</summary>
    public static TimeSpan Grace { get; set; } = TimeSpan.FromSeconds(15);
    /// <summary>Seiten bei Sortierung nach Name oder Größe (dann gibt es keine Monate).</summary>
    public const int PageSize = 500;

    private static readonly HashSet<string> RawExt = new(StringComparer.OrdinalIgnoreCase) { ".arw", ".cr2", ".cr3", ".nef", ".nrw", ".orf", ".rw2", ".raf", ".pef", ".dng", ".srw", ".3fr", ".erf" };
    private static readonly string[] LeadExt = [".jpg", ".jpeg", ".heic", ".heif"];

    // ---------------- Änderungszähler der eigenen Ablage ----------------

    private static readonly ConcurrentDictionary<UserDb, bool> Ready = new();

    /// <summary>Zähler für den Stand der eigenen Fotos: jede Änderung an Dateien und Bildangaben zählt hoch (Trigger).</summary>
    public static void Ensure(UserDb db)
    {
        if (Ready.ContainsKey(db)) return;
        FileMeta.Ensure(db);
        db.Exec("CREATE TABLE IF NOT EXISTS gallery_own_ver(id INTEGER PRIMARY KEY CHECK(id = 1), v INTEGER NOT NULL)");
        db.Exec("INSERT OR IGNORE INTO gallery_own_ver(id, v) VALUES(1, 0)");
        const string bump = "BEGIN UPDATE gallery_own_ver SET v = v + 1 WHERE id = 1; END";
        db.Exec($"CREATE TRIGGER IF NOT EXISTS gallery_own_ver_fi AFTER INSERT ON files {bump}");
        db.Exec($"CREATE TRIGGER IF NOT EXISTS gallery_own_ver_fd AFTER DELETE ON files {bump}");
        db.Exec($"CREATE TRIGGER IF NOT EXISTS gallery_own_ver_fu AFTER UPDATE OF path, size, etag, mime, modified ON files {bump}");
        db.Exec($"CREATE TRIGGER IF NOT EXISTS gallery_own_ver_mi AFTER INSERT ON file_meta {bump}");
        db.Exec($"CREATE TRIGGER IF NOT EXISTS gallery_own_ver_md AFTER DELETE ON file_meta {bump}");
        db.Exec($"CREATE TRIGGER IF NOT EXISTS gallery_own_ver_mu AFTER UPDATE ON file_meta {bump}");
        Ready[db] = true;
    }

    private static long OwnVersion(UserDb db) { Ensure(db); return Convert.ToInt64(db.Scalar("SELECT v FROM gallery_own_ver WHERE id = 1") ?? 0L); }

    /// <summary>
    /// Stand aller Quellen als ETag, ohne die Fotos zu lesen: Zähler der eigenen Ablage und der Galerie-Ordner, sichtbare
    /// Galerie-Ordner, ausgeschlossene Ordner, geteilte Ordner (mit dem Zähler ihres Besitzers) und die Kennzeichen der Kacheln.
    /// </summary>
    private static string TagOf(HttpContext http, UserSpace space, ServerConfig config, List<FileMount> mounts)
    {
        var sb = new StringBuilder("t1|").Append(OwnVersion(space.Db)).Append('|');
        var (extTag, sources) = GalleryFolders.VersionOf(space, config);
        // [feature:hhfolder]
        sb.Append(extTag).Append('|').Append(sources).Append('|').AppendJoin('\n', DmOffice.Dav.FilesApi.GalleryExcludes(space)).Append('|');
        // [feature:hhfolder:else]
        // sb.Append(extTag).Append('|').Append(sources).Append('|').AppendJoin('\n', space.Settings.PhotoExcludes).Append('|');
        // [/feature:hhfolder]
        foreach (var m in mounts) sb.Append(m.Share.Id).Append(':').Append(OwnVersion(m.Owner.Db)).Append(m.CanWrite ? 'w' : 'r').Append(m.ShowOnly ? 's' : '-').Append(',');
        sb.Append('|').AppendJoin(',', FileStore.FavoriteIds(space.Db).Order()).Append('|').AppendJoin(',', FileStore.SharedIds(space.Db).Order()).Append('|')
            .AppendJoin(',', People(http, space).Order());
        sb.Append(LensProfiles.ListTag);   // [feature:lenscorr]
        if (Features.On(Features.GalExtFav)) sb.Append("|xf").Append(ExtFavorites.Tag(space.Db)); // [feature:galextfav]
        // dmOffice Desktop: ob die Ablage mitzählt, ändert sich ohne Änderung an einer Datei (etwa nach dem Trennen von dmOffice Cloud)
        return "\"" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sb.ToString())))[..20].ToLowerInvariant() + "\"";
    }


    private static HashSet<long> People(HttpContext http, UserSpace space) =>
        http.RequestServices.GetRequiredService<FolderShareStore>().All().Where(s => s.Owner == space.User.Id).Select(s => s.Folder).ToHashSet();

    // ---------------- Index ----------------

    private static long Ms(DateTime d) => new DateTimeOffset(DateTime.SpecifyKind(d, DateTimeKind.Utc)).ToUnixTimeMilliseconds();

    /// <summary>Alle Fotos und Videos des Benutzers, wie die Galerie sie zeigt (unsortiert).</summary>
    private static List<Entry> Build(HttpContext http, UserSpace space, ServerConfig config, List<FileMount> mounts)
    {
        var list = new List<Entry>();
        // [feature:hhfolder]
        var excluded = DmOffice.Dav.FilesApi.GalleryExcludes(space);
        // [feature:hhfolder:else]
        // var excluded = space.Settings.PhotoExcludes;
        // [/feature:hhfolder]
        var favorites = FileStore.FavoriteIds(space.Db);
        var links = FileStore.SharedIds(space.Db);
        var people = People(http, space);
        // Bereiche wie bei der Suche in der Ablage: die eigene Wurzel und die mit mir geteilten Ordner
        var root = SharedFiles.Resolve(http, "");
        var areas = mounts.Select(m => new FileLoc(m.Owner, m.Dir.Path, m)).ToList();
        if (!root.Virtual) areas.Insert(0, root);
        bool InWithMe(string p) => mounts.Any(m => p == m.Root || p.StartsWith(m.Root + "/", StringComparison.Ordinal));
        foreach (var a in areas)
        {
            var meta = FileMeta.List(a.Db, null).ToDictionary(m => m.Path, StringComparer.Ordinal);
            // Bearbeitete Fotos: Fingerabdruck am Etag (neue Vorschaubilder)
            var edits = DmOffice.Dav.PhotoEdits.Fingerprints(a.Db);
            foreach (var f in FileStore.Search(a.Db, a.Path, "", int.MaxValue, f => !f.IsDir && !a.Protected(f.Path) && !(!a.Shared && InWithMe(f.Path)) && FileKinds.Of(f) is "image" or "video"))
            {
                var shown = a.Show(f);
                if (excluded.Count > 0 && FileKinds.UnderAny(excluded, shown.Path)) continue;
                list.Add(new Entry(shown.Path, f.Name, f.Size, f.Mime, Ms(f.Modified), DmOffice.Dav.PhotoEdits.Tag(f.Etag, edits.GetValueOrDefault(DmOffice.Dav.PhotoEdits.KeyOf(f))), shown.FileId, meta.GetValueOrDefault(f.Path), meta.GetValueOrDefault(f.Path)?.Description,
                    !a.Shared && favorites.Contains(shown.FileId), !a.Shared && links.Contains(shown.FileId), !a.Shared && people.Contains(shown.FileId),
                    a.Mount?.Owner.User.DisplayName, a.Mount?.CanWrite, a.Mount?.ShowOnly == true
                    // [feature:gallerynav]
                    // Hinzugefügt: Zeitpunkt, an dem die Datei in die Ablage kam; bearbeitet: gespeicherte Bildbearbeitung
                    , Added: Ms(f.Created), Edited: edits.ContainsKey(DmOffice.Dav.PhotoEdits.KeyOf(f))
                    // [/feature:gallerynav]
                    )
                    );
            }
        }
        var extEdits = DmOffice.Dav.PhotoEdits.Fingerprints(space.Db);
        var extFav = Features.On(Features.GalExtFav) ? ExtFavorites.All(space.Db) : null; // [feature:galextfav]
        var added = Features.On(Features.GalleryNav) ? GalleryFolders.AddedTimes(space.Db) : null; // [feature:gallerynav]
        // [feature:galexclctx]
        foreach (var e in GalleryFolders.Shown(space, config))
        // [feature:galexclctx:else]
        // foreach (var e in GalleryFolders.List(space, config))
        // [/feature:galexclctx]
            list.Add(new Entry("ext:" + e.Source + "/" + e.Path, e.Path[(e.Path.LastIndexOf('/') + 1)..], e.Size, e.Mime, e.Modified,
                GalleryFolders.TileTag(e, extEdits), 0, e.Meta, e.Description,
                Favorite: extFav?.Contains("ext:" + e.Source + "/" + e.Path) == true, // [feature:galextfav]
                // Noch nicht ausgelesen (nur aufgelistet, Aufnahmedatum unbekannt): eigener Abschnitt statt unter dem Dateidatum (galunread)
                Unread: e.Pending && e.Meta?.Taken == null && Features.On(Features.GalleryUnread)
                // [feature:gallerynav]
                // Ohne gemerkten Zeitpunkt (vor dem Schalter eingelesen): die Änderungszeit der Datei
                , Added: added != null && added.TryGetValue(e.Source + "/" + e.Path, out var at) ? at : e.Modified, Edited: extEdits.ContainsKey(DmOffice.Dav.PhotoEdits.KeyOfExt(e.Source + "/" + e.Path))
                // [/feature:gallerynav]
                ));
        return list;
    }

    private static async Task<Index> IndexAsync(HttpContext http, ServerConfig config)
    {
        var space = http.Space();
        var mounts = SharedFiles.Mounts(http);
        var tag = TagOf(http, space, config, mounts);
        var key = space.User.Id;
        if (Cache.TryGetValue(key, out var ix) && (ix.Tag == tag || DateTime.UtcNow - ix.At < Grace)) return ix;
        var gate = Locks.GetOrAdd(key, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(http.RequestAborted);
        try
        {
            // Wer gewartet hat, nimmt, was der andere eben gebaut hat
            if (Cache.TryGetValue(key, out ix) && (ix.Tag == tag || DateTime.UtcNow - ix.At < Grace)) return ix;
            var items = Build(http, space, config, mounts);
            ix = new Index(tag, DateTime.UtcNow, items, SourceNames(space, config),
                Features.On(Features.GalleryDupes) ? GalleryDupes.Known(http, config, items) : null);
            Cache[key] = ix;
            return ix;
        }
        finally { gate.Release(); }
    }

    /// <summary>Namen der Galerie-Ordner: „Externer Ordner › Pfad“.</summary>
    private static Dictionary<string, string> SourceNames(UserSpace space, ServerConfig config)
    {
        var mounts = DmOffice.Storage.ExternalFolders.MountsOf(space, config).ToDictionary(m => m.Id, m => m.Name);
        return GalleryFolders.Of(space.Db).ToDictionary(s => s.Id,
            s => string.Join(" › ", new[] { mounts.GetValueOrDefault(s.Mount, s.Mount) }.Concat(s.Path.Split('/', StringSplitOptions.RemoveEmptyEntries))));
    }

    /// <summary>Quelle eines Fotos: Sortierschlüssel (eigene zuerst, dann Galerie-Ordner, dann geteilte) und Name.</summary>
    private static (string Key, string Label) SourceOf(Index ix, Entry e)
    {
        if (e.Id.StartsWith("ext:", StringComparison.Ordinal))
        {
            var slash = e.Id.IndexOf('/', 4);
            var id = e.Id[4..(slash > 4 ? slash : e.Id.Length)];
            var name = ix.Sources.GetValueOrDefault(id, id);
            return ("1" + name.ToLowerInvariant() + "\u0001" + id, name);
        }
        if (e.Owner != null) return ("2" + e.Owner.ToLowerInvariant(), "Geteilt von " + e.Owner);
        return ("0", "Eigene Dateien");
    }

    /// <summary>Alle Fotos und Videos des Benutzers aus dem Index (unsortiert) - für andere Bereiche, etwa die Übersicht.</summary>
    public static async Task<IReadOnlyList<Entry>> AllAsync(HttpContext http, ServerConfig config) => (await IndexAsync(http, config)).Items;

    /// <summary>Den Index eines Benutzers verwerfen (Tests, oder wenn sich etwas ohne Zähler geändert hat).</summary>
    public static void Forget(string userId) => Cache.TryRemove(userId, out _);

    // ---------------- Ansicht: filtern, stapeln, sortieren, in Abschnitte teilen ----------------

    private static bool Passes(Entry e, AlbumApi.Rule? rule, TimeZoneInfo zone, int upTo)
    {
        if (rule == null) return true;
        for (var k = 0; k < upTo && k < rule.Cols.Count && k < rule.Sel.Count; k++)
        {
            if (rule.Sel[k].Count == 0) continue;
            var vals = AlbumApi.Values(rule.Cols[k], e.Name, DateTimeOffset.FromUnixTimeMilliseconds(e.Modified).UtcDateTime, e.Meta, zone, e.Id, e.Description);
            if (!vals.Any(rule.Sel[k].Contains)) return false;
        }
        return true;
    }

    /// <summary>JPG und RAW gleichen Namens im selben Ordner zu einem Stapel (wie web/src/files/common.tsx stackPhotos).</summary>
    public static List<Entry> StackPhotos(List<Entry> list)
    {
        static string Key(Entry e) => e.Id[..^e.Ext.Length].ToLowerInvariant();
        var groups = list.GroupBy(Key).Where(g => g.Count() > 1 && g.Any(e => RawExt.Contains(e.Ext))).ToDictionary(g => g.Key, g => g.ToList());
        if (groups.Count == 0) return list;
        var lead = new Dictionary<string, Entry>();
        foreach (var (k, g) in groups)
            if (LeadExt.Select(x => g.FirstOrDefault(e => e.Ext == x)).FirstOrDefault(e => e != null) is { } head) lead[k] = head;
        var outList = new List<Entry>(list.Count);
        foreach (var e in list)
        {
            if (!lead.TryGetValue(Key(e), out var h)) outList.Add(e);
            else if (ReferenceEquals(h, e)) outList.Add(e with { Stack = groups[Key(e)].Where(x => !ReferenceEquals(x, e)).ToList() });
        }
        return outList;
    }

    // [feature:rawfront]
    /// <summary>Die Weboberfläche fragt mit front=raw nach Stapeln mit dem RAW vorn; Handy-App und dmOffice Drive stapeln selbst.</summary>
    public static Query WithFront(Query q, HttpContext http) => q with { RawFirst = q.Stack && http.Request.Query["front"] == "raw" && Features.On(Features.RawFront) };

    /// <summary>
    /// Das RAW nach vorn, das JPG dahinter (wie web/src/files/common.tsx rawFront). Was nur am JPG steht - Bewertung, Aufnahmezeit, Favorit, Freigaben -
    /// zeigt der Stapel weiter. Doppelte an anderer Stelle kommen nie nach vorn.
    /// </summary>
    public static List<Entry> RawToFront(List<Entry> list) => [.. list.Select(e =>
    {
        if (e.Stack == null || RawExt.Contains(e.Ext) || e.Stack.FirstOrDefault(x => !x.Dupe && RawExt.Contains(x.Ext)) is not { } raw) return e;
        return raw with
        {
            Stack = [e with { Stack = null }, .. e.Stack.Where(x => !ReferenceEquals(x, raw))],
            Meta = Joined(raw.Meta, e.Meta), Description = raw.Description ?? e.Description, Unread = raw.Unread && e.Unread,
            Favorite = raw.Favorite || e.Favorite, Link = raw.Link || e.Link, People = raw.People || e.People,
        };
    })];

    private static FileMeta.Row? Joined(FileMeta.Row? raw, FileMeta.Row? jpg)
    {
        if (raw == null || jpg == null) return raw ?? jpg;
        // Maße und Ort je als Paar, sonst passten sie nicht zusammen
        var size = raw is { Width: not null, Height: not null } ? raw : jpg;
        var place = raw is { Lat: not null, Lon: not null } ? raw : jpg;
        return raw with
        {
            Taken = raw.Taken ?? jpg.Taken, Camera = raw.Camera ?? jpg.Camera, Lens = raw.Lens ?? jpg.Lens, Focal = raw.Focal ?? jpg.Focal,
            Aperture = raw.Aperture ?? jpg.Aperture, Exposure = raw.Exposure ?? jpg.Exposure, Iso = raw.Iso ?? jpg.Iso,
            Lat = place.Lat, Lon = place.Lon, Width = size.Width, Height = size.Height, Rating = raw.Rating ?? jpg.Rating, Title = raw.Title ?? jpg.Title,
            Keywords = raw.Keywords ?? jpg.Keywords, Label = raw.Label ?? jpg.Label, Description = raw.Description ?? jpg.Description, Pick = raw.Pick ?? jpg.Pick,
        };
    }

    /// <summary>Favoriten: Ist nur das JPG markiert, gehört das RAW dazu - sonst stünde das JPG dort allein.</summary>
    private static List<Entry> WithRaws(List<Entry> list, List<Entry> all)
    {
        static string Key(Entry e) => e.Id[..^e.Ext.Length].ToLowerInvariant();
        var ids = list.Select(e => e.Id).ToHashSet(StringComparer.Ordinal);
        var keys = list.Where(e => LeadExt.Contains(e.Ext)).Select(Key).ToHashSet(StringComparer.Ordinal);
        return all.Where(e => ids.Contains(e.Id) || RawExt.Contains(e.Ext) && keys.Contains(Key(e))).ToList();
    }
    // [/feature:rawfront]

    /// <summary>Abschnitt der noch nicht ausgelesenen Fotos (Kennung galunread), am Ende der Zeitleiste.</summary>
    public const string UnreadKey = "unread";

    private static readonly CompareInfo Names = CultureInfo.GetCultureInfo("de-DE").CompareInfo;
    private const CompareOptions NameOrder = CompareOptions.IgnoreCase | CompareOptions.NumericOrdering;

    private static View Compute(Index ix, Query q, TimeZoneInfo zone, Func<Entry, (string Key, string Label)>? groupOf = null)
    {
        var rule = AlbumApi.ParseRule(q.Filter);
        var byExt = q.Ext.Length == 0 ? ix.Items : ix.Items.Where(e => e.Ext == q.Ext).ToList();
        if (q.Nav.Length > 0) byExt = byExt.Where(NavFilter(q.Nav)).ToList(); // [feature:gallerynav]
        if (q.RawFirst && q.Nav == "fav") byExt = WithRaws(byExt, q.Ext.Length == 0 ? ix.Items : ix.Items.Where(e => e.Ext == q.Ext).ToList()); // [feature:rawfront]
        var types = ix.Items.GroupBy(e => e.Ext).ToDictionary(g => g.Key, g => g.Count());
        var list = rule == null ? byExt : byExt.Where(e => Passes(e, rule, zone, int.MaxValue)).ToList();
        if (q.Stack) list = StackPhotos(list);
        // Doppelte (Ablage und Galerie-Ordner) zusätzlich stapeln, die Ablage oben
        if (q.Stack && Features.On(Features.GalleryDupes)) list = GalleryDupes.Stack(list, ix.Hashes);
        if (q.RawFirst) list = RawToFront(list); // [feature:rawfront]
        Func<Entry, Entry, int> by = q.Sort switch
        {
            "name" => (a, b) => Names.Compare(a.Name, b.Name, NameOrder),
            "size" => (a, b) => a.Size.CompareTo(b.Size),
            "modified" => (a, b) => a.Modified.CompareTo(b.Modified),
            _ => (a, b) => a.Taken.CompareTo(b.Taken),
        };
        var dir = q.Desc ? -1 : 1;
        var sorted = list.ToList();
        // Nach Quelle, Kategorie oder Tag: die Gruppe zuerst (Quelle: eigene, Galerie-Ordner nach Name, geteilte; Kategorie und Tag
        // nach Name, „Ohne …“ zuletzt), darin wie gewählt
        groupOf ??= q.Group == "source" ? e => SourceOf(ix, e) : null;
        var source = groupOf != null ? sorted.Distinct().ToDictionary(e => e, e => groupOf(e), ReferenceEqualityComparer.Instance) : null;
        // Nach Aufnahme: noch nicht ausgelesene ans Ende (je Gruppe), in welcher Richtung auch immer - sie haben noch kein Datum
        var unreadLast = q.Sort == "taken";
        sorted.Sort((a, b) =>
            (source == null ? 0 : string.CompareOrdinal(source[a].Key, source[b].Key)) is var s && s != 0 ? s
            : unreadLast && a.Unread != b.Unread ? (a.Unread ? 1 : -1)
            : dir * by(a, b) is var c && c != 0 ? c : string.CompareOrdinal(a.Id, b.Id));
        // Abschnitte: Monate (Zeitzone des Benutzers) bei Sortierung nach Datum, sonst Seiten; nach Quelle je Quelle und Monat
        var buckets = new List<Bucket>();
        var time = q.Sort is "taken" or "modified";
        string KeyOf(Entry e, int n) => (source == null ? "" : "s" + source[e].Key + "|") + (unreadLast && e.Unread ? UnreadKey : time
            ? TimeZoneInfo.ConvertTimeFromUtc(DateTimeOffset.FromUnixTimeMilliseconds(q.Sort == "modified" ? e.Modified : e.Taken).UtcDateTime, zone).ToString("yyyy-MM", CultureInfo.InvariantCulture)
            : "p" + (n / PageSize).ToString(CultureInfo.InvariantCulture));
        var cur = new List<Entry>();
        string? curKey = null;
        void Close() { if (curKey != null) buckets.Add(new Bucket(curKey, cur, HashOf(cur), source?[cur[0]].Label)); }
        for (var n = 0; n < sorted.Count; n++)
        {
            var k = KeyOf(sorted[n], n);
            if (curKey != null && k != curKey) { Close(); cur = []; }
            curKey = k;
            cur.Add(sorted[n]);
        }
        Close();
        // Nach der Zeit sortiert liegt jeder Monat am Stück - der Schlüssel ist eindeutig
        return new View { Buckets = buckets, ByKey = buckets.ToDictionary(b => b.Key), Total = byExt.Count, Types = types, Shown = sorted };
    }

    /// <summary>Kurzer Fingerabdruck eines Abschnitts: ändert sich etwas, das die Kacheln zeigen, ändert er sich.</summary>
    private static string HashOf(List<Entry> items)
    {
        var sb = new StringBuilder();
        foreach (var e in items)
        {
            sb.Append(e.Id).Append('|').Append(e.Etag).Append('|').Append(e.Meta).Append('|').Append(e.Description).Append(e.Favorite ? 'f' : '-').Append(e.Link ? 'l' : '-')
                .Append(e.People ? 'p' : '-').Append(e.Owner).Append(e.CanWrite).Append(e.ShowOnly ? 's' : '-');
            if (e.Stack != null) foreach (var x in e.Stack) sb.Append('+').Append(x.Id).Append(x.Etag).Append('|').Append(x.Meta).Append(x.Favorite ? 'f' : '-').Append(x.Dupe ? 'd' : '-');
            sb.Append('\n');
        }
        return "\"" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sb.ToString())))[..16].ToLowerInvariant() + "\"";
    }

    public static Query ParseQuery(string? sort, bool? desc, bool? stack, string? ext, string? filter, string? group = null) => new(
        sort is "modified" or "name" or "size" ? sort : "taken", desc ?? true, stack ?? true,
        string.IsNullOrWhiteSpace(ext) ? "" : (ext.StartsWith('.') ? ext : "." + ext).ToLowerInvariant(),
        AlbumApi.ParseRule(filter) is { } r && r.Sel.Any(s => s.Count > 0) ? filter : null, group is "source" or "category" or "tag" ? group : "");

    // [feature:gallerynav]
    /// <summary>„Zuletzt hinzugefügt“ zeigt, was in diesen Tagen in die Galerie kam.</summary>
    public const int RecentDays = 30;

    /// <summary>
    /// Funktionsordner und Quellen der linken Spalte: recent (zuletzt hinzugefügt), edited (gespeicherte Bildbearbeitung), fav
    /// (Favoriten), video, src:own (eigene Ablage samt geteilter Ordner) oder src:ext:Kennung (ein Galerie-Ordner). „recent“ trägt
    /// den Tag mit (recent@yyyy-MM-dd), damit eine gemerkte Ansicht am nächsten Tag neu gerechnet wird.
    /// </summary>
    public static Query WithNav(Query q, HttpContext http) => q with { Nav = ParseNav(http.Request.Query["nav"].ToString()) };

    private static string ParseNav(string? nav)
    {
        if (string.IsNullOrEmpty(nav) || !Features.On(Features.GalleryNav)) return "";
        if (nav == "recent") return "recent@" + DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        if (nav is "edited" or "fav" or "video" or "src:own") return nav;
        return nav.StartsWith("src:ext:", StringComparison.Ordinal) && nav.Length is > 8 and < 200 && !nav.Contains('/') ? nav : "";
    }

    private static Func<Entry, bool> NavFilter(string nav)
    {
        if (nav.StartsWith("recent@", StringComparison.Ordinal))
        {
            var from = DateTimeOffset.UtcNow.AddDays(-RecentDays).ToUnixTimeMilliseconds();
            return e => e.Added >= from;
        }
        return nav switch
        {
            "edited" => e => e.Edited,
            "fav" => e => e.Favorite,
            "video" => IsVideo,
            "src:own" => e => AlbumApi.SourceOf(e.Id) == "own",
            _ when nav.StartsWith("src:", StringComparison.Ordinal) => e => AlbumApi.SourceOf(e.Id) == nav[4..],
            _ => _ => true,
        };
    }

    private static bool IsVideo(Entry e) => e.Mime?.StartsWith("video/", StringComparison.OrdinalIgnoreCase) == true;

    /// <summary>Anzahl je Funktionsordner und Quelle für die linke Spalte (ohne Stapel, je Datei).</summary>
    public static async Task<byte[]> NavJsonAsync(HttpContext http, ServerConfig config)
    {
        var ix = await IndexAsync(http, config);
        var day = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        return (byte[])ix.Facets.GetOrAdd("nav@" + day, _ =>
        {
            var recent = NavFilter("recent@" + day);
            var sources = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var e in ix.Items) { var s = AlbumApi.SourceOf(e.Id); sources[s] = sources.GetValueOrDefault(s) + 1; }
            return Json(w =>
            {
                w.WriteStartObject();
                w.WriteNumber("all", ix.Items.Count);
                w.WriteNumber("recent", ix.Items.Count(recent));
                w.WriteNumber("edited", ix.Items.Count(e => e.Edited));
                w.WriteNumber("fav", ix.Items.Count(e => e.Favorite));
                w.WriteNumber("video", ix.Items.Count(IsVideo));
                w.WriteNumber("days", RecentDays);
                w.WriteStartObject("sources");
                foreach (var (k, n) in sources) w.WriteNumber(k, n);
                w.WriteEndObject();
                w.WriteEndObject();
            });
        });
    }
    // [/feature:gallerynav]

    public static async Task<View> ViewAsync(HttpContext http, ServerConfig config, Query q)
    {
        var ix = await IndexAsync(http, config);
        if (q.Group is "category" or "tag") return TaxonomyView(http, ix, q);
        return ix.Views.GetOrAdd(q, _ => Compute(ix, q, http.Space().Zone));
    }

    /// <summary>
    /// Nach Kategorie bzw. Tag (Kategorien und Tags der eigenen Dateien): je Foto die erste Kategorie (voller Name) bzw. der erste Tag;
    /// ohne - auch Fotos aus Galerie-Ordnern und geteilte - unter „Ohne Kategorie“ bzw. „Ohne Tag“ zuletzt. Zugeordnet wird ohne neuen
    /// Index: der Stand der Zuordnungen gehört zum Schlüssel der Ansicht.
    /// </summary>
    private static View TaxonomyView(HttpContext http, Index ix, Query q)
    {
        var space = http.Space();
        var db = space.Db;
        DmOffice.Dav.FileCategories.Ensure(db);
        var cats = q.Group == "category";
        var stamp = string.Join(":", db.Query(cats
                ? "SELECT COUNT(*), COALESCE(MAX(added), 0), COALESCE(SUM(fileid), 0), (SELECT COUNT(*) FROM file_cats) FROM file_cat_items"
                : "SELECT COUNT(*), COALESCE(SUM(fileid), 0), COALESCE(SUM(LENGTH(tag)), 0), 0 FROM file_tags",
            r => new[] { r.GetInt64(0), r.GetInt64(1), r.GetInt64(2), r.GetInt64(3) })[0]);
        return ix.Views.GetOrAdd(q with { Group = q.Group + "@" + stamp }, _ =>
        {
            var own = ix.Items.Where(e => e.FileId > 0 && e.Owner == null && !e.Id.StartsWith("ext:", StringComparison.Ordinal)).Select(e => e.FileId).Distinct().ToList();
            var of = DmOffice.Dav.FileCategories.Of(db, own);
            var all = cats ? DmOffice.Dav.FileCategories.All(db) : [];
            var none = cats ? "Ohne Kategorie" : "Ohne Tag";
            (string, string) GroupOf(Entry e)
            {
                // Kategorien und Tags trägt im Stapel das JPG
                if (q.RawFirst && e.Stack?.FirstOrDefault(x => !x.Dupe && LeadExt.Contains(x.Ext)) is { } jpg && RawExt.Contains(e.Ext)) e = jpg; // [feature:rawfront]
                if (e.FileId > 0 && e.Owner == null && !e.Id.StartsWith("ext:", StringComparison.Ordinal) && of.TryGetValue(e.FileId, out var x))
                {
                    var name = cats
                        ? x.Cats.Select(c => DmOffice.Dav.FileCategories.FullName(all, c.Id)).Where(n => n.Length > 0).Order(StringComparer.CurrentCultureIgnoreCase).FirstOrDefault()
                        : x.Tags.Order(StringComparer.CurrentCultureIgnoreCase).FirstOrDefault();
                    if (!string.IsNullOrEmpty(name)) return ("0" + name.ToLowerInvariant(), name);
                }
                return ("1", none);
            }
            return Compute(ix, q, space.Zone, GroupOf);
        });
    }

    // ---------------- Antworten ----------------

    internal static void Write(Utf8JsonWriter w, Entry e, string? dupeOf = null)
    {
        w.WriteStartObject();
        w.WriteString("i", e.Id);
        if (dupeOf != null) w.WriteString("du", dupeOf);
        w.WriteNumber("s", e.Size);
        w.WriteNumber("m", e.Modified);
        if (e.Mime != null) w.WriteString("t", e.Mime);
        w.WriteString("e", e.Etag);
        if (e.FileId != 0) w.WriteNumber("f", e.FileId);
        if (e.Meta is { } m)
        {
            if (m.Taken is long k) w.WriteNumber("k", k);
            if (m.Width is int wd) w.WriteNumber("w", wd);
            if (m.Height is int ht) w.WriteNumber("h", ht);
            if (m.Duration is double du) w.WriteNumber("d", du);
            if (m.Rating is int r) w.WriteNumber("r", r);
            if (m.Label is { } lb) w.WriteString("lb", lb);
            if (m.Pick is int pk && pk != 0) w.WriteNumber("pk", pk);
            if (m.Camera != null) w.WriteString("c", m.Camera);
            if (m.Lens != null) w.WriteString("l", m.Lens);
            if (m.Focal is double fo) w.WriteNumber("fo", fo);
            if (m.Aperture is double ap) w.WriteNumber("a", ap);
            if (m.Exposure is double ex) w.WriteNumber("x", ex);
            if (m.Iso is int iso) w.WriteNumber("o", iso);
            if (m.Title != null) w.WriteString("ti", m.Title);
            if (m.Keywords != null) w.WriteString("kw", m.Keywords);
            if (m.Lat is double la) w.WriteNumber("la", la);
            if (m.Lon is double lo) w.WriteNumber("lo", lo);
        }
        if (e.Description != null) w.WriteString("de", e.Description);
        if (e.Favorite) w.WriteNumber("fv", 1);
        if (e.Link) w.WriteNumber("ln", 1);
        if (e.People) w.WriteNumber("pp", 1);
        if (e.Owner != null) w.WriteString("ow", e.Owner);
        if (e.CanWrite is bool cw) w.WriteBoolean("cw", cw);
        if (e.ShowOnly) w.WriteNumber("so", 1);
        if (e.Dupe) w.WriteNumber("dp", 1);
        if (e.Stack is { Count: > 0 })
        {
            w.WriteStartArray("st");
            foreach (var x in e.Stack) Write(w, x);
            w.WriteEndArray();
        }
        w.WriteEndObject();
    }

    internal static byte[] Json(Action<Utf8JsonWriter> write)
    {
        using var ms = new MemoryStream();
        using (var w = new Utf8JsonWriter(ms)) write(w);
        return ms.ToArray();
    }

    /// <summary>Monate (bzw. Seiten) mit Anzahl und Fingerabdruck - klein, auch bei zehntausenden Fotos.</summary>
    public static byte[] BucketsJson(View v) => v.BucketsJson ??= Json(w =>
    {
        w.WriteStartObject();
        w.WriteNumber("total", v.Total);
        w.WriteNumber("shown", v.Shown.Count);
        w.WriteStartObject("types");
        foreach (var (ext, n) in v.Types.OrderByDescending(x => x.Value)) w.WriteNumber(ext, n);
        w.WriteEndObject();
        w.WriteStartArray("buckets");
        foreach (var b in v.Buckets)
        {
            w.WriteStartObject();
            w.WriteString("k", b.Key);
            if (b.Label != null) w.WriteString("l", b.Label);
            w.WriteNumber("n", b.Items.Count);
            w.WriteString("h", b.Hash.Trim('"'));
            w.WriteEndObject();
        }
        w.WriteEndArray();
        w.WriteEndObject();
    });

    /// <summary>Alle Fotos auf einmal in derselben kurzen Form (Handy-App: ihr Raster zeichnet ohnehin nur Sichtbares).</summary>
    public static byte[] AllJson(View v) => v.AllJson ??= AllJson(v, null);

    /// <summary>Wie <see cref="AllJson(View)"/>, Doppelte mit dem Verweis auf das Foto oben in ihrem Stapel („du“).</summary>
    public static byte[] AllJson(View v, IReadOnlyDictionary<string, string>? dupeOf) => Json(w =>
    {
        w.WriteStartObject();
        w.WriteStartArray("items");
        foreach (var e in v.Shown) Write(w, e, dupeOf?.GetValueOrDefault(e.Id));
        w.WriteEndArray();
        w.WriteEndObject();
    });

    /// <summary>Doppelte einer gestapelten Ansicht: Id → Id des Fotos oben im Stapel.</summary>
    public static Dictionary<string, string> DupesOf(View stacked)
    {
        var map = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var e in stacked.Shown)
            if (e.Stack != null) foreach (var x in e.Stack) if (x.Dupe) map[x.Id] = e.Id;
        return map;
    }

    /// <summary>
    /// Suche in der Galerie: eigene Ablage und Galerie-Ordner, nach Name, Titel, Stichwörtern, Beschreibung
    /// (ohne Groß/Klein und Akzente), neueste zuerst, höchstens <paramref name="limit"/>.
    /// </summary>
    public static byte[] SearchJson(View v, string term, int limit = 5000, HashSet<long>? labelled = null)
    {
        var cmp = CultureInfo.InvariantCulture.CompareInfo;
        const CompareOptions o = CompareOptions.IgnoreCase | CompareOptions.IgnoreNonSpace;
        bool Hit(string? s) => s != null && cmp.IndexOf(s, term, o) >= 0;
        return Json(w =>
        {
            w.WriteStartObject();
            w.WriteStartArray("items");
            foreach (var e in v.Shown.Where(e => Hit(e.Name) || Hit(e.Meta?.Title) || Hit(e.Meta?.Keywords) || Hit(e.Description)
                || (labelled != null && e.FileId > 0 && e.Owner == null && !e.Id.StartsWith("ext:", StringComparison.Ordinal) && labelled.Contains(e.FileId))).Take(limit)) Write(w, e);
            w.WriteEndArray();
            w.WriteEndObject();
        });
    }

    /// <summary>Die Fotos eines Abschnitts.</summary>
    public static byte[] BucketJson(Bucket b) => b.Json ??= Json(w =>
    {
        w.WriteStartObject();
        w.WriteString("k", b.Key);
        w.WriteStartArray("items");
        foreach (var e in b.Items) Write(w, e);
        w.WriteEndArray();
        w.WriteEndObject();
    });

    /// <summary>
    /// Werte der Filterleiste mit Anzahl (wie web/src/files/PhotoFilter.tsx): je Spalte zählt nur, was die Spalten links
    /// davon durchlassen. Über die Fotos nach Dateiendung, ohne Stapel - wie bisher im Browser.
    /// </summary>
    public static async Task<byte[]> FacetsAsync(HttpContext http, ServerConfig config, Query q, string[] cols)
    {
        var ix = await IndexAsync(http, config);
        var zone = http.Space().Zone;
        var key = string.Join(",", cols) + "|" + q.Ext + "|" + q.Filter;
        key += "|" + q.Nav; // [feature:gallerynav]
        return (byte[])ix.Facets.GetOrAdd(key, _ =>
        {
            var rule = AlbumApi.ParseRule(q.Filter);
            var sel = Enumerable.Range(0, cols.Length).Select(k => rule != null && k < rule.Cols.Count && k < rule.Sel.Count && rule.Cols[k] == cols[k] ? rule.Sel[k] : []).ToList();
            var cascade = new AlbumApi.Rule(cols.ToList(), sel);
            var items = q.Ext.Length == 0 ? ix.Items : ix.Items.Where(e => e.Ext == q.Ext).ToList();
            if (q.Nav.Length > 0) items = items.Where(NavFilter(q.Nav)).ToList(); // [feature:gallerynav]
            return Json(w =>
            {
                w.WriteStartObject();
                w.WriteStartArray("cols");
                for (var k = 0; k < cols.Length; k++)
                {
                    var counts = new Dictionary<string, int>();
                    var total = 0;
                    foreach (var e in items)
                    {
                        if (!Passes(e, cascade, zone, k)) continue;
                        total++;
                        foreach (var v in AlbumApi.Values(cols[k], e.Name, DateTimeOffset.FromUnixTimeMilliseconds(e.Modified).UtcDateTime, e.Meta, zone, e.Id, e.Description).Distinct())
                            counts[v] = counts.GetValueOrDefault(v) + 1;
                    }
                    w.WriteStartObject();
                    w.WriteNumber("total", total);
                    w.WriteStartArray("values");
                    foreach (var (v, n) in counts) { w.WriteStartArray(); w.WriteStringValue(v); w.WriteNumberValue(n); w.WriteEndArray(); }
                    w.WriteEndArray();
                    w.WriteEndObject();
                }
                w.WriteEndArray();
                w.WriteEndObject();
            });
        });
    }

    /// <summary>Für den Atlas: nur Fotos mit Aufnahmeort, knapp [Id, Breite, Länge, ETag, Typ].</summary>
    public static byte[] GeoJson(View v) => Json(w =>
    {
        w.WriteStartObject();
        w.WriteStartArray("items");
        foreach (var e in v.Shown)
        {
            if (e.Meta?.Lat is not double la || e.Meta.Lon is not double lo) continue;
            w.WriteStartArray();
            w.WriteStringValue(e.Id); w.WriteNumberValue(la); w.WriteNumberValue(lo); w.WriteStringValue(e.Etag);
            if (e.Mime != null) w.WriteStringValue(e.Mime); else w.WriteNullValue();
            // [feature:rawfront]
            // Stapel mit dem RAW vorn: das JPG dazu, die Karte teilt und vergrößert es
            if (RawExt.Contains(e.Ext) && e.Stack?.FirstOrDefault(x => !x.Dupe && LeadExt.Contains(x.Ext)) is { } jpg)
            {
                w.WriteStartArray();
                w.WriteStringValue(jpg.Id); w.WriteStringValue(jpg.Etag);
                if (jpg.Mime != null) w.WriteStringValue(jpg.Mime); else w.WriteNullValue();
                w.WriteEndArray();
            }
            // [/feature:rawfront]
            w.WriteEndArray();
        }
        w.WriteEndArray();
        w.WriteEndObject();
    });

    /// <summary>ETag aus dem Inhalt (für die Monatsliste: ändert sich ein Monat, ändert sich sein Fingerabdruck darin).</summary>
    public static string EtagOf(byte[] body) => "\"" + Convert.ToHexString(SHA256.HashData(body))[..20].ToLowerInvariant() + "\"";

    /// <summary>JSON mit ETag ausliefern; unverändert nur 304.</summary>
    public static IResult Send(HttpContext http, string etag, Func<byte[]> body)
    {
        http.Response.Headers.CacheControl = "private, no-cache";
        http.Response.Headers.ETag = etag;
        if (http.Request.Headers.IfNoneMatch.ToString() == etag) return Results.StatusCode(304);
        return Results.Bytes(body(), "application/json");
    }
}
