using System.Collections.Concurrent;
using System.Text;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Storage;

namespace DmOffice.Gallery;

/// <summary>
/// Kennung photodbfirst: Foto-Angaben zuerst in die Datenbank, die Datei holt der Hintergrund nach.
/// <para>Jede Änderung von Sterne, Titel, Beschreibung, Stichwörtern, Markierung oder Farbe steht sofort in <see cref="PhotoMarks"/>
/// (geht beim Lesen dem Wert aus der Datei vor) und je Feld in photo_pending als „noch nicht in der Datei“ - mit dem Wert, den die Datei
/// beim Ändern hatte (so weit dmOffice ihn kannte), und dem Zeitpunkt. Mit „Angaben in die Fotos schreiben“ schreibt
/// <see cref="FlushAsync"/> die offenen Felder in die Datei (JPEG selbst oder Sidecar-Datei) und nimmt sie erst danach wieder aus der
/// Datenbank - dann gilt wieder die Datei. Scheitert das Schreiben (Ordner nur zum Lesen, nicht erreichbar), bleibt alles stehen und
/// wird später nachgeholt (Neustart, nach dem Einlesen, in Abständen).</para>
/// <para>Vorrang: zeigt die Datei für ein Feld einen anderen Wert als beim Ändern und ist sie nach dem Ändern geändert worden (Lightroom
/// o. Ä.), gilt die Datei und der Vermerk fällt weg; sonst gilt der Vermerk. Der Ort gehört nicht dazu.</para>
/// </summary>
public static class PhotoPending
{
    /// <summary>Felder in der Reihenfolge der Spalten von photo_marks.</summary>
    public static readonly string[] FieldNames = ["rating", "title", "description", "keywords", "pick", "label"];

    private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<UserDb, object> Ensured = new();

    /// <summary>Abstände bis zum nächsten Versuch nach Fehlschlägen (danach immer der letzte).</summary>
    private static readonly TimeSpan[] Backoff = [TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(15), TimeSpan.FromMinutes(30)];

    public static void Ensure(UserDb db)
    {
        if (Ensured.TryGetValue(db, out _)) return;
        PhotoMarks.Ensure(db);
        // file_value: Wert der Datei beim Ändern (vereinheitlicht, siehe Norm); at: Zeitpunkt der letzten Änderung (ms, UTC);
        // next: frühester nächster Versuch nach einem Fehlschlag (ms, UTC)
        db.Exec(@"CREATE TABLE IF NOT EXISTS photo_pending(key TEXT NOT NULL, field TEXT NOT NULL, file_value TEXT NOT NULL, at INTEGER NOT NULL,
            tries INTEGER NOT NULL DEFAULT 0, next INTEGER NOT NULL DEFAULT 0, error TEXT, PRIMARY KEY(key, field)) WITHOUT ROWID");
        Ensured.AddOrUpdate(db, true);
    }

    /// <summary>Gibt es die Tabelle schon (ohne sie anzulegen)?</summary>
    private static bool Exists(UserDb db) =>
        Ensured.TryGetValue(db, out _) || db.Scalar("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'photo_pending'") != null;

    /// <summary>Gilt der neue Weg für diesen Benutzer? (Schalter an, „Angaben in die Fotos schreiben“ an, kein Demo-Server)</summary>
    public static bool Active(UserSpace space) => Features.On(Features.PhotoDbFirst) && space.Settings.PhotoWriteXmp && !Demo.Enabled;

    /// <summary>Zahl der Fotos mit Angaben, die noch nicht in der Datei stehen.</summary>
    public static long Count(UserDb db) => Exists(db) ? Convert.ToInt64(db.Scalar("SELECT COUNT(DISTINCT key) FROM photo_pending") ?? 0L) : 0;

    public sealed record Info(List<string> Fields, long Since, int Tries, string? Error);

    /// <summary>Was für dieses Foto noch nicht in der Datei steht; null, wenn nichts.</summary>
    public static Info? Of(UserDb db, string key)
    {
        if (!Exists(db)) return null;
        var rows = db.Query("SELECT field, at, tries, error FROM photo_pending WHERE key = $k",
            r => (Field: r.GetString(0), At: r.GetInt64(1), Tries: r.GetInt32(2), Error: r.IsDBNull(3) ? null : r.GetString(3)), ("$k", key));
        if (rows.Count == 0) return null;
        return new Info(FieldNames.Where(f => rows.Any(r => r.Field == f)).ToList(), rows.Min(r => r.At), rows.Max(r => r.Tries),
            rows.Select(r => r.Error).FirstOrDefault(e => e != null));
    }

