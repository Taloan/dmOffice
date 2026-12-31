using System.Formats.Tar;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace DmOffice.Core;

/// <summary>
/// Vollstaendige Sicherung nach S3 (Version 2), zusammen mit der Kopie der Dateiinhalte (S3Mirror):
/// nachts ein konsistenter Stand aller Datenbanken (VACUUM INTO, verschluesselt wie im Betrieb), der Benutzerliste,
/// der Einstellungen und des Schluesselrings - als eine Datei, mit einem aus dem Hauptschluessel abgeleiteten
/// Schluessel noch einmal als Ganzes verschluesselt (BlobStore-Format: Bloecke mit AES-GCM, Abschneiden faellt auf).
/// Nicht dabei: der Hauptschluessel (gehoert getrennt aufbewahrt). fcm.json (Firebase-Dienstkonto) ist dabei - die ganze Sicherung
/// ist verschluesselt, nach dem Wiederherstellen gehen Push-Nachrichten an die App gleich wieder.
/// In S3: {Praefix}backups/{yyyyMMdd-HHmmss}_{Blob}.dmb - der Blob-Name gehoert zur Entschluesselung.
/// Wiederherstellen: auf einem leeren dmOffice mit demselben Hauptschluessel (Ersteinrichtung, Auth).
/// </summary>
public sealed class S3Backup(DataPaths paths, Vault vault, UserStore users, ServerConfig config, IServiceProvider services, ILogger<S3Backup> log) : BackgroundService
{
    public const string Folder = "backups/";
    private readonly SemaphoreSlim _kick = new(0);
    private volatile bool _now;

    /// <param name="OtherServer">Zuletzt gesehen: ein anderer Server am selben Ziel - solange räumt dieser keine alten Stände weg.</param>
    public sealed record State(bool Running, DateTime? LastRun, string? LastError, string? LastName, long LastBytes, DateTime? OtherServer = null);
    private State _state = new(false, null, null, null, 0);
    public State Status => _state;

    public sealed record Stand(string Key, string Name, DateTime Created, long Bytes);

    /// <summary>Schluessel der Sicherungsdateien, aus dem Hauptschluessel abgeleitet.</summary>
    public static byte[] KeyOf(byte[] master) => HKDF.DeriveKey(HashAlgorithmName.SHA256, master, 32, info: "dmoffice s3 backup v1"u8.ToArray());

    /// <summary>Sofort sichern (Knopf in der Verwaltung).</summary>
    public void RunNow() { _now = true; _kick.Release(); }

    /// <summary>Warum gerade nicht gesichert werden kann - null: geht.</summary>
    /// <summary>Wohin das Core-Backup geht: ein eigenes Ziel oder dasselbe wie der Storage Extender.</summary>
    public static bool TargetConfigured(ServerConfig config)
    {
        var s = config.Current;
        if (!s.BackupOwnTarget) return S3Mirror.Configured(s, config.S3SecretKey());
        return s.BackupTarget switch
        {
            "webdav" => !string.IsNullOrWhiteSpace(s.BackupWebDavUrl),
            "folder" => !string.IsNullOrWhiteSpace(s.BackupFolder),
            _ => !string.IsNullOrWhiteSpace(s.BackupS3Endpoint) && !string.IsNullOrWhiteSpace(s.BackupS3Bucket) && !string.IsNullOrWhiteSpace(s.BackupS3AccessKey) && !string.IsNullOrEmpty(config.BackupS3SecretKey()),
        };
    }
    public static IBlobRemote RemoteOf(ServerConfig config)
    {
        var s = config.Current;
        return s.BackupOwnTarget
            ? S3Mirror.RemoteOf(s.BackupTarget, s.BackupS3Endpoint, s.BackupS3Region, s.BackupS3Bucket, s.BackupS3AccessKey, config.BackupS3SecretKey(), s.BackupWebDavUrl, s.BackupWebDavUser, config.BackupWebDavPassword(), s.BackupFolder)
            : S3Mirror.RemoteOf(config);
    }
    public static string? PrefixOf(ServerSettings s) => s.BackupOwnTarget ? s.BackupS3Prefix : s.S3Prefix;

    public string? Blocked() =>
        !TargetConfigured(config) ? "Das Ziel des Core-Backups ist nicht eingerichtet."
        : vault.KeyInDataDir ? "Der Hauptschlüssel liegt als Datei im Datenverzeichnis. Ein Backup, das ihn nicht enthält, ließe sich nach einem Ausfall nicht öffnen – setze DMOFFICE_MASTER_KEY in der Container-Vorlage (oben in der Verwaltung steht, wie) und bewahre ihn getrennt auf."
        : null;

    /// <summary>
    /// Letzte Sicherung über einen Neustart hinweg: sonst gilt nach jedem Neustart „noch nie gesichert“ und das Core-Backup
    /// läuft eine Minute nach dem Start, egal welche Uhrzeit eingestellt ist.
    /// </summary>
    private string StateFile => Path.Combine(paths.Root, "core-backup.json");
    private sealed record Saved(DateTime? LastRun, string? LastName, long LastBytes, string? LastError);

