using System.IO.Compression;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Net.Http.Headers;
using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice;

/// <summary>
/// Der Tresor in der Dateiansicht (docs/tresor-cryptomator-konzept.md, Stufe 3a): Pfade „tresor:“ bzw. „tresor:/Ordner/Datei“
/// über dieselben Wege wie die Dateiablage (/api/files: Liste, Details, Herunterladen, Vorschaubild, Hochladen, Ordner,
/// Löschen, Verschieben und Kopieren auch zwischen Tresor und „Meine Dateien“, ZIP). Nur bei offenem Tresor auf diesem
/// Gerät (sonst 423). Was es im Tresor nicht gibt (Teilen, Favoriten, Versionen, Papierkorb, Suche), bleibt außen vor.
/// </summary>
public static class TresorPaths
{
    public const string Prefix = "tresor:";

    public static bool Is(string? path) => path != null && path.StartsWith(Prefix, StringComparison.Ordinal);

    /// <summary>Pfad im Tresor ohne Vorsatz, ohne Schrägstriche am Rand („Ordner/Datei“, Wurzel "").</summary>
    public static string Rel(string path)
    {
        var rel = path[Prefix.Length..].Trim('/');
        if (rel.Length > 0 && rel.Split('/').Any(p => p is "" or "." or "..")) throw new ArgumentException("Ungültiger Pfad.");
        return rel;
    }

    public static string Show(string rel) => rel.Length == 0 ? Prefix : Prefix + "/" + rel;

    /// <summary>Ist target die Quelle selbst oder ein Ordner darüber? (Pfade im Tresor, ohne führenden Schrägstrich)</summary>
    public static bool SelfOrAncestor(string target, string source)
    {
        string N(string x) => x.Trim('/');
        var t = N(target); var s = N(source);
        return t == s || t.Length == 0 || s.StartsWith(t + "/", StringComparison.Ordinal);
    }

    // [feature:dmsinternal]
    /// <summary>Ablagebereiche des DMS im Tresor (Ablageprofile mit Ziel Tresor).</summary>
    private static IReadOnlyList<Dav.DmsArea> Areas(HttpContext http) => Dav.DmsAreas.Of(http, "tresor");

    /// <summary>Wie der Benutzer ihn sieht („tresor:/[DMS] Rechnungen/…“) → Pfad im Tresor („.dms/&lt;Id&gt;/…“). Roh unter .dms: 404.</summary>
    public static string Rel(HttpContext http, string path) => Dav.DmsAreas.Map(Areas(http), Rel(path));

    /// <summary>Pfad im Tresor → wie der Benutzer ihn sieht.</summary>
    public static string Show(HttpContext http, string rel) =>
        Dav.DmsAreas.ByDir(Areas(http), rel) is { } a ? Show(Dav.DmsAreas.Show(a, rel)) : Show(rel);

    /// <summary>Liegt rel (Pfad im Tresor) in der Ablage des DMS? Darin ändert nur das DMS.</summary>
    internal static bool Locked(string rel) => Dav.DmsAreas.Raw(rel);

    /// <summary>Anlegen, hochladen, überschreiben, umbenennen, verschieben, löschen an rel: nicht in der Ablage des DMS.</summary>
    internal static void Changeable(HttpContext http, string rel)
    {
        if (Locked(rel)) throw new UnauthorizedAccessException(Dav.DmsAreas.Locked);
    }
    // [feature:dmsinternal:else]
    // // Ohne geschützte Ablage: Pfade unverändert, nichts gesperrt
    // public static string Rel(HttpContext http, string path) => Rel(path);
    // public static string Show(HttpContext http, string rel) => Show(rel);
    // internal static bool Locked(string rel) => false;
    // internal static void Changeable(HttpContext http, string rel) { }
    // [/feature:dmsinternal]

    private static string Join(string dir, string name) => dir.Length == 0 ? name : dir + "/" + name;
    private static string? ParentOf(string rel) => rel.Length == 0 ? null : rel.Contains('/') ? rel[..rel.LastIndexOf('/')] : "";
    private static string NameOf(string rel) => rel[(rel.LastIndexOf('/') + 1)..];

    /// <summary>Kennung zum Pfad (0 = Wurzel), null, wenn es ihn nicht gibt.</summary>
    public static long? IdOf(TresorFileStore files, string rel)
    {
        long id = 0;
        foreach (var part in rel.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            var next = files.Child(id, part);
            if (next == null) return null;
            id = next.Id;
        }
        return id;
    }

    /// <summary>Beim Abruf über den Pfad: Noch nicht Eingetragenes (von außen gekommen, nach einer Wiederherstellung) abgleichen wie beim Öffnen des Ordners.</summary>
    private static long? SyncedIdOf(TresorFileStore files, string rel)
    {
        if (IdOf(files, rel) is { } id) return id;
        if (ParentOf(rel) is { } parent) files.ReconciledFolder(parent);
        return IdOf(files, rel);
    }

