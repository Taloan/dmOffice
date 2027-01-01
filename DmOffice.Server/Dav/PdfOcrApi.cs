// [feature:pdfconvert]
using DmOffice.Core;
using DmOffice.Search;
using SkiaSharp;

namespace DmOffice.Dav;

/// <summary>
/// Texterkennung für den PDF-Editor (Kennung pdfconvert): Der Browser zeichnet die Seite und schickt sie als Bild, der Server nennt die
/// Wörter mit ihrer Lage, den Text schreibt der Browser in die PDF. Der Server sieht so nur die Seiten, die erkannt werden sollen, und
/// speichert nichts (nur der Arbeitsordner von <see cref="Ocr"/>, danach überschrieben und gelöscht).
/// </summary>
public static class PdfOcrApi
{
    internal const int MaxBytes = 25 * 1024 * 1024;
    internal const long MaxPixels = 50_000_000;
    /// <summary>Tesseract nimmt je Seite höchstens 32767 Pixel an.</summary>
    internal const int MaxSide = 32_767;
    /// <summary>Zusammen mit SlotWait unter 100 Sekunden: So lange wartet der verschlüsselte Umschlag (HttpClient „e2e“) auf die Antwort.</summary>
    private static readonly TimeSpan PageTimeout = TimeSpan.FromSeconds(75);

    private static readonly SemaphoreSlim Slots = new(2);
    /// <summary>Wartezeit auf einen freien Platz (Tests verkürzen sie).</summary>
    internal static TimeSpan SlotWait = TimeSpan.FromSeconds(15);
    /// <summary>Anfragen halten ihr Bild beim Warten im Speicher: darüber sofort „ausgelastet“.</summary>
    internal const int MaxOpen = 10;
    private static int _open;

    /// <summary>Ersatz für Tesseract in Tests (Bild, Endung → TSV); sonst null.</summary>
    internal static Func<byte[], string, CancellationToken, string>? Engine;

    public static void Map(WebApplication app)
    {
        var api = app.MapGroup("/api/pdf").RequireAuthorization();
        api.MapGet("/ocr", (HttpContext http) =>
        {
            http.Response.Headers.CacheControl = "no-store"; // dmOffice Desktop kann die Texterkennung im laufenden Betrieb einrichten
            return Results.Ok(new { available = Ready, reason = Ready ? null : Ocr.Current.Reason, languages = Ocr.Current.Languages.Split('+', StringSplitOptions.RemoveEmptyEntries) });
        });
        api.MapPost("/ocr", RecognizeAsync);
    }

    /// <summary>Auflösung, mit der der Browser die Seite gezeichnet hat. Außerhalb dessen, was Tesseract annimmt (70 bis 2400), schätzt es selbst.</summary>
    internal static int Dpi(int dpi) => dpi is >= 70 and <= 2400 ? dpi : 0;

    private static bool Ready => Engine != null || Ocr.Available;

    private static IResult Fail(int status, string code, string error) => Results.Json(new { error, code }, statusCode: status);
    private static IResult TooBig() => Fail(413, "too_big", "Das Bild der Seite ist größer als 25 MB.");
    private static IResult Busy() => Fail(503, "busy", "Gerade werden andere Seiten erkannt. Bitte gleich noch einmal versuchen.");

    private static async Task<IResult> RecognizeAsync(HttpContext http, CancellationToken ct, int dpi = 0)
    {
        if (http.Request.ContentLength > MaxBytes) return TooBig();
        if (!Ready) return Fail(503, "unavailable", Ocr.Current.Reason ?? "Keine Texterkennung.");
        if (Interlocked.Increment(ref _open) > MaxOpen) { Interlocked.Decrement(ref _open); return Busy(); }
        try
        {
            byte[] data;
            try { data = await ReadLimit.ReadAllAsync(http.Request.Body, MaxBytes, ct, http.Request.ContentLength ?? 0); }
            catch (ReadLimit.TooLargeException) { return TooBig(); }
            var (ext, width, height, error) = Check(data);
            if (error != null) return error;
            if (!await Slots.WaitAsync(SlotWait, ct)) return Busy();
            string tsv;
            try { tsv = await Task.Run(() => Engine is { } test ? test(data, ext, ct) : Ocr.ImageTsv(data, ext, PageTimeout, ct, dpi: Dpi(dpi)), ct); }
            catch (TimeoutException) { return Fail(504, "timeout", "Die Texterkennung dieser Seite hat zu lange gedauert."); }
            // Meldung von Tesseract: englisch und mit Pfaden des Servers
            catch (InvalidOperationException) { return Fail(422, "failed", "Die Texterkennung konnte diese Seite nicht lesen."); }
            finally { Slots.Release(); }
            http.Response.Headers.CacheControl = "no-store";
            return Results.Ok(Answer(OcrWords.Parse(tsv), width, height));
        }
        finally { Interlocked.Decrement(ref _open); }
    }

    /// <summary>Format an den ersten Bytes, Größe aus dem Bildkopf: beides, bevor ein Programm das Bild öffnet.</summary>
    internal static (string Ext, int Width, int Height, IResult? Error) Check(byte[] d)
    {
        ReadOnlySpan<byte> png = [0x89, (byte)'P', (byte)'N', (byte)'G', 0x0D, 0x0A, 0x1A, 0x0A], jpeg = [0xFF, 0xD8, 0xFF];
        var (ext, format) = d.AsSpan().StartsWith(png) ? (".png", SKEncodedImageFormat.Png) : d.AsSpan().StartsWith(jpeg) ? (".jpg", SKEncodedImageFormat.Jpeg) : ("", default);
        if (ext == "") return ("", 0, 0, Fail(415, "format", "Nur PNG- und JPEG-Bilder lassen sich erkennen."));
        using var codec = SKCodec.Create(new MemoryStream(d));
        if (codec == null || codec.EncodedFormat != format || codec.Info.Width <= 0 || codec.Info.Height <= 0)
            return ("", 0, 0, Fail(422, "unreadable", Ocr.UnreadableImage));
        var (w, h) = (codec.Info.Width, codec.Info.Height);
        return (long)w * h > MaxPixels || w > MaxSide || h > MaxSide
            ? ("", w, h, Fail(413, "too_many_pixels", "Das Bild der Seite hat zu viele Bildpunkte (höchstens 50 Megapixel und 32767 je Seite)."))
            : (ext, w, h, null);
    }

    /// <summary>Antwort wie web/src/pdf/ocrTypes.ts (OcrPage). Die Größe steht auch bei einer leeren Seite fest.</summary>
    private static object Answer(OcrWords.Page page, int width, int height) => new
    {
        width = page.Width > 0 ? page.Width : width,
        height = page.Height > 0 ? page.Height : height,
        words = page.Words.Select(w => new
        {
            x = w.Left, y = w.Top, w = w.Width, h = w.Height, c = Math.Round(Math.Clamp(w.Conf, 0, 100), 1), b = w.Block, p = w.Par, l = w.Line, t = w.Text,
        }),
    };
}
// [/feature:pdfconvert]
