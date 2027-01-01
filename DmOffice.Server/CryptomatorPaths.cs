using System.Collections.Concurrent;
using System.IO.Compression;
using System.Security.Claims;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Net.Http.Headers;
using DmOffice.Core;
using DmOffice.Core.Cryptomator;
using DmOffice.Dav;

namespace DmOffice;

/// <summary>
/// Eigene Cryptomator-Tresore in der Dateiablage öffnen (docs/tresor-cryptomator-konzept.md, Stufe 3b): ein Ordner mit
/// vault.cryptomator. Entsperrt mit dem Passwort, der Masterkey liegt nur im Arbeitsspeicher - je Person und Zugang (App-Gerät
/// bzw. Browser), bis „Sperren“, Abmelden oder <see cref="Idle"/> ohne Nutzung. Kein Übernehmen (Entscheidung 8): die Dateien
/// bleiben, wo und wie sie sind, Cryptomator-Apps können sie weiter öffnen. Pfade: „cmv:/Ordner/Tresor/Unterordner/Datei“.
/// </summary>
public static class CryptomatorPaths
{
    public const string Prefix = "cmv:";
    public static TimeSpan Idle { get; set; } = TimeSpan.FromMinutes(30);

    public static bool Is(string? path) => path != null && path.StartsWith(Prefix, StringComparison.Ordinal);

    private sealed class Open
    {
        public required string User;
        public required string Root;
        public required CryptomatorVault Vault;
        public DateTime Used;
        private int _running;
        private bool _closed;
        /// <summary>Treiber des externen Ordners (Tresor dort), wird mit dem Tresor geschlossen.</summary>
        public IDisposable? Owned;
        /// <summary>Externer Ordner nur zum Lesen eingebunden: auch im Tresor darin nichts schreiben.</summary>
        public bool ReadOnly;
        /// <summary>Was in diesem Tresor gerade geschrieben wird - gemeinsam für alle Browser und Geräte der Person.</summary>
        public Writers Writing => AllWriters.GetOrAdd(User[..User.IndexOf('|')] + "|" + Root, _ => new Writers());

        /// <summary>Ein Vorgang beginnt; false, wenn der Tresor inzwischen gesperrt ist.</summary>
        public bool Enter() { lock (this) { if (_closed) return false; _running++; return true; } }

        public void Leave()
        {
            lock (this) { Used = DateTime.UtcNow; if (--_running > 0 || !_closed) return; }
            Discard();
        }

        /// <summary>Sperren: Neues kommt nicht mehr hinein. Die Schlüssel gehen mit dem letzten laufenden Vorgang - vorher verworfen,
        /// schriebe er Dateien, die sich nicht mehr lesen lassen.</summary>
        public void Close()
        {
            lock (this) { if (_closed) return; _closed = true; if (_running > 0) return; }
            Discard();
        }

        public bool Unused(DateTime now) { lock (this) return _running == 0 && now - Used > Idle; }

        private void Discard() { Vault.Dispose(); Owned?.Dispose(); }
    }

    private static readonly ConcurrentDictionary<string, Writers> AllWriters = new();

    /// <summary>Orte, an denen gerade geschrieben wird. Wer nach dem Kopieren die Quelle löscht, hält solange die Sperre (lock) und lässt
    /// Ordner stehen, in die noch etwas kommt.</summary>
    private sealed class Writers
    {
        private readonly List<string> _at = [];
        public IDisposable Enter(string inner)
        {
            lock (this) _at.Add(inner);
            return new Entered(this, inner);
        }
        /// <summary>Wird gerade an diesem Ort oder darunter geschrieben?</summary>
        public bool At(string inner) { lock (this) return _at.Any(p => string.Equals(p, inner, StringComparison.OrdinalIgnoreCase) || p.StartsWith(inner + "/", StringComparison.OrdinalIgnoreCase)); }

        private sealed class Entered(Writers all, string inner) : IDisposable
        {
            private int _done;
            public void Dispose() { if (Interlocked.Exchange(ref _done, 1) == 0) lock (all) all._at.Remove(inner); }
        }
    }

    /// <summary>Hält den Tresor offen, bis die Antwort fertig ist - auch beim Herunterladen, das erst nach dem Aufruf beginnt.</summary>
    private sealed class Lease(Open open) : IDisposable
    {
        private int _done;
        public void Dispose() { if (Interlocked.Exchange(ref _done, 1) == 0) open.Leave(); }
    }

    private static void Hold(HttpContext http, Open open)
    {
        if (http.Items.ContainsKey(open)) return;
        if (!open.Enter()) throw new VaultLockedException();
        http.Items[open] = true;
        http.Response.RegisterForDispose(new Lease(open));
    }

    /// <summary>Tresor in einem externen Ordner: Wurzel „x:Kennung/Pfad“ (sonst ein Pfad der eigenen Ablage).</summary>
    public const string ExtPrefix = "x:";
    public static string ExtRoot(string mount, string path) => ExtPrefix + mount + (path.Length == 0 ? "" : "/" + path);
    private static (string Mount, string Path)? ParseExt(string root)
    {
        if (!root.StartsWith(ExtPrefix, StringComparison.Ordinal)) return null;
        var rest = root[ExtPrefix.Length..];
        var i = rest.IndexOf('/');
        return i < 0 ? (rest, "") : (rest[..i], rest[(i + 1)..]);
    }
    private static string Norm(string root) => ParseExt(root) is { } x ? ExtRoot(x.Mount, Storage.StoragePath.Clean(x.Path)) : FileStore.Normalize(root);

    private static readonly ConcurrentDictionary<string, Open> Unlocked = new();

    /// <summary>Zugang: App-Gerät oder dieser Browser (Kennung im Cookie wie beim Tresor) - nicht alle Browser der Person.</summary>
    private static string Access(HttpContext http, bool create = false)
    {
        var user = http.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? throw new UnauthorizedAccessException();
        if (Auth.DeviceOf(http) is { } d) return user + "|a:" + d;
        return user + "|c:" + (Tresor.BrowserToken(http, create) ?? "-");
    }

    private static string Key(HttpContext http, string root) => Access(http) + "|" + root;

    private static void Sweep()
    {
        var now = DateTime.UtcNow;
        foreach (var (k, o) in Unlocked.ToArray())
            if (o.Unused(now) && Unlocked.TryRemove(k, out var gone)) gone.Close();
    }

