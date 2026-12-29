using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Core;

/// <summary>
/// Hilfe für eine beschädigte Datenbank (Verwaltung → System → Datenbanken), immer nur für diese eine - alle anderen bleiben, wie sie sind:
/// <list type="bullet">
/// <item><b>Reparieren versuchen:</b> alles Lesbare in eine neue Datenbank übernehmen (Aufbau, Zeilen, Version), prüfen, dann tauschen.</item>
/// <item><b>Aus Sicherung ersetzen:</b> nur diese Datenbank aus einem Core-Stand holen, prüfen, dann tauschen. Bei einer Person werden
/// Dateien, die nach dem Stand dazukamen, nicht verloren: Sie kommen ohne Namen nach „Nach Wiederherstellung gefunden“.</item>
/// </list>
/// Die beschädigte Datei bleibt in beiden Fällen als Kopie liegen (&lt;name&gt;.beschaedigt-&lt;Zeit&gt;).
/// Solange an der Datei gearbeitet wird, ist die Datenbank gesperrt (<see cref="DbDoor"/>): Was jemand speichert, landet entweder vorher in ihr und
/// geht mit, oder es wird mit einer Meldung abgewiesen.
/// </summary>
public sealed class DbRescue(DataPaths paths, UserStore users, Spaces spaces, ServerConfig config, DbHealth health, IServiceProvider services, ILogger<DbRescue> log)
{
    public sealed record Outcome(bool Ok, string Message, int Tables = 0, int TablesIncomplete = 0, long Rows = 0, int Rescued = 0, int Left = 0)
    {
        /// <summary>Die Meldung in Sätzen für die Oberfläche: Übersetzt wird Teil für Teil.</summary>
        public IReadOnlyList<string> Parts { get; init; } = [Message];
    }
    private static readonly SemaphoreSlim Gate = new(1, 1);

    /// <summary>Pfad und Verbindung einer Datenbank aus der Prüfung (<see cref="DbHealth"/>: „user:&lt;id&gt;“, „team:&lt;id&gt;“, chat, albums, push).</summary>
    private (string Path, string ConnectionString, UserRecord? User) Target(string name)
    {
        if (name.StartsWith("user:", StringComparison.Ordinal))
        {
            var user = users.ById(name[5..]) ?? throw new KeyNotFoundException("Diesen Benutzer gibt es nicht.");
            var path = paths.UserDb(user.Id);
            return (path, UserDb.ConnectionStringOf(path, users.DbKey(user)), user);
        }
        var cs = name switch
        {
            "chat" => services.GetRequiredService<Chat.ChatStore>().ConnectionString,
            "albums" => services.GetRequiredService<Gallery.AlbumStore>().ConnectionString,
            "push" => services.GetRequiredService<WebPush>().ConnectionString,
            _ => throw new KeyNotFoundException("Diese Datenbank gibt es nicht."),
        };
        return (UserDb.PathOf(cs), cs, null);
    }

    private static string WithFile(string connectionString, string file, bool readOnly = false)
    {
        var b = new SqliteConnectionStringBuilder(UserDb.WithFile(connectionString, file)) { Pooling = false };
        if (readOnly) b.Mode = SqliteOpenMode.ReadOnly;
        return b.ToString();
    }

    // ---------------- Reparieren versuchen ----------------

    /// <summary>So lange bleiben nach einer unvollständigen Reparatur Dateiinhalte ohne Eintrag liegen.</summary>
    internal static readonly TimeSpan RepairHold = TimeSpan.FromDays(30);

    /// <summary>So lange auf laufende Zugriffe warten, bevor ein Eingriff aufgibt.</summary>
    internal static TimeSpan DoorPatience = TimeSpan.FromSeconds(60);
    private const string InUse = "Die Datenbank ist gerade in Benutzung, es wurde nichts geändert. Bitte in ein paar Minuten noch einmal versuchen.";

