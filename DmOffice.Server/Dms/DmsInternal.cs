using System.Collections.Concurrent;
using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice.Dms;

// [feature:dmsinternal]
/// <summary>
/// Umstellung auf die geschützte Ablage (docs/dms-ablage-konzept.md, „Umstellung beim Update“): Je Benutzer und Bereich
/// (Dateiablage, Tresor) einmal alle Dokumente mit internem Ziel nach dem Muster unter .dms/&lt;Profil-Id&gt; neu ablegen, auch
/// bisher von Hand abgelegte; danach leere alte Zielordner entfernen. Läuft im Hintergrund; der Tresor beim nächsten Öffnen.
/// </summary>
public static class DmsInternal
{
    private const string Key = "dms.internal";

    /// <summary>Stand je Benutzer: erledigt je Bereich.</summary>
    public sealed class State
    {
        public bool Files { get; set; }
        public bool Tresor { get; set; }
        /// <summary>Bei der Umstellung wurden Dokumente verschoben: einmal im DMS darauf hinweisen.</summary>
        public bool Notice { get; set; }
    }

    /// <summary>Hinweis auf die Umstellung noch zeigen?</summary>
    public static bool Notice(UserSpace space) => DmsAreas.On && space.Db.GetJson<State>(Key).Notice;

    /// <summary>Hinweis gelesen.</summary>
    public static void Seen(UserSpace space)
    {
        lock (Running)
        {
            var s = space.Db.GetJson<State>(Key);
            s.Notice = false;
            space.Db.SetJson(Key, s);
        }
    }

    /// <summary>Laufende Umstellungen: Benutzer|Bereich → (erledigt, gesamt).</summary>
    private static readonly ConcurrentDictionary<string, (int Done, int Total)> Running = new();

    /// <summary>Fortschritt für die Oberfläche; null, wenn nichts läuft.</summary>
    public static (int Done, int Total)? Progress(string userId)
    {
        var all = Running.Where(r => r.Key.StartsWith(userId + "|", StringComparison.Ordinal)).Select(r => r.Value).ToList();
        return all.Count == 0 ? null : (all.Sum(x => x.Done), all.Sum(x => x.Total));
    }

    /// <summary>Profile je Ziel für <see cref="DmsAreas"/>: Dateiablage zeigt auch Bereiche von Tresor-Profilen, die (noch) dort liegen.</summary>
    public static IReadOnlyList<(string Id, string Name)> Areas(UserSpace space, string target)
    {
        var profiles = space.Db.GetJson<List<DmsProfile>>(DmsFiling.Key).Where(p => p.Target != "external");
        return [.. profiles.Where(p => p.Target == target || (target == "files" && FileStore.Get(space.Db, DmsAreas.DirOf(p.Id)) is { IsDir: true }))
            .Select(p => (p.Id, p.Name))];
    }

    /// <summary>Umstellung anstoßen, wenn sie für den Bereich noch aussteht (kehrt sofort zurück).</summary>
    public static void Ensure(UserSpace space, IDmsFiles files, DmsStore store)
    {
        if (!DmsAreas.On) return;
        var state = space.Db.GetJson<State>(Key);
        if (store.Tresor ? state.Tresor : state.Files) return;
        var key = space.User.Id + "|" + (store.Tresor ? "tresor" : "files");
        if (!Running.TryAdd(key, (0, 0))) return;
        _ = Task.Run(() =>
        {
            try
            {
                var moved = Run(space, files, store, key);
                lock (Running)
                {
                    var s = space.Db.GetJson<State>(Key);
                    if (store.Tresor) s.Tresor = true; else s.Files = true;
                    if (moved > 0) s.Notice = true;
                    space.Db.SetJson(Key, s);
                }
            }
            catch (Exception e) when (e is not OutOfMemoryException) { /* beim nächsten Aufruf noch einmal */ }
            finally { Running.TryRemove(key, out _); }
        });
    }