    /// <summary>Ist dieser Ordner der eigenen Ablage ein Cryptomator-Tresor (vault.cryptomator und d/ darin)?</summary>
    public static bool IsVault(UserDb db, string path) =>
        FileStore.Get(db, Join(path, VaultConfig.FileName)) is { IsDir: false } && FileStore.Get(db, Join(path, VaultNames.DataDir)) is { IsDir: true };

    private static string Join(string a, string b) => a.Length == 0 ? b : a + "/" + b;

    /// <summary>Gerade für diesen Zugang entsperrt?</summary>
    public static bool IsUnlocked(HttpContext http, string root) { Sweep(); return Unlocked.ContainsKey(Key(http, root)); }

    /// <summary>Liegt in diesem Ordner (Einträge eines externen Ordners) ein Cryptomator-Tresor?</summary>
    public static bool LooksLikeVault(IEnumerable<(string Name, bool IsDir)> entries) =>
        entries.Any(e => !e.IsDir && e.Name == VaultConfig.FileName) && entries.Any(e => e.IsDir && e.Name == VaultNames.DataDir);

    private static readonly SemaphoreSlim UnlockGate = new(2);

    public static IResult Unlock(HttpContext http, string root, string password)
    {
        var db = http.Space().Db;
        root = Norm(root);
        // Der System-Tresor hat seinen eigenen Weg mit Geräteliste und „Auf allen Geräten schließen“ (/api/tresor/open)
        if (FileStore.InRoot(root, FileStore.SystemVault) || FileStore.InRoot(root, FileStore.OldSystemVault))
            return Results.BadRequest(new { error = "Den Tresor entsperrst du über „Tresor“ in den Dateien." });
        var failKey = "cmv:" + http.Space().User.Id;
        if (Auth.Blocked(failKey)) return Results.Json(new { error = "Zu viele Versuche, bitte kurz warten." }, statusCode: 429);
        IVaultFiles files;
        IDisposable? owned = null;
        var readOnly = false;
        if (ParseExt(root) is { } ext)
        {
            // Externer Ordner: über den Treiber des Ziels; ohne vault.cryptomator und d/ kein Tresor
            var (driver, ro) = Storage.ExternalFolders.Open(http.Space(), http.RequestServices.GetRequiredService<ServerConfig>(), ext.Mount);
            readOnly = ro;
            var df = new Storage.DriverVaultFiles(driver, ext.Path);
            if (!df.FileExists(VaultConfig.FileName) || !df.DirExists(VaultNames.DataDir)) { df.Dispose(); throw new KeyNotFoundException("Dort liegt kein Cryptomator-Tresor."); }
            files = df; owned = df;
        }
        else
        {
            if (!IsVault(db, root)) throw new KeyNotFoundException("Dort liegt kein Cryptomator-Tresor.");
            files = new FileStoreVaultFiles(db, root);
        }
        var kid = VaultConfig.KidOf(System.Text.Encoding.ASCII.GetString(files.ReadAll(VaultConfig.FileName)));
        if (kid != VaultConfig.MasterkeyKid)
        {
            owned?.Dispose();
            return Results.BadRequest(new { error = "Dieser Tresor wird über Cryptomator Hub entsperrt - das geht in dmOffice nicht." });
        }
        CryptomatorVault? vault;
        // scrypt braucht je Entsperren bis 64 MiB: höchstens zwei gleichzeitig, wie beim eingebauten Tresor
        if (!UnlockGate.Wait(TimeSpan.FromSeconds(30))) { owned?.Dispose(); return Results.Json(new { error = "Zu viele Versuche, bitte kurz warten." }, statusCode: 429); }
        try
        {
            vault =
                CryptomatorVault.Open(files, password);
        }
        catch (FormatException ex) { owned?.Dispose(); return Results.BadRequest(new { error = ex.Message }); }
        finally { UnlockGate.Release(); }
        if (vault == null)
        {
            owned?.Dispose();
            Auth.Failed(failKey, "Passwort eines Cryptomator-Tresors");
            return Results.BadRequest(new { error = "Das Passwort stimmt nicht." });
        }
        Auth.Succeeded(failKey);
        Sweep();
        var key = Access(http, create: true) + "|" + root;
        if (Unlocked.TryRemove(key, out var old)) old.Close();
        Unlocked[key] = new Open { User = Access(http), Root = root, Vault = vault, Used = DateTime.UtcNow, Owned = owned, ReadOnly = readOnly };
        return Results.Ok(new { path = Show(root, "") });
    }

    /// <summary>Legt die Kennung dieses Browsers an, wenn er noch keine hat; entsperrt nichts.</summary>
    public static void Device(HttpContext http) => Access(http, create: true);

    public static void Lock(HttpContext http, string root)
    {
        if (Unlocked.TryRemove(Key(http, Norm(root)), out var o)) o.Close();
    }

    /// <summary>Alle entsperrten Tresore dieses Zugangs sperren (Abmelden in diesem Browser).</summary>
    public static void LockAccess(HttpContext http)
    {
        if (http.User.FindFirstValue(ClaimTypes.NameIdentifier) is null) return;
        var prefix = Access(http) + "|";
        foreach (var (k, o) in Unlocked.ToArray())
            if (k.StartsWith(prefix, StringComparison.Ordinal) && Unlocked.TryRemove(k, out var gone)) gone.Close();
    }

    /// <summary>Schreiben: nicht in einem Tresor, dessen externer Ordner nur zum Lesen eingebunden ist.</summary>
    private static (Open Open, string Inner) Writable(HttpContext http, string path)
    {
        var r = Resolve(http, path);
        if (r.Open.ReadOnly) throw new UnauthorizedAccessException("Der Ordner ist nur zum Lesen eingebunden.");
        return r;
    }

    /// <summary>Alle entsperrten Tresore einer Person sperren (Abmelden, Konto gesperrt).</summary>
    public static void LockAll(string userId)
    {
        foreach (var (k, o) in Unlocked.ToArray())
            if (k.StartsWith(userId + "|", StringComparison.Ordinal) && Unlocked.TryRemove(k, out var gone)) gone.Close();
    }

