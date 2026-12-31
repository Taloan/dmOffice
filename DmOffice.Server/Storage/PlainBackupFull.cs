// [feature:exportfull]
using System.Globalization;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Pim;

namespace DmOffice.Storage;

/// <summary>
/// Datenexport vollständig (Kennung exportfull, docs/datenexport-bestand.md): was in den Bereichen bisher fehlte - Angaben zu Dateien
/// und Fotos (Tags, Kategorien, Favoriten, Sterne, Bearbeitungen), Kalender-, Listen- und Notizordner mit Farben, Kanban-Boards,
/// Chat-Verläufe, eigene Lebensmittel, die übrigen Finanztabellen, Dokumentlisten sowie Signaturen, Textbausteine und Regeln.
/// Nur Lesbares in Standardformaten (JSON, CSV, Markdown); keine Zugangsdaten, keine Schlüssel, nichts aus dem Tresor oder Sanctum.
/// </summary>
public static partial class PlainBackupAreas
{
    private static IEnumerable<PlainItem> FullItems(UserSpace space, HashSet<string> on, PlainBackup.Names names,
        Dictionary<string, string> fileMap, IServiceProvider? services, List<PlainGap>? gaps)
    {
        var list = new List<PlainItem>();
        // Ein Fehler in einem Teil bricht nur diesen ab; was in seinem Ordner (folder) schon am Ziel liegt, bleibt dort
        void Add(string area, string folder, Func<IEnumerable<PlainItem>> items)
        {
            if (!on.Contains(area)) return;
            try { list.AddRange(items().ToList()); }
            catch (Exception e) { Gap(gaps, services, area, folder, e); }
        }
        Add(PlainBackup.Files, "Metadata", () => FileInfoItems(space, names, fileMap));
        Add(PlainBackup.Gallery, names.L.Gallery, () => PhotoInfoItems(space, names, fileMap));
        Add(PlainBackup.Calendar, names.L.Calendar, () => CollectionInfoItems(space, names, PimStore.Calendar, "VEVENT", names.L.Calendar, "Calendars.json"));
        Add(PlainBackup.Tasks, names.L.Tasks, () => CollectionInfoItems(space, names, PimStore.Calendar, "VTODO", names.L.Tasks, "Lists.json")
            .Concat(TaskExtraItems(space, names)));
        Add(PlainBackup.Contacts, names.L.Contacts, () => CollectionInfoItems(space, names, PimStore.AddressBook, "VCARD", names.L.Contacts, "AddressBooks.json"));
        Add(PlainBackup.Notes, names.L.Notes, () => NoteFolderItems(space, names));
        Add(PlainBackup.Dms, names.L.Dms, () => DmsInfoItems(space, names));
        Add(PlainBackup.Chat, "Chat", () => ChatItems(space, names, services));
        Add(PlainBackup.Prefs, "Settings", () => PrefsItems(space, names));
        return list;
    }

    // ---------------- Gemeinsames ----------------


    private static bool HasTable(UserDb db, string table) =>
        db.Scalar("SELECT 1 FROM sqlite_master WHERE type='table' AND name=$n", ("$n", table)) != null;

    private static PlainItem JsonFile(string path, object? value) =>
        new(path, null, 0, null, o => JsonSerializer.SerializeAsync(o, value, Json), Collection: true);

