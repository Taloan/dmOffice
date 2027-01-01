// [feature:dmdoc]
using System.Collections.Concurrent;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using Microsoft.Data.Sqlite;

namespace DmOffice.Dav;

/// <summary>
/// Dokumente (.dmdoc) mit internen Spalten für alle, die nur ansehen dürfen: geteilte Ordner ohne Schreibrecht, Links, Chat. Sie bekommen
/// statt der Datei einen bereinigten Stand. Den rechnet die Oberfläche eines Benutzers mit Schreibrecht aus und schickt ihn beim Speichern
/// mit; der Server kennt keine Formeln. Schlüssel ist der ETag des Originals (Prüfsumme des Inhalts): So gilt der Stand auch nach dem
/// Umbenennen, Verschieben und Kopieren und für frühere Versionen. Fehlt er, wird nichts ausgeliefert.
/// </summary>
public static class DocPublic
{
    private const long Max = 20 * 1024 * 1024;
    private const string KeyName = "docpublic.key";
    private static readonly ConcurrentDictionary<string, DateTime> Tidied = new();

    /// <summary>Bekommt der Benutzer an diesem Ort nur den bereinigten Stand?</summary>
    public static bool For(FileLoc loc) => loc.Shared && !loc.CanWrite;

    // ---------------- Ablegen ----------------