    /// <summary>Kennung einer Tresor-Datei aus „tresor:&lt;Id&gt;“ (Bildbearbeitung) oder „tresor:/Pfad“ (Dateiansicht); sonst null.</summary>
    public static long? IdOfAny(HttpContext http, string? path)
    {
        if (path == null || !Is(path)) return null;
        if (TresorFiles.IdOfPath(path) is { } id) return id;
        var rel = Rel(http, path);
        return rel.Length == 0 ? null : SyncedIdOf(Files(http), rel) is { } found and > 0 ? found : throw new KeyNotFoundException("Diese Datei gibt es im Tresor nicht.");
    }

    private static TresorFiles.Entry EntryAt(TresorFileStore files, string rel) =>
        SyncedIdOf(files, rel) is { } id and > 0 && files.Find(id) is { } e ? e : throw new KeyNotFoundException("Nicht gefunden.");

    private static FileEntry ToFileEntry(HttpContext http, TresorFiles.Entry e, string rel)
    {
        var at = DateTimeOffset.FromUnixTimeMilliseconds(e.Modified).UtcDateTime;
        return new FileEntry(Show(http, rel), e.IsDir, e.Size, e.Modified.ToString(System.Globalization.CultureInfo.InvariantCulture), e.Mime, at, at, e.Id);
    }

    // [feature:dmsinternal]
    private static object Item(HttpContext http, TresorFiles.Entry e, string rel) => FilesApi.Item(ToFileEntry(http, e, rel), locked: Locked(rel));
    // [feature:dmsinternal:else]
    // private static object Item(HttpContext http, TresorFiles.Entry e, string rel) => FilesApi.Item(ToFileEntry(http, e, rel));
    // [/feature:dmsinternal]

    private static TresorFileStore Files(HttpContext http) => Tresor.Db(http).Files;

    // ---------------- Lesen ----------------

    public static object List(HttpContext http, string path)
    {
        var files = Files(http);
        var rel = Rel(http, path);
        // Was von außen in den Cryptomator-Tresor kam (Cryptomator über Nextcloud, WebDAV), erscheint beim Öffnen des Ordners
        var id = files.ReconciledFolder(rel) ?? (IdOf(files, rel) is { } other && files.Find(other) is { IsDir: false }
            ? throw new ArgumentException("Kein Ordner.") : throw new KeyNotFoundException("Ordner nicht gefunden."));
        var db = http.Space().Db;
        var items = files.Children(id).Where(c => !Locked(Join(rel, c.Name)) || Locked(rel)).Select(c => Item(http, c, Join(rel, c.Name)));
        // [feature:dmsinternal]
        // In der Wurzel: die Ablagebereiche des DMS als „[DMS] Profilname“, nur lesbar
        if (rel.Length == 0)
            foreach (var a in Areas(http))
                if (IdOf(files, a.Dir) is { } aid and > 0 && files.Find(aid) is { IsDir: true } ae) items = items.Append(Item(http, ae, a.Dir));
        // [/feature:dmsinternal]
        return new
        {
            path = Show(http, rel),
            usage = FileStore.Usage(db),
            trash = FileStore.TrashUsage(db),
            versions = FileStore.VersionUsage(db),
            quota = FileStore.Quota(db),
            used = UserStorage.Used(db),
            favorite = false,
            canWrite = !Locked(rel)
            ,
            locked = Locked(rel) ? true : (bool?)null, // [feature:dmsinternal]
            owner = (string?)null,
            mount = (string?)null,
            showOnly = false,
            tresor = true,
            items,
        };
    }

    public static object Info(HttpContext http, string path)
    {
        var files = Files(http);
        var rel = Rel(http, path);
        var id = SyncedIdOf(files, rel) ?? throw new KeyNotFoundException("Nicht gefunden.");
        var e = id == 0 ? new TresorFiles.Entry(0, 0, "Tresor", true, 0, null, null, null, null, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()) : files.Find(id)!;
        long size = e.IsDir ? 0 : e.Size;
        int nFiles = 0, nFolders = 0;
        void Walk(long dir)
        {
            foreach (var c in files.Children(dir))
                if (c.IsDir) { nFolders++; Walk(c.Id); } else { nFiles++; size += c.Size; }
        }
        if (e.IsDir) Walk(id);
        return new
        {
            item = Item(http, e, rel), sha256 = (string?)null, size, files = nFiles, folders = nFolders,
            versions = Array.Empty<object>(), links = Array.Empty<object>(), people = Array.Empty<object>(),
            canWrite = !Locked(rel)
            , showOnly = false, owner = (string?)null, tresor = true,
        };
    }

