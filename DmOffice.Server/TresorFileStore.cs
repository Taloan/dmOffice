using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice;

/// <summary>
/// Speicher hinter den Tresor-Dateien (docs/tresor-cryptomator-konzept.md, 1 und 3.4): Inhalte und - wo der Speicher einen
/// eigenen Baum hat (Cryptomator) - Ordner, Umbenennen und Verschieben. Pfade im Klartext („Ordner/Name“). Die Kennung im Speicher
/// (<c>files.blob</c>) vergibt der Speicher selbst; ein Speicher mit Baum braucht keine und gibt null zurück.
/// </summary>
public interface ITresorStorage
{
    Task<(string? Ref, long Size)> WriteAsync(string path, Stream data, long maxLength, Func<Exception>? tooLarge, CancellationToken ct);
    /// <summary>Wie <see cref="WriteAsync"/> für eine neue Datei: Was inzwischen unter dem Namen entstanden ist, wird nicht ersetzt.</summary>
    Task<(string? Ref, long Size)> WriteNewAsync(string path, Stream data, long maxLength, Func<Exception>? tooLarge, CancellationToken ct) =>
        WriteAsync(path, data, maxLength, tooLarge, ct);
    Stream OpenRead(string path, string? reference);
    /// <summary>Datei oder Ordner (samt Inhalt) entfernen.</summary>
    void Delete(string path, string? reference, bool isDir);
    /// <summary>Wie <see cref="Delete"/> für den Rest eines abgebrochenen Vorgangs: auch nicht in einen Papierkorb des Speichers.</summary>
    void Discard(string path, string? reference, bool isDir) => Delete(path, reference, isDir);
    void CreateFolder(string path);
    void Move(string from, string to, bool isDir);
    /// <summary>Gibt es den Eintrag im Speicher? null: weiß er nicht.</summary>
    bool? Exists(string path, bool isDir) => null;
    /// <summary>Platz für eine Datei, deren Kennung nicht mehr gebraucht wird (nach Ersetzen).</summary>
    void Release(string? reference);
}

/// <summary>Heutiger Speicher: jede Datei ein Blob im BlobStore des Tresors; der Baum steht nur in der Tabelle files.</summary>
public sealed class BlobTresorStorage(BlobStore blobs) : ITresorStorage
{
    public async Task<(string? Ref, long Size)> WriteAsync(string path, Stream data, long maxLength, Func<Exception>? tooLarge, CancellationToken ct)
    {
        var b = await blobs.WriteAsync(data, maxLength, tooLarge, ct);
        return (b.Id, b.Size);
    }

    public Stream OpenRead(string path, string? reference) =>
        reference != null ? blobs.OpenRead(reference) : new MemoryStream([], writable: false);

    public void Delete(string path, string? reference, bool isDir) => Release(reference);
    public void CreateFolder(string path) { }
    public void Move(string from, string to, bool isDir) { }
    public void Release(string? reference) { if (reference != null) blobs.Delete(reference); }
}

/// <summary>
/// Die Tresor-Dateien: Verzeichnis in der Tabelle files der Tresor-Datenbank (Kennung, Ordner, Name, Größe, Stand), Inhalt im
/// <see cref="ITresorStorage"/>. Alles, was Dateien im Tresor anlegt, liest, ersetzt, verschiebt oder löscht, geht hier durch -
/// Dateibrowser, Office, DMS, Bildbearbeitung, „Kopie aus dem Tresor“. Vorschaubilder bleiben im BlobStore des Tresors.
/// </summary>
public sealed class TresorFileStore(TresorDb db, ITresorStorage storage)
{
    public TresorDb Db => db;
    public ITresorStorage Storage => storage;

    private static long Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    private const string Cols = "id, parent, name, is_dir, size, mime, blob, thumb_small, thumb_large, modified";

    private static TresorFiles.Entry Read(Microsoft.Data.Sqlite.SqliteDataReader r) => new(r.GetInt64(0), r.GetInt64(1), r.GetString(2), r.GetInt64(3) != 0, r.GetInt64(4),
        r.IsDBNull(5) ? null : r.GetString(5), r.IsDBNull(6) ? null : r.GetString(6), r.IsDBNull(7) ? null : r.GetString(7), r.IsDBNull(8) ? null : r.GetString(8), r.GetInt64(9));

    public TresorFiles.Entry? Find(long id) =>
        db.Query($"SELECT {Cols} FROM files WHERE id = $i", Read, ("$i", id)).FirstOrDefault();

    public List<TresorFiles.Entry> Children(long parent) =>
        db.Query($"SELECT {Cols} FROM files WHERE parent = $p ORDER BY is_dir DESC, name COLLATE NOCASE", Read, ("$p", parent));

    public List<(long Id, long Parent, string Name)> Folders() =>
        db.Query("SELECT id, parent, name FROM files WHERE is_dir = 1 ORDER BY name COLLATE NOCASE", r => (r.GetInt64(0), r.GetInt64(1), r.GetString(2)));

    /// <summary>Pfad („Ordner/Unterordner/Name“), null, wenn es den Eintrag nicht gibt. Wurzel: "".</summary>
    public string? PathOf(long id)
    {
        if (id == 0) return "";
        var parts = new List<string>();
        for (var e = Find(id); e != null && parts.Count < Core.Cryptomator.CryptomatorVault.MaxDepth; e = e.Parent == 0 ? null : Find(e.Parent)) parts.Insert(0, e.Name);
        return parts.Count == 0 ? null : string.Join('/', parts);
    }

