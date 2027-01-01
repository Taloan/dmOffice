using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using DmOffice.Core;

namespace DmOffice.Dav;

/// <summary>Ein Ordner oder eine einzelne Datei der Dateiablage, den bzw. die sein Besitzer mit anderen Benutzern dieses Servers teilt.</summary>
public sealed class FolderShare
{
    public int Id { get; set; }
    public string Owner { get; set; } = "";
    /// <summary>fileid des Ordners in der Datenbank des Besitzers - bleibt beim Umbenennen und Verschieben.</summary>
    public long Folder { get; set; }
    public List<string> Members { get; set; } = new();
    /// <summary>Teilmenge von Members, die nur lesen darf.</summary>
    public List<string> ReadOnly { get; set; } = new();
    /// <summary>Teilmenge von ReadOnly, die nur zeigen darf (Version 2): ansehen in dmOffice, kein Herunterladen, kein Kopieren, kein Abgleich.</summary>
    public List<string> ShowOnly { get; set; } = new();


    public string LevelOf(string member) => ShowOnly.Contains(member) ? "show" : ReadOnly.Contains(member) ? "send" : "share";
}

/// <summary>
/// Geteilte Ordner - data/file-shares.json (eigene Datei neben shares.json der Kalender und Notizordner).
/// Der Inhalt bleibt in der Ablage des Besitzers; der Server liest und schreibt dort fuer die Mitglieder.
/// </summary>
public sealed class FolderShareStore
{
    private static readonly JsonSerializerOptions Json = new() { WriteIndented = true };
    private readonly string _path;
    private readonly object _lock = new();
    private List<FolderShare> _shares;

    public FolderShareStore(DataPaths paths)
    {
        _path = Path.Combine(paths.Root, "file-shares.json");
        _shares = File.Exists(_path) ? JsonSerializer.Deserialize<List<FolderShare>>(File.ReadAllText(_path), Json) ?? new() : new();
    }

    public List<FolderShare> All() { lock (_lock) return _shares.Select(Copy).ToList(); }

    public FolderShare? ById(int id) { lock (_lock) return _shares.FirstOrDefault(s => s.Id == id) is { } s ? Copy(s) : null; }

    public FolderShare? Of(string owner, long folder) { lock (_lock) return _shares.FirstOrDefault(s => s.Owner == owner && s.Folder == folder) is { } s ? Copy(s) : null; }

    /// <summary>Mitglieder setzen; leer hebt die Freigabe auf. readOnly: wer davon nur lesen darf.</summary>
    public void Set(string owner, long folder, IEnumerable<string> members, IEnumerable<string>? readOnly = null, IEnumerable<string>? showOnly = null)
    {
        var list = members.Where(m => m != owner).Distinct().ToList();
        // Zeigen ist eine Teilmenge von nur lesen - so greifen alle Schreibsperren weiter
        var show = (showOnly ?? Array.Empty<string>()).Where(list.Contains).Distinct().ToList();
        var ro = (readOnly ?? Array.Empty<string>()).Concat(show).Where(list.Contains).Distinct().ToList();
        lock (_lock)
        {
            var s = _shares.FirstOrDefault(x => x.Owner == owner && x.Folder == folder);
            if (list.Count == 0) { if (s != null) _shares.Remove(s); }
            else if (s == null) _shares.Add(new FolderShare { Id = _shares.Count == 0 ? 1 : _shares.Max(x => x.Id) + 1, Owner = owner, Folder = folder, Members = list, ReadOnly = ro, ShowOnly = show });
            else { s.Members = list; s.ReadOnly = ro; s.ShowOnly = show; }
            Save();
        }
    }


    /// <summary>Ein Mitglied steigt aus.</summary>
    public void Leave(int id, string member)
    {
        lock (_lock)
        {
            var s = _shares.FirstOrDefault(x => x.Id == id);
            if (s == null || !s.Members.Remove(member)) return;
            s.ReadOnly.Remove(member);
            s.ShowOnly.Remove(member);
            if (s.Members.Count == 0) _shares.Remove(s);
            Save();
        }
    }

    /// <summary>Benutzer geloescht: seine Freigaben und Mitgliedschaften weg.</summary>
    public void Forget(string user)
    {
        lock (_lock)
        {
            int n = _shares.RemoveAll(s => s.Owner == user);
            foreach (var s in _shares) { n += s.Members.Remove(user) ? 1 : 0; s.ReadOnly.Remove(user); s.ShowOnly.Remove(user); }
            n += _shares.RemoveAll(s => s.Members.Count == 0);
            if (n > 0) Save();
        }
    }