    public static IResult Download(HttpContext http, string path, bool inline)
    {
        var files = Files(http);
        var e = files.Find(IdOfAny(http, path) ?? 0) ?? throw new KeyNotFoundException("Nicht gefunden.");
        if (e.IsDir) throw new ArgumentException("Ordner lassen sich nicht herunterladen.");
        http.Response.Headers.CacheControl = "no-store";
        // Seitenbilder einer PDF von hier: nicht zwischenspeichern, nur im Arbeitsspeicher rechnen
        PdfPages.MarkSealed(http);
        var (mime, download) = FilesApi.Shown(http, e.Mime, e.Name, inline);
        return Results.Stream(files.OpenRead(e.Id), mime, download, enableRangeProcessing: true);
    }

    public static IResult Thumb(HttpContext http, string path, int? size)
    {
        var files = Files(http);
        var e = files.Find(IdOfAny(http, path) ?? 0) ?? throw new KeyNotFoundException("Nicht gefunden.");
        if (e.IsDir) return Results.NotFound();
        http.Response.Headers.CacheControl = "private, no-store";
        return TresorFiles.ThumbOf(files, e, size) is { } webp ? Results.Bytes(webp, "image/webp") : Results.NotFound();
    }

    /// <summary>Größe einer Datei oder eines Ordners samt Inhalt.</summary>
    public static long SizeOf(HttpContext http, string path)
    {
        var files = Files(http);
        var id = IdOf(files, Rel(http, path)) ?? 0;
        long Walk(long dir) => files.Children(dir).Sum(c => c.IsDir ? Walk(c.Id) : c.Size);
        return id == 0 ? Walk(0) : files.Find(id) is { } e ? (e.IsDir ? Walk(e.Id) : e.Size) : 0;
    }

    public static bool Exists(HttpContext http, string path)
    {
        var rel = Rel(http, path);
        return rel.Length == 0 || IdOf(Files(http), rel) != null;
    }

    // ---------------- Ändern ----------------

    public static IResult Mkdir(HttpContext http, string path)
    {
        var files = Files(http);
        var rel = Rel(http, path);
        Changeable(http, rel);
        var parent = files.ExistingFolder(ParentOf(rel) ?? throw new ArgumentException("Die Wurzel gibt es schon.")) ?? throw new KeyNotFoundException("Ordner nicht gefunden.");
        if (files.SyncedChild(parent, NameOf(rel)) != null)
            return Results.Conflict(new { error = "Diesen Namen gibt es dort schon." });
        var (_, name) = files.CreateFolder(parent, NameOf(rel));
        return Results.Ok(new { path = Show(http, Join(ParentOf(rel)!, name)) });
    }

    public static void Delete(HttpContext http, IEnumerable<string> paths)
    {
        var files = Files(http);
        foreach (var p in paths)
        {
            var rel = Rel(http, p);
            if (rel.Length == 0) throw new ArgumentException("Der Tresor selbst lässt sich hier nicht löschen.");
            Changeable(http, rel);
            if (IdOf(files, rel) is { } id and > 0) files.Delete(id);
        }
        UserStorage.Refresh(http.Space().Db);
    }

    /// <summary>Datei im Tresor speichern (Texteditor, neue Text- oder Office-Datei); etag = Änderungszeit, wie die Liste sie zeigt.</summary>
    public static async Task<IResult> SaveText(HttpContext http, string path, byte[] data, string? etag, bool create, CancellationToken ct, string mime = "text/plain")
    {
        var files = Files(http);
        var rel = Rel(http, path);
        var parent = ParentOf(rel) ?? throw new ArgumentException("Ungültiger Pfad.");
        Changeable(http, rel);
        var id = IdOf(files, rel);
        string tag;
        if (create)
        {
            if (id != null) return Results.Conflict(new { error = "Gibt es schon.", conflict = true });
            var (made, error) = await Store(http, Show(http, parent), NameOf(rel), new MemoryStream(data), mime, "fail", ct);
            if (error != null) return error;
            rel = files.PathOf(made!.Id)!;
            tag = made.Modified.ToString(System.Globalization.CultureInfo.InvariantCulture);
        }
        else
        {
            var e = id is { } i && files.Find(i) is { IsDir: false } f ? f : throw new KeyNotFoundException("Diese Datei gibt es im Tresor nicht.");
            if (etag != null && etag != e.Modified.ToString(System.Globalization.CultureInfo.InvariantCulture))
                return Results.Conflict(new { error = "Die Datei wurde inzwischen geändert.", conflict = true });
            // Noch einmal in der Schreibsperre: Bis dahin kann ein anderer gespeichert haben, auch von außen im Cryptomator-Tresor
            try { tag = (await files.ReplaceAsync(e.Id, new MemoryStream(data), null, null, ct, etag != null ? e.Modified : null)).ToString(System.Globalization.CultureInfo.InvariantCulture); }
            catch (Pim.PreconditionFailedException) { return Results.Conflict(new { error = "Die Datei wurde inzwischen geändert.", conflict = true }); }
        }
        UserStorage.Refresh(http.Space().Db);
        return Results.Ok(new { path = Show(http, rel), etag = tag });
    }

