using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Storage;

namespace DmOffice.Gallery;

/// <summary>
/// Notfallsitzung: Wächst ein Smart-Album, das andere sehen (Mitglieder oder ein Link), ohne dass ein Foto einen neuen Ort bekommt -
/// durch geänderte Angaben, eine kleinere Ausnahmeliste, einen Galerie-Ordner oder ein Importprofil?
/// </summary>
public static partial class AlbumApi
{
    /// <summary>Spalten der Filterleiste, deren Werte aus den Angaben stammen, die sich zu einem Foto eintragen lassen.</summary>
    private static readonly string[] InfoCols = ["title", "description", "keyword", "rating", "label", "pick"];

    private static readonly FileMeta.Row NoInfo = new("", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null);

    private static bool Uses(Rule rule, IReadOnlyCollection<string> cols)
    {
        for (var k = 0; k < rule.Cols.Count && k < rule.Sel.Count; k++)
            if (rule.Sel[k].Count > 0 && cols.Contains(rule.Cols[k])) return true;
        return false;
    }

    /// <summary>Lässt der Filter Fotos dieser Quelle („own“ oder „ext:Kennung“) zu? Alles andere steht bei künftigen Fotos nicht fest.</summary>
    private static bool Admits(Rule rule, string source)
    {
        for (var k = 0; k < rule.Cols.Count && k < rule.Sel.Count; k++)
            if (rule.Cols[k] == "source" && rule.Sel[k].Count > 0 && !rule.Sel[k].Contains(source)) return false;
        return true;
    }

    /// <summary>Könnte ein gezeigtes Smart-Album wachsen, wenn aus dieser Quelle noch unbekannte Fotos in die Galerie kommen?</summary>
    /// <param name="info">Es kommen keine Fotos dazu, nur ihre Angaben (Titel, Stichwörter, Bewertung …) werden anders gelesen.</param>
    internal static bool ShownCouldGrow(UserSpace space, AlbumStore store, string source, bool info = false) =>
        ShownRules(store, space.User.Id).Any(r => Admits(r, source) && (!info || Uses(r, InfoCols)));

    /// <summary>Wie oben, wenn dieses Importprofil läuft.</summary>
    internal static bool ShownCouldGrow(UserSpace space, AlbumStore store, ImportProfile profile) =>
        ShownRules(store, space.User.Id) is { Count: > 0 } rules && SourcesOf(space, profile).Any(s => rules.Any(r => Admits(r, s)));

    /// <summary>Quellen der Galerie, in die ein Importprofil einsortiert; leer, wenn die Galerie sein Ziel nicht zeigt.</summary>
    private static List<string> SourcesOf(UserSpace space, ImportProfile profile)
    {
        if (profile.Mount.Length == 0)
            return FilesApi.GalleryShowsOwn(space) && !FileKinds.UnderAny(GalleryHides(space), profile.Target) ? ["own"] : [];
        return GalleryFolders.Of(space.Db).Where(s => s.Mount == profile.Mount
                && (s.Path.Length == 0 || profile.Target.Length == 0 || FileStore.InRoot(profile.Target, s.Path) || FileStore.InRoot(s.Path, profile.Target)))
            // [feature:galexclctx]
            .Where(s => !FileKinds.UnderAny(GalleryFolders.ExtExcludes(space), s.Id + "/" + profile.Target))
            // [/feature:galexclctx]
            .Select(s => "ext:" + s.Id).ToList();
    }

    /// <summary>Ordner der Ablage, die die Galerie weglässt.</summary>
    private static IReadOnlyList<string> GalleryHides(UserSpace space) =>
        // [feature:hhfolder]
        FilesApi.GalleryExcludes(space);
        // [feature:hhfolder:else]
        // space.Settings.PhotoExcludes;
        // [/feature:hhfolder]

    /// <summary>
    /// Könnte ein gezeigtes Smart-Album wachsen, wenn diese Foto-Ausnahmen statt der bisherigen gelten? Es zählt jeder Ordner, der wieder
    /// sichtbar würde, auch wenn dort noch nichts Passendes liegt: was später hineinkommt, zeigte das Album ebenso.
    /// </summary>
    internal static bool ShownCouldGrow(UserSpace space, AlbumStore store, IReadOnlyCollection<string> excludes)
    {
        var old = space.Settings.PhotoExcludes;
        // Was die Galerie fest weglässt, bleibt weg
        var stays = excludes.Concat(GalleryHides(space).Except(old)).ToList();
        var rules = ShownRules(store, space.User.Id);
        return rules.Count > 0 && old.Where(x => !FileKinds.UnderAny(stays, x))
            .Select(x => !x.StartsWith("ext:", StringComparison.Ordinal) ? "own" : x.IndexOf('/') is > 0 and var slash ? x[..slash] : x).Distinct()
            .Any(s => (s != "own" || FilesApi.GalleryShowsOwn(space)) && rules.Any(r => Admits(r, s)));
    }

