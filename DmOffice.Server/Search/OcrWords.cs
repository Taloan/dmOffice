using System.Globalization;

namespace DmOffice.Search;

/// <summary>
/// TSV von Tesseract (<see cref="Ocr.ImageTsv"/>) als Wörter mit Lage: die eine Stelle, die das Format kennt. Rezept-Scan, Bons und die
/// Texterkennung im PDF-Editor fassen die Wörter danach je nach Bedarf zu Zeilen zusammen.
/// </summary>
public static class OcrWords
{
    /// <summary>Wort in Pixeln des Bilds, Ursprung oben links; Conf = Sicherheit 0–100 (unverändert aus der Datei).</summary>
    public sealed record Word(int Block, int Par, int Line, double Left, double Top, double Width, double Height, double Conf, string Text);

    /// <summary>Breite und Höhe des erkannten Bilds (Zeile der Ebene 1; 0, wenn sie fehlt) und die Wörter in der Reihenfolge der Datei.</summary>
    public sealed record Page(int Width, int Height, List<Word> Words);

    /// <summary>Spalten: level, page, block, par, line, word, left, top, width, height, conf, text. Leere Wörter und unlesbare Zeilen fallen weg.</summary>
    public static Page Parse(string tsv)
    {
        int width = 0, height = 0;
        var words = new List<Word>();
        foreach (var row in tsv.Split('\n'))
        {
            var c = row.TrimEnd('\r').Split('\t');
            if (c.Length >= 10 && c[0] == "1" && width == 0) { width = (int)Num(c[8]); height = (int)Num(c[9]); continue; }
            if (c.Length < 12 || c[0] != "5") continue;
            var text = c[11].Trim();
            if (text.Length == 0) continue;
            if (!int.TryParse(c[2], out var block) || !int.TryParse(c[3], out var par) || !int.TryParse(c[4], out var line)) continue;
            words.Add(new Word(block, par, line, Num(c[6]), Num(c[7]), Num(c[8]), Num(c[9]), Num(c[10]), text));
        }
        return new Page(width, height, words);
    }

    private static double Num(string s) => double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var v) && double.IsFinite(v) ? v : 0;
}