    /// <summary>
    /// Hochladen in einen Ordner des Tresors. Namen mit „/“ (Ordner hochladen) legen die Unterordner an. conflict: replace
    /// (Vorgabe), rename, skip, fail - wie in der Dateiablage.
    /// </summary>
    public static async Task<IResult> Upload(HttpContext http, string path, string? conflict, HttpRequest request, CancellationToken ct)
    {
        var written = new List<object>();
        await foreach (var file in MultipartUpload.Files(request, ct))
        {
            var (entry, error) = await StoreOne(http, path, file.FileName, file.Body, file.ContentType, conflict, ct);
            if (error != null) return error;
            if (entry != null) written.Add(entry);
        }
        UserStorage.Refresh(http.Space().Db);
        return Results.Ok(new { files = written });
    }

    /// <summary>Eine Datei in einen Ordner des Tresors (Hochladen, Abschluss der Teil-Uploads). Eintrag null: übersprungen.</summary>
    public static async Task<(object? Entry, IResult? Error)> StoreOne(HttpContext http, string dirPath, string fileName, Stream body, string? contentType,
        string? conflict, CancellationToken ct)
    {
        var (entry, error) = await Store(http, dirPath, fileName, body, contentType, conflict, ct);
        return (entry == null ? null : Item(http, entry, Files(http).PathOf(entry.Id)!), error);
    }

    /// <summary>Eine Datei neben Vorhandenem speichern (Nummer am Namen, wenn es ihn gibt). Gibt den Pfad zurück, wie ihn die Person sieht.</summary>
    internal static async Task<string> SaveNewAsync(HttpContext http, string dirPath, string name, Stream body, string? mime, CancellationToken ct)
    {
        var (entry, _) = await Store(http, dirPath, name, body, mime, "rename", ct);
        return Show(http, Files(http).PathOf(entry!.Id)!);
    }

    private static async Task<(TresorFiles.Entry? Entry, IResult? Error)> Store(HttpContext http, string dirPath, string fileName, Stream body, string? contentType,
        string? conflict, CancellationToken ct)
    {
        var files = Files(http);
        var space = http.Space();
        var dirRel = Rel(http, dirPath);
        var name = fileName.Replace('\\', '/').Trim('/');
        var sub = ParentOf(name) ?? "";
        var leaf = TresorFiles.CleanName(NameOf(name));
        Changeable(http, Join(Join(dirRel, sub), leaf));
        var parent = files.EnsureFolder(Join(dirRel, sub));
        var existing = await files.SyncedChildAsync(parent, leaf, ct);
        var quota = FileStore.Quota(space.Db);
        var left = quota > 0 ? Math.Max(0, quota - UserStorage.Counted(space.Db)) : long.MaxValue;
        var mime = contentType is { Length: > 0 } c && !c.StartsWith("application/octet-stream") ? c : DavServer.Mime(leaf);
        TresorFiles.Entry result;
        if (existing is { IsDir: false } && conflict is null or "replace")
        {
            await files.ReplaceAsync(existing.Id, body, mime, null, ct);
            result = files.Find(existing.Id)!;
        }
        else if (existing != null && conflict == "skip") return (null, null);
        else if (existing != null && conflict == "fail")
            return (null, Results.Conflict(new { error = "Am Ziel gibt es das schon.", conflict = true, path = Show(http, Join(Join(dirRel, sub), leaf)) }));
        else
        {
            var (id, _) = await files.CreateAsync(parent, leaf, body, mime, ct, left, () => new QuotaExceededException(quota));
            result = files.Find(id)!;
        }
        return (result, null);
    }

