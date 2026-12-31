using System.Formats.Tar;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace DmOffice.Core;

/// <summary>
/// Ein Core-Stand zum Lesen in einem eigenen Arbeitsordner: entschlüsselt und ausgepackt, die Datenbanken bleiben wie im Betrieb
/// verschlüsselt. Für das Werkzeug und die Prüfung vor dem Wiederherstellen. Nichts davon berührt den laufenden Server.
/// </summary>
public sealed class StandReader : IDisposable
{
    private readonly string _work;
    public DataPaths Paths { get; }
    public Vault Vault { get; }
    public S3Backup.Manifest Manifest { get; }

    private StandReader(string work, DataPaths paths, Vault vault, S3Backup.Manifest manifest) { _work = work; Paths = paths; Vault = vault; Manifest = manifest; }

    /// <summary>Stand öffnen: Datei „&lt;Zeit&gt;_&lt;Blob&gt;.dmb“, der Name gehört zur Entschlüsselung.</summary>
    /// <param name="keyFile">Schlüsseldatei des Servers, wenn er ohne DMOFFICE_MASTER_KEY läuft (master.key im Datenverzeichnis)</param>
    public static StandReader Open(string file, string? masterKey, string? keyFile = null)
    {
        var name = Path.GetFileNameWithoutExtension(file);
        if (S3Backup.ParseName(name) == null) throw new ArgumentException("Der Dateiname gehört zu keinem Core-Stand (<Zeit>_<Kennung>.dmb). Der Name darf nicht geändert sein.");
        var work = PrivateDir("dmoffice-stand-");
        try
        {
            var paths = new DataPaths(work);
            // Nur Tests: Schlüssel aus einer Datei statt aus der Umgebung
            if ((keyFile ?? RestoreTool.KeyFileForTests) is { } source && string.IsNullOrWhiteSpace(masterKey)) File.Copy(source, Path.Combine(work, "master.key"));
            var vault = new Vault(paths, masterKey);
            var store = new BlobStore(Path.Combine(work, "in"), S3Backup.KeyOf(vault.Key));
            var id = name[(name.IndexOf('_') + 1)..];
            var raw = store.RawTemp();
            File.Copy(file, raw);
            try { store.Adopt(id, raw); }
            catch (Exception e) when (e is CryptographicException or InvalidDataException) { throw new InvalidOperationException("Der Stand lässt sich mit diesem Hauptschlüssel nicht öffnen.", e); }
            using (var s = store.OpenRead(id)) TarFile.ExtractToDirectory(s, work, overwriteFiles: true);
            store.DeleteAll();
            var manifest = JsonSerializer.Deserialize<S3Backup.Manifest>(File.ReadAllText(Path.Combine(work, "backup.json"))) ?? throw new InvalidDataException("Der Stand hat keine Inhaltsangabe.");
            return new StandReader(work, paths, vault, manifest);
        }
        catch { TryDelete(work); throw; }
    }