    private void Save()
    {
        var tmp = _path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(_shares, Json));
        File.Move(tmp, _path, overwrite: true);
    }

    private static FolderShare Copy(FolderShare s) => new() { Id = s.Id, Owner = s.Owner, Folder = s.Folder, Members = s.Members.ToList(), ReadOnly = s.ReadOnly.ToList(), ShowOnly = s.ShowOnly.ToList() };
}

/// <summary>Ein mit mir geteilter Ordner, wie er unter „Mit mir geteilt“ haengt. Dir: der Ordner beim Besitzer (echter Pfad).</summary>
/// <param name="ShowOnly">nur gezeigt (Version 2): ansehen in dmOffice, kein Herunterladen, kein Kopieren, nicht im Abgleich.</param>
public sealed record FileMount(FolderShare Share, UserSpace Owner, FileEntry Dir, string Name, bool CanWrite, bool ShowOnly = false)
{

    /// <summary>Ordner in der Wurzel, unter dem er hängt: „Mit mir geteilt“, bei Teamspeichern „Teams“.</summary>
    public string Root { get; init; } = SharedFiles.Folder;

    /// <summary>Pfad beim Mitglied: "Mit mir geteilt/Fotos (von Anna)".</summary>
    public string Path => Root + "/" + Name;

    /// <summary>Liegt der Pfad (beim Besitzer) im geteilten Ordner oder ist er es?</summary>
    public bool Contains(string ownerPath) => ownerPath == Dir.Path || ownerPath.StartsWith(Dir.Path + "/", StringComparison.Ordinal);

    /// <summary>fileid beim Mitglied: Freigabe in den oberen Bits - kollidiert nie mit eigenen (Nextcloud-Clients erkennen Dateien daran).</summary>
    public long Id(long fileId) => ((long)Share.Id << SharedFiles.IdShift) + fileId;
}