    /// <summary>
    /// Verschieben oder kopieren mit mindestens einer Seite im Tresor. In den Tresor verschoben: das Original wird erst entfernt,
    /// wenn alles im Tresor liegt, und dann endgültig (nicht in den Papierkorb - dort läge es unverschlüsselt).
    /// „Ersetzen“ löscht das Vorhandene erst, wenn das Neue vollständig daneben liegt und seinen Platz hat (<see cref="TresorFileStore.Swap"/>).
    /// </summary>
    public static async Task<IResult> Move(HttpContext http, string from, string to, bool copy, string? conflict, CancellationToken ct)
    {
        var fromTresor = Is(from);
        var toTresor = Is(to);
        var files = Files(http);
        var space = http.Space();

        // Ziel klären: Ordner, in den es kommt, und Name
        string toDir = "", toName;
        FileLoc? outside = null; // Ziel in der Ablage, beim Besitzer gesehen
        if (toTresor)
        {
            var rel = Rel(http, to);
            toDir = ParentOf(rel) ?? throw new ArgumentException("Ungültiges Ziel.");
            toName = TresorFiles.CleanName(NameOf(rel));
        }
        else
        {
            var target = FilesApi.Loc(http, to).Creatable();
            if (FileStore.Parent(target.Path) == null) throw new ArgumentException("Ungültiges Ziel.");
            outside = target;
            toName = "";
        }

        if (fromTresor && !copy) Changeable(http, Rel(http, from));
        if (toTresor) Changeable(http, Join(toDir, toName));

        // Ziel schon belegt?
        long? replacedId = null;      // „Ersetzen“ im Tresor: das Vorhandene, das zuletzt geht
        HashSet<(long, long, string, long)>? replacedState = null;
        string? replacedPath = null;  // „Ersetzen“ in der Ablage: der Name, unter dem das Neue am Ende liegt
        var finalName = toName;
        long? source = fromTresor ? SyncedIdOf(files, Rel(http, from)) : null;
        long? existing = toTresor && files.ExistingFolder(toDir) is long into ? (await files.SyncedChildAsync(into, toName, ct))?.Id : null;
        // Nur Groß- und Kleinschreibung ändert sich: Das Vorhandene ist die Quelle selbst, es wird umbenannt und nichts ersetzt
        if (!copy && existing != null && existing == source && files.Find(existing.Value)?.Name != toName) existing = null;
        if (outside is { } there ? FileStore.Get(there.Db, there.Path) != null : existing != null)
        {
            switch (conflict)
            {
                case "skip": return Results.Ok(new { path = to, skipped = true });
                case "rename":
                    if (outside != null) outside = outside with { Path = FileStore.FreeName(outside.Db, outside.Path) };
                    else toName = files.FreeName(IdOf(files, toDir) ?? 0, toName);
                    break;
                case "replace":
                    // Ziel = Quelle oder ein Ordner, der die Quelle enthält: Ersetzen würde die Quelle selbst löschen
                    if (existing is long hit && source is long self && files.Inside(self, hit))
                        return Results.BadRequest(new { error = "Quelle und Ziel sind dieselbe Datei oder der Zielordner enthält die Quelle. Nichts ersetzt." });
                    if (outside != null)
                    {
                        outside.Changeable();
                        replacedPath = outside.Path;
                        outside = outside with { Path = FileStore.FreeName(outside.Db, outside.Path) };
                    }
                    else
                    {
                        files.CheckReplace(existing!.Value);
                        replacedId = existing;
                        // Kopieren kann dauern: Was in dieser Zeit am Vorhandenen geändert wird, darf nicht verloren gehen
                        if (copy || !fromTresor) replacedState = await files.StateAsync(existing.Value, ct);
                        toName = files.FreeName(IdOf(files, toDir) ?? 0, toName);
                    }
                    break;
                default:
                    var folder = outside != null ? FileStore.Get(outside.Db, outside.Path) is { IsDir: true } : files.Find(existing!.Value) is { IsDir: true };
                    return Results.Conflict(new { error = "Am Ziel gibt es das schon.", conflict = true, folder, path = to });
            }
        }

        // Innerhalb des Tresors verschieben: nur das Verzeichnis (und der Speicher) ändert sich
        if (fromTresor && toTresor && !copy)
        {
            var e = EntryAt(files, Rel(http, from));
            var parent = IdOf(files, toDir) ?? throw new KeyNotFoundException("Zielordner nicht gefunden.");
            var name = replacedId is long replaced ? files.Swap(e.Id, parent, replaced, finalName) : files.Move(e.Id, parent, toName);
            return Results.Ok(new { path = Show(http, Join(toDir, name)), skipped = false, replaced = (long?)null, copied = false });
        }

        // Sonst Inhalt für Inhalt kopieren, danach (beim Verschieben) die Quelle entfernen. Bevor dafür etwas gelöscht wird, liest jede
        // neue Datei sich zurück und muss gleich sein. Bricht das Kopieren ab,
        // kommt die schon geschriebene Teilkopie am Ziel wieder weg; die Quelle bleibt unverändert.
        string result;
        long? made = null;   // was das Kopieren im Tresor angelegt hat - über die Kennung, ein Name könnte auch das Vorhandene treffen
        var written = new Dictionary<string, string?>();   // was das Kopieren in der Ablage angelegt hat (Pfad → ETag, Ordner null)
        var copiedOut = false;
        List<string> kept = [];   // beim Verschieben: was an der Quelle geblieben ist
        if (fromTresor)
        {
            var e = EntryAt(files, Rel(http, from));
            // Ein fixiertes Dokument bleibt im Tresor: vor dem Kopieren fragen, sonst läge die Kopie schon entschlüsselt draußen
            if (!copy) files.CheckReplace(e.Id);
            var taken = await files.TakeAsync(e, ct);
            if (files.Find(e.Id) == null) throw new KeyNotFoundException("Nicht gefunden.");   // inzwischen verschoben oder gelöscht
            try
            {
                if (outside == null)
                {
                    var at = files.EnsureFolder(toDir);
                    if (e.IsDir && files.Inside(at, e.Id)) throw new ArgumentException("Ein Ordner lässt sich nicht in sich selbst verschieben oder kopieren.");
                    var id = await CopyWithin(files, e, at, toName, ct, replacedId != null, x => made = x);
                    result = Show(http, Placed(id));
                }
                else
                {
                    await CopyOut(files, e, outside, !copy || replacedPath != null, taken, written, ct);
                    // Das Ersetzte geht in den Papierkorb, das Neue rückt an seine Stelle - in einem Schritt
                    if (replacedPath != null) FileStore.MoveOrCopy(outside.Db, outside.Path, replacedPath, overwrite: true, copy: false);
                    result = outside.Show(replacedPath ?? outside.Path);
                }
            }
            catch (Exception) { RemovePartial(files, outside, made, written); throw; }
            if (!copy) kept = files.DeleteCopied(taken).Select(p => Show(http, p)).ToList();
        }
        else
        {
            var src = FilesApi.Loc(http, from);
            // Aus einem geteilten Ordner heraus wird kopiert - das Original bleibt beim Besitzer
            copiedOut = !copy && src.Shared;
            copy |= copiedOut;
            if (copy) src.NotShowOnly("kopieren"); else src.Changeable();
            var entry = FileStore.Get(src.Db, src.Path) ?? throw new KeyNotFoundException("Nicht gefunden.");
            var taken = new Dictionary<string, string?>();
            try
            {
                // [feature:dmdoc]
                var id = await CopyIn(files, src, entry, files.EnsureFolder(toDir), toName, ct, DmOffice.Dav.DocPublic.For(src), !copy || replacedId != null, taken, x => made = x);
                // [feature:dmdoc:else]
                // var id = await CopyIn(files, src, entry, files.EnsureFolder(toDir), toName, ct, !copy || replacedId != null, taken, x => made = x);
                // [/feature:dmdoc]
                result = Show(http, Placed(id));
            }
            catch (Exception) { RemovePartial(files, null, made, written); throw; }
            // Endgültig, nicht in den Papierkorb: dort läge das Original unverschlüsselt
            if (!copy) kept = FileStore.DeleteCopied(src.Db, src.Path, taken).Select(src.Show).ToList();
        }
        UserStorage.Refresh(space.Db);
        if (kept.Count > 0) return Kept(result, kept);
        return Results.Ok(new { path = result, skipped = false, replaced = (long?)null, copied = copiedOut });

        // Das Neue liegt vollständig im Tresor. Bei „Ersetzen“ nimmt es jetzt den Platz des Vorhandenen ein; scheitert das, ist das
        // Vorhandene unverändert und das Neue kommt wie eine Teilkopie wieder weg. Pfad des Neuen
        string Placed(long id)
        {
            var e = files.Find(id)!;
            return Join(toDir, replacedId is long previous ? files.Swap(id, e.Parent, previous, finalName, replacedState) : e.Name);
        }
    }