    /// <summary>
    /// Eintrag im Ordner nach Name, Groß- und Kleinschreibung (auch bei Umlauten) egal; den genau gleichen Namen zuerst.
    /// NOCASE in SQLite gleicht nur a bis z an - Namen darum immer hier und in <see cref="FreeName"/> vergleichen.
    /// </summary>
    public TresorFiles.Entry? Child(long parent, string name, bool folder = false)
    {
        // Umlaute gelten zusammengesetzt und zerlegt (macOS) als gleich, wie im Cryptomator-Tresor
        var plain = name.Normalize();
        var same = Children(parent).Where(c => (c.IsDir || !folder) && string.Equals(c.Name.Normalize(), plain, StringComparison.OrdinalIgnoreCase)).ToList();
        return same.FirstOrDefault(c => c.Name == name) ?? same.FirstOrDefault(c => c.Name.Normalize() == plain) ?? same.FirstOrDefault();
    }

    private static string Join(string parentPath, string name) => parentPath.Length == 0 ? name : parentPath + "/" + name;

    public void RequireFolder(long id)
    {
        if (id != 0 && Find(id) is not { IsDir: true }) throw new KeyNotFoundException("Diesen Ordner gibt es im Tresor nicht.");
    }

    /// <summary>Freier Name im Ordner: „Name (2).ext“ usw.</summary>
    public string FreeName(long parent, string name, long? self = null)
    {
        var taken = db.Query("SELECT name FROM files WHERE parent = $p AND id IS NOT $s", r => r.GetString(0).Normalize(), ("$p", parent), ("$s", self))
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        bool Taken(string n) => taken.Contains(n.Normalize());
        if (!Taken(name)) return name;
        var ext = Path.GetExtension(name);
        var stem = name[..^ext.Length];
        for (var i = 2; ; i++) if (!Taken($"{stem} ({i}){ext}")) return $"{stem} ({i}){ext}";
    }

    /// <summary>
    /// Wie <see cref="FreeName"/>, auch gegen das, was von außen in den Cryptomator-Tresor kam und noch nicht in der Tabelle steht: Ein neuer
    /// Eintrag ersetzte es sonst.
    /// </summary>
    private string FreeInVault(long parent, string name)
    {
        var free = FreeName(parent, name);
        if (!OnlyInVault(parent, free)) return free;
        TryReconcileLocked(parent, free);
        free = FreeName(parent, name);
        // Der Eintrag selbst ist beschädigt und kommt nicht in die Tabelle: im Tresor einen freien Namen suchen
        var ext = Path.GetExtension(name);
        for (var i = 2; OnlyInVault(parent, free); i++) free = FreeName(parent, $"{name[..^ext.Length]} ({i}){ext}");
        return free;
    }

    /// <summary>Liegt im Cryptomator-Tresor etwas unter diesem Namen, das die Tabelle nicht kennt?</summary>
    private bool OnlyInVault(long parent, string name)
    {
        if (storage is not CryptomatorTresorStorage cs || PathOf(parent) is not { } at || Children(parent).Any(c => c.Name.Normalize() == name.Normalize())) return false;
        try { return cs.Vault.CipherFileOf("/" + Join(at, name)) != null || cs.Vault.DirIdOf("/" + Join(at, name)) != null; }
        catch (DirectoryNotFoundException) { return false; }
    }

    /// <summary>Ordner abgleichen. Verhindert das ein anderer, beschädigter Eintrag darin, kommt wenigstens dieser Name in die Tabelle.</summary>
    private void TryReconcileLocked(long dir, string name)
    {
        try { ReconcileLocked(dir); }
        catch (Exception x) when (x is FormatException or System.Security.Cryptography.CryptographicException)
        {
            try { AdoptLocked(dir, name.Normalize()); }
            catch (Exception y) when (y is FormatException or EndOfStreamException or System.Security.Cryptography.CryptographicException) { /* er selbst ist beschädigt */ }
        }
    }

    private void AdoptLocked(long dir, string name)
    {
        if (storage is not CryptomatorTresorStorage { Vault: var vault } || !OnlyInVault(dir, name) || Child(dir, name) != null) return;
        if (dir == 0 && string.Equals(name, Internal, StringComparison.OrdinalIgnoreCase)) return;
        var at = "/" + Join(PathOf(dir)!, name);
        var isDir = vault.DirIdOf(at) != null;
        long size = 0;
        if (!isDir)
        {
            using var s = vault.OpenRead(at);
            size = s.Length;
        }
        db.Exec("INSERT INTO files(parent, name, is_dir, size, mime, modified, created) VALUES($p, $n, $d, $s, $m, $t, $t)",
            ("$p", dir), ("$n", name), ("$d", isDir ? 1 : 0), ("$s", size), ("$m", isDir ? null : DavServer.Mime(name)), ("$t", Now()));
    }

    /// <summary>Wie <see cref="Child"/>; kennt der Cryptomator-Tresor den Namen und die Tabelle nicht, wird der Ordner vorher abgeglichen.</summary>
    internal async Task<TresorFiles.Entry?> SyncedChildAsync(long parent, string name, CancellationToken ct)
    {
        if (Child(parent, name) is { } known) return known;
        if (!OnlyInVault(parent, name)) return null;
        await gate.WaitAsync(ct);
        try { TryReconcileLocked(parent, name); }
        finally { gate.Release(); }
        return Child(parent, name);
    }

