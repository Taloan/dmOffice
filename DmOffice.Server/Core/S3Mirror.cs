using System.Text.Json;
using Microsoft.Data.Sqlite;
using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Amazon.S3.Transfer;

namespace DmOffice.Core;

/// <summary>Ein entfernter Ablageort fuer Blobs - heute S3-kompatibel (Garage, MinIO, Hetzner, Backblaze ...), im Test ein Ordner.</summary>
public interface IBlobRemote : IDisposable
{
    /// <summary>Alle Schluessel unter dem Praefix.</summary>
    Task<HashSet<string>> ListAsync(string prefix, CancellationToken ct);
    /// <summary>Alle Schluessel unter dem Praefix mit Groesse.</summary>
    Task<List<(string Key, long Size)>> ListSizesAsync(string prefix, CancellationToken ct);
    Task UploadAsync(string file, string key, CancellationToken ct);
    Task DeleteAsync(string key, CancellationToken ct);
    /// <summary>Objekt in eine Datei laden.</summary>
    Task DownloadAsync(string key, string file, CancellationToken ct);
    /// <summary>Groesse eines Objekts in Bytes; -1: gibt es nicht.</summary>
    Task<long> SizeAsync(string key, CancellationToken ct);
    /// <summary>Ein Ausschnitt eines Objekts.</summary>
    Task<byte[]> ReadRangeAsync(string key, long offset, int count, CancellationToken ct);
    /// <summary>Kopie im selben Speicher, ohne die Bytes zu holen; false: kann dieser Speicher nicht oder nicht für dieses Objekt.</summary>
    Task<bool> TryCopyAsync(string from, string to, CancellationToken ct) => Task.FromResult(false);
    /// <summary>Diese Schlüssel löschen (alte Daten an einem früheren Ziel); meldet die Zahl der gelöschten.</summary>
    async Task DeleteManyAsync(string prefix, IReadOnlyList<string> keys, IProgress<int> progress, CancellationToken ct) =>
        await Parallel.ForEachAsync(keys, new ParallelOptions { MaxDegreeOfParallelism = 4, CancellationToken = ct }, async (k, c) =>
        {
            await DeleteAsync(k, c);
            progress.Report(1);
        });
}

/// <summary>S3-kompatibler Speicher ueber das AWS-SDK: pfadbasierte Adressen (Garage, MinIO), Prüfsummen nur wenn noetig.</summary>
public sealed class S3Remote(AmazonS3Client client, string bucket) : IBlobRemote, IDisposable
{
    public static S3Remote Create(string endpoint, string region, string bucket, string accessKey, string secretKey) => new(new AmazonS3Client(
        new BasicAWSCredentials(accessKey, secretKey),
        new AmazonS3Config
        {
            ServiceURL = endpoint,
            AuthenticationRegion = string.IsNullOrWhiteSpace(region) ? "us-east-1" : region.Trim(),
            ForcePathStyle = true,
            // SDK 4 schickt sonst zusaetzliche Pruefsummen (aws-chunked), die nicht jeder S3-kompatible Server kennt
            RequestChecksumCalculation = RequestChecksumCalculation.WHEN_REQUIRED,
            ResponseChecksumValidation = ResponseChecksumValidation.WHEN_REQUIRED,
            Timeout = TimeSpan.FromMinutes(10),
        }), bucket);

    public async Task<HashSet<string>> ListAsync(string prefix, CancellationToken ct) =>
        (await ListSizesAsync(prefix, ct)).Select(x => x.Key).ToHashSet(StringComparer.Ordinal);

    public async Task<List<(string Key, long Size)>> ListSizesAsync(string prefix, CancellationToken ct)
    {
        var keys = new List<(string, long)>();
        var req = new ListObjectsV2Request { BucketName = bucket, Prefix = prefix };
        ListObjectsV2Response res;
        do
        {
            res = await client.ListObjectsV2Async(req, ct);
            foreach (var o in res.S3Objects ?? []) keys.Add((o.Key, o.Size ?? 0));
            req.ContinuationToken = res.NextContinuationToken;
        } while (res.IsTruncated == true);
        return keys;
    }

    public async Task UploadAsync(string file, string key, CancellationToken ct)
    {
        // Ab 16 MB in Teilen (Videos, grosse Archive) - das erledigt TransferUtility
        using var transfer = new TransferUtility(client);
        await transfer.UploadAsync(new TransferUtilityUploadRequest { BucketName = bucket, Key = key, FilePath = file }, ct);
    }

    public Task DeleteAsync(string key, CancellationToken ct) => client.DeleteObjectAsync(bucket, key, ct);

    /// <summary>In Paketen zu 1000 (DeleteObjects) - 160.000 Objekte in wenigen Minuten statt Stunden.</summary>
    public async Task DeleteManyAsync(string prefix, IReadOnlyList<string> keys, IProgress<int> progress, CancellationToken ct)
    {
        foreach (var chunk in keys.Chunk(1000))
        {
            var req = new DeleteObjectsRequest { BucketName = bucket, Quiet = true, Objects = chunk.Select(k => new KeyVersion { Key = k }).ToList() };
            var res = await client.DeleteObjectsAsync(req, ct);
            if (res.DeleteErrors is { Count: > 0 } errors) throw new IOException($"{errors.Count} Objekte ließen sich nicht löschen: {errors[0].Code} {errors[0].Message}");
            progress.Report(chunk.Length);
        }
    }

    public async Task<long> SizeAsync(string key, CancellationToken ct)
    {
        try { return (await client.GetObjectMetadataAsync(bucket, key, ct)).ContentLength; }
        catch (AmazonS3Exception e) when (e.StatusCode == System.Net.HttpStatusCode.NotFound) { return -1; }
    }

    public async Task<byte[]> ReadRangeAsync(string key, long offset, int count, CancellationToken ct)
    {
        using var res = await client.GetObjectAsync(new GetObjectRequest { BucketName = bucket, Key = key, ByteRange = new ByteRange(offset, offset + count - 1) }, ct);
        using var ms = new MemoryStream(count);
        await res.ResponseStream.CopyToAsync(ms, ct);
        return ms.ToArray();
    }

    public async Task DownloadAsync(string key, string file, CancellationToken ct)
    {
        using var res = await client.GetObjectAsync(bucket, key, ct);
        await using var f = File.Create(file);
        await res.ResponseStream.CopyToAsync(f, ct);
    }

    public async Task<bool> TryCopyAsync(string from, string to, CancellationToken ct)
    {
        try { await client.CopyObjectAsync(new CopyObjectRequest { SourceBucket = bucket, SourceKey = from, DestinationBucket = bucket, DestinationKey = to }, ct); return true; }
        catch (AmazonS3Exception) { return false; }   // fehlt dort, zu groß oder nicht unterstützt: der Aufrufer überträgt selbst
    }

    /// <summary>Fehler fuer Menschen: bei S3 Statuscode und Fehlercode („403 AccessDenied: …“) samt Hinweis, sonst die innerste Meldung.</summary>
    public static string Describe(Exception e)
    {
        if (e is AggregateException a && a.InnerException != null) e = a.InnerException;
        if (e is AmazonS3Exception s3)
        {
            var hint = s3.ErrorCode switch
            {
                "AccessDenied" => " – hat der Schlüssel Lese- und Schreibrechte auf den Bucket?",
                "InvalidAccessKeyId" => " – den Zugangsschlüssel gibt es dort nicht.",
                "SignatureDoesNotMatch" => " – passt der geheime Schlüssel?",
                "NoSuchBucket" => " – den Bucket gibt es nicht.",
                "AuthorizationHeaderMalformed" => " – stimmt die Region?",
                _ => "",
            };
            return $"{(int)s3.StatusCode} {s3.ErrorCode}: {s3.Message}{hint}";
        }
        return e.GetBaseException() is System.Security.Cryptography.CryptographicException ? Unreadable : e.GetBaseException().Message;
    }

    /// <summary>Authentisierte Verschlüsselung kann beides nicht unterscheiden - also beides nennen.</summary>
    public const string Unreadable = "Der Inhalt lässt sich nicht entschlüsseln: Er ist beschädigt oder gehört zu einem anderen Hauptschlüssel.";

    public void Dispose() => client.Dispose();
}

/// <summary>
/// Kopie der Dateiinhalte in einen S3-Speicher (Storage Extender): gelesen wird weiter lokal,
/// jeder Blob geht zusaetzlich nach S3 - so liegt alles auch an einem zweiten Ort. Die Blobs sind schon verschluesselt
/// (BlobStore) und tragen Zufallsnamen; der Anbieter sieht weder Inhalte noch Dateinamen.
/// Schluessel: {Praefix}{Benutzer}/{xx}/{Blob}. Was lokal verschwunden ist (Papierkorb geleert, Version abgelaufen),
/// wird in S3 erst nach einer Frist geloescht - ein Versehen oder ein halb wiederhergestelltes Datenverzeichnis kostet so nichts.
/// </summary>
public sealed class S3Mirror(Spaces spaces, ServerConfig config, DataPaths paths, ILogger<S3Mirror> log) : BackgroundService
{
    public static readonly TimeSpan DeleteAfter = TimeSpan.FromDays(7);
    /// <summary>Liegt im Datenverzeichnis nach einer Wiederherstellung aus S3: beim Start alle Inhalte holen.</summary>
    public const string RestoreFlag = "restore-from-s3.flag";

    /// <summary>
    /// So lange bleibt am Ziel, was hier endgueltig geloescht wurde: 7 Tage, mit Core-Backup so lange wie seine Staende reichen.
    /// Bis die erste Kopie des Files-Backups auf diesem Ziel vollstaendig ist, gilt noch dessen Haltedauer (TimeSpan.MaxValue: unbegrenzt).
    /// </summary>
    public static TimeSpan KeepDeleted(ServerSettings s)
    {
        if (!s.S3Backup) return DeleteAfter;
        if (BackupRules.FilesOn(s) && !s.FilesBackupOwnTarget && !s.FilesBackupCopied)
            return BackupRules.HoldDays(s) is int days ? TimeSpan.FromDays(days) : TimeSpan.MaxValue;
        return TimeSpan.FromDays(Math.Max(7, BackupRules.MinHoldDays(s)));
    }
    private static readonly TimeSpan Every = TimeSpan.FromMinutes(10);
    private readonly SemaphoreSlim _kick = new(0);

    public sealed record State(bool Running, DateTime? LastRun, string? LastError, long Local, long Mirrored, long Uploaded, long Deleted, long Pending,
        RestoreState? Restore = null, CacheState? Cache = null, DateTime? OtherServer = null, bool LowSpace = false);
    /// <summary>Zwischenspeicher: belegt hier, Grenze, verdraengt beim letzten Durchgang, seit dem Start aus S3 geholt.</summary>
    public sealed record CacheState(long Bytes, long Limit, long Evicted, long Fetched, long Remote, long Streamed = 0, long Max = 0, long Waiting = 0,
        long Both = 0, long BothBytes = 0, long RemoteBytes = 0, long FixedBytes = 0, long PendingCount = 0, long PendingBytes = 0,
        long ThumbBytes = 0, IReadOnlyList<BusyPart>? Busy = null,
        string Usage = UsageMax, long Cap = long.MaxValue, long UsedRemote = 0, long ToRemove = 0, bool Full = false);
    /// <summary>Noch nicht Verarbeitetes je Grund (siehe <see cref="UnprocessedWhy"/>), die groessten zuerst.</summary>
    public sealed record BusyPart(string Reason, string? Ext, long Count, long Bytes);
    /// <summary>„Fehlendes aus S3 holen“: lokal fehlend, geholt, in S3 auch nicht da, gescheitert.</summary>
    public sealed record RestoreState(bool Running, DateTime? Finished, long Missing, long Restored, long NotThere, long Failed, string? Error);
    private State _state = new(false, null, null, 0, 0, 0, 0, 0);
    private volatile bool _restoreWanted;
    public State Status => _state;

    /// <summary>Sofort einen Durchgang (nach dem Einrichten oder auf Knopfdruck).</summary>
    public void Kick() => _kick.Release();

    private readonly List<TaskCompletionSource> _passWaiters = new();

    /// <summary>
    /// Auf einen vollstaendigen Abgleich warten, der erst nach diesem Aufruf beginnt - das Core-Backup sichert danach die
    /// Datenbanken und kennt so nur Inhalte, die schon am Ziel liegen.
    /// </summary>
    public Task NextPassAsync(CancellationToken ct)
    {
        var t = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        lock (_passWaiters) _passWaiters.Add(t);
        Kick();
        return t.Task.WaitAsync(ct);
    }

    /// <summary>Welche Inhalte dieses Benutzers beim letzten Abgleich am Ziel lagen - null: noch kein Abgleich mit diesem Ziel.</summary>
    public IReadOnlyCollection<string>? AtTarget(string userId) =>
        _inS3Where == LocationOf(config.Current) && _inS3.TryGetValue(userId, out var d) ? d.Keys.ToList() : null;

    /// <summary>Nur noch fuer alte Einstellungen und Tests: frueher die Betriebsart.</summary>
    public const string ModeMirror = "mirror", ModeCache = "cache";
    /// <summary>
    /// Der Storage Extender kennt nur ein System: Am Ziel liegen alle Dateien, hier die zuletzt genutzten. Passen alle in die Grenzen
    /// (Begrenzung, maximale Nutzung des Volumes), liegen alle auch hier, und Fehlendes kommt von selbst zurueck.
    /// </summary>
    public static bool CacheMode(ServerSettings s) => s.S3Mirror;
    /// <summary>Begrenzt? Alte Einstellungen: Betriebsart cache hiess begrenzt, mirror nicht.</summary>
    public static bool Limited(ServerSettings s) => (s.S3CacheLimited ?? s.S3Mode == ModeCache) && s.S3CacheTargetGb > 0;
    private const long GB = 1024L * 1024 * 1024;
    /// <summary>Zielwert: darauf verdraengt der Abgleich in Ruhe.</summary>
    public static long Target(ServerSettings s) => Limited(s) ? (long)(s.S3CacheTargetGb * GB) : long.MaxValue;
    /// <summary>Nur fuer Tests: Groesse und freier Platz des lokalen Speichervolumens.</summary>
    internal static Func<string, (long Total, long Free)>? VolumeOverride;