    public async Task<Outcome> RepairAsync(string name, CancellationToken ct)
    {
        await Gate.WaitAsync(ct);
        try
        {
            var (path, cs, user) = Target(name);
            if (!File.Exists(path)) return new(false, "Die Datei gibt es nicht.");
            var fresh = path + ".rettung";
            int tables, incomplete;
            long rows;
            string kept;
            // Vom ersten Lesen bis zum Tauschen gesperrt: Was dazwischen gespeichert würde, fehlte in der neuen Datei
            using (var closed = DbDoor.Of(path).Close(DoorPatience, longer: true))
            {
                if (closed == null) return new(false, InUse);
                DeleteDb(fresh);
                (tables, incomplete, rows) = Copy(WithFile(cs, path, readOnly: true), WithFile(cs, fresh));
                var (ok, problem, _) = DbHealth.Check(WithFile(cs, fresh));
                if (!ok) { DeleteDb(fresh); return new(false, "Auch die neue Datenbank ist nicht in Ordnung: " + problem); }
                // Fehlen Einträge, sähen ihre Dateiinhalte verwaist aus: liegen lassen, solange die Datenbank noch ersetzt werden kann
                if (incomplete > 0 && user != null)
                    using (var db = new SqliteConnection(WithFile(cs, fresh)))
                    {
                        db.Open();
                        Dav.FileStore.HoldBlobs(db, RepairHold);
                        TresorEmpty.Restored(db); // [feature:tresorempty]
                    }
                // Auch der letzte Stand mit der ganzen Datenbank bleibt so lange, egal wie viele danach kommen
                if (incomplete > 0) S3Backup.KeepBeforeRepair(paths, DateTime.UtcNow, RepairHold);
                kept = Swap(path, fresh, user);
            }
            health.RunNow();
            log.LogWarning("Datenbank {Name} repariert: {Tables} Tabellen, {Incomplete} unvollständig, {Rows} Zeilen; beschädigte Datei: {Kept}", name, tables, incomplete, rows, kept);
            return new(true, incomplete == 0
                ? $"Repariert: {tables} Tabellen und {DmOffice.Core.Num.N(rows)} Einträge übernommen. Die beschädigte Datei liegt als {Path.GetFileName(kept)} daneben."
                : $"Repariert, aber {incomplete} von {tables} Tabellen ließen sich nicht ganz lesen; {DmOffice.Core.Num.N(rows)} Einträge übernommen. Fehlt etwas Wichtiges, die Datenbank aus der Sicherung ersetzen. Die beschädigte Datei liegt als {Path.GetFileName(kept)} daneben."
                    + (user != null ? $" Dateiinhalte ohne Eintrag bleiben {(int)RepairHold.TotalDays} Tage liegen und werden erst danach gelöscht." : ""),
                tables, incomplete, rows);
        }
        catch (Exception e) when (e is SqliteException or IOException or KeyNotFoundException or UnauthorizedAccessException)
        {
            return new(false, "Reparieren ging nicht: " + e.Message);
        }
        finally { Gate.Release(); }
    }