    /// <summary>Wie <see cref="SyncedChildAsync"/>; folder: nur Ordner.</summary>
    internal TresorFiles.Entry? SyncedChild(long parent, string name, bool folder = false)
    {
        if (Child(parent, name, folder) is { } known) return known;
        if (!OnlyInVault(parent, name)) return null;
        gate.Wait();
        try { TryReconcileLocked(parent, name); }
        finally { gate.Release(); }
        return Child(parent, name, folder);
    }

    /// <summary>In der obersten Ebene liegen die internen Daten (.dmoffice) - der Name ist dort vergeben.</summary>
    public const string Internal = ".dmoffice";

    private static string Allowed(long parent, string name)
    {
        var clean = TresorFiles.CleanName(name);
        if (parent == 0 && string.Equals(clean, Internal, StringComparison.OrdinalIgnoreCase)) throw new ArgumentException("Dieser Name ist für interne Daten des Tresors vergeben.");
        return clean;
    }

    /// <summary>
    /// Schreibende Wege und der Abgleich mit dem Cryptomator-Tresor laufen nacheinander: sonst sähe ein Abgleich mitten in einem
    /// Verschieben die Datei im Tresor schon am neuen Ort, in der Tabelle noch am alten.
    /// </summary>
    private readonly SemaphoreSlim gate = new(1, 1);

    /// <summary>Beim Schließen: laufendes Schreiben fertig werden lassen, höchstens so lange. true: angehalten bis <see cref="Resume"/>.</summary>
    internal bool Pause(TimeSpan wait) => gate.Wait(wait);
    internal void Resume() => gate.Release();



    /// <summary>Ordner unter freiem Namen anlegen; gibt Id und Namen zurück.</summary>
    public (long Id, string Name) CreateFolder(long parent, string name)
    {
        gate.Wait();
        try { return CreateFolderLocked(parent, name); }
        finally { gate.Release(); }
    }

    private (long Id, string Name) CreateFolderLocked(long parent, string name)
    {
        RequireFolder(parent);
        var free = FreeInVault(parent, Allowed(parent, name));
        storage.CreateFolder(Join(PathOf(parent)!, free));
        var id = Convert.ToInt64(db.Scalar("INSERT INTO files(parent, name, is_dir, modified, created) VALUES($p, $n, 1, $t, $t) RETURNING id",
            ("$p", parent), ("$n", free), ("$t", Now())));
        return (id, free);
    }

    /// <summary>Ordner nach Pfad („Dokumente/Finanzamt/2025“), fehlende werden angelegt. Gibt die Id zurück (0 = Wurzel).</summary>
    public long EnsureFolder(string path)
    {
        long parent = 0;
        foreach (var raw in path.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            var name = TresorFiles.CleanName(raw);
            parent = SyncedChild(parent, name, folder: true)?.Id ?? CreateFolder(parent, name).Id;
        }
        return parent;
    }

    /// <summary>Wie <see cref="EnsureFolder"/>, ohne etwas anzulegen; null, wenn es den Ordner nicht gibt.</summary>
    internal long? ExistingFolder(string path)
    {
        long parent = 0;
        foreach (var name in path.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            if (SyncedChild(parent, name, folder: true) is not { } next) return null;
            parent = next.Id;
        }
        return parent;
    }

    /// <summary>Neue Datei unter freiem Namen; gibt Id und den vergebenen Namen zurück.</summary>
    public async Task<(long Id, string Name)> CreateAsync(long parent, string name, Stream data, string? mime, CancellationToken ct,
        long maxLength = long.MaxValue, Func<Exception>? tooLarge = null, long? stamp = null)
    {
        await gate.WaitAsync(ct);
        try { return await CreateLockedAsync(parent, name, data, mime, ct, maxLength, tooLarge, stamp); }
        finally { gate.Release(); }
    }

    private async Task<(long Id, string Name)> CreateLockedAsync(long parent, string name, Stream data, string? mime, CancellationToken ct,
        long maxLength, Func<Exception>? tooLarge, long? stamp)
    {
        RequireFolder(parent);
        var free = FreeInVault(parent, Allowed(parent, name));
        var (reference, size) = await storage.WriteNewAsync(Join(PathOf(parent)!, free), data, maxLength, tooLarge, ct);
        var t = stamp ?? Now();
        var id = Convert.ToInt64(db.Scalar("INSERT INTO files(parent, name, is_dir, size, mime, blob, modified, created) VALUES($p, $n, 0, $s, $m, $b, $t, $t) RETURNING id",
            ("$p", parent), ("$n", free), ("$s", size), ("$m", mime), ("$b", reference), ("$t", t)));
        return (id, free);
    }

    /// <summary>Inhalt einer Datei ersetzen (Office, Bildbearbeitung): neuer Inhalt, Vorschaubilder weg, neuer Stand. Gibt den Stand zurück.</summary>
    /// <param name="expected">Bekannter Stand: Ist es inzwischen ein anderer, bleibt die Datei (<see cref="Pim.PreconditionFailedException"/>)</param>
    public async Task<long> ReplaceAsync(long id, Stream data, string? mime, long? stamp, CancellationToken ct, long? expected = null)
    {
        await gate.WaitAsync(ct);
        try { return await ReplaceLockedAsync(id, data, mime, stamp, expected, ct); }
        finally { gate.Release(); }
    }

    /// <summary>
    /// Fixierte Dokumente im Tresor: Solange er offen ist, sperrt dmOffice Ändern und Löschen. Dateien eines Cryptomator-Tresors
    /// lassen sich außerhalb von dmOffice verändern; das kann diese Sperre nicht verhindern.
    /// </summary>
    private void GuardFixed(long id)
    {
        if (DmOffice.Dav.FileStore.InSystemAccess) return;
        if (IsFixed(id))
            throw new DmOffice.Dav.DavForbiddenException("Hier liegt ein fixiertes Dokument. Es lässt sich nicht ändern oder löschen, solange die Fixierung besteht.");
    }