    /// <summary>
    /// Groesse und freier Platz des Volumes, auf dem <paramref name="dir"/> liegt (Array, Pool, Platte) - unter Linux genau
    /// dieses Verzeichnisses, nicht der Wurzel: im Container waere das das Dateisystem des Images, nicht das eingehaengte /data.
    /// </summary>
    public static (long Total, long Free) VolumeOf(string dir)
    {
        if (VolumeOverride != null) return VolumeOverride(dir);
        try
        {
            Directory.CreateDirectory(dir);
            var full = Path.GetFullPath(dir);
            var d = new DriveInfo(OperatingSystem.IsWindows() ? Path.GetPathRoot(full)! : full);
            return (d.TotalSize, d.AvailableFreeSpace);
        }
        catch (Exception e) when (e is IOException or ArgumentException or UnauthorizedAccessException) { return (0, long.MaxValue); }
    }

    /// <summary>der frei zu lassende Speicherplatz in Bytes: so viel bleibt auf dem lokalen Volume immer frei - die Datenbanken brauchen Luft.</summary>
    public long Reserve() => ReserveOf(config.Current, VolumeOf(paths.Blobs).Total);

    /// <summary>Frei zu lassen in Bytes: der eingestellte Wert in GB, aus aelteren Einstellungen der Anteil am Volume.</summary>
    public static long ReserveOf(ServerSettings s, long total)
    {
        if (s.S3MinFreeGb is double gb) return (long)(gb * GB);
        return total <= 0 ? GB : (long)(total / 100.0 * Math.Clamp(s.S3MinFreePercent, 1, 50));
    }

    /// <summary>Vorgabe beim ersten Einschalten: 50 GB, hoechstens ein Fuenftel des Volumes, mindestens 1 GB.</summary>
    public static double DefaultMinFreeGb(long total) =>
        total <= 0 ? 50 : Math.Max(1, Math.Round(Math.Min(50, total / 5.0 / GB)));

    /// <summary>Das lokale Speichervolumen, auf dem die Dateiinhalte liegen.</summary>
    public (long Total, long Free) LocalVolume() => VolumeOf(paths.Blobs);

    /// <summary>So viel darf lokal noch geschrieben werden, bis die Reserve erreicht ist (negativ: schon darunter).</summary>
    public long Headroom()
    {
        var (_, free) = VolumeOf(paths.Blobs);
        return free == long.MaxValue ? long.MaxValue : free - Reserve();
    }

    /// <summary>
    /// Noch nicht fertig verarbeitet - darf nicht verdraengt werden, sonst muesste die Verarbeitung es wieder aus S3 holen:
    /// ohne Pruefsumme, in der Warteschlange der Volltextsuche, oder (Bild, PDF) ohne Vorschaubild.
    /// </summary>
    public static HashSet<string> Unprocessed(UserDb db, bool text = true) => UnprocessedWhy(db, text).Keys.ToHashSet(StringComparer.Ordinal);

    /// <summary>
    /// Was noch nicht fertig verarbeitet ist und warum (der erste passende Grund): hash = Pruefsumme fehlt, hashOld = dasselbe bei
    /// Versionen und Papierkorb, text = wartet auf die Volltextsuche, edited = bearbeitetes Foto ohne kleines Vorschaubild,
    /// thumb = Vorschaubild fehlt; bei den beiden letzten mit Dateiendung.
    /// </summary>
    internal static Dictionary<string, (string Reason, string? Ext)> UnprocessedWhy(UserDb db, bool text = true)
    {
        var why = new Dictionary<string, (string Reason, string? Ext)>(StringComparer.Ordinal);
        foreach (var table in UserDb.HashTables)
            foreach (var blob in db.Query($"SELECT blob FROM {table} WHERE blob IS NOT NULL AND sha256 IS NULL", r => r.GetString(0)))
                why.TryAdd(blob, (table == "files" ? "hash" : "hashOld", null));
        if (text) try
            {
                foreach (var blob in db.Query("SELECT f.blob FROM text_queue q JOIN files f ON q.kind = 'file' AND f.path = q.ref WHERE f.blob IS NOT NULL", r => r.GetString(0)))
                    why.TryAdd(blob, ("text", null));
            }
            catch (Microsoft.Data.Sqlite.SqliteException) { }   // Volltextsuche nie eingeschaltet
        HashSet<string>? edited = null;
        foreach (var (id, name, mime, size, blob) in db.Query(
                     "SELECT f.fileid, f.path, f.mime, f.size, f.blob FROM files f WHERE f.is_dir = 0 AND f.blob IS NOT NULL AND NOT EXISTS " +
                     "(SELECT 1 FROM file_thumbs t WHERE t.fileid = f.fileid AND t.size = " + Dav.Thumbs.Small + " AND " + Dav.Thumbs.CurrentSql + ")",
                     r => (r.GetInt64(0), r.GetString(1), r.IsDBNull(2) ? null : r.GetString(2), r.GetInt64(3), r.GetString(4))))
            if (Dav.Thumbs.Expected(name, mime, size))
            {
                edited ??= Dav.PhotoEdits.Fingerprints(db).Keys.ToHashSet(StringComparer.Ordinal);
                why.TryAdd(blob, (edited.Contains("f:" + id) ? "edited" : "thumb", Path.GetExtension(name).ToLowerInvariant()));
            }
        return why;
    }

    /// <summary>
    /// Fuer FileStore.CacheRoom: so viel darf lokal noch abgelegt werden, bis der frei zu lassende Speicherplatz erreicht ist - nur mit
    /// Storage Extender. Knapp geworden, wird sofort Verarbeitetes bereinigt, auch unter die Zielgroesse.
    /// </summary>
    public long CacheRoom()
    {
        var s = config.Current;
        if (!s.S3Mirror) return long.MaxValue;
        var room = Headroom();
        if (CacheMode(s) && room < GB) { FreeUp(GB); room = Headroom(); }
        return Math.Max(0, room);
    }

    /// <summary>Den Cache so weit bereinigen, dass <paramref name="wanted"/> Bytes bis zur Reserve Platz haben.</summary>
    private void FreeUp(long wanted)
    {
        var shortBy = wanted - Headroom();
        if (shortBy > 0) MakeRoom(Math.Max(0, Interlocked.Read(ref _cacheBytes) - shortBy), 0);
    }

    /// <summary>Fuer BlobStore.Written: neu Abgelegtes zaehlen; ueber dem Zielwert den naechsten Abgleich anstossen.</summary>
    public void Wrote(long bytes)
    {
        if (!CacheMode(config.Current)) return;
        if (Interlocked.Add(ref _cacheBytes, bytes) > Target(config.Current)) Kick();
    }

    /// <summary>
    /// Dateiinhalte, auf die dmOffice zeigt, die aber nicht hier liegen (verdrängt, Zurückholen noch nicht fertig) -
    /// Anzahl und Größe. Solange das nicht 0 ist, darf nichts den Weg zum Storage Extender abschneiden: nicht ausschalten,
    /// keine Zugangsdaten löschen, kein anderes Ziel.
    /// </summary>
    /// <param name="closed">Hier hinein kommen die Konten, bei denen sich das nicht feststellen lässt (Datenbank nicht zu öffnen oder nicht zu lesen).</param>
    public (long Count, long Bytes) NotHome(ICollection<ClosedAccount>? closed = null)
    {
        long count = 0, bytes = 0;
        foreach (var space in spaces.Owners(closed))
            try { var (c, b) = NotHome(space.Db); count += c; bytes += b; }
            catch (SqliteException) when (closed != null) { closed.Add(NameOf(space)); }
        return (count, bytes);
    }

    /// <summary>Ein Team heißt nach seinem Namen, sein Anmeldename ist nur die Kennung.</summary>
    private static ClosedAccount NameOf(UserSpace space) => new(space.User.Id, space.User.Login == space.User.Id ? space.User.DisplayName : space.User.Login);

