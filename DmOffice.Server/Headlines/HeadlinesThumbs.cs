using DmOffice.Core;

namespace DmOffice.Headlines;

/// <summary>
/// Mini-Vorschaubilder der Schlagzeilenliste (Kennung headlines): das Bild aus dem Feed, sonst das Aufmacherbild der Seite
/// (og:image), einmal über den Server geholt, verkleinert (WebP) und in der Datenbank des Benutzers gemerkt. Der Browser lädt
/// so nie fremde Adressen. Kein Bild wird ebenfalls gemerkt und erst nach einigen Tagen wieder versucht.
/// </summary>
public static class HeadlinesThumbs
{
    public const int Size = 192, MaxKept = 4000;
    // [feature:headviews]
    /// <summary>Größere Fassung für die Ansichten mit großen Bildern (Kennung headviews), gemerkt unter eigener Kennung.</summary>
    public const int LargeSize = 720;
    // [/feature:headviews]
    private static readonly TimeSpan RetryAfter = TimeSpan.FromDays(3);
    private const long MaxHead = 512 * 1024;
    /// <summary>Höchstens so viele Abrufe gleichzeitig (alle Benutzer zusammen), damit eine lange Liste die Quellen nicht überrennt.</summary>
    private static readonly SemaphoreSlim Gate = new(6);

    private const string Schema = "CREATE TABLE IF NOT EXISTS headline_thumb (mark TEXT PRIMARY KEY, data BLOB NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID";

    /// <summary>Gemerktes Bild: Daten (leer = keines vorhanden) oder null, wenn noch nicht (oder zu lange nicht) versucht.</summary>
    internal static byte[]? Stored(UserDb db, string mark)
    {
        db.Exec(Schema);
        var row = db.Query("SELECT data, at FROM headline_thumb WHERE mark = $m", r => ((byte[])r[0], r.GetInt64(1)), ("$m", mark)).FirstOrDefault();
        if (row.Item1 == null) return null;
        if (row.Item1.Length == 0 && DateTimeOffset.UtcNow.ToUnixTimeSeconds() - row.Item2 > RetryAfter.TotalSeconds) return null;
        return row.Item1;
    }

    internal static void Store(UserDb db, string mark, byte[] data)
    {
        db.Exec(Schema);
        db.Exec("INSERT OR REPLACE INTO headline_thumb (mark, data, at) VALUES ($m, $d, $a)", ("$m", mark), ("$d", data), ("$a", DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
        if (Random.Shared.Next(50) == 0)
            db.Exec("DELETE FROM headline_thumb WHERE mark NOT IN (SELECT mark FROM headline_thumb ORDER BY at DESC LIMIT $n)", ("$n", MaxKept));
    }

    /// <summary>Vorschaubild zu einem Artikel; image: das Bild aus dem Feed, falls bekannt. Null: kein Bild.</summary>
    public static async Task<byte[]?> GetAsync(UserDb db, string link, string? image, Func<Uri, bool>? blocked, CancellationToken ct
        , bool large = false // [feature:headviews]
        )
    {
        var mark = HeadlinesApi.Mark(link);
        var size = Size;
        // [feature:headviews]
        if (large) { mark += "|l"; size = LargeSize; }
        // [/feature:headviews]
        if (Stored(db, mark) is { } have) return have.Length > 0 ? have : null;
        await Gate.WaitAsync(ct);
        byte[]? result;
        try
        {
            if (Stored(db, mark) is { } again) return again.Length > 0 ? again : null;
            result = await FetchAsync(link, image, blocked, size, ct);
        }
        finally { Gate.Release(); }
        // Quelle gerade nicht erreichbar: nichts merken, beim nächsten Anzeigen neu versuchen
        if (result == null) return null;
        Store(db, mark, result);
        return result.Length > 0 ? result : null;
    }

    /// <summary>Verkleinertes Bild; leer: es gibt keines; null: gerade nicht abrufbar.</summary>
    private static async Task<byte[]?> FetchAsync(string link, string? image, Func<Uri, bool>? blocked, int size, CancellationToken ct)
    {
        try
        {
            var src = image is { Length: > 0 } ? HeadlinesFetch.ParseUrl(image) : null;
            if (src == null)
            {
                // Kein Bild im Feed: Aufmacherbild aus dem Kopf der Seite
                var page = HeadlinesFetch.ParseUrl(link);
                var (html, type, final) = await HeadlinesFetch.GetAsync(page, MaxHead, ct, "text/html,application/xhtml+xml;q=0.9", head: true);
                if (type != null && !type.Contains("html", StringComparison.OrdinalIgnoreCase)) return [];
                if (HeadlinesFetch.LeadImage(HeadlinesFetch.Decode(html, type), final) is not { } lead) return [];
                src = new Uri(lead);
            }
            if (blocked?.Invoke(src) == true) return [];
            var (data, mime, _) = await HeadlinesFetch.GetAsync(src, HeadlinesFetch.MaxImage, ct, "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8");
            var m = (mime ?? "").Split(';')[0].Trim().ToLowerInvariant();
            if (m.Length > 0 && (!m.StartsWith("image/") || m.Contains("svg"))) return [];
            return DmOffice.Dav.Thumbs.FromBytes(data, size) ?? [];
        }
        catch (Exception e) when (!ct.IsCancellationRequested && e is HttpRequestException or TaskCanceledException) { return null; }
        // Statuscode, zu groß, ungültige Adresse: gilt als kein Bild
        catch (Exception e) when (!ct.IsCancellationRequested && e is InvalidOperationException or ArgumentException or UriFormatException) { return []; }
    }
}