    /// <summary>Ist es ein fixiertes Dokument oder ein Ordner mit einem darin?</summary>
    internal bool IsFixed(long id) =>
        db.Scalar("SELECT 1 FROM pragma_table_info('dms_docs') WHERE name = 'fixed'") != null
        && db.Scalar(@"WITH RECURSIVE tree(id) AS (SELECT $i UNION ALL SELECT f.id FROM files f JOIN tree t ON f.parent = t.id)
                SELECT 1 FROM dms_docs d JOIN tree t ON t.id = d.fileid WHERE d.fixed = 1 LIMIT 1", ("$i", id)) != null;

    private async Task<long> ReplaceLockedAsync(long id, Stream data, string? mime, long? stamp, long? expected, CancellationToken ct)
    {
        if (expected != null) CheckLocked(id, expected.Value);
        GuardFixed(id);
        var e = Find(id) is { IsDir: false } f ? f : throw new KeyNotFoundException("Diese Datei gibt es im Tresor nicht.");
        var (reference, size) = await storage.WriteAsync(PathOf(id)!, data, long.MaxValue, null, ct);
        var now = Math.Max(stamp ?? Now(), e.Modified + 1);
        db.Exec("UPDATE files SET blob = $b, size = $s, mime = COALESCE($m, mime), thumb_small = NULL, thumb_large = NULL, modified = $t WHERE id = $i",
            ("$b", reference), ("$s", size), ("$m", mime), ("$t", now), ("$i", id));
        if (e.Blob != reference) storage.Release(e.Blob);
        foreach (var t in new[] { e.ThumbSmall, e.ThumbLarge }) if (t != null) db.Blobs.Delete(t);
        return now;
    }

    public Stream OpenRead(long id) =>
        Find(id) is { IsDir: false } e ? storage.OpenRead(PathOf(id)!, e.Blob) : throw new KeyNotFoundException("Diese Datei gibt es im Tresor nicht.");

    public byte[] ReadAll(long id)
    {
        using var s = OpenRead(id);
        using var m = new MemoryStream();
        s.CopyTo(m);
        return m.ToArray();
    }

    /// <summary>Liegt <paramref name="folder"/> in <paramref name="id"/> (Verschieben in sich selbst verhindern)?</summary>
    internal bool Inside(long folder, long id)
    {
        for (var f = folder; f != 0; f = Find(f)?.Parent ?? 0) if (f == id) return true;
        return false;
    }

    /// <summary>Umbenennen und/oder verschieben; der Name wird frei gemacht. Gibt den vergebenen Namen zurück.</summary>
    public string Move(long id, long parent, string? newName)
    {
        gate.Wait();
        try { return MoveLocked(id, parent, newName); }
        finally { gate.Release(); }
    }

    private string MoveLocked(long id, long parent, string? newName)
    {
        var e = Find(id) ?? throw new KeyNotFoundException("Das gibt es im Tresor nicht.");
        RequireFolder(parent);
        if (e.IsDir && Inside(parent, id)) throw new ArgumentException("Ein Ordner kann nicht in sich selbst verschoben werden.");
        var name = FreeName(parent, newName != null ? Allowed(parent, newName) : Allowed(parent, e.Name), id);
        var from = PathOf(id)!;
        var to = Join(PathOf(parent)!, name);
        if (from != to) MoveSure(from, to, e.IsDir);
        try { db.Exec("UPDATE files SET parent = $p, name = $n, modified = $t WHERE id = $i", ("$p", parent), ("$n", name), ("$t", Now()), ("$i", id)); }
        catch (Exception)
        {
            // Tabelle und Speicher sollen denselben Ort nennen
            if (from != to) try { MoveSure(to, from, e.IsDir); } catch (Exception) { /* der ursprüngliche Fehler zählt */ }
            throw;
        }
        return name;
    }

    /// <summary>Umbenennen auf einem Speicher, dessen Antwort ausbleiben kann: Liegt der Eintrag danach nur noch unter dem neuen Namen,
    /// hat es geklappt.</summary>
    private void MoveSure(string from, string to, bool isDir)
    {
        try { storage.Move(from, to, isDir); }
        catch (Exception)
        {
            bool done;
            try { done = storage.Exists(from, isDir) == false && storage.Exists(to, isDir) == true; } catch (Exception) { done = false; }
            if (!done) throw;
        }
    }

    /// <summary>Ersetzen gescheitert, das Alte liegt unter dem Namen dahinter.</summary>
    internal const string SwapAside = "Das Ersetzen ist fehlgeschlagen. Der bisherige Stand liegt daneben unter dem Namen: ";
    /// <summary>Ersetzen gescheitert, und der Speicher sagt nicht, ob er das Alte schon umbenannt hat.</summary>
    internal const string SwapUnsure = "Das Ersetzen ist fehlgeschlagen. Fehlt der bisherige Stand, liegt er daneben unter dem Namen: ";

    /// <summary>Verschieben bzw. umbenennen nach Pfad (Ordner werden angelegt); gibt den neuen Pfad zurück.</summary>
    public string MoveTo(long id, string path)
    {
        var slash = path.LastIndexOf('/');
        var parent = slash < 0 ? 0 : EnsureFolder(path[..slash]);
        Move(id, parent, path[(slash + 1)..]);
        return PathOf(id)!;
    }

    /// <summary>Darf der Eintrag ersetzt werden? Vor dem Kopieren fragen, nicht erst, wenn das Neue schon daliegt.</summary>
    public void CheckReplace(long id) => GuardFixed(id);

    /// <summary>
    /// „Ersetzen“: Der Eintrag id liegt vollständig im Tresor und bekommt Platz und Namen von previous. Das Alte rückt dafür beiseite und
    /// wird erst gelöscht, wenn das Neue an seinem Platz ist. Scheitert ein Schritt, liegen beide wieder da, wo sie waren. Gelingt auch
    /// das nicht, nennt der Fehler den Namen, unter dem das Alte liegt.
    /// </summary>
    /// <param name="expected">Stand von previous (<see cref="StateAsync"/>), bevor das Neue geschrieben wurde: Hat er sich geändert, bleibt
    /// previous (<see cref="DavConflictException"/>)</param>
    public string Swap(long id, long parent, long previous, string name, HashSet<(long, long, string, long)>? expected = null)
    {
        gate.Wait();
        try
        {
            GuardFixed(previous);
            var fresh = Find(id) ?? throw new KeyNotFoundException("Das gibt es im Tresor nicht.");
            var same = expected == null || StateLocked(previous).SetEquals(expected);
            var old = Find(previous) ?? throw new KeyNotFoundException("Das gibt es im Tresor nicht.");
            if (!same) throw new DavConflictException("Am Ziel wurde inzwischen etwas geändert. Es wurde nichts ersetzt.");
            var result = name;
            var placed = false;
            var aside = FreeName(old.Parent, old.Name);
            try { aside = MoveLocked(previous, old.Parent, aside); }
            catch (Exception e)
            {
                bool? still;
                try { still = storage.Exists(PathOf(previous)!, old.IsDir); } catch (Exception) { still = false; }
                if (still != false) throw;
                throw new IOException(SwapUnsure + aside, e);
            }
            try
            {
                result = MoveLocked(id, parent, name);
                placed = true;
                storage.Delete(PathOf(previous)!, old.Blob, old.IsDir);
            }
            catch (Exception e)
            {
                // Der Eintrag ist schon weg, nur sein Inhalt ließ sich nicht ganz entfernen: Das Neue bleibt
                if (!placed || !Gone(previous, old.IsDir))
                {
                    try { if (placed) PutBack(fresh); PutBack(old); }
                    catch (Exception) { throw new IOException(SwapAside + aside, e); }
                    throw;
                }
            }
            try { Forget(old); }
            catch (Microsoft.Data.Sqlite.SqliteException) { /* ersetzt ist es; die Zeile räumt der Abgleich weg */ }
            return result;
        }
        finally { gate.Release(); }
    }

    private void PutBack(TresorFiles.Entry e)
    {
        MoveLocked(e.Id, e.Parent, e.Name);
        db.Exec("UPDATE files SET modified = $t WHERE id = $i", ("$t", e.Modified), ("$i", e.Id));
    }

    /// <summary>Liegt der Eintrag im Cryptomator-Tresor nicht mehr? Im Zweifel nein.</summary>
    private bool Gone(long id, bool isDir)
    {
        if (PathOf(id) is not { } path) return false;
        try { return storage.Exists(path, isDir) == false; }
        catch (Exception) { return false; }
    }

    /// <summary>Hat der Eintrag noch diesen Stand, auch nach einer Änderung von außen im Cryptomator-Tresor?</summary>
    private void CheckLocked(long id, long expected)
    {
        if (Find(id) is { } known) SettleLocked(known.Parent);
        if (Find(id)?.Modified != expected) throw new Pim.PreconditionFailedException();
    }

    /// <summary><see cref="ReconcileLocked"/>; verhindert ein beschädigter Eintrag den Abgleich, gilt die Tabelle.</summary>
    private void SettleLocked(long dir)
    {
        try { ReconcileLocked(dir); }
        catch (Exception x) when (x is FormatException or System.Security.Cryptography.CryptographicException) { }
    }

    /// <summary>Stand eines Eintrags samt Inhalt, für <see cref="Swap"/>: Was sich danach darin ändert, wird nicht mit ersetzt.</summary>
    internal async Task<HashSet<(long, long, string, long)>> StateAsync(long id, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            return StateLocked(id);
        }
        finally { gate.Release(); }
    }