    private static bool Has(SqliteConnection c) => UserDb.Query(c, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='doc_public'", _ => 1).Count > 0;

    /// <summary>Der Text eines bereinigten Stands: ein Dokument, in dem keine Tabelle interne Spalten oder Kommentare nennt.</summary>
    private static bool Valid(string text)
    {
        static bool Clean(JsonElement e) => e.ValueKind switch
        {
            JsonValueKind.Object => e.EnumerateObject().All(p => !(p.Name == "priv" && !(p.Value.ValueKind == JsonValueKind.Array && p.Value.GetArrayLength() == 0))
                && !(p.Name == "comments" && p.Value.ValueKind == JsonValueKind.Object && p.Value.EnumerateObject().Any()) && Clean(p.Value)),
            JsonValueKind.Array => e.EnumerateArray().All(Clean),
            _ => true,
        };
        try
        {
            using var j = JsonDocument.Parse(text, new JsonDocumentOptions { MaxDepth = 512 });
            return j.RootElement.ValueKind == JsonValueKind.Object && j.RootElement.TryGetProperty("type", out var t) && t.ValueEquals("doc") && Clean(j.RootElement);
        }
        catch (JsonException) { return false; }
    }

    /// <summary>Bereinigten Stand zu genau diesem Inhalt merken. doc: der Dokumentknoten als JSON, ohne Bilder. false: nicht brauchbar.</summary>
    public static bool Keep(UserDb db, string path, byte[] original, string? doc)
    {
        if (string.IsNullOrEmpty(doc) || !DocCopies.IsDoc(path) || original.Length > Max || doc.Length > Max || !DocCopies.HasInternal(original.Length, () => new MemoryStream(original)) || !Valid(doc)) return false;
        if (Compose(original, doc) is not { } full) return false;
        using var m = new MemoryStream();
        using (var z = new BrotliStream(m, CompressionLevel.Fastest, true)) z.Write(Encoding.UTF8.GetBytes(doc));
        Put(db, FileStore.EtagOf(original), full.Length, m.ToArray());
        return true;
    }

    private static void Put(UserDb db, string etag, long size, byte[] data)
    {
        using var w = db.BeginWrite();
        UserDb.Exec(w.Conn, "CREATE TABLE IF NOT EXISTS doc_public (etag TEXT PRIMARY KEY, size INTEGER NOT NULL, data BLOB NOT NULL)");
        // Stände, deren Original es nicht mehr gibt, höchstens einmal je Stunde entfernen
        if (Tidied.GetValueOrDefault(db.UserId) < DateTime.UtcNow.AddHours(-1))
        {
            Tidied[db.UserId] = DateTime.UtcNow;
            UserDb.Exec(w.Conn, "DELETE FROM doc_public WHERE etag NOT IN (SELECT etag FROM files WHERE etag IS NOT NULL) AND etag NOT IN (SELECT etag FROM file_versions WHERE etag IS NOT NULL) "
                + "AND etag NOT IN (SELECT etag FROM file_trash_items WHERE etag IS NOT NULL)");
        }
        UserDb.Exec(w.Conn, "INSERT OR REPLACE INTO doc_public(etag,size,data) VALUES($e,$s,$d)", ("$e", etag), ("$s", size), ("$d", data));
        w.Commit();
    }

    private static (long Size, byte[] Data)? Load(UserDb db, string etag)
    {
        using var c = db.Open();
        return Has(c) ? UserDb.Query(c, "SELECT size, data FROM doc_public WHERE etag=$e", r => ((long, byte[])?)(r.GetInt64(0), (byte[])r[1]), ("$e", etag)).FirstOrDefault() : null;
    }

    /// <summary>Dokumente mit internen Spalten, zu denen der bereinigte Stand fehlt und die ich nachtragen darf</summary>
    public static List<string> Missing(HttpContext http, IEnumerable<string> internalDocs) => internalDocs.Where(p =>
    {
        if (TresorPaths.Is(p) || CryptomatorPaths.Is(p)) return false;
        var loc = FilesApi.Loc(http, p);
        if (!loc.CanWrite || FileStore.Get(loc.Db, loc.Path) is not { IsDir: false } f) return false;
        using var c = loc.Db.Open();
        return !Has(c) || UserDb.Query(c, "SELECT 1 FROM doc_public WHERE etag=$e", _ => 1, ("$e", f.Etag)).Count == 0;
    }).ToList();

    /// <summary>Beim Kopieren in eine andere Ablage geht der Stand mit.</summary>
    public static void Carry(UserDb from, UserDb to, FileEntry f)
    {
        if (from != to && DocCopies.IsDoc(f.Name) && Load(from, f.Etag) is { } x) Put(to, f.Etag, x.Size, x.Data);
    }

    // ---------------- Ausliefern ----------------

    /// <summary>Datei, wie Ansehende sie bekommen; null: Das Original ist kein lesbares Dokument. Bilder kommen aus dem Original, aber nur die, die der bereinigte Stand nennt.</summary>
    private static byte[]? Compose(byte[] original, string doc)
    {
        try
        {
            using var j = JsonDocument.Parse(original.AsMemory(original.AsSpan().StartsWith("﻿"u8) ? 3 : 0), new JsonDocumentOptions { MaxDepth = 512 });
            using var m = new MemoryStream();
            using (var w = new Utf8JsonWriter(m, new JsonWriterOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }))
            {
                w.WriteStartObject();
                w.WriteString("format", "dmdoc");
                w.WriteNumber("version", j.RootElement.TryGetProperty("version", out var v) && v.TryGetInt32(out var n) ? n : 1);
                w.WritePropertyName("doc");
                w.WriteRawValue(doc, skipInputValidation: true);
                w.WriteStartObject("files");
                if (j.RootElement.TryGetProperty("files", out var files) && files.ValueKind == JsonValueKind.Object)
                    foreach (var f in files.EnumerateObject().Where(f => doc.Contains('"' + f.Name + '"'))) f.WriteTo(w);
                w.WriteEndObject();
                w.WriteEndObject();
            }
            return m.ToArray();
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { return null; }
    }

    private static byte[]? Reduced(UserDb db, byte[] original)
    {
        if (Load(db, FileStore.EtagOf(original)) is not { } x) return null;
        using var z = new BrotliStream(new MemoryStream(x.Data), CompressionMode.Decompress);
        using var r = new StreamReader(z);
        return Compose(original, r.ReadToEnd());
    }

    /// <summary>Inhalt für Ansehende: ohne interne Spalten wie gespeichert, sonst der bereinigte Stand. Fehlt er: 403 mit Begründung.</summary>
    public static Stream Open(UserDb db, string name, long size, Func<Stream> full, bool version = false)
    {
        if (!DocCopies.IsDoc(name)) return full();
        if (size > Max)
        {
            using var s = full();
            return DocCopies.Mentions(s) ? throw Withheld(name, version) : full();
        }
        using var m = new MemoryStream();
        using (var s = full()) s.CopyTo(m);
        // Geprüft und ausgeliefert wird derselbe Inhalt, auch wenn jemand gerade speichert
        var data = m.ToArray();
        return new MemoryStream(!DocCopies.HasInternal(data.Length, () => new MemoryStream(data)) ? data : Reduced(db, data) ?? throw Withheld(name, version));
    }
    public static Stream Open(UserDb db, FileEntry f) => Open(db, f.Name, f.Size, () => FileStore.OpenRead(db, f.Path));
    /// <summary>Für Wege, auf denen sowohl Eigentümer als auch Ansehende lesen</summary>
    public static Stream Open(UserDb db, FileEntry f, bool reader) => reader ? Open(db, f) : FileStore.OpenRead(db, f.Path);

    /// <summary>Datei oder frühere Version zum Anzeigen und Herunterladen</summary>
    public static IResult Send(HttpContext http, UserDb db, FileEntry f, long? version = null)
    {
        var old = version is { } v ? FileStore.Versions(db, f.FileId).FirstOrDefault(x => x.Id == v) ?? throw new KeyNotFoundException("Version nicht gefunden.") : null;
        var data = old == null ? Open(db, f)
            : Open(db, f.Name, old.Size, () => FileStore.OpenVersion(db, f.FileId, old.Id) ?? throw new KeyNotFoundException("Version nicht gefunden."), version: true);
        http.Response.Headers["X-Content-Type-Options"] = "nosniff";
        http.Response.Headers.CacheControl = "private, no-cache";
        return Results.Stream(data, "application/octet-stream", f.Name, new DateTimeOffset(DateTime.SpecifyKind(old?.Modified ?? f.Modified, DateTimeKind.Utc)),
            new Microsoft.Net.Http.Headers.EntityTagHeaderValue(Tag(db, old?.Etag ?? f.Etag)), enableRangeProcessing: true);
    }

    private const string Slot = "dmdoc.reader";
    /// <summary>Das ZIP dieser Anfrage geht an jemanden, der nur ansehen darf.</summary>
    public static void Restrict(HttpContext http) => http.Items[Slot] = true;
    /// <summary>Was im ZIP an die Stelle dieser Datei tritt; null: die Datei selbst. Fehlt der bereinigte Stand, steht ein Hinweis darin.</summary>
    internal static DocCopies.Copy? InZip(HttpContext http, UserDb db, FileEntry f)
    {
        if (!http.Items.ContainsKey(Slot) || !DocCopies.IsDoc(f.Name)) return null;
        try
        {
            using var s = Open(db, f);
            using var m = new MemoryStream();
            s.CopyTo(m);
            return new DocCopies.Copy(f.Name, m.ToArray());
        }
        catch (UnauthorizedAccessException e) { return new DocCopies.Copy(f.Name + " – nicht enthalten.txt", Encoding.UTF8.GetBytes("\uFEFF" + e.Message)); }
    }

    public static UnauthorizedAccessException Withheld(string name, bool version = false) => new(version
        ? "Diese Version enthält interne Spalten und kann deshalb nur mit Schreibrecht geöffnet werden."
        : $"„{name}“ enthält interne Spalten. Du kannst das Dokument ansehen, sobald es jemand mit Schreibrecht in dmOffice geöffnet hat.");

    // ---------------- Angaben zur Datei ----------------

    /// <summary>ETag für Ansehende: Aus der Prüfsumme des Originals ließen sich interne Werte durch Ausprobieren bestätigen, deshalb ein davon abgeleiteter.</summary>
    public static string Tag(UserDb db, string etag)
    {
        var key = db.Get(KeyName);
        if (key == null)
        {
            db.Exec("INSERT OR IGNORE INTO kv(key,value) VALUES($k,$v)", ("$k", KeyName), ("$v", Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32))));
            key = db.Get(KeyName)!;
        }
        return "\"" + Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(key), Encoding.UTF8.GetBytes(etag)))[..24] + "\"";
    }

    private static long Size(UserDb db, string etag, long size)
    {
        using var c = db.Open();
        return Has(c) ? UserDb.Query(c, "SELECT size FROM doc_public WHERE etag=$e", r => (long?)r.GetInt64(0), ("$e", etag)).FirstOrDefault() ?? size : size;
    }

    /// <summary>Eintrag, wie Ansehende ihn sehen: ETag und Größe passen zu dem, was sie bekommen.</summary>
    public static FileEntry Seen(UserDb db, FileEntry f) => f.IsDir || !DocCopies.IsDoc(f.Name) ? f : f with { Etag = Tag(db, f.Etag), Size = Size(db, f.Etag, f.Size) };
    public static List<FileVersion> Seen(UserDb db, string name, List<FileVersion> list) =>
        !DocCopies.IsDoc(name) ? list : list.Select(v => v with { Etag = Tag(db, v.Etag), Size = Size(db, v.Etag, v.Size) }).ToList();

    /// <summary>Prüfsumme des Ausgelieferten, null: wird nicht ausgeliefert</summary>
    public static string? Hash(UserDb db, FileEntry f)
    {
        if (!DocCopies.IsDoc(f.Name)) return FileHashes.Of(db, f.Path);
        try { using var s = Open(db, f); return FileStore.Hex(SHA256.HashData(s)); }
        catch (UnauthorizedAccessException) { return null; }
    }
}
// [/feature:dmdoc]