    public static string Show(string root, string inner) => Prefix + "/" + root + (inner.Length == 0 ? "" : "/" + inner);

    /// <summary>Entsperrter Tresor zum Pfad und der Pfad darin ("" = Wurzel des Tresors). Gesperrt: 423.</summary>
    private static (Open Open, string Inner) Resolve(HttpContext http, string path)
    {
        Sweep();
        var rel = path[Prefix.Length..].Trim('/');
        if (rel.Split('/').Any(p => p is "" or "." or "..")) throw new ArgumentException("Ungültiger Pfad.");
        var access = Access(http) + "|";
        // Längster passender Tresor (ein Tresor kann in einem Ordner eines anderen liegen - dann gilt der innere)
        var hit = Unlocked.Where(x => x.Key.StartsWith(access, StringComparison.Ordinal) && (rel == x.Value.Root || rel.StartsWith(x.Value.Root + "/", StringComparison.Ordinal)))
            .OrderByDescending(x => x.Value.Root.Length).Select(x => x.Value).FirstOrDefault()
            ?? throw new VaultLockedException();
        Hold(http, hit);
        hit.Used = DateTime.UtcNow;
        // Jeder Weg in einen entsperrten Tresor kommt hier vorbei: Was die Anfrage liefert, kann daraus stammen
        PdfPages.MarkSealed(http);
        return (hit, rel == hit.Root ? "" : rel[(hit.Root.Length + 1)..]);
    }

    private static string Abs(string inner) => "/" + inner;