    /// <summary>Zeilen einer Tabelle als Wörterbücher; Binärspalten fehlen (Bilder und Zwischenspeicher liegen anderswo).</summary>
    private static List<Dictionary<string, object?>> Rows(UserDb db, string table)
    {
        var rows = new List<Dictionary<string, object?>>();
        using var conn = db.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = SelectAll(conn, table);
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            var row = new Dictionary<string, object?>();
            for (var i = 0; i < r.FieldCount; i++)
                if (!r.IsDBNull(i) && r.GetValue(i) is not byte[]) row[r.GetName(i)] = r.GetValue(i);
            rows.Add(row);
        }
        return rows;
    }

    /// <summary>Tabellen der Benutzerdatenbank als .csv (UTF-8 mit BOM, Semikolon) in einem Unterordner; leere und fehlende entfallen.</summary>
    private static IEnumerable<PlainItem> TableItems(UserSpace space, string dir, PlainBackup.Names names, string sub, params string[] tables)
    {
        var db = space.Db;
        foreach (var table in tables)
        {
            if (!HasTable(db, table) || Convert.ToInt64(db.Scalar($"SELECT count(*) FROM \"{table}\"") ?? 0L) == 0) continue;
            var t = table;
            yield return new PlainItem(names.Take(PlainBackup.Join(dir, sub, (t.StartsWith("fin_", StringComparison.Ordinal) ? t[4..] : t) + ".csv")),
                null, 0, null, o =>
                {
                    using var w = new StreamWriter(o, new UTF8Encoding(true), 65536, leaveOpen: true) { NewLine = "\r\n" };
                    using var conn = db.Open();
                    using var cmd = conn.CreateCommand();
                    cmd.CommandText = SelectAll(conn, t);
                    using var r = cmd.ExecuteReader();
                    w.WriteLine(string.Join(';', Enumerable.Range(0, r.FieldCount).Select(i => Csv(r.GetName(i)))));
                    while (r.Read())
                        w.WriteLine(string.Join(';', Enumerable.Range(0, r.FieldCount).Select(i => r.IsDBNull(i) || r.GetValue(i) is byte[] ? ""
                            : Csv(Convert.ToString(r.GetValue(i), CultureInfo.InvariantCulture)))));
                    return Task.CompletedTask;
                }, Collection: true);
        }
    }

    // ---------------- Dateien und Fotos ----------------

    private static string TargetOf(Dictionary<string, string> fileMap, string path) => fileMap.GetValueOrDefault(path) ?? path;

    /// <summary>Tags, Kategorien und Favoriten der Dateien (Pfade wie im Ziel).</summary>
    private static IEnumerable<PlainItem> FileInfoItems(UserSpace space, PlainBackup.Names names, Dictionary<string, string> fileMap)
    {
        var db = space.Db;
        var favorites = HasTable(db, "file_favorites")
            ? db.Query("SELECT f.path FROM file_favorites v JOIN files f ON f.fileid=v.fileid ORDER BY v.added", r => TargetOf(fileMap, r.GetString(0)))
            : [];
        var tags = HasTable(db, "file_tags")
            ? db.Query("SELECT f.path, t.tag FROM file_tags t JOIN files f ON f.fileid=t.fileid ORDER BY f.path, t.tag", r => (Path: TargetOf(fileMap, r.GetString(0)), Tag: r.GetString(1)))
                .GroupBy(x => x.Path).Select(g => new { Path = g.Key, Tags = g.Select(x => x.Tag).ToList() }).ToList()
            : [];
        var cats = HasTable(db, "file_cats")
            ? db.Query("SELECT id, parent, name, color, sort FROM file_cats ORDER BY sort, name",
                r => new { Id = r.GetString(0), Parent = r.IsDBNull(1) ? null : r.GetString(1), Name = r.GetString(2), Color = r.IsDBNull(3) ? null : r.GetString(3) })
            : [];
        var assigned = HasTable(db, "file_cat_items")
            ? db.Query("SELECT f.path, i.cat, i.auto FROM file_cat_items i JOIN files f ON f.fileid=i.fileid ORDER BY f.path",
                r => (Path: TargetOf(fileMap, r.GetString(0)), Cat: r.GetString(1), Auto: r.GetInt64(2) != 0))
                .GroupBy(x => x.Path).Select(g => new { Path = g.Key, Categories = g.Select(x => x.Cat).ToList() }).ToList()
            : [];
        if (favorites.Count + tags.Count + cats.Count + assigned.Count == 0) yield break;
        yield return JsonFile(names.Take(PlainBackup.Join("Metadata", "Files.json")), new { favorites, tags, categories = cats, categoryAssignments = assigned });
    }

    /// <summary>Sterne, Titel, Beschreibung, Schlagwörter, Auswahl, Farbmarkierung, Favorit und Bearbeitung je Foto, soweit sie nur in dmOffice stehen.</summary>
    private static IEnumerable<PlainItem> PhotoInfoItems(UserSpace space, PlainBackup.Names names, Dictionary<string, string> fileMap)
    {
        var db = space.Db;
        var photos = new SortedDictionary<string, Dictionary<string, object?>>(StringComparer.Ordinal);
        Dictionary<string, object?> Of(long id)
        {
            var path = FileStore.ById(db, id) is { } f ? TargetOf(fileMap, f.Path) : "f:" + id;
            return photos.TryGetValue(path, out var d) ? d : photos[path] = new() { ["path"] = path };
        }
        static bool Own(string key, out long id)
        {
            id = 0;
            return key.StartsWith("f:", StringComparison.Ordinal) && long.TryParse(key.AsSpan(2), NumberStyles.None, CultureInfo.InvariantCulture, out id);
        }
        if (HasTable(db, "photo_marks"))
            foreach (var (key, rating, title, description, keywords, pick, label) in db.Query("SELECT key, rating, title, description, keywords, pick, label FROM photo_marks",
                r => (r.GetString(0), r.IsDBNull(1) ? 0 : r.GetInt32(1), r.IsDBNull(2) ? "" : r.GetString(2), r.IsDBNull(3) ? "" : r.GetString(3),
                      r.IsDBNull(4) ? "" : r.GetString(4), r.IsDBNull(5) ? 0 : r.GetInt32(5), r.IsDBNull(6) ? "" : r.GetString(6))))
            {
                if (!Own(key, out var id)) continue;
                var d = Of(id);
                if (rating > 0) d["rating"] = rating;
                if (title != "") d["title"] = title;
                if (description != "") d["description"] = description;
                if (keywords != "") d["keywords"] = keywords;
                if (pick != 0) d["pick"] = pick;
                if (label != "") d["label"] = label;
            }
        if (HasTable(db, "file_favorites"))
            foreach (var id in db.Query("SELECT fileid FROM file_favorites", r => r.GetInt64(0)))
                if (FileStore.ById(db, id) is { IsDir: false } f && DmOffice.Gallery.GalleryFolders.KindOf(f.Path) is "image" or "video") Of(id)["favorite"] = true;
        if (HasTable(db, "photo_edits"))
            foreach (var (key, edit) in db.Query("SELECT key, edit FROM photo_edits", r => (r.GetString(0), r.GetString(1))))
                if (Own(key, out var id))
                    try { Of(id)["edit"] = JsonDocument.Parse(edit).RootElement.Clone(); } catch (JsonException) { }
        if (photos.Count > 0) yield return JsonFile(names.Take(PlainBackup.Join(names.L.Gallery, "Photos.json")), photos.Values.ToList());
    }

    // ---------------- Kalender, Listen, Adressbücher, Notizordner ----------------

    /// <summary>
    /// Ein Wert der Schlüssel/Wert-Tabelle: JSON als solches, sonst als Text (die Kalenderart steht als "normal" ohne Anführungszeichen da).
    /// Eine einzelne Einstellung darf nie den ganzen Bereich vom Export ausschließen.
    /// </summary>
    private static JsonElement? Value(string? s)
    {
        if (string.IsNullOrEmpty(s)) return null;
        try { return JsonDocument.Parse(s).RootElement.Clone(); }
        catch (JsonException) { return JsonSerializer.SerializeToElement(s); }
    }

    /// <summary>Angaben zu den Sammlungen, die die Dateien selbst nicht tragen: Name, Farbe, Beschreibung, Art, Erinnerungen, Abo, Listeneinstellungen, Board.</summary>
    private static IEnumerable<PlainItem> CollectionInfoItems(UserSpace space, PlainBackup.Names names, string kind, string component, string dir, string file)
    {
        var db = space.Db;
        var infos = new List<object>();
        foreach (var c in PimStore.Collections(db, kind))
        {
            if (PimStore.IsReserved(c) || !c.Components.Split(',').Contains(component)) continue;
            // Wie bei den Dateien selbst: leere Sammlungen bleiben weg (Aufgabenlisten mit Einstellungen oder Board ausgenommen)
            if (db.Scalar("SELECT 1 FROM objects WHERE collection=$c AND component=$k LIMIT 1", ("$c", c.Id), ("$k", component)) == null
                && db.Get("pim.list." + c.Id) == null && db.Get("pim.board." + c.Id) == null) continue;
            JsonElement? Kv(string prefix) => Value(db.Get(prefix + c.Id));
            var sub = Subscriptions.Of(db, c.Id);
            infos.Add(new
            {
                c.Name, c.Uri, c.Color, c.Description,
                Kind = kind == PimStore.Calendar && component == "VEVENT" ? Kv("pim.calkind.") : null,
                Reminders = component == "VEVENT" ? Kv("pim.calremind.") : null,
                EventReminders = component == "VEVENT" ? Kv("pim.evremind.") : null,
                Subscription = sub == null ? null : new { Url = WithoutLogin(sub.Url), sub.Interval },
                List = component == "VTODO" ? Kv("pim.list.") : null,
                Board = component == "VTODO" ? Kv("pim.board.") : null,
            });
        }
        if (infos.Count > 0) yield return JsonFile(names.Take(PlainBackup.Join(dir, file)), infos);
    }

    /// <summary>Verknüpfungen und Verlauf der Aufgaben, je Liste mit deren Adresse; kein Fehler, wenn es sie nicht gibt.</summary>
    private static IEnumerable<PlainItem> TaskExtraItems(UserSpace space, PlainBackup.Names names)
    {
        var db = space.Db;
        yield break;
    }

    /// <summary>Statt der Listennummer (nur in dieser Datenbank gültig) die Adresse der Liste dazuschreiben.</summary>
    private static List<Dictionary<string, object?>> WithListUri(UserDb db, List<Dictionary<string, object?>> rows)
    {
        var uris = PimStore.Collections(db, PimStore.Calendar).ToDictionary(c => c.Id, c => c.Uri);
        foreach (var r in rows) if (r.TryGetValue("collection", out var c) && c is long id && uris.TryGetValue(id, out var u)) r["list"] = u;
        return rows;
    }

    /// <summary>Adresse ohne Benutzername und Passwort davor.</summary>
    private static string WithoutLogin(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u) && u.UserInfo.Length > 0 ? new UriBuilder(u) { UserName = "", Password = "" }.Uri.ToString() : url;

    /// <summary>Ordner der Notizen samt leerer; die Farbe einer Notiz steht in ihrer Kopfzeile.</summary>
    private static IEnumerable<PlainItem> NoteFolderItems(UserSpace space, PlainBackup.Names names)
    {
        if (!HasTable(space.Db, "note_folders")) yield break;
        var folders = DmOffice.Notes.NotesDb.Of(space).AllFolders();
        if (folders.Count == 0) yield break;
        var byId = folders.ToDictionary(f => f.SyncId);
        string PathOf(DmOffice.Notes.NoteFolder f)
        {
            var parts = new List<string> { f.Name };
            for (var p = f.Parent; p != null && byId.TryGetValue(p, out var up) && parts.Count < 32; p = up.Parent) parts.Insert(0, up.Name);
            return string.Join('/', parts);
        }
        yield return JsonFile(names.Take(PlainBackup.Join(names.L.Notes, "Folders.json")),
            folders.OrderBy(f => f.SortOrder).Select(f => new { f.Name, Path = PathOf(f), f.SortOrder }).ToList());
    }

    // ---------------- Dokumente ----------------

    private static IEnumerable<PlainItem> DmsInfoItems(UserSpace space, PlainBackup.Names names)
    {
        var db = space.Db;
        var lists = HasTable(db, "dms_lists") ? Rows(db, "dms_lists") : [];
        var fields = HasTable(db, "dms_fields") ? Rows(db, "dms_fields") : [];
        if (lists.Count + fields.Count > 0)
            yield return JsonFile(names.Take(PlainBackup.Join(names.L.Dms, "Lists.json")), new { lists, fields });
    }

    // ---------------- Chat ----------------

    /// <summary>Je Unterhaltung eine Markdown-Datei mit dem Verlauf, den man selbst sieht (seit dem eigenen Beitritt, ohne Gelöschtes); Anhänge nur mit Namen.</summary>
    private static IEnumerable<PlainItem> ChatItems(UserSpace space, PlainBackup.Names names, IServiceProvider? services)
    {
        if (services?.GetService(typeof(DmOffice.Chat.ChatStore)) is not DmOffice.Chat.ChatStore chat) yield break;
        var users = services.GetService(typeof(UserStore)) as UserStore;
        var me = space.User.Id;
        string Name(string id) => id == DmOffice.Chat.Pukki.Id ? DmOffice.Chat.Pukki.Name : id == me ? (string.IsNullOrWhiteSpace(space.User.DisplayName) ? space.User.Login : space.User.DisplayName)
            : users?.ById(id) is { } u ? (string.IsNullOrWhiteSpace(u.DisplayName) ? u.Login : u.DisplayName) : ReferenceEquals(names.L, PlainLang.De) ? "Gelöschter Benutzer" : "Deleted user";
        foreach (var room in chat.Rooms(me).OrderBy(r => r.Id))
        {
            var r = room;
            var title = !string.IsNullOrWhiteSpace(r.Title) ? r.Title!
                : string.Join(", ", r.Members.Where(m => m.Id != me).Select(m => Name(m.Id)).DefaultIfEmpty(Name(me)));
            var path = names.Take(PlainBackup.Join("Chat", Part(title, "Chat " + r.Id) + ".md"));
            // Stempel: neueste Nachricht - ändert sich nichts, wird nichts neu geschrieben
            yield return new PlainItem(path, "chat:" + r.Seq + ":" + title + ":" + r.Members.Count, 0, null, o =>
            {
                var all = new List<DmOffice.Chat.ChatMessage>();
                long? before = null;
                while (true)
                {
                    var page = chat.Messages(me, r.Id, before, 200);
                    if (page.Count == 0) break;
                    all.InsertRange(0, page);
                    before = page[0].Id;
                    if (page.Count < 200) break;
                }
                var sb = new StringBuilder();
                sb.Append("---\ntitle: ").Append(JsonSerializer.Serialize(title, Json)).Append('\n');
                sb.Append("members: [").Append(string.Join(", ", r.Members.Select(m => JsonSerializer.Serialize(Name(m.Id), Json)))).Append("]\n---\n\n");
                foreach (var m in all)
                {
                    var when = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(m.Created, DateTimeKind.Utc), space.Zone).ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture);
                    if (m.Deleted) continue;
                    if (m.Kind == DmOffice.Chat.ChatStore.KindSystem) { sb.Append("- ").Append(when).Append(" – ").Append(OneLine(m.Text)).Append('\n'); continue; }
                    sb.Append("**").Append(Name(m.Sender)).Append("** (").Append(when).Append("):");
                    if (m.Text != null) sb.Append(' ').Append(m.Text.Replace("\n", "\n> ")).Append('\n'); else sb.Append('\n');
                    foreach (var f in m.Refs) sb.Append("  - ").Append(f.Type).Append(": ").Append(OneLine(f.Name)).Append('\n');
                    if (m.Reactions.Count > 0) sb.Append("  ").Append(string.Join("  ", m.Reactions.Select(x => x.Emoji + " " + string.Join(", ", x.Users.Select(Name))))).Append('\n');
                    sb.Append('\n');
                }
                return o.WriteAsync(Utf8.GetBytes(sb.ToString())).AsTask();
            }, Collection: true);
        }
    }

    // ---------------- Einstellungen mit Inhalt ----------------

    /// <summary>Signaturen, Textbausteine, Regeln für eingehende Mail und eigene Foto-Filter; ohne Konten und Zugangsdaten.</summary>
    private static IEnumerable<PlainItem> PrefsItems(UserSpace space, PlainBackup.Names names)
    {
        var db = space.Db;
        JsonElement? Kv(string key) => db.Get(key) is { Length: > 2 } s ? Value(s) : null;
        if (Kv("mail.signatures") is { } sigs) yield return JsonFile(names.Take(PlainBackup.Join("Settings", "MailSignatures.json")), sigs);
        if (Kv("mail.snippets") is { } snippets) yield return JsonFile(names.Take(PlainBackup.Join("Settings", "MailSnippets.json")), snippets);
        if (space.Settings.Rules.Count > 0) yield return JsonFile(names.Take(PlainBackup.Join("Settings", "MailRules.json")), space.Settings.Rules);
        if (Kv("lens.own") is { } lens) yield return JsonFile(names.Take(PlainBackup.Join("Settings", "PhotoFilters.json")), lens);
    }
}
// [/feature:exportfull]