    /// <summary>Antwort nach dem Verschieben, wenn an der Quelle inzwischen etwas geändert wurde: Das Neue liegt vollständig am Ziel (path),
    /// kept sind die Dateien, die an der Quelle geblieben sind.</summary>
    internal static IResult Kept(string path, List<string> kept) => Results.Conflict(new
    {
        error = "An der Quelle wurde während des Verschiebens etwas geändert. Das Geänderte bleibt dort, die Kopie liegt am Ziel.", path, kept,
    });

    /// <summary>
    /// Teilkopie nach einem Abbruch entfernen: im Tresor der Eintrag, den das Kopieren angelegt hat (made, null: noch keiner). In der
    /// Ablage nur, was das Kopieren dort geschrieben hat (written): Der Name kann inzwischen jemand anderem gehören. Endgültig - eine
    /// Teilkopie aus dem Tresor gehört nicht in den Papierkorb.
    /// </summary>
    private static void RemovePartial(TresorFileStore files, FileLoc? outside, long? made, Dictionary<string, string?> written)
    {
        try
        {
            if (outside == null)
            {
                if (made is long id) files.Delete(id, discard: true);
            }
            else if (written.Count > 0) FileStore.DeleteCopied(outside.Db, outside.Path, written);
        }
        catch (Exception) { /* Aufräumen ist Zugabe - der ursprüngliche Fehler zählt */ }
    }

