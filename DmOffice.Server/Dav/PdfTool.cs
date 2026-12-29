using System.Globalization;
using System.Text.RegularExpressions;
using DmOffice.Search;

namespace DmOffice.Dav;

/// <summary>
/// PDF-Seiten über Poppler (pdfinfo, pdftoppm) als eigener Prozess mit Speichergrenze und Zeitgrenze - ein Hänger oder Absturz
/// an einer präparierten Datei trifft so nur das Werkzeug, nicht den Server. Unter Linux (im Image) und Windows (dmOffice Desktop) mit beiden Programmen;
/// sonst null, dann rendert PDFium im Serverprozess.
/// </summary>
public static partial class PdfTool
{
    /// <summary>Beide Programme sind vorhanden (noch ohne Probe).</summary>
    private static readonly Lazy<(string Info, string Render)?> Programs = new(() =>
        (OperatingSystem.IsLinux() || OperatingSystem.IsWindows()) && Ocr.Find("pdfinfo") is { } i && Ocr.Find("pdftoppm") is { } r ? (i, r) : null);

    /// <summary>So lange gilt eine gescheiterte Probe, dann folgt die nächste.</summary>
    private static readonly TimeSpan ProbePause = TimeSpan.FromMinutes(10);

    private static readonly ToolProbe FileProbe = new(FileWorks, ProbePause,
        () => Warn("PDF-Vorschau: Poppler-Probe fehlgeschlagen, bis zu einer erfolgreichen Probe rechnet PDFium im Serverprozess."),
        () => Note("PDF-Vorschau: Poppler-Probe jetzt erfolgreich."));

    private static readonly ToolProbe PipeProbe = new(PipeWorks, ProbePause,
        () => Warn("PDF-Vorschau aus dem Tresor: Poppler-Probe ohne Datei fehlgeschlagen, bis zu einer erfolgreichen Probe rechnet PDFium im Serverprozess."),
        () => Note("PDF-Vorschau aus dem Tresor: Poppler-Probe ohne Datei jetzt erfolgreich."));

    private static void Warn(string text) => Core.SystemLog.Add(LogLevel.Warning, "Dateien", text);
    private static void Note(string text) => Core.SystemLog.Add(LogLevel.Information, "Dateien", text);

    /// <summary>Beide Programme mit gelungener Probe, sonst null.</summary>
    private static (string Info, string Render)? Found => Programs.Value is { } t && FileProbe.Works ? t : null;

    public static bool Available => Found != null;

    /// <summary>Höchstens zwei Seiten zugleich (jede Anfrage ein eigener Prozess).</summary>
    private static readonly SemaphoreSlim Gate = new(2);