    private HashSet<(long, long, string, long)> StateLocked(long id)
    {
        var state = new HashSet<(long, long, string, long)>();
        if (Find(id) is { } known) SettleLocked(known.Parent);
        if (Find(id) is { } top) Add(top);
        return state;

        void Add(TresorFiles.Entry e)
        {
            state.Add((e.Id, e.Parent, e.Name, e.IsDir ? 0 : e.Modified));
            if (!e.IsDir) return;
            SettleLocked(e.Id);
            foreach (var c in Children(e.Id)) Add(c);
        }
    }

    /// <summary>Datei oder Ordner samt Inhalt endgültig löschen (im Tresor gibt es keinen Papierkorb).</summary>
    /// <param name="discard">Rest eines abgebrochenen Vorgangs: auch nicht in den Papierkorb von Sanctum</param>
    /// <param name="expected">Bekannter Stand (<see cref="TresorFiles.Entry.Modified"/>): Ist es inzwischen ein anderer, bleibt die Datei
    /// (<see cref="Pim.PreconditionFailedException"/>)</param>
    public void Delete(long id, bool discard = false, long? expected = null)
    {
        gate.Wait();
        try
        {
            if (expected != null) CheckLocked(id, expected.Value);
            var e = Find(id) ?? throw new KeyNotFoundException("Das gibt es im Tresor nicht.");
            GuardFixed(id);
            if (discard) storage.Discard(PathOf(id)!, e.Blob, e.IsDir);
            else storage.Delete(PathOf(id)!, e.Blob, e.IsDir);
            Forget(e);
        }
        finally { gate.Release(); }
    }