    /// <summary>Wohin die aktiven Importprofile sortieren, die eine Datei an diesem Ort von selbst abholen (Quellen der Galerie).</summary>
    private static List<string> PickedUpTo(UserSpace space, List<ImportProfile> profiles, FileStore.Placed item)
    {
        var folder = FileStore.Parent(item.To.Path) ?? "";
        // Derselbe Inhalt lag schon in einem Ordner dieses Profils: das ändert nichts
        var from = item is { Meta: not null, From: { } f } ? FileStore.Parent(f.Path) ?? "" : null;
        return profiles.Where(p => ImportProfiles.TakesFrom(p, folder) && (from == null || !ImportProfiles.TakesFrom(p, from)))
            .SelectMany(p => SourcesOf(space, p)).Distinct().ToList();
    }

    /// <summary>Sind die Aufnahmedaten zu diesem Stand der Datei gelesen?</summary>
    private static bool ReadAt(Dictionary<string, string> states, Dictionary<string, FileMeta.Row> meta, string path, string etag) =>
        states.GetValueOrDefault(path) is { } at && (at == etag || at == "away:" + etag && meta.ContainsKey(path));

    /// <summary>Welche Angaben für Fotos der Ablage gelten, wenn das Vorhaben ausgeführt und danach alles gelesen ist.</summary>
    /// <param name="inFiles">Gelesene Angaben ohne die nur in dmOffice, nach Pfad</param>
    private sealed class Afterwards(UserSpace space, IReadOnlyList<FileStore.Placed> items, Dictionary<string, FileMeta.Row> inFiles, Dictionary<string, PhotoMarks.Mark> marks)
    {
        private readonly Dictionary<string, FileStore.Placed> _arriving = items.Where(i => !i.Gone && Sidecar.Is(i.To.Name))
            .GroupBy(i => FileMeta.Lower(i.To.Path)).ToDictionary(g => g.Key, g => g.Last(), StringComparer.Ordinal);
        private readonly List<string> _gone = items.Where(i => i.Gone).Select(i => i.To.Path).ToList();

        public bool IsGone(string path) => _gone.Any(g => FileStore.InRoot(path, g));

        /// <summary>Die Sidecar-Datei, die dann für ein RAW gilt: eine, die mitkommt oder dazukommt, oder eine, die schon dort liegt.</summary>
        /// <param name="whole">Das Foto kommt mit seinem ganzen Ordner: was am Ort lag, zählt nicht.</param>
        public (FileStore.Placed? New, string? Old) SidecarOf(string photo, bool whole = false)
        {
            if (!Thumbs.IsRaw(photo)) return (null, null);
            var old = whole ? [] : FileMeta.SidecarsOf(space.Db, photo).Where(p => !IsGone(p)).ToList();
            foreach (var at in FileMeta.SidecarPaths(photo))
            {
                if (_arriving.TryGetValue(at, out var i)) return (i, null);
                if (old.FirstOrDefault(p => FileMeta.Lower(p) == at) is { } there) return (null, there);
            }
            return (null, null);
        }

        /// <summary>Gilt für ein Foto, dessen Inhalt es schon gibt, am neuen Ort eine andere Sidecar-Datei als bisher (oder keine mehr)?</summary>
        public bool OtherSidecar(FileStore.Placed i)
        {
            if (i.Meta == null || i.Meta == i.To.Path) return false;
            var before = Thumbs.IsRaw(i.Meta) ? FileMeta.SidecarOf(space.Db, i.Meta) : null;
            var (added, old) = SidecarOf(i.To.Path, i.Whole);
            return (added != null ? added.Meta : old) != before || added is { Meta: null };
        }