    // ---------------- Vermerken ----------------

    /// <summary>
    /// Änderung vermerken: Werte in photo_marks (gehen sofort vor), je Feld eine Zeile in photo_pending. Steht das Feld schon offen da,
    /// bleibt der Wert der Datei von damals, der Zeitpunkt wird der neue.
    /// </summary>
    public static void Note(UserSpace space, ServerConfig config, string key, PhotoMeta.Fields f)
    {
        var db = space.Db;
        Ensure(db);
        f = f with { Lat = null, Lon = null };
        if (!f.HasXmpOnly) return;
        var file = IndexValues(space, config, key);
        PhotoMarks.Set(db, key, f, file?.Keywords);
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        foreach (var field in Changed(f))
            db.Exec(@"INSERT INTO photo_pending(key, field, file_value, at) VALUES($k, $f, $v, $a)
                ON CONFLICT(key, field) DO UPDATE SET at = MAX(excluded.at, photo_pending.at + 1), tries = 0, next = 0, error = NULL",
                ("$k", key), ("$f", field), ("$v", Norm(field, file == null ? null : Value(file, field))), ("$a", now));
    }

    private static IEnumerable<string> Changed(PhotoMeta.Fields f)
    {
        if (f.Rating != null) yield return "rating";
        if (f.Title != null) yield return "title";
        if (f.Description != null) yield return "description";
        if (f.HasKeywords) yield return "keywords";
        if (f.Pick != null) yield return "pick";
        if (f.Label != null) yield return "label";
    }

    /// <summary>Werte der Datei, wie der Index sie kennt (ohne die aus photo_marks).</summary>
    private static FileMeta.Row? IndexValues(UserSpace space, ServerConfig config, string key)
    {
        var db = space.Db;
        if (key.StartsWith("ext:", StringComparison.Ordinal))
        {
            var (src, rel) = GalleryFolders.Resolve(space, config, key[4..]);
            return db.Query("SELECT rating, title, description, keywords, pick, label FROM gallery_ext WHERE source = $s AND path = $p", RowOf, ("$s", src.Id), ("$p", rel)).FirstOrDefault();
        }
        FileMeta.Ensure(db);
        return db.Query("SELECT rating, title, description, keywords, pick, label FROM file_meta WHERE path = $p", RowOf, ("$p", key)).FirstOrDefault();
    }

    private static FileMeta.Row RowOf(Microsoft.Data.Sqlite.SqliteDataReader r) => new("", null, null, null, null, null, null, null, null, null, null, null, null,
        r.IsDBNull(0) ? null : Convert.ToInt32(r.GetValue(0)), r.IsDBNull(1) ? null : r.GetString(1), r.IsDBNull(3) ? null : r.GetString(3),
        r.IsDBNull(5) ? null : r.GetString(5), r.IsDBNull(2) ? null : r.GetString(2), r.IsDBNull(4) ? null : Convert.ToInt32(r.GetValue(4)));

    private static object? Value(FileMeta.Row r, string field) => field switch
    {
        "rating" => r.Rating, "title" => r.Title, "description" => r.Description, "keywords" => r.Keywords, "pick" => r.Pick, "label" => r.Label, _ => null,
    };

    private static FileMeta.Row FromSidecar(Sidecar.Data d) => new("", null, null, null, null, null, null, null, null, null, null, null, null,
        d.Rating, d.Title, d.Keywords.Count > 0 ? string.Join("\n", d.Keywords) : null, d.Label, d.Description, d.Pick);

    /// <summary>
    /// Wert eines Felds zum Vergleichen: Sterne 0-5, Markierung -1/0/1, Texte getrimmt (fehlend = leer), Stichwörter klein, sortiert und
    /// ohne Doppelte (Reihenfolge und Schreibweise zählen nicht). Werte aus photo_marks: 0 bzw. leer heißt „entfernt“.
    /// </summary>
    public static string Norm(string field, object? v)
    {
        var s = v switch { null => "", long l => l.ToString(System.Globalization.CultureInfo.InvariantCulture), int i => i.ToString(System.Globalization.CultureInfo.InvariantCulture), _ => v.ToString() ?? "" };
        switch (field)
        {
            case "rating":
                return int.TryParse(s, out var r) && r is >= 1 and <= 5 ? r.ToString(System.Globalization.CultureInfo.InvariantCulture) : "0";
            case "pick":
                return int.TryParse(s, out var p) ? Math.Sign(p).ToString(System.Globalization.CultureInfo.InvariantCulture) : "0";
            case "label":
                return s.Trim().ToLowerInvariant();
            case "keywords":
                return string.Join("\n", Keywords(s).Select(k => k.ToLowerInvariant()).Distinct().Order(StringComparer.Ordinal));
            default:
                return s.Trim();
        }
    }