    /// <summary>
    /// Aufbau und alles Lesbare übernehmen: Tabellen zuerst (Zeile für Zeile - eine unlesbare Stelle beendet nur diese Tabelle),
    /// dann Indizes, Trigger und Sichten, zuletzt die Version (user_version), damit keine Migration neu läuft.
    /// </summary>
    internal static (int Tables, int Incomplete, long Rows) Copy(string fromCs, string toCs)
    {
        using var from = new SqliteConnection(fromCs);
        from.Open();
        using var to = new SqliteConnection(toCs);
        to.Open();
        var schema = new List<(string Type, string Name, string Sql)>();
        using (var cmd = from.CreateCommand())
        {
            cmd.CommandText = "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'";
            using var r = cmd.ExecuteReader();
            while (r.Read()) schema.Add((r.GetString(0), r.GetString(1), r.GetString(2)));
        }
        var version = Convert.ToInt64(new SqliteCommand("PRAGMA user_version", from).ExecuteScalar());
        UserDb.Exec(to, "PRAGMA foreign_keys=OFF");
        int tables = 0, incomplete = 0;
        long rows = 0;
        // Virtuelle Tabellen (Volltext) zuerst: Sie legen ihre Hilfstabellen selbst an, deren Inhalt danach übernommen wird
        var virtuals = schema.Where(x => x.Type == "table" && x.Sql.StartsWith("CREATE VIRTUAL", StringComparison.OrdinalIgnoreCase)).ToList();
        foreach (var v in virtuals) UserDb.Exec(to, v.Sql);
        bool Shadow(string t) => virtuals.Any(v => t.StartsWith(v.Name + "_", StringComparison.Ordinal));
        foreach (var (_, table, sql) in schema.Where(x => x.Type == "table" && !x.Sql.StartsWith("CREATE VIRTUAL", StringComparison.OrdinalIgnoreCase)))
        {
            if (Shadow(table)) UserDb.Exec(to, $"DELETE FROM \"{table.Replace("\"", "\"\"")}\"");
            else UserDb.Exec(to, sql);
            tables++;
            using var tx = to.BeginTransaction();
            try
            {
                using var read = from.CreateCommand();
                read.CommandText = $"SELECT * FROM \"{table.Replace("\"", "\"\"")}\"";
                using var r = read.ExecuteReader();
                var cols = Enumerable.Range(0, r.FieldCount).Select(r.GetName).ToList();
                using var ins = to.CreateCommand();
                ins.Transaction = tx;
                ins.CommandText = $"INSERT OR IGNORE INTO \"{table.Replace("\"", "\"\"")}\" ({string.Join(",", cols.Select(c => "\"" + c.Replace("\"", "\"\"") + "\""))}) VALUES ({string.Join(",", cols.Select((_, i) => "$p" + i))})";
                var ps = cols.Select((_, i) => ins.Parameters.Add(new SqliteParameter("$p" + i, null))).ToList();
                while (true)
                {
                    try { if (!r.Read()) break; }
                    catch (SqliteException) { incomplete++; break; }   // unlesbare Seite: der Rest dieser Tabelle fehlt
                    for (var i = 0; i < cols.Count; i++) ps[i].Value = r.IsDBNull(i) ? DBNull.Value : r.GetValue(i);
                    ins.ExecuteNonQuery();
                    rows++;
                }
            }
            catch (SqliteException) { incomplete++; }
            tx.Commit();
        }
        foreach (var (_, _, sql) in schema.Where(x => x.Type is "index" or "trigger" or "view"))
            try { UserDb.Exec(to, sql); } catch (SqliteException) { }
        UserDb.Exec(to, $"PRAGMA user_version={version}");
        return (tables, incomplete, rows);
    }

    // ---------------- Aus Sicherung ersetzen ----------------

    /// <summary>Die Stände am Ziel des Core-Backups, neueste zuerst - null: kein Core-Backup eingerichtet.</summary>
    public async Task<List<S3Backup.Stand>?> StandsAsync(CancellationToken ct)
    {
        if (!S3Backup.TargetConfigured(config)) return null;
        using var remote = S3Backup.RemoteOf(config);
        return (await S3Backup.ListAsync(remote, S3Backup.PrefixOf(config.Current), ct)).OrderByDescending(s => s.Created).ToList();
    }

    public async Task<Outcome> ReplaceAsync(string name, string standName, CancellationToken ct)
    {
        await Gate.WaitAsync(ct);
        var temp = Path.Combine(Path.GetTempPath(), "dmoffice-dbrescue-" + Guid.NewGuid().ToString("N"));
        try
        {
            var (path, cs, user) = Target(name);
            if (!S3Backup.TargetConfigured(config)) return new(false, "Es ist kein Core-Backup eingerichtet.");
            Directory.CreateDirectory(temp);
            string file;
            using (var remote = S3Backup.RemoteOf(config))
            {
                var stand = (await S3Backup.ListAsync(remote, S3Backup.PrefixOf(config.Current), ct)).FirstOrDefault(s => s.Name == standName)
                    ?? throw new KeyNotFoundException("Diesen Stand gibt es am Ziel nicht.");
                file = Path.Combine(temp, stand.Name + ".dmb");
                await remote.DownloadAsync(stand.Key, file, ct);
            }
            var key = Environment.GetEnvironmentVariable("DMOFFICE_MASTER_KEY");
            using var reader = StandReader.Open(file, key, string.IsNullOrWhiteSpace(key) ? Path.Combine(paths.Root, "master.key") : null);
            // Dieselbe Datei im Stand: gleicher Platz relativ zum Datenverzeichnis
            var inStand = Path.Combine(reader.Paths.Root, Path.GetRelativePath(paths.Root, path));
            if (!File.Exists(inStand)) return new(false, "Diese Datenbank ist im Stand nicht enthalten.");
            var fresh = path + ".sicherung";
            DeleteDb(fresh);
            // Über eine Verbindung kopieren (nimmt ein Journal mit), nicht als Datei
            using (var src = new SqliteConnection(WithFile(cs, inStand, readOnly: true)))
            {
                src.Open();
                using var dst = new SqliteConnection(WithFile(cs, fresh));
                dst.Open();
                src.BackupDatabase(dst);
            }
            var (ok, problem, _) = DbHealth.Check(WithFile(cs, fresh));
            if (!ok) { DeleteDb(fresh); return new(false, "Die Datenbank im Stand lässt sich nicht öffnen oder ist nicht in Ordnung: " + problem); }
            string kept;
            using (var closed = DbDoor.Of(path).Close(DoorPatience, longer: false))
            {
                if (closed == null) { DeleteDb(fresh); return new(false, InUse); }
                // Schon vor dem Tauschen: Was der Stand nicht kennt, sähe sonst verwaist aus. Die beschädigte Datei und neuere Stände zeigen noch darauf
                if (user != null)
                    using (var db = new SqliteConnection(WithFile(cs, fresh)))
                    {
                        db.Open();
                        Dav.FileStore.HoldBlobs(db, RepairHold);
                        TresorEmpty.Restored(db); // [feature:tresorempty]
                        Dav.FileStore.BeginRescue(db);
                    }
                kept = Swap(path, fresh, user);
            }
            // Ab hier ist die Datenbank ersetzt: Ein Fehler beim Retten ändert daran nichts, und das Schließen der Seite bricht es nicht ab
            var count = new RescueCount();
            var broken = false;
            if (user != null)
                try { await RescueOrphansAsync(user, count, CancellationToken.None); }
                catch (Exception e) { broken = true; log.LogError(e, "Retten nach dem Ersetzen der Datenbank {Name} abgebrochen", name); }
            health.RunNow();
            log.LogWarning("Datenbank {Name} aus dem Stand {Stand} ersetzt; {Rescued} Dateien gerettet; beschädigte Datei: {Kept}", name, standName, count.Rescued, kept);
            var days = (int)RepairHold.TotalDays;
            if (count.Left > 0)
                log.LogWarning("{Left} Dateiinhalte ließen sich nach dem Ersetzen der Datenbank {Name} nicht retten (Speicherplatz, Kontingent oder Lesefehler). Sie bleiben {Days} Tage liegen und werden erst danach gelöscht.", count.Left, name, days);
            var parts = new List<string> { $"Aus dem Stand ersetzt. Die bisherige Datei liegt als {Path.GetFileName(kept)} daneben." };
            if (count.Rescued > 0) parts.Add($"{count.Rescued} Dateien, die nach dem Stand dazukamen, liegen im Ordner „{S3Mirror.RescueFolder}“.");
            if (count.Left > 0) parts.Add($"Weitere Dateiinhalte, die sich nicht retten ließen: {count.Left}. Sie bleiben {days} Tage liegen und werden erst danach gelöscht. Mit mehr Speicherplatz oder Kontingent lässt sich die Datenbank in dieser Zeit noch einmal ersetzen.");
            if (broken) parts.Add($"Das Retten später dazugekommener Dateien ist unvollständig, Einzelheiten stehen im Systemprotokoll. dmOffice versucht es täglich erneut, bis dahin bleiben alle Dateiinhalte ohne Eintrag liegen.");
            return new(true, string.Join(" ", parts), Rescued: count.Rescued, Left: count.Left) { Parts = parts };
        }
        catch (Exception e) when (e is SqliteException or IOException or KeyNotFoundException or InvalidOperationException or InvalidDataException or UnauthorizedAccessException
            or System.Security.Cryptography.CryptographicException or HttpRequestException or Amazon.Runtime.AmazonServiceException)
        {
            return new(false, "Ersetzen ging nicht: " + (e is IOException or HttpRequestException or Amazon.Runtime.AmazonServiceException ? S3Remote.Describe(e) : e.Message));
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            try { if (Directory.Exists(temp)) Directory.Delete(temp, recursive: true); } catch (IOException) { }
            Gate.Release();
        }
    }

    /// <summary>
    /// Nach dem Ersetzen der Datenbank einer Person: Dateiinhalte, auf die nichts mehr zeigt (nach dem Stand hochgeladen), als Dateien
    /// ohne Namen retten - hier liegende sofort, nur im Storage Extender liegende beim nächsten Abgleich (Liste wie nach einer Wiederherstellung).
    /// Die Inhalte selbst bleiben für die Frist liegen (<see cref="RepairHold"/>), auch als Vorschaubild erkannte: Mit einem neueren Stand
    /// lässt sich die Datenbank noch einmal ersetzen, dann gehören sie wieder zu ihren Dateien. Kopiert wird deshalb nur, solange Platz ist.
    /// </summary>
    /// <param name="until">Beim Fortsetzen: nur Inhalte bis zu diesem Zeitpunkt (dem Ersetzen). Spätere gehören zur neuen Datenbank, etwa zu
    /// einem laufenden Upload.</param>
    private async Task RescueOrphansAsync(UserRecord user, RescueCount count, CancellationToken ct, DateTime? until = null)
    {
        var space = spaces.Get(user.Id);
        var needed = S3Mirror.Referenced(space.Db);
        var handled = new HashSet<string>(StringComparer.Ordinal);
        // Beim Fortsetzen: Was seit dem Ersetzen endgültig gelöscht wurde, liegt nur noch wegen der Frist da und kommt nicht zurück
        if (until != null) handled.UnionWith(space.Db.Query("SELECT id FROM blob_gone", r => r.GetString(0)));
        foreach (var (id, modified) in space.Db.Blobs.List().ToList())
        {
            if (needed.Contains(id) || modified > until || handled.Contains(id)) continue;
            ct.ThrowIfCancellationRequested();
            try
            {
                // Bei einem zweiten Ersetzen in der Frist liegen Inhalt und gerettete Kopie da: nur einmal retten
                if (!await StoredAsync(space.Db, id, ct) && await S3Mirror.RescueOne(space, id, count.Rescued + 1, ct, Room())) count.Rescued++;
                handled.Add(id);
            }
            catch (Dav.QuotaExceededException) { count.Left++; }   // kann sehr viele treffen: eine Zeile mit der Zahl am Ende
            catch (Exception e) when (e is IOException or InvalidDataException or UnauthorizedAccessException or SqliteException or System.Security.Cryptography.CryptographicException)
            {
                count.Left++;
                log.LogWarning("Retten nach dem Ersetzen ({Id}): {Error}", id, e.Message);
            }
        }
        // Was nur im Storage Extender liegt: dieselbe Liste wie nach einer Wiederherstellung - der Abgleich rettet, was nicht darin steht.
        // Hier schon Gerettetes gehört dazu, sonst legte er es ein zweites Mal ab
        if (config.Current is var s && (s.S3Mirror || HeldAccounts.Has(s, user.Id)))
        {
            var dir = Path.Combine(paths.Root, S3Mirror.KnownFolder);
            Directory.CreateDirectory(dir);
            await File.WriteAllTextAsync(Path.Combine(dir, user.Id + ".json"), System.Text.Json.JsonSerializer.Serialize(S3Mirror.Referenced(space.Db).Union(handled).ToList()), ct);
            // Ab jetzt gilt diese Liste - was die vorige Datenbank von einem früheren Ort schon hatte, kennt diese vielleicht nicht
            File.Delete(S3Mirror.HeldKnownFile(paths, user.Id));
        }
        Dav.FileStore.NoteRescued(space.Db, handled);
        // Durchgelaufen. Was nicht zu retten war, bleibt ab jetzt die volle Frist liegen
        if (count.Left > 0) Dav.FileStore.HoldBlobs(space.Db, RepairHold);
        Dav.FileStore.EndRescue(space.Db);
    }

    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, DateTime> _resumed = new();

    /// <summary>
    /// Ein Retten nach dem Ersetzen fortsetzen, das nicht zu Ende kam (Server beendet, Fehler) - höchstens einmal am Tag und nach jedem Start.
    /// Bis es durchgelaufen ist, löscht das Aufräumen keine Inhalte ohne Eintrag (<see cref="Dav.FileStore.BlobsHeld"/>).
    /// </summary>
    public async Task ResumeRescueAsync(UserSpace space, CancellationToken ct)
    {
        var id = space.User.Id;
        if (Dav.FileStore.RescueSince(space.Db) == null || (_resumed.TryGetValue(id, out var last) && DateTime.UtcNow - last < TimeSpan.FromDays(1))) return;
        // Gerade läuft ein Eingriff, vielleicht genau dieser: beim nächsten Mal
        if (!await Gate.WaitAsync(0, ct)) return;
        try
        {
            if (Dav.FileStore.RescueSince(space.Db) is not { } since) return;
            _resumed[id] = DateTime.UtcNow;
            var count = new RescueCount();
            try { await RescueOrphansAsync(space.User, count, ct, since); }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogError(e, "Retten nach dem Ersetzen der Datenbank von {User} abgebrochen, neuer Versuch morgen", space.User.Login);
                return;
            }
            log.LogWarning("Unterbrochenes Retten nach dem Ersetzen der Datenbank von {User} fortgesetzt: {Rescued} Dateien liegen im Ordner „{Folder}“, {Left} ließen sich nicht retten und bleiben {Days} Tage liegen.",
                space.User.Login, count.Rescued, S3Mirror.RescueFolder, count.Left, (int)RepairHold.TotalDays);
        }
        finally { Gate.Release(); }
    }

    /// <summary>Gerettet und nicht gerettet - zählt auch, wenn das Retten abbricht.</summary>
    private sealed class RescueCount { public int Rescued, Left; }

    /// <summary>So viel dürfen gerettete Kopien noch belegen - die Datenbanken auf demselben Speicher brauchen Luft. Mit Storage Extender gilt
    /// der dort eingestellte frei zu lassende Speicherplatz, sonst ein Zwanzigstel, höchstens 10 GB.</summary>
    private long Room()
    {
        if (config.Current.S3Mirror) return services.GetRequiredService<S3Mirror>().CacheRoom();
        const long gb = 1024L * 1024 * 1024;
        var (total, free) = S3Mirror.VolumeOf(paths.Blobs);
        return free == long.MaxValue ? free : free - (total <= 0 ? gb : Math.Min(10 * gb, total / 20));
    }

    /// <summary>Gehört derselbe Inhalt schon zu einer Datei, deren Inhalt hier liegt?</summary>
    internal static async Task<bool> StoredAsync(UserDb db, string id, CancellationToken ct)
    {
        string hash;
        using (BlobStore.WithoutFetch())
        await using (var s = db.Blobs.OpenRead(id)) hash = Dav.FileStore.Hex(await System.Security.Cryptography.SHA256.HashDataAsync(s, ct));
        return db.Query("SELECT blob FROM files WHERE sha256 = $h AND blob IS NOT NULL", r => r.GetString(0), ("$h", hash)).Any(db.Blobs.Exists);
    }

    // ---------------- Tauschen ----------------

    /// <summary>Die neue Datei an die Stelle der alten; die alte bleibt als Kopie. Gibt den Namen der Kopie zurück.</summary>
    private string Swap(string path, string fresh, UserRecord? user)
    {
        if (user != null) spaces.Forget(user.Id);
        SqliteConnection.ClearAllPools();
        var kept = path + ".beschaedigt-" + DateTime.Now.ToString("yyyyMMdd-HHmmss");
        // zwei Eingriffe in derselben Sekunde: die erste Kopie bleibt
        for (var n = 2; File.Exists(kept); n++) kept = path + ".beschaedigt-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + "-" + n;
        Exchange(path, fresh, kept);
        return kept;
    }

    /// <summary>Die Dateien tauschen. Scheitert ein Schritt, liegt die bisherige Datenbank samt Journal wieder an ihrem Platz.</summary>
    internal static void Exchange(string path, string fresh, string kept)
    {
        string[] journal = ["-wal", "-shm"];
        try
        {
            // Zuerst das Journal: Neben der neuen Datei läse SQLite das alte in sie hinein
            foreach (var x in journal)
                if (File.Exists(path + x)) File.Move(path + x, kept + x);
            // In einem Schritt: Zu keinem Zeitpunkt fehlt die Datei
            File.Replace(fresh, path, kept);
        }
        catch
        {
            if (!File.Exists(path) && File.Exists(kept)) File.Move(kept, path);
            foreach (var x in journal)
                if (File.Exists(kept + x) && !File.Exists(path + x)) File.Move(kept + x, path + x);
            throw;
        }
    }

    private static void DeleteDb(string file)
    {
        foreach (var x in new[] { "", "-wal", "-shm", "-journal" })
            if (File.Exists(file + x)) File.Delete(file + x);
    }
}