    /// <summary>
    /// Am Ziel nichts loeschen: Das Core-Backup ist eingeschaltet, aber sein letzter Lauf ist gescheitert, ueberfaellig oder steht
    /// noch aus - die vorhandenen Staende bleiben dann laenger stehen und brauchen ihre Inhalte.
    /// </summary>
    public static bool HoldDeletes(ServerSettings s, DataPaths paths, DateTime nowUtc)
    {
        if (!s.S3Backup) return false;
        Saved? saved = null;
        try { var f = Path.Combine(paths.Root, "core-backup.json"); if (File.Exists(f)) saved = JsonSerializer.Deserialize<Saved>(File.ReadAllText(f)); }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { }
        return saved?.LastRun is not { } last || saved.LastError != null || BackupRules.Overdue(s, DateTime.SpecifyKind(last, DateTimeKind.Utc), nowUtc);
    }

    /// <summary>Naechster geplanter Lauf (Ortszeit des Servers).</summary>
    public static DateTime NextRun(ServerSettings s, DateTime now, DateTime? lastRunUtc)
    {
        if (BackupSchedule.Active(s))
        {
            // Noch nicht gesichert seit dem letzten Zeitpunkt: gleich (der Dienst schaut alle fünf Minuten)
            if (BackupSchedule.Due(s, now, lastRunUtc)) return now;
            return BackupSchedule.Next(s, now, 1).FirstOrDefault(now);
        }
        if (!TimeOnly.TryParse(s.S3BackupAt ?? "03:00", CultureInfo.InvariantCulture, out var at)) at = new TimeOnly(3, 0);
        var start = now.Date + at.ToTimeSpan() - TimeSpan.FromDays(1);
        for (var i = 0; i < 24 * 40; i++)
        {
            var t = start.AddHours(i);
            if (t > now && Due(s, t, lastRunUtc)) return t;
        }
        return now;
    }

    private void SaveState()
    {
        try { File.WriteAllText(StateFile, JsonSerializer.Serialize(new Saved(_state.LastRun, _state.LastName, _state.LastBytes, _state.LastError))); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log.LogWarning("Core-Backup: Stand nicht gespeichert: {Error}", e.Message); }
    }