    /// <summary>Beide Programme da und eine kleine Probeseite klappt - sonst PDFium wie bisher.</summary>
    private static bool FileWorks()
    {
        if (Programs.Value is not { } t) return false;
        var probe = System.Text.Encoding.ASCII.GetBytes(
            "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
            "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
        var ok = Info(probe, 0, t) is { Pages: 1, Width: > 0 } && Render(probe, 0, 100, t) is { Length: > 0 };
        if (ok) Console.WriteLine("PDF-Vorschau: Poppler als eigener Prozess.");
        return ok;
    }

    /// <summary>
    /// Nehmen beide Programme die PDF auch über die Standardeingabe an und liefern das Bild über die Standardausgabe? Die Probeseite
    /// enthält Bytes, die eine Leitung im Textmodus verändern würde (0x1A, Zeilenenden) - dann schlägt die Probe fehl.
    /// </summary>
    private static bool PipeWorks()
    {
        if (Programs.Value is not { } t) return false;
        var probe = System.Text.Encoding.Latin1.GetBytes(
            "%PDF-1.4\n%\u001a\r\n\u00e2\u00e3\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
            "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
        if (InfoPiped(probe, 0, t) is not { Pages: 1, Width: > 0 } || RenderPiped(probe, 0, 100, t) is not { Length: > 0 } jpeg) return false;
        try
        {
            using var bmp = SkiaSharp.SKBitmap.Decode(jpeg);
            return bmp is { Width: 100, Height: 50 };
        }
        catch (Exception) { return false; }
    }

    /// <summary>Poppler rechnet ohne Datei (<see cref="InfoPiped(byte[], int)"/>, <see cref="RenderPiped(byte[], int, int)"/>).</summary>
    public static bool Piped => Found != null && PipeProbe.Works;

    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(30);

    /// <summary>
    /// Höchste Ausgabe: pdfinfo druckt Titel, Stichwörter usw. ungekürzt, und die stehen in der PDF gepackt - wenige KB ergäben sonst
    /// hunderte MB im Speicher des Servers. Ein Seitenbild ist höchstens 2000 x 8000 Punkte groß.
    /// </summary>
    internal const long InfoMost = 1024 * 1024, ImageMost = 64 * 1024 * 1024;

    /// <summary>Zählstelle: meldet jede PDF, bevor sie als Datei in den Arbeitsordner geschrieben wird (Tests: Inhalt aus dem Tresor kommt hier nie an).</summary>
    internal static event Action<byte[]>? Writing;

    /// <summary>Seitenzahl und Größe (pt) einer Seite (ab 0); null, wenn Poppler fehlt oder die Datei nicht liest.</summary>
    public static (int Pages, double Width, double Height)? Info(byte[] pdf, int page = 0) =>
        Found is { } t ? Info(pdf, page, t) : null;

    private static (int Pages, double Width, double Height)? Info(byte[] pdf, int page, (string Info, string Render) t)
    {
        if (!Gate.Wait(Timeout)) return null;
        var dir = Ocr.TempDir();
        try
        {
            var file = Path.Combine(dir, "doc.pdf");
            Writing?.Invoke(pdf);
            File.WriteAllBytes(file, pdf);
            var p = (page + 1).ToString(CultureInfo.InvariantCulture);
            var (code, output, _) = Ocr.Run(t.Info, new[] { "-f", p, "-l", p, file }, null, Timeout, most: InfoMost);
            return code == 0 ? Parse(output) : null;
        }
        catch (Exception) { return null; }
        finally { Ocr.Clean(dir); Gate.Release(); }
    }

    private static (int Pages, double Width, double Height)? Parse(string output)
    {
        var pages = PagesLine().Match(output);
        var size = SizeLine().Match(output);
        if (!pages.Success) return null;
        var count = int.Parse(pages.Groups[1].Value, CultureInfo.InvariantCulture);
        if (!size.Success) return (count, 0, 0);
        return (count, double.Parse(size.Groups[1].Value, CultureInfo.InvariantCulture), double.Parse(size.Groups[2].Value, CultureInfo.InvariantCulture));
    }

    /// <summary>Wie <see cref="Info(byte[], int)"/>, aber ohne Datei im Arbeitsordner (Inhalt aus einem verschlüsselten Bereich).</summary>
    public static (int Pages, double Width, double Height)? InfoPiped(byte[] pdf, int page = 0) =>
        Found is { } t ? InfoPiped(pdf, page, t) : null;

    private static (int Pages, double Width, double Height)? InfoPiped(byte[] pdf, int page, (string Info, string Render) t)
    {
        if (!Gate.Wait(Timeout)) return null;
        try
        {
            var p = (page + 1).ToString(CultureInfo.InvariantCulture);
            var (code, output) = Ocr.RunPiped(t.Info, new[] { "-f", p, "-l", p, "-" }, pdf, Timeout, most: InfoMost);
            return code == 0 ? Parse(System.Text.Encoding.UTF8.GetString(output)) : null;
        }
        catch (Exception) { return null; }
        finally { Gate.Release(); }
    }

    /// <summary>Wie <see cref="Render(byte[], int, int)"/>, aber ohne Datei im Arbeitsordner (Inhalt aus einem verschlüsselten Bereich).</summary>
    public static byte[]? RenderPiped(byte[] pdf, int page, int width) =>
        Found is { } t ? RenderPiped(pdf, page, width, t) : null;

    private static byte[]? RenderPiped(byte[] pdf, int page, int width, (string Info, string Render) t)
    {
        if (!Gate.Wait(Timeout)) return null;
        try
        {
            var p = (page + 1).ToString(CultureInfo.InvariantCulture);
            // Ohne Zielname schreibt pdftoppm das Bild auf die Standardausgabe
            var (code, jpeg) = Ocr.RunPiped(t.Render, new[] { "-f", p, "-l", p, "-singlefile", "-jpeg", "-jpegopt", "quality=85",
                "-scale-to-x", width.ToString(CultureInfo.InvariantCulture), "-scale-to-y", "-1", "-" }, pdf, Timeout, most: ImageMost);
            return code == 0 && jpeg.AsSpan().StartsWith((ReadOnlySpan<byte>)[0xFF, 0xD8]) ? jpeg : null;
        }
        catch (Exception) { return null; }
        finally { Gate.Release(); }
    }

    /// <summary>Seite (ab 0) in der Breite als JPEG (weißer Grund); null bei Fehler.</summary>
    public static byte[]? Render(byte[] pdf, int page, int width) =>
        Found is { } t ? Render(pdf, page, width, t) : null;

    private static byte[]? Render(byte[] pdf, int page, int width, (string Info, string Render) t)
    {
        if (!Gate.Wait(Timeout)) return null;
        var dir = Ocr.TempDir();
        try
        {
            var file = Path.Combine(dir, "doc.pdf");
            Writing?.Invoke(pdf);
            File.WriteAllBytes(file, pdf);
            var prefix = Path.Combine(dir, "seite");
            var p = (page + 1).ToString(CultureInfo.InvariantCulture);
            var (code, _, _) = Ocr.Run(t.Render, new[] { "-f", p, "-l", p, "-singlefile", "-jpeg", "-jpegopt", "quality=85",
                "-scale-to-x", width.ToString(CultureInfo.InvariantCulture), "-scale-to-y", "-1", file, prefix }, null, Timeout);
            var jpg = prefix + ".jpg";
            return code == 0 && File.Exists(jpg) ? File.ReadAllBytes(jpg) : null;
        }
        catch (Exception) { return null; }
        finally { Ocr.Clean(dir); Gate.Release(); }
    }

    [GeneratedRegex(@"^Pages:\s+(\d+)", RegexOptions.Multiline)]
    private static partial Regex PagesLine();

    [GeneratedRegex(@"^Page\s+\d+\s+size:\s+([\d.]+)\s+x\s+([\d.]+)", RegexOptions.Multiline)]
    private static partial Regex SizeLine();
}