    /// <summary>Nach dem Löschen eines Profils: alles noch einmal (Dokumente ohne Profil kommen zum Standard).</summary>
    public static void Again(UserSpace space, IDmsFiles files)
    {
        lock (Running) space.Db.SetJson(Key, new State { Notice = space.Db.GetJson<State>(Key).Notice });
        Ensure(space, files, space.Db);
        if (Core.Tresor.DbOf(space.User.Id) is { } tdb) Ensure(space, files, DmsStore.ForTresor(space.Db, tdb));
    }

    /// <summary>
    /// Ein Dokument kam aus dem Papierkorb in den Bereich eines Ablageprofils zurück, das es nicht mehr gibt: in die Ablage des
    /// Standardprofils legen (wie beim Löschen des Profils), sonst wäre es in der Dateiablage nicht zu sehen. Gibt den Pfad zurück,
    /// unter dem es jetzt liegt.
    /// </summary>
    public static string Restored(UserSpace space, string path)
    {
        if (!DmsAreas.Raw(path) || DmsHost.Current is not { } host) return path;
        var profiles = DmsFiling.Of(space);
        if (profiles.Any(p => path.StartsWith(DmsAreas.DirOf(p.Id) + "/", StringComparison.OrdinalIgnoreCase)) || !DmsFiling.Internal(DmsFiling.Default(space))) return path;
        if (space.Db.Scalar("SELECT 1 FROM sqlite_master WHERE name = 'dms_docs'") == null) return path;
        if (space.Db.Scalar("SELECT d.id FROM dms_docs d JOIN files f ON f.fileid = d.fileid WHERE f.path = $p", ("$p", path)) is not long id) return path;
        try { return DmsImport.Refile(space, host, id, force: true) ?? path; }
        // Wiederhergestellt ist es auch so; im DMS bleibt es zu finden
        catch (Exception e) when (e is not OutOfMemoryException) { return path; }
    }

    /// <summary>Synchron (Tests, Hintergrund).</summary>
    public static int Run(UserSpace space, IDmsFiles files, DmsStore store, string? key = null)
    {
        if (store.Scalar("SELECT 1 FROM sqlite_master WHERE name = 'dms_docs'") == null) return 0;
        var ids = store.Query("SELECT id FROM dms_docs WHERE fileid IS NOT NULL AND ext_mount IS NULL AND state <> 'queued'", r => r.GetInt64(0));
        int done = 0, moved = 0;
        foreach (var id in ids)
        {
            try { if (DmsImport.Refile(space, files, id, force: true, store) != null) moved++; }
            catch (Exception e) when (e is not OutOfMemoryException) { /* Datei fehlt o. Ä.: bleibt, wo sie ist */ }
            if (key != null) Running[key] = (++done, ids.Count);
        }
        // Tresor unterwegs geschlossen: nicht als erledigt merken, beim nächsten Öffnen weiter
        if (store.Tresor && Core.Tresor.DbOf(space.User.Id) == null) throw new InvalidOperationException("Tresor gesperrt.");
        // Alte Zielordner: weg, wenn nichts als leere Ordner übrig ist
        foreach (var p in DmsFiling.Of(space).Where(p => p.Target == (store.Tresor ? "tresor" : "files") && p.Folder.Length > 0))
            try { RemoveIfEmpty(space, store, p.Folder); } catch (Exception e) when (e is not OutOfMemoryException) { /* bleibt stehen */ }
        return moved;
    }

    private static void RemoveIfEmpty(UserSpace space, DmsStore store, string folder)
    {
        folder = FileStore.Normalize(folder);
        if (folder.Length == 0 || DmsAreas.Raw(folder)) return;
        if (store.Tresor)
        {
            var tf = store.TresorDb.Files;
            if (TresorPaths.IdOf(tf, folder) is not { } id || id == 0 || tf.Find(id) is not { IsDir: true }) return;
            bool Empty(long dir) => tf.Children(dir).All(c => c.IsDir && Empty(c.Id));
            if (Empty(id)) tf.Delete(id);
            return;
        }
        var db = space.Db;
        if (FileStore.Get(db, folder) is not { IsDir: true }) return;
        if (FileStore.Descendants(db, folder).Any(f => !f.IsDir)) return;
        if (FileStore.Delete(db, folder, out var trash) && trash > 0) FileStore.PurgeTrash(db, [trash]);
    }
}
// [/feature:dmsinternal]
