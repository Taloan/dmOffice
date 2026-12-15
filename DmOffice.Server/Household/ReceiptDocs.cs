using System.Globalization;
using System.Text.RegularExpressions;
using DmOffice.Dms;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Content;
using UglyToad.PdfPig.DocumentLayoutAnalysis.WordExtractor;

namespace DmOffice.Household;

/// <summary>
/// Belege ohne Texterkennung lesen (docs/haushalt-luecken.md C1–C3): E-Rechnung (ZUGFeRD/XRechnung) zuerst, dann die Textebene der PDF;
/// Rechnungen (Telefon, Strom, Versicherung …) ohne Positionen: nur Betrag, Datum, Absender.
/// </summary>
public static class ReceiptDocs
{
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    /// <summary>Merkmale einer Rechnung (Briefform), die ein Kassenbon nicht hat.</summary>
    private static readonly Regex InvoiceRx = new(@"(rechnungs-?\s?n(umme)?r|rechnungsdatum|rechnungsbetrag|ihre\s+rechnung|kunden-?\s?n(umme)?r|vertrags-?\s?n(umme)?r|leistungszeitraum|abrechnungszeitraum|zahlbar\s+bis|wird\s+.{0,30}abgebucht)", RegexOptions.IgnoreCase);
    private static readonly Regex InvoiceTotalRx = new(@"(rechnungsbetrag|rechnungssumme|gesamtbetrag|endbetrag|gesamtsumme|zahlbetrag|zu\s+zahlen(der\s+betrag)?|bruttobetrag|summe\s+brutto|gesamt\s+brutto|gesamt\s*\(brutto\)|offener\s+betrag|abbuchungsbetrag)", RegexOptions.IgnoreCase);
    private static readonly Regex InvoiceDateRx = new(@"(rechnungsdatum|datum\s+der\s+rechnung|ausstellungsdatum|\bdatum\b)", RegexOptions.IgnoreCase);
    private static readonly Regex AmountRx = new(@"(?<![\d.,])(-)?(\d{1,3}(?:\.\d{3})+|\d{1,7}),(\d{2})(?![\d,])");
    private static readonly Regex LegalRx = new(@"^(.{2,60}?\b(GmbH\s*&\s*Co\.?\s*KG|GmbH|AG|SE|KG|OHG|mbH|e\.\s?V\.|eG|UG(\s*\(haftungsbeschränkt\))?|Ltd\.?|Inc\.?|S\.?A\.?|B\.?V\.?))(?![\p{L}])", RegexOptions.IgnoreCase);
    private static readonly Regex DomainRx = new(@"(?:www\.|@)([a-z0-9-]{2,40})\.(de|com|eu|net|at|ch|org)\b", RegexOptions.IgnoreCase);
    private static readonly Regex MonthRx = new(@"(?<!\d)(\d{1,2})\.\s*(januar|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember)\s+(20\d\d)", RegexOptions.IgnoreCase);
    private static readonly string[] Months = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];

    /// <summary>
    /// Textebene einer PDF als Zeilen (Wörter nach Höhe gruppiert, je Seite von oben). Leer bei PDFs ohne Text (gescannte Bilder) oder Fehlern.
    /// Top in Punkten, Seiten untereinander.
    /// </summary>
    public static List<ReceiptLine> PdfLines(byte[] data, int maxPages, out int pagesRead, out int pagesTotal)
    {
        var lines = new List<ReceiptLine>();
        pagesRead = 0; pagesTotal = 0;
        try
        {
            using var doc = PdfDocument.Open(data, new ParsingOptions { UseLenientParsing = true, SkipMissingFonts = true });
            pagesTotal = doc.NumberOfPages;
            double offset = 0;
            for (int p = 1; p <= Math.Min(maxPages, doc.NumberOfPages); p++)
            {
                var page = doc.GetPage(p);
                var words = page.GetWords(NearestNeighbourWordExtractor.Instance).Where(w => !string.IsNullOrWhiteSpace(w.Text)).ToList();
                pagesRead = p;
                var rows = new List<(double Y, double H, List<Word> Words)>();
                foreach (var w in words.OrderByDescending(w => (w.BoundingBox.Top + w.BoundingBox.Bottom) / 2))
                {
                    double y = (w.BoundingBox.Top + w.BoundingBox.Bottom) / 2, h = Math.Max(1, w.BoundingBox.Height);
                    int at = rows.FindIndex(r => Math.Abs(r.Y - y) <= Math.Min(r.H, h) * 0.5);
                    if (at < 0) rows.Add((y, h, [w]));
                    else rows[at].Words.Add(w);
                }
                foreach (var r in rows.OrderByDescending(r => r.Y))
                {
                    var ws = r.Words.OrderBy(w => w.BoundingBox.Left).ToList();
                    double top = ws.Max(w => w.BoundingBox.Top), bottom = ws.Min(w => w.BoundingBox.Bottom);
                    lines.Add(new ReceiptLine(ws.Select(w => new ReceiptWord(w.Text, w.BoundingBox.Left, w.BoundingBox.Right)).ToList(),
                        offset + page.Height - top, Math.Max(1, top - bottom)));
                }
                offset += page.Height;
            }
        }
        catch (Exception) { lines.Clear(); }
        return lines;
    }

    /// <summary>Genug Text, um ohne Texterkennung zu lesen (gescannte PDFs haben keinen oder nur Schnipsel).</summary>
    public static bool Usable(List<ReceiptLine> lines) =>
        lines.Count >= 3 && lines.Sum(l => l.Text.Count(char.IsLetter)) >= 20 && lines.Any(l => AmountRx.IsMatch(l.Text));


    /// <summary>
    /// Rechnung statt Kassenbon? Nur wenn der Text Merkmale einer Rechnung hat und der Bon-Leser kein stimmiges Ergebnis liefert
    /// (Summe fehlt, Positionen ergeben die Summe nicht oder viele sind unsicher). Restaurantrechnungen mit Summe bleiben Bons.
    /// </summary>
    public static bool IsInvoice(List<ReceiptLine> lines, ReceiptResult receipt)
    {
        if (!lines.Any(l => InvoiceRx.IsMatch(l.Text))) return false;
        if (!receipt.SumFound || receipt.Total == null || receipt.Items.Count == 0) return true;
        var sum = receipt.Items.Sum(i => i.Amount ?? 0);
        var unsure = receipt.Items.Count(i => i.Unsure);
        return Math.Abs(sum - receipt.Total.Value) > 1 || unsure * 4 > receipt.Items.Count;
    }

    /// <summary>Rechnung ohne Positionen lesen: Betrag (Rechnungsbetrag, Gesamtbetrag, zu zahlen …), Datum (Rechnungsdatum), Absender.</summary>
    public static ReceiptResult Invoice(List<ReceiptLine> lines, string source, IEnumerable<string>? merchants = null)
    {
        return new ReceiptResult
        {
            Kind = "invoice", Source = source, Merchant = Sender(lines, merchants), Date = InvoiceDate(lines), Total = InvoiceTotal(lines),
            Number = InvoiceNumber(lines), SumFound = false,
        };
    }

    /// <summary>Betrag in Cent aus „1.234,56“ oder „39,99“.</summary>
    internal static long? Amount(string text, bool last = true)
    {
        var ms = AmountRx.Matches(text);
        if (ms.Count == 0) return null;
        var m = last ? ms[^1] : ms[0];
        var cents = long.Parse(m.Groups[2].Value.Replace(".", ""), Inv) * 100 + long.Parse(m.Groups[3].Value, Inv);
        return m.Groups[1].Success ? -cents : cents;
    }

    private static long? InvoiceTotal(List<ReceiptLine> lines)
    {
        var votes = new List<long>();
        for (int i = 0; i < lines.Count; i++)
        {
            var m = InvoiceTotalRx.Match(lines[i].Text);
            if (!m.Success) continue;
            // Betrag rechts vom Stichwort, sonst in der Zeile darunter
            var v = Amount(lines[i].Text[(m.Index + m.Length)..]) ?? (i + 1 < lines.Count && !InvoiceTotalRx.IsMatch(lines[i + 1].Text) ? Amount(lines[i + 1].Text, false) : null);
            if (v is > 0) votes.Add(v.Value);
        }
        if (votes.Count == 0) return null;
        return votes.GroupBy(v => v).OrderByDescending(g => g.Count()).ThenBy(g => votes.IndexOf(g.Key)).First().Key;
    }

    private static string? InvoiceDate(List<ReceiptLine> lines)
    {
        for (int i = 0; i < lines.Count; i++)
        {
            var m = InvoiceDateRx.Match(lines[i].Text);
            if (!m.Success) continue;
            var rest = lines[i].Text[(m.Index + m.Length)..];
            if (DateIn(rest) is { } d) return d;
            if (i + 1 < lines.Count && DateIn(lines[i + 1].Text) is { } d2 && Regex.IsMatch(m.Value, "(?i)rechnung")) return d2;
        }
        foreach (var l in lines) if (DateIn(l.Text) is { } d) return d;
        return null;
    }

    private static string? DateIn(string text)
    {
        var one = ReceiptParser.FindDate([new ReceiptLine([new ReceiptWord(text, 0, 1)], 0, 1)]);
        if (one != null) return one;
        var m = MonthRx.Match(text);
        if (!m.Success) return null;
        var month = Array.IndexOf(Months, m.Groups[2].Value.ToLowerInvariant().Replace("maerz", "märz")) + 1;
        int day = int.Parse(m.Groups[1].Value, Inv), year = int.Parse(m.Groups[3].Value, Inv);
        return month > 0 && day >= 1 && day <= DateTime.DaysInMonth(year, month) ? $"{year:0000}-{month:00}-{day:00}" : null;
    }

    private static string? InvoiceNumber(List<ReceiptLine> lines)
    {
        foreach (var l in lines)
        {
            var m = Regex.Match(l.Text, @"(?i)rechnungs-?\s?n(umme)?r\.?\s*:?\s*([A-Z0-9][A-Z0-9/\-.]{2,30})");
            if (m.Success && m.Groups[2].Value.Any(char.IsDigit)) return m.Groups[2].Value.TrimEnd('.');
        }
        return null;
    }

    /// <summary>Absender: bekannter Händler im Kopf, sonst die erste Zeile mit Rechtsform (GmbH, AG …), sonst die Internetadresse, sonst die erste Zeile.</summary>
    private static string? Sender(List<ReceiptLine> lines, IEnumerable<string>? merchants)
    {
        var head = lines.Take(30).Select(l => l.Text.Trim()).ToList();
        foreach (var m in (merchants ?? []).Where(m => m.Trim().Length > 2).OrderByDescending(m => m.Length))
            if (head.Any(t => Regex.IsMatch(t, $@"(?<![\p{{L}}]){Regex.Escape(m)}(?![\p{{L}}])", RegexOptions.IgnoreCase))) return m;
        foreach (var t in lines.Select(l => l.Text.Trim()))
        {
            // Absenderzeile über der Anschrift: „Muster GmbH · Postfach 1 · 12345 Ort“
            var first = Regex.Split(t, @"\s[·|•,]\s|\s-\s")[0];
            if (LegalRx.Match(first) is { Success: true } m) return m.Groups[1].Value.Trim();
        }
        foreach (var t in head)
            if (DomainRx.Match(t) is { Success: true } d && !Regex.IsMatch(d.Groups[1].Value, "(?i)^(gmail|gmx|web|t-online|outlook|hotmail|yahoo|icloud|posteo|mail)$"))
                return char.ToUpperInvariant(d.Groups[1].Value[0]) + d.Groups[1].Value[1..];
        return head.FirstOrDefault(t => Regex.Replace(t, @"[^\p{L}]", "").Length >= 3 && !InvoiceRx.IsMatch(t));
    }

    // ---------------- Mailtext und eBon (HTML) ----------------

    private static readonly Regex RightTok = new(@"^(-?\d{1,3}(\.\d{3})*,\d{2}-?|-?\d+[.,]\d{2}-?|[A-D]\*?|€|EUR)$");
    // Grenze für Mail-HTML fremder Absender: ungeschlossene Tags lassen diese Muster quadratisch mit der Länge wachsen
    private static readonly TimeSpan RxTimeout = TimeSpan.FromSeconds(1);
    private static readonly Regex HtmlDrop = new(@"<(script|style|head|title)\b[^>]*>.*?</\1\s*>", RegexOptions.Singleline | RegexOptions.IgnoreCase, RxTimeout);
    private static readonly Regex HtmlBreak = new(@"<\s*(br|/p|/div|/tr|/li|/h[1-6]|/table|/thead|/tbody)\b[^>]*>", RegexOptions.IgnoreCase, RxTimeout);
    private static readonly Regex HtmlCell = new(@"<\s*/t[dh]\s*>", RegexOptions.IgnoreCase, RxTimeout);
    private static readonly Regex HtmlTag = new(@"<[^>]*>", RegexOptions.Singleline, RxTimeout);

    /// <summary>HTML einer Mail (eBon) als Text: je Tabellenzeile eine Zeile, Zellen mit Abstand; Skripte und Stile fallen weg.</summary>
    public static string HtmlText(string html)
    {
        var s = HtmlDrop.Replace(html, " ");
        s = HtmlBreak.Replace(s, "\n");
        s = HtmlCell.Replace(s, "  ");
        s = HtmlTag.Replace(s, " ");
        s = System.Net.WebUtility.HtmlDecode(s).Replace('\u00a0', ' ');
        return string.Join("\n", s.Replace("\r", "").Split('\n').Select(l => Regex.Replace(l, @"[ \t]+", " ").Trim()).Where(l => l.Length > 0));
    }

    /// <summary>
    /// Text (Mail, eBon) zu Zeilen wie auf einem Bon: Beträge und Steuerkennzeichen am Zeilenende stehen rechtsbündig in einer gemeinsamen Spalte,
    /// damit die Bon-Erkennung sie als Preise liest.
    /// </summary>
    public static List<ReceiptLine> TextLines(string text)
    {
        var rows = new List<(string[] Left, string[] Right)>();
        foreach (var raw in text.Replace("\r", "").Split('\n'))
        {
            var words = raw.Split([' ', '\t', '\u00a0'], StringSplitOptions.RemoveEmptyEntries);
            if (words.Length == 0) continue;
            int split = words.Length;
            while (split > 0 && words.Length - split < 3 && RightTok.IsMatch(words[split - 1])) split--;
            // Rechts nur, wenn ein Betrag dabei ist (nicht ein einzelnes „A“)
            if (!words[split..].Any(w => w.Any(char.IsDigit))) split = words.Length;
            rows.Add((words[..split], words[split..]));
        }
        static int Len(string[] w) => w.Length == 0 ? 0 : w.Sum(x => x.Length) + w.Length - 1;
        int width = rows.Count == 0 ? 0 : rows.Max(r => Len(r.Left) + (r.Right.Length > 0 ? 2 + Len(r.Right) : 0));
        var lines = new List<ReceiptLine>();
        int n = 0;
        foreach (var (left, right) in rows)
        {
            var words = new List<ReceiptWord>();
            int x = 0;
            foreach (var w in left) { words.Add(new ReceiptWord(w, x, x + w.Length)); x += w.Length + 1; }
            x = width - Len(right);
            foreach (var w in right) { words.Add(new ReceiptWord(w, x, x + w.Length)); x += w.Length + 1; }
            lines.Add(new ReceiptLine(words, n++ * 20, 20));
        }
        return lines;
    }

    /// <summary>Mailtext lesen (eBon, Bestellbestätigung, Rechnung im Text); null, wenn nichts Brauchbares darin steht.</summary>
    public static ReceiptResult? FromMailText(string? html, string? plain, IEnumerable<string>? merchants = null)
    {
        string text;
        try { text = !string.IsNullOrWhiteSpace(html) ? HtmlText(html) : plain ?? ""; }
        catch (RegexMatchTimeoutException) { return null; } // präpariertes HTML: kein Beleg
        var lines = TextLines(text);
        if (!Usable(lines)) return null;
        var r = ReceiptParser.Parse(lines, merchants);
        r.Source = "mail";
        if (IsInvoice(lines, r) || r.Items.Count == 0) r = Invoice(lines, "mail", merchants);
        return r.Total is > 0 ? r : null;
    }
}