    /// <summary>Was beim Herausnehmen gelesen wurde (<see cref="TakeAsync"/>, <see cref="SyncedChildrenAsync"/>), für <see cref="DeleteCopied"/>.</summary>
    internal sealed class Taken
    {
        /// <summary>Die Einträge, wie sie vor dem Lesen dalagen; zuerst die Quelle selbst, jeder Ordner vor seinem Inhalt.</summary>
        public readonly List<TresorFiles.Entry> Entries = [];
        /// <summary>Im Cryptomator-Tresor: die verschlüsselten Dateien der Quelle selbst (Ort, Stand vor dem Lesen).</summary>
        internal (string Node, Dictionary<string, string?> Known) Root = ("", []);
        /// <summary>Im Cryptomator-Tresor je Ordner sein Inhaltsordner: Ort, Stand vor dem Lesen, Ort jedes Eintrags der Tabelle (Kennung → Ort).</summary>
        internal readonly Dictionary<long, (string Dir, Dictionary<string, string?> Known, Dictionary<long, string> Nodes)> Content = [];
    }

    /// <summary>Beginn des Herausnehmens: Stand der Quelle festhalten, bevor etwas gelesen wird.</summary>
    internal async Task<Taken> TakeAsync(TresorFiles.Entry source, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            var taken = new Taken();
            if (storage is CryptomatorTresorStorage { Vault: { Store: FileStoreVaultFiles vault } v } && PathOf(source.Id) is { } path)
            {
                var node = v.NodeFor("/" + path);
                taken.Root = (node, vault.Known(node));
            }
            return taken;
        }
        finally { gate.Release(); }
    }

    /// <summary>
    /// Nach dem Kopieren die Quelle löschen: nur, was noch so daliegt, wie es kopiert wurde. Geändertes, Verschobenes und neu
    /// Hinzugekommenes bleibt samt seinen Ordnern. Ebenso, was die Tabelle nicht aufnimmt (gleicher Name in anderer Schreibweise,
    /// Konfliktkopie, unlesbarer Name).
    /// </summary>
    /// <returns>Pfade der Dateien, die geblieben sind (nur Ordner: der Ordner selbst); leer, wenn alles gelöscht ist</returns>
    internal List<string> DeleteCopied(Taken taken)
    {
        var copied = taken.Entries;
        var root = copied[0].Id;
        gate.Wait();
        try
        {
            if (Find(root) is not { } top) return [];
            GuardFixed(root);

            // Noch am selben Ort und unverändert?
            var same = new HashSet<long>();
            foreach (var c in copied)
                if (Find(c.Id) is { } now && now.IsDir == c.IsDir && now.Parent == c.Parent && now.Name == c.Name
                    && (c.IsDir || now.Modified == c.Modified) && (c.Id == root || same.Contains(c.Parent))) same.Add(c.Id);
            var more = new List<string>();   // was geblieben ist und nicht in der Tabelle steht
            if (storage is CryptomatorTresorStorage cs)
            {
                DeleteInVault(taken, same, cs.Vault.Store as FileStoreVaultFiles ?? throw new NotSupportedException());
                foreach (var dir in copied.Where(c => c.IsDir && Find(c.Id) != null).Select(c => c.Id))
                    try
                    {
                        ReconcileLocked(dir);
                        more.AddRange(Unlisted(dir));
                    }
                    catch (DirectoryNotFoundException) { /* im Speicher schon weg */ }
                    catch (Exception) { if (PathOf(dir) is { } unread) more.Add(unread); }
                // Von außen verschoben oder gelöscht: Die Zeile entfällt mit dem Abgleich des Ordners darüber
                try { ReconcileLocked(top.Parent); } catch (Exception) { /* beim nächsten Öffnen */ }
            }
            else Clear(top);

            if (Find(root) == null) return [];
            IEnumerable<TresorFiles.Entry> Files(TresorFiles.Entry e) => e.IsDir ? Children(e.Id).SelectMany(Files) : [e];
            var left = Files(top).Select(f => PathOf(f.Id)!).Concat(more).Distinct().ToList();
            return left.Count > 0 ? left : [PathOf(root)!];

            bool Whole(TresorFiles.Entry e) => same.Contains(e.Id) && (!e.IsDir || Children(e.Id).All(Whole));
            void Clear(TresorFiles.Entry e)
            {
                if (Whole(e))
                {
                    storage.Delete(PathOf(e.Id)!, e.Blob, e.IsDir);
                    Forget(e);
                }
                else if (e.IsDir && same.Contains(e.Id)) foreach (var c in Children(e.Id)) Clear(c);
            }
        }
        finally { gate.Release(); }
    }

    /// <summary>
    /// <see cref="DeleteCopied"/> im Cryptomator-Tresor. Dort schreiben andere Programme, ohne auf diese Klasse zu warten: Verglichen wird
    /// deshalb der Stand der verschlüsselten Dateien, je Inhaltsordner in derselben Schreibsperre wie das Löschen, von unten nach oben.
    /// </summary>
    private void DeleteInVault(Taken taken, HashSet<long> same, FileStoreVaultFiles vault)
    {
        var inside = taken.Entries.Skip(1).ToLookup(e => e.Parent);
        var top = taken.Entries[0];
        if (same.Contains(top.Id) && taken.Root.Known.Count > 0 && (!top.IsDir || Emptied(top, taken.Root.Known)) && vault.DeleteKnown(taken.Root.Node, taken.Root.Known)) Forget(top);

        // Inhalt eines Ordners löschen; true, wenn nichts davon geblieben ist. node: Stand seines Eintrags im Ordner darüber
        bool Emptied(TresorFiles.Entry dir, Dictionary<string, string?> node)
        {
            // Inzwischen verschoben, umbenannt oder gegen einen anderen getauscht: samt Inhalt stehen lassen
            if (!same.Contains(dir.Id) || !taken.Content.TryGetValue(dir.Id, out var content) || !vault.Unchanged(node)) return false;
            Dictionary<string, string?> Node(TresorFiles.Entry e) => vault.Part(content.Known, content.Nodes[e.Id]);
            var parts = inside[dir.Id].Where(e => content.Nodes.ContainsKey(e.Id)).ToList();
            var gone = parts.FindAll(e => e.IsDir ? Emptied(e, Node(e)) : same.Contains(e.Id));
            // Beim Kopieren lag dort noch etwas, das nicht mitkam?
            var names = parts.Select(e => content.Nodes[e.Id][(content.Dir.Length + 1)..]).Append(Core.Cryptomator.VaultNames.DirIdBackup).ToHashSet(StringComparer.Ordinal);
            if (gone.Count == parts.Count && vault.NamesIn(content.Known, content.Dir).All(names.Contains) && vault.DeleteKnown(content.Dir, content.Known)) return true;
            foreach (var e in gone)
                if (vault.DeleteKnown(content.Nodes[e.Id], Node(e))) Forget(e);
            return false;
        }
    }

    /// <summary>Was im Cryptomator-Tresor in diesem Ordner liegt, nach dem Abgleich aber nicht in der Tabelle steht. Lässt sich ein Eintrag
    /// nicht einmal benennen (fremde oder unlesbare Namen), steht dafür der Ordner selbst.</summary>
    private List<string> Unlisted(long dir)
    {
        if (storage is not CryptomatorTresorStorage cs || PathOf(dir) is not { } at) return [];
        var rows = Children(dir).Select(e => e.Name).ToHashSet(StringComparer.Ordinal);
        var named = cs.Vault.List("/" + at);
        var all = cs.Vault.Store.List(Core.Cryptomator.VaultNames.DirPath(cs.Vault.Key, cs.Vault.DirIdOf("/" + at)!))
            .Count(n => n.Name != Core.Cryptomator.VaultNames.DirIdBackup);
        // Eine Konfliktkopie kann heißen wie ein Eintrag der Tabelle: jeder Name zählt nur einmal als bekannt
        var more = named.GroupBy(e => e.Name, StringComparer.Ordinal).SelectMany(g => g.Skip(rows.Contains(g.Key) ? 1 : 0)).Select(e => Join(at, e.Name)).ToList();
        if (all > named.Count) more.Add(at);
        return more;
    }

    // ---------------- Abgleich mit dem Cryptomator-Tresor ----------------

    /// <summary>
    /// Inhalt eines Ordners vor dem Herausnehmen, frisch abgeglichen: Was von außen hineinkam, kommt mit. Wartet auf laufendes Schreiben.
    /// Verhindert ein beschädigter Eintrag den Abgleich, gilt die Tabelle. taken hält dazu den Stand der verschlüsselten Dateien fest.
    /// </summary>
    internal async Task<List<TresorFiles.Entry>> SyncedChildrenAsync(long dir, Taken? taken, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            SettleLocked(dir);
            var rows = Children(dir);
            if (taken != null && storage is CryptomatorTresorStorage { Vault: { Store: FileStoreVaultFiles vault } v } && PathOf(dir) is { } path && v.DirIdOf("/" + path) is { } id)
            {
                var at = Core.Cryptomator.VaultNames.DirPath(v.Key, id);
                string Node(string name)
                {
                    var full = Core.Cryptomator.VaultNames.Encrypt(v.Key, name, id);
                    return at + "/" + (Core.Cryptomator.VaultNames.Shorten(full, v.ShorteningThreshold) ?? full);
                }
                taken.Content[dir] = (at, vault.Known(at), rows.ToDictionary(r => r.Id, r => Node(r.Name)));
            }
            return rows;
        }
        finally { gate.Release(); }
    }

    /// <summary>Wie <see cref="SyncedChildrenAsync"/> beim Kopieren und Herunterladen, wo die Quelle bleibt.</summary>
    internal List<TresorFiles.Entry> SyncedChildren(long dir)
    {
        gate.Wait();
        try
        {
            SettleLocked(dir);
            return Children(dir);
        }
        finally { gate.Release(); }
    }

    /// <summary>
    /// Ordner mit dem Cryptomator-Tresor abgleichen: Was von außen hineinkam (Cryptomator über Nextcloud oder WebDAV), kommt in die
    /// Tabelle; was dort fehlt, fliegt aus der Tabelle (der Inhalt ist im Tresor schon weg); eine geänderte Größe gilt neu, die
    /// Vorschaubilder fallen weg. Die internen Daten (<see cref="Internal"/>) bleiben außen vor. Läuft gerade ein Schreiben, beim
    /// nächsten Mal. Verglichen wird nur die Größe: eine von außen geänderte Datei gleicher Größe behält Stand und Vorschaubilder.
    /// </summary>
    public void Reconcile(long dir)
    {
        if (storage is not CryptomatorTresorStorage cs) return;
        if (!gate.Wait(0)) return;
        try { ReconcileLocked(dir); }
        finally { gate.Release(); }
    }

    private void ReconcileLocked(long dir)
    {
        if (storage is not CryptomatorTresorStorage cs) return;
        if (PathOf(dir) is not { } path) return;
        var vault = cs.Vault;
        List<Core.Cryptomator.CryptomatorVault.Entry> inVault;
        try { inVault = vault.List("/" + path); }
        catch (DirectoryNotFoundException) { return; }
        if (dir == 0) inVault.RemoveAll(e => string.Equals(e.Name, Internal, StringComparison.OrdinalIgnoreCase));
        // Ein Ordner anstelle einer gleichnamigen Datei (oder umgekehrt) ist etwas Neues
        var names = inVault.Select(e => (e.Name, e.IsDir)).ToHashSet();
        var rows = Children(dir);
        // Früher so eingetragen, wie macOS sie schickt: Zerlegte Umlaute heißen im Tresor zusammengesetzt. Der Eintrag behält seine Kennung
        var taken = rows.Select(r => r.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
        foreach (var r in rows.Where(r => !names.Contains((r.Name, r.IsDir)) && names.Contains((r.Name.Normalize(), r.IsDir))))
            if (taken.Add(r.Name.Normalize())) db.Exec("UPDATE files SET name = $n WHERE id = $i", ("$n", r.Name.Normalize()), ("$i", r.Id));
        rows = Children(dir);
        foreach (var r in rows.Where(r => !names.Contains((r.Name, r.IsDir)))) Forget(r);
        var known = rows.Where(r => names.Contains((r.Name, r.IsDir))).ToDictionary(r => r.Name, StringComparer.Ordinal);
        foreach (var e in inVault)
        {
            var at = Join(path, e.Name);
            if (known.TryGetValue(e.Name, out var r))
            {
                if (!e.IsDir && !r.IsDir && r.Size != e.Size)
                {
                    db.Exec("UPDATE files SET size = $s, modified = $t, thumb_small = NULL, thumb_large = NULL WHERE id = $i",
                        ("$s", e.Size), ("$t", Math.Max(Millis(e.Modified), r.Modified + 1)), ("$i", r.Id));
                    foreach (var t in new[] { r.ThumbSmall, r.ThumbLarge }) if (t != null) db.Blobs.Delete(t);
                }
                continue;
            }
            // Gleicher Name in anderer Schreibweise schon da, oder über den Namen nicht erreichbar (Konfliktkopie): auslassen
            if (known.Keys.Any(k => string.Equals(k, e.Name, StringComparison.OrdinalIgnoreCase))) continue;
            if (e.IsDir ? vault.DirIdOf("/" + at) == null : vault.CipherFileOf("/" + at) == null) continue;
            var id = Convert.ToInt64(db.Scalar("INSERT INTO files(parent, name, is_dir, size, mime, modified, created) VALUES($p, $n, $d, $s, $m, $t, $t) RETURNING id",
                ("$p", dir), ("$n", e.Name), ("$d", e.IsDir ? 1 : 0), ("$s", e.IsDir ? 0 : e.Size), ("$m", e.IsDir ? null : DavServer.Mime(e.Name)), ("$t", Millis(e.Modified))));
            known[e.Name] = Find(id)!;
        }
    }

    /// <summary>Kennung eines Ordners nach Pfad; auf dem Weg dorthin wird jeder Ordner abgeglichen (<see cref="Reconcile"/>). Null: gibt es nicht.</summary>
    public long? ReconciledFolder(string rel)
    {
        long id = 0;
        Reconcile(0);
        foreach (var part in rel.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            var next = Child(id, part, folder: true);
            if (next == null) return null;
            id = next.Id;
            Reconcile(id);
        }
        return id;
    }

    private static long Millis(DateTime t) =>
        new DateTimeOffset(t.Kind == DateTimeKind.Unspecified ? DateTime.SpecifyKind(t, DateTimeKind.Utc) : t.ToUniversalTime()).ToUnixTimeMilliseconds();

    /// <summary>Zeilen (und Blobs des Speichers ohne Baum, Vorschaubilder) unterhalb entfernen; der Speicher hat den Baum schon gelöscht.</summary>
    private void Forget(TresorFiles.Entry e)
    {
        if (e.IsDir) foreach (var c in Children(e.Id)) { if (!c.IsDir) storage.Release(c.Blob); Forget(c); }
        foreach (var t in new[] { e.ThumbSmall, e.ThumbLarge }) if (t != null) db.Blobs.Delete(t);
        db.Exec("DELETE FROM files WHERE id = $i", ("$i", e.Id));
    }

    /// <summary>Gespeichertes Vorschaubild (WebP), null, wenn es keins gibt.</summary>
    public byte[]? Thumb(TresorFiles.Entry e, bool small)
    {
        var stored = small ? e.ThumbSmall : e.ThumbLarge;
        return stored != null && db.Blobs.Exists(stored) ? db.Blobs.ReadAll(stored) : null;
    }

    public void SetThumb(long id, bool small, byte[] webp)
    {
        var t = db.Blobs.Write(webp);
        db.Exec($"UPDATE files SET {(small ? "thumb_small" : "thumb_large")} = $b WHERE id = $i", ("$b", t.Id), ("$i", id));
    }
}