/// <summary>
/// Ein Ort in der Dateiablage, wie der angemeldete Benutzer ihn anspricht: eigener Pfad, ein Pfad in einem mit ihm geteilten
/// Ordner (dann Space = Besitzer, Path = Pfad beim Besitzer) oder „Mit mir geteilt“ selbst (Virtual).
/// </summary>
// [feature:dmsinternal]
/// <param name="Area">Ablagebereich des DMS („[DMS] Profilname“): nur lesbar, Pfad intern unter .dms/&lt;Id&gt;.</param>
public sealed record FileLoc(UserSpace Space, string Path, FileMount? Mount, bool Virtual = false, DmsArea? Area = null)
// [feature:dmsinternal:else]
// public sealed record FileLoc(UserSpace Space, string Path, FileMount? Mount, bool Virtual = false)
// [/feature:dmsinternal]
{
    public UserDb Db => Space.Db;
    public bool Shared => Mount != null;
    // [feature:dmsinternal]
    public bool CanWrite => !Virtual && Area == null && (Mount?.CanWrite ?? true);
    // [feature:dmsinternal:else]
    // public bool CanWrite => !Virtual && (Mount?.CanWrite ?? true);
    // [/feature:dmsinternal]
    /// <summary>In einem nur gezeigten Ordner (Version 2): ansehen ja, herunterladen und kopieren nein.</summary>
    public bool ShowOnly => Mount?.ShowOnly == true;

    public FileLoc NotShowOnly(string what = "herunterladen") => ShowOnly ? throw new UnauthorizedAccessException($"Nur gezeigt – {what} ist nicht erlaubt.") : this;
    /// <summary>Der geteilte Ordner selbst: umbenennen, verschieben und loeschen kann nur der Besitzer.</summary>
    public bool IsMountRoot => Mount != null && Path == Mount.Dir.Path;

    /// <summary>Aenderungen nur mit Bearbeitungsrecht - sonst 403.</summary>
    public FileLoc Writable() => Virtual
        ? throw new UnauthorizedAccessException("„Mit mir geteilt“ zeigt nur, was andere mit dir teilen – hier lässt sich nichts ablegen.")
        : Area != null ? throw new UnauthorizedAccessException(DmsAreas.Locked) // [feature:dmsinternal]
        : CanWrite ? this : throw new UnauthorizedAccessException("Nur lesbar – der Besitzer hat dir keine Bearbeitung erlaubt.");

    /// <summary>Wie <see cref="Writable"/>, und nicht der geteilte Ordner selbst.</summary>
    public FileLoc Changeable() => IsMountRoot
        ? throw new UnauthorizedAccessException("Den geteilten Ordner selbst kann nur der Besitzer umbenennen, verschieben oder löschen.")
        : Writable();


    /// <summary>Wie <see cref="Changeable"/>, fuer ein neues Ziel: „Mit mir geteilt“ ist in der Wurzel als Name reserviert.</summary>
    public FileLoc Creatable() => !Shared && Path == SharedFiles.Folder
        ? throw new UnauthorizedAccessException("„Mit mir geteilt“ ist ein reservierter Name – bitte einen anderen wählen.")
        : Changeable();

    /// <summary>Pfad beim Besitzer → Pfad, wie der Benutzer ihn sieht.</summary>
    // [feature:dmsinternal]
    public string Show(string path) => Mount != null ? Mount.Path + path[Mount.Dir.Path.Length..]
        : Area != null && DmsAreas.ByDir([Area], path) != null ? DmsAreas.Show(Area, path) : path;
    // [feature:dmsinternal:else]
    // public string Show(string path) => Mount == null ? path : Mount.Path + path[Mount.Dir.Path.Length..];
    // [/feature:dmsinternal]

    // [feature:dmdoc]
    /// <summary>Wer nur ansehen darf, sieht Größe und ETag des Stands, den er bekommt.</summary>
    private FileEntry Seen(FileEntry f) => DocPublic.For(this) ? DocPublic.Seen(Db, f) : f;
    // [feature:dmdoc:else]
    // private FileEntry Seen(FileEntry f) => f;
    // [/feature:dmdoc]

    /// <summary>Eintrag beim Besitzer → wie der Benutzer ihn sieht (Pfad und fileid umgerechnet).</summary>
    // [feature:dmsinternal]
    public FileEntry Show(FileEntry f) => Mount != null ? Seen(f) with { Path = Show(f.Path), FileId = Mount.Id(f.FileId) }
        : Area != null ? f with { Path = Show(f.Path) } : f;
    // [feature:dmsinternal:else]
    // public FileEntry Show(FileEntry f) => Mount == null ? f : Seen(f) with { Path = Show(f.Path), FileId = Mount.Id(f.FileId) };
    // [/feature:dmsinternal]


    /// <summary>Pfad darunter (rel ohne fuehrenden Schraegstrich).</summary>
    public string Child(string rel) => rel.Length == 0 ? Path : Path.Length == 0 ? rel : Path + "/" + rel;

    /// <summary>Der geschuetzte notizi-Ordner dessen, dem die Ablage gehoert, und der Systemordner des Tagebuchs.</summary>
    // [feature:dmsinternal]
    public bool Protected(string path) => ProtectedForDms(path) || (Area == null && Mount == null && DmsAreas.Raw(path));

    /// <summary>Wie <see cref="Protected"/>, für das DMS selbst: Es spricht seine Dokumente unter dem internen Pfad an, der Systemordner
    /// der Ablagebereiche ist dafür offen. Ob dort wirklich ein Dokument liegt, prüft der Aufrufer.</summary>
    public bool ProtectedForDms(string path) =>
        FileStore.InRoot(path, Space.Settings.Notizi.Root) || FileStore.InRoot(path, FileStore.ReservedRoot) || FileStore.InRoot(path, FileStore.SystemVault);
    // [feature:dmsinternal:else]
    // public bool Protected(string path) => FileStore.InRoot(path, Space.Settings.Notizi.Root) || FileStore.InRoot(path, FileStore.ReservedRoot) || FileStore.InRoot(path, FileStore.SystemVault);
    // [/feature:dmsinternal]
}

/// <summary>
/// „Mit mir geteilt“: die mit dem Benutzer geteilten Ordner, als virtueller Ordner in der Wurzel seiner Ablage (Weboberflaeche,
/// WebDAV, Nextcloud-Clients). Die Freigabe wird bei jeder Anfrage frisch geprueft - Widerruf wirkt sofort.
/// </summary>
public static class SharedFiles
{
    /// <summary>Merker je Anfrage: sie kommt vom Abgleich eines Geraets (WebDAV, Nextcloud) - dann fehlen gezeigte Ordner.</summary>
    public const string DeviceSync = "dm:devicesync";