    private static List<string> Keywords(string? s) =>
        (s ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(k => k.Trim()).Where(k => k.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToList();

    // ---------------- Nachholen ----------------

    private static readonly ConcurrentDictionary<string, bool> Queued = new();

    /// <summary>Nachholen für diesen Benutzer anstoßen (hinter seinen übrigen Schreibvorgängen, einmal in der Schlange).</summary>
    /// <param name="all">auch Einträge, deren nächster Versuch noch nicht dran ist (Neustart, Ordner wieder beschreibbar)</param>
    public static void Request(UserSpace space, ServerConfig config, bool all = false)
    {
        if (!Active(space)) return;
        if (all && Exists(space.Db)) space.Db.Exec("UPDATE photo_pending SET next = 0");
        if (!Queued.TryAdd(space.User.Id, true)) return;
        GalleryInfo.Later(space, async () =>
        {
            Queued.TryRemove(space.User.Id, out _);
            try { await FlushAsync(space, config, CancellationToken.None); }
            catch (Exception e) when (e is not OutOfMemoryException) { }
        });
    }

    /// <summary>Für Tests: alles Fällige jetzt nachholen (gibt die Zahl der Fotos zurück, deren Angaben in die Datei kamen oder erledigt sind).</summary>
    public static async Task<int> FlushAsync(UserSpace space, ServerConfig config, CancellationToken ct)
    {
        var db = space.Db;
        if (!Active(space) || !Exists(db)) return 0;
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var keys = db.Query("SELECT key FROM photo_pending GROUP BY key HAVING MAX(next) <= $n ORDER BY MIN(at) LIMIT 500", r => r.GetString(0), ("$n", now));
        if (keys.Count == 0) return 0;
        var done = 0;
        var deferred = false;
        var drivers = new Dictionary<string, (IStorageDriver Driver, bool ReadOnly)>();
        using var job = Activity.Start(space.User.Id, Activity.PhotoInfo, null, keys.Count);
        var errors = new List<string>();
        var report = new List<string>();
        try
        {
            for (var i = 0; i < keys.Count; i++)
            {
                ct.ThrowIfCancellationRequested();
                var key = keys[i];
                job.Progress(i, keys.Count, key[(key.LastIndexOf('/') + 1)..]);
                try
                {
                    switch (await OneAsync(space, config, drivers, key, report, ct))
                    {
                        case Outcome.Done: done++; break;
                        case Outcome.Later: deferred = true; break;
                    }
                }
                catch (Exception e) when (e is not OperationCanceledException and not OutOfMemoryException)
                {
                    var msg = Message(e);
                    Failed(db, key, msg);
                    errors.Add(key[(key.LastIndexOf('/') + 1)..] + ": " + msg);
                }
            }
        }
        finally { foreach (var d in drivers.Values) d.Driver.Dispose(); }
        // Ein Bearbeitetes Foto wird gerade noch geschrieben: gleich noch einmal
        if (deferred) _ = Task.Delay(TimeSpan.FromSeconds(20)).ContinueWith(_ => Request(space, config));
        if (errors.Count > 0) job.Fail(string.Join(" · ", errors.Take(3)) + (errors.Count > 3 ? $" (+{errors.Count - 3})" : ""));
        else if (done > 0 || !deferred) job.Finish(done == 1 ? "1 Foto aktualisiert" : $"{Num.N(done)} Fotos aktualisiert", report);
        return done;
    }

    private enum Outcome { Done, Later, Gone }

    /// <summary>Fehler lesbar: eigene Meldungen wie sie sind, Meldungen des Systems (englisch, mit internen Pfaden) als allgemeiner Satz.</summary>
    private static string Message(Exception e)
    {
        if (e is Pim.PreconditionFailedException) return "Die Datei wurde gerade geändert.";
        var m = e.Message;
        if (m.Contains("Read-only file system", StringComparison.OrdinalIgnoreCase) || e is UnauthorizedAccessException && !m.Contains("dmOffice") && !m.StartsWith("Dieser Ordner", StringComparison.Ordinal))
            return "In diesen Ordner kann dmOffice nicht schreiben.";
        if (e is IOException && (m.Contains("No space left", StringComparison.OrdinalIgnoreCase) || m.Contains("Disk full", StringComparison.OrdinalIgnoreCase)))
            return "Auf dem Speicher ist kein Platz mehr frei.";
        return m;
    }

    /// <summary>Fehlschlag vermerken; der nächste Versuch kommt mit wachsendem Abstand.</summary>
    private static void Failed(UserDb db, string key, string error)
    {
        var tries = Convert.ToInt32(db.Scalar("SELECT MAX(tries) FROM photo_pending WHERE key = $k", ("$k", key)) ?? 0);
        var wait = Backoff[Math.Min(tries, Backoff.Length - 1)];
        db.Exec("UPDATE photo_pending SET tries = tries + 1, error = $e, next = $n WHERE key = $k",
            ("$e", error.Length > 300 ? error[..300] : error), ("$n", DateTimeOffset.UtcNow.Add(wait).ToUnixTimeMilliseconds()), ("$k", key));
    }

    private sealed record Row(string Field, string FileValue, long At);

    /// <summary>Was die Datei gerade enthält: Werte (null = keine Angaben dort, etwa noch keine Sidecar-Datei) und Änderungszeit (ms, UTC).</summary>
    private sealed record Current(FileMeta.Row? Values, long Modified);

    private static async Task<Outcome> OneAsync(UserSpace space, ServerConfig config, Dictionary<string, (IStorageDriver Driver, bool ReadOnly)> drivers, string key, List<string> report, CancellationToken ct)
    {
        var db = space.Db;
        var rows = db.Query("SELECT field, file_value, at FROM photo_pending WHERE key = $k", r => new Row(r.GetString(0), r.GetString(1), r.GetInt64(2)), ("$k", key));
        var marks = db.Query("SELECT rating, title, description, keywords, pick, label FROM photo_marks WHERE key = $k",
            r => FieldNames.Select((f, i) => r.IsDBNull(i) ? null : r.GetValue(i)).ToArray(), ("$k", key)).FirstOrDefault();
        // Ohne Wert in photo_marks (von Hand entfernt): nichts zu schreiben
        rows = rows.Where(r =>
        {
            if (marks?[Array.IndexOf(FieldNames, r.Field)] != null) return true;
            Drop(db, key, r.Field, r.At, null);
            return false;
        }).ToList();
        if (rows.Count == 0) return Outcome.Done;
        object? Note(string field) => marks![Array.IndexOf(FieldNames, field)];

        if (key.StartsWith("ext:", StringComparison.Ordinal))
        {
            GallerySource src; string rel;
            try { (src, rel) = GalleryFolders.Resolve(space, config, key[4..]); }
            catch (KeyNotFoundException) { DropAll(db, key); return Outcome.Gone; }
            // Beim Einlesen ausgetragen (gelöscht, verschoben): kein Ziel mehr - die Angaben bleiben in photo_marks
            if (db.Scalar("SELECT 1 FROM gallery_ext WHERE source = $s AND path = $p", ("$s", src.Id), ("$p", rel)) == null) { DropAll(db, key); return Outcome.Gone; }
            // Der Foto-Editor schreibt gerade diese Datei: danach
            if (PhotoWork.IsPending(src.Id, rel)) return Outcome.Later;
            return await ExtAsync(space, config, drivers, key, src, rel, rows, Note, report, ct);
        }
        return Own(space, key, rows, Note, report);
    }

    /// <summary>
    /// Felder abgleichen: gilt die Datei (anderer Wert als beim Ändern, nach dem Vermerk geändert) oder steht der Wert schon darin, fällt
    /// der Vermerk weg. Übrig bleibt, was zu schreiben ist.
    /// </summary>
    private static List<Row> Reconcile(UserDb db, string key, List<Row> rows, Current cur, Func<string, object?> note, List<string> fileWins)
    {
        var write = new List<Row>();
        foreach (var r in rows)
        {
            if (cur.Values is { } v)
            {
                var now = Norm(r.Field, Value(v, r.Field));
                if (now != r.FileValue && cur.Modified > r.At) { Drop(db, key, r.Field, r.At, note(r.Field)); fileWins.Add(r.Field); continue; }
                if (now == Norm(r.Field, note(r.Field))) { Drop(db, key, r.Field, r.At, note(r.Field)); continue; }
            }
            write.Add(r);
        }
        return write;
    }

    /// <summary>Was in die Datei soll - Stichwörter als Unterschied zum jetzigen Stand der Datei (dort Hinzugekommenes bleibt nicht).</summary>
    private static PhotoMeta.Fields FieldsOf(List<Row> write, Func<string, object?> note, FileMeta.Row? cur)
    {
        var f = new PhotoMeta.Fields();
        foreach (var r in write)
        {
            var v = note(r.Field);
            switch (r.Field)
            {
                case "rating": f = f with { Rating = int.Parse(Norm("rating", v), System.Globalization.CultureInfo.InvariantCulture) }; break;
                case "pick": f = f with { Pick = int.Parse(Norm("pick", v), System.Globalization.CultureInfo.InvariantCulture) }; break;
                case "title": f = f with { Title = (v as string ?? "").Trim() }; break;
                case "description": f = f with { Description = (v as string ?? "").Trim() }; break;
                case "label": f = f with { Label = Norm("label", v) }; break;
                case "keywords":
                    var want = Keywords(v as string);
                    var have = Keywords(cur?.Keywords);
                    var add = want.Where(k => !have.Contains(k, StringComparer.OrdinalIgnoreCase)).ToList();
                    var remove = have.Where(k => !want.Contains(k, StringComparer.OrdinalIgnoreCase)).ToList();
                    // Gleiche Wörter, andere Schreibweise: die gewünschte schreiben
                    var respell = want.Where(k => have.Contains(k, StringComparer.OrdinalIgnoreCase) && !have.Contains(k, StringComparer.Ordinal)).ToList();
                    remove.AddRange(have.Where(h => respell.Contains(h, StringComparer.OrdinalIgnoreCase)));
                    add.AddRange(respell);
                    f = f with { AddKeywords = add, RemoveKeywords = remove };
                    break;
            }
        }
        return f;
    }

    /// <summary>Feld erledigt: Vermerk weg und - wenn sich inzwischen nichts Neues ergeben hat - der Wert aus photo_marks (dann gilt die Datei).</summary>
    private static void Drop(UserDb db, string key, string field, long at, object? note)
    {
        if (db.Exec("DELETE FROM photo_pending WHERE key = $k AND field = $f AND at = $a", ("$k", key), ("$f", field), ("$a", at)) == 0) return;
        if (note != null) db.Exec($"UPDATE photo_marks SET {field} = NULL WHERE key = $k AND {field} IS $v", ("$k", key), ("$v", note));
        db.Exec("DELETE FROM photo_marks WHERE key = $k AND rating IS NULL AND title IS NULL AND description IS NULL AND keywords IS NULL AND pick IS NULL AND label IS NULL", ("$k", key));
    }

    private static void DropAll(UserDb db, string key) => db.Exec("DELETE FROM photo_pending WHERE key = $k", ("$k", key));

    /// <summary>Geschrieben: Vermerke weg. Kam während des Schreibens eine neuere Änderung, bleibt sie - mit dem geschriebenen Wert als Stand der Datei.</summary>
    private static void Written(UserDb db, string key, List<Row> written, Func<string, object?> note)
    {
        foreach (var r in written)
        {
            var v = note(r.Field);
            if (db.Exec("DELETE FROM photo_pending WHERE key = $k AND field = $f AND at = $a", ("$k", key), ("$f", r.Field), ("$a", r.At)) == 0)
                db.Exec("UPDATE photo_pending SET file_value = $v WHERE key = $k AND field = $f", ("$v", Norm(r.Field, v)), ("$k", key), ("$f", r.Field));
            else
                db.Exec($"UPDATE photo_marks SET {r.Field} = NULL WHERE key = $k AND {r.Field} IS $v", ("$k", key), ("$v", v));
        }
        db.Exec("DELETE FROM photo_marks WHERE key = $k AND rating IS NULL AND title IS NULL AND description IS NULL AND keywords IS NULL AND pick IS NULL AND label IS NULL", ("$k", key));
        Bump(db);
    }

    private static void Bump(UserDb db)
    {
        GalleryTimeline.Ensure(db);
        db.Exec("UPDATE gallery_own_ver SET v = v + 1 WHERE id = 1");
        if (db.Scalar("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'gallery_ext_ver'") != null) db.Exec("UPDATE gallery_ext_ver SET v = v + 1 WHERE id = 1");
    }

    private static long Ms(DateTime t) => new DateTimeOffset(DateTime.SpecifyKind(t, DateTimeKind.Utc)).ToUnixTimeMilliseconds();

    // ---------------- Galerie-Ordner ----------------

    private static async Task<Outcome> ExtAsync(UserSpace space, ServerConfig config, Dictionary<string, (IStorageDriver Driver, bool ReadOnly)> drivers,
        string key, GallerySource src, string rel, List<Row> rows, Func<string, object?> note, List<string> report, CancellationToken ct)
    {
        var db = space.Db;
        if (!drivers.TryGetValue(src.Id, out var o)) drivers[src.Id] = o = ExternalFolders.Open(space, config, src.Mount);
        var driver = o.Driver;
        var dir = StoragePath.Parent(rel);
        var name = rel[(rel.LastIndexOf('/') + 1)..];
        var raw = PhotoMeta.UsesSidecar(name);
        if (raw && !src.Sidecars) throw new InvalidOperationException("XMP-Dateien sind für diesen externen Galerie-Ordner ausgeschaltet - bei RAW-Fotos stehen die Angaben dort.");
        var entries = await driver.ListAsync(dir, ct);
        var photo = entries.FirstOrDefault(e => !e.IsDir && e.Name == name) ?? throw new FileNotFoundException("Die Datei wurde im Ordner nicht gefunden.");
        var names = entries.Where(e => !e.IsDir).Select(e => e.Name).ToList();
        var have = src.Sidecars ? Sidecar.For(name, names.Where(Sidecar.Is).GroupBy(Sidecar.Key).ToDictionary(g => g.Key, g => g.First())) : null;
        var fileWins = new List<string>();

        if (raw || have != null)
        {
            var scName = have ?? PhotoMeta.SidecarName(name, names);
            var path = StoragePath.Join(dir, scName);
            var old = entries.FirstOrDefault(e => !e.IsDir && e.Name == scName);
            // Stand vor dem Lesen (genau, nicht aus der Auflistung): vor dem Schreiben muss die Sidecar-Datei genau so dastehen
            if (old != null) old = await driver.StatAsync(path, ct) is { IsDir: false } fresh ? fresh with { Name = scName } : null;
            string? text = null;
            Sidecar.Data? d = null;
            if (old != null)
            {
                if (old.Size > Sidecar.MaxBytes) throw new IOException("Die Sidecar-Datei ist ungewöhnlich groß.");
                await using var s = await driver.OpenReadAsync(path, ct);
                var bytes = await ReadLimit.ReadAllAsync(s, Sidecar.MaxBytes, ct);
                text = Encoding.UTF8.GetString(bytes);
                d = Sidecar.Read(bytes);
            }
            // Nur ein Ort in der Sidecar-Datei: die übrigen Angaben stehen (noch) im Foto - nichts zu vergleichen
            var values = d == null || d is { Title: null, Description: null, Rating: null, Label: null, Pick: null, Keywords.Count: 0 } ? null : FromSidecar(d);
            var write = Reconcile(db, key, rows, new Current(values, old == null ? 0 : Ms(old.Modified)), note, fileWins);
            if (write.Count == 0) { AfterReconcile(space, src, rel, fileWins, d, old, report); return Outcome.Done; }
            if (o.ReadOnly) throw new UnauthorizedAccessException("Dieser Ordner ist nur zum Lesen eingebunden.");
            var fields = FieldsOf(write, note, values);
            var result = Encoding.UTF8.GetBytes(PhotoMeta.WriteXmp(text, fields, packet: text == null));
            // Inzwischen von einem anderen Programm geändert: nicht überschreiben, beim nächsten Mal neu vergleichen
            var before = await driver.StatAsync(path, ct);
            if (old == null ? before != null : before is not { IsDir: false } || before.Size != old.Size || before.Modified != old.Modified)
                throw new IOException("Die Sidecar-Datei wurde gerade geändert.");
            await driver.WriteAsync(path, new MemoryStream(result), ct);
            var st = await driver.StatAsync(path, ct);
            var stamp = st is { IsDir: false } && st.Size == result.Length ? GalleryFolders.SidecarStamp(st with { Name = scName }) : -1;
            GalleryFolders.ApplySidecar(db, src.Id, rel, Sidecar.Read(result), stamp);
            Written(db, key, write, note);
            Wins(report, key, fileWins);
            return Outcome.Done;
        }

        // Angaben im JPEG selbst
        // Immer frisch vom Speicher (keine Arbeitskopie): verglichen wird mit dem, was jetzt in der Datei steht
        if (photo.Size > PhotoWork.MaxPhotoBytes(name)) throw new IOException("Das Foto ist zu groß.");
        // Stand vor dem Lesen: unmittelbar vor dem Schreiben muss die Datei genau so dastehen (sonst hat ein anderes Programm sie geändert)
        var read = await driver.StatAsync(rel, ct) ?? throw new FileNotFoundException("Die Datei wurde im Ordner nicht gefunden.");
        byte[] data;
        await using (var s = await driver.OpenReadAsync(rel, ct)) data = await ReadLimit.ReadAllAsync(s, PhotoWork.MaxPhotoBytes(name), ct);
        FileMeta.Row? cur = null;
        try { cur = FileMeta.Read(rel, new MemoryStream(data), space.Zone); } catch (Exception e) when (e is not OperationCanceledException) { }
        var w = Reconcile(db, key, rows, new Current(cur ?? Empty, Ms(read.Modified)), note, fileWins);
        if (w.Count == 0) { AfterReconcileJpeg(space, src, rel, fileWins, cur, report); return Outcome.Done; }
        if (o.ReadOnly) throw new UnauthorizedAccessException("Dieser Ordner ist nur zum Lesen eingebunden.");
        var f2 = FieldsOf(w, note, cur);
        var jpeg = PhotoMeta.WriteJpeg(data, f2);
        var now = await driver.StatAsync(rel, ct);
        if (now is not { IsDir: false } || now.Size != read.Size || now.Modified != read.Modified || now.Size != data.Length) throw new IOException("Die Datei wurde gerade geändert.");
        await driver.WriteAsync(rel, new MemoryStream(jpeg), ct);
        var after = await driver.StatAsync(rel, ct);
        GalleryFolders.Written(space, config, src, rel, jpeg, after is { IsDir: false } a && a.Size == jpeg.Length ? a.Modified : DateTime.UtcNow);
        // Index auf genau den Stand der geschriebenen Datei (auch für Felder, bei denen die Datei galt)
        FileMeta.Row? written = null;
        try { written = FileMeta.Read(rel, new MemoryStream(jpeg), space.Zone); } catch (Exception e) when (e is not OperationCanceledException) { }
        IndexFrom(space, src, rel, written);
        Written(db, key, w, note);
        Wins(report, key, fileWins);
        return Outcome.Done;
    }

    private static readonly FileMeta.Row Empty = new("", null, null, null, null, null, null, null, null, null, null, null, null, null, null, null);

    /// <summary>Nichts zu schreiben (Datei gilt oder hat den Wert schon): Index auf den Stand der Sidecar-Datei.</summary>
    private static void AfterReconcile(UserSpace space, GallerySource src, string rel, List<string> fileWins, Sidecar.Data? d, DriverEntry? sc, List<string> report)
    {
        if (d != null && sc != null) GalleryFolders.ApplySidecar(space.Db, src.Id, rel, d, GalleryFolders.SidecarStamp(sc));
        Bump(space.Db);
        Wins(report, "ext:" + src.Id + "/" + rel, fileWins);
    }

    private static void AfterReconcileJpeg(UserSpace space, GallerySource src, string rel, List<string> fileWins, FileMeta.Row? cur, List<string> report)
    {
        IndexFrom(space, src, rel, cur);
        Bump(space.Db);
        Wins(report, "ext:" + src.Id + "/" + rel, fileWins);
    }

    /// <summary>Angaben im Index auf den Stand der Datei (JPEG).</summary>
    private static void IndexFrom(UserSpace space, GallerySource src, string rel, FileMeta.Row? cur)
    {
        if (cur == null) return;
        var idx = space.Db.Scalar("SELECT keywords FROM gallery_ext WHERE source = $s AND path = $p", ("$s", src.Id), ("$p", rel)) as string;
        GalleryFolders.SetInfo(space.Db, src.Id, rel, new PhotoMeta.Fields(Rating: cur.Rating ?? 0, Title: cur.Title ?? "", Description: cur.Description ?? "",
            Pick: cur.Pick ?? 0, Label: cur.Label ?? "", RemoveKeywords: Keywords(idx), AddKeywords: Keywords(cur.Keywords)));
    }

    /// <summary>Die Datei war neuer: in der Aktivität sagen, welche Angaben aus der Datei übernommen wurden.</summary>
    private static void Wins(List<string> report, string key, List<string> fields)
    {
        if (fields.Count == 0) return;
        report.Add($"{key[(key.LastIndexOf('/') + 1)..]}: die Angaben aus der Datei gelten ({string.Join(", ", fields.Select(FieldWord))})");
    }

    private static string FieldWord(string f) => f switch
    {
        "rating" => "Bewertung", "title" => "Titel", "description" => "Beschreibung", "keywords" => "Tags", "pick" => "Markierung", "label" => "Farbmarkierung", _ => f,
    };

    // ---------------- Eigene Fotos in der Ablage ----------------

    private static Outcome Own(UserSpace space, string path, List<Row> rows, Func<string, object?> note, List<string> report)
    {
        var db = space.Db;
        if (SharedFiles.Foreign(db, path)) { DropAll(db, path); return Outcome.Gone; }
        if (FileStore.Get(db, path) is not { IsDir: false } f) { DropAll(db, path); return Outcome.Gone; }
        var fileWins = new List<string>();
        if (PhotoMeta.IsJpeg(f.Name))
        {
            var data = FileStore.Data(db, f.Path) ?? throw new KeyNotFoundException("Die Datei gibt es nicht mehr.");
            FileMeta.Row? cur = null;
            try { cur = FileMeta.Read(f.Path, new MemoryStream(data), space.Zone); } catch (Exception e) when (e is not OperationCanceledException) { }
            var write = Reconcile(db, path, rows, new Current(cur ?? Empty, Ms(f.Modified)), note, fileWins);
            if (write.Count > 0) FileStore.Put(db, f.Path, PhotoMeta.WriteJpeg(data, FieldsOf(write, note, cur)), f.Mime, ifMatch: f.Etag);
            FileMeta.Refresh(space, f.Path);
            if (write.Count > 0) Written(db, path, write, note); else Bump(db);
        }
        else
        {
            var sc = FileMeta.SidecarOf(db, f.Path);
            var old = sc != null ? FileStore.Get(db, sc) : null;
            if (old is { Size: > Sidecar.MaxBytes }) throw new IOException("Die Sidecar-Datei ist ungewöhnlich groß.");
            var bytes = old != null ? FileStore.Data(db, old.Path) : null;
            var text = bytes != null ? Encoding.UTF8.GetString(bytes) : null;
            var d = bytes != null ? Sidecar.Read(bytes) : null;
            var values = d == null || d is { Title: null, Description: null, Rating: null, Label: null, Pick: null, Keywords.Count: 0 } ? null : FromSidecar(d);
            var write = Reconcile(db, path, rows, new Current(values, old == null ? 0 : Ms(old.Modified)), note, fileWins);
            if (write.Count > 0)
            {
                var dir = FileStore.Parent(f.Path) ?? "";
                var target = sc ?? (dir.Length == 0 ? "" : dir + "/") + Path.GetFileNameWithoutExtension(f.Name) + ".xmp";
                using var _ = FileStore.WithoutPlacingCheck(); // beim Vermerken schon geprüft
                FileStore.Put(db, target, Encoding.UTF8.GetBytes(PhotoMeta.WriteXmp(text, FieldsOf(write, note, values), packet: text == null)), "application/rdf+xml",
                    ifMatch: old?.Etag, ifNoneMatch: old == null ? "*" : null);
            }
            FileMeta.Refresh(space, f.Path);
            if (write.Count > 0) Written(db, path, write, note); else Bump(db);
        }
        Wins(report, path, fileWins);
        return Outcome.Done;
    }
}

/// <summary>Kennung photodbfirst: holt offene Foto-Angaben in die Dateien nach - beim Start, alle paar Minuten und nach dem Einlesen.</summary>
public sealed class PhotoPendingJob(Spaces spaces, ServerConfig config, ILogger<PhotoPendingJob> log) : BackgroundService
{
    private static readonly SemaphoreSlim Signal = new(0);

    /// <summary>Gleich nachsehen (etwa nach dem Einlesen eines Galerie-Ordners).</summary>
    public static void Kick() { if (Signal.CurrentCount == 0) try { Signal.Release(); } catch (SemaphoreFullException) { } }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(60), ct); } catch (OperationCanceledException) { return; }
        var first = true;
        while (!ct.IsCancellationRequested)
        {
            try { RunOnce(first); first = false; }
            catch (Exception e) { log.LogWarning(e, "Foto-Angaben nachholen: Durchgang fehlgeschlagen"); }
            try { await Signal.WaitAsync(TimeSpan.FromMinutes(5), ct); } catch (OperationCanceledException) { return; }
        }
    }

    /// <summary>Für jeden Benutzer mit offenen Angaben das Nachholen anstoßen; nach dem Start auch die, deren Versuch noch nicht dran ist.</summary>
    public void RunOnce(bool all = false)
    {
        if (!Features.On(Features.PhotoDbFirst)) return;
        foreach (var space in spaces.All())
            if (PhotoPending.Active(space) && PhotoPending.Count(space.Db) > 0) PhotoPending.Request(space, config, all);
    }
}