        /// <summary>Angaben eines Fotos am Ort <paramref name="to"/>, aus seinem Inhalt und der Sidecar-Datei, die dann gilt.
        /// Known false: Etwas davon lässt sich jetzt nicht lesen (Inhalt noch unbekannt oder nur im Storage Extender).</summary>
        /// <param name="stored">Datei mit demselben Inhalt, deren Angaben schon gelesen sind, sonst null</param>
        public (bool Known, FileMeta.Row? Row) Read(string to, Func<Stream?> content, string? stored, bool whole = false)
        {
            var db = space.Db;
            // Bei vielen Dateien nichts eigens aus dem Storage Extender holen, bei einer einzelnen Version schon
            using var _ = items.Any(i => i.Content != null) ? null : BlobStore.WithoutFetch();
            try
            {
                Sidecar.Data? d = null;
                var (added, old) = SidecarOf(to, whole);
                if (added != null || old != null)
                {
                    using var s = (old ?? added!.Meta) is { } path ? FileStore.OpenRead(db, path) : added!.Content?.Invoke();
                    if (s == null) return (false, null);
                    if (s.Length <= Sidecar.MaxBytes)
                    {
                        var bytes = new byte[s.Length];
                        s.ReadExactly(bytes);
                        d = Sidecar.Read(bytes);
                    }
                }
                FileMeta.Row? row;
                // Gehen alle Angaben der Sidecar-Datei vor, genügt der gelesene Stand für den Rest
                if (stored != null && d is { HasInfo: true }) row = inFiles.GetValueOrDefault(stored);
                else
                {
                    using var s = content();
                    if (s == null) return (false, null);
                    row = FileMeta.Read(to, s, space.Zone);
                }
                return (true, PhotoMarks.Over(FileMeta.WithSidecar(to, row, d), marks.GetValueOrDefault(to)));
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidOperationException or KeyNotFoundException) { return (false, null); }
        }
    }

    /// <summary>
    /// Zeigte ein Smart-Album, das andere sehen, ein RAW-Foto der Ablage, weil sich die Sidecar-Datei daneben ändert oder wegfällt? Ihre
    /// Angaben gehen denen im Foto vor. Kennt man ihren Inhalt noch nicht, könnte alles darin stehen.
    /// </summary>
    private static bool SidecarWouldShow(UserSpace space, List<Rule> rules, IEnumerable<FileStore.Placed> items, Func<FileEntry, bool> inGallery,
        Dictionary<string, FileMeta.Row> meta, Dictionary<string, string> states, Afterwards later)
    {
        rules = rules.Where(r => Uses(r, InfoCols)).ToList();
        if (rules.Count == 0) return false;
        var db = space.Db;
        foreach (var i in items.Where(i => !i.Whole))
        {
            var key = Sidecar.Key(i.To.Name);
            foreach (var f in FileStore.Children(db, FileStore.Parent(i.To.Path) ?? "").Where(f => !f.IsDir && Thumbs.IsRaw(f.Name)
                && (f.Name.ToLowerInvariant() == key || Path.GetFileNameWithoutExtension(f.Name).ToLowerInvariant() == key) && inGallery(f) && !later.IsGone(f.Path)))
            {
                // Eine andere Sidecar-Datei geht vor
                if (later.SidecarOf(f.Path) is (null, var old) && old == FileMeta.SidecarOf(db, f.Path)) continue;
                var read = ReadAt(states, meta, f.Path, f.Etag);
                var before = new Photo(space.User.Id, "f:" + f.FileId, f.Name, f.Size, f.Mime, f.Modified, f.Etag, meta.GetValueOrDefault(f.Path), null, f.Path, null);
                bool Shows(FileMeta.Row? row, Func<string, bool> knows) => rules.Any(r =>
                    MayMatch(r, before with { Meta = row }, c => knows(c) || Fixed(c, before), space.Zone) && !(read && MayMatch(r, before, true, space.Zone)));
                if (Shows(before.Meta, c => read && !InfoCols.Contains(c))
                    && (later.Read(f.Path, () => FileStore.OpenRead(db, f.Path), read ? f.Path : null) is not (true, var row) || Shows(row, _ => true))) return true;
            }
        }
        return false;
    }