    /// <summary>Stand beim Start: aus der Datei; fehlt sie (erster Start mit dieser Version), die neueste Sicherung am Ziel.</summary>
    private async Task LoadStateAsync(CancellationToken ct)
    {
        try
        {
            if (File.Exists(StateFile) && JsonSerializer.Deserialize<Saved>(await File.ReadAllTextAsync(StateFile, ct)) is { } st)
            {
                _state = _state with { LastRun = st.LastRun is { } t ? DateTime.SpecifyKind(t, DateTimeKind.Utc) : null, LastName = st.LastName, LastBytes = st.LastBytes, LastError = st.LastError };
                return;
            }
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { }
        if (!TargetConfigured(config)) return;
        try
        {
            using var remote = RemoteOf(config);
            if ((await ListAsync(remote, PrefixOf(config.Current), ct)).FirstOrDefault() is { } newest)
                _state = _state with { LastRun = DateTime.SpecifyKind(newest.Created, DateTimeKind.Utc), LastName = newest.Name, LastBytes = newest.Bytes };
        }
        catch (Exception e) when (e is not OperationCanceledException) { log.LogInformation("Core-Backup: letzte Sicherung am Ziel nicht gefunden: {Error}", e.Message); }
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await LoadStateAsync(ct); await Task.Delay(TimeSpan.FromMinutes(1), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            var s = config.Current;
            var due = s.S3Backup && Due(s, DateTime.Now);
            if ((_now || due) && Blocked() is null)
            {
                _now = false;
                try { using var remote = RemoteOf(config); await RunAsync(remote, ct); }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
                // Ziel nicht erreichbar (z. B. Ordner nicht eingehaengt): melden statt den Server zu beenden
                catch (Exception e)
                {
                    log.LogWarning("Core-Backup: {Error}", e.Message); _state = _state with { LastError = "Ziel nicht erreichbar: " + e.Message }; SaveState();
                }
            }
            else if (_now || due) { _now = false; Skipped(Blocked()!); }
            try { await _kick.WaitAsync(TimeSpan.FromMinutes(5), ct); } catch (OperationCanceledException) { return; }
        }
    }

    /// <summary>Fällig, aber es kann nicht laufen (kein Ziel, Hauptschlüssel im Datenverzeichnis).</summary>
    internal void Skipped(string reason)
    {
        _state = _state with { LastError = reason };
    }


    /// <summary>Erlaubte Abstände in Stunden (stündlich bis monatlich).</summary>
    public static readonly int[] Intervals = [1, 3, 6, 12, 24, 168, BackupRules.Monthly];

    /// <summary>
    /// Faellig: Unter einem Tag zu jedem Zeitpunkt ab der Uhrzeit im eingestellten Abstand (03:00, 09:00, 15:00 …), wenn seit
    /// dem letzten dieser Zeitpunkte noch nicht gesichert wurde. Täglich bzw. wöchentlich: nach der Uhrzeit, wenn die letzte
    /// Sicherung mindestens einen halben Tag bzw. sechseinhalb Tage zurückliegt.
    /// </summary>
    internal static bool Due(ServerSettings s, DateTime now, DateTime? lastRunUtc)
    {
        if (BackupSchedule.Active(s)) return BackupSchedule.Due(s, now, lastRunUtc);
        if (!TimeOnly.TryParse(s.S3BackupAt ?? "03:00", CultureInfo.InvariantCulture, out var at)) at = new TimeOnly(3, 0);
        var every = Intervals.Contains(s.S3BackupEveryHours) ? s.S3BackupEveryHours : 24;
        var anchor = now.Date + at.ToTimeSpan();
        if (anchor > now) anchor = anchor.AddDays(-1);
        if (lastRunUtc is not { } lastUtc) return true;
        var last = lastUtc.ToLocalTime();
        if (every < 24)
        {
            var slot = anchor.AddHours(Math.Floor((now - anchor).TotalHours / every) * every);
            return last < slot;
        }
        // Täglich wie der Zeitplan auf der Seite: Ein Lauf von Hand am selben Tag vor der Uhrzeit lässt den geplanten nicht ausfallen
        if (every == 24 && Features.On(Features.BackupCron)) return last < anchor;
        return last < anchor && anchor - last >= TimeSpan.FromHours(every - 12);
    }

    private bool Due(ServerSettings s, DateTime now) => Due(s, now, _state.LastRun);

    /// <summary>So lange wartet das Core-Backup hoechstens auf den Abgleich der Dateien.</summary>
    internal static TimeSpan PassWait = TimeSpan.FromMinutes(30);

    public async Task RunAsync(IBlobRemote remote, CancellationToken ct)
    {
        _state = _state with { Running = true, LastError = null };
        // Die Tresor-Datenbank liegt verschlüsselt in den Dateien: zuerst zurückschreiben, damit der Abgleich und der Stand dieselbe Fassung sehen
        foreach (var u in users.All()) FlushTresor(u.Id);
        // Erst die Dateien, dann die Datenbanken: so kennt das Core-Backup nur Inhalte, die schon am Ziel liegen
        var mirror = config.Current.S3Mirror ? services.GetService<S3Mirror>() : null;
        if (mirror != null)
            try { await mirror.NextPassAsync(ct).WaitAsync(PassWait, ct); }
            catch (TimeoutException) { log.LogWarning("Core-Backup: der Abgleich der Dateien dauert noch – gesichert wird trotzdem, ganz frische Dateien fehlen darin womöglich"); }
        // Files-Backup: ebenso vor dem Stand, damit dieser nur auf Inhalte zeigt, die schon dort liegen
        if (BackupRules.FilesOn(config.Current) && services.GetService<FilesBackup>() is { } files)
            try { await files.BeforeCoreAsync(ct).WaitAsync(PassWait, ct); }
            catch (TimeoutException) { log.LogWarning("Core-Backup: das Files-Backup läuft noch – gesichert wird trotzdem"); }
        var work = Path.Combine(paths.Root, "backup-work");
        try
        {
            if (Directory.Exists(work)) Directory.Delete(work, recursive: true);
            var stage = Directory.CreateDirectory(Path.Combine(work, "stand")).FullName;
            var now = DateTime.UtcNow;
            var missing = Snapshot(stage, now, mirror == null ? null : mirror.AtTarget);
            // Packen und verschluesseln in einem Zug
            var store = new BlobStore(Path.Combine(work, "out"), KeyOf(vault.Key));
            BlobInfo info;
            await using (var w = store.Create())
            {
                await TarFile.CreateFromDirectoryAsync(stage, w, includeBaseDirectory: false, ct);
                info = w.Complete();
            }
            var name = now.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture) + "_" + info.Id;
            var key = S3Mirror.Prefix(PrefixOf(config.Current)) + Folder + name;
            // Der Vermerk kommt vor dem Stand: Ein unvollständiger liegt nie ohne ihn am Ziel. Was fehlt, steht nur verschlüsselt im Stand
            if (missing.Count > 0)
            {
                var note = Path.Combine(work, "unvollstaendig");
                await File.WriteAllTextAsync(note, "unvollstaendig", ct);
                await remote.UploadAsync(note, key + GapMark, ct);
            }
            await remote.UploadAsync(store.PathOf(info.Id!), key + ".dmb", ct);
            // Fehlt eine Datenbank, gilt der Lauf als fehlerhaft: Der Stand liegt am Ziel, die Verwaltung zeigt, was darin fehlt
            var gap = missing.Count == 0 ? null : GapText + ": " + string.Join(", ", missing);
            _state = new State(false, now, gap, name, new FileInfo(store.PathOf(info.Id!)).Length, _state.OtherServer);
            SaveState();
            // Die heile Fassung der fehlenden Datenbank steckt nur in den älteren Ständen
            if (missing.Count == 0) await CleanupAsync(remote, ct);
            else log.LogWarning("Alte Sicherungsstaende bleiben: Im neuen Stand fehlt {Missing}", string.Join(", ", missing));
            log.LogInformation("Core-Backup {Name} ({Bytes} Bytes)", name, _state.LastBytes);
        }
        catch (OperationCanceledException) { _state = _state with { Running = false }; throw; }
        catch (Exception e)
        {
            _state = _state with { Running = false, LastRun = DateTime.UtcNow, LastError = S3Remote.Describe(e) };
            SaveState();
            log.LogWarning("Core-Backup: {Error}", _state.LastError);
        }
        finally { try { if (Directory.Exists(work)) Directory.Delete(work, recursive: true); } catch (IOException) { } }
    }

