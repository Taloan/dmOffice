// [feature:dmtable]
using DmOffice.Core;
using Microsoft.Data.Sqlite;

namespace DmOffice.Dav;

/// <summary>Eine Speicherung aus einem Editor von dmOffice. Sitting: vom Öffnen bis zum Schließen. Users: wessen Änderungen darin stecken.
/// Explicit: vom Benutzer ausgelöst (Strg+S, Überschreiben), nicht automatisch.</summary>
public sealed record EditorSave(string Sitting, IReadOnlyCollection<string> Users, bool Explicit)
{
}

/// <summary>
/// Automatisches Speichern der Editoren zu wenigen Versionen bündeln (.dmtable, .dmdoc). Je Datei merkt sich der Server das letzte
/// automatische Speichern. Nur wenn der bisherige Inhalt genau daher stammt, wird er ohne eigene Version ersetzt. Eine Version entsteht
/// also am Beginn jeder Bearbeitung, nach ausdrücklichem Speichern, nach jeder Änderung auf anderem Weg, bevor ein weiterer Benutzer
/// mitschreibt, und sonst alle zehn Minuten. Die Version vom Beginn weicht nicht der Höchstzahl, bis die nächste Bearbeitung beginnt.
/// </summary>
public static class AutoSaves
{
    internal static readonly TimeSpan Every = TimeSpan.FromMinutes(10);
    /// <summary>Gilt für das eine <see cref="FileStore.Put(UserDb,string,byte[],string?,string?,string?,DateTime?)"/> in <see cref="Put"/> (synchron, derselbe Thread).</summary>
    [ThreadStatic] private static EditorSave? _now;

    public static bool For(string path) => path.EndsWith(".dmtable", StringComparison.OrdinalIgnoreCase) || path.EndsWith(".dmdoc", StringComparison.OrdinalIgnoreCase)
        ;

    public static (string Etag, bool Created) Put(UserDb db, string path, byte[] data, EditorSave save, string? ifMatch)
    {
        _now = For(path) ? save : null;
        try { return FileStore.Put(db, path, data, DavServer.Mime(path), ifMatch: ifMatch); }
        finally { _now = null; }
    }


    // [feature:textedit]
    /// <summary>Wie <see cref="Put"/>, für eine Textdatei aus dem Texteditor (<see cref="TextSave"/>): gebündelt wird hier bei jeder Endung.</summary>
    public static (string Etag, bool Created) PutText(UserDb db, string path, byte[] data, string? mime, EditorSave save, string ifMatch)
    {
        _now = save;
        try { return FileStore.Put(db, path, data, mime, ifMatch: ifMatch); }
        finally { _now = null; }
    }
    // [/feature:textedit]

    private sealed record Row(string Sitting, string Etag, string[] Users, long At);

    private static bool Has(SqliteConnection c) => UserDb.Query(c, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='file_autosaves'", _ => 1).Count > 0;

    /// <summary>Beim Schreiben, vor der Entscheidung über eine Version. true: Der bisherige Inhalt braucht keine eigene.</summary>
    internal static bool Bundle(SqliteConnection c, long file, string before, string after)
    {
        if (_now is not { } s) { Closed(c, file); return false; }
        UserDb.Exec(c, "CREATE TABLE IF NOT EXISTS file_autosaves (fileid INTEGER PRIMARY KEY, sitting TEXT NOT NULL, etag TEXT NOT NULL, users TEXT NOT NULL, at INTEGER NOT NULL, start INTEGER)");
        var row = UserDb.Query(c, "SELECT sitting, etag, users, at FROM file_autosaves WHERE fileid=$f",
            r => new Row(r.GetString(0), r.GetString(1), r.GetString(2).Split(' ', StringSplitOptions.RemoveEmptyEntries), r.GetInt64(3)), ("$f", file)).FirstOrDefault();
        if (row == null)
            UserDb.Exec(c, "DELETE FROM file_autosaves WHERE fileid NOT IN (SELECT fileid FROM files WHERE fileid IS NOT NULL) AND fileid NOT IN (SELECT fileid FROM file_trash_items WHERE fileid IS NOT NULL)");
        // Nichts geändert: Ein ausdrücklich gespeicherter Stand bleibt einer
        if (before == after && !s.Explicit) return false;
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var same = row?.Sitting == s.Sitting
            // Solange die laufende Bearbeitung lebt: Ihr letztes automatisches Speichern liegt höchstens zwei Abstände zurück
            ;
        var bundle = same && !s.Explicit && row!.Etag == before && s.Users.All(row.Users.Contains) && now >= row.At && now - row.At < Every.TotalSeconds;
        // Wer in dieser Bearbeitung schon mitgeschrieben hat, löst beim Abwechseln nicht jedes Mal eine Version aus
        var users = string.Join(' ', same ? row!.Users.Union(s.Users) : s.Users.Distinct());
        // Ausdrücklich gespeichert: leerer ETag, der neue Inhalt stammt nicht vom automatischen Speichern
        UserDb.Exec(c, "INSERT INTO file_autosaves(fileid,sitting,etag,users,at) VALUES($f,$s,$e,$u,$t) ON CONFLICT(fileid) DO UPDATE SET "
            + "start=CASE WHEN sitting=$s THEN start END, sitting=$s, etag=$e, users=$u, at=$t",
            ("$f", file), ("$s", same ? row!.Sitting : s.Sitting), ("$e", s.Explicit ? "" : after), ("$u", users), ("$t", bundle ? row!.At : now));
        return bundle;
    }

    /// <summary>Der jetzige Inhalt soll bleiben: Das nächste automatische Speichern legt ihn als Version ab.</summary>
    internal static void Closed(SqliteConnection c, long file)
    {
        if (Has(c)) UserDb.Exec(c, "UPDATE file_autosaves SET etag='' WHERE fileid=$f", ("$f", file));
    }

    /// <summary>Nach dem Anlegen einer Version: die erste der Bearbeitung merken, überzählige löschen, sie selbst nie.</summary>
    internal static void Trim(SqliteConnection c, long file, int max)
    {
        var has = Has(c);
        if (has && _now != null)
            UserDb.Exec(c, "UPDATE file_autosaves SET start=(SELECT MAX(id) FROM file_versions WHERE fileid=$f) WHERE fileid=$f AND start IS NULL", ("$f", file));
        var order = has ? "(id IN (SELECT start FROM file_autosaves WHERE fileid=$f AND start IS NOT NULL)) DESC, id DESC" : "id DESC";
        UserDb.Exec(c, $"DELETE FROM file_versions WHERE fileid=$f AND id NOT IN (SELECT id FROM file_versions WHERE fileid=$f ORDER BY {order} LIMIT $m)", ("$f", file), ("$m", max));
    }

    /// <summary>Versionen vom Beginn der jeweils letzten Bearbeitung: beim stündlichen Ausdünnen ausgenommen (Tage und Speichergrenze gelten weiter).</summary>
    internal static HashSet<long> Starts(SqliteConnection c) =>
        Has(c) ? UserDb.Query(c, "SELECT v.id FROM file_autosaves a JOIN file_versions v ON v.id=a.start AND v.fileid=a.fileid", r => r.GetInt64(0)).ToHashSet() : [];
}
// [/feature:dmtable]
