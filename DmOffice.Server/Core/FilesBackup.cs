using System.Text.Json;

namespace DmOffice.Core;

/// <summary>Regeln rund um Core-Backup und Files-Backup (docs/datei-backup-konzept.md).</summary>
public static class BackupRules
{
    /// <summary>Abstand „monatlich“ in Stunden, wie ihn die Einstellung speichert.</summary>
    public const int Monthly = 720;

    public static int EveryHours(ServerSettings s) => S3Backup.Intervals.Contains(s.S3BackupEveryHours) ? s.S3BackupEveryHours : 24;

    /// <summary>Stunden eines Abstands zum Rechnen: Ein Monat zählt 31 Tage.</summary>
    private static int Span(int every) => every == Monthly ? 31 * 24 : every;
    /// <summary>Abstand zum Rechnen - mit dem neuen Zeitplan aus diesem (BackupSchedule), sonst der feste Abstand.</summary>
    private static int Span(ServerSettings s) => BackupSchedule.SpanHours(s, DateTime.Now) is var h && h > 0 ? h : Span(EveryHours(s));

    /// <summary>So viele Stände bleiben am Ziel; frühere Einstellungen in Tagen werden umgerechnet, mindestens 3.</summary>
    public static int KeepCount(ServerSettings s) => s.S3BackupKeepCount > 0 ? s.S3BackupKeepCount
        : Math.Max(3, (int)Math.Ceiling(Math.Max(1, s.S3BackupKeepDays) * 24.0 / Span(s)));

    /// <summary>Mindesthaltedauer des Files-Backups in Tagen: (Anzahl Stände + 1) × Abstand, mindestens 1 Tag.</summary>
    public static int MinHoldDays(ServerSettings s) => Math.Max(1, (int)Math.Ceiling((KeepCount(s) + 1) * Span(s) / 24.0));

    /// <summary>Das Files-Backup setzt das Core-Backup voraus.</summary>
    public static bool FilesOn(ServerSettings s) => s.S3Backup && s.FilesBackup;

    /// <summary>Wirksame Haltedauer in Tagen; null: unbegrenzt.</summary>
    public static int? HoldDays(ServerSettings s) => s.FilesBackupForever ? null : Math.Max(s.FilesBackupDays, MinHoldDays(s));

    /// <summary>Überfällig: seit dem letzten Lauf ist anderthalbmal der Abstand vergangen.</summary>
    public static bool Overdue(ServerSettings s, DateTime lastRunUtc, DateTime nowUtc) =>
        nowUtc - lastRunUtc > TimeSpan.FromHours(Span(s) * 1.5);
}

/// <summary>
/// Files-Backup: hält die Dateiinhalte für die Haltedauer an einem Ziel vor. Es kennt die Core-Stände nicht: Verschwindet ein
/// Inhalt vom Server, merkt es sich den Zeitpunkt und löscht ihn am Ziel erst nach der Haltedauer. Jeder Core-Stand, der jünger
/// ist als die Haltedauer, findet dort also alle seine Inhalte, auch wenn er nicht mehr am Ziel liegt.
/// Das Files-Backup ist immer eine eigene Kopie: am eigenen Ziel oder, mit dem Ziel des Storage Extender, im eigenen Ordner
/// {Präfix}files-backup/ neben backups/. Kopiert werden die verschlüsselten Bytes, wie sie sind. Verdrängtes holt der Dienst dafür
/// kurz vom Storage Extender, ohne den Cache zu füllen; im selben Speicher kopiert der Anbieter es direkt, wenn er das kann.
/// Er hat keinen eigenen Zeitplan: Er läuft vor jedem Core-Backup.
/// </summary>
public sealed class FilesBackup(Spaces spaces, ServerConfig config, DataPaths paths, S3Mirror mirror, ILogger<FilesBackup> log) : BackgroundService
{
    public const string RestoreFlag = "restore-files.flag";
    public DataPaths Paths => paths;
    private const string GoneFile = ".files-backup-gone.json";
    /// <summary>Ordner der Kopie, wenn das Files-Backup das Ziel des Storage Extender nutzt.</summary>
    public const string OwnFolder = "files-backup";