    /// <summary>Datei im Tresor anlegen; check: danach zurücklesen und vergleichen, ein Unterschied ist ein Fehler. made meldet die Kennung vor dem Vergleich.</summary>
    private static async Task<long> CreateChecked(TresorFileStore files, long parent, string name, Stream s, string? mime, bool check, CancellationToken ct, Action<long>? made)
    {
        using var read = new CryptomatorPaths.HashingStream(s);
        var (id, _) = await files.CreateAsync(parent, name, check ? read : s, mime, ct);
        made?.Invoke(id);
        if (check) await CryptomatorPaths.RequireSame(read, () => files.OpenRead(id), ct);
        return id;
    }

    /// <summary>Gibt die Kennung der Kopie zurück; made meldet sie, sobald sie angelegt ist (ein Ordner also vor seinem Inhalt).
    /// check: siehe <see cref="CreateChecked"/>.</summary>
    private static async Task<long> CopyWithin(TresorFileStore files, TresorFiles.Entry e, long parent, string toName, CancellationToken ct, bool check, Action<long>? made = null)
    {
        if (e.IsDir)
        {
            var (at, _) = files.CreateFolder(parent, toName);
            made?.Invoke(at);
            foreach (var c in await files.SyncedChildrenAsync(e.Id, null, ct)) await CopyWithin(files, c, at, c.Name, ct, check);
            return at;
        }
        await using var s = files.OpenRead(e.Id);
        return await CreateChecked(files, parent, toName, s, e.Mime, check, ct, made);
    }

    /// <summary>Aus der Ablage hinein. src: der Ort, wie der Benutzer ihn anspricht (seine Rechte gelten auch für alles darunter).
    /// Rückgabe, check und made wie bei <see cref="CopyWithin"/>. taken: was gelesen wurde (Pfad → ETag davor, Ordner null).</summary>
    // [feature:dmdoc]
    private static async Task<long> CopyIn(TresorFileStore files, FileLoc src, FileEntry e, long parent, string toName, CancellationToken ct, bool reader, bool check, Dictionary<string, string?> taken, Action<long>? made = null)
    // [feature:dmdoc:else]
    // private static async Task<long> CopyIn(TresorFileStore files, FileLoc src, FileEntry e, long parent, string toName, CancellationToken ct, bool check, Dictionary<string, string?> taken, Action<long>? made = null)
    // [/feature:dmdoc]
    {
        taken[e.Path] = e.IsDir ? null : e.Etag;
        if (e.IsDir)
        {
            var (at, _) = files.CreateFolder(parent, toName);
            made?.Invoke(at);
            foreach (var c in FileStore.Children(src.Db, e.Path))
            {
                // [feature:dmdoc]
                await CopyIn(files, src, c, at, c.Path[(c.Path.LastIndexOf('/') + 1)..], ct, reader, check, taken);
                // [feature:dmdoc:else]
                // await CopyIn(files, src, c, at, c.Path[(c.Path.LastIndexOf('/') + 1)..], ct, check, taken);
                // [/feature:dmdoc]
            }
            return at;
        }
        // [feature:dmdoc]
        await using var s = DmOffice.Dav.DocPublic.Open(src.Db, e, reader);
        // [feature:dmdoc:else]
        // await using var s = FileStore.OpenRead(src.Db, e.Path);
        // [/feature:dmdoc]
        return await CreateChecked(files, parent, toName, s, e.Mime, check, ct, made);
    }

    /// <summary>Aus dem Tresor in die Dateiablage (bewusstes Herausnehmen, die Oberfläche fragt vorher).
    /// target: beim Besitzer gesehen - bei einem geteilten Ordner oder Teamspeicher also in dessen Ablage.
    /// check: jede Datei danach zurücklesen und vergleichen, ein Unterschied ist ein Fehler. taken: was gelesen wurde, wie es davor dalag.
    /// written: was hier geschrieben wurde (Pfad → ETag, Ordner null).</summary>
    private static async Task CopyOut(TresorFileStore files, TresorFiles.Entry e, FileLoc target, bool check, TresorFileStore.Taken taken, Dictionary<string, string?> written, CancellationToken ct)
    {
        taken.Entries.Add(e);
        target.Creatable();
        if (e.IsDir)
        {
            FileStore.Mkcol(target.Db, target.Path);
            written[target.Path] = null;
            foreach (var c in await files.SyncedChildrenAsync(e.Id, taken, ct)) await CopyOut(files, c, target with { Path = target.Path + "/" + c.Name }, check, taken, written, ct);
        }
        else
        {
            await using var s = files.OpenRead(e.Id);
            using var read = new CryptomatorPaths.HashingStream(s);
            written[target.Path] = await FileStore.PutFreshAsync(target.Db, target.Path, check ? read : s, e.Mime, ct);
            if (check) await CryptomatorPaths.RequireSame(read, () => FileStore.OpenRead(target.Db, target.Path), ct);
        }
    }