    /// <summary>
    /// Welche dieser Fotos (Kennungen der Galerie) zeigte ein Smart-Album, das andere sehen, erst durch die neuen Angaben? Zählt auch,
    /// was beim Schreiben in die Dateien mitgeht: Fotos, die sich die Sidecar-Datei teilen, und das Datum von Fotos ohne Aufnahmezeit.
    /// </summary>
    internal static HashSet<string> ShownWouldGrow(UserSpace space, ServerConfig config, AlbumStore store, IReadOnlyCollection<string> ids, PhotoMeta.Fields f)
    {
        var grows = new HashSet<string>(StringComparer.Ordinal);
        var rules = ShownRules(store, space.User.Id);
        if (rules.Count == 0) return grows;
        var toFile = (space.Settings.PhotoWriteXmp && !Demo.Enabled && f.HasXmpOnly) || f.HasGps;
        var set = new List<string>();
        if (f.Rating != null) set.Add("rating");
        if (f.Title != null) set.Add("title");
        if (f.Description != null) set.Add("description");
        if (f.HasKeywords) set.Add("keyword");
        if (f.Pick != null) set.Add("pick");
        if (f.Label != null) set.Add("label");
        // Geht es um keine Spalte, die einer der Filter nennt, muss keine Liste gelesen werden
        if (!rules.Any(r => Uses(r, toFile ? [.. InfoCols, "year", "month"] : set))) return grows;

        var db = space.Db;
        var media = Media(space, config).ToDictionary(p => p.Path ?? p.Ext!, StringComparer.Ordinal);
        var states = FileMeta.ReadStates(db);
        // Fotos mit gleichem Namen im selben Ordner (ohne Endung): sie teilen sich eine Sidecar-Datei „foto.xmp“
        static string Stem(string id) => (id.LastIndexOf('/') is var s && s < 0 ? "" : id[..s]) + "/" + Path.GetFileNameWithoutExtension(id).ToLowerInvariant();
        var stems = toFile && f.HasXmpOnly ? media.Keys.ToLookup(Stem, StringComparer.Ordinal) : null;

        bool Read(string key, Photo p) => p.Ext == null
            ? states.GetValueOrDefault(key) is { } at && (at == p.Etag || at == "away:" + p.Etag && p.Meta != null)
            : GalleryFolders.ReadStage(db, key[4..]) >= 1;

        Photo With(Photo p, bool cleared)
        {
            var m = p.Meta ?? NoInfo;
            var description = p.Description;
            if (cleared) { m = m with { Rating = null, Title = null, Keywords = null, Label = null, Pick = null }; description = null; }
            if (f.Rating is { } r) m = m with { Rating = r > 0 ? r : null };
            if (f.Title is { } t) m = m with { Title = t.Length > 0 ? t : null };
            if (f.HasKeywords) m = m with { Keywords = string.Join("\n", f.KeywordsFrom((m.Keywords ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries))) is { Length: > 0 } k ? k : null };
            if (f.Pick is { } pick) m = m with { Pick = pick == 0 ? null : pick };
            if (f.Label is { } label) m = m with { Label = label.Length > 0 ? label : null };
            // Die Beschreibung eines Fotos der Ablage kennt der Filter nicht
            if (p.Ext != null && f.Description is { } d) description = d.Length > 0 ? d : null;
            return p with { Meta = m, Description = description };
        }

        bool Grows(string key, bool cleared, bool rewritten)
        {
            if (!media.TryGetValue(key, out var p)) return false;
            var read = Read(key, p);
            var changed = new List<string>(cleared ? InfoCols : set);
            var after = With(p, cleared);
            // Ohne Aufnahmezeit gilt die Änderungszeit - die ist nach dem Schreiben jetzt
            if (rewritten && (!read || p.Meta?.Taken == null)) { changed.AddRange(["year", "month"]); after = after with { Modified = DateTime.UtcNow }; }
            bool Known(string col) => read || Fixed(col, p) || col != "keyword" && set.Contains(col);
            return rules.Any(r => Uses(r, changed) && MayMatch(r, after, Known, space.Zone) && !(read && MayMatch(r, p, true, space.Zone)));
        }

        foreach (var id in ids)
        {
            var key = id;
            if (id.StartsWith("ext:", StringComparison.Ordinal))
                try { key = GalleryFolders.Resolve(space, config, id[4..]) is var (src, rel) ? "ext:" + src.Id + "/" + rel : id; }
                catch (KeyNotFoundException) { continue; }   // gibt es nicht: ändert auch nichts
            var name = key[(key.LastIndexOf('/') + 1)..];
            var file = toFile && PhotoMeta.CanWrite(name);
            var ext = key.StartsWith("ext:", StringComparison.Ordinal);
            var there = file && (ext ? GalleryFolders.HasSidecar(db, key[4..]) : PhotoMeta.UsesSidecar(name) && FileMeta.SidecarOf(db, key) != null);
            var sidecar = file && f.HasXmpOnly && (PhotoMeta.UsesSidecar(name) || there);
            // Eine neue Sidecar-Datei geht allen Angaben im Foto vor, auch denen, die nicht darin stehen
            var fresh = sidecar && !there;
            if (Grows(key, false, file && !sidecar)
                || fresh && Grows(key, true, false)
                || sidecar && stems![Stem(key)].Any(other => other != key && (other.StartsWith("ext:", StringComparison.Ordinal) || PhotoMeta.UsesSidecar(other))
                    && (Grows(other, false, false) || fresh && Grows(other, true, false))))
                grows.Add(id);
        }
        return grows;
    }
}