    /// <summary>Neuer Arbeitsordner im Temp-Ordner, von Anfang an nur für den eigenen Benutzer, auch wenn die umask mehr zulässt.</summary>
    internal static string PrivateDir(string prefix)
    {
        var dir = Path.Combine(Path.GetTempPath(), prefix + Guid.NewGuid().ToString("N"));
        if (OperatingSystem.IsWindows()) Directory.CreateDirectory(dir);
        else Directory.CreateDirectory(dir, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        return dir;
    }

    /// <summary>Stände vor 2.0 tragen keine Version - das Werkzeug liest sie nicht.</summary>
    public bool SupportedByTool => ToolReads(Manifest.Release);

    internal static bool ToolReads(string? release) =>
        release != null && (release.Length == 0 || !int.TryParse(release.Split('.')[0], out var major) || major >= 2);

    public ServerConfig Config() => new(Paths, Vault);
    public UserStore Users() => new(Paths, Vault);


    /// <summary>Datenbank eines Benutzers auf der Kopie im Arbeitsordner; Inhalte legt sie nur dort ab.</summary>
    public UserDb Db(UserStore users, UserRecord user) => new(Paths.UserDb(user.Id), users.DbKey(user), user.Id, Paths.UserBlobs(user.Id));

    /// <summary>Wo der Stand seine Inhalte findet, in dieser Reihenfolge: Files-Backup, dann Storage Extender (Ziel und Präfix aus seinen Einstellungen).</summary>
    public static List<(IBlobRemote Remote, string? Prefix)> SourcesOf(ServerConfig config)
    {
        var s = config.Current;
        var list = new List<(IBlobRemote, string?)>();
        if (s.FilesBackup && FilesBackup.Configured(config)) list.Add((FilesBackup.RemoteOf(config), FilesBackup.PrefixOf(s)));
        if (S3Mirror.Configured(s, config.S3SecretKey())) list.Add((S3Mirror.RemoteOf(config), s.S3Prefix));
        return list;
    }

    public void Dispose() => TryDelete(_work);

    private static void TryDelete(string dir)
    {
        // Datenbankverbindungen liegen im Pool und halten unter Windows die Dateien
        SqliteConnection.ClearAllPools();
        try { if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }
}

/// <summary>Prüfung vor dem Wiederherstellen: Inhalte des Stands, die am Ziel seiner Einstellungen fehlen.</summary>
public static class RestoreCheck
{
    public static async Task<(long Total, long Missing)> CountAsync(StandReader reader, CancellationToken ct)
    {
        var config = reader.Config();
        var users = reader.Users();
        long total = 0, missing = 0;
        var sources = StandReader.SourcesOf(config);
        try
        {
            foreach (var user in users.All())
            {
                if (!File.Exists(reader.Paths.UserDb(user.Id))) continue;
                var db = reader.Db(users, user);
                var wanted = S3Mirror.Referenced(db).ToHashSet(StringComparer.Ordinal);
                var lost = Dms.DmsImport.LostOriginals(db);
                var there = new HashSet<string>(StringComparer.Ordinal);
                foreach (var (remote, sourcePrefix) in sources)
                {
                    var prefix = S3Mirror.Prefix(sourcePrefix) + user.Id + "/";
                    foreach (var key in await remote.ListAsync(prefix, ct)) if (key.StartsWith(prefix, StringComparison.Ordinal)) there.Add(key[prefix.Length..]);
                }
                // Schon beim Sichern nirgends mehr vorhandene Originale: das Wiederherstellen verliert sie nicht
                wanted.RemoveWhere(id => lost.Contains(id) && !there.Contains(id[..2] + "/" + id));
                total += wanted.Count;
                missing += wanted.Count(id => !there.Contains(id[..2] + "/" + id));
            }
        }
        finally { foreach (var (remote, _) in sources) remote.Dispose(); }
        return (total, missing);
    }
}

/// <summary>
/// Kommandozeilenwerkzeug: einzelne Dateien aus einem Core-Stand und dem Files-Backup herausholen, ohne einen Server zu starten.
/// Es liest am Ziel nur, startet keine Hintergrunddienste und baut außer zum Ziel keine Verbindung auf. Den Tresor entschlüsselt es
/// nicht: Seine Dateien (Ordner dmVAULT) kommen so mit, wie sie in der Ablage liegen.
/// Der Hauptschlüssel kommt aus DMOFFICE_MASTER_KEY, nicht aus den Argumenten. Anleitung: docs/wiederherstellen.de.md
/// </summary>
public static class RestoreTool
{
    public const string Command = "restore-tool";
    internal static string? KeyFileForTests;

    private const string Usage = """
        restore stands                                  Stände am Ziel des Core-Backups
        restore users                                   Benutzer im Stand
        restore ls    <benutzer>:/<ordner>              Ordner und Dateien
        restore ls    --trash <benutzer>:               Papierkorb
        restore ls    --versions <benutzer>:/<datei>    frühere Versionen mit Nummer
        restore find  <benutzer>: <text>                nach Namen suchen, auch im Papierkorb
        restore copy  <benutzer>:/<pfad> <zielordner>   Datei oder Ordner entschlüsselt kopieren
                      [--trash]  [--version <nr>]
                      Zielordner verwenden, den nur der Betreiber beschreiben kann.

        Welcher Stand:  ohne Angabe der neueste    --at <datum> der letzte bis zu diesem Tag (2026-11-04 oder 2026-11-04T03:00)
        Woher:          im Container des Servers aus dessen Einstellungen
                        --key <datei>   Wiederherstellungsschlüssel (Verwaltung → Backup-Strategie), wenn der Server weg ist
                        --stand <datei.dmb>   eine Stand-Datei
        Hauptschlüssel: im Container des Servers wie dort, sonst aus DMOFFICE_MASTER_KEY
        """;

    public static async Task<int> RunAsync(string[] args, TextWriter o, TextWriter e, CancellationToken ct)
    {
        var (cmd, opts, rest) = Parse(args);
        // Neue Schreibweise wie rclone: <benutzer>:/<pfad>; alte (--user, --path, get --out) gilt weiter
        if (cmd == "copy") cmd = "get";
        if (cmd is not ("users" or "ls" or "find" or "get" or "stands")) { await e.WriteLineAsync(Usage); return 2; }
        if (opts.TryGetValue("versions", out var vRef) && UserPath(vRef) is { } vp) { opts["user"] = vp.User; opts["versions"] = vp.Path; }
        if (rest.Count > 0 && UserPath(rest[0]) is { } up)
        {
            opts["user"] = up.User;
            rest.RemoveAt(0);
            if (cmd == "ls" && !opts.ContainsKey("versions")) opts["path"] = up.Path;
            if (cmd == "get") { rest.Insert(0, up.Path); if (rest.Count > 1 && !opts.ContainsKey("out")) { opts["out"] = rest[1]; rest.RemoveAt(1); } }
        }
        string? temp = null;
        try
        {
            var (stand, key, keyFile, tempDir) = await StandAsync(opts, cmd == "stands" ? o : null, e, ct);
            temp = tempDir;
            if (stand == null) return cmd == "stands" ? 0 : 2;
            using var reader = StandReader.Open(stand, key, keyFile);
            if (!reader.SupportedByTool) { await e.WriteLineAsync("Das Werkzeug liest Stände ab Version 2.0. Dieser Stand ist älter."); return 2; }
            var users = reader.Users();
            if (cmd == "users")
            {
                foreach (var u in users.All()) await o.WriteLineAsync(u.Login);
                return 0;
            }
            if (!opts.TryGetValue("user", out var login)) { await e.WriteLineAsync(Usage); return 2; }
            if (users.All().FirstOrDefault(u => string.Equals(u.Login, login, StringComparison.OrdinalIgnoreCase)) is not { } user)
            { await e.WriteLineAsync($"Den Benutzer {login} gibt es in diesem Stand nicht."); return 2; }
            var db = reader.Db(users, user);
            switch (cmd)
            {
                case "ls": return await Ls(db, opts, o, e);
                case "find":
                    if (rest.Count == 0) { await e.WriteLineAsync(Usage); return 2; }
                    await Find(db, rest[0], o);
                    return 0;
                default:
                    if (rest.Count == 0 || !opts.TryGetValue("out", out var outDir)) { await e.WriteLineAsync(Usage); return 2; }
                    return await Get(reader, db, user, rest[0], outDir, opts, o, e, ct);
            }
        }
        catch (Exception x) when (x is InvalidOperationException or InvalidDataException or ArgumentException or IOException or SqliteException or UnauthorizedAccessException
            or CryptographicException or Amazon.Runtime.AmazonServiceException or HttpRequestException)
        {
            await e.WriteLineAsync(x is IOException or HttpRequestException or Amazon.Runtime.AmazonServiceException ? S3Remote.Describe(x) : x.Message);
            return 1;
        }
        finally { if (temp != null) try { Directory.Delete(temp, recursive: true); } catch (IOException) { } }
    }

    /// <summary>„anna:/Verträge/x.pdf“ → Benutzer und Pfad; ein Windows-Laufwerk („C:\…“) ist keiner.</summary>
    internal static (string User, string Path)? UserPath(string arg)
    {
        var i = arg.IndexOf(':');
        if (i <= 0 || (i == 1 && arg.Length > 2 && arg[2] is '\\' or '/')) return null;
        return (arg[..i], arg[(i + 1)..]);
    }

    /// <summary>Wann: „2026-11-04“ (der Tag bis Mitternacht) oder mit Uhrzeit, ohne Sekunden bis zum Ende der Minute („stands“ zeigt nur
    /// Minuten). Mit Zeitzone („Z“, „+01:00“) gilt sie auch für den Tag. Null: der neueste.</summary>
    internal static S3Backup.Stand? Pick(List<S3Backup.Stand> stands, string? at)
    {
        if (string.IsNullOrWhiteSpace(at)) return stands.MaxBy(s => s.Created);
        if (!DateTime.TryParse(at, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeLocal | System.Globalization.DateTimeStyles.NoCurrentDateDefault, out var when)
            || when.Year < 1000) // nur eine Uhrzeit, ohne Tag
            throw new ArgumentException($"--at {at}: bitte als Datum angeben, etwa 2026-11-04 oder 2026-11-04T03:00.");
        var local = System.Text.RegularExpressions.Regex.Replace(at.Trim(), @"\s*(Z|[+-]\d{2}:?\d{2})$", "", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        if (local.Length <= 10) when = when.AddDays(1).AddTicks(-1);
        else if (System.Text.RegularExpressions.Regex.Match(local, @"\d{1,2}:\d{2}(:\d{2})?") is { Success: true } time && !time.Groups[1].Success) when = when.AddMinutes(1).AddTicks(-1);
        return stands.Where(s => s.Created.ToLocalTime() <= when).MaxBy(s => s.Created);
    }

    /// <summary>
    /// Den Stand besorgen: --stand (Datei), --key (Zugangsdaten für den Notfall) oder die Einstellungen des Servers in diesem Container.
    /// Bei „stands“ (list != null) nur auflisten. Gibt die Datei, den Hauptschlüssel und den Arbeitsordner zum Aufräumen zurück.
    /// </summary>
    private static async Task<(string? Stand, string? Key, string? KeyFile, string? Temp)> StandAsync(Dictionary<string, string> opts, TextWriter? list, TextWriter e, CancellationToken ct)
    {
        var key = Environment.GetEnvironmentVariable("DMOFFICE_MASTER_KEY");
        if (opts.TryGetValue("stand", out var file))
        {
            if (string.IsNullOrWhiteSpace(key) && KeyFileForTests == null) { await e.WriteLineAsync("DMOFFICE_MASTER_KEY ist nicht gesetzt."); return (null, null, null, null); }
            if (!File.Exists(file)) { await e.WriteLineAsync($"Den Stand {file} gibt es nicht."); return (null, null, null, null); }
            return (file, key, null, null);
        }
        IBlobRemote remote;
        string? prefix;
        string? keyFile = null;
        if (opts.TryGetValue("key", out var profileFile))
        {
            if (string.IsNullOrWhiteSpace(key) && KeyFileForTests == null) { await e.WriteLineAsync("DMOFFICE_MASTER_KEY ist nicht gesetzt - er gehört zum Wiederherstellungsschlüssel."); return (null, null, null, null); }
            if (!File.Exists(profileFile)) { await e.WriteLineAsync($"Die Datei {profileFile} gibt es nicht."); return (null, null, null, null); }
            var scratch = StandReader.PrivateDir("dmoffice-key-");
            try
            {
                if (KeyFileForTests != null && string.IsNullOrWhiteSpace(key)) File.Copy(KeyFileForTests, Path.Combine(scratch, "master.key"));
                var places = StorageProfile.Open(new Vault(new DataPaths(scratch), key, readOnly: true), File.ReadAllText(profileFile))
                    ?? throw new InvalidDataException("In der Datei steht kein Wiederherstellungsschlüssel (Zeile „dmoffice-zugang:1:…“).");
                var d = places.Core ?? places.Files ?? throw new InvalidDataException("In den Zugangsdaten steht kein Ziel.");
                remote = S3Mirror.RemoteOf(d.Target, d.Endpoint, d.Region, d.Bucket, d.AccessKey, d.SecretKey, d.WebDavUrl, d.WebDavUser, d.WebDavPassword, d.Folder);
                prefix = d.Prefix;
            }
            catch (CryptographicException) { throw new InvalidOperationException("Der Wiederherstellungsschlüssel passt nicht zu diesem Hauptschlüssel."); }
            finally { try { Directory.Delete(scratch, recursive: true); } catch (IOException) { } }
        }
        else
        {
            // Im Container des Servers: Einstellungen und Schlüssel von dort, nur lesend
            var dataDir = Environment.GetEnvironmentVariable("DMOFFICE_DATA") ?? "/data";
            if (!File.Exists(Path.Combine(dataDir, "server.json")))
            { await e.WriteLineAsync($"Hier läuft kein dmOffice-Server ({dataDir}). Mit --key <datei> den Wiederherstellungsschlüssel angeben oder mit --stand eine Stand-Datei."); return (null, null, null, null); }
            var paths = new DataPaths(dataDir, Environment.GetEnvironmentVariable("DMOFFICE_BLOBS"));
            var config = new ServerConfig(paths, new Vault(paths, key, readOnly: true));
            if (!S3Backup.TargetConfigured(config)) { await e.WriteLineAsync("Auf diesem Server ist kein Core-Backup eingerichtet."); return (null, null, null, null); }
            remote = S3Backup.RemoteOf(config);
            prefix = S3Backup.PrefixOf(config.Current);
            if (string.IsNullOrWhiteSpace(key)) keyFile = Path.Combine(dataDir, "master.key");
        }
        using (remote)
        {
            var stands = await S3Backup.ListAsync(remote, prefix, ct);
            if (list != null)
            {
                foreach (var s in stands.OrderBy(s => s.Created)) await list.WriteLineAsync($"{s.Created.ToLocalTime():yyyy-MM-dd HH:mm}  {Size(s.Bytes),10}  {s.Name}");
                if (stands.Count == 0) await e.WriteLineAsync("Am Ziel liegt kein Core-Stand.");
                return (null, null, null, null);
            }
            if (Pick(stands, opts.GetValueOrDefault("at")) is not { } stand)
            { await e.WriteLineAsync(stands.Count == 0 ? "Am Ziel liegt kein Core-Stand." : $"Bis {opts["at"]} gibt es keinen Stand."); return (null, null, null, null); }
            await e.WriteLineAsync($"Stand vom {stand.Created.ToLocalTime():yyyy-MM-dd HH:mm}");
            var temp = StandReader.PrivateDir("dmoffice-restore-");
            var path = Path.Combine(temp, stand.Name + ".dmb");
            await remote.DownloadAsync(stand.Key, path, ct);
            return (path, key, keyFile, temp);
        }
    }

    private static (string Cmd, Dictionary<string, string> Opts, List<string> Others) Parse(string[] args)
    {
        var opts = new Dictionary<string, string>();
        var rest = new List<string>();
        for (var i = 1; i < args.Length; i++)
        {
            if (!args[i].StartsWith("--")) { rest.Add(args[i]); continue; }
            var name = args[i][2..];
            if (name == "trash") opts[name] = "1";
            else if (i + 1 < args.Length) opts[name] = args[++i];
        }
        return (args.Length > 0 ? args[0] : "", opts, rest);
    }

    private static string Line(bool dir, long size, string when, string path) =>
        $"{(dir ? "<Ordner>" : Size(size)),10}  {when,-19}  {path}";

    private static string Size(long b) => b < 1024 ? $"{b} B" : b < 1024 * 1024 ? $"{b / 1024.0:0.0} KB" : b < 1024L * 1024 * 1024 ? $"{b / 1024.0 / 1024:0.0} MB" : $"{b / 1024.0 / 1024 / 1024:0.0} GB";

    private static async Task<int> Ls(UserDb db, Dictionary<string, string> opts, TextWriter o, TextWriter e)
    {
        if (opts.TryGetValue("versions", out var file))
        {
            var rows = db.Query("SELECT v.id, v.size, v.modified FROM file_versions v JOIN files f ON f.fileid = v.fileid WHERE f.path = $p ORDER BY v.id DESC",
                r => (Id: r.GetInt64(0), Size: r.GetInt64(1), When: r.GetString(2)), ("$p", Norm(file)));
            foreach (var v in rows) await o.WriteLineAsync($"{v.Id,6}  {Size(v.Size),10}  {v.When}");
            if (rows.Count == 0) await e.WriteLineAsync("Keine früheren Versionen.");
            return 0;
        }
        if (opts.ContainsKey("trash"))
        {
            foreach (var t in db.Query("SELECT path, is_dir, size, deleted FROM file_trash ORDER BY deleted DESC", r => (Path: r.GetString(0), Dir: r.GetInt64(1) != 0, Size: r.GetInt64(2), When: r.GetString(3))))
                await o.WriteLineAsync(Line(t.Dir, t.Size, t.When, t.Path));
            return 0;
        }
        var folder = Norm(opts.GetValueOrDefault("path") ?? "");
        if (folder.Length > 0 && db.Scalar("SELECT 1 FROM files WHERE path = $p AND is_dir = 1", ("$p", folder)) == null)
        { await e.WriteLineAsync($"Den Ordner {folder} gibt es in diesem Stand nicht."); return 1; }
        foreach (var f in db.Query("SELECT path, is_dir, size, modified FROM files WHERE parent = $p ORDER BY is_dir DESC, path", r => (Path: r.GetString(0), Dir: r.GetInt64(1) != 0, Size: r.GetInt64(2), When: r.GetString(3)), ("$p", folder)))
            await o.WriteLineAsync(Line(f.Dir, f.Size, f.When, f.Path));
        return 0;
    }

    private static async Task Find(UserDb db, string text, TextWriter o)
    {
        var like = "%" + text.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";
        foreach (var f in db.Query("SELECT path, is_dir, size, modified FROM files WHERE path <> '' AND path LIKE $l ESCAPE '\\' ORDER BY path", r => (Path: r.GetString(0), Dir: r.GetInt64(1) != 0, Size: r.GetInt64(2), When: r.GetString(3)), ("$l", like)))
            await o.WriteLineAsync(Line(f.Dir, f.Size, f.When, f.Path));
        foreach (var t in db.Query("SELECT path, is_dir, size, deleted FROM file_trash WHERE path LIKE $l ESCAPE '\\' ORDER BY deleted DESC", r => (Path: r.GetString(0), Dir: r.GetInt64(1) != 0, Size: r.GetInt64(2), When: r.GetString(3)), ("$l", like)))
            await o.WriteLineAsync(Line(t.Dir, t.Size, t.When, t.Path + "  (Papierkorb)"));
    }

    private sealed record Item(string Rel, string? Blob, byte[]? Data, bool Dir);

    private static async Task<int> Get(StandReader reader, UserDb db, UserRecord user, string path, string outDir, Dictionary<string, string> opts, TextWriter o, TextWriter e, CancellationToken ct)
    {
        path = Norm(path);
        var items = opts.TryGetValue("version", out var version) ? Version(db, path, version)
            : opts.ContainsKey("trash") ? Trash(db, path)
            : Current(db, path);
        if (items.Count == 0) { await e.WriteLineAsync(path.Length == 0 ? $"Dateien von {user.Login} gibt es in diesem Stand nicht." : $"{path} gibt es in diesem Stand nicht."); return 1; }

        var config = reader.Config();
        var sources = new List<(IBlobRemote Remote, string? Prefix)>();
        try
        {
            if (opts.TryGetValue("files", out var folder)) sources.Add((new Storage.DriverRemote(new Storage.FolderDriver(Path.GetFullPath(folder))), StandPrefix(config)));
            else sources = StandReader.SourcesOf(config);
            if (opts.TryGetValue("prefix", out var p) && sources.Count > 0) sources[0] = (sources[0].Remote, p);
            var root = Path.GetFullPath(outDir);
            int written = 0, missing = 0;
            foreach (var item in items)
            {
                ct.ThrowIfCancellationRequested();
                var to = Path.GetFullPath(Path.Combine(root, item.Rel.Replace('/', Path.DirectorySeparatorChar)));
                if (!to.StartsWith(root.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar, StringComparison.Ordinal) && to != root) { missing++; await e.WriteLineAsync($"Überspringe {item.Rel}: Pfad außerhalb des Zielordners."); continue; }
                var directory = item.Dir ? to : Path.GetDirectoryName(to)!;
                if (!RestoreDirectory(directory))
                {
                    missing++;
                    await e.WriteLineAsync($"Überspringe {item.Rel}: Zielpfad enthält einen Dateisystemverweis.");
                    continue;
                }
                if (item.Dir) continue;
                if (File.Exists(to)) { missing++; await e.WriteLineAsync($"Überspringe {item.Rel}: Datei gibt es im Zielordner schon."); continue; }
                if (item.Blob == null)
                {
                    await using var target = new FileStream(to, FileMode.CreateNew, FileAccess.Write);
                    await target.WriteAsync(item.Data ?? [], ct);
                    written++;
                    continue;
                }
                IBlobRemote? remote = null;
                var key = "";
                foreach (var source in sources)
                {
                    key = S3Mirror.Prefix(source.Prefix) + user.Id + "/" + item.Blob[..2] + "/" + item.Blob;
                    if (await source.Remote.SizeAsync(key, ct) >= 0) { remote = source.Remote; break; }
                }
                if (remote == null) { missing++; await e.WriteLineAsync($"Inhalt fehlt am Ziel: {item.Rel}"); continue; }
                var raw = db.Blobs.RawTemp();
                await remote.DownloadAsync(key, raw, ct);
                try { db.Blobs.Adopt(item.Blob, raw); }
                catch (Exception x) when (x is CryptographicException or InvalidDataException) { missing++; await e.WriteLineAsync($"Inhalt beschädigt: {item.Rel}"); continue; }
                await using (var s = db.Blobs.OpenRead(item.Blob))
                await using (var f = new FileStream(to, FileMode.CreateNew, FileAccess.Write)) await s.CopyToAsync(f, ct);
                db.Blobs.Delete(item.Blob);
                written++;
                await o.WriteLineAsync(item.Rel);
            }
            await o.WriteLineAsync($"{written} Dateien geschrieben, {missing} nicht.");
            return missing > 0 ? 3 : 0;
        }
        finally { foreach (var source in sources) source.Remote.Dispose(); }
    }

    // Das Zielverzeichnis muss während der Wiederherstellung ausschließlich dem Betreiber zur Verfügung stehen.
    internal static bool RestoreDirectory(string path)
    {
        var parent = Path.GetDirectoryName(path);
        if (parent != null && !RestoreDirectory(parent)) return false;
        var directory = new DirectoryInfo(path);
        if (directory.LinkTarget != null) return false;
        if (!directory.Exists) directory.Create();
        directory.Refresh();
        return (directory.Attributes & FileAttributes.ReparsePoint) == 0;
    }

    private static string? StandPrefix(ServerConfig config)
    {
        var s = config.Current;
        return s.FilesBackup ? FilesBackup.PrefixOf(s) : s.S3Prefix;
    }

    private static string Norm(string path) => path.Replace('\\', '/').Trim('/');
    private static string Base(string path) => path[(path.LastIndexOf('/') + 1)..];

    private static List<Item> Current(UserDb db, string path)
    {
        var like = path.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "/%";
        var parent = path.Contains('/') ? path[..path.LastIndexOf('/')] : "";
        // Ohne Pfad: alles des Benutzers, ohne den Eintrag der Wurzel selbst
        return db.Query("SELECT path, is_dir, blob, data FROM files WHERE path <> '' AND ($p = '' OR path = $p OR path LIKE $l ESCAPE '\\') ORDER BY path",
            r => new Item(parent.Length == 0 ? r.GetString(0) : r.GetString(0)[(parent.Length + 1)..], r.IsDBNull(2) ? null : r.GetString(2), r.IsDBNull(3) ? null : (byte[])r[3], r.GetInt64(1) != 0),
            ("$p", path), ("$l", like));
    }

    private static List<Item> Trash(UserDb db, string path)
    {
        // Mehrfach gelöscht: der jüngste Eintrag
        if (db.Scalar("SELECT id FROM file_trash WHERE path = $p ORDER BY deleted DESC, id DESC LIMIT 1", ("$p", path)) is not long id) return [];
        var name = Base(path);
        return db.Query("SELECT rel, is_dir, blob, data FROM file_trash_items WHERE trash_id = $i ORDER BY rel",
            r => new Item(r.GetString(0).Length == 0 ? name : name + "/" + r.GetString(0), r.IsDBNull(2) ? null : r.GetString(2), r.IsDBNull(3) ? null : (byte[])r[3], r.GetInt64(1) != 0),
            ("$i", id));
    }

    private static List<Item> Version(UserDb db, string path, string version)
    {
        if (!long.TryParse(version, out var id)) throw new ArgumentException("--version braucht die Nummer aus „ls --versions“.");
        var name = $"{Path.GetFileNameWithoutExtension(Base(path))} (Version {id}){Path.GetExtension(Base(path))}";
        return db.Query("SELECT v.blob, v.data FROM file_versions v JOIN files f ON f.fileid = v.fileid WHERE f.path = $p AND v.id = $i",
            r => new Item(name, r.IsDBNull(0) ? null : r.GetString(0), r.IsDBNull(1) ? null : (byte[])r[1], false), ("$p", path), ("$i", id));
    }
}
