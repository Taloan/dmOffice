// [feature:dmdoc]
using System.Text.RegularExpressions;
using DmOffice.Core;

namespace DmOffice.Dav;

/// <summary>
/// Dokumente (.dmdoc) mit internen Spalten beim Weitergeben: finden (auch in Ordnern) und im ZIP durch Kopien ohne diese Spalten
/// ersetzen. Die Kopien rechnet die Oberfläche aus und schickt sie mit, der Server kennt keine Formeln.
/// </summary>
public static partial class DocCopies
{
    /// <summary>Grenze von /api/files/save; größere Dateien öffnet der Editor nicht</summary>
    private const long Max = 20 * 1024 * 1024;
    private const string Slot = "dmdoc.copies";
    public sealed record Copy(string Name, byte[] Data);

    // Im Text eines Dokuments stehen Anführungszeichen immer maskiert (\"), das Feld selbst nie
    [GeneratedRegex("\"priv\"\\s*:\\s*\\[\\s*\\d")]
    private static partial Regex Internal();

    public static bool IsDoc(string name) => name.EndsWith(".dmdoc", StringComparison.OrdinalIgnoreCase);

    public static bool HasInternal(long size, Func<Stream> open)
    {
        if (size > Max) return false;
        using var s = open();
        return Mentions(s);
    }

    /// <summary>Nennt der Text interne Spalten? Liest stückweise, also auch sehr große Dateien.</summary>
    internal static bool Mentions(Stream s)
    {
        using var r = new StreamReader(s, leaveOpen: true);
        const int keep = 256;
        var buffer = new char[128 * 1024];
        var have = 0;
        int n;
        while ((n = r.ReadBlock(buffer, have, buffer.Length - have)) > 0)
        {
            have += n;
            if (Internal().IsMatch(buffer.AsSpan(0, have))) return true;
            var rest = Math.Min(keep, have);
            buffer.AsSpan(have - rest, rest).CopyTo(buffer);
            have = rest;
        }
        return false;
    }

    /// <summary>Pfade der Dokumente mit internen Spalten in einer Auswahl, so wie der Benutzer sie sieht</summary>
    public static List<string> Find(HttpContext http, IEnumerable<string> paths)
    {
        var found = new List<string>();
        foreach (var p in paths)
        {
            if (TresorPaths.Is(p)) { found.AddRange(TresorPaths.InternalDocs(http, p)); continue; }
            if (CryptomatorPaths.Is(p)) { found.AddRange(CryptomatorPaths.InternalDocs(http, p)); continue; }
            var loc = FilesApi.Loc(http, p);
            // Wer nur ansehen darf, bekommt die Spalten ohnehin nicht
            if (loc.Virtual || DocPublic.For(loc)) continue;
            var root = FileStore.Get(loc.Db, loc.Path);
            if (root == null && loc.Path.Length > 0) continue;
            var list = root is { IsDir: false } ? [root] : FileStore.Descendants(loc.Db, loc.Path);
            foreach (var f in list.Where(f => !f.IsDir && IsDoc(f.Name) && !loc.Protected(f.Path)))
            {
                http.RequestAborted.ThrowIfCancellationRequested();
                if (HasInternal(f.Size, () => FileStore.OpenRead(loc.Db, f.Path))) found.Add(loc.Show(f.Path));
            }
        }
        return found.Distinct().ToList();
    }

    /// <summary>
    /// Wer außer mir an die gefundenen Dokumente kommt. people: Namen derer, die sie samt interner Spalten sehen (Schreibrecht, Besitzer des
    /// Ordners). viewers: Es gibt jemanden, der nur ansehen darf (Freigabe ohne Schreibrecht, Link); er braucht den bereinigten Stand.
    /// </summary>
    public static (List<string> People, bool Viewers) Audience(HttpContext http, IEnumerable<string> found)
    {
        var me = http.Space().User.Id;
        var users = http.RequestServices.GetRequiredService<UserStore>();
        var shares = http.RequestServices.GetRequiredService<FolderShareStore>().All();
        var people = new HashSet<string>();
        var viewers = false;
        foreach (var p in found.Where(p => !TresorPaths.Is(p) && !CryptomatorPaths.Is(p)))
        {
            var loc = FilesApi.Loc(http, p);
            var owner = loc.Space.User.Id;
            people.Add(owner);
            for (var at = loc.Path; !string.IsNullOrEmpty(at); at = FileStore.Parent(at))
            {
                if (FileStore.Get(loc.Db, at) is not { } f) continue;
                foreach (var s in shares.Where(s => s.Owner == owner && s.Folder == f.FileId))
                {
                    people.UnionWith(s.Members.Except(s.ReadOnly));
                    viewers |= s.ReadOnly.Count > 0;
                }
                viewers |= Links.List(loc.Db, f.FileId).Any(l => l.Mode != "drop" && !l.Expired(DateTime.UtcNow));
            }
        }
        people.Remove(me);
        return (people.Select(id => users.ById(id)?.DisplayName).OfType<string>().Order().ToList(), viewers);
    }

    private static string Key(HttpContext http, string path) => TresorPaths.Is(path) ? TresorPaths.Prefix + TresorPaths.Rel(http, path)
        : CryptomatorPaths.Is(path) ? path : FilesApi.Loc(http, path).Path;

    /// <summary>Mitgeschickte Kopien merken: „copyOf“ nennt der Reihe nach die Originale, „copy“ sind die Dateien dazu.</summary>
    public static async Task Take(HttpContext http)
    {
        if (!http.Request.HasFormContentType) return;
        var form = await http.Request.ReadFormAsync();
        var of = form["copyOf"]; var files = form.Files.GetFiles("copy");
        if (of.Count != files.Count) throw new ArgumentException("Die Kopien ohne interne Spalten sind unvollständig angekommen.");
        if (files.Count == 0) return;
        var map = new Dictionary<string, Copy>();
        for (var i = 0; i < files.Count; i++)
        {
            var name = Path.GetFileName(files[i].FileName.Replace('\\', '/'));
            if (!IsDoc(name) || !IsDoc(of[i]!)) throw new ArgumentException("Ungültiger Dateiname.");
            using var data = new MemoryStream();
            await files[i].CopyToAsync(data, http.RequestAborted);
            map[Key(http, of[i]!)] = new Copy(name, data.ToArray());
        }
        http.Items[Slot] = map;
    }

    /// <summary>Kopie, die im ZIP an die Stelle dieser Datei tritt; key: Pfad beim Besitzer, im Tresor mit Vorsatz</summary>
    public static Copy? Of(HttpContext http, string key) => http.Items[Slot] is Dictionary<string, Copy> m ? m.GetValueOrDefault(key) : null;

    /// <summary>Name im ZIP: derselbe Ordner, Dateiname der Kopie</summary>
    public static string Rename(string name, Copy c) => name[..(name.LastIndexOf('/') + 1)] + c.Name;
}
// [/feature:dmdoc]