    private static object Item(Open o, string inner, CryptomatorVault.Entry e)
    {
        var at = e.Modified;
        var path = Show(o.Root, inner);
        return FilesApi.Item(new FileEntry(path, e.IsDir, e.Size, at.Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture),
            e.IsDir ? null : DavServer.Mime(e.Name), at, at));
    }

    private static CryptomatorVault.Entry EntryAt(Open o, string inner)
    {
        if (inner.Length == 0) return new CryptomatorVault.Entry(o.Root[(o.Root.LastIndexOf('/') + 1)..], true, 0, DateTime.UtcNow);
        var parent = inner.Contains('/') ? inner[..inner.LastIndexOf('/')] : "";
        var name = inner[(inner.LastIndexOf('/') + 1)..];
        return o.Vault.List(Abs(parent)).FirstOrDefault(e => e.Name == name) ?? throw new KeyNotFoundException("Nicht gefunden.");
    }

    // ---------------- Lesen ----------------

    public static object List(HttpContext http, string path)
    {
        var (o, inner) = Resolve(http, path);
        var db = http.Space().Db;
        IEnumerable<CryptomatorVault.Entry> entries = o.Vault.List(Abs(inner));
        // Verwaltungsdaten von dmOffice aus der Zeit vor der Umstellung: ohne Nutzen für den Benutzer
        return new
        {
            path = Show(o.Root, inner),
            usage = FileStore.Usage(db), trash = FileStore.TrashUsage(db), versions = FileStore.VersionUsage(db), quota = FileStore.Quota(db), used = UserStorage.Used(db),
            favorite = false, canWrite = true, owner = (string?)null, mount = (string?)null, showOnly = false,
            vaultRoot = o.Root,
            items = entries.Select(e => Item(o, Join(inner, e.Name), e)),
        };
    }

    public static object Info(HttpContext http, string path)
    {
        var (o, inner) = Resolve(http, path);
        var e = EntryAt(o, inner);
        long size = e.IsDir ? 0 : e.Size;
        int nFiles = 0, nFolders = 0;
        void Walk(string dir)
        {
            foreach (var c in o.Vault.List(Abs(dir)))
                if (c.IsDir) { nFolders++; Walk(Join(dir, c.Name)); } else { nFiles++; size += c.Size; }
        }
        if (e.IsDir) Walk(inner);
        return new
        {
            item = Item(o, inner, e), sha256 = (string?)null, size, files = nFiles, folders = nFolders,
            versions = Array.Empty<object>(), links = Array.Empty<object>(), people = Array.Empty<object>(),
            canWrite = true, showOnly = false, owner = (string?)null, vaultRoot = o.Root,
        };
    }

    public static IResult Download(HttpContext http, string path, bool inline)
    {
        var (o, inner) = Resolve(http, path);
        var e = EntryAt(o, inner);
        if (e.IsDir) throw new ArgumentException("Ordner lassen sich nicht herunterladen.");
        http.Response.Headers.CacheControl = "no-store";
        // Seitenbilder einer PDF von hier: nicht zwischenspeichern, nur im Arbeitsspeicher rechnen
        PdfPages.MarkSealed(http);
        var (mime, download) = FilesApi.Shown(http, null, e.Name, inline);
        return Results.Stream(o.Vault.OpenRead(Abs(inner)), mime, download, enableRangeProcessing: true);
    }

    public static IResult Thumb(HttpContext http, string path, int? size)
    {
        var (o, inner) = Resolve(http, path);
        var e = EntryAt(o, inner);
        if (e.IsDir || Thumbs.KindOf(e.Name, DavServer.Mime(e.Name)) == Thumbs.Kind.None) return Results.NotFound();
        using var s = o.Vault.OpenRead(Abs(inner));
        using var m = new MemoryStream();
        s.CopyTo(m);
        var px = Thumbs.Snap(size ?? Thumbs.Small);
        var webp = Thumbs.IsRaw(e.Name) ? Thumbs.FromRaw(m.ToArray(), px) : Thumbs.FromBytes(m.ToArray(), px);
        http.Response.Headers.CacheControl = "private, no-store";
        return webp == null ? Results.NotFound() : Results.Bytes(webp, "image/webp");
    }

    public static long SizeOf(HttpContext http, string path)
    {
        var (o, inner) = Resolve(http, path);
        var e = EntryAt(o, inner);
        long Walk(string dir) => o.Vault.List(Abs(dir)).Sum(c => c.IsDir ? Walk(Join(dir, c.Name)) : c.Size);
        return e.IsDir ? Walk(inner) : e.Size;
    }

    public static bool Exists(HttpContext http, string path)
    {
        try { var (o, inner) = Resolve(http, path); EntryAt(o, inner); return true; }
        catch (KeyNotFoundException) { return false; }
    }

    // ---------------- Ändern ----------------

    public static IResult Mkdir(HttpContext http, string path)
    {
        var (o, inner) = Writable(http, path);
        if (inner.Length == 0) return Results.Conflict(new { error = "Diesen Namen gibt es dort schon." });
        using var writing = o.Writing.Enter(inner);
        try { o.Vault.CreateDirectory(Abs(inner)); }
        catch (IOException) { return Results.Conflict(new { error = "Diesen Namen gibt es dort schon." }); }
        return Results.Ok(new { path = Show(o.Root, inner) });
    }

    public static void Delete(HttpContext http, IEnumerable<string> paths)
    {
        foreach (var p in paths)
        {
            var (o, inner) = Writable(http, p);
            if (inner.Length == 0) throw new ArgumentException("Den Tresor selbst bitte in „Meine Dateien“ löschen.");
            o.Vault.Delete(Abs(inner));
        }
        UserStorage.Refresh(http.Space().Db);
    }

    /// <summary>Textdatei im Cryptomator-Tresor speichern (Texteditor, neue Textdatei); etag = Änderungszeit in Ticks, wie die Liste sie zeigt.</summary>
    public static async Task<IResult> SaveText(HttpContext http, string path, byte[] data, string? etag, bool create, CancellationToken ct)
    {
        var (o, inner) = Writable(http, path);
        if (inner.Length == 0) throw new ArgumentException("Ungültiger Pfad.");
        using var writing = o.Writing.Enter(inner);
        CryptomatorVault.Entry? now = null;
        try { now = EntryAt(o, inner); } catch (KeyNotFoundException) { }
        if (create && now != null) return Results.Conflict(new { error = "Gibt es schon.", conflict = true });
        if (!create)
        {
            if (now is not { IsDir: false }) throw new KeyNotFoundException("Nicht gefunden.");
            if (etag != null && etag != now.Modified.Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture))
                return Results.Conflict(new { error = "Die Datei wurde inzwischen geändert.", conflict = true });
        }
        await Put(o, inner, new MemoryStream(data), ct);
        return Results.Ok(new { path = Show(o.Root, inner), etag = EntryAt(o, inner).Modified.Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture) });
    }

    public static async Task<(object? Entry, IResult? Error)> StoreOne(HttpContext http, string dirPath, string fileName, Stream body, string? conflict, CancellationToken ct)
    {
        var (o, dir) = Writable(http, dirPath);
        var name = fileName.Replace('\\', '/').Trim('/');
        var parts = name.Split('/', StringSplitOptions.RemoveEmptyEntries);
        using var writing = o.Writing.Enter(Join(dir, string.Join('/', parts)));
        foreach (var sub in parts[..^1])
        {
            dir = Join(dir, TresorFiles.CleanName(sub));
            if (o.Vault.DirIdOf(Abs(dir)) == null) o.Vault.CreateDirectory(Abs(dir));
        }
        var leaf = TresorFiles.CleanName(parts[^1]);
        var exists = o.Vault.List(Abs(dir)).Any(e => e.Name == leaf);
        if (exists && conflict == "skip") return (null, null);
        if (exists && conflict == "fail") return (null, Results.Conflict(new { error = "Am Ziel gibt es das schon.", conflict = true, path = Show(o.Root, Join(dir, leaf)) }));
        if (exists && conflict == "rename") leaf = FreeName(o.Vault, dir, leaf);
        await Put(o, Join(dir, leaf), body, ct);
        return (Item(o, Join(dir, leaf), EntryAt(o, Join(dir, leaf))), null);
    }

    /// <summary>Datei schreiben. Die eigene Ablage tauscht den Inhalt erst, wenn er ganz da ist; ein externer Speicher überschreibt
    /// womöglich an Ort und Stelle - dort liegt der neue Inhalt erst unter einem Zwischennamen.</summary>
    private static async Task Put(Open o, string inner, Stream body, CancellationToken ct)
    {
        if (o.Owned == null || o.Vault.CipherFileOf(Abs(inner)) == null) { await o.Vault.WriteAsync(Abs(inner), body, ct); return; }
        var (dir, name) = Split(inner);
        var target = Join(dir, FreeName(o.Vault, dir, name));
        try
        {
            await o.Vault.WriteAsync(Abs(target), body, ct);
            Swap(o.Vault, target, inner, inner);
        }
        catch (Exception) { RemovePartial(o.Vault, target); throw; }
    }

    public static async Task<IResult> Upload(HttpContext http, string path, string? conflict, HttpRequest request, CancellationToken ct)
    {
        var written = new List<object>();
        await foreach (var file in MultipartUpload.Files(request, ct))
        {
            var (entry, error) = await StoreOne(http, path, file.FileName, file.Body, conflict, ct);
            if (error != null) return error;
            if (entry != null) written.Add(entry);
        }
        UserStorage.Refresh(http.Space().Db);
        return Results.Ok(new { files = written });
    }

    private static (string Dir, string Name) Split(string inner) =>
        (inner.Contains('/') ? inner[..inner.LastIndexOf('/')] : "", inner[(inner.LastIndexOf('/') + 1)..]);

    private static string FreeName(CryptomatorVault v, string dir, string name)
    {
        var taken = v.List(Abs(dir)).Select(e => e.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (!taken.Contains(name)) return name;
        var ext = Path.GetExtension(name);
        var stem = name[..^ext.Length];
        for (var i = 2; ; i++) if (!taken.Contains($"{stem} ({i}){ext}")) return $"{stem} ({i}){ext}";
    }

    /// <summary>
    /// „Ersetzen“: fresh liegt vollständig im Tresor und bekommt den Namen final. Das Alte rückt dafür beiseite und wird erst gelöscht,
    /// wenn das Neue an seinem Platz ist. Scheitert ein Schritt, liegen beide wieder da, wo sie waren. Gelingt auch das nicht, nennt der
    /// Fehler den Namen, unter dem das Alte liegt.
    /// </summary>
    internal static void Swap(CryptomatorVault v, string fresh, string old, string final)
    {
        var (dir, name) = Split(old);
        var aside = Join(dir, FreeName(v, dir, name));
        try { MoveSure(v, old, aside); }
        catch (Exception e)
        {
            bool still;
            try { still = Exists(v, old); } catch (Exception) { still = false; }
            if (still) throw;
            throw new IOException(TresorFileStore.SwapUnsure + Split(aside).Name, e);
        }
        var placed = false;
        try
        {
            MoveSure(v, fresh, final);
            placed = true;
            v.Delete(Abs(aside));
        }
        catch (Exception e)
        {
            try
            {
                // Der Eintrag ist schon weg, nur sein Inhalt ließ sich nicht ganz entfernen: Das Neue bleibt
                if (placed && !Exists(v, aside)) return;
                if (placed) MoveSure(v, final, fresh);
                MoveSure(v, aside, old);
            }
            catch (Exception) { throw new IOException(TresorFileStore.SwapAside + Split(aside).Name, e); }
            throw;
        }
    }

    /// <summary>Umbenennen auf einem Speicher, dessen Antwort ausbleiben kann (Zeitüberschreitung): Liegt der Eintrag danach nur noch
    /// unter dem neuen Namen, hat es geklappt.</summary>
    private static void MoveSure(CryptomatorVault v, string from, string to)
    {
        try { v.Move(Abs(from), Abs(to)); }
        catch (Exception)
        {
            bool done;
            try { done = !Exists(v, from) && Exists(v, to); } catch (Exception) { done = false; }
            if (!done) throw;
        }
    }

    /// <summary>Verschieben/Kopieren mit mindestens einer Seite in einem entsperrten Tresor; die andere Seite: derselbe Tresor oder die eigene Ablage.</summary>
    public static async Task<IResult> Move(HttpContext http, string from, string to, bool copy, string? conflict, CancellationToken ct)
    {
        if (TresorPaths.Is(from) || TresorPaths.Is(to))
            return Results.BadRequest(new { error = "Zwischen Tresor und Cryptomator-Tresor bitte über „Meine Dateien“." });
        if (Is(from) && Is(to))
        {
            var (a, ai) = copy ? Resolve(http, from) : Writable(http, from);
            var (b, bi) = Writable(http, to);
            if (a != b) return Results.BadRequest(new { error = "Zwischen zwei Cryptomator-Tresoren bitte über „Meine Dateien“." });
            using var writing = b.Writing.Enter(bi);
            using var leaving = copy ? null : a.Writing.Enter(ai);
            var dir = bi.Contains('/') ? bi[..bi.LastIndexOf('/')] : "";
            var name = bi[(bi.LastIndexOf('/') + 1)..];
            string? replaced = null;
            // Das Vorhandene so, wie es im Tresor heißt - unter dem gewünschten Namen steht es vielleicht in anderer Schreibweise
            var existing = Exists(a.Vault, bi) ? Join(dir, ActualName(a, dir, name)) : null;
            // Nur Groß- und Kleinschreibung ändert sich: Das Vorhandene ist die Quelle selbst, sie wird umbenannt und nichts ersetzt
            if (!copy && existing == ai && bi != ai) existing = null;
            if (existing != null)
            {
                if (conflict == "skip") return Results.Ok(new { path = to, skipped = true });
                if (conflict == "rename") name = FreeName(a.Vault, dir, name);
                else if (conflict == "replace")
                {
                    // Ziel = Quelle oder ein Ordner, der die Quelle enthält: Ersetzen würde die Quelle selbst löschen
                    if (TresorPaths.SelfOrAncestor(existing, ai))
                        return Results.BadRequest(new { error = "Quelle und Ziel sind dieselbe Datei oder der Zielordner enthält die Quelle. Nichts ersetzt." });
                    // Das Vorhandene geht erst, wenn das Neue vollständig daneben liegt (hier gibt es keinen Papierkorb)
                    EntryAt(a, ai);
                    replaced = existing;
                    if (copy) name = FreeName(a.Vault, dir, name);
                }
                else return Results.Conflict(new { error = "Am Ziel gibt es das schon.", conflict = true, folder = a.Vault.IsDirectory(Abs(existing)), path = to });
            }
            var target = Join(dir, name);
            if (target.StartsWith(ai + "/", StringComparison.OrdinalIgnoreCase))
                return Results.BadRequest(new { error = "Ein Ordner lässt sich nicht in sich selbst verschieben oder kopieren." });
            if (copy)
            {
                try
                {
                    await CopyWithin(a, ai, target, replaced != null, ct);
                    if (replaced != null) { Swap(a.Vault, target, replaced, bi); target = bi; }
                }
                catch (Exception) { RemovePartial(a.Vault, target); throw; }
            }
            else if (replaced != null) Swap(a.Vault, ai, replaced, target);
            else a.Vault.Move(Abs(ai), Abs(target));
            return Results.Ok(new { path = Show(a.Root, target), skipped = false, replaced = (long?)null, copied = false });
        }
        if (Is(from))
        {
            // Herausnehmen in die Ablage
            var (o, inner) = copy ? Resolve(http, from) : Writable(http, from);
            var loc = FilesApi.Loc(http, to).Creatable();
            var at = loc.Path;
            var replace = false;
            if (FileStore.Get(loc.Db, at) != null)
            {
                if (conflict == "skip") return Results.Ok(new { path = to, skipped = true });
                if (conflict == "rename") at = FileStore.FreeName(loc.Db, at);
                else if (conflict == "replace") { replace = true; at = FileStore.FreeName(loc.Db, at); }
                else return Results.Conflict(new { error = "Am Ziel gibt es das schon.", conflict = true, folder = FileStore.Get(loc.Db, at) is { IsDir: true }, path = to });
            }
            Taken taken;
            var written = new Dictionary<string, string?>();
            try
            {
                taken = await CopyOut(o, copy ? null : http.Space().Db, inner, loc.Db, at, !copy, written, ct);
                // Erst jetzt liegt das Neue vollständig da: das Ersetzte geht in den Papierkorb, das Neue rückt an seine Stelle
                if (replace) FileStore.MoveOrCopy(loc.Db, at, loc.Path, overwrite: true, copy: false);
            }
            catch (Exception)
            {
                // Teilkopie am Ziel wieder weg, endgültig - sie kam aus dem Tresor. Nur das selbst Geschriebene
                try { if (written.Count > 0) FileStore.DeleteCopied(loc.Db, at, written); }
                catch (Exception) { /* der ursprüngliche Fehler zählt */ }
                throw;
            }
            if (replace) at = loc.Path;
            var kept = copy ? [] : DeleteCopied(o, http.Space().Db, taken).Select(p => Show(o.Root, p)).ToList();
            UserStorage.Refresh(http.Space().Db);
            if (kept.Count > 0) return TresorPaths.Kept(loc.Show(at), kept);
            return Results.Ok(new { path = loc.Show(at), skipped = false, replaced = (long?)null, copied = false });
        }
        {
            // Aus der Ablage hinein: das Original geht beim Verschieben endgültig (nicht in den Papierkorb)
            var (o, inner) = Writable(http, to);
            using var writing = o.Writing.Enter(inner);
            var src = FilesApi.Loc(http, from);
            // Aus einem geteilten Ordner heraus wird kopiert - das Original bleibt beim Besitzer
            var copiedOut = !copy && src.Shared;
            copy |= copiedOut;
            if (copy) src.NotShowOnly("kopieren"); else src.Changeable();
            var entry = FileStore.Get(src.Db, src.Path) ?? throw new KeyNotFoundException("Nicht gefunden.");
            var dir = inner.Contains('/') ? inner[..inner.LastIndexOf('/')] : "";
            var name = inner[(inner.LastIndexOf('/') + 1)..];
            string? replaced = null;
            if (Exists(o.Vault, inner))
            {
                if (conflict == "skip") return Results.Ok(new { path = to, skipped = true });
                if (conflict == "rename") name = FreeName(o.Vault, dir, name);
                else if (conflict == "replace")
                {
                    if (inner.Length == 0) throw new ArgumentException("Ungültiges Ziel.");
                    replaced = Join(dir, ActualName(o, dir, name));
                    name = FreeName(o.Vault, dir, name);
                }
                else return Results.Conflict(new { error = "Am Ziel gibt es das schon.", conflict = true, folder = o.Vault.IsDirectory(Abs(Join(dir, ActualName(o, dir, name)))), path = to });
            }
            var target = Join(dir, name);
            // Was danach gelöscht wird (Original, Ersetztes), geht erst, wenn sich das Neue aus dem Tresor zurücklesen lässt
            var check = !copy || replaced != null;
            var taken = new Dictionary<string, string?>();
            try
            {
                // [feature:dmdoc]
                await CopyIn(o, src, entry, target, check, taken, ct, DmOffice.Dav.DocPublic.For(src));
                // [feature:dmdoc:else]
                // await CopyIn(o, src, entry, target, check, taken, ct);
                // [/feature:dmdoc]
                if (replaced != null) { Swap(o.Vault, target, replaced, inner); target = inner; }
            }
            catch (Exception) { RemovePartial(o.Vault, target); throw; }
            var kept = copy ? [] : FileStore.DeleteCopied(src.Db, src.Path, taken).Select(src.Show).ToList();
            UserStorage.Refresh(http.Space().Db);
            if (kept.Count > 0) return TresorPaths.Kept(Show(o.Root, target), kept);
            return Results.Ok(new { path = Show(o.Root, target), skipped = false, replaced = (long?)null, copied = copiedOut });
        }
    }

    /// <summary>Teilkopie im Cryptomator-Tresor nach einem Abbruch entfernen (der Name war vorher frei). Wirft nie.</summary>
    private static void RemovePartial(CryptomatorVault v, string target)
    {
        try { if (Exists(v, target)) v.Delete(Abs(target), discard: true); }
        catch (Exception) { /* der ursprüngliche Fehler zählt */ }
    }

    /// <summary>
    /// Datei in den Tresor schreiben. check: danach zurücklesen und mit dem Gelesenen vergleichen; stimmt es nicht überein, ein Fehler,
    /// damit der Aufrufer nichts löscht.
    /// </summary>
    internal static async Task WriteAsync(CryptomatorVault v, string target, Stream source, bool check, CancellationToken ct)
    {
        if (!check) { await v.WriteAsync(Abs(target), source, ct); return; }
        using var read = new HashingStream(source);
        await v.WriteAsync(Abs(target), read, ct);
        await RequireSame(read, () => v.OpenRead(Abs(target)), ct);
    }

    internal const string NotReadBack = "Die neue Datei ließ sich nicht vollständig zurücklesen. Es wurde nichts gelöscht.";

    /// <summary>Das Geschriebene zurücklesen (open) und mit dem vergleichen, was beim Schreiben durch written lief; sonst ein Fehler.</summary>
    internal static async Task RequireSame(HashingStream written, Func<Stream> open, CancellationToken ct)
    {
        byte[] back;
        try
        {
            await using var s = open();
            back = await System.Security.Cryptography.SHA256.HashDataAsync(s, ct);
        }
        catch (Exception e) when (e is IOException or FormatException or KeyNotFoundException or System.Security.Cryptography.CryptographicException) { throw new IOException(NotReadBack, e); }
        if (!back.AsSpan().SequenceEqual(written.Hash())) throw new IOException(NotReadBack);
    }

    /// <summary>Liest die Quelle durch und rechnet ihre Prüfsumme mit. Länge und Stand bleiben sichtbar - externe Speicher teilen danach
    /// große Dateien auf.</summary>
    internal sealed class HashingStream(Stream inner) : Stream
    {
        private readonly System.Security.Cryptography.IncrementalHash _hash =
            System.Security.Cryptography.IncrementalHash.CreateHash(System.Security.Cryptography.HashAlgorithmName.SHA256);
        public byte[] Hash() => _hash.GetHashAndReset();
        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));
        public override int Read(Span<byte> buffer)
        {
            var n = inner.Read(buffer);
            _hash.AppendData(buffer[..n]);
            return n;
        }
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default)
        {
            var n = await inner.ReadAsync(buffer, ct);
            _hash.AppendData(buffer.Span[..n]);
            return n;
        }
        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken ct) => ReadAsync(buffer.AsMemory(offset, count), ct).AsTask();
        public override bool CanRead => true;
        public override bool CanSeek => inner.CanSeek;
        public override bool CanWrite => false;
        public override long Length => inner.Length;
        public override long Position { get => inner.Position; set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        protected override void Dispose(bool disposing) { if (disposing) _hash.Dispose(); base.Dispose(disposing); }
    }

    /// <summary>Der Name, wie er im Tresor steht: der genau gleiche, sonst einer in anderer Groß- und Kleinschreibung (beide können
    /// nebeneinander liegen).</summary>
    private static string ActualName(Open o, string dir, string name)
    {
        var same = o.Vault.List(Abs(dir)).Select(e => e.Name).Where(n => string.Equals(n, name, StringComparison.OrdinalIgnoreCase)).ToList();
        return same.Contains(name) ? name : same.FirstOrDefault() ?? name;
    }

    private static bool Exists(CryptomatorVault v, string inner)
    {
        if (inner.Length == 0) return true;
        var (parent, name) = Split(inner);
        return v.List(Abs(parent)).Any(e => string.Equals(e.Name, name, StringComparison.OrdinalIgnoreCase));
    }

    private static async Task CopyWithin(Open o, string from, string to, bool check, CancellationToken ct)
    {
        var e = EntryAt(o, from);
        if (e.IsDir)
        {
            o.Vault.CreateDirectory(Abs(to));
            foreach (var c in o.Vault.List(Abs(from))) await CopyWithin(o, Join(from, c.Name), Join(to, c.Name), check, ct);
            return;
        }
        await using var s = o.Vault.OpenRead(Abs(from));
        await WriteAsync(o.Vault, to, s, check, ct);
    }

    /// <summary>Ein Eintrag, wie er vor dem Lesen im Tresor lag. In der eigenen Ablage dazu der Stand seiner verschlüsselten Dateien
    /// (Pfad → ETag, Ordner null): Node der Eintrag selbst, Content der Inhaltsordner eines Ordners.</summary>
    private sealed record Taken(string Inner, CryptomatorVault.Entry Entry)
    {
        public string Node = "", Content = "";
        public Dictionary<string, string?> NodeKnown = [], ContentKnown = [];
        public readonly List<Taken> Parts = [];
    }

    /// <summary>own: die eigene Ablage, in der dieser Tresor liegt; null, wenn danach nichts gelöscht wird.</summary>
    private static Taken Take(Open o, UserDb? own, string inner)
    {
        var e = EntryAt(o, inner);
        var t = new Taken(inner, e);
        if (own == null || o.Owned != null || inner.Length == 0) return t;
        Dictionary<string, string?> Known(string path) => FileStore.Descendants(own, path).Append(FileStore.Get(own, path))
            .OfType<FileEntry>().DistinctBy(f => f.Path).Where(f => !VaultNames.ForeignInEntry(f.Path)).ToDictionary(f => f.Path, f => f.IsDir ? null : f.Etag);
        t.Node = o.Root + "/" + o.Vault.NodeFor(Abs(inner));
        t.NodeKnown = Known(t.Node);
        if (!e.IsDir || o.Vault.DirIdOf(Abs(inner)) is not { } id) return t;
        t.Content = o.Root + "/" + VaultNames.DirPath(o.Vault.Key, id);
        t.ContentKnown = Known(t.Content);
        return t;
    }

    /// <summary>
    /// Nach dem Kopieren die Quelle im Tresor löschen: nur, was noch so daliegt, wie es kopiert wurde. Geändertes und neu
    /// Hinzugekommenes bleibt samt seinen Ordnern. In der eigenen Ablage gehört der Vergleich zum Löschen selbst (ein Schreibvorgang);
    /// ein externer Speicher kann das nicht, dort wird unmittelbar davor verglichen.
    /// </summary>
    /// <returns>Dateien, die geblieben sind (nur Ordner: der Ordner selbst); leer, wenn alles gelöscht ist</returns>
    private static List<string> DeleteCopied(Open o, UserDb own, Taken top)
    {
        if (top.Inner.Length == 0) throw new ArgumentException("Den Tresor selbst bitte in „Meine Dateien“ löschen.");
        lock (o.Writing)
        {
            if (o.Owned != null) Drop(top);
            else if (!top.Entry.IsDir || Emptied(top)) Remove(top.Node, top.NodeKnown);
        }
        if (!Exists(o.Vault, top.Inner)) return [];
        IEnumerable<string> Files(string at, CryptomatorVault.Entry e) => e.IsDir ? o.Vault.List(Abs(at)).SelectMany(c => Files(Join(at, c.Name), c)) : [at];
        var left = Files(top.Inner, EntryAt(o, top.Inner)).ToList();
        return left.Count > 0 ? left : [top.Inner];

        bool Remove(string path, Dictionary<string, string?> known)
        {
            try { FileStore.Delete(own, path, out _, expected: known); return true; }
            catch (Pim.PreconditionFailedException) { return false; }
        }

        // Inhalt eines Ordners samt Unterordnern löschen; true, wenn nichts davon geblieben ist
        bool Emptied(Taken dir)
        {
            // Inzwischen verschoben oder umbenannt: samt Inhalt stehen lassen
            if (dir.NodeKnown.Keys.Any(p => FileStore.Get(own, p) == null)) return false;
            var gone = dir.Parts.Where(p => p.Entry.IsDir).ToList().FindAll(Emptied);
            if (gone.Count == dir.Parts.Count(p => p.Entry.IsDir) && !o.Writing.At(dir.Inner) && Remove(dir.Content, dir.ContentKnown)) return true;
            foreach (var p in dir.Parts)
                if (!p.Entry.IsDir || gone.Contains(p)) Remove(p.Node, p.NodeKnown);
            return false;
        }

        void Drop(Taken t)
        {
            CryptomatorVault.Entry now;
            try { now = EntryAt(o, t.Inner); } catch (Exception e) when (e is KeyNotFoundException or DirectoryNotFoundException) { return; }
            if (!o.Writing.At(t.Inner) && Same(t, now)) o.Vault.Delete(Abs(t.Inner));
            else foreach (var p in t.Parts) Drop(p);
        }

        bool Same(Taken t, CryptomatorVault.Entry now) => now.IsDir == t.Entry.IsDir && (now.IsDir
            ? o.Vault.List(Abs(t.Inner)).All(c => t.Parts.Find(p => p.Entry.Name == c.Name) is { } p && Same(p, c))
            : now.Size == t.Entry.Size && now.Modified == t.Entry.Modified);
    }

    /// <summary>Herausnehmen in die Ablage. check: jede Datei danach zurücklesen und vergleichen (vor dem Löschen im Tresor). own wie bei
    /// <see cref="Take"/>. written: was hier geschrieben wurde (Pfad → ETag, Ordner null). Gibt zurück, was gelesen wurde.</summary>
    private static async Task<Taken> CopyOut(Open o, UserDb? own, string inner, UserDb db, string target, bool check, Dictionary<string, string?> written, CancellationToken ct)
    {
        var taken = Take(o, own, inner);
        var e = taken.Entry;
        if (e.IsDir)
        {
            FileStore.Mkcol(db, target);
            written[target] = null;
            foreach (var c in o.Vault.List(Abs(inner))) taken.Parts.Add(await CopyOut(o, own, Join(inner, c.Name), db, target + "/" + c.Name, check, written, ct));
            return taken;
        }
        await using var s = o.Vault.OpenRead(Abs(inner));
        if (!check) { written[target] = await FileStore.PutFreshAsync(db, target, s, DavServer.Mime(e.Name), ct); return taken; }
        using var read = new HashingStream(s);
        written[target] = await FileStore.PutFreshAsync(db, target, read, DavServer.Mime(e.Name), ct);
        await RequireSame(read, () => FileStore.OpenRead(db, target), ct);
        return taken;
    }

    /// <summary>Aus der Ablage hinein. src: der Ort, wie der Benutzer ihn anspricht (seine Rechte gelten auch für alles darunter);
    /// check wie bei <see cref="WriteAsync"/>; taken: was gelesen wurde (Pfad → ETag davor, Ordner null).</summary>
    // [feature:dmdoc]
    private static async Task CopyIn(Open o, FileLoc src, FileEntry e, string target, bool check, Dictionary<string, string?> taken, CancellationToken ct, bool reader)
    // [feature:dmdoc:else]
    // private static async Task CopyIn(Open o, FileLoc src, FileEntry e, string target, bool check, Dictionary<string, string?> taken, CancellationToken ct)
    // [/feature:dmdoc]
    {
        taken[e.Path] = e.IsDir ? null : e.Etag;
        if (e.IsDir)
        {
            o.Vault.CreateDirectory(Abs(target));
            foreach (var c in FileStore.Children(src.Db, e.Path))
            {
                // [feature:dmdoc]
                await CopyIn(o, src, c, Join(target, c.Path[(c.Path.LastIndexOf('/') + 1)..]), check, taken, ct, reader);
                // [feature:dmdoc:else]
                // await CopyIn(o, src, c, Join(target, c.Path[(c.Path.LastIndexOf('/') + 1)..]), check, taken, ct);
                // [/feature:dmdoc]
            }
            return;
        }
        // [feature:dmdoc]
        await using var s = DmOffice.Dav.DocPublic.Open(src.Db, e, reader);
        // [feature:dmdoc:else]
        // await using var s = FileStore.OpenRead(src.Db, e.Path);
        // [/feature:dmdoc]
        await WriteAsync(o.Vault, target, s, check, ct);
    }

    // [feature:dmdoc]
    /// <summary>Dokumente mit internen Spalten an und unter path</summary>
    internal static IEnumerable<string> InternalDocs(HttpContext http, string path)
    {
        var (o, inner) = Resolve(http, path);
        IEnumerable<string> Walk(string at, CryptomatorVault.Entry e) => e.IsDir ? o.Vault.List(Abs(at)).SelectMany(c => Walk(Join(at, c.Name), c))
            : DmOffice.Dav.DocCopies.IsDoc(e.Name) && DmOffice.Dav.DocCopies.HasInternal(e.Size, () => o.Vault.OpenRead(Abs(at))) ? [Show(o.Root, at)] : [];
        return Walk(inner, EntryAt(o, inner)).ToList();
    }
    // [/feature:dmdoc]

    public static async Task Zip(HttpContext http, IReadOnlyList<string> paths, string fileName)
    {
        var resolved = paths.Select(p => Resolve(http, p)).ToList();
        http.Response.ContentType = "application/zip";
        http.Response.Headers.ContentDisposition = new ContentDispositionHeaderValue("attachment") { FileNameStar = fileName }.ToString();
        http.Response.Headers["X-Content-Type-Options"] = "nosniff";
        http.Response.Headers.CacheControl = "no-store";
        if (http.Features.Get<IHttpBodyControlFeature>() is { } body) body.AllowSynchronousIO = true;
        await http.Response.StartAsync();
        await using var buffered = new BufferedStream(http.Response.Body, 256 * 1024);
        using (var zip = new ZipArchive(buffered, ZipArchiveMode.Create, leaveOpen: true))
        {
            void Add(Open o, string inner, string name)
            {
                http.RequestAborted.ThrowIfCancellationRequested();
                var e = EntryAt(o, inner);
                if (e.IsDir)
                {
                    zip.CreateEntry(name + "/");
                    foreach (var c in o.Vault.List(Abs(inner))) Add(o, Join(inner, c.Name), name + "/" + c.Name);
                    return;
                }
                var level = DmOffice.Dav.Zip.Packed.Contains(Path.GetExtension(e.Name).ToLowerInvariant()) ? CompressionLevel.NoCompression : CompressionLevel.Fastest;
                // [feature:dmdoc]
                var copy = DmOffice.Dav.DocCopies.Of(http, Show(o.Root, inner));
                if (copy != null) name = DmOffice.Dav.DocCopies.Rename(name, copy);
                // [/feature:dmdoc]
                var entry = zip.CreateEntry(name, level);
                entry.LastWriteTime = DmOffice.Dav.Zip.EntryTime(e.Modified);
                using var target = entry.Open();
                // [feature:dmdoc]
                using var s = copy != null ? new MemoryStream(copy.Data) : o.Vault.OpenRead(Abs(inner));
                // [feature:dmdoc:else]
                // using var s = o.Vault.OpenRead(Abs(inner));
                // [/feature:dmdoc]
                s.CopyTo(target);
            }
            foreach (var (o, inner) in resolved) Add(o, inner, EntryAt(o, inner).Name);
        }
        await buffered.FlushAsync();
    }
}

/// <summary>Cryptomator-Tresor gesperrt (oder nie entsperrt) - 423 { locked: "vault" }.</summary>
public sealed class VaultLockedException() : Exception("Der Cryptomator-Tresor ist gesperrt.");