    public const string Folder = "Mit mir geteilt";


    private static bool In(string path, string root) => path == root || path.StartsWith(root + "/", StringComparison.Ordinal);

    /// <summary>Gehört der Pfad zu dem, was andere teilen (ohne zu prüfen, ob es gerade etwas gibt)? db: eigene Datenbank des Benutzers.</summary>
    public static bool Foreign(UserDb db, string path) => In(path, Folder);

    /// <summary>fileid beim Mitglied = Freigabe · 2^40 + fileid beim Besitzer (bleibt unter 2^53, sicher in JavaScript).</summary>
    public const int IdShift = 40;

    /// <summary>fileid von „Mit mir geteilt“ selbst.</summary>
    public const long RootId = (1L << 52) - 1;

    /// <summary>Darf dieser Ordner geteilt werden? Nicht die Wurzel, nicht der notizi-Ordner, nichts darin und nichts darueber.</summary>
    public static bool Shareable(UserDb db, FileEntry f)
    {
        var root = FileStore.ProtectedRoot(db);
        return f.IsDir && f.Path.Length > 0 && !FileStore.InRoot(f.Path, root) && !FileStore.Contains(f.Path, root);
    }

    /// <summary>Darf dieser Eintrag mit Personen geteilt werden? Ordner wie <see cref="Shareable"/>, Dateien ausserhalb des notizi-Ordners.</summary>
    public static bool ShareableEntry(UserDb db, FileEntry f) =>
        f.IsDir ? Shareable(db, f) : f.Path.Length > 0 && !FileStore.InRoot(f.Path, FileStore.ProtectedRoot(db));

    /// <summary>Die mit mir geteilten Ordner, die es gerade gibt - je Anfrage einmal berechnet.</summary>
    /// Beim Abgleich mit Geraeten (WebDAV, Nextcloud-Clients) fehlen nur gezeigte Ordner - Abgleich waere eine Kopie.
    public static List<FileMount> Mounts(HttpContext http)
    {
        if (http.Items.TryGetValue(typeof(FileMount), out var cached) && cached is List<FileMount> list) return list;
        list = Mounts(http.RequestServices, http.Space().User.Id);
        if (http.Items.ContainsKey(SharedFiles.DeviceSync)) list = list.Where(m => !m.ShowOnly).ToList();
        http.Items[typeof(FileMount)] = list;
        return list;
    }

