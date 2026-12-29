using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Notizi.Sync;

using DmOffice.Core;

namespace DmOffice.Notes;

/// <summary>Eine Notiz, wie die App sie zeigt.</summary>
public sealed class NoteRow
{
    public long Id { get; init; }
    public string SyncId { get; init; } = "";
    public string? Folder { get; init; }
    public string Title { get; init; } = "";
    public string? CustomTitle { get; init; }
    public string Color { get; init; } = "#FFF9A8";
    public string Html { get; init; } = "";
    public string Plain { get; init; } = "";
    public DateTime Modified { get; init; }
    public DateTime Created { get; init; }
    public DateTime? Archived { get; init; }
    public DateTime? Deleted { get; init; }
    public bool Important { get; init; }
    public List<string> Images { get; init; } = new();
    public List<AttachmentRef> Attachments { get; init; } = new();
    /// <summary>Schlagwoerter aus dem Abgleich (Rezepte: "recipe"). Null: von einem Geraet vor den Tags.</summary>
    public List<string>? Tags { get; init; }
    /// <summary>Nur in Suchergebnissen: gefunden in diesem Bild/Anhang (Volltextsuche, Search/TextIndex.cs).</summary>
    public DmOffice.Search.AttachmentMatch? Match { get; init; }

    public string DisplayTitle => string.IsNullOrWhiteSpace(CustomTitle)
        ? (string.IsNullOrWhiteSpace(Title) ? "(ohne Titel)" : Title)
        : CustomTitle!;

    /// <summary>
    /// Die Zeilen unter dem Titel. Die erste Zeile ist nur dann der Titel,
    /// wenn die Notiz keinen eigenen hat - sonst gehoert sie zum Inhalt.
    /// </summary>
    private IEnumerable<string> BodyLines =>
        Plain.Replace("\r", "").Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0)
             .Skip(string.IsNullOrWhiteSpace(CustomTitle) ? 1 : 0);

    public string Snippet
    {
        get
        {
            var text = string.Join(" · ", BodyLines);
            return text.Length > 120 ? text[..120] + "…" : text;
        }
    }

    /// <summary>Mehr Text fuer einen Zettel: die Zeilen nach dem Titel,
    /// wie sie stehen.</summary>
    public string Preview
    {
        get
        {
            var text = string.Join("\n", BodyLines);
            return text.Length > 400 ? text[..400] + "…" : text;
        }
    }

    public string ModifiedText => Modified.ToLocalTime().ToString("dd.MM.yyyy HH:mm");
}

public sealed class NoteFolder
{
    public string SyncId { get; init; } = "";
    public string? Parent { get; init; }
    public string Name { get; init; } = "";
    public double SortOrder { get; init; }
}

/// <summary>
/// Notizen in der Benutzerdatenbank (Tabellen notes, note_*) - uebernommen
/// aus der Android-App von notizi (MobileDb), damit beide Seiten dieselben
/// Regeln einhalten. Urspruenglich:
/// Die Datenbank der App: eine eigene SQLite-Datei, Notiztext als HTML wie
/// im Abgleichordner. Zugleich die Seite des Geraets fuer den Abgleich
/// (<see cref="ISyncLocal"/>) - wie RepositorySyncLocal in notizi.
///
/// Bewusst schlicht: Anhaenge, Quellen und Bildnamen stehen als JSON an der
/// Notiz, die Bytes der Bilder und Anhaenge in einer eigenen Tabelle.
/// </summary>
public sealed class NotesDb : ISyncLocal
{
    private readonly ISqlStore _db;

    public NotesDb(ISqlStore db) => _db = db;

    /// <summary>Eine notizi-Datenbank im Tresor: keine Volltextsuche in Anhängen, kein Index, keine Freigaben.</summary>
    public bool InTresor => _db is not UserDb;

    private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<UserDb, NotesDb> Cache = new();
    public static NotesDb Of(UserSpace space) => Cache.GetValue(space.Db, db => new NotesDb(db));

    private SqliteConnection Open() => _db.Open();

    private void Exec(string sql, params (string Name, object? Value)[] args) => _db.Exec(sql, args);

    // ==================================================================
    //  Fuer die Oberflaeche
    // ==================================================================

    private const string NoteColumns =
        "id, sync_id, folder, title, custom_title, color, html, plain, modified, archived, deleted, images, attachments, important, created, tags";

    private static NoteRow ReadNote(SqliteDataReader r) => new()
    {
        Id = r.GetInt64(0),
        SyncId = r.GetString(1),
        Folder = r.IsDBNull(2) ? null : r.GetString(2),
        Title = r.GetString(3),
        CustomTitle = r.IsDBNull(4) ? null : r.GetString(4),
        Color = r.GetString(5),
        Html = r.GetString(6),
        Plain = r.GetString(7),
        Modified = Time(r.GetString(8)),
        Archived = r.IsDBNull(9) ? null : Time(r.GetString(9)),
        Deleted = r.IsDBNull(10) ? null : Time(r.GetString(10)),
        Images = JsonSerializer.Deserialize<List<string>>(r.GetString(11)) ?? new(),
        Attachments = JsonSerializer.Deserialize<List<AttachmentRef>>(r.GetString(12)) ?? new(),
        Important = r.GetInt64(13) != 0,
        Created = Time(r.GetString(14)),
        Tags = r.IsDBNull(15) ? null : JsonSerializer.Deserialize<List<string>>(r.GetString(15))
    };

    /// <summary>Für Listen: Text nur so weit, wie Vorschauzeile und erstes Bild ihn brauchen (html nur mit eingebettetem Bild,
    /// plain nur der Anfang). Bei Tausenden Notizen las die Liste sonst jeden vollständigen Text.</summary>
    private const string ListColumns =
        "id, sync_id, folder, title, custom_title, color, CASE WHEN instr(html, 'blob:') > 0 THEN html ELSE '' END, substr(plain, 1, 4000), modified, archived, deleted, images, attachments, important, created, tags";

    private List<NoteRow> QueryNotes(string where, params (string, object?)[] args) => QueryNotes(NoteColumns, where, args);

