using System.Text;
using DmOffice.Search;
using SkiaSharp;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Content;
using UglyToad.PdfPig.DocumentLayoutAnalysis.WordExtractor;

namespace DmOffice.Dms;

/// <summary>
/// Text in einem Bereich einer Seite (Rahmen im Betrachter, um ein Feld wie Titel oder Dokumentdatum daraus zu übernehmen).
/// Erst aus der Textschicht der PDF (Text-PDF oder Archivfassung mit unsichtbarer Textschicht), sonst Texterkennung nur für den
/// Ausschnitt. Bereich in Anteilen der Seite (0..1), Ursprung oben links.
/// </summary>
public static class DmsRegion
{
    public sealed record Area(int Page, double X0, double Y0, double X1, double Y1);

    /// <summary>Gefundener Text (Zeilen mit \n getrennt) und ob er aus der Texterkennung des Ausschnitts kommt.</summary>
    public sealed record Found(string Text, bool Ocr);

    /// <summary>Bildbreite für die Texterkennung des Ausschnitts (etwa 300 dpi bei A4).</summary>
    private const int OcrWidth = 2480;

    /// <param name="inMemory">Dokument aus dem Tresor-Bereich: Das Seitenbild für den Ausschnitt entsteht nur im Arbeitsspeicher
    /// (die ganze PDF kommt nicht in den Arbeitsordner). Die Texterkennung des Ausschnitts selbst bleibt, wie sie ist.</param>
    public static Found TextIn(byte[] pdf, Area a, DmsHost host, CancellationToken ct, bool inMemory = false)
    {
        var (x0, x1) = (Math.Clamp(Math.Min(a.X0, a.X1), 0, 1), Math.Clamp(Math.Max(a.X0, a.X1), 0, 1));
        var (y0, y1) = (Math.Clamp(Math.Min(a.Y0, a.Y1), 0, 1), Math.Clamp(Math.Max(a.Y0, a.Y1), 0, 1));
        var text = FromTextLayer(pdf, a.Page, x0, y0, x1, y1);
        if (text.Length > 0 || !Ocr.Available) return new(text, false);
        var page = host.PdfPage(pdf, a.Page, OcrWidth, inMemory);
        if (page == null) return new("", false);
        return new(Clean(Ocr.Region(Crop(page, x0, y0, x1, y1), TimeSpan.FromSeconds(60), ct)), true);
    }

    /// <summary>Wörter der Textschicht, deren Mitte im Bereich liegt; Zeile für Zeile von oben, in der Zeile von links.</summary>
    internal static string FromTextLayer(byte[] pdf, int pageIndex, double x0, double y0, double x1, double y1)
    {
        try
        {
            using var doc = PdfDocument.Open(pdf, DmOffice.Search.PdfGuard.Options());
            if (pageIndex < 0 || pageIndex >= doc.NumberOfPages) return "";
            var page = doc.GetPage(pageIndex + 1);
            // PDF: Ursprung unten links
            double left = x0 * page.Width, right = x1 * page.Width, top = (1 - y0) * page.Height, bottom = (1 - y1) * page.Height;
            // Wörter nach dem Abstand der Buchstaben: Textschichten aus Texterkennung setzen jeden Buchstaben einzeln und oft ohne
            // Leerzeichen - sonst kam „F u j i f i l m 1 8“ statt „Fujifilm 18“ heraus
            var words = page.GetWords(NearestNeighbourWordExtractor.Instance).Where(w => !string.IsNullOrWhiteSpace(w.Text)).Where(w =>
            {
                var b = w.BoundingBox;
                var (cx, cy) = ((b.Left + b.Right) / 2, (b.Bottom + b.Top) / 2);
                return cx >= left && cx <= right && cy >= bottom && cy <= top;
            }).ToList();
            return Lines(words);
        }
        catch (Exception) { return ""; }
    }

    // [feature:attpreview]
    /// <summary>Zusammenhängendes Stück einer Zeile: Lage in Anteilen der Seite (Ursprung oben links) und Text.</summary>
    public sealed record Span(double X, double Y, double W, double H, string T);
    /// <summary>Seite für die Anhang-Vorschau: Größe in Punkt und die Textschicht, je Zeile von links nach rechts.</summary>
    public sealed record PageText(double W, double H, List<List<Span>> Lines);