    /// <summary>
    /// CompleteSince: Seit wann alle Inhalte am Ziel liegen (erster fehlerfreier Lauf mit diesem Ziel). Stände davor gelten als unvollständig.
    /// </summary>
    public sealed record State(bool Running, DateTime? LastRun, string? LastError, long Uploaded, long Count, long Bytes, long Pending, DateTime? CompleteSince,
        long Done = 0, long Total = 0);
    /// <param name="Again">Es ist noch etwas offen, dmOffice versucht es von selbst wieder.</param>
    public sealed record RestoreState(bool Running, long Missing, long Restored, long NotThere, long Failed, string? Error, bool Again = false);

    private State _state = new(false, null, null, 0, 0, 0, 0, null);
    public State Status => _state;
    public RestoreState? Restore { get; private set; }

    private readonly SemaphoreSlim _kick = new(0);
    private readonly List<TaskCompletionSource> _waiting = new();
    /// <summary>Nur für Tests: statt des eingestellten Ziels.</summary>
    internal IBlobRemote? RemoteOverride;

    public static bool Configured(ServerConfig config)
    {
        var s = config.Current;
        if (!s.FilesBackupOwnTarget) return s.S3Mirror && S3Mirror.Configured(s, config.S3SecretKey());
        return s.FilesBackupTarget switch
        {
            "webdav" => !string.IsNullOrWhiteSpace(s.FilesBackupWebDavUrl),
            "folder" => !string.IsNullOrWhiteSpace(s.FilesBackupFolder),
            _ => !string.IsNullOrWhiteSpace(s.FilesBackupS3Endpoint) && !string.IsNullOrWhiteSpace(s.FilesBackupS3Bucket) && !string.IsNullOrWhiteSpace(s.FilesBackupS3AccessKey) && !string.IsNullOrEmpty(config.FilesBackupS3SecretKey()),
        };
    }

    /// <summary>Das Ziel des Files-Backups: das eigene oder der Storage Extender.</summary>
    public static IBlobRemote RemoteOf(ServerConfig config)
    {
        var s = config.Current;
        return s.FilesBackupOwnTarget
            ? S3Mirror.RemoteOf(s.FilesBackupTarget, s.FilesBackupS3Endpoint, s.FilesBackupS3Region, s.FilesBackupS3Bucket, s.FilesBackupS3AccessKey, config.FilesBackupS3SecretKey(), s.FilesBackupWebDavUrl, s.FilesBackupWebDavUser, config.FilesBackupWebDavPassword(), s.FilesBackupFolder)
            : S3Mirror.RemoteOf(config);
    }

    public static string? PrefixOf(ServerSettings s) => s.FilesBackupOwnTarget ? s.FilesBackupS3Prefix : S3Mirror.Prefix(s.S3Prefix) + OwnFolder;

    /// <summary>Wo das eigene Ziel liegt - ohne Zugangsdaten. Gleich dem Storage Extender wäre es kein eigenes Ziel.</summary>
    public static string OwnLocationOf(ServerSettings s) =>
        $"{s.FilesBackupTarget ?? "s3"}|{s.FilesBackupS3Endpoint}|{s.FilesBackupS3Bucket}|{s.FilesBackupWebDavUrl}|{s.FilesBackupFolder}|{S3Mirror.Prefix(s.FilesBackupS3Prefix)}";

    private string StateFile => Path.Combine(paths.Root, "files-backup.json");
    private sealed record Saved(DateTime? LastRun, string? LastError, long Uploaded, long Count, long Bytes, long Pending, DateTime? CompleteSince);

    private void Save()
    {
        var x = _state;
        try { File.WriteAllText(StateFile, JsonSerializer.Serialize(new Saved(x.LastRun, x.LastError, x.Uploaded, x.Count, x.Bytes, x.Pending, x.CompleteSince))); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log.LogWarning("Files-Backup: Stand nicht gespeichert: {Error}", e.Message); }
    }