    private List<NoteRow> QueryNotes(string columns, string where, params (string, object?)[] args)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = $"SELECT {columns} FROM notes n {where};";
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value ?? DBNull.Value);
        using var r = cmd.ExecuteReader();
        var result = new List<NoteRow>();
        while (r.Read()) result.Add(ReadNote(r));
        return result;
    }

    /// <summary>Notizen eines Ordners (null: Eingang), ohne Archiv und Papierkorb.</summary>
    public List<NoteRow> GetNotes(string? folder) =>
        QueryNotes("WHERE deleted IS NULL AND archived IS NULL AND folder IS $f ORDER BY sort_order IS NULL, sort_order, modified DESC",
                   ("$f", folder));

    /// <summary>Alle Notizen ausser Archiv und Papierkorb - fuer die Filter.</summary>
    public List<NoteRow> GetAllActive() =>
        QueryNotes("WHERE deleted IS NULL AND archived IS NULL ORDER BY modified DESC");

    /// <summary>Wie <see cref="GetNotes"/>, <see cref="GetAllActive"/>, <see cref="GetArchived"/>, <see cref="GetTrashed"/>, aber nur mit
    /// dem Anfang des Textes (Titel, Vorschauzeile, erstes Bild) - für die Liste der Oberfläche.</summary>
    public List<NoteRow> ListNotes(string? folder) =>
        QueryNotes(ListColumns, "WHERE deleted IS NULL AND archived IS NULL AND folder IS $f ORDER BY sort_order IS NULL, sort_order, modified DESC", ("$f", folder));
    public List<NoteRow> ListAllActive(bool importantOnly = false) =>
        QueryNotes(ListColumns, "WHERE deleted IS NULL AND archived IS NULL" + (importantOnly ? " AND important <> 0" : "") + " ORDER BY modified DESC");
    public List<NoteRow> ListArchived() =>
        QueryNotes(ListColumns, "WHERE deleted IS NULL AND archived IS NOT NULL ORDER BY archived DESC");
    public List<NoteRow> ListTrashed() =>
        QueryNotes(ListColumns, "WHERE deleted IS NOT NULL ORDER BY deleted DESC");

    /// <summary>Aktive Notizen mit Kästchen (☐/☑) - nur diese können Aufgaben enthalten.</summary>
    public List<NoteRow> GetActiveWithBoxes() =>
        QueryNotes("WHERE deleted IS NULL AND archived IS NULL AND (instr(html, '☐') > 0 OR instr(html, '☑') > 0) ORDER BY modified DESC");

    /// <summary>Schlagwörter aller aktiven Notizen (je Notiz eine Liste) - nur die Spalte tags.</summary>
    public List<List<string>> ActiveTags()
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT tags FROM notes WHERE deleted IS NULL AND archived IS NULL AND tags IS NOT NULL AND tags <> '[]';";
        using var r = cmd.ExecuteReader();
        var result = new List<List<string>>();
        while (r.Read())
            if (JsonSerializer.Deserialize<List<string>>(r.GetString(0)) is { } t) result.Add(t);
        return result;
    }

    public List<NoteRow> GetArchived() =>
        QueryNotes("WHERE deleted IS NULL AND archived IS NOT NULL ORDER BY archived DESC");

    public List<NoteRow> GetTrashed() =>
        QueryNotes("WHERE deleted IS NOT NULL ORDER BY deleted DESC");

    public (int Archived, int Trashed) CountArchiveAndTrash()
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"SELECT (SELECT COUNT(*) FROM notes WHERE deleted IS NULL AND archived IS NOT NULL),
                                   (SELECT COUNT(*) FROM notes WHERE deleted IS NOT NULL);";
        using var r = cmd.ExecuteReader();
        r.Read();
        return (r.GetInt32(0), r.GetInt32(1));
    }

    /// <summary>Titel und Text (notes_fts) und - mit eingeschalteter Volltextsuche - Bilder und Anhaenge. Woerter wie in der
    /// Mail- und Dateisuche: Praefix, alle muessen vorkommen. Treffer nur im Anhang tragen <see cref="NoteRow.Match"/>.</summary>
    public List<NoteRow> Search(string text)
    {
        var match = DmOffice.Search.TextIndex.FtsQuery(text);
        if (match.Length == 0) return new();
        var notes = QueryNotes("WHERE n.id IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH $q) AND deleted IS NULL ORDER BY modified DESC",
                               ("$q", match));
        // Bilder und Anhänge im Tresor kommen nie in den Suchindex
        if (_db is not UserDb udb) return notes;
        var att = DmOffice.Search.TextIndex.SearchNoteAttachments(udb, text);
        var known = notes.Select(n => n.SyncId).ToHashSet();
        var extra = att.Keys.Where(k => !known.Contains(k)).ToList();
        if (extra.Count == 0) return notes;
        var more = new List<NoteRow>();
        foreach (var chunk in extra.Chunk(500))
        {
            var args = chunk.Select((id, i) => ("$s" + i, (object?)id)).ToArray();
            more.AddRange(QueryNotes($"WHERE sync_id IN ({string.Join(",", args.Select(a => a.Item1))}) AND deleted IS NULL", args)
                .Select(n => new NoteRow
                {
                    Id = n.Id, SyncId = n.SyncId, Folder = n.Folder, Title = n.Title, CustomTitle = n.CustomTitle, Color = n.Color,
                    Html = n.Html, Plain = n.Plain, Modified = n.Modified, Created = n.Created, Archived = n.Archived, Deleted = n.Deleted,
                    Important = n.Important, Images = n.Images, Attachments = n.Attachments, Match = att[n.SyncId]
                }));
        }
        return notes.Concat(more).OrderByDescending(n => n.Modified).ToList();
    }

    public NoteRow? GetNote(long id) => QueryNotes("WHERE id = $id", ("$id", id)).FirstOrDefault();

    /// <summary>Notiz nach ihrer festen Kennung (Verweise im Chat), ohne Papierkorb.</summary>
    public NoteRow? BySyncId(string syncId) => QueryNotes("WHERE sync_id = $s AND deleted IS NULL", ("$s", syncId)).FirstOrDefault();

    /// <summary>Ein Ordner; null, wenn es ihn nicht gibt.</summary>
    public NoteFolder? GetFolder(string id)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT sync_id, parent, name, sort_order FROM note_folders WHERE sync_id = $id;";
        cmd.Parameters.AddWithValue("$id", id);
        using var r = cmd.ExecuteReader();
        return r.Read()
            ? new NoteFolder
            {
                SyncId = r.GetString(0),
                Parent = r.IsDBNull(1) ? null : r.GetString(1),
                Name = r.GetString(2),
                SortOrder = r.GetDouble(3)
            }
            : null;
    }

    /// <summary>
    /// Ordner in einen anderen Ordner haengen (null: oberste Ebene). Nicht in sich selbst oder einen
    /// eigenen Unterordner. notizi gleicht den neuen Elternordner ab (sync_rev).
    /// </summary>
    // [feature:notefolderorder]
    public void MoveFolder(string id, string? parent, double? sortOrder = null)
    // [feature:notefolderorder:else]
    // public void MoveFolder(string id, string? parent)
    // [/feature:notefolderorder]
    {
        if (GetFolder(id) == null) throw new KeyNotFoundException();
        for (var p = parent; p != null; p = GetFolder(p)?.Parent)
        {
            if (p == id) throw new ArgumentException("Ein Ordner kann nicht in sich selbst oder einen seiner Unterordner.");
            if (GetFolder(p) == null) throw new KeyNotFoundException();
        }
        Exec("UPDATE note_folders SET parent=$p, modified=$m, sync_rev=sync_rev+1 WHERE sync_id=$s;", ("$p", parent), ("$m", Now()), ("$s", id));
        // [feature:notefolderorder]
        if (sortOrder is double order && double.IsFinite(order))
            Exec("UPDATE note_folders SET sort_order=$o WHERE sync_id=$s;", ("$o", order), ("$s", id));
        // [/feature:notefolderorder]
    }

    /// <summary>Der Ordner und alle Unterordner darunter (sync_id) - der Bereich einer Freigabe.</summary>
    public HashSet<string> FolderTree(string root)
    {
        var all = _db.Query("SELECT sync_id, parent FROM note_folders", r => (Id: r.GetString(0), Parent: r.IsDBNull(1) ? null : r.GetString(1)));
        var tree = new HashSet<string>();
        if (all.All(f => f.Id != root)) return tree;
        tree.Add(root);
        // Bis nichts mehr dazukommt (auch bei kaputten Kreisen in den Daten sicher)
        for (bool grew = true; grew;)
        {
            grew = false;
            foreach (var f in all) if (f.Parent != null && tree.Contains(f.Parent) && tree.Add(f.Id)) grew = true;
        }
        return tree;
    }

    public List<NoteFolder> AllFolders() =>
        _db.Query("SELECT sync_id, parent, name, sort_order FROM note_folders ORDER BY sort_order, name",
            r => new NoteFolder { SyncId = r.GetString(0), Parent = r.IsDBNull(1) ? null : r.GetString(1), Name = r.GetString(2), SortOrder = r.GetDouble(3) });

    /// <summary>Kommt das Bild bzw. der Anhang in einer aktiven Notiz dieser Ordner vor?</summary>
    public bool BlobUsedIn(string name, ICollection<string> folders)
    {
        if (folders.Count == 0) return false;
        var args = folders.Select((f, i) => ("$f" + i, (object?)f)).Append(("$n", (object?)name)).ToArray();
        var list = string.Join(",", args.Take(folders.Count).Select(a => a.Item1));
        // Genau zuordnen, nicht per Teilstring: Schriebe ein Mitglied einen Blob-Namen nur als Text in eine geteilte
        // Notiz, waere sonst das Bild des Besitzers mit diesem Namen lesbar - auch aus privaten Notizen.
        // images/attachments sind JSON (Name in Anfuehrungszeichen), im HTML steht src="blob:<name>".
        return _db.Scalar($@"SELECT 1 FROM notes WHERE deleted IS NULL AND archived IS NULL AND folder IN ({list})
                             AND (instr(images, '""' || $n || '""') > 0 OR instr(attachments, '""' || $n || '""') > 0
                                  OR instr(html, 'blob:' || $n || '""') > 0) LIMIT 1", args) != null;
    }

    public string CreateFolder(string name, string? parent)
    {
        var id = Guid.NewGuid().ToString("N");
        Exec("INSERT INTO note_folders(sync_id,sync_rev,parent,name,sort_order,created,modified) VALUES($s,1,$p,$n,(SELECT COALESCE(MAX(sort_order),0)+1 FROM note_folders),$m,$m)",
            ("$s", id), ("$p", parent), ("$n", name.Trim().Length > 0 ? name.Trim() : "Neuer Ordner"), ("$m", Now()));
        return id;
    }

    /// <summary>Gibt es auf derselben Ebene schon einen Ordner mit diesem Namen (ohne Groß-/Kleinschreibung)?</summary>
    public bool FolderNameTaken(string name, string? parent, string? except = null) =>
        GetFolders(parent).Any(f => f.SyncId != except && string.Equals(f.Name.Trim(), name.Trim(), StringComparison.OrdinalIgnoreCase));

    /// <summary>Ebene eines Ordners (null: oberste Ebene oder unbekannt).</summary>
    public string? FolderParent(string id) => _db.Scalar("SELECT parent FROM note_folders WHERE sync_id=$s", ("$s", id)) as string;

    public void RenameFolder(string id, string name) =>
        Exec("UPDATE note_folders SET name=$n, modified=$m, sync_rev=sync_rev+1 WHERE sync_id=$s", ("$n", name.Trim()), ("$m", Now()), ("$s", id));

    /// <summary>Leeren Ordner löschen (mit Grabstein für den Abgleich); nicht leer: false.</summary>
    public bool DeleteFolder(string id)
    {
        if (Convert.ToInt32(_db.Scalar("SELECT COUNT(*) FROM notes WHERE folder=$f AND deleted IS NULL", ("$f", id))) > 0
            || Convert.ToInt32(_db.Scalar("SELECT COUNT(*) FROM note_folders WHERE parent=$f", ("$f", id))) > 0) return false;
        Exec("DELETE FROM note_folders WHERE sync_id=$s", ("$s", id));
        Exec("INSERT OR REPLACE INTO note_tombstones(sync_id, kind) VALUES($s, 'folder')", ("$s", id));
        return true;
    }

    /// <summary>Notiz in einen Ordner legen (null: Eingang).</summary>
    public void SetFolder(long id, string? folder) =>
        Exec("UPDATE notes SET folder=$f, modified=$m, sync_rev=sync_rev+1 WHERE id=$id", ("$f", folder), ("$m", Now()), ("$id", id));

    public List<NoteFolder> GetFolders(string? parent)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT sync_id, parent, name, sort_order FROM note_folders WHERE parent IS $p ORDER BY sort_order, name;";
        cmd.Parameters.AddWithValue("$p", (object?)parent ?? DBNull.Value);
        using var r = cmd.ExecuteReader();
        var result = new List<NoteFolder>();
        while (r.Read())
            result.Add(new NoteFolder
            {
                SyncId = r.GetString(0),
                Parent = r.IsDBNull(1) ? null : r.GetString(1),
                Name = r.GetString(2),
                SortOrder = r.GetDouble(3)
            });
        return result;
    }

    public byte[]? GetBlob(string name)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT data FROM note_blobs WHERE name = $n;";
        cmd.Parameters.AddWithValue("$n", name);
        return cmd.ExecuteScalar() as byte[];
    }

    /// <summary>
    /// Speichert, was im Editor steht. Die Revision steigt, und die Notiz
    /// gilt als "aus einem einfachen Editor" - der PC prueft dann, dass alle
    /// gesperrten Bloecke noch da sind (ProtectedBlocks).
    /// </summary>
    /// <param name="by">Wer schreibt (Versionen, Kennung notesversions); ohne Angabe dmOffice selbst (Pukki, Rezepte, Aufgaben).</param>
    /// <param name="tables">Der Web-Editor hat dabei eine Tabelle geändert, angelegt oder gelöscht (geprüft in NotesApi.KeptInWeb):
    /// Die Notiz geht dann als vollständige Fassung hinaus, siehe <see cref="WebTables"/>.</param>
    public void SaveNote(long id, string html, string plain, NoteVersions.Source? by = null, bool tables = false)
    {
        if (Features.On(Features.NotesVersions) && GetNote(id) is { } before && before.Html != html)
            NoteVersions.BeforeChange(_db, before.SyncId, new(before.Html, before.Plain, before.Title, before.Modified), html, plain,
                by ?? NoteVersions.Source.DmOffice, DateTime.UtcNow);
        WriteContent(id, html, plain, tables);
    }

    /// <summary>
    /// Vermerk in notes.editor, nur hier in der Datenbank: Seit der letzten Fassung eines Geräts hat der Web-Editor eine Tabelle geändert.
    /// Der PC misst eine Fassung „basic“ an dem Stand, den er zuletzt abgeglichen hat, und verlangt darin jede Tabelle unverändert;
    /// die Änderung aus dem Web legte er sonst als Kopie daneben und lüde seine ältere Fassung wieder hoch. Der Vermerk bleibt deshalb
    /// auch bei späteren Änderungen ohne Tabelle stehen, bis ein Gerät die Notiz neu liefert (<see cref="ApplyNote"/>), und geht als
    /// Fassung ohne Angabe hinaus (<see cref="ExportNote"/>). Was sonst geschützt ist, prüft der Server vor dem Speichern selbst: der
    /// Web-Editor und das Wiederherstellen einer früheren Version in NotesApi.KeptInWeb, das Abhaken einer Aufgabe in NoteTasks.Set. Alle anderen Schreiber füllen nur eine eben
    /// angelegte Notiz. Der Vermerk gehört zu dieser Notiz und ihrem Abgleich; eine Kopie in eine andere Datenbank
    /// (<see cref="ImportFrom"/>) beginnt ohne ihn.
    /// </summary>
    internal const string WebTables = "web";

    private void WriteContent(long id, string html, string plain, bool tables = false)
    {
        // Welche Bilder die Notiz braucht, steht im Text - auch frisch
        // gemalte. Was nicht mehr darin vorkommt, faellt heraus.
        var images = System.Text.RegularExpressions.Regex.Matches(html, "blob:([0-9a-f]{64})")
            .Select(m => m.Groups[1].Value).Distinct().ToList();
        Exec(@"UPDATE notes SET html=$h, plain=$p, title=$t, modified=$m,
                   editor=CASE WHEN $w = 1 OR editor = $web THEN $web ELSE 'basic' END, sync_rev=sync_rev+1, images=$im
               WHERE id=$id AND (html <> $h)",
             ("$h", html), ("$p", plain), ("$t", TitleOf(plain)), ("$m", Now()), ("$id", id),
             ("$im", JsonSerializer.Serialize(images)), ("$w", tables ? 1 : 0), ("$web", WebTables));
    }

    /// <summary>Frühere Versionen des Inhalts (Kennung notesversions), neueste zuerst.</summary>
    public List<NoteVersions.Entry> Versions(long id, DateTime? since = null) =>
        NoteVersions.List(_db, (GetNote(id) ?? throw new KeyNotFoundException("Notiz nicht gefunden.")).SyncId, since);

    public NoteVersions.Version? Version(long id, long version, DateTime? since = null) =>
        NoteVersions.Get(_db, (GetNote(id) ?? throw new KeyNotFoundException("Notiz nicht gefunden.")).SyncId, version, since);

    /// <summary>
    /// Eine frühere Version wiederherstellen: der jetzige Stand bleibt vorher als Version, dann gilt der Inhalt der Version
    /// (neue Revision, geht beim nächsten Abgleich hinaus). Anhänge, Titel, Farbe und Ordner bleiben, wie sie sind.
    /// Für geschützte Blöcke gilt dasselbe wie beim Speichern im Web-Editor (<see cref="NotesApi.KeptInWeb"/>): Weicht die Version darin
    /// vom jetzigen Stand ab, bleibt die Notiz unverändert (ArgumentException) - der PC nähme eine solche Fassung nicht an.
    /// </summary>
    public bool RestoreVersion(long id, long version, NoteVersions.Source by, DateTime? since = null)
    {
        var note = GetNote(id) ?? throw new KeyNotFoundException("Notiz nicht gefunden.");
        var v = NoteVersions.Get(_db, note.SyncId, version, since);
        if (v == null) return false;
        if (v.Html == note.Html) return true;
        if (!NotesApi.KeptInWeb(note.Html, v.Html)) throw new ArgumentException("Diese Version hat andere gesperrte Blöcke als die Notiz - nicht wiederhergestellt.");
        var tables = false;
        // [feature:notetables]
        // Andere Tabellen als jetzt: wie eine Tabellenänderung im Web-Editor (WebTables)
        tables = Features.On(Features.NoteTables) && !Notizi.Sync.ProtectedBlocks.Kept(note.Html, v.Html);
        // [/feature:notetables]
        NoteVersions.KeepNow(_db, note.SyncId, new(note.Html, note.Plain, note.Title, note.Modified), DateTime.UtcNow);
        WriteContent(id, v.Html, v.Plain, tables);
        NoteVersions.SetHead(_db, note.SyncId, by);
        return true;
    }

    /// <summary>
    /// Haengt eine Datei an - wie am PC. Gleicher Name schon da: wie dort
    /// mit Zaehler, "Foto (2).jpg".
    /// </summary>
    public void AddAttachment(long id, string fileName, string? mime, byte[] data, string blobName)
    {
        var note = GetNote(id);
        if (note == null) return;
        PutBlob(blobName, data);

        var name = fileName;
        var stem = Path.GetFileNameWithoutExtension(fileName);
        var ext = Path.GetExtension(fileName);
        for (int i = 2; note.Attachments.Any(a => a.Name.Equals(name, StringComparison.OrdinalIgnoreCase)); i++)
            name = $"{stem} ({i}){ext}";

        var list = note.Attachments.ToList();
        list.Add(new AttachmentRef
        {
            Blob = blobName, Name = name, Mime = mime, Size = data.LongLength,
            Sha256 = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(data)).ToLowerInvariant()
        });
        Exec("UPDATE notes SET attachments=$a, modified=$m, sync_rev=sync_rev+1 WHERE id=$id;",
             ("$a", JsonSerializer.Serialize(list)), ("$m", Now()), ("$id", id));
    }

    public void RemoveAttachment(long id, string name)
    {
        var note = GetNote(id);
        if (note == null) return;
        var list = note.Attachments.Where(a => a.Name != name).ToList();
        Exec("UPDATE notes SET attachments=$a, modified=$m, sync_rev=sync_rev+1 WHERE id=$id;",
             ("$a", JsonSerializer.Serialize(list)), ("$m", Now()), ("$id", id));
    }

    /// <summary>Woher die Notiz stammt (Link) - wie beim Browser am PC.</summary>
    public void SetSources(long id, List<SourceRef> sources) =>
        Exec("UPDATE notes SET sources=$s, modified=$m, sync_rev=sync_rev+1 WHERE id=$id;",
             ("$s", JsonSerializer.Serialize(sources)), ("$m", Now()), ("$id", id));

    public void PutBlob(string name, byte[] data) =>
        Exec("INSERT OR IGNORE INTO note_blobs (name, data) VALUES ($n, $d);", ("$n", name), ("$d", data));

    /// <summary>
    /// Eine Notiz einer anderen Datenbank hier ablegen (eigene Notiz in einen geteilten Ordner): neue sync_id, neue Revision,
    /// Bilder und Anhaenge unter den hier gueltigen Namen (renamed: alter Name -> neuer; die Bytes liegen schon hier).
    /// Alarm und Quellen bleiben beim Absender.
    /// </summary>
    public long ImportFrom(NotesDb src, long srcId, string? folder, Dictionary<string, string> renamed)
    {
        var n = src.GetNote(srcId) ?? throw new KeyNotFoundException();
        var editor = src._db.Scalar("SELECT editor FROM notes WHERE id=$i", ("$i", srcId)) as string;
        // Die Kopie ist eine neue Notiz: An ihr hat der Web-Editor noch keine Tabelle geändert, spätere Fassungen aus dem Web misst
        // der PC wieder an seinem Stand
        if (editor == WebTables) editor = "basic";
        var (html, images, atts) = Renamed(n.Html, n.Images, n.Attachments, renamed);
        var syncId = Guid.NewGuid().ToString("N");
        Exec(@"INSERT INTO notes (sync_id, sync_rev, folder, title, custom_title, color, important, created, modified, html, plain, editor, images, attachments, tags)
               VALUES ($s, 1, $f, $t, $ct, $c, $i, $cr, $m, $h, $p, $e, $im, $at, $tg);",
             ("$s", syncId), ("$f", folder), ("$t", n.Title), ("$ct", n.CustomTitle), ("$c", n.Color), ("$i", n.Important ? 1 : 0),
             ("$cr", Iso(n.Created)), ("$m", Now()), ("$h", html), ("$p", n.Plain), ("$e", editor),
             ("$im", JsonSerializer.Serialize(images)), ("$at", JsonSerializer.Serialize(atts)),
             ("$tg", n.Tags == null ? null : JsonSerializer.Serialize(n.Tags)));
        return QueryNotes("WHERE sync_id = $s", ("$s", syncId)).Single().Id;
    }

    public long CreateNote(string? folder)
    {
        var syncId = Guid.NewGuid().ToString("N");
        Exec(@"INSERT INTO notes (sync_id, sync_rev, folder, created, modified, html, plain, editor)
               VALUES ($s, 1, $f, $m, $m, $h, '', 'basic');",
             ("$s", syncId), ("$f", folder), ("$m", Now()), ("$h", "<div data-notizi=\"1\"><p></p></div>"));
        return QueryNotes("WHERE sync_id = $s", ("$s", syncId)).Single().Id;
    }

    /// <summary>Endgueltig loeschen - mit Grabstein, damit der Abgleich es
    /// den anderen Geraeten sagt.</summary>
    public void DeleteNote(long id)
    {
        var note = GetNote(id);
        if (note == null) return;
        Exec("DELETE FROM notes WHERE id=$id;", ("$id", id));
        if (Features.On(Features.NotesVersions)) NoteVersions.Forget(_db, note.SyncId);
        Exec("INSERT OR REPLACE INTO note_tombstones (sync_id, kind) VALUES ($s, 'note');", ("$s", note.SyncId));
    }

    /// <summary>Selbst vergebener Titel - wie am PC. Leer: wieder aus der
    /// ersten Zeile.</summary>
    public void SetCustomTitle(long id, string? title) =>
        Exec("UPDATE notes SET custom_title=$t, modified=$m, sync_rev=sync_rev+1 WHERE id=$id AND custom_title IS NOT $t;",
             ("$t", string.IsNullOrWhiteSpace(title) ? null : title.Trim()), ("$m", Now()), ("$id", id));

    public void SetImportant(long id, bool important) =>
        Exec("UPDATE notes SET important=$i, modified=$m, sync_rev=sync_rev+1 WHERE id=$id AND important <> $i;",
             ("$i", important ? 1 : 0), ("$m", Now()), ("$id", id));

    /// <summary>Schlagwoerter setzen (Version 2): bereinigt, ohne Doppelte; gehen beim naechsten Abgleich an die Geraete.</summary>
    public void SetTags(long id, IEnumerable<string> tags)
    {
        var clean = CleanTags(tags);
        Exec("UPDATE notes SET tags=$tg, modified=$m, sync_rev=sync_rev+1 WHERE id=$id AND tags IS NOT $tg;",
             ("$tg", JsonSerializer.Serialize(clean)), ("$m", Now()), ("$id", id));
    }

    public static List<string> CleanTags(IEnumerable<string> tags) =>
        tags.Select(t => string.Join(' ', (t ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)).TrimStart('#'))
            .Where(t => t.Length is > 0 and <= 40).Distinct(StringComparer.OrdinalIgnoreCase).Take(30).ToList();

    public void SetColor(long id, string color) =>
        Exec("UPDATE notes SET color=$c, modified=$m, sync_rev=sync_rev+1 WHERE id=$id AND color <> $c;",
             ("$c", color), ("$m", Now()), ("$id", id));

    /// <summary>Ins Archiv - wie am PC: aus dem Weg, aber nicht geloescht.</summary>
    public void ArchiveNote(long id) =>
        Exec("UPDATE notes SET archived=$m, modified=$m, sync_rev=sync_rev+1 WHERE id=$id;", ("$m", Now()), ("$id", id));

    /// <summary>Aus Archiv oder Papierkorb zurueck.</summary>
    public void RestoreNote(long id) =>
        Exec("UPDATE notes SET archived=NULL, deleted=NULL, modified=$m, sync_rev=sync_rev+1 WHERE id=$id;", ("$m", Now()), ("$id", id));

    /// <summary>In den Papierkorb - ein gewoehnliches Feld, kein Grabstein.</summary>
    public void TrashNote(long id) =>
        Exec("UPDATE notes SET deleted=$m, modified=$m, sync_rev=sync_rev+1 WHERE id=$id;", ("$m", Now()), ("$id", id));

    public int PendingCount()
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"
SELECT (SELECT COUNT(*) FROM notes n LEFT JOIN note_sync_state s ON s.sync_id = n.sync_id
        WHERE s.sync_id IS NULL OR n.sync_rev <> s.base_rev)
     + (SELECT COUNT(*) FROM note_tombstones);";
        return Convert.ToInt32(cmd.ExecuteScalar());
    }

    public bool IsPending(long id)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"SELECT n.sync_rev, s.base_rev FROM notes n LEFT JOIN note_sync_state s ON s.sync_id = n.sync_id WHERE n.id = $id;";
        cmd.Parameters.AddWithValue("$id", id);
        using var r = cmd.ExecuteReader();
        return r.Read() && (r.IsDBNull(1) || r.GetInt64(0) != r.GetInt64(1));
    }

    /// <summary>Vergisst den Abgleich, behaelt die Notizen - beim Trennen und
    /// vor dem Verbinden mit einem anderen Abgleichordner. Der erste Abgleich
    /// dort fuehrt gleiche Notizen zusammen.</summary>
    public void ForgetSync() => Exec("DELETE FROM note_sync_state; DELETE FROM note_tombstones;");

    /// <summary>Alles weg. secure: überschrieben statt nur frei markiert (die Datenbank zieht in den Tresor).</summary>
    public void Clear(bool secure = false)
    {
        using var conn = Open();
        if (secure) UserDb.Exec(conn, "PRAGMA secure_delete = ON");
        UserDb.Exec(conn, "DELETE FROM notes; DELETE FROM note_folders; DELETE FROM note_blobs; DELETE FROM note_sync_state; DELETE FROM note_tombstones;");
        // Versionen gehören zu den Notizen (auch wenn die Kennung inzwischen aus ist)
        UserDb.Exec(conn, NoteVersions.Schema);
        UserDb.Exec(conn, "DELETE FROM note_versions; DELETE FROM note_version_head;");
    }

    // ==================================================================
    //  ISyncLocal
    // ==================================================================

    public IReadOnlyList<LocalEntry> Entries()
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT sync_id, 'folder', sync_rev FROM note_folders UNION ALL SELECT sync_id, 'note', sync_rev FROM notes;";
        using var r = cmd.ExecuteReader();
        var result = new List<LocalEntry>();
        while (r.Read()) result.Add(new LocalEntry(r.GetString(0), r.GetString(1), r.GetInt64(2)));
        return result;
    }

    public IReadOnlyList<(string Id, string Kind)> Tombstones()
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT sync_id, kind FROM note_tombstones;";
        using var r = cmd.ExecuteReader();
        var result = new List<(string, string)>();
        while (r.Read()) result.Add((r.GetString(0), r.GetString(1)));
        return result;
    }

    public void ForgetTombstone(string id) => Exec("DELETE FROM note_tombstones WHERE sync_id=$s;", ("$s", id));

    public IReadOnlyDictionary<string, SyncState> States()
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT sync_id, kind, base_rev, remote_tag, base_item FROM note_sync_state;";
        using var r = cmd.ExecuteReader();
        var result = new Dictionary<string, SyncState>();
        while (r.Read())
            result[r.GetString(0)] = new SyncState(r.GetString(0), r.GetString(1), r.GetInt64(2), r.GetString(3),
                                                   r.IsDBNull(4) ? null : (byte[])r[4]);
        return result;
    }

    public void SaveState(SyncState state) =>
        Exec(@"INSERT INTO note_sync_state (sync_id, kind, base_rev, remote_tag, base_item) VALUES ($s, $k, $r, $t, $b)
               ON CONFLICT(sync_id) DO UPDATE SET kind=$k, base_rev=$r, remote_tag=$t, base_item=$b;",
             ("$s", state.Id), ("$k", state.Kind), ("$r", state.BaseRev), ("$t", state.RemoteTag), ("$b", state.Base));

    public void RemoveState(string id) => Exec("DELETE FROM note_sync_state WHERE sync_id=$s;", ("$s", id));

    public FolderItem ExportFolder(string id)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT sync_rev, parent, name, sort_order, created, modified FROM note_folders WHERE sync_id=$s;";
        cmd.Parameters.AddWithValue("$s", id);
        using var r = cmd.ExecuteReader();
        if (!r.Read()) throw new InvalidOperationException($"Ordner gibt es nicht: {id}");
        return new FolderItem
        {
            Id = id, Rev = r.GetInt64(0), Parent = r.IsDBNull(1) ? null : r.GetString(1),
            Name = r.GetString(2), SortOrder = r.GetDouble(3), Created = Time(r.GetString(4)), Modified = Time(r.GetString(5))
        };
    }


    public NoteItem ExportNote(string id, IBlobStore blobs) => Export(id, blobs, keepNames: true);

    /// <param name="keepNames">Berichtigte Namen auch hier eintragen.</param>
    private NoteItem Export(string id, IBlobStore blobs, bool keepNames)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"SELECT sync_rev, folder, sort_order, title, custom_title, color, important, alarm, alarm_active,
                                   archived, deleted, created, modified, html, plain, editor, images, attachments, sources, tags
                            FROM notes WHERE sync_id=$s;";
        cmd.Parameters.AddWithValue("$s", id);
        using var r = cmd.ExecuteReader();
        if (!r.Read()) throw new InvalidOperationException($"Notiz gibt es nicht: {id}");

        // Bilder und Anhaenge: alle in den Sammler - der Abgleich laedt nur
        // hoch, was dort noch fehlt, also das hier Hinzugefuegte. Der Name
        // haengt am Schluessel des Abgleichordners: Stammt einer noch von
        // einem anderen (Umzug, neu eingerichtet), wird er hier berichtigt -
        // sonst verwiese die Notiz dort auf ein Bild, das es unter diesem
        // Namen nicht gibt.
        var images = JsonSerializer.Deserialize<List<string>>(r.GetString(16)) ?? new();
        var attachments = JsonSerializer.Deserialize<List<AttachmentRef>>(r.GetString(17)) ?? new();
        var html = r.GetString(13);
        var renamed = new Dictionary<string, string>();
        foreach (var name in images.Concat(attachments.Select(a => a.Blob)).Distinct())
            if (GetBlob(name) is byte[] data)
            {
                var now = blobs.PutBlob(data);
                if (now != name) renamed[name] = now;
            }
        if (renamed.Count > 0)
        {
            (html, images, attachments) = Renamed(html, images, attachments, renamed);
            if (keepNames) KeepRenamed(id, html, images, attachments, renamed);
        }

        return new NoteItem
        {
            Id = id, Rev = r.GetInt64(0),
            Folder = r.IsDBNull(1) ? null : r.GetString(1),
            SortOrder = r.IsDBNull(2) ? null : r.GetDouble(2),
            Title = r.GetString(3), CustomTitle = r.IsDBNull(4) ? null : r.GetString(4),
            Color = r.GetString(5), Important = r.GetInt64(6) != 0,
            Alarm = r.IsDBNull(7) ? null : Time(r.GetString(7)), AlarmActive = r.GetInt64(8) != 0,
            Archived = r.IsDBNull(9) ? null : Time(r.GetString(9)), Deleted = r.IsDBNull(10) ? null : Time(r.GetString(10)),
            Created = Time(r.GetString(11)), Modified = Time(r.GetString(12)),
            Html = html, Plain = r.GetString(14), Editor = r.IsDBNull(15) || r.GetString(15) == WebTables ? null : r.GetString(15),
            Images = images,
            Attachments = attachments,
            Sources = JsonSerializer.Deserialize<List<SourceRef>>(r.GetString(18)) ?? new(),
            // Fehlt das Feld (NULL), bleibt es auch im Element weg: "weiss nichts davon"
            Tags = r.IsDBNull(19) ? null : JsonSerializer.Deserialize<List<string>>(r.GetString(19))
        };
    }

    private static (string Html, List<string> Images, List<AttachmentRef> Attachments) Renamed(
        string html, List<string> images, List<AttachmentRef> attachments, Dictionary<string, string> renamed)
    {
        foreach (var (from, to) in renamed) html = html.Replace("blob:" + from, "blob:" + to);
        images = images.Select(i => renamed.TryGetValue(i, out var n) ? n : i).ToList();
        foreach (var a in attachments)
            if (renamed.TryGetValue(a.Blob, out var n)) a.Blob = n;
        return (html, images, attachments);
    }

    /// <summary>Die berichtigten Namen auch hier - ohne neue Revision, die
    /// Notiz geht ja gerade so hinaus.</summary>
    private void KeepRenamed(string id, string html, List<string> images, List<AttachmentRef> attachments, Dictionary<string, string> renamed)
    {
        foreach (var (from, to) in renamed)
            if (GetBlob(from) is byte[] data) PutBlob(to, data);
        Exec("UPDATE notes SET html=$h, images=$i, attachments=$a WHERE sync_id=$s;",
             ("$h", html), ("$i", JsonSerializer.Serialize(images)), ("$a", JsonSerializer.Serialize(attachments)), ("$s", id));
    }

    /// <summary>
    /// Nach einem Wechsel des Schluessels (Umzug, neu eingerichtet): Bilder
    /// und Anhaenge aller Notizen auf die Namen des neuen Schluessels bringen.
    /// Betroffene Notizen bekommen eine neue Revision und gehen beim
    /// naechsten Durchgang neu hinaus - auch die, die schon mit alten Namen
    /// oben liegen. Zurueck: wie viele.
    /// </summary>
    public int RekeyBlobs(Func<byte[], string> nameOf)
    {
        var notes = new List<(string Id, string Html, string Images, string Attachments)>();
        using (var conn = Open())
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT sync_id, html, images, attachments FROM notes;";
            using var r = cmd.ExecuteReader();
            while (r.Read()) notes.Add((r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3)));
        }

        int count = 0;
        foreach (var (id, html0, imagesJson, attachmentsJson) in notes)
        {
            var images = JsonSerializer.Deserialize<List<string>>(imagesJson) ?? new();
            var attachments = JsonSerializer.Deserialize<List<AttachmentRef>>(attachmentsJson) ?? new();
            var renamed = new Dictionary<string, string>();
            foreach (var name in images.Concat(attachments.Select(a => a.Blob)).Distinct())
                if (GetBlob(name) is byte[] data && nameOf(data) is var now && now != name)
                    renamed[name] = now;
            if (renamed.Count == 0) continue;

            var (html, imgs, atts) = Renamed(html0, images, attachments, renamed);
            KeepRenamed(id, html, imgs, atts, renamed);
            Exec("UPDATE notes SET sync_rev = sync_rev + 1 WHERE sync_id=$s;", ("$s", id));
            count++;
        }
        return count;
    }

    public void ApplyFolder(FolderItem item) =>
        Exec(@"INSERT INTO note_folders (sync_id, sync_rev, parent, name, sort_order, created, modified)
               VALUES ($s, $r, $p, $n, $o, $c, $m)
               ON CONFLICT(sync_id) DO UPDATE SET sync_rev=$r, parent=$p, name=$n, sort_order=$o, modified=$m;",
             ("$s", item.Id), ("$r", item.Rev), ("$p", item.Parent), ("$n", item.Name), ("$o", item.SortOrder),
             ("$c", Iso(item.Created)), ("$m", Iso(item.Modified)));

    public bool ApplyNote(NoteItem item, IBlobStore blobs)
    {
        foreach (var name in item.Blobs().Distinct())
        {
            var data = blobs.GetBlob(name);
            if (data == null) return false;
            Exec("INSERT OR IGNORE INTO note_blobs (name, data) VALUES ($n, $d);", ("$n", name), ("$d", data));
        }

        // Versionen (notesversions): der bisherige Stand hier, bevor der vom Gerät ihn ersetzt - eigene Tabellen, der Abgleich merkt nichts
        if (Features.On(Features.NotesVersions) && QueryNotes("WHERE sync_id = $s", ("$s", item.Id)).FirstOrDefault() is { } here && here.Html != item.Html)
            NoteVersions.BeforeChange(_db, item.Id, new(here.Html, here.Plain, here.Title, here.Modified), item.Html, item.Plain,
                new NoteVersions.Source("notizi", string.IsNullOrWhiteSpace(item.Device) ? null : item.Device), DateTime.UtcNow);

        Exec(@"INSERT INTO notes (sync_id, sync_rev, folder, sort_order, title, custom_title, color, important, alarm, alarm_active,
                                  archived, deleted, created, modified, html, plain, editor, images, attachments, sources, tags)
               VALUES ($s, $r, $f, $o, $t, $ct, $c, $i, $a, $aa, $ar, $d, $cr, $m, $h, $p, $e, $im, $at, $so, $tg)
               ON CONFLICT(sync_id) DO UPDATE SET sync_rev=$r, folder=$f, sort_order=$o, title=$t, custom_title=$ct, color=$c,
                   important=$i, alarm=$a, alarm_active=$aa, archived=$ar, deleted=$d, modified=$m, html=$h, plain=$p,
                   editor=$e, images=$im, attachments=$at, sources=$so, tags=COALESCE($tg, tags);",
             ("$s", item.Id), ("$r", item.Rev), ("$f", item.Folder), ("$o", item.SortOrder),
             ("$t", string.IsNullOrEmpty(item.Title) ? TitleOf(item.Plain) : item.Title), ("$ct", item.CustomTitle),
             ("$c", item.Color), ("$i", item.Important ? 1 : 0), ("$a", item.Alarm is DateTime al ? Iso(al) : null),
             ("$aa", item.AlarmActive ? 1 : 0), ("$ar", item.Archived is DateTime ar ? Iso(ar) : null),
             ("$d", item.Deleted is DateTime d ? Iso(d) : null), ("$cr", Iso(item.Created)), ("$m", Iso(item.Modified)),
             ("$h", item.Html), ("$p", item.Plain), ("$e", item.Editor),
             ("$im", JsonSerializer.Serialize(item.Images)), ("$at", JsonSerializer.Serialize(item.Attachments)),
             ("$so", JsonSerializer.Serialize(item.Sources)),
             // Ohne Feld (Geraet vor den Tags): vorhandene Tags nicht anfassen
             ("$tg", item.Tags == null ? null : JsonSerializer.Serialize(item.Tags)));
        return true;
    }

    public bool FolderExists(string id)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT 1 FROM note_folders WHERE sync_id=$s;";
        cmd.Parameters.AddWithValue("$s", id);
        return cmd.ExecuteScalar() != null;
    }

    public void DeleteLocal(string id, string kind)
    {
        if (kind == SyncItem.FolderKind)
        {
            // Unterordner mit; die Notizen darin schickt das andere Geraet
            // ohnehin als Papierkorb.
            foreach (var child in GetFolders(id)) DeleteLocal(child.SyncId, kind);
            Exec("DELETE FROM note_folders WHERE sync_id=$s;", ("$s", id));
        }
        else
        {
            Exec("DELETE FROM notes WHERE sync_id=$s;", ("$s", id));
            if (Features.On(Features.NotesVersions)) NoteVersions.Forget(_db, id);
        }
    }

    public long RevOf(string id, string kind)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = $"SELECT sync_rev FROM {(kind == SyncItem.FolderKind ? "note_folders" : "notes")} WHERE sync_id=$s;";
        cmd.Parameters.AddWithValue("$s", id);
        return Convert.ToInt64(cmd.ExecuteScalar() ?? -1L);
    }

    public void Rekey(string oldId, string newId, string kind)
    {
        Exec($"UPDATE {(kind == SyncItem.FolderKind ? "note_folders" : "notes")} SET sync_id=$n WHERE sync_id=$o;",
             ("$o", oldId), ("$n", newId));
        // Versionen (notesversions) gehen mit
        if (kind != SyncItem.FolderKind && Features.On(Features.NotesVersions))
        {
            NoteVersions.Ensure(_db);
            Exec("UPDATE note_versions SET sync_id=$n WHERE sync_id=$o; UPDATE OR REPLACE note_version_head SET sync_id=$n WHERE sync_id=$o;",
                 ("$o", oldId), ("$n", newId));
        }
    }

    // ==================================================================

    /// <summary>Titel aus der ersten Zeile - wie notizi auf dem PC.</summary>
    public static string TitleOf(string plain)
    {
        var line = plain.Replace("\r", "").Split('\n').Select(l => l.Trim()).FirstOrDefault(l => l.Length > 0) ?? "";
        return line.Length > 60 ? line[..60].TrimEnd() + "…" : line;
    }

    private static string Now() => Iso(DateTime.UtcNow);
    private static string Iso(DateTime t) => t.ToUniversalTime().ToString("o");
    private static DateTime Time(string s) =>
        DateTime.Parse(s, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.RoundtripKind).ToUniversalTime();
}