    /// <summary>
    /// Textschicht der ersten Seiten zum Markieren in der Vorschau. Weiter auseinander stehende Wörter einer Zeile (Spalten,
    /// Tabellen) bleiben getrennte Stücke, damit die Markierung über ihrem Text liegt. Leer, wenn sich die Datei nicht lesen lässt.
    /// </summary>
    public static List<PageText> Layer(byte[] pdf, int maxPages, CancellationToken ct)
    {
        var pages = new List<PageText>();
        try
        {
            using var doc = PdfDocument.Open(pdf, DmOffice.Search.PdfGuard.Options());
            var chars = 0;
            for (var n = 1; n <= Math.Min(doc.NumberOfPages, maxPages); n++)
            {
                ct.ThrowIfCancellationRequested();
                double w = 595, h = 842;
                var lines = new List<List<Span>>();
                try
                {
                    var page = doc.GetPage(n);
                    if (page.Width > 0 && page.Height > 0) (w, h) = (page.Width, page.Height);
                    // Obergrenze: eine Seite voller Buchstaben soll weder Server noch Browser aufhalten
                    if (chars < MaxLayerChars && page.Letters.Count < MaxLayerChars)
                        foreach (var line in Rows(page.GetWords(NearestNeighbourWordExtractor.Instance).Where(x => !string.IsNullOrWhiteSpace(x.Text)).ToList()))
                        {
                            var spans = new List<Span>();
                            var part = new List<Word>();
                            foreach (var word in line)
                            {
                                if (part.Count > 0 && word.BoundingBox.Left - part[^1].BoundingBox.Right > Math.Max(4, word.BoundingBox.Height * 1.2))
                                { spans.Add(Join(part, w, h)); part = []; }
                                part.Add(word);
                                chars += word.Text.Length;
                            }
                            if (part.Count > 0) spans.Add(Join(part, w, h));
                            lines.Add(spans);
                        }
                }
                catch (Exception e) when (e is not OperationCanceledException) { }
                pages.Add(new(w, h, lines));
            }
        }
        catch (Exception e) when (e is not OperationCanceledException) { }
        return pages;
    }

    private const int MaxLayerChars = 200_000;

    private static Span Join(List<Word> words, double w, double h)
    {
        double left = words.Min(x => x.BoundingBox.Left), right = words.Max(x => x.BoundingBox.Right);
        double top = words.Max(x => x.BoundingBox.Top), bottom = words.Min(x => x.BoundingBox.Bottom);
        return new(R(left / w), R(1 - top / h), R((right - left) / w), R((top - bottom) / h), string.Join(" ", words.Select(x => x.Text)));
        static double R(double v) => double.IsFinite(v) ? Math.Round(v, 5) : 0;
    }
    // [/feature:attpreview]

    private static string Lines(List<Word> words) =>
        string.Join("\n", Rows(words).Select(l => string.Join(" ", l.Select(w => w.Text))));

    /// <summary>Wörter zu Zeilen von oben nach unten, in der Zeile von links.</summary>
    private static List<List<Word>> Rows(List<Word> words)
    {
        var lines = new List<List<Word>>();
        foreach (var w in words.OrderByDescending(w => w.BoundingBox.Top))
        {
            var mid = (w.BoundingBox.Top + w.BoundingBox.Bottom) / 2;
            var line = lines.FirstOrDefault(l => Math.Abs((l[0].BoundingBox.Top + l[0].BoundingBox.Bottom) / 2 - mid) < Math.Max(2, l[0].BoundingBox.Height / 2));
            if (line == null) lines.Add([w]); else line.Add(w);
        }
        return lines.Select(l => l.OrderBy(w => w.BoundingBox.Left).ToList()).ToList();
    }

    private static byte[] Crop(byte[] jpeg, double x0, double y0, double x1, double y1)
    {
        using var bmp = SKBitmap.Decode(jpeg);
        var r = SKRectI.Create((int)(x0 * bmp.Width), (int)(y0 * bmp.Height),
            Math.Max(1, (int)((x1 - x0) * bmp.Width)), Math.Max(1, (int)((y1 - y0) * bmp.Height)));
        using var part = new SKBitmap(r.Width, r.Height);
        bmp.ExtractSubset(part, r);
        using var img = SKImage.FromBitmap(part);
        using var data = img.Encode(SKEncodedImageFormat.Png, 100);
        return data.ToArray();
    }

    /// <summary>Leerzeilen und Leerzeichen am Rand weg.</summary>
    private static string Clean(string s) =>
        string.Join("\n", s.Replace("\r", "").Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0));
}