    private static (long Count, long Bytes) NotHome(UserDb db)
    {
        long bytes = 0;
        var here = db.Blobs.List().Select(b => b.Id).ToHashSet(StringComparer.Ordinal);
        var missing = Referenced(db).Where(id => !here.Contains(id)).ToHashSet(StringComparer.Ordinal);
        // Was es auch am Ziel nicht mehr gibt, hält den Weg dorthin nicht offen
        if (missing.Count > 0) missing.ExceptWith(Dms.DmsImport.LostOriginals(db));
        if (missing.Count == 0) return (0, 0);
        // Größe aus der Datenbank (je Inhalt einmal)
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var t in new[] { "files", "file_versions", "file_trash_items" })
            foreach (var (blob, size) in db.Query($"SELECT blob, size FROM {t} WHERE blob IS NOT NULL", r => (r.GetString(0), r.IsDBNull(1) ? 0L : r.GetInt64(1))))
                if (missing.Contains(blob) && seen.Add(blob)) bytes += size;
        // Was nur das DMS hält: Die Größe des Originals steht nur bei noch nicht Abgelegtem im Eintrag
        if (missing.Any(id => !seen.Contains(id)) && db.Scalar("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'dms_docs'") != null)
            foreach (var (blob, size) in db.Query("SELECT original_blob, size FROM dms_docs WHERE original_blob IS NOT NULL AND state <> 'done'", r => (r.GetString(0), r.IsDBNull(1) ? 0L : r.GetInt64(1))))
                if (missing.Contains(blob) && seen.Add(blob)) bytes += size;
        return (missing.Count, bytes);
    }

    /// <summary>Freier Platz dort, wo die Dateiinhalte hier liegen.</summary>
    public long FreeHere() => VolumeOf(paths.Blobs).Free;

    /// <summary>Auf diese Inhalte zeigt die Datenbank (Dateien, Versionen, Papierkorb, Vorschaubilder, dazu was das DMS hält).</summary>
    public static HashSet<string> Referenced(UserDb db)
    {
        using var conn = db.Open();
        return Referenced(conn);
    }

    /// <summary>Wie <see cref="Referenced(UserDb)"/>, über eine offene Verbindung (etwa in einer Schreibsperre).</summary>
    public static HashSet<string> Referenced(SqliteConnection conn)
    {
        var all = UserDb.Query(conn, string.Join(" UNION ", UserDb.BlobTables.Select(t => $"SELECT blob FROM {t} WHERE blob IS NOT NULL")), r => r.GetString(0))
            .ToHashSet(StringComparer.Ordinal);
        all.UnionWith(Dms.DmsImport.HeldBlobs(conn));
        all.RemoveWhere(id => !BlobStore.ValidId(id));
        return all;
    }

    /// <summary>Vorschaubilder bleiben immer hier - die Ordner- und Fotoansicht soll nie auf S3 warten.</summary>
    private static HashSet<string> Thumbs(UserDb db) =>
        db.Query("SELECT blob FROM file_thumbs WHERE blob IS NOT NULL", r => r.GetString(0)).ToHashSet(StringComparer.Ordinal);

    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, SemaphoreSlim> _fetching = new();
    private IBlobRemote? _fetchRemote;
    private string? _fetchConfig;

    /// <summary>
    /// Rueckruf fuer BlobStore.Fetch: einen verdraengten Inhalt beim Oeffnen aus S3 holen (Web, App, WebDAV, Office ...) - auch von
    /// einem früheren Ort, an dem Dateien dieses Kontos liegen geblieben sind (<see cref="HeldAccounts"/>).
    /// Wer gleichzeitig denselben Inhalt will, wartet auf den ersten. Klappt es nicht, bleibt er fehlend (FileNotFound).
    /// </summary>
    public BlobStore.FetchResult? FetchOne(BlobStore blobs, string id)
    {
        var s = config.Current;
        var got = s.S3Mirror && Configured(s, config.S3SecretKey()) ? FetchFrom(s, RemoteOverride ?? Remote(), s.S3Prefix, blobs, id) : null;
        foreach (var h in s.HeldAccounts.Where(h => h.UserId == blobs.Owner))
        {
            if (got is { Ok: true }) break;
            BlobStore.FetchResult there;
            try { there = HeldRemote(s, h) is { } remote ? FetchFrom(s, remote, h.At.Prefix, blobs, id) : new(false); }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning("Vom früheren Storage Extender holen ({Id}): {Error}", id, S3Remote.Describe(e)); there = new(false); }
            // „Fehlt“ gilt erst, wenn der Inhalt an keinem der Orte liegt
            if (there.Ok || got == null || !there.Missing) got = there;
        }
        return got;
    }

    private BlobStore.FetchResult FetchFrom(ServerSettings s, IBlobRemote remote, string? prefix, BlobStore blobs, string id)
    {
        var key = Prefix(prefix) + blobs.Owner + "/" + id[..2] + "/" + id;
        long size;
        try { size = remote.SizeAsync(key, CancellationToken.None).GetAwaiter().GetResult(); }
        catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning("Aus dem Storage Extender holen ({Id}): {Error}", id, S3Remote.Describe(e)); return new(false); }
        if (size < 0) return new(false, Missing: true);
        BlobStore.FetchResult Stream()
        {
            Interlocked.Increment(ref _streamed);
            return new(true, new RangeReadStream((at, n) => remote.ReadRangeAsync(key, at, n, CancellationToken.None).GetAwaiter().GetResult(), size));
        }
        // Gross im Verhaeltnis zum Cache: nicht ablegen, direkt durchreichen (der Download beginnt sofort, Videos lassen sich spulen)
        if (CacheMode(s) && size > Math.Max(Target(s) / 4, GB / 4)) return Stream();
        // Nur einmal gelesen (Volltext): durchreichen, den Zwischenspeicher nicht damit fuellen
        if (!BlobStore.KeepFetched) return Stream();
        var gate = _fetching.GetOrAdd(blobs.Owner + "/" + id, _ => new SemaphoreSlim(1));
        gate.Wait();
        try
        {
            if (blobs.Exists(id)) return new(true);
            // Die Reserve ehrlich halten: vorher bereinigen, nicht erst beim naechsten Abgleich - reicht es nicht
            // (alles noch in Verarbeitung), durchreichen statt ablegen
            if (CacheMode(s)) FreeUp(size);
            if (Headroom() < size) return Stream();
            var raw = blobs.RawTemp();
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromMinutes(10));
                remote.DownloadAsync(key, raw, cts.Token).GetAwaiter().GetResult();
                blobs.Adopt(id, raw);
                Interlocked.Increment(ref _fetched);
                Interlocked.Add(ref _cacheBytes, size);
                return new(true);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogWarning("Aus dem Storage Extender holen ({Id}): {Error}", id, S3Remote.Describe(e));
                if (File.Exists(raw)) File.Delete(raw);
                return new(false);
            }
        }
        finally { gate.Release(); _fetching.TryRemove(blobs.Owner + "/" + id, out _); }
    }

    /// <summary>Hier belegt (Stand des letzten Abgleichs plus seither Geholtes) - fuer das sofortige Verdraengen.</summary>
    private long _cacheBytes;
    private long _streamed;
    /// <summary>Seit dem letzten Abgleich sicher in S3 (je Benutzer) - nur das darf verdraengt werden.</summary>
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, Dictionary<string, long>> _inS3 = new();
    /// <summary>An welchem Ziel <see cref="_inS3"/> gesehen wurde - nach einem Zielwechsel zaehlt das alte nicht mehr.</summary>
    private volatile string? _inS3Where;
    private readonly object _evictLock = new();

    /// <summary>
    /// Platz fuer <paramref name="incoming"/> Bytes schaffen: die am laengsten nicht gelesenen, sicher in S3 liegenden und
    /// fertig verarbeiteten Inhalte hier loeschen, bis alles unter die Grenze passt (nie Vorschaubilder).
    /// </summary>
    private void MakeRoom(long limit, long incoming)
    {
        if (Interlocked.Read(ref _cacheBytes) + incoming <= limit) return;
        lock (_evictLock)
        {
            var candidates = new List<(BlobStore Blobs, string Id, long Size, DateTime Used)>();
            long bytes = 0;
            foreach (var space in spaces.Owners())
            {
                var blobs = space.Db.Blobs;
                var thumbs = Thumbs(space.Db);
                var busy = Unprocessed(space.Db, space.Settings.TextIndex.Enabled);
                Dictionary<string, long>? safe = null;
                if (_inS3Where == LocationOf(config.Current)) _inS3.TryGetValue(space.User.Id, out safe);
                foreach (var (id, _) in blobs.List())
                {
                    var fi = new FileInfo(blobs.PathOf(id));
                    if (!fi.Exists) continue;
                    // Der lokale Speicherpool zaehlt nur Dateien, Vorschaubilder liegen zusaetzlich auf dem Volume
                    if (!thumbs.Contains(id)) bytes += fi.Length;
                    // Nur was am Ziel vollstaendig liegt (gleiche Groesse), fertig verarbeitet ist und kein Vorschaubild
                    if (safe == null || !safe.TryGetValue(id, out var atTarget) || atTarget != fi.Length || thumbs.Contains(id) || busy.Contains(id)) continue;
                    candidates.Add((blobs, id, fi.Length, fi.LastAccessTimeUtc > fi.LastWriteTimeUtc ? fi.LastAccessTimeUtc : fi.LastWriteTimeUtc));
                }
            }
            foreach (var c in candidates.OrderBy(c => c.Used))
            {
                if (bytes + incoming <= limit) break;
                try { c.Blobs.Delete(c.Id); bytes -= c.Size; } catch (IOException) { }
            }
            Interlocked.Exchange(ref _cacheBytes, bytes);
        }
    }
    private long _fetched;
    /// <summary>Nur fuer Tests: statt des S3-Speichers aus den Einstellungen.</summary>
    internal IBlobRemote? RemoteOverride;

    private IBlobRemote Remote()
    {
        var s = config.Current;
        var key = $"{s.StorageTarget}|{s.S3Endpoint}|{s.S3Region}|{s.S3Bucket}|{s.S3AccessKey}|{s.S3SecretKey}|{s.StorageWebDavUrl}|{s.StorageWebDavUser}|{s.StorageWebDavPassword}|{s.StorageFolder}";
        lock (_fetching)
        {
            if (_fetchRemote == null || _fetchConfig != key) { _fetchRemote?.Dispose(); _fetchRemote = RemoteOf(config); _fetchConfig = key; }
            return _fetchRemote;
        }
    }

    /// <summary>Im naechsten Durchgang fehlende Inhalte aus S3 holen (auch wenn die Kopie gerade aus ist).</summary>
    public void RequestRestore()
    {
        _restoreWanted = true;
        _state = _state with { Restore = new RestoreState(true, null, 0, 0, 0, 0, null) };
        Kick();
    }

    /// <param name="secret">Nur bei S3: der geheime Schluessel.</param>
    public static bool Configured(ServerSettings s, string? secret) => s.StorageTarget switch
    {
        "webdav" => !string.IsNullOrWhiteSpace(s.StorageWebDavUrl),
        "folder" => !string.IsNullOrWhiteSpace(s.StorageFolder),
        _ => !string.IsNullOrWhiteSpace(s.S3Endpoint) && !string.IsNullOrWhiteSpace(s.S3Bucket) && !string.IsNullOrWhiteSpace(s.S3AccessKey) && !string.IsNullOrEmpty(secret),
    };

    /// <summary>Das eingestellte Speicherziel: S3, WebDAV oder ein Ordner.</summary>
    public static IBlobRemote RemoteOf(ServerConfig config)
    {
        var s = config.Current;
        return RemoteOf(s.StorageTarget, s.S3Endpoint, s.S3Region, s.S3Bucket, s.S3AccessKey, config.S3SecretKey(), s.StorageWebDavUrl, s.StorageWebDavUser, config.StorageWebDavPassword(), s.StorageFolder);
    }

    /// <summary>Ein Speicherziel aus einzelnen Angaben (etwa noch nicht gespeicherten, zum Pruefen).</summary>
    public static IBlobRemote RemoteOf(string? target, string? endpoint, string? region, string? bucket, string? accessKey, string? secret,
        string? webDavUrl, string? webDavUser, string? webDavPassword, string? folder) => target switch
    {
        "webdav" => new DmOffice.Storage.DriverRemote(DmOffice.Storage.RemoteDrivers.Open(webDavUrl!.Trim(), webDavUser, webDavPassword)),
        "folder" => new DmOffice.Storage.DriverRemote(new DmOffice.Storage.FolderDriver(folder!.Trim())),
        _ => S3Remote.Create(endpoint!.Trim(), region ?? "", bucket!.Trim(), accessKey!.Trim(), secret!),
    };

    /// <summary>Wo der Storage Extender liegt (Art, Adresse, Bucket, Ordner, Praefix) - ohne Zugangsdaten.</summary>
    public static string LocationOf(ServerSettings s) =>
        $"{s.StorageTarget ?? "s3"}|{s.S3Endpoint}|{s.S3Bucket}|{s.StorageWebDavUrl}|{s.StorageFolder}|{Prefix(s.S3Prefix)}";

    /// <summary>Kennung dieses Servers - bleibt im Datenverzeichnis, kommt nicht in die Sicherung: ein daraus aufgesetzter Server ist ein anderer.</summary>
    public const string ServerIdFile = "server.id";
    public static string ServerId(DataPaths paths)
    {
        var f = Path.Combine(paths.Root, ServerIdFile);
        try { if (File.Exists(f) && File.ReadAllText(f).Trim() is { Length: 32 } id) return id; } catch (IOException) { }
        var made = Guid.NewGuid().ToString("N");
        File.WriteAllText(f, made);
        return made;
    }

    public const string ServersFolder = "dmoffice-servers/";

    /// <summary>
    /// Am Ziel vermerken, dass dieser Server es benutzt, und nachsehen, ob innerhalb der Frist auch ein anderer dmOffice-Server
    /// dort war (etwa ein Testserver, aus einer Sicherung aufgesetzt). Dessen letzter Zeitpunkt, sonst null. Solange das so
    /// ist, loescht keiner am Ziel etwas: was dem einen fehlt, kann dem anderen gehoeren.
    /// </summary>
    public static async Task<DateTime?> OtherServerAsync(IBlobRemote remote, string? prefix, string self, TimeSpan within, CancellationToken ct)
    {
        var folder = Prefix(prefix) + ServersFolder;
        var file = Path.GetTempFileName();
        try { File.WriteAllText(file, DateTime.UtcNow.ToString("o")); await remote.UploadAsync(file, folder + self, ct); }
        finally { File.Delete(file); }
        DateTime? latest = null;
        foreach (var (key, size) in await remote.ListSizesAsync(folder, ct))
        {
            if (key.EndsWith("/" + self, StringComparison.Ordinal) || size is <= 0 or > 100) continue;
            var text = System.Text.Encoding.UTF8.GetString(await remote.ReadRangeAsync(key, 0, (int)size, ct));
            if (DateTime.TryParse(text, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.RoundtripKind, out var at)
                && DateTime.UtcNow - at.ToUniversalTime() < within && (latest == null || at.ToUniversalTime() > latest)) latest = at.ToUniversalTime();
        }
        return latest;
    }

    /// <summary>
    /// Vermerke anderer Server am Ziel entfernen - wenn der „andere“ dieser Server vor einem Umzug war (neues Datenverzeichnis,
    /// neue Kennung). Nur auf ausdrücklichen Wunsch des Admins; danach räumt der Abgleich wieder auf. Gibt die Zahl zurück.
    /// </summary>
    public async Task<int> ForgetOthersAsync(CancellationToken ct)
    {
        using var remote = RemoteOf(config);
        var folder = Prefix(config.Current.S3Prefix) + ServersFolder;
        var self = ServerId(paths);
        int n = 0;
        foreach (var (key, _) in await remote.ListSizesAsync(folder, ct))
            if (!key.EndsWith("/" + self, StringComparison.Ordinal)) { await remote.DeleteAsync(key, ct); n++; }
        _state = _state with { OtherServer = null };
        Kick();
        return n;
    }

    /// <summary>
    /// Wie viele der Dateiinhalte, die nur am Ziel liegen, unter anderen Angaben (neue Adresse, neue Zugangsdaten) NICHT zu
    /// finden sind - 0: der Wechsel verliert nichts.
    /// </summary>
    /// <param name="closed">Hier hinein kommen wie bei <see cref="NotHome(ICollection{ClosedAccount}?)"/> die Konten, bei denen sich das nicht feststellen lässt.</param>
    public async Task<long> MissingAtAsync(IBlobRemote remote, string? prefix, CancellationToken ct, ICollection<ClosedAccount>? closed = null)
    {
        long missing = 0;
        foreach (var space in spaces.Owners(closed))
        {
            var db = space.Db;
            HashSet<string> away;
            try
            {
                var here = db.Blobs.List().Select(b => b.Id).ToHashSet(StringComparer.Ordinal);
                away = Referenced(db).Where(id => !here.Contains(id)).ToHashSet(StringComparer.Ordinal);
                // Schon bisher nirgends mehr vorhandene Originale kann ein Wechsel nicht verlieren
                if (away.Count > 0) away.ExceptWith(Dms.DmsImport.LostOriginals(db));
            }
            catch (SqliteException) when (closed != null) { closed.Add(NameOf(space)); continue; }
            if (away.Count == 0) continue;
            var userPrefix = Prefix(prefix) + space.User.Id + "/";
            var there = await remote.ListAsync(userPrefix, ct);
            missing += away.Count(id => !there.Contains(userPrefix + id[..2] + "/" + id));
        }
        return missing;
    }

    private (DateTime At, long Count, long Bytes) _notHome;
    /// <summary><see cref="NotHome"/> fuer die Anzeige - hoechstens alle 30 Sekunden neu gezaehlt.</summary>
    public (long Count, long Bytes) NotHomeRecent()
    {
        var n = _notHome;
        if (DateTime.UtcNow - n.At > TimeSpan.FromSeconds(30)) { var (c, b) = NotHome([]); _notHome = n = (DateTime.UtcNow, c, b); }
        return (n.Count, n.Bytes);
    }

    /// <summary>Speicherziel pruefen: schreiben, lesen, loeschen.</summary>
    public static async Task ProbeAsync(IBlobRemote remote, string? prefix, CancellationToken ct)
    {
        var folder = Prefix(prefix) + "dmoffice-probe";
        var key = folder + "/" + Guid.NewGuid().ToString("N");
        var file = Path.GetTempFileName();
        try
        {
            File.WriteAllText(file, "dmOffice");
            await remote.UploadAsync(file, key, ct);
            if (System.Text.Encoding.UTF8.GetString(await remote.ReadRangeAsync(key, 0, 8, ct)) != "dmOffice") throw new InvalidOperationException("Gelesen wurde etwas anderes als geschrieben.");
            await remote.DeleteAsync(key, ct);
            try { await remote.DeleteAsync(folder, ct); } catch (Exception e) when (e is not OperationCanceledException) { }
        }
        finally { File.Delete(file); }
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(30), ct); } catch (OperationCanceledException) { return; }
        // Gerade aus einer S3-Sicherung wiederhergestellt: die Dateiinhalte fehlen noch alle
        var flag = Path.Combine(paths.Root, RestoreFlag);
        // Eingeschaltet entscheidet der erste Abgleich: Passt alles in die Grenzen, holt er alles zurueck
        if (File.Exists(flag)) { File.Delete(flag); if (!config.Current.S3Mirror) RequestRestore(); }
        while (!ct.IsCancellationRequested)
        {
            // Auch ausgeschaltet: Lässt sich eine Datenbank wieder öffnen, kommen ihre Dateien vom damaligen Ort
            try { await HeldAsync(ct, Every); }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
            catch (Exception e) { log.LogWarning("Dateien vom früheren Storage Extender holen: {Error}", S3Remote.Describe(e)); }
            if (Configured(config.Current, config.S3SecretKey()) && (config.Current.S3Mirror || _restoreWanted))
            {
                // Ziel nicht erreichbar (z. B. USB-Platte nicht eingehaengt): melden und spaeter wieder versuchen - nie den Server beenden
                try
                {
                    using var remote = RemoteOf(config);
                    if (_restoreWanted) { _restoreWanted = false; await RestoreAsync(remote, ct); }
                    // Nach einer Wiederherstellung: was nach dem Core-Backup ans Ziel kam, als Datei retten statt wegzuraeumen
                    if (Directory.Exists(Path.Combine(paths.Root, KnownFolder))) await RescueAsync(remote, ct);
                    if (config.Current.S3Mirror) await PassAsync(remote, ct);
                    if (_restoreWanted) continue;   // Abgleich hat fuer „Fehlendes holen“ Platz gemacht
                    if (config.Current.S3Mirror) await PrefillAsync(remote, Every, ct);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
                catch (Exception e)
                {
                    log.LogWarning("Storage Extender: {Error}", e.Message);
                    _state = _state with { Running = false, LastError = "Storage Extender nicht erreichbar: " + e.Message };
                }
            }
            else if (_restoreWanted) { _restoreWanted = false; _state = _state with { Restore = new RestoreState(false, DateTime.UtcNow, 0, 0, 0, 0, "Der S3-Speicher ist nicht eingerichtet.") }; }
            try { await _kick.WaitAsync(Every, ct); } catch (OperationCanceledException) { return; }
        }
    }

    /// <summary>Ein Durchgang ueber alle Benutzer: fehlende Blobs hochladen, lange Verschwundenes loeschen.</summary>
    public async Task PassAsync(IBlobRemote remote, CancellationToken ct)
    {
        // Wer vor diesem Durchgang gewartet hat (Core-Backup), ist danach dran - auch wenn er vorzeitig endet
        List<TaskCompletionSource> waiting;
        lock (_passWaiters) { waiting = _passWaiters.ToList(); _passWaiters.Clear(); }
        try { await PassCoreAsync(remote, ct); }
        finally { foreach (var w in waiting) w.TrySetResult(); }
    }

    /// <summary>Was ein Benutzer beim Abgleich hat: Ziel (Schluessel und Groesse), lokal, gebraucht, Vorschaubilder, Unverarbeitetes.</summary>
    private sealed record UserPass(UserSpace Space, BlobStore Blobs, string Prefix, Dictionary<string, long> Sizes, HashSet<string> Here, HashSet<string> Needed,
        HashSet<string> Thumbs, Dictionary<string, (string Reason, string? Ext)> Why);

    /// <summary>Ein lokaler Inhalt beim Abgleich - Copy: liegt vollstaendig (gleiche Groesse) auch am Ziel.</summary>
    private sealed class LocalBlob(UserPass user, string id, long size, DateTime used, bool thumb, bool busy)
    {
        public UserPass User { get; } = user;
        public string Id { get; } = id;
        public long Size { get; } = size;
        public DateTime Used { get; } = used;
        public bool Thumb { get; } = thumb;
        public bool Busy { get; } = busy;
        public bool Copy { get; set; }
        public bool Evicted { get; set; }
        public string Key => User.Prefix + Id[..2] + "/" + Id;
    }

    /// <summary>Belegung des Storage Extender: strict (Oberflaeche „Minimal“: Kopien von Dateien, die wieder hier liegen, sofort entfernen, kein Vorrat),
    /// min (Oberflaeche „Sparsam“: dieselben Kopien erst nach der Frist entfernen), opt (moeglichst wenig uebertragen), max (spiegeln, solange Platz ist).</summary>
    public const string UsageStrict = "strict", UsageMin = "min", UsageOpt = "opt", UsageMax = "max";
    /// <summary>Die wirksame Belegung - ohne den Schalter extenderusage wie bis 2.0: alles wird uebertragen.</summary>
    public static string UsageOf(ServerSettings s) =>
        !Features.On(Features.ExtenderUsage) ? UsageMax : s.S3Usage is UsageStrict or UsageMin or UsageOpt ? s.S3Usage : UsageMax;
    /// <summary>Speicherbegrenzung des Storage Extender in Bytes - long.MaxValue: unbegrenzt.</summary>
    public static long SizeLimit(ServerSettings s) =>
        Features.On(Features.ExtenderUsage) && s.S3SizeGb is double gb && gb > 0 ? (long)(gb * GB) : long.MaxValue;
    /// <summary>Vorrat bei Optimal und Minimal: Ist der lokale Speicherpool zu mehr als 90 % belegt, haben Dateien im Umfang von 10 % eine Kopie.</summary>
    internal const double ReserveShare = 0.1;
    /// <summary>Kopien, die bei Minimal entfallen, liegen hier mit dem Zeitpunkt, seit dem sie ueberzaehlig sind.</summary>
    public const string SurplusFile = ".s3-surplus.json";

    private async Task PassCoreAsync(IBlobRemote remote, CancellationToken ct)
    {
        var s = config.Current;
        var prefix = Prefix(s.S3Prefix);
        long local = 0, mirrored = 0, uploaded = 0, deleted = 0, pending = 0;
        string? error = null;
        // Fortschritt fuer die Aktivitaet: vorab zaehlen, wie viele Inhalte zu pruefen sind; Local/Mirrored zeigen waehrend des
        // Durchgangs „so viele von so vielen am Ziel“ (danach wie bisher das Ergebnis)
        long total = 0;
        try { foreach (var sp in spaces.Owners()) total += sp.Db.Blobs.List().Count(); } catch (IOException) { }
        _state = _state with { Running = true, Local = total, Mirrored = 0, Uploaded = 0 };
        var caching = CacheMode(s);
        // Wird der Storage Extender waehrend des Durchgangs ausgeschaltet, hoert er sofort auf (nicht erst nach dem ganzen Bestand)
        var wasOn = s.S3Mirror;
        var missingHere = false;
        var where = LocationOf(s);
        if (_inS3Where != where) { _inS3.Clear(); _inS3Where = where; }
        DateTime? other = null;
        var usage = UsageOf(s);
        var cap = SizeLimit(s);
        var hold = S3Backup.HoldDeletes(s, paths, DateTime.UtcNow);
        long usedRemote = 0, toRemove = 0;
        var full = false;
        void Check()
        {
            ct.ThrowIfCancellationRequested();
            // „Fehlendes holen“ angefordert: der Abgleich macht Platz und setzt danach fort
            if (_restoreWanted) throw new RestoreFirst();
            if (wasOn && !config.Current.S3Mirror) throw new SwitchedOff();
        }
        bool Room(long size) => cap == long.MaxValue || usedRemote + size <= cap;
        async Task<bool> Upload(LocalBlob c)
        {
            Check();
            var path = c.User.Blobs.PathOf(c.Id);
            try
            {
                await remote.UploadAsync(path, c.Key, ct);
                c.User.Sizes[c.Key] = c.Size; usedRemote += c.Size; c.Copy = true; uploaded++; mirrored++;
                _state = _state with { Uploaded = uploaded, Mirrored = mirrored };
                return true;
            }
            // Gerade geloescht (der Bestand wurde am Anfang gelesen): kein Fehler - S3 meldet das als ArgumentException, nicht als FileNotFoundException
            catch (Exception e) when (e is not OperationCanceledException && !File.Exists(path)) { return false; }
            catch (Exception e) when (e is not OperationCanceledException) { pending++; error ??= S3Remote.Describe(e); return false; }
        }
        // Kopie eines Inhalts entfernen, der hier liegt - die Datei bleibt lokal
        async Task<bool> DropCopy(LocalBlob c)
        {
            try
            {
                await remote.DeleteAsync(c.Key, ct);
                if (c.User.Sizes.Remove(c.Key, out var was)) usedRemote -= was;
                c.Copy = false; mirrored--; deleted++;
                return true;
            }
            catch (Exception e) when (e is not OperationCanceledException) { error ??= S3Remote.Describe(e); return false; }
        }
        try
        {
            other = await OtherServerAsync(remote, s.S3Prefix, ServerId(paths), KeepDeleted(s), ct);
            if (other != null) log.LogWarning("Storage Extender: am selben Ziel arbeitet auch ein anderer dmOffice-Server (zuletzt {At:u}) - dort wird nichts gelöscht", other);
            // 1. Bestand lesen: am Ziel, lokal, gebraucht; lange Verschwundenes am Ziel nach der Frist loeschen
            var users = new List<UserPass>();
            var closed = new List<ClosedAccount>();
            foreach (var space in spaces.Owners(closed))
            {
                Check();
                var blobs = space.Db.Blobs;
                var userPrefix = prefix + space.User.Id + "/";
                var sizes = (await remote.ListSizesAsync(userPrefix, ct)).ToDictionary(x => x.Key, x => x.Size, StringComparer.Ordinal);
                var here = blobs.List().Select(b => b.Id).ToHashSet(StringComparer.Ordinal);
                // Gebraucht ist, worauf die Datenbank zeigt - auch was hier gerade fehlt
                var needed = Referenced(space.Db);
                local += here.Count;
                var there = sizes.Keys.ToHashSet(StringComparer.Ordinal);
                var thereIds = there.Select(k => k[(k.LastIndexOf('/') + 1)..]).ToHashSet(StringComparer.Ordinal);
                // Liegen Dateien des Kontos noch an einem früheren Ort, ist ein hier fehlendes Original nicht verloren
                if (!HeldAccounts.Has(s, space.User.Id)) Dms.DmsImport.MarkLost(space.Db, Dms.DmsImport.OnlyOriginals(space.Db).Where(id => !here.Contains(id) && !thereIds.Contains(id)));
                // Nach einer Wiederherstellung: Was sich noch nicht retten ließ, bleibt am Ziel; solange das Retten nicht durch ist, bleibt dort alles
                var rescuing = RescueOpen(paths, space.User.Id);
                var left = NotRescued(paths, space.User.Id) ?? [];
                var sweep = await SweepAsync(remote, blobs.Dir, GoneFile, there, here, left.Count == 0 ? needed : needed.Union(left).ToHashSet(StringComparer.Ordinal), KeepDeleted(s), other != null, hold || rescuing || HeldAccounts.Has(s, space.User.Id) || Dav.FileStore.BlobsHeld(space.Db), space.User.Login, log, ct);
                deleted += sweep.Deleted;
                error ??= sweep.Error;
                foreach (var k in sizes.Keys.Where(k => !there.Contains(k)).ToList()) sizes.Remove(k);
                users.Add(new UserPass(space, blobs, userPrefix, sizes, here, needed, Thumbs(space.Db), UnprocessedWhy(space.Db, space.Settings.TextIndex.Enabled)));
            }
            if (closed.Count > 0) error ??= Spaces.ClosedText(closed);
            usedRemote = users.Sum(u => u.Sizes.Values.Sum());
            var locals = new List<LocalBlob>();
            foreach (var u in users)
                foreach (var id in u.Here)
                {
                    var fi = new FileInfo(u.Blobs.PathOf(id));
                    if (!fi.Exists) continue;
                    var c = new LocalBlob(u, id, fi.Length, fi.LastAccessTimeUtc > fi.LastWriteTimeUtc ? fi.LastAccessTimeUtc : fi.LastWriteTimeUtc, u.Thumbs.Contains(id), u.Why.ContainsKey(id));
                    // Nur was am Ziel vollstaendig liegt (gleiche Groesse) - ein halb geschriebenes Objekt zaehlt nicht
                    c.Copy = u.Sizes.TryGetValue(c.Key, out var atTarget) && atTarget == c.Size;
                    locals.Add(c);
                }
            mirrored = locals.Count(c => c.Copy);
            _state = _state with { Mirrored = mirrored };
            // Bereinigen kommt nur fuer fertig Verarbeitetes in Frage, nie fuer Vorschaubilder; die am laengsten nicht verwendeten zuerst
            var movable = locals.Where(c => !c.Thumb && !c.Busy).OrderBy(c => c.Used).ToList();
            // Der lokale Speicherpool zaehlt nur Dateien, Vorschaubilder liegen zusaetzlich auf dem Volume
            long cacheBytes = locals.Where(c => !c.Thumb).Sum(c => c.Size);

            // 2. Bei Maximal zuerst spiegeln, solange am Ziel Platz ist (nie eine Kopie gegen eine andere tauschen)
            if (usage == UsageMax)
                foreach (var c in locals.Where(c => !c.Copy).OrderBy(c => c.Used))
                    if (Room(c.Size)) await Upload(c);
                    else full = true;

            // 3. Ueber dem Zielwert: in Ruhe die am laengsten nicht verwendeten Inhalte hier loeschen - was noch keine Kopie hat,
            // vorher uebertragen; fehlt dafuer am Ziel Platz, weicht die Kopie der zuletzt verwendeten Datei, die hier liegt
            long limit = long.MaxValue, evicted = 0;
            if (caching)
            {
                limit = Target(s);
                // Reserve unterschritten: auch unter die Zielgroesse bereinigen
                var deficit = -Headroom();
                if (deficit > 0) limit = Math.Max(0, Math.Min(limit, cacheBytes - deficit));
                for (var i = 0; i < movable.Count && cacheBytes > limit; i++)
                {
                    var c = movable[i];
                    if (!c.Copy)
                    {
                        for (var j = movable.Count - 1; j > i && !Room(c.Size); j--)
                            if (movable[j] is { Copy: true, Evicted: false } hot) await DropCopy(hot);
                        if (!Room(c.Size)) { full = true; break; }
                        if (!await Upload(c)) continue;
                    }
                    try { lock (_evictLock) c.User.Blobs.Delete(c.Id); c.Evicted = true; cacheBytes -= c.Size; evicted++; }
                    catch (IOException) { }   // gerade geoeffnet - beim naechsten Mal
                }
            }

            // 4. Vorrat bei Optimal und Minimal: Ist der lokale Speicherpool fast voll, haben die am laengsten nicht verwendeten Dateien
            // schon eine Kopie - so muss beim Bereinigen nichts unter Zeitdruck uebertragen werden. Vorhandene Kopien zaehlen zuerst.
            var keep = new HashSet<LocalBlob>();
            var pool = Math.Min(Target(s), Headroom() is var room && room == long.MaxValue ? long.MaxValue : cacheBytes + Math.Max(0, room));
            if (caching && usage is not (UsageMax or UsageStrict) && pool != long.MaxValue && cacheBytes > pool * (1 - ReserveShare))
            {
                var want = (long)(pool * ReserveShare);
                long have = 0;
                foreach (var c in movable.Where(c => !c.Evicted && c.Copy))
                {
                    if (have >= want) break;
                    keep.Add(c); have += c.Size;
                }
                foreach (var c in movable.Where(c => !c.Evicted && !c.Copy))
                {
                    if (have >= want) break;
                    if (!Room(c.Size)) { full = true; break; }
                    if (await Upload(c)) { keep.Add(c); have += c.Size; }
                }
            }

            // 5. Speicherbegrenzung ueberschritten (verkleinert): Kopien von Dateien, die hier liegen, entfernen - die zuletzt verwendeten zuerst,
            // den Vorrat zuletzt. Was nur am Ziel liegt, bleibt; reicht das nicht, bleibt es ueber der Begrenzung (Anzeige).
            if (cap != long.MaxValue && usedRemote > cap)
                foreach (var c in locals.Where(c => c.Copy && !c.Evicted).OrderBy(c => keep.Contains(c)).ThenByDescending(c => c.Used))
                {
                    if (usedRemote <= cap) break;
                    await DropCopy(c);
                }

            // 6. Sparsam (min): Kopien von Dateien, die (wieder) hier liegen und nicht zum Vorrat gehoeren, nach der Frist entfernen;
            //    Minimal (strict): sofort - wer den Storage Extender leeren will, muss nicht warten (Aufbewahrung: Papierkorb und Versionen)
            foreach (var u in users)
            {
                var surplus = Gone.Load(u.Blobs.Dir, SurplusFile);
                var now = usage is UsageMin or UsageStrict && other == null
                    ? locals.Where(c => c.User == u && c.Copy && !c.Evicted && !keep.Contains(c)).ToDictionary(c => c.Key)
                    : new Dictionary<string, LocalBlob>();
                foreach (var k in surplus.Keys.Where(k => !now.ContainsKey(k)).ToList()) surplus.Remove(k);
                foreach (var (k, c) in now)
                {
                    if (!surplus.TryGetValue(k, out var since)) { since = surplus[k] = DateTime.UtcNow; if (usage != UsageStrict) { toRemove += c.Size; continue; } }
                    if (hold || (usage != UsageStrict && DateTime.UtcNow - since < DeleteAfter)) { toRemove += c.Size; continue; }
                    if (await DropCopy(c)) surplus.Remove(k); else toRemove += c.Size;
                }
                Gone.Save(u.Blobs.Dir, SurplusFile, surplus);
                // Was lokal geloescht wurde und am Ziel nach der Frist entfernt wird
                foreach (var k in Gone.Load(u.Blobs.Dir, GoneFile).Keys)
                    if (u.Sizes.TryGetValue(k, out var size)) toRemove += size;
                _inS3[u.Space.User.Id] = u.Sizes.ToDictionary(x => x.Key[(x.Key.LastIndexOf('/') + 1)..], x => x.Value, StringComparer.Ordinal);
            }

            // 7. Anzeige: Dateien (ohne Vorschaubilder) nur hier, an beiden Orten, nur am Ziel
            long remoteOnly = 0, remoteBytes = 0, awayBytes = 0, both = 0, bothBytes = 0, pendingCount = 0, pendingBytes = 0, waiting = 0, fixedBytes = 0, thumbBytes = 0;
            var busyParts = new Dictionary<(string Reason, string? Ext), (long Count, long Bytes)>();
            foreach (var u in users)
            {
                var stillHere = locals.Where(c => c.User == u && !c.Evicted).Select(c => c.Id).ToHashSet(StringComparer.Ordinal);
                foreach (var id in u.Needed)
                    if (!stillHere.Contains(id) && u.Sizes.TryGetValue(u.Prefix + id[..2] + "/" + id, out var away))
                    {
                        // Fehlt hier etwas, das am Ziel liegt (verdraengt, Plattenfehler, nach einer Wiederherstellung): siehe unten, ob es zurueckkommt
                        missingHere = true; awayBytes += away;
                        if (!u.Thumbs.Contains(id)) { remoteOnly++; remoteBytes += away; }
                    }
            }
            foreach (var c in locals.Where(c => !c.Evicted))
            {
                if (c.Thumb) { thumbBytes += c.Size; continue; }
                if (c.Copy) { both++; bothBytes += c.Size; } else { pendingCount++; pendingBytes += c.Size; }
                if (c.User.Why.TryGetValue(c.Id, out var cause))
                {
                    fixedBytes += c.Size; waiting += c.Size;
                    busyParts.TryGetValue(cause, out var part);
                    busyParts[cause] = (part.Count + 1, part.Bytes + c.Size);
                }
            }
            if (caching)
            {
                Interlocked.Exchange(ref _cacheBytes, cacheBytes);
                // Passt alles in die Grenzen, liegt alles auch hier: von selbst zurueckholen. Sonst bleibt es beim Nachladen beim Oeffnen.
                if (missingHere && !Fits(cacheBytes, awayBytes, Target(config.Current), Headroom())) missingHere = false;
                _state = _state with { Cache = new CacheState(cacheBytes, limit, evicted, Interlocked.Read(ref _fetched), remoteOnly, Interlocked.Read(ref _streamed), Headroom() is var r2 && r2 == long.MaxValue ? long.MaxValue : cacheBytes + Math.Max(0, r2), waiting, both, bothBytes, remoteBytes, fixedBytes, pendingCount, pendingBytes,
                    thumbBytes, busyParts.Select(x => new BusyPart(x.Key.Reason, x.Key.Ext, x.Value.Count, x.Value.Bytes)).OrderByDescending(x => x.Bytes).Take(12).ToList(),
                    usage, cap, usedRemote, toRemove, full) };
            }
            else _state = _state with { Cache = null };
        }
        catch (OperationCanceledException) { _state = _state with { Running = false }; throw; }
        catch (RestoreFirst) { _state = _state with { Running = false }; return; }
        catch (SwitchedOff) { _state = _state with { Running = false }; log.LogInformation("Storage Extender ausgeschaltet - Abgleich angehalten"); return; }
        catch (Exception e) { error = S3Remote.Describe(e); }
        if (error != null) log.LogWarning("S3-Kopie: {Error}", error);
        if (full) log.LogWarning("Storage Extender: die Speicherbegrenzung ist erreicht");
        if (missingHere && !_restoreWanted && _state.Restore is not { Running: true }) { log.LogWarning("Storage Extender: hier fehlen Dateiinhalte - werden vom Ziel zurückgeholt"); RequestRestore(); }
        _state = new State(false, DateTime.UtcNow, error, local, mirrored, uploaded, deleted, pending, _state.Restore, _state.Cache, other, Headroom() < 0);
        if (_state.LowSpace) log.LogWarning("Storage Extender: der frei zu lassende Speicherplatz ist erreicht – lokal sind nur noch {Free} frei", FreeHere());
    }

    public const string GoneFile = ".s3-gone.json";

    /// <summary>Passt, was hier liegt, samt dem, was nur am Ziel liegt, in die Begrenzung und in den Platz bis zur Reserve?</summary>
    internal static bool Fits(long here, long away, long target, long headroom) =>
        away <= target - Math.Min(here, target) && (headroom == long.MaxValue || away <= Math.Max(0, headroom));

    /// <summary>
    /// Am Ziel aufraeumen, was hier verschwunden ist: Zeitpunkt merken, nach der Frist loeschen. Fehlt mehr als die Haelfte, stimmt
    /// eher mit dem Datenverzeichnis etwas nicht (nicht eingehaengt, halb zurueckgespielt): nichts vormerken. Arbeitet ein anderer
    /// Server am selben Ziel: ebenso. Scheitert das Core-Backup oder ist es ueberfaellig (hold): vormerken, aber nicht loeschen.
    /// </summary>
    internal static async Task<(long Deleted, string? Error)> SweepAsync(IBlobRemote remote, string dir, string goneFile, HashSet<string> there, HashSet<string> here,
        HashSet<string> needed, TimeSpan keep, bool other, bool hold, string login, ILogger log, CancellationToken ct)
    {
        long deleted = 0;
        string? error = null;
        var gone = Gone.Load(dir, goneFile);
        var missing = there.Where(k => k[(k.LastIndexOf('/') + 1)..] is var id && !here.Contains(id) && !needed.Contains(id)).ToHashSet(StringComparer.Ordinal);
        if (missing.Count > 0 && missing.Count * 2 > there.Count)
        {
            log.LogWarning("Backup-Ziel {User}: {Missing} von {There} Inhalten fehlen lokal - lösche dort vorsichtshalber nichts", login, missing.Count, there.Count);
            missing.Clear();
        }
        if (other) missing.Clear();
        foreach (var k in gone.Keys.Where(k => !missing.Contains(k)).ToList()) gone.Remove(k);
        foreach (var k in missing)
        {
            if (!gone.TryGetValue(k, out var since)) { gone[k] = DateTime.UtcNow; continue; }
            if (hold || DateTime.UtcNow - since < keep) continue;
            try { await remote.DeleteAsync(k, ct); gone.Remove(k); there.Remove(k); deleted++; }
            catch (Exception e) when (e is not OperationCanceledException) { error ??= S3Remote.Describe(e); }
        }
        Gone.Save(dir, goneFile, gone);
        return (deleted, error);
    }

    /// <summary>Groesse und freier Platz des Ziels - nur bei einem Ordner bekannt, S3 und WebDAV melden das nicht verlaesslich.</summary>
    public (long Total, long Free)? TargetSpace()
    {
        var s = config.Current;
        if (s.StorageTarget != "folder" || string.IsNullOrWhiteSpace(s.StorageFolder)) return null;
        var (total, free) = VolumeOf(s.StorageFolder);
        return total > 0 ? (total, free) : null;
    }

    /// <summary>Belegt am Storage Extender beim letzten Abgleich: Anzahl und Bytes.</summary>
    public (long Count, long Bytes) AtTargetTotal() =>
        (_inS3.Values.Sum(d => (long)d.Count), _inS3.Values.Sum(d => d.Values.Sum()));

    /// <summary>
    /// Was die Datenbanken kennen, lokal aber fehlt (Plattenschaden, halb zurueckgespielte Sicherung), aus S3 holen.
    /// Jeder Inhalt wird vor dem Ablegen ganz entschluesselt und so geprueft.
    /// </summary>
    public async Task RestoreAsync(IBlobRemote remote, CancellationToken ct)
    {
        var prefix = Prefix(config.Current.S3Prefix);
        long missing = 0, restored = 0, notThere = 0, failed = 0;
        string? error = null;
        var full = false;
        void Show(bool running) => _state = _state with { Restore = new RestoreState(running, running ? null : DateTime.UtcNow, missing, restored, notThere, failed, error) };
        Show(true);
        try
        {
            var closed = new List<ClosedAccount>();
            foreach (var space in spaces.Owners(closed))
            {
                if (full) break;
                ct.ThrowIfCancellationRequested();
                var blobs = space.Db.Blobs;
                var wanted = Referenced(space.Db).Where(id => !blobs.Exists(id)).ToList();
                if (wanted.Count == 0) continue;
                var userPrefix = prefix + space.User.Id + "/";
                var there = (await remote.ListSizesAsync(userPrefix, ct)).ToDictionary(x => x.Key, x => x.Size, StringComparer.Ordinal);
                // Als verloren vermerkte Originale: liegt doch eines am Ziel, kommt es mit - sonst fehlt nichts Neues
                var lost = Dms.DmsImport.LostOriginals(space.Db);
                wanted.RemoveAll(id => lost.Contains(id) && !there.ContainsKey(userPrefix + id[..2] + "/" + id));
                missing += wanted.Count;
                foreach (var id in wanted)
                {
                    ct.ThrowIfCancellationRequested();
                    var key = userPrefix + id[..2] + "/" + id;
                    if (!there.TryGetValue(key, out var size)) { notThere++; continue; }
                    // Liefe die Platte voll, koennten die Datenbanken nicht mehr schreiben - lieber anhalten, beim naechsten Abgleich geht es weiter
                    if (Headroom() < size) { error = "Auf dem lokalen Speichervolumen ist nur noch der frei zu lassende Speicherplatz verfügbar – das Zurückholen ist angehalten und geht weiter, sobald wieder Platz ist."; full = true; break; }
                    var raw = blobs.RawTemp();
                    try { await remote.DownloadAsync(key, raw, ct); blobs.Adopt(id, raw); restored++; }
                    catch (Exception e) when (e is not OperationCanceledException)
                    {
                        failed++;
                        error ??= (space.Db.Query("SELECT path FROM files WHERE blob = $b", r => r.GetString(0), ("$b", id)).FirstOrDefault() is { } file ? $"{space.User.Login}: {file}: " : "") + S3Remote.Describe(e);
                        if (File.Exists(raw)) File.Delete(raw);
                    }
                    if ((restored + failed) % 20 == 0) Show(true);
                }
            }
            if (closed.Count > 0) error ??= Spaces.ClosedText(closed);
        }
        catch (OperationCanceledException) { Show(false); throw; }
        catch (Exception e) { error = S3Remote.Describe(e); }
        if (error != null) log.LogWarning("Aus dem Storage Extender holen: {Error}", error);
        Show(false);
    }

    /// <summary>
    /// Bleibt unter den Grenzen Platz, die neuesten Dateien vom Ziel holen. Passt eine nicht mehr, kommt die naechste, die noch passt.
    /// Fuellt nur bis zur Grenze, loest also nie ein Bereinigen aus. Nach der Zeit hoert es auf, der naechste Durchgang setzt fort.
    /// </summary>
    public sealed record PrefillState(bool Running, long Done, long Total);
    /// <summary>Stand des Auffuellens fuer die Aktivitaet - null: gerade nichts zu tun.</summary>
    public PrefillState? Prefill { get; private set; }

    internal async Task<int> PrefillAsync(IBlobRemote remote, TimeSpan budget, CancellationToken ct)
    {
        var s = config.Current;
        if (!s.S3Mirror || _inS3Where != LocationOf(s)) return 0;
        var wanted = new List<(UserSpace Space, string Id, long Size, string Modified)>();
        foreach (var space in spaces.Owners())
        {
            if (!_inS3.TryGetValue(space.User.Id, out var atTarget)) continue;
            foreach (var (id, modified) in space.Db.Query("SELECT blob, MAX(modified) FROM files WHERE is_dir = 0 AND blob IS NOT NULL GROUP BY blob", r => (r.GetString(0), r.GetString(1))))
                if (BlobStore.ValidId(id) && !space.Db.Blobs.Exists(id) && atTarget.TryGetValue(id, out var size))
                    wanted.Add((space, id, size, modified));
        }
        var prefix = Prefix(s.S3Prefix);
        var stop = DateTime.UtcNow + budget;
        var fetched = 0;
        // Vorab auswaehlen, was passt - so kann die Aktivitaet „x von y“ zeigen
        var left = Math.Min(Target(s) - Interlocked.Read(ref _cacheBytes), Headroom());
        var plan = new List<(UserSpace Space, string Id, long Size, string Modified)>();
        foreach (var x in wanted.OrderByDescending(x => x.Modified, StringComparer.Ordinal))
            if (x.Size <= left) { plan.Add(x); left -= x.Size; }
        if (plan.Count == 0) { Prefill = null; return 0; }
        Prefill = new PrefillState(true, 0, plan.Count);
        try
        {
        foreach (var x in plan)
        {
            ct.ThrowIfCancellationRequested();
            if (_restoreWanted || !config.Current.S3Mirror || DateTime.UtcNow > stop) break;
            var room = Math.Min(Target(config.Current) - Interlocked.Read(ref _cacheBytes), Headroom());
            if (x.Size > room) continue;
            var blobs = x.Space.Db.Blobs;
            var raw = blobs.RawTemp();
            try
            {
                await remote.DownloadAsync(prefix + x.Space.User.Id + "/" + x.Id[..2] + "/" + x.Id, raw, ct);
                blobs.Adopt(x.Id, raw);
                Interlocked.Add(ref _cacheBytes, x.Size);
                fetched++;
                Prefill = new PrefillState(true, fetched, plan.Count);
            }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning("Lokalen Speicherpool auffuellen: {Error}", S3Remote.Describe(e)); if (File.Exists(raw)) File.Delete(raw); }
        }
        }
        finally { Prefill = null; }
        // Die Anzeige auf den neuen Stand bringen
        if (fetched > 0) Kick();
        return fetched;
    }

    private sealed class RestoreFirst : Exception;
    private sealed class SwitchedOff : Exception;

    public static string Prefix(string? p)
    {
        var s = (p ?? "").Trim().Trim('/');
        return s.Length == 0 ? "" : s + "/";
    }

    /// <summary>Lokal verschwundene Blobs mit dem Zeitpunkt, seit dem sie fehlen - neben den Blobs, damit es Neustarts uebersteht.</summary>
    /// <summary>Im Core-Backup: welche Inhalte je Benutzer zu seinem Zeitpunkt am Ziel lagen (s3-known/&lt;Benutzer&gt;.json).</summary>
    public const string KnownFolder = "s3-known";
    /// <summary>Hierhin kommen gerettete Inhalte - ohne Namen und Ordner, die stehen nur in der Datenbank.</summary>
    public const string RescueFolder = "Nach Wiederherstellung gefunden";

    // ---------------- Konten, deren Datenbank sich nicht öffnen ließ (HeldAccounts) ----------------

    /// <summary>
    /// Welche dieser Konten beim Ausschalten oder Umstellen betroffen sind: eingeschaltet alle. Ausgeschaltet nur, wer dort noch etwas liegen
    /// hat und nicht schon vorgemerkt ist. Lässt sich das nicht nachsehen, gilt es als möglich - außer dort war er nachweislich nie
    /// eingeschaltet, beim ersten Einrichten fragt also niemand.
    /// </summary>
    /// <param name="dropsKey">Die Zugangsdaten werden gelöscht: Dann verliert auch ein vorgemerktes Konto den Weg dorthin.</param>
    public async Task<List<ClosedAccount>> AtRiskAsync(IEnumerable<ClosedAccount> closed, bool dropsKey, CancellationToken ct)
    {
        var s = config.Current;
        var all = closed.DistinctBy(c => c.Id).ToList();
        if (all.Count == 0 || FormerTargets.Snapshot("storage", s) is not { } at || !Configured(s, config.S3SecretKey())) return [];
        if (s.S3Mirror) return all;
        var unsure = s.StorageUsed != false;
        var risk = new List<ClosedAccount>();
        bool? reachable = null;
        foreach (var c in all)
        {
            if (s.HeldAccounts.Any(h => h.UserId == c.Id && HeldAccounts.SamePlace(h.At, at))) { if (dropsKey) risk.Add(c); continue; }
            var there = unsure;
            if (reachable != false)
                try
                {
                    using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    limit.CancelAfter(TimeSpan.FromSeconds(10));
                    var remote = RemoteOverride ?? Remote();
                    // Ein ganz leerer Ort ist eher nicht eingehängt, als dass dort nie etwas lag
                    reachable ??= (await remote.ListAsync(Prefix(s.S3Prefix), limit.Token)).Count > 0;
                    if (reachable == true) there = (await remote.ListAsync(Prefix(s.S3Prefix) + c.Id + "/", limit.Token)).Count > 0;
                }
                catch (Exception) when (!ct.IsCancellationRequested) { reachable = false; }
            if (there) risk.Add(c);
        }
        return risk;
    }

    /// <summary>Verbindungen zu früheren Orten - offen gehalten, weil daraus noch gelesen werden kann.</summary>
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, IBlobRemote> _heldRemotes = new();

    /// <summary>Der Ort, an dem die Dateien dieses Kontos liegen: mit den aktuellen Zugangsdaten, wenn es der eingestellte ist, sonst mit den damaligen. Null: ohne Zugangsdaten.</summary>
    private IBlobRemote? HeldRemote(ServerSettings s, HeldAccount h)
    {
        if (AtCurrent(s, h) && Configured(s, config.S3SecretKey())) return RemoteOverride ?? Remote();
        if (Login(h.At) == null) return null;
        return _heldRemotes.GetOrAdd(h.At.Id + "|" + h.At.WebDavPassword, _ => FormerRemote(h.At));
    }

    /// <summary>Tests: Verbindung zu einem früheren Ort.</summary>
    internal Func<FormerTarget, IBlobRemote>? FormerRemoteOverride;
    private IBlobRemote FormerRemote(FormerTarget f) => FormerRemoteOverride?.Invoke(f) ?? FormerTargets.Remote(config, f);

    /// <summary>
    /// Zu diesem Ort sind andere Zugangsdaten eingetragen: Auch die vorgemerkten Konten brauchen sie, sonst käme später niemand mehr an ihre
    /// Dateien. Nur wenn die neuen nicht funktionieren und die gemerkten schon, bleiben die gemerkten.
    /// </summary>
    public async Task RenewHeldAsync(FormerTarget? at)
    {
        if (at == null || Login(at) is not { } fresh) return;
        var works = new Dictionary<string, bool>(StringComparer.Ordinal);
        async Task<bool> Works(FormerTarget f, string login)
        {
            if (works.TryGetValue(login, out var known)) return known;
            try
            {
                using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                using var remote = FormerRemote(f);
                await remote.ListAsync(Prefix(f.Prefix), limit.Token);
                return works[login] = true;
            }
            catch (Exception) { return works[login] = false; }
        }
        var renew = new HashSet<string>(StringComparer.Ordinal);
        foreach (var h in config.Current.HeldAccounts.Where(h => HeldAccounts.SamePlace(h.At, at)))
        {
            var old = Login(h.At);
            if (old == fresh || (old != null && !await Works(at, fresh) && await Works(h.At, old))) continue;
            renew.Add(h.UserId);
        }
        if (renew.Count == 0) return;
        config.Update(s => { foreach (var h in s.HeldAccounts.Where(h => renew.Contains(h.UserId) && HeldAccounts.SamePlace(h.At, at))) h.At = at; });
    }

    /// <summary>Die Zugangsdaten als ein Text zum Vergleichen - null: es fehlen welche.</summary>
    private string? Login(FormerTarget f) => f.Target switch
    {
        "folder" => "",
        "webdav" => config.Unwrap(f.WebDavPassword) is var password && password == null && !string.IsNullOrWhiteSpace(f.WebDavUser) ? null : f.WebDavUser + "\n" + password,
        _ => config.Unwrap(f.Secret) is { } secret ? f.Region + "\n" + f.AccessKey + "\n" + secret : null,
    };

    private static bool AtCurrent(ServerSettings s, HeldAccount h) => FormerTargets.Snapshot("storage", s) is { } now && HeldAccounts.SamePlace(now, h.At);

    /// <summary>
    /// Lässt sich die Datenbank eines vorgemerkten Kontos wieder öffnen: seine Dateien vom damaligen Ort holen. Die Vormerkung fällt erst,
    /// wenn alles da ist und der Datenbank keine Einträge mehr fehlen können (oder das Konto gelöscht wurde); bis dahin wird dort nichts von ihm gelöscht.
    /// </summary>
    /// <param name="budget">Danach hört es auf und setzt im nächsten Durchgang fort: Der Abgleich mit dem heutigen Ziel soll nicht warten, bis alles geholt ist.</param>
    internal async Task HeldAsync(CancellationToken ct, TimeSpan? budget = null)
    {
        var stop = budget is { } b ? DateTime.UtcNow + b : DateTime.MaxValue;
        var held = config.Current.HeldAccounts;
        if (held.Count == 0) return;
        var open = new Dictionary<string, UserSpace>(StringComparer.Ordinal);
        foreach (var space in spaces.Owners()) open[space.User.Id] = space;
        foreach (var h in held)
        {
            ct.ThrowIfCancellationRequested();
            var space = open.GetValueOrDefault(h.UserId);
            try
            {
                if (space == null && spaces.Exists(h.UserId)) { _heldOpen.TryRemove(HeldKey(h), out _); continue; }
                if (space != null && await BringHomeAsync(space, h, stop, ct) is { } left) { _heldOpen[HeldKey(h)] = left; continue; }
                Release(h);
                log.LogInformation("Dateien von {User}: am früheren Storage Extender wird nichts mehr gebraucht", h.Name);
            }
            catch (Exception e) when (!ct.IsCancellationRequested)
            {
                log.LogWarning("Dateien von {User} vom früheren Storage Extender holen: {Error}", h.Name, S3Remote.Describe(e));
                // Öffnen lässt sie sich, lesen nicht: weiter wie nicht zu öffnen
                if (e is SqliteException) _heldOpen.TryRemove(HeldKey(h), out _);
                else _heldOpen[HeldKey(h)] = new(!Dav.FileStore.BlobsHeld(space!.Db), false, Referenced(space.Db).Count(x => !space.Db.Blobs.Exists(x)));
            }
        }
    }

    /// <summary>Was bei einem vorgemerkten Konto nach dem letzten Durchgang noch am früheren Ort liegt, obwohl sich die Datenbank öffnen lässt.</summary>
    /// <param name="Stuck">Von allein geht es wohl nicht weiter: Der Admin darf darauf verzichten.</param>
    /// <param name="Damaged">Nur noch Beschädigtes oder was nicht ins Kontingent passt - sonst war der Ort nicht erreichbar.</param>
    public sealed record HeldLeft(bool Stuck, bool Damaged, int Count);
    /// <summary>Je Vormerkung (<see cref="HeldKey"/>), nur bei geöffneter Datenbank.</summary>
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, HeldLeft> _heldOpen = new();
    private static string HeldKey(HeldAccount h) => h.UserId + "|" + FormerTargets.PlaceOf(h.At);
    /// <summary>Wie <see cref="HeldKey"/>, für das heutige Ziel.</summary>
    private static string CurrentKey(string userId) => userId + "|";

    /// <summary>
    /// Inhalte am früheren Ort, die sich nicht übernehmen lassen: Sie kämen sonst in jedem Durchgang wieder ganz über die Leitung.
    /// Beschädigte einmal am Tag neu versuchen, am Kontingent Gescheiterte, sobald mehr Platz ist.
    /// </summary>
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, (DateTime Retry, long Room)> _unusable = new();
    /// <param name="place">Konto und Ort: <see cref="HeldKey"/> oder <see cref="CurrentKey"/>.</param>
    private bool Unusable(string place, UserDb db, string id, long size) =>
        _unusable.TryGetValue(place + "|" + id, out var u) && DateTime.UtcNow < u.Retry && !(u.Room < long.MaxValue && Dav.FileStore.FreeRoom(db) is var room && room > u.Room && room >= size);
    private void MarkUnusable(string place, UserDb db, string id, Exception e) =>
        _unusable[place + "|" + id] = (DateTime.UtcNow.AddDays(1), e is Dav.QuotaExceededException ? Dav.FileStore.FreeRoom(db) : long.MaxValue);
    /// <summary>Am Inhalt oder am Kontingent gescheitert, nicht an der Verbindung.</summary>
    private static bool IsUnusable(Exception e) => e is System.Security.Cryptography.CryptographicException or InvalidDataException or EndOfStreamException or Dav.QuotaExceededException;

    /// <summary>Herunterladen; kam weniger an, als dort liegt, war es die Leitung und nicht der Inhalt.</summary>
    private static async Task DownloadAllAsync(IBlobRemote remote, string key, long size, string raw, CancellationToken ct)
    {
        await remote.DownloadAsync(key, raw, ct);
        if (new FileInfo(raw).Length < size) throw new IOException("Der Inhalt kam nicht vollständig an.");
    }

    /// <summary>
    /// Der Admin verzichtet auf das, was sich bei diesem Konto vom früheren Ort nicht holen ließ. Nur wenn die Datenbank offen ist, ihr keine
    /// Einträge mehr fehlen können und inzwischen nicht mehr fehlt, als er bestätigt hat. Null: erledigt, sonst die Meldung.
    /// </summary>
    public string? GiveUp(string userId, int count)
    {
        var marks = config.Current.HeldAccounts.Where(h => h.UserId == userId && _heldOpen.TryGetValue(HeldKey(h), out var l) && l.Stuck).ToList();
        if (marks.Count == 0 || spaces.Owners().FirstOrDefault(x => x.User.Id == userId) is not { } space || Dav.FileStore.BlobsHeld(space.Db))
            return "Auf die Dateien dieses Kontos lässt sich gerade nicht verzichten: Die Datenbank lässt sich nicht öffnen, oder dmOffice holt die Dateien noch.";
        if (marks.Sum(h => _heldOpen.GetValueOrDefault(HeldKey(h))?.Count ?? 0) > count) return "Inzwischen fehlen mehr Dateien als angezeigt. Bitte die Seite neu laden.";
        foreach (var h in marks)
        {
            log.LogWarning("Dateien von {User}: Auf {Count} Dateiinhalte am früheren Storage Extender ({Where}) wird verzichtet", h.Name, _heldOpen.GetValueOrDefault(HeldKey(h))?.Count, FormerTargets.Describe(h.At));
            Release(h);
        }
        return null;
    }

    /// <summary>Was von früheren Orten schon gerettet ist oder nicht gerettet werden soll - eigene Liste, weil <see cref="KnownFolder"/>/&lt;Benutzer&gt;.json dem heutigen Ziel gehört.</summary>
    internal static string HeldKnownFile(DataPaths paths, string id) => Path.Combine(paths.Root, KnownFolder, id + ".held.json");

    /// <summary>Die Vormerkung aufheben. War es die letzte des Kontos, sind auch die Listen fürs Retten erledigt.</summary>
    private void Release(HeldAccount h)
    {
        config.Update(s => s.HeldAccounts.RemoveAll(x => x.UserId == h.UserId && HeldAccounts.SamePlace(x.At, h.At)));
        _heldOpen.TryRemove(HeldKey(h), out _);
        foreach (var k in _unusable.Keys.Where(k => k.StartsWith(HeldKey(h) + "|", StringComparison.Ordinal))) _unusable.TryRemove(k, out _);
        var s = config.Current;
        if (HeldAccounts.Has(s, h.UserId) || !Directory.Exists(Path.Combine(paths.Root, KnownFolder))) return;
        var (known, held) = (Path.Combine(paths.Root, KnownFolder, h.UserId + ".json"), HeldKnownFile(paths, h.UserId));
        // Derselbe Ort ist wieder der heutige: Dort rettet der Abgleich weiter und braucht, was schon erledigt ist
        if (s.S3Mirror && AtCurrent(s, h)) { if (File.Exists(held)) WriteKnown(known, ReadKnown(known, held)); }
        else if (!s.S3Mirror) File.Delete(known);
        File.Delete(held);
    }

    /// <returns>Null: Am damaligen Ort liegt nichts mehr, was dieses Konto braucht.</returns>
    private async Task<HeldLeft?> BringHomeAsync(UserSpace space, HeldAccount h, DateTime stop, CancellationToken ct)
    {
        var id = space.User.Id;
        var db = space.Db;
        // Wird die Datenbank gerade ersetzt, steht noch nicht fest, was sie nicht kennt
        if (Dav.FileStore.RescueSince(db) != null) return new(false, false, 0);
        // Der Datenbank können noch Einträge fehlen, und sie lässt sich noch ersetzen: Bekanntes schon holen, der Ort bleibt bis zum Ende der Frist
        var waits = Dav.FileStore.BlobsHeld(db);
        var s = config.Current;
        // Derselbe Ort ist wieder eingeschaltet: Abgleich und Retten kümmern sich wie bei allen
        if (AtCurrent(s, h) && s.S3Mirror && Configured(s, config.S3SecretKey())) return null;
        var knownFile = Path.Combine(paths.Root, KnownFolder, id + ".json");
        var heldFile = HeldKnownFile(paths, id);
        var listed = File.Exists(knownFile) || File.Exists(heldFile);
        var needed = Referenced(db);
        // Was schon im heutigen Storage Extender liegt, muss nicht noch einmal kommen
        var now = s.S3Mirror && AtTarget(id) is { } ids ? ids.ToHashSet(StringComparer.Ordinal) : [];
        var missing = needed.Where(x => !db.Blobs.Exists(x) && !now.Contains(x)).ToList();
        if (missing.Count == 0 && needed.Count > 0 && !listed && !waits) return null;
        if (HeldRemote(s, h) is not { } remote) return new(!waits, false, missing.Count);
        var userPrefix = Prefix(h.At.Prefix) + id + "/";
        var there = (await remote.ListSizesAsync(userPrefix, ct)).ToDictionary(x => x.Key[(x.Key.LastIndexOf('/') + 1)..], x => x, StringComparer.Ordinal);
        // Ein ganz leerer Ort ist eher nicht eingehängt, als dass dort nie etwas lag
        if (there.Count == 0 && (await remote.ListAsync(Prefix(h.At.Prefix), ct)).Count == 0) return new(!waits, false, missing.Count);
        int failed = 0, unusable = 0;
        foreach (var x in missing.Where(there.ContainsKey))
        {
            ct.ThrowIfCancellationRequested();
            var (key, size) = there[x];
            if (Unusable(HeldKey(h), db, x, size)) { unusable++; continue; }
            if (DateTime.UtcNow >= stop) { Kick(); return new(false, false, 0); }
            if (CacheMode(s)) FreeUp(size);
            // Kein Platz: beim Öffnen reicht FetchOne den Inhalt durch, der Rest kommt, sobald wieder Platz ist
            if (Headroom() < size) { log.LogWarning("Dateien von {User}: Holen vom früheren Storage Extender angehalten – lokal ist der frei zu lassende Speicherplatz erreicht", h.Name); return new(false, false, 0); }
            var raw = db.Blobs.RawTemp();
            try { await DownloadAllAsync(remote, key, size, raw, ct); db.Blobs.Adopt(x, raw); Interlocked.Add(ref _cacheBytes, size); }
            catch (Exception e) when (!ct.IsCancellationRequested)
            {
                if (IsUnusable(e)) { unusable++; MarkUnusable(HeldKey(h), db, x, e); } else failed++;
                log.LogWarning("Dateien von {User} vom früheren Storage Extender holen ({Id}): {Error}", h.Name, x, S3Remote.Describe(e));
            }
            finally { if (File.Exists(raw)) File.Delete(raw); }
        }
        // Mit einem älteren Stand geöffnet: Was der nicht kennt, retten. Kennt die Datenbank gar nichts von dort, ist sie neu angelegt
        var known = listed ? ReadKnown(knownFile, heldFile) : there.Count > 0 && !there.Keys.Any(needed.Contains) ? [] : null;
        if (known != null)
        {
            var (paused, left, bad, _) = await RescueFromAsync(space, remote, userPrefix, known, heldFile, 0, ct, HeldKey(h), [], stop);
            if (paused) return new(false, false, 0);
            failed += left;
            unusable += bad;
        }
        // Keine neu angelegte Datenbank: So bleibt es bis zum Ende der Frist, auch wenn bis dahin alle Dateien von dort gelöscht sind
        else if (waits) WriteKnown(heldFile, there.Keys.ToHashSet(StringComparer.Ordinal));
        return failed + unusable == 0 && !waits ? null : new(!waits, failed == 0 && unusable > 0, failed + unusable);
    }

    /// <summary>Namen vorgemerkter Konten für die Anzeige - Waiting: ohne Zugangsdaten zum damaligen Ort. Open: die Datenbank lässt sich wieder öffnen.
    /// Stuck: was sich dort trotzdem nicht holen ließ.</summary>
    public (List<string> Names, List<string> Waiting, List<string> Open, List<(string Id, string Name, int Count, bool Damaged)> Stuck) HeldNames()
    {
        var s = config.Current;
        var without = s.HeldAccounts.Where(h =>
        {
            try { return HeldRemote(s, h) == null; }
            catch (Exception) { return false; }   // gerade nicht erreichbar
        }).Select(h => h.Name).Distinct().ToList();
        var open = s.HeldAccounts.Where(h => _heldOpen.ContainsKey(HeldKey(h))).ToList();
        var stuck = open.Select(h => (h.UserId, h.Name, Left: _heldOpen.GetValueOrDefault(HeldKey(h)))).Where(x => x.Left is { Stuck: true })
            .GroupBy(x => x.UserId).Select(g => (g.Key, g.First().Name, g.Sum(x => x.Left!.Count), g.All(x => x.Left!.Damaged))).ToList();
        return (s.HeldAccounts.Select(h => h.Name).Distinct().ToList(), without, open.Select(h => h.Name).Distinct().ToList(), stuck);
    }

    /// <summary>Was sich nach einer Wiederherstellung noch nicht vom heutigen Ziel retten ließ (siehe <see cref="RescueAsync"/>).</summary>
    internal static string LeftFile(DataPaths paths, string id) => Path.Combine(paths.Root, KnownFolder, id + ".left.json");
    /// <returns>Null: Die Liste ist nicht lesbar.</returns>
    internal static HashSet<string>? NotRescued(DataPaths paths, string id) => TryReadKnown(LeftFile(paths, id));

    /// <summary>Eine unlesbare Liste bleibt unter diesem Namen liegen, bis der Admin sie entfernt.</summary>
    internal const string BadList = ".bad";
    /// <summary>Steht bei diesem Konto noch nicht fest, was vom Ziel zu retten ist (das Retten ist nicht durch oder eine Liste unlesbar)? Dann wird dort nichts gelöscht.</summary>
    internal static bool RescueOpen(DataPaths paths, string id)
    {
        var file = Path.Combine(paths.Root, KnownFolder, id + ".json");
        var left = LeftFile(paths, id);
        return File.Exists(file) || File.Exists(file + BadList) || File.Exists(left + BadList) || TryReadKnown(left) == null;
    }

    /// <summary>
    /// Was ein Core-Backup von den Inhalten am Ziel als bekannt führt: alles außer dem, was nach einer Wiederherstellung noch zu retten ist.
    /// Steht das noch nicht fest, nur was in der Liste des Rettens steht oder worauf die Datenbank zeigt.
    /// </summary>
    internal static IReadOnlyCollection<string> KnownAt(DataPaths paths, string id, IReadOnlyCollection<string> atTarget, Func<HashSet<string>> referenced)
    {
        var open = RescueOpen(paths, id);
        var left = NotRescued(paths, id) ?? [];
        if (!open) return left.Count == 0 ? atTarget : atTarget.Where(x => !left.Contains(x)).ToList();
        var known = ReadKnown(Path.Combine(paths.Root, KnownFolder, id + ".json"));
        known.UnionWith(referenced());
        return atTarget.Where(x => known.Contains(x) && !left.Contains(x)).ToList();
    }

    private static HashSet<string> ReadKnown(params string[] files)
    {
        var known = new HashSet<string>(StringComparer.Ordinal);
        foreach (var file in files) known.UnionWith(TryReadKnown(file) ?? []);
        return known;
    }

    /// <returns>Leer: Die Liste gibt es nicht. Null: Sie ist nicht lesbar.</returns>
    private static HashSet<string>? TryReadKnown(string file)
    {
        try { return File.Exists(file) ? (JsonSerializer.Deserialize<List<string>>(File.ReadAllText(file)) ?? []).ToHashSet(StringComparer.Ordinal) : new(StringComparer.Ordinal); }
        catch (JsonException) { return null; }
    }

    /// <summary>In einem Zug: Bricht das Schreiben ab, gilt die vorige Liste.</summary>
    private static void WriteKnown(string file, HashSet<string> known)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.WriteAllText(file + ".tmp", JsonSerializer.Serialize(known));
        File.Move(file + ".tmp", file, overwrite: true);
    }

    private void SetAside(string file, string login)
    {
        File.Move(file, file + BadList, overwrite: true);
        log.LogWarning("Retten nach der Wiederherstellung: Die Liste für {User} ist nicht lesbar und liegt jetzt als {File}. Bis diese Datei entfernt ist, wird am Ziel für dieses Konto nichts gelöscht", login, file + BadList);
    }

    public sealed record RescueState(DateTime Finished, int Rescued);
    /// <summary>Letztes Retten (fuer die Anzeige) - null: keins.</summary>
    public RescueState? Rescued { get; private set; }

    /// <summary>
    /// Nach einer Wiederherstellung aus dem Core-Backup: Inhalte am Ziel, die weder die Datenbank kennt noch das Backup zu
    /// seinem Zeitpunkt am Ziel gesehen hat, sind danach entstanden (hochgeladen nach dem letzten Core-Backup). Ihre Namen
    /// sind verloren, die Inhalte nicht: sie kommen als Dateien nach „Nach Wiederherstellung gefunden“, mit erkanntem Typ.
    /// Vor dem Backup Geloeschtes kommt so nicht zurueck - das stand in der Liste des Backups.
    /// Was sich nicht retten ließ (Kontingent, Übertragung, Inhalt), steht danach in <see cref="LeftFile"/>: Jeder Abgleich versucht genau
    /// das erneut, und bis es gelingt, wird es am Ziel nicht gelöscht.
    /// </summary>
    public async Task RescueAsync(IBlobRemote remote, CancellationToken ct)
    {
        var dir = Path.Combine(paths.Root, KnownFolder);
        var s = config.Current;
        var prefix = Prefix(s.S3Prefix);
        var count = 0;
        var any = false;
        foreach (var space in spaces.Owners())
        {
            var file = Path.Combine(dir, space.User.Id + ".json");
            var leftFile = LeftFile(paths, space.User.Id);
            var left = new HashSet<string>(StringComparer.Ordinal);
            if (!File.Exists(file))
            {
                if (!File.Exists(leftFile)) continue;
                if (NotRescued(paths, space.User.Id) is not { } before) { SetAside(leftFile, space.User.Login); continue; }
                // Ein ganz leeres Ziel ist eher nicht eingehängt, als dass dort nichts mehr liegt
                if (before.Count > 0 && (await remote.ListAsync(prefix + space.User.Id + "/", ct)).Count == 0) continue;
                var done = new HashSet<string>(StringComparer.Ordinal);
                var whole = false;
                try
                {
                    var (wait, _, _, now) = await RescueFromAsync(space, remote, prefix + space.User.Id + "/", done, null, count, ct, CurrentKey(space.User.Id), left, only: before);
                    whole = !wait;
                    if (now > count) any = true;
                    count = now;
                }
                finally
                {
                    // Nicht bis zum Ende gekommen (kein Platz, abgebrochen): Nur das Gerettete ist erledigt
                    if (!whole) left = before.Except(done).ToHashSet(StringComparer.Ordinal);
                    if (left.Count == 0) File.Delete(leftFile);
                    else if (!left.SetEquals(before)) WriteKnown(leftFile, left);
                }
                continue;
            }
            any = true;
            if (TryReadKnown(file) is not { } known) { SetAside(file, space.User.Login); continue; }
            var (paused, _, _, n) = await RescueFromAsync(space, remote, prefix + space.User.Id + "/", known, file, count, ct, CurrentKey(space.User.Id), left);
            if (paused) return;
            count = n;
            if (left.Count > 0)
            {
                WriteKnown(leftFile, left);
                log.LogWarning("Retten nach der Wiederherstellung: {Count} Inhalte von {User} ließen sich nicht retten; sie bleiben am Ziel, der Abgleich versucht es weiter", left.Count, space.User.Login);
            }
            else File.Delete(leftFile);
            // Für einen früheren Ort wird die Liste noch gebraucht (HeldAsync)
            if (HeldAccounts.Has(config.Current, space.User.Id)) WriteKnown(HeldKnownFile(paths, space.User.Id), ReadKnown(HeldKnownFile(paths, space.User.Id)).Union(known).ToHashSet(StringComparer.Ordinal));
            TresorEmpty.Restored(space.Db); // [feature:tresorempty]
            File.Delete(file);
        }
        if (Directory.Exists(dir) && !Directory.EnumerateFileSystemEntries(dir).Any()) Directory.Delete(dir);
        if (!any) return;
        Rescued = new RescueState(DateTime.UtcNow, count);
        if (count > 0) log.LogInformation("Nach der Wiederherstellung {Count} Inhalte ohne Namen gerettet ({Folder})", count, RescueFolder);
    }

    /// <summary>Unbekannte Inhalte eines Kontos von einem Ort retten. Das Erledigte steht danach in <paramref name="file"/>, auch wenn es mittendrin
    /// abbricht (Verbindung weg, Server beendet): nichts kommt doppelt.</summary>
    /// <param name="known">Was nicht zu retten ist; Gerettetes kommt dazu.</param>
    /// <param name="file">Null: nichts festhalten.</param>
    /// <param name="place">Konto und Ort (<see cref="HeldKey"/>, <see cref="CurrentKey"/>): Was sich nicht übernehmen lässt, kommt nicht jedes Mal neu.</param>
    /// <param name="left">Nimmt auf, was sich nicht retten ließ.</param>
    /// <param name="stop">Ab dann im nächsten Durchgang weiter (nur am früheren Ort).</param>
    /// <param name="only">Nur diese Inhalte.</param>
    /// <returns>Paused: kein Platz oder Zeit um, später weiter. Failed: ließen sich nicht retten, Unusable: auch beim nächsten Mal nicht. Count: so viele seit Beginn des Durchgangs.</returns>
    private async Task<(bool Paused, int Failed, int Unusable, int Count)> RescueFromAsync(UserSpace space, IBlobRemote remote, string userPrefix, HashSet<string> known, string? file, int count, CancellationToken ct, string place, HashSet<string> left, DateTime? stop = null, HashSet<string>? only = null)
    {
        var unusable = 0;
        var needed = Referenced(space.Db);
        var blobs = space.Db.Blobs;
        var failed = 0;
        var changed = false;
        try
        {
            foreach (var (key, size) in await remote.ListSizesAsync(userPrefix, ct))
            {
                ct.ThrowIfCancellationRequested();
                var id = key[(key.LastIndexOf('/') + 1)..];
                if (!BlobStore.ValidId(id) || known.Contains(id) || needed.Contains(id) || only?.Contains(id) == false) continue;
                if (Unusable(place, space.Db, id, size)) { unusable++; left.Add(id); continue; }
                if (DateTime.UtcNow >= stop) { Kick(); return (true, failed, unusable, count); }
                // Kein Platz bis zur Reserve: spaeter weiter (die Liste bleibt liegen)
                if (Headroom() < 2 * size) { log.LogWarning("Retten nach der Wiederherstellung angehalten – lokal ist der frei zu lassende Speicherplatz erreicht"); return (true, failed + 1, unusable, count); }
                var raw = blobs.RawTemp();
                var loaded = false;
                var here = blobs.Exists(id);   // nach dem Ersetzen einer Datenbank: liegt für die Frist noch da
                try
                {
                    await DownloadAllAsync(remote, key, size, raw, ct);
                    loaded = true;
                    blobs.Adopt(id, raw);   // ganz entschluesselt und so geprueft
                    // Schon als Datei da: gerettet, bevor die Liste geschrieben war, oder in einem früheren Durchgang vor dem Ersetzen der Datenbank
                    if (!await DbRescue.StoredAsync(space.Db, id, ct) && await RescueOne(space, id, count + 1, ct)) count++;
                    known.Add(id);
                    changed = true;
                }
                // Beim erneuten Versuch und nach dem Herunterladen hält auch ein anderer Fehler an einem einzelnen Inhalt den Abgleich nicht auf
                catch (Exception e) when (e is System.Security.Cryptography.CryptographicException or InvalidDataException or IOException or Dav.QuotaExceededException || (only != null || loaded && stop == null) && !ct.IsCancellationRequested)
                {
                    left.Add(id);
                    // War er ganz da, lag es nicht an der Leitung: am heutigen Ziel erst morgen wieder. Am früheren Ort dürfte der Admin sonst
                    // schon darauf verzichten (HeldLeft.Stuck), dort zählt nur, was am Inhalt oder am Kontingent liegt
                    if (IsUnusable(e) || loaded && stop == null) { unusable++; MarkUnusable(place, space.Db, id, e); } else failed++;
                    log.LogWarning("Retten nach der Wiederherstellung ({Id}): {Error}", id, e.Message);
                }
                finally
                {
                    if (File.Exists(raw)) File.Delete(raw);
                    if (!here && blobs.Exists(id) && !needed.Contains(id)) blobs.Delete(id);
                }
            }
        }
        finally { if (changed && file != null) WriteKnown(file, known); }
        return (false, failed, unusable, count);
    }

    /// <summary>Einen geretteten Inhalt als Datei ablegen - Vorschaubilder (WebP in deren Groessen) nicht. true: abgelegt.
    /// Groesser als <paramref name="room"/>: <see cref="Dav.QuotaExceededException"/>.</summary>
    internal static async Task<bool> RescueOne(UserSpace space, string id, int n, CancellationToken ct, long room = long.MaxValue)
    {
        var blobs = space.Db.Blobs;
        var head = new byte[64];
        int got;
        long size;
        using (BlobStore.WithoutFetch())
        await using (var s = blobs.OpenRead(id)) { size = s.Length; got = await s.ReadAtLeastAsync(head, head.Length, throwOnEndOfStream: false, ct); }
        var (ext, mime) = Sniff(head[..got]);
        if (ext == "webp")
        {
            using (BlobStore.WithoutFetch())
            await using (var s = blobs.OpenRead(id))
            using (var codec = SkiaSharp.SKCodec.Create(s))
                if (codec != null && Math.Max(codec.Info.Width, codec.Info.Height) is Dav.Thumbs.Small or Dav.Thumbs.Medium or Dav.Thumbs.Large or Dav.Thumbs.LegacyLarge) return false;
        }
        if (size > room) throw new Dav.QuotaExceededException("Der freie Speicherplatz reicht nicht.");
        if (ext == "zip")
            using (BlobStore.WithoutFetch())
            await using (var s = blobs.OpenRead(id))
            {
                // Direkt aus dem Inhalt, er kann sehr groß sein. Ist er für ein Archiv zu kurz, meldet das der Lesestrom als ArgumentException
                try { (ext, mime) = Office(new System.IO.Compression.ZipArchive(s)); } catch (Exception e) when (e is InvalidDataException or ArgumentException) { }
            }
        var folder = RescueFolder;
        Dav.FileStore.EnsureDir(space.Db, folder);
        using (BlobStore.WithoutFetch())
        await using (var s = blobs.OpenRead(id))
        {
            // Nie ueber Gerettetes von frueher schreiben
            var path = $"{folder}/Gefunden {n:0000}.{ext}";
            for (var k = n + 1; Dav.FileStore.Get(space.Db, path) != null; k++) path = $"{folder}/Gefunden {k:0000}.{ext}";
            await Dav.FileStore.PutAsync(space.Db, path, s, mime, ct: ct);
        }
        return true;
    }

    /// <summary>Dateityp am Anfang des Inhalts erkennen (die Namen sind verloren).</summary>
    internal static (string Ext, string Mime) Sniff(byte[] b)
    {
        bool At(int i, string s) => b.Length >= i + s.Length && System.Text.Encoding.ASCII.GetString(b, i, s.Length) == s;
        if (b.Length >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF) return ("jpg", "image/jpeg");
        if (b.Length >= 4 && b[0] == 0x89 && At(1, "PNG")) return ("png", "image/png");
        if (At(0, "GIF8")) return ("gif", "image/gif");
        if (At(0, "RIFF") && At(8, "WEBP")) return ("webp", "image/webp");
        if (At(0, "RIFF") && At(8, "WAVE")) return ("wav", "audio/wav");
        if (At(0, "%PDF")) return ("pdf", "application/pdf");
        if (At(4, "ftyp")) return At(8, "heic") || At(8, "heix") || At(8, "mif1") ? ("heic", "image/heic") : At(8, "qt  ") ? ("mov", "video/quicktime") : ("mp4", "video/mp4");
        if (At(0, "PK\u0003\u0004")) return ("zip", "application/zip");
        if (At(0, "ID3") || (b.Length >= 2 && b[0] == 0xFF && (b[1] & 0xE0) == 0xE0)) return ("mp3", "audio/mpeg");
        if (At(0, "OggS")) return ("ogg", "audio/ogg");
        if (At(0, "fLaC")) return ("flac", "audio/flac");
        if (LooksLikeText(b)) return ("txt", "text/plain");
        return ("bin", "application/octet-stream");
    }

    /// <summary>Gültiges UTF-8 ohne Steuerzeichen; der Anfang kann ein Zeichen mitten durchschneiden. Sonst zählt es als binär (auch Verschlüsseltes).</summary>
    private static bool LooksLikeText(byte[] b)
    {
        if (b.Length == 0) return false;
        var decoder = new System.Text.UTF8Encoding(false, true).GetDecoder();
        var chars = new char[b.Length + 2];
        try
        {
            var n = decoder.GetChars(b, 0, b.Length, chars, 0, flush: false);
            return chars.Take(n).All(c => !char.IsControl(c) || c is '\t' or '\r' or '\n' or '\f');
        }
        catch (System.Text.DecoderFallbackException) { return false; }
    }

    /// <summary>ZIP genauer: Word, Excel, PowerPoint, OpenDocument.</summary>
    private static (string Ext, string Mime) Office(System.IO.Compression.ZipArchive zip)
    {
        bool Has(string n) => zip.GetEntry(n) != null;
        if (Has("word/document.xml")) return ("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        if (Has("xl/workbook.xml")) return ("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        if (Has("ppt/presentation.xml")) return ("pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation");
        if (zip.GetEntry("mimetype") is { } m)
        {
            using var r = new StreamReader(m.Open());
            var type = r.ReadToEnd().Trim();
            if (type.EndsWith(".text")) return ("odt", type);
            if (type.EndsWith(".spreadsheet")) return ("ods", type);
            if (type.EndsWith(".presentation")) return ("odp", type);
        }
        return ("zip", "application/zip");
    }

    private static class Gone
    {
        public static Dictionary<string, DateTime> Load(string dir, string file)
        {
            var path = Path.Combine(dir, file);
            try { return File.Exists(path) ? JsonSerializer.Deserialize<Dictionary<string, DateTime>>(File.ReadAllText(path)) ?? new() : new(); }
            catch (Exception e) when (e is IOException or JsonException) { return new(); }
        }
        public static void Save(string dir, string file, Dictionary<string, DateTime> gone)
        {
            var path = Path.Combine(dir, file);
            if (gone.Count == 0) { if (File.Exists(path)) File.Delete(path); return; }
            Directory.CreateDirectory(dir);
            File.WriteAllText(path, JsonSerializer.Serialize(gone));
        }
    }
}