    // [feature:dmdoc]
    /// <summary>Dokumente mit internen Spalten an und unter path, so wie der Benutzer sie sieht</summary>
    internal static IEnumerable<string> InternalDocs(HttpContext http, string path)
    {
        var files = Files(http);
        var rel = Rel(http, path);
        IEnumerable<string> Walk(long id, string at) => files.Children(id).SelectMany(c => One(c, Join(at, c.Name)));
        IEnumerable<string> One(TresorFiles.Entry e, string at) => e.IsDir ? Walk(e.Id, at)
            : DmOffice.Dav.DocCopies.IsDoc(e.Name) && DmOffice.Dav.DocCopies.HasInternal(e.Size, () => files.OpenRead(e.Id)) ? [Show(http, at)] : [];
        return (rel.Length == 0 ? Walk(0, "") : One(EntryAt(files, rel), rel)).ToList();
    }
    // [/feature:dmdoc]

    /// <summary>Mehrere Einträge als ZIP (Inhalte entschlüsselt) - gestreamt wie <see cref="Zip.Write"/>.</summary>
    public static async Task Zip(HttpContext http, IReadOnlyList<string> paths, string fileName)
    {
        var files = Files(http);
        var roots = paths.Select(p => EntryAt(files, Rel(http, p))).ToList();
        if (roots.Count == 0) throw new KeyNotFoundException("Nichts zum Herunterladen.");
        http.Response.ContentType = "application/zip";
        http.Response.Headers.ContentDisposition = new ContentDispositionHeaderValue("attachment") { FileNameStar = fileName }.ToString();
        http.Response.Headers["X-Content-Type-Options"] = "nosniff";
        http.Response.Headers.CacheControl = "no-store";
        if (http.Features.Get<IHttpBodyControlFeature>() is { } body) body.AllowSynchronousIO = true;
        await http.Response.StartAsync();
        await using var buffered = new BufferedStream(http.Response.Body, 256 * 1024);
        using (var zip = new ZipArchive(buffered, ZipArchiveMode.Create, leaveOpen: true))
        {
            // [feature:dmdoc]
            void Add(TresorFiles.Entry e, string name, string rel)
            // [feature:dmdoc:else]
            // void Add(TresorFiles.Entry e, string name)
            // [/feature:dmdoc]
            {
                http.RequestAborted.ThrowIfCancellationRequested();
                if (e.IsDir)
                {
                    zip.CreateEntry(name + "/");
                    // [feature:dmdoc]
                    foreach (var c in files.SyncedChildren(e.Id)) Add(c, name + "/" + c.Name, Join(rel, c.Name));
                    // [feature:dmdoc:else]
                    // foreach (var c in files.SyncedChildren(e.Id)) Add(c, name + "/" + c.Name);
                    // [/feature:dmdoc]
                    return;
                }
                var level = DmOffice.Dav.Zip.Packed.Contains(Path.GetExtension(e.Name).ToLowerInvariant()) ? CompressionLevel.NoCompression : CompressionLevel.Fastest;
                // [feature:dmdoc]
                var copy = DmOffice.Dav.DocCopies.Of(http, Prefix + rel);
                if (copy != null) name = DmOffice.Dav.DocCopies.Rename(name, copy);
                // [/feature:dmdoc]
                var entry = zip.CreateEntry(name, level);
                entry.LastWriteTime = DmOffice.Dav.Zip.EntryTime(DateTimeOffset.FromUnixTimeMilliseconds(e.Modified));
                using var target = entry.Open();
                // [feature:dmdoc]
                using var s = copy != null ? new MemoryStream(copy.Data) : files.OpenRead(e.Id);
                // [feature:dmdoc:else]
                // using var s = files.OpenRead(e.Id);
                // [/feature:dmdoc]
                s.CopyTo(target);
            }
            // [feature:dmdoc]
            foreach (var (r, p) in roots.Zip(paths)) Add(r, r.Name, Rel(http, p));
            // [feature:dmdoc:else]
            // foreach (var r in roots) Add(r, r.Name);
            // [/feature:dmdoc]
        }
        await buffered.FlushAsync();
    }
}