    private void Load()
    {
        try
        {
            if (File.Exists(StateFile) && JsonSerializer.Deserialize<Saved>(File.ReadAllText(StateFile)) is { } x)
                _state = new State(false, Utc(x.LastRun), x.LastError, x.Uploaded, x.Count, x.Bytes, x.Pending, Utc(x.CompleteSince));
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { }
        // Vor der eigenen Kopie stand hier der Stand des Storage Extender - das war keine Sicherung
        if (BackupRules.FilesOn(config.Current) && !config.Current.FilesBackupOwnTarget && !config.Current.FilesBackupCopied)
            _state = new State(false, null, null, 0, 0, 0, 0, null);
    }

    private static DateTime? Utc(DateTime? d) => d is { } t ? DateTime.SpecifyKind(t, DateTimeKind.Utc) : null;

    /// <summary>Ziel oder Schalter geändert: Bis zum nächsten fehlerfreien Lauf gelten die Dateien nicht als vollständig.</summary>
    public void TargetChanged()
    {
        _state = _state with { CompleteSince = null, LastError = null };
        Save();
        config.Update(s => s.FilesBackupCopied = false);
        if (BackupRules.FilesOn(config.Current)) Kick();
    }

    public void Kick() => _kick.Release();

    // ---------------- Holen nach einer Wiederherstellung ----------------

    /// <summary>Wartezeit nach dem Start und nach dem ersten unvollständigen Holen; danach verdoppelt sie sich, höchstens bis zu einem Tag.</summary>
    internal TimeSpan FirstWait = TimeSpan.FromSeconds(45), RetryWait = TimeSpan.FromMinutes(30);
    private static readonly TimeSpan MaxRetryWait = TimeSpan.FromDays(1);
    private DateTime _nextFetch = DateTime.MinValue;
    private int _fetchTries;
    private volatile bool _fetchAsked;
    private string Flag => Path.Combine(paths.Root, RestoreFlag);

    /// <summary>„Erneut holen“: Was die Datenbanken kennen und hier fehlt, gleich noch einmal vom Ziel holen.</summary>
    public void RequestRestore()
    {
        // Der Merker zuerst: Er übersteht auch einen Neustart
        File.WriteAllText(Flag, DateTime.UtcNow.ToString("o"));
        _fetchAsked = true;
        Restore = new RestoreState(true, 0, 0, 0, 0, null);
        Kick();
    }

    /// <summary>Steht das Holen an (Merker) und ist es Zeit dafür, dann holen. Der Merker geht erst, wenn alles hier ist oder sicher nicht am
    /// Ziel liegt - Ziel nicht erreichbar, Speicherplatz knapp oder ein Lesefehler heißt: später noch einmal.</summary>
    private async Task FetchAsync(CancellationToken ct)
    {
        var asked = _fetchAsked;
        if (!asked && (DateTime.UtcNow < _nextFetch || !File.Exists(Flag))) return;
        _fetchAsked = false;
        if (asked) _fetchTries = 0;
        // Ausgeschaltet oder nicht eingerichtet: Der Merker bleibt für später
        if (!BackupRules.FilesOn(config.Current) || !Configured(config))
        {
            _nextFetch = DateTime.UtcNow + RetryWait;
            if (asked) Restore = new RestoreState(false, 0, 0, 0, 0, "Das Files-Backup ist nicht eingeschaltet.");
            return;
        }
        var complete = false;
        try { using var remote = RemoteOverride ?? RemoteOf(config); complete = await RestoreAsync(remote, ct); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception e)
        {
            var error = S3Remote.Describe(e);
            Restore = (Restore ?? new RestoreState(false, 0, 0, 0, 0, null)) with { Running = false, Error = error };
            log.LogWarning("Aus dem Files-Backup holen: {Error}", error);
        }
        if (complete)
            try { File.Delete(Flag); _fetchTries = 0; return; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log.LogWarning("Aus dem Files-Backup holen: Merker nicht gelöscht: {Error}", e.Message); }
        Restore = Restore! with { Again = true };
        _nextFetch = DateTime.UtcNow + TimeSpan.FromTicks(Math.Min(MaxRetryWait.Ticks, RetryWait.Ticks << Math.Min(_fetchTries++, 10)));
    }

    /// <summary>So lange höchstens auf den nächsten Lauf warten: bis das Holen wieder dran ist, ohne Merker unbegrenzt.</summary>
    private TimeSpan UntilFetch()
    {
        if (!File.Exists(Flag)) return Timeout.InfiniteTimeSpan;
        var left = _nextFetch - DateTime.UtcNow;
        return left > TimeSpan.Zero ? left : TimeSpan.Zero;
    }

    /// <summary>Vor dem Core-Stand: Abwarten, bis ein ganzer Lauf nach diesem Aufruf fertig ist.</summary>
    public Task BeforeCoreAsync(CancellationToken ct)
    {
        var t = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        lock (_waiting) _waiting.Add(t);
        Kick();
        return t.Task.WaitAsync(ct);
    }

    /// <summary>Stand der Dateien eines Core-Stands; null: kein Files-Backup. Unvollständig: älter als die Haltedauer oder vor dem ersten fertigen Lauf.</summary>
    public bool? Complete(DateTime createdUtc, DateTime nowUtc)
    {
        var s = config.Current;
        if (!BackupRules.FilesOn(s)) return null;
        if (_state.CompleteSince is not { } since || createdUtc < since) return false;
        return BackupRules.HoldDays(s) is not int days || nowUtc - createdUtc <= TimeSpan.FromDays(days);
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        Load();
        try { await Task.Delay(FirstWait, ct); } catch (OperationCanceledException) { return; }
        try { await FetchAsync(ct); } catch (OperationCanceledException) { return; }
        // Die erste Kopie wartet nicht auf das nächste Core-Backup: Bis sie vollständig ist, hält der Storage Extender seine Frist
        if (BackupRules.FilesOn(config.Current) && !config.Current.FilesBackupOwnTarget && !config.Current.FilesBackupCopied && Configured(config)) Kick();
        while (!ct.IsCancellationRequested)
        {
            // Hat keinen eigenen Zeitplan: läuft, wenn das Core-Backup wartet oder der Admin Ziel oder Schalter geändert hat
            try
            {
                var kicked = await _kick.WaitAsync(UntilFetch(), ct);
                // Der Anstoß von „Erneut holen“ gilt nur dem Holen
                var asked = _fetchAsked;
                await FetchAsync(ct);
                if (!kicked || asked) continue;
            }
            catch (OperationCanceledException) { return; }
            var s = config.Current;
            if (!BackupRules.FilesOn(s) || !Configured(config))
            {
                if (BackupRules.FilesOn(s) && !s.FilesBackupOwnTarget) { _state = _state with { Running = false, LastRun = DateTime.UtcNow, LastError = "Der Storage Extender ist nicht eingeschaltet." }; Save(); }
                Finish();
                continue;
            }
            try { using var remote = RemoteOverride ?? RemoteOf(config); await PassAsync(remote, ct); }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
            catch (Exception e) { log.LogWarning("Files-Backup: {Error}", e.Message); _state = _state with { Running = false, LastRun = DateTime.UtcNow, LastError = "Ziel nicht erreichbar: " + S3Remote.Describe(e) }; Save(); }
            Finish();
        }
    }

    private void Finish()
    {
        List<TaskCompletionSource> done;
        lock (_waiting) { done = _waiting.ToList(); _waiting.Clear(); }
        foreach (var w in done) w.TrySetResult();
    }

    /// <summary>Ein Lauf mit eigenem Ziel: Fehlendes übertragen, dann nach der Haltedauer aufräumen.</summary>
    public async Task PassAsync(IBlobRemote remote, CancellationToken ct)
    {
        var s = config.Current;
        var same = !s.FilesBackupOwnTarget;
        var prefix = S3Mirror.Prefix(PrefixOf(s));
        var mirrorPrefix = S3Mirror.Prefix(s.S3Prefix);
        long uploaded = 0, pending = 0, count = 0, bytes = 0, done = 0;
        string? error = null;
        // Vorab zählen, damit die Übersicht den Fortschritt zeigen kann
        long total = 0;
        foreach (var sp in spaces.Owners()) total += S3Mirror.Referenced(sp.Db).Union(sp.Db.Blobs.List().Select(b => b.Id)).Count();
        _state = _state with { Running = true, Done = 0, Total = total, Uploaded = 0 };
        // Hält die Quelle für Verdrängtes nur offen, wenn sie gebraucht wird
        IBlobRemote? source = null;
        // Ausgeschaltet: sofort aufhören, auch mitten im Auflisten am Ziel (das dauert bei vielen Dateien Minuten)
        var outer = ct;
        using var off = CancellationTokenSource.CreateLinkedTokenSource(outer);
        ct = off.Token;
        _ = Task.Run(async () =>
        {
            try
            {
                while (!off.IsCancellationRequested)
                {
                    if (!BackupRules.FilesOn(config.Current)) { off.Cancel(); return; }
                    await Task.Delay(TimeSpan.FromSeconds(2), off.Token);
                }
            }
            catch (OperationCanceledException) { }
            catch (ObjectDisposedException) { }
        });
        try
        {
            // Im selben Speicher kopiert der Anbieter direkt, falls er das kann; die Größe muss danach stimmen
            async Task<bool> CopyWithin(string from, string key, long size) =>
                same && await remote.TryCopyAsync(from, key, ct) && await remote.SizeAsync(key, ct) == size;
            var other = await S3Mirror.OtherServerAsync(remote, PrefixOf(s), S3Mirror.ServerId(paths), Keep(s), ct);
            if (other != null) log.LogWarning("Files-Backup: am selben Ziel arbeitet auch ein anderer dmOffice-Server (zuletzt {At:u}) - dort wird nichts gelöscht", other);
            var closed = new List<ClosedAccount>();
            foreach (var space in spaces.Owners(closed))
            {
                ct.ThrowIfCancellationRequested();
                var blobs = space.Db.Blobs;
                var userPrefix = prefix + space.User.Id + "/";
                var sizes = (await remote.ListSizesAsync(userPrefix, ct)).ToDictionary(x => x.Key, x => x.Size, StringComparer.Ordinal);
                var here = blobs.List().Select(b => b.Id).ToHashSet(StringComparer.Ordinal);
                var needed = S3Mirror.Referenced(space.Db);
                // Originale im DMS, die es weder hier noch im Storage Extender gibt: nichts zu sichern, kein Fehler des Laufs
                // (nicht solange Dateien des Kontos noch an einem früheren Ort des Storage Extenders liegen: dann fehlt der Inhalt nur gerade)
                var onlyDms = HeldAccounts.Has(config.Current, space.User.Id) ? [] : Dms.DmsImport.OnlyOriginals(space.Db);
                var lost = new List<string>();
                var mirrorUser = mirrorPrefix + space.User.Id + "/";
                // Erste Kopie: Auch was der Storage Extender nur noch für seine Frist hält, kommt mit - für ältere Core-Stände
                var held = same && !s.FilesBackupCopied
                    ? (await remote.ListAsync(mirrorUser, ct)).Select(k => k[(k.LastIndexOf('/') + 1)..]).Where(BlobStore.ValidId).ToList()
                    : [];
                foreach (var id in here.Union(needed).Union(held))
                {
                    ct.ThrowIfCancellationRequested();
                    if (!BackupRules.FilesOn(config.Current)) throw new SwitchedOff();
                    var key = userPrefix + id[..2] + "/" + id;
                    var local = blobs.PathOf(id);
                    sizes.TryGetValue(key, out var atTarget);
                    var hasIt = sizes.ContainsKey(key);
                    var from = mirrorUser + id[..2] + "/" + id;
                    try
                    {
                        if (here.Contains(id))
                        {
                            // Ein halb geschriebenes Objekt (Abbruch) zählt nicht
                            var length = new FileInfo(local).Length;
                            if (!hasIt || atTarget != length)
                            {
                                if (!await CopyWithin(from, key, length)) await remote.UploadAsync(local, key, ct);
                                uploaded++;
                                sizes[key] = length;
                            }
                        }
                        else if (!hasIt)
                        {
                            // Verdrängt: die Bytes kurz vom Storage Extender holen, ohne den Cache zu füllen
                            source ??= same ? remote : S3Mirror.Configured(config.Current, config.S3SecretKey()) ? mirror.RemoteOverride ?? S3Mirror.RemoteOf(config) : null;
                            if (source == null && onlyDms.Contains(id)) { lost.Add(id); continue; }
                            if (source == null) { pending++; error ??= "Dateiinhalte fehlen auf dem Server, und kein Storage Extender ist eingerichtet."; continue; }
                            var size = await source.SizeAsync(from, ct);
                            if (size < 0 && onlyDms.Contains(id)) { lost.Add(id); continue; }
                            if (size < 0) { pending++; error ??= "Ein Dateiinhalt fehlt auf dem Server und im Storage Extender."; continue; }
                            if (await CopyWithin(from, key, size)) { uploaded++; sizes[key] = size; done++; _state = _state with { Done = done, Uploaded = uploaded }; continue; }
                            if (mirror.Headroom() < size) { pending++; error ??= "Auf dem lokalen Speichervolumen ist nur noch der frei zu lassende Speicherplatz verfügbar – das Files-Backup setzt beim nächsten Lauf fort."; continue; }
                            var raw = blobs.RawTemp();
                            try { await source.DownloadAsync(from, raw, ct); await remote.UploadAsync(raw, key, ct); uploaded++; sizes[key] = new FileInfo(raw).Length; }
                            finally { if (File.Exists(raw)) File.Delete(raw); }
                        }
                    }
                    // Gerade gelöscht (der Bestand wurde am Anfang gelesen): kein Fehler
                    catch (Exception e) when (e is not OperationCanceledException && here.Contains(id) && !File.Exists(local)) { }
                    catch (Exception e) when (e is not OperationCanceledException) { pending++; error ??= S3Remote.Describe(e); }
                    done++;
                    _state = _state with { Done = done, Uploaded = uploaded };
                }
                if (lost.Count > 0) Dms.DmsImport.MarkLost(space.Db, lost, add: true);
                var there = sizes.Keys.ToHashSet(StringComparer.Ordinal);
                var sweep = await S3Mirror.SweepAsync(remote, blobs.Dir, GoneFile, there, here, needed, Keep(config.Current), other != null, S3Backup.HoldDeletes(config.Current, paths, DateTime.UtcNow) || Dav.FileStore.BlobsHeld(space.Db), space.User.Login, log, ct);
                error ??= sweep.Error;
                count += there.Count - sweep.Deleted;
                bytes += sizes.Values.Sum();
            }
            // Ohne diese Konten ist die Kopie nicht vollständig, der Storage Extender behält seine längere Frist
            if (closed.Count > 0) { pending += closed.Count; error ??= Spaces.ClosedText(closed); }
        }
        catch (SwitchedOff) { _state = _state with { Running = false }; return; }
        catch (OperationCanceledException) when (!outer.IsCancellationRequested && !BackupRules.FilesOn(config.Current)) { _state = _state with { Running = false }; return; }
        catch (OperationCanceledException) { _state = _state with { Running = false }; throw; }
        catch (Exception e) { error ??= S3Remote.Describe(e); pending++; }
        finally { if (!same) source?.Dispose(); off.Cancel(); }
        if (error != null) log.LogWarning("Files-Backup: {Error}", error);
        // Erst jetzt gibt der Storage Extender die längere Frist auf
        if (same && error == null && pending == 0 && !config.Current.FilesBackupOwnTarget) config.Update(x => x.FilesBackupCopied = true);
        _state = new State(false, DateTime.UtcNow, error, uploaded, count, bytes, pending,
            error == null && pending == 0 ? _state.CompleteSince ?? DateTime.UtcNow : _state.CompleteSince, done, total);
        Save();
    }

    private static TimeSpan Keep(ServerSettings s) => BackupRules.HoldDays(s) is int days ? TimeSpan.FromDays(days) : TimeSpan.MaxValue;

    /// <summary>
    /// Nach einer Wiederherstellung: Was die Datenbanken kennen, hier fehlt und auch im Storage Extender nicht liegt, vom Ziel
    /// des Files-Backups holen. Was im Storage Extender liegt, holt der Abgleich.
    /// </summary>
    /// <returns>Fertig: alles geholt, oder der Rest liegt sicher nicht am Ziel. false: Später lohnt ein neuer Versuch.</returns>
    public async Task<bool> RestoreAsync(IBlobRemote remote, CancellationToken ct)
    {
        var s = config.Current;
        var prefix = S3Mirror.Prefix(PrefixOf(s));
        long missing = 0, restored = 0, notThere = 0, failed = 0;
        string? error = null;
        var anything = false;
        void Show(bool running) => Restore = new RestoreState(running, missing, restored, notThere, failed, error);
        Show(true);
        using var mirrorRemote = s.S3Mirror && S3Mirror.Configured(s, config.S3SecretKey()) ? S3Mirror.RemoteOf(config) : null;
        var mirrorPrefix = S3Mirror.Prefix(s.S3Prefix);
        var closed = new List<ClosedAccount>();
        foreach (var space in spaces.Owners(closed))
        {
            ct.ThrowIfCancellationRequested();
            var blobs = space.Db.Blobs;
            var wanted = S3Mirror.Referenced(space.Db).Where(id => !blobs.Exists(id)).ToList();
            if (wanted.Count == 0) continue;
            var atMirror = mirrorRemote == null ? new HashSet<string>() : await mirrorRemote.ListAsync(mirrorPrefix + space.User.Id + "/", ct);
            wanted = wanted.Where(id => !atMirror.Contains(mirrorPrefix + space.User.Id + "/" + id[..2] + "/" + id)).ToList();
            var userPrefix = prefix + space.User.Id + "/";
            var there = (await remote.ListSizesAsync(userPrefix, ct)).ToDictionary(x => x.Key, x => x.Size, StringComparer.Ordinal);
            anything |= there.Count > 0;
            // Als verloren vermerkte Originale: liegt doch eines am Ziel, kommt es mit - sonst fehlt nichts Neues
            var lost = Dms.DmsImport.LostOriginals(space.Db);
            wanted.RemoveAll(id => lost.Contains(id) && !there.ContainsKey(userPrefix + id[..2] + "/" + id));
            missing += wanted.Count;
            foreach (var id in wanted)
            {
                ct.ThrowIfCancellationRequested();
                var key = userPrefix + id[..2] + "/" + id;
                if (!there.TryGetValue(key, out var size)) { notThere++; continue; }
                if (mirror.Headroom() < size) { error = "Auf dem lokalen Speichervolumen ist nur noch der frei zu lassende Speicherplatz verfügbar – das Zurückholen ist angehalten."; Show(false); log.LogWarning("Aus dem Files-Backup holen: {Error}", error); return false; }
                var raw = blobs.RawTemp();
                try { await remote.DownloadAsync(key, raw, ct); blobs.Adopt(id, raw); restored++; }
                catch (Exception e) when (e is not OperationCanceledException) { failed++; error ??= S3Remote.Describe(e); if (File.Exists(raw)) File.Delete(raw); }
                if ((restored + failed) % 20 == 0) Show(true);
            }
        }
        // Ein ganz leeres Ziel ist eher nicht eingehängt oder falsch eingestellt, als dass dort nie etwas lag
        if (notThere > 0 && !anything && (await remote.ListAsync(prefix, ct)).Count == 0) error ??= "Am Ziel des Files-Backups liegen keine Dateien. Bitte prüfen, ob es erreichbar und richtig eingestellt ist.";
        // Was diesen Konten fehlt, weiß erst ihre Datenbank: später noch einmal
        if (closed.Count > 0) error ??= Spaces.ClosedText(closed);
        if (error != null) log.LogWarning("Aus dem Files-Backup holen: {Error}", error);
        if (notThere > 0) log.LogWarning("Aus dem Files-Backup holen: {Count} Inhalte waren nicht am Ziel", notThere);
        Show(false);
        return error == null && failed == 0;
    }

    private sealed class SwitchedOff : Exception;
}