    public static List<FileMount> Mounts(IServiceProvider services, string userId)
    {
        var spaces = services.GetRequiredService<Spaces>();
        var result = new List<FileMount>();
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var s in services.GetRequiredService<FolderShareStore>().All().Where(s => s.Members.Contains(userId)).OrderBy(s => s.Id))
        {
            UserSpace owner;
            try { owner = spaces.Get(s.Owner); } catch (KeyNotFoundException) { continue; }
            // Im Papierkorb des Besitzers oder weg: ruht (kommt der Ordner zurueck, ist er wieder da)
            if (FileStore.ById(owner.Db, s.Folder) is not { } dir || !ShareableEntry(owner.Db, dir)) continue;
            // Dateien behalten ihre Endung hinten: „Bericht (von Anna).pdf“
            var ext = dir.IsDir ? "" : System.IO.Path.GetExtension(dir.Name);
            var first = $"{dir.Name[..(dir.Name.Length - ext.Length)]} (von {owner.User.DisplayName.Replace('/', '-').Replace('\\', '-')})";
            var name = first + ext;
            for (int n = 2; !names.Add(name); n++) name = $"{first} ({n}){ext}";
            var mount = new FileMount(s, owner, dir, name, !s.ReadOnly.Contains(userId), s.ShowOnly.Contains(userId));
            result.Add(mount);
        }
        return result;
    }

    /// <summary>In welchem Ordner der Wurzel liegt der Pfad (beim Benutzer): „Mit mir geteilt“ (nur, wenn ihm jemand etwas teilt - sonst ist es ein
    /// gewoehnlicher Name) oder der Ordner der Teams? Sonst null.</summary>
    public static string? RootAt(HttpContext http, string path) => Roots(http).FirstOrDefault(r => In(path, r));

    /// <summary>Die Ordner in der Wurzel, unter denen gerade etwas haengt.</summary>
    public static List<string> Roots(HttpContext http) => Mounts(http).Select(m => m.Root).Distinct().Order(StringComparer.Ordinal).ToList();

    /// <summary>Was unter diesem Ordner der Wurzel haengt.</summary>
    public static List<FileMount> MountsIn(HttpContext http, string root) => Mounts(http).Where(m => m.Root == root).ToList();

    /// <summary>Liegt der Pfad (beim Benutzer) in „Mit mir geteilt“ oder im Ordner der Teams?</summary>
    public static bool Under(HttpContext http, string path) => RootAt(http, path) != null;

    /// <summary>Verdeckt „Mit mir geteilt“ diesen Pfad der eigenen Ablage? Der Ordner der Teams verdeckt nie etwas Eigenes, er weicht aus (TeamsRoot).
    /// Auch Gelöschtes aus einem eigenen Ordner „Teams“ gehört also weiter dem Benutzer.</summary>
    public static bool Covered(HttpContext http, string ownPath) => RootAt(http, ownPath) == Folder;

    /// <summary>Ein eigener Eintrag gleichen Namens in der Wurzel wird verdeckt, solange es „Mit mir geteilt“ gibt.</summary>
    public static bool Hidden(HttpContext http, string ownPath) => Roots(http).Contains(ownPath);

    /// <summary>Pfad (normalisiert, wie der Benutzer ihn sieht) aufloesen. Unbekannter geteilter Ordner: 404.</summary>
    public static FileLoc Resolve(HttpContext http, string path)
    {
        var me = http.Space();
        // [feature:dmsinternal]
        if (DmsAreas.Raw(path)) throw new KeyNotFoundException("Nicht gefunden.");
        if (DmsAreas.ByShown(DmsAreas.Of(http, "files"), path) is { } hit) return new FileLoc(me, hit.Area.Dir + hit.Tail, null, Area: hit.Area);
        // [/feature:dmsinternal]
        if (RootAt(http, path) is not { } root) return new FileLoc(me, path, null);
        if (path == root) return new FileLoc(me, path, null, Virtual: true);
        var rest = path[(root.Length + 1)..];
        var slash = rest.IndexOf('/');
        var name = slash < 0 ? rest : rest[..slash];
        var mount = Mounts(http).FirstOrDefault(m => m.Root == root && m.Name == name) ?? throw new KeyNotFoundException("Nicht gefunden.");
        var ownerPath = mount.Dir.Path + (slash < 0 ? "" : rest[slash..]);
        return new FileLoc(mount.Owner, ownerPath, mount);
    }

    /// <summary>fileid, wie der Benutzer sie sieht → Ort und Eintrag; eigene wie bisher. Ohne Freigabe: null.</summary>
    public static (FileLoc Loc, FileEntry File)? ById(HttpContext http, long id)
    {
        var me = http.Space();
        if (id < 1L << IdShift)
            // [feature:dmsinternal]
            return FileStore.ById(me.Db, id) is { } own && !Under(http, own.Path) ? (new FileLoc(me, own.Path, null, Area: DmsAreas.ByDir(DmsAreas.Of(http, "files"), own.Path)), own) : null;
            // [feature:dmsinternal:else]
            // return FileStore.ById(me.Db, id) is { } own && !Under(http, own.Path) ? (new FileLoc(me, own.Path, null), own) : null;
            // [/feature:dmsinternal]
        var mount = Mounts(http).FirstOrDefault(m => m.Share.Id == id >> IdShift);
        if (mount == null || FileStore.ById(mount.Owner.Db, id & ((1L << IdShift) - 1)) is not { } f || !mount.Contains(f.Path)) return null;
        return (new FileLoc(mount.Owner, f.Path, mount), f);
    }

    /// <summary>Darf der Benutzer diese Datei des Besitzers sehen (und schreiben)? Fuer Office-Tokens, die ueber Stunden gelten.</summary>
    public static (bool See, bool Write) Allows(IServiceProvider services, string userId, string ownerId, FileEntry f)
    {
        var mounts = Mounts(services, userId).Where(m => m.Owner.User.Id == ownerId && m.Contains(f.Path)).ToList();
        return (mounts.Count > 0, mounts.Any(m => m.CanWrite));
    }

    /// <summary>„Mit mir geteilt“ als Eintrag: ETag und Zeit aus den geteilten Ordnern - aendert sich darin etwas, aendert er sich mit.</summary>
    public static FileEntry RootEntry(HttpContext http, string root)
    {
        var mounts = MountsIn(http, root);
        var tag = string.Join("|", mounts.Select(m => m.Share.Id + ":" + m.Name + ":" + MountEntry(m).Etag + ":" + m.CanWrite));
        var etag = "\"" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(tag)))[..16].ToLowerInvariant() + "\"";
        var modified = mounts.Count == 0 ? DateTime.UtcNow : mounts.Max(m => m.Dir.Modified);
        var created = mounts.Count == 0 ? DateTime.UtcNow : mounts.Min(m => m.Dir.Created);
        return new FileEntry(root, true, 0, etag, null, created, modified, RootId);
    }

    /// <summary>Ein geteilter Ordner, wie er in „Mit mir geteilt“ liegt.</summary>
    // [feature:dmdoc]
    public static FileEntry MountEntry(FileMount m) => new FileLoc(m.Owner, m.Dir.Path, m).Show(m.Dir);
    // [feature:dmdoc:else]
    // public static FileEntry MountEntry(FileMount m) => m.Dir with { Path = m.Path, FileId = m.Id(m.Dir.FileId) };
    // [/feature:dmdoc]

    /// <summary>
    /// Kopieren zwischen zwei Ablagen (eigene ↔ geteilt, oder zwei Besitzer): Inhalt fuer Inhalt neu geschrieben, das Kontingent
    /// zaehlt beim Ziel. Den geschuetzten notizi-Ordner der Quelle laesst es aus. Am Ziel erscheint die Kopie erst vollstaendig: Bricht das
    /// Schreiben ab, aendert sich dort nichts, und was andere inzwischen angelegt haben, bleibt. Gibt zurueck, ob das Ziel neu ist.
    /// </summary>
    public static async Task<bool> CopyAcross(FileLoc from, FileLoc to, bool overwrite, CancellationToken ct = default)
    {
        // Vorab, sonst kaeme die Absage erst nach dem Kopieren; Place prueft beides beim Eintragen noch einmal
        if (FileStore.Get(to.Db, to.Path) != null && !overwrite) throw new Pim.PreconditionFailedException();
        if (FileStore.Get(to.Db, FileStore.Parent(to.Path)!) is not { IsDir: true }) throw new DavConflictException("Zielordner fehlt.");
        using var copy = await StageAcross(from, to, ct);
        return copy.Place(overwrite);
    }

    /// <summary>Die Inhalte fuer <see cref="CopyAcross"/> schreiben, ohne dass am Ziel schon etwas erscheint; das Eintragen ist Sache des Aufrufers.</summary>
    internal static async Task<FileStore.Staged> StageAcross(FileLoc from, FileLoc to, CancellationToken ct)
    {
        var src = FileStore.Get(from.Db, from.Path) ?? throw new KeyNotFoundException();
        // Innerhalb derselben Ablage: Das Ersetzen nähme sonst die Quelle mit
        if (from.Db == to.Db && (to.Path == src.Path || FileStore.Contains(to.Path, src.Path) || FileStore.Contains(src.Path, to.Path))) throw new DavForbiddenException("Quelle und Ziel liegen ineinander.");
        var items = (src.IsDir ? new[] { src }.Concat(FileStore.Descendants(from.Db, src.Path)) : [src]).Where(f => !from.Protected(f.Path)).ToList();
        var quota = FileStore.Quota(to.Db);
        if (quota > 0 && UserStorage.Counted(to.Db) + items.Sum(f => f.Size) > quota) throw new QuotaExceededException(quota);
        var copy = new FileStore.Staged(to.Db, to.Path);
        try
        {
            foreach (var f in items)
            {
                ct.ThrowIfCancellationRequested();
                var rel = f.Path[src.Path.Length..];
                if (f.IsDir) { copy.AddDir(rel); continue; }
                // [feature:dmdoc]
                await using var data = DocPublic.Open(from.Db, f, DocPublic.For(from));
                // [feature:dmdoc:else]
                // await using var data = FileStore.OpenRead(from.Db, f.Path);
                // [/feature:dmdoc]
                DocPublic.Carry(from.Db, to.Db, f); // [feature:dmdoc]
                await copy.AddFileAsync(rel, data, f.Mime, f.Modified, ct);
            }
            ct.ThrowIfCancellationRequested();
            return copy;
        }
        catch { copy.Dispose(); throw; }
    }
}