/// <summary>
/// Zwischenspeicher-Betrieb: Vorschaubilder gleich nach dem Hochladen machen, solange der Inhalt noch hier liegt -
/// sonst muesste die Ordneransicht ihn spaeter dafuer aus S3 holen. Erst danach darf er verdraengt werden.
/// </summary>
public sealed class ThumbAhead(Spaces spaces, ServerConfig config, ILogger<ThumbAhead> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromMinutes(1), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            int made = 0;
            if (S3Mirror.CacheMode(config.Current))
                foreach (var space in spaces.Owners())
                {
                    try
                    {
                        foreach (var x in Todo(space.Db))
                        {
                            ct.ThrowIfCancellationRequested();
                            if (Dav.FileStore.Get(space.Db, x.Path) is not { } f || !space.Db.Blobs.Exists(BlobOf(space.Db, x.Path) ?? "")) continue;
                            // Nur was hier liegt - nichts dafuer aus S3 holen
                            using (BlobStore.WithoutFetch()) await Dav.Thumbs.Get(space.Db, f, Dav.Thumbs.Small, ct);
                            made++;
                        }
                    }
                    catch (OperationCanceledException) { return; }
                    catch (Exception e) { log.LogWarning("Vorschaubilder vorab {User}: {Error}", space.User.Login, e.Message); }
                }
            try { await Task.Delay(made > 0 ? TimeSpan.FromSeconds(5) : TimeSpan.FromMinutes(2), ct); } catch (OperationCanceledException) { return; }
        }
    }

    /// <summary>
    /// Die neuesten Dateien, denen ein Vorschaubild fehlt. Die Begrenzung erst nach dem Filter: Dateien ohne Vorschaubild (Text, Video ...)
    /// bleiben immer in der Abfrage - stuenden sie vorn, kaemen aeltere Fotos sonst nie an die Reihe.
    /// </summary>
    internal static List<(string Path, string? Mime, long Size)> Todo(UserDb db, int max = 400) =>
        db.Query(
            "SELECT f.path, f.mime, f.size FROM files f WHERE f.is_dir = 0 AND f.blob IS NOT NULL AND NOT EXISTS " +
            "(SELECT 1 FROM file_thumbs t WHERE t.fileid = f.fileid AND t.size = " + Dav.Thumbs.Small + " AND " + Dav.Thumbs.CurrentSql + ") ORDER BY f.modified DESC",
            r => (Path: r.GetString(0), Mime: r.IsDBNull(1) ? null : r.GetString(1), Size: r.GetInt64(2)))
            .Where(x => Dav.Thumbs.Expected(x.Path, x.Mime, x.Size)).Take(max).ToList();

    private static string? BlobOf(UserDb db, string path) =>
        db.Query("SELECT blob FROM files WHERE path = $p", r => r.IsDBNull(0) ? null : r.GetString(0), ("$p", path)).FirstOrDefault();
}