    private void FlushTresor(string userId)
    {
        try { Tresor.Flush(userId, force: true); }
        catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning("Core-Backup: Tresor nicht zurückgeschrieben: {Error}", e.GetType().Name); }
    }

    /// <summary>Meldung eines Laufs, der einen Stand abgelegt hat, in dem Datenbanken fehlen; dahinter folgen ihre Namen.</summary>
    internal const string GapText = "Im Stand fehlen beschädigte Datenbanken, die älteren Stände bleiben am Ziel";

    /// <summary>Der letzte Lauf hat einen Stand abgelegt, aber nicht mit allen Datenbanken: unvollständig, nicht gescheitert.</summary>
    public static bool Incomplete(State state) => state.LastError?.StartsWith(GapText + ": ", StringComparison.Ordinal) == true;

    /// <summary>
    /// Eine Datenbank in den Stand kopieren. Ist sie selbst beschädigt, fehlt sie im Stand und der Lauf geht mit den übrigen weiter
    /// (false); alles andere (Platte voll, Ziel nicht beschreibbar, Datenbank gesperrt) beendet den Lauf. Beschädigt heißt: Die
    /// Prüfung findet Schäden in der Datenbank, oder SQLite meldet sie als beschädigt. Scheitert die Prüfung aus einem anderen
    /// Grund, sagt das nichts über die Datenbank.
    /// </summary>
    /// <param name="source">Verbindung zur Quelle, um sie zu prüfen; ohne sie entscheidet allein die Meldung von SQLite.</param>
    internal bool TryCopy(string label, string target, Action copy, List<string> missing, Func<string>? source = null)
    {
        // 11: SQLITE_CORRUPT, 26: SQLITE_NOTADB
        static bool Damaged(SqliteException x) => x.SqliteErrorCode is 11 or 26;
        for (var attempt = 0; ; attempt++)
            try { copy(); return true; }
            catch (SqliteException e)
            {
                try { File.Delete(target); } catch (Exception x) when (x is IOException or UnauthorizedAccessException) { }
                (bool Ok, string? Problem, bool Repaired)? check = null;
                if (source != null)
                    try { check = DbHealth.Inspect(source()); }
                    catch (SqliteException x) when (Damaged(x)) { check = (false, x.Message, false); }
                    catch (Exception x) when (x is SqliteException or IOException or UnauthorizedAccessException)
                    {
                        log.LogWarning("Core-Backup: Datenbank {Label} ließ sich nicht prüfen: {Error}", label, x.Message);
                    }
                // Nur ein Index war beschädigt und ist neu aufgebaut: noch einmal
                if (attempt == 0 && check is { Ok: true, Repaired: true }) continue;
                if (check is not { Ok: false } && !Damaged(e)) throw;
                log.LogError("Core-Backup: Datenbank {Label} ist beschädigt und fehlt im Stand: {Problem}", label, check?.Problem ?? e.Message);
                missing.Add(label);
                return false;
            }
    }

    /// <summary>
    /// Konsistenter Stand des Datenverzeichnisses ohne Dateiinhalte (die liegen schon in S3).
    /// Gibt zurück, welche Datenbanken beschädigt sind und darum fehlen (leer: der Stand ist vollständig).
    /// </summary>
    /// <param name="atTarget">Welche Inhalte eines Benutzers oder Teams jetzt am Ziel des Storage Extenders liegen (null: ohne ihn, oder noch kein Abgleich).</param>
    internal List<string> Snapshot(string stage, DateTime now, Func<string, IReadOnlyCollection<string>?>? atTarget = null)
    {
        var missing = new List<string>();
        // Welche Inhalte jetzt am Ziel liegen: nach einer Wiederherstellung ist alles Weitere dort danach entstanden (S3Mirror.RescueAsync)
        void Known(string id, IReadOnlyCollection<string> ids)
        {
            Directory.CreateDirectory(Path.Combine(stage, S3Mirror.KnownFolder));
            File.WriteAllText(Path.Combine(stage, S3Mirror.KnownFolder, id + ".json"), JsonSerializer.Serialize(ids));
        }
        // Fehlt die Datenbank im Stand, kennt nach einer Wiederherstellung niemand mehr die Namen ihrer Dateien. Mit einer leeren
        // Liste gilt dann jeder Inhalt am Ziel als unbekannt und wird gerettet, statt dort ohne Verweis liegen zu bleiben
        void NoneKnown(string id) { if (atTarget != null) Known(id, []); }
        // Lässt sich die Datenbank nicht öffnen, gilt weniger als bekannt: Dann wird eher zu viel gerettet als zu wenig
        HashSet<string> Referenced(string id)
        {
            try { return S3Mirror.Referenced(services.GetRequiredService<Spaces>().Get(id).Db); }
            catch (Exception e) { log.LogWarning("Core-Backup: Verweise von {Id} nicht lesbar: {Error}", id, e.Message); return []; }
        }
        if (atTarget != null)
            foreach (var id in users.All().Select(u => u.Id)
                )
                // Was nach einer Wiederherstellung noch zu retten ist, gilt weiter als unbekannt
                if (atTarget(id) is { } ids) Known(id, S3Mirror.KnownAt(paths, id, ids, () => Referenced(id)));
        var manifest = new Manifest { Created = now, AppVersion = SettingsApi.Version(), Release = SettingsApi.Release() };
        Directory.CreateDirectory(Path.Combine(stage, "users"));
        foreach (var u in users.All())
        {
            var source = paths.UserDb(u.Id);
            if (!File.Exists(source)) continue;
            // Vor der Benutzerdatenbank: Sie muss auf die Fassung der Tresor-Datenbank zeigen, die im Stand gilt
            FlushTresor(u.Id);
            // Ohne ihre Datenbank kommt die Person nicht in den Stand, auch nicht mit Tresor und Sanctum, die auf sie verweisen
            var cs = UserDb.ConnectionStringOf(source, users.DbKey(u));
            var copy = Path.Combine(stage, "users", u.Id + ".db");
            if (!TryCopy(u.Login, copy, () => Vacuum(cs, copy), missing, () => cs)) { NoneKnown(u.Id); continue; }
            // Tresor der Person: verschlüsselt mit ihrem Tresor-Schlüssel, samt Dateien
            var damaged = new List<string>();
            Tresor.Backup(u.Id, stage, damaged);
            if (damaged.Count > 0)
            {
                log.LogError("Core-Backup: Tresor von {Label} ist beschädigt und nicht vollständig im Stand: {Problem}", u.Login, string.Join("; ", damaged));
                missing.Add(u.Login + " (Tresor)");
            }
            manifest.Users.Add(new ManifestUser(u.Id, u.Login));
        }
        var chat = services.GetRequiredService<Chat.ChatStore>();
        TryCopy("Chat", Path.Combine(stage, "chat.db"), () => chat.SnapshotTo(Path.Combine(stage, "chat.db")), missing, () => chat.ConnectionString);
        var albums = services.GetRequiredService<Gallery.AlbumStore>();
        TryCopy("Alben", Path.Combine(stage, "albums.db"), () => albums.SnapshotTo(Path.Combine(stage, "albums.db")), missing, () => albums.ConnectionString);
        var push = services.GetRequiredService<WebPush>();
        TryCopy("Push", Path.Combine(stage, "push.db"), () => push.SnapshotTo(Path.Combine(stage, "push.db")), missing, () => push.ConnectionString);
        // Serverweite Datenbanken der Plugins (S9): wie die übrigen Datenbanken als verdichtete Kopie
        if (services.GetService<Plugins.ServerDataStore>() is { } pluginData)
            foreach (var (key, cs) in pluginData.All())
            {
                Directory.CreateDirectory(Path.Combine(stage, "plugins"));
                var copy = Path.Combine(stage, "plugins", key + ".db");
                TryCopy("Plugin " + key, copy, () => Vacuum(cs, copy), missing, () => cs);
            }
        foreach (var f in Directory.EnumerateFiles(paths.Root))
        {
            var n = Path.GetFileName(f);
            if (n.EndsWith(".db") || n.EndsWith("-wal") || n.EndsWith("-shm") || n.EndsWith(".tmp") || n.EndsWith(".part")
                || n.Equals("master.key", StringComparison.OrdinalIgnoreCase) || n == S3Mirror.ServerIdFile) continue;
            File.Copy(f, Path.Combine(stage, n));
        }
        if (Directory.Exists(paths.Keys))
            foreach (var f in Directory.EnumerateFiles(paths.Keys, "*", SearchOption.AllDirectories))
            {
                var to = Path.Combine(stage, Path.GetRelativePath(paths.Root, f));
                Directory.CreateDirectory(Path.GetDirectoryName(to)!);
                File.Copy(f, to);
            }
        manifest.Missing = missing;
        File.WriteAllText(Path.Combine(stage, "backup.json"), JsonSerializer.Serialize(manifest));
        return missing;
    }

    internal static void Vacuum(string connectionString, string target)
    {
        using var conn = UserDb.Open(connectionString, DbDoor.Of(UserDb.PathOf(connectionString)), "PRAGMA busy_timeout=30000", patient: true);
        using var cmd = conn.CreateCommand();
        cmd.CommandTimeout = 0;
        cmd.CommandText = "VACUUM INTO $f";
        cmd.Parameters.AddWithValue("$f", target);
        cmd.ExecuteNonQuery();
    }

    public sealed class Manifest
    {
        public DateTime Created { get; set; }
        public string AppVersion { get; set; } = "";
        /// <summary>Name der Version ("2.0"), ab 2.0 im Stand; das Werkzeug liest nur solche Staende.</summary>
        public string? Release { get; set; }
        public List<ManifestUser> Users { get; set; } = new();
        /// <summary>Datenbanken, die beim Sichern nicht lesbar waren und in diesem Stand fehlen (Anmeldename, Team oder Bereich).</summary>
        public List<string> Missing { get; set; } = new();
    }
    public sealed record ManifestUser(string Id, string Login);

    /// <summary>Staende in S3, neueste zuerst.</summary>
    public static async Task<List<Stand>> ListAsync(IBlobRemote remote, string? prefix, CancellationToken ct)
    {
        var p = S3Mirror.Prefix(prefix) + Folder;
        var list = new List<Stand>();
        foreach (var (key, size) in await remote.ListSizesAsync(p, ct))
        {
            var name = key[p.Length..];
            if (!name.EndsWith(".dmb")) continue;
            name = name[..^4];
            if (ParseName(name) is not { } created) continue;
            list.Add(new Stand(key, name, created, size));
        }
        return list.OrderByDescending(s => s.Created).ToList();
    }

    /// <summary>„20261023-030000_&lt;blob&gt;“ → Zeitpunkt (UTC); null: kein Sicherungsname.</summary>
    public static DateTime? ParseName(string name)
    {
        var i = name.IndexOf('_');
        if (i != 15 || !BlobStore.ValidId(name[(i + 1)..])) return null;
        return DateTime.TryParseExact(name[..i], "yyyyMMdd-HHmmss", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var d) ? d : null;
    }

    /// <summary>Endung des Vermerks neben einem Stand, in dem Datenbanken fehlen.</summary>
    internal const string GapMark = ".unvollstaendig";

    /// <summary>
    /// Welche Stände bleiben: die neuesten vollständigen, so viele wie eingestellt, und ebenso viele unvollständige. Beide zählen getrennt,
    /// sonst verdrängten Stände ohne die beschädigte Datenbank die letzten, in denen sie heil ist. Dazu je Reparatur, nach der etwas
    /// fehlt, der jüngste vollständige Stand von davor.
    /// </summary>
    internal static HashSet<string> Kept(IEnumerable<Stand> stands, IReadOnlySet<string> gaps, int count, IEnumerable<DateTime> repairs)
    {
        var all = stands.OrderByDescending(s => s.Created).ToList();
        var whole = all.Where(s => !gaps.Contains(s.Name)).ToList();
        return whole.Take(count).Concat(all.Where(s => gaps.Contains(s.Name)).Take(count))
            .Concat(repairs.Select(at => whole.FirstOrDefault(s => s.Created < at)).OfType<Stand>())
            .Select(s => s.Name).ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>Reparaturen, nach denen Einträge fehlen: So lange bleibt der Stand von davor. Gehört zu diesem Server und kommt in kein Core-Backup.</summary>
    internal const string RepairsFile = "core-backup-repairs.json";
    private sealed record Repair(DateTime At, DateTime Until);

    private static List<Repair> Repairs(DataPaths paths, DateTime nowUtc)
    {
        var file = Path.Combine(paths.Root, RepairsFile);
        if (!File.Exists(file)) return [];
        try { return (JsonSerializer.Deserialize<List<Repair>>(File.ReadAllText(file)) ?? []).Where(r => r.Until > nowUtc).ToList(); }
        catch (JsonException) { return []; }
    }

    /// <summary>Eine Datenbank wird gleich durch eine reparierte ersetzt, in der etwas fehlt: den letzten vollständigen Stand von davor für diese Zeit behalten.</summary>
    internal static void KeepBeforeRepair(DataPaths paths, DateTime atUtc, TimeSpan time)
    {
        var file = Path.Combine(paths.Root, RepairsFile);
        File.WriteAllText(file + ".tmp", JsonSerializer.Serialize(Repairs(paths, atUtc).Append(new Repair(atUtc, atUtc + time))));
        File.Move(file + ".tmp", file, overwrite: true);
    }

    /// <summary>Alte Staende loeschen: Es bleiben die neuesten, so viele wie eingestellt (BackupRules.KeepCount, <see cref="Kept"/>).</summary>
    private async Task CleanupAsync(IBlobRemote remote, CancellationToken ct)
    {
        // Sichert ein anderer dmOffice-Server ans selbe Ziel, raeumt keiner dessen Staende weg
        var other = await S3Mirror.OtherServerAsync(remote, PrefixOf(config.Current), S3Mirror.ServerId(paths), S3Mirror.KeepDeleted(config.Current), ct);
        _state = _state with { OtherServer = other };
        if (other != null) { log.LogWarning("Alte Stände des Core-Backups bleiben: Am Ziel speichert ein anderer Server"); return; }
        // Meldet die Datenbankpruefung eine beschaedigte Datenbank, bleiben die alten Staende - in ihnen steckt die heile Fassung
        if (services.GetService<DbHealth>()?.Last?.Items.Any(i => !i.Ok) == true) { log.LogWarning("Alte Sicherungsstaende bleiben: eine Datenbank ist beschaedigt"); return; }
        var all = await ListAsync(remote, PrefixOf(config.Current), ct);
        var folder = S3Mirror.Prefix(PrefixOf(config.Current)) + Folder;
        var gaps = (await remote.ListAsync(folder, ct)).Where(k => k.EndsWith(GapMark, StringComparison.Ordinal))
            .Select(k => k[folder.Length..^GapMark.Length]).ToHashSet(StringComparer.Ordinal);
        var keep = Kept(all, gaps, BackupRules.KeepCount(config.Current), Repairs(paths, DateTime.UtcNow).Select(r => r.At));
        foreach (var s in all.Where(s => !keep.Contains(s.Name)))
            await remote.DeleteAsync(s.Key, ct);
        // Erst der Stand, dann sein Vermerk; auch Vermerke, deren Stand nie ankam
        foreach (var name in gaps.Where(n => !keep.Contains(n)))
            await remote.DeleteAsync(folder + name + GapMark, ct);
    }

    /// <summary>Vermerke anderer Server am Ziel des Core-Backups entfernen (der „andere“ war dieser Server vor einem Umzug oder einer Wiederherstellung).</summary>
    public async Task<int> ForgetOthersAsync(CancellationToken ct)
    {
        if (!TargetConfigured(config)) return 0;
        using var remote = RemoteOf(config);
        var folder = S3Mirror.Prefix(PrefixOf(config.Current)) + S3Mirror.ServersFolder;
        var self = S3Mirror.ServerId(paths);
        var n = 0;
        foreach (var (key, _) in await remote.ListSizesAsync(folder, ct))
            if (!key.EndsWith("/" + self, StringComparison.Ordinal)) { await remote.DeleteAsync(key, ct); n++; }
        _state = _state with { OtherServer = null };
        return n;
    }

    public const string PendingFolder = "restore-pending";
    /// <summary>Inhaltsliste des wartenden Stands (im Wartebereich): alle seine Dateien, festgehalten vor dem ersten Ablegen.</summary>
    internal const string PendingList = "restore-contents.json";

    /// <summary>
    /// Die Dateien des wartenden Stands (Pfade mit „/“). Beim ersten Versuch aus dem Wartebereich gelesen und dort festgehalten,
    /// danach immer aus dieser Liste. null: Die Liste ist da, aber nicht lesbar.
    /// </summary>
    private static HashSet<string>? PendingContents(string pending)
    {
        var list = Path.Combine(pending, PendingList);
        if (File.Exists(list))
            try { return JsonSerializer.Deserialize<HashSet<string>>(File.ReadAllText(list)); }
            catch (JsonException) { return null; }
        var contents = Directory.EnumerateFiles(pending, "*", SearchOption.AllDirectories)
            .Select(f => Path.GetRelativePath(pending, f).Replace(Path.DirectorySeparatorChar, '/')).ToHashSet(StringComparer.Ordinal);
        // Erst ganz auf die Platte, dann an ihren Namen: Eine halbe Liste gibt es nicht
        var tmp = pending + ".list.tmp";
        using (var w = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None))
        {
            w.Write(JsonSerializer.SerializeToUtf8Bytes(contents));
            w.Flush(flushToDisk: true);
        }
        File.Move(tmp, list, overwrite: true);
        return contents;
    }

    /// <summary>
    /// Beim Start, bevor irgendetwas Dateien im Datenverzeichnis oeffnet: einen wiederhergestellten Stand aus dem
    /// Wartebereich an seinen Platz legen (vorhandene Dateien ersetzen) und das Holen der Dateiinhalte vormerken.
    /// Gibt die Zahl der Dateien zurueck (0: nichts wartete).
    /// </summary>
    public static int ApplyPending(DataPaths paths)
    {
        var pending = Path.Combine(paths.Root, PendingFolder);
        if (!Directory.Exists(pending) || !File.Exists(Path.Combine(pending, "backup.json"))) return 0;
        // Was zum Stand gehört, sagt seine Inhaltsliste und nicht der Wartebereich: Bricht das Ablegen ab (Platte voll, Rechte,
        // Neustart), liegt ein Teil schon an seinem Platz. Der nächste Start setzt fort und hält diesen Teil nicht für Reste.
        // Ohne lesbare Liste wird nichts gelöscht.
        if (PendingContents(pending) is { } contents)
        {
            // Datenbanken der Ersteinrichtung, die kein Stand enthält (Spamabgleich, Sicherheit, Suchindex): Ihre Schlüssel liegen in keys/
            // und werden gleich ersetzt - sie liessen sich danach nicht mehr öffnen. Sie entstehen beim Start neu.
            foreach (var db in Directory.EnumerateFiles(paths.Root, "*.db"))
            {
                if (contents.Contains(Path.GetFileName(db))) continue;
                foreach (var part in new[] { db, db + "-wal", db + "-shm" }) if (File.Exists(part)) File.Delete(part);
            }
            // Ebenso die serverweiten Datenbanken der Plugins (S9): ihre Schlüssel kommen aus dem Stand
            var pluginDbs = Path.Combine(paths.Root, "plugins");
            if (Directory.Exists(pluginDbs))
                foreach (var db in Directory.EnumerateFiles(pluginDbs, "*.db"))
                {
                    if (contents.Contains("plugins/" + Path.GetFileName(db))) continue;
                    foreach (var part in new[] { db, db + "-wal", db + "-shm" }) if (File.Exists(part)) File.Delete(part);
                }
            // [feature:cfgseal]
            // Stand ohne Siegel (älter als das Siegel): das jetzige beschreibt die gleich ersetzten Dateien - der Start versiegelt neu
            if (!contents.Contains(ConfigSeal.FileName)) File.Delete(Path.Combine(paths.Root, ConfigSeal.FileName));
            // [/feature:cfgseal]
        }
        int n = 0;
        foreach (var f in Directory.EnumerateFiles(pending, "*", SearchOption.AllDirectories))
        {
            var rel = Path.GetRelativePath(pending, f);
            if (rel is "backup.json" or PendingList) continue;
            // Tresor-Dateien gehören zu den Dateiinhalten (blobs/<Benutzer>/tresor), nicht ins Datenverzeichnis
            var to = Tresor.RestoreTarget(paths, rel) is { } blob ? blob : Path.GetFullPath(Path.Combine(paths.Root, rel));
            if (to.Length == 0 || (!to.StartsWith(paths.Root + Path.DirectorySeparatorChar) && !to.StartsWith(paths.Blobs + Path.DirectorySeparatorChar))) continue;
            Directory.CreateDirectory(Path.GetDirectoryName(to)!);
            // Reste der leeren Ersteinrichtung (WAL einer frischen chat.db) duerfen nicht ueber den Stand gelegt werden
            foreach (var side in new[] { to + "-wal", to + "-shm" }) if (File.Exists(side)) File.Delete(side);
            File.Move(f, to, overwrite: true);
            n++;
        }
        Directory.Delete(pending, recursive: true);
        File.WriteAllText(Path.Combine(paths.Root, S3Mirror.RestoreFlag), DateTime.UtcNow.ToString("o"));
        File.WriteAllText(Path.Combine(paths.Root, FilesBackup.RestoreFlag), DateTime.UtcNow.ToString("o"));
        File.WriteAllText(Path.Combine(paths.Root, ErasedUsers.CheckFlag), DateTime.UtcNow.ToString("o"));
        return n;
    }

    /// <summary>
    /// Wiederherstellen in ein leeres Datenverzeichnis: Stand laden, mit dem Hauptschluessel (oder dem vorigen)
    /// entschluesseln und auspacken. Danach muss der Server neu starten; die Dateiinhalte holt dann S3Mirror.
    /// </summary>
    public static async Task<Manifest> RestoreAsync(DataPaths paths, Vault vault, IBlobRemote remote, Stand stand, CancellationToken ct)
    {
        var work = Path.Combine(paths.Root, "restore-work");
        if (Directory.Exists(work)) Directory.Delete(work, recursive: true);
        try
        {
            var raw = Path.Combine(work, "stand.dmb");
            Directory.CreateDirectory(work);
            await remote.DownloadAsync(stand.Key, raw, ct);
            var id = stand.Name[(stand.Name.IndexOf('_') + 1)..];
            Exception? last = null;
            foreach (var master in new[] { vault.Key, vault.Previous })
            {
                if (master == null) continue;
                var store = new BlobStore(Path.Combine(work, "in"), KeyOf(master));
                var target = Path.Combine(work, "stand");
                try
                {
                    // Erst ganz pruefen, dann auspacken - eine beschaedigte Datei hinterlaesst nichts im Datenverzeichnis
                    store.Adopt(id, raw);
                    Directory.CreateDirectory(target);
                    await using (var s = store.OpenRead(id)) await TarFile.ExtractToDirectoryAsync(s, target, overwriteFiles: false, ct);
                    var manifest = JsonSerializer.Deserialize<Manifest>(File.ReadAllText(Path.Combine(target, "backup.json"))) ?? throw new InvalidDataException("Die Sicherung hat keine Inhaltsangabe.");
                    // In den Wartebereich - an ihren Platz kommt der Stand beim Neustart, bevor der Server Dateien oeffnet
                    // (ApplyPending): offene Datenbanken liessen sich jetzt nicht sauber ersetzen
                    var pending = Path.Combine(paths.Root, PendingFolder);
                    if (Directory.Exists(pending)) Directory.Delete(pending, recursive: true);
                    Directory.Move(target, pending);
                    return manifest;
                }
                catch (Exception e) when (e is CryptographicException or InvalidDataException) { last = e; if (!File.Exists(raw)) await remote.DownloadAsync(stand.Key, raw, ct); }
            }
            throw new InvalidOperationException(S3Remote.Unreadable, last);
        }
        finally { try { if (Directory.Exists(work)) Directory.Delete(work, recursive: true); } catch (IOException) { } }
    }
}
