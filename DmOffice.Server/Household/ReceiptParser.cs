using System.Globalization;
using System.Text.RegularExpressions;

namespace DmOffice.Household;

/// <summary>Wort mit Lage; Conf = Sicherheit der Texterkennung 0–100.</summary>
public sealed record ReceiptWord(string Text, double Left, double Right, double Conf = 100);

/// <summary>Eine erkannte Bonzeile; Top/Height in Pixeln des aufbereiteten Bilds (für den Bildausschnitt).</summary>
public sealed record ReceiptLine(List<ReceiptWord> Words, double Top, double Height)
{
    public string Text => string.Join(' ', Words.Select(w => w.Text));
}

/// <summary>Eine Position des Bons. Beträge in Cent.</summary>
public sealed class ReceiptItem
{
    public string Name { get; set; } = "";
    /// <summary>item = Artikel, deposit = Pfand/Leergut (eigener Saldo), discount = Rabatt, diff = Differenz zur Bonsumme.</summary>
    public string Kind { get; set; } = "item";
    public decimal? Qty { get; set; }
    /// <summary>kg bei Gewichtsware, sonst null (Stück).</summary>
    public string? Unit { get; set; }
    /// <summary>Einzelpreis bzw. Preis je kg in Cent.</summary>
    public long? Price { get; set; }
    /// <summary>Betrag in Cent; null = nicht lesbar.</summary>
    public long? Amount { get; set; }
    /// <summary>Steuerbuchstabe wie auf dem Bon.</summary>
    public string? Tax { get; set; }
    /// <summary>Steuersatz in Prozent laut Steuertabelle des Bons.</summary>
    public int? Rate { get; set; }
    public string? Category { get; set; }
    /// <summary>Betrag aus dem Bon selbst ergänzt (Menge × Preis, Summe minus Rest).</summary>
    public bool Calc { get; set; }
    /// <summary>Betrag nicht sicher gelesen – prüfen.</summary>
    public bool Unsure { get; set; }
    /// <summary>Lage im aufbereiteten Bild (für den Ausschnitt).</summary>
    public int? Top { get; set; }
    public int? Height { get; set; }
    /// <summary>Kategorie gelernt, vom Händler, von der KI oder von Hand.</summary>
    public string? CatFrom { get; set; }
}

public sealed class ReceiptResult
{
    public string? Merchant { get; set; }
    public string? Date { get; set; }
    public long? Total { get; set; }
    public string? Payment { get; set; }
    public List<ReceiptItem> Items { get; set; } = [];
    /// <summary>Steuerbuchstabe → Satz in Prozent (aus der Steuertabelle).</summary>
    public Dictionary<string, int> Rates { get; set; } = [];
    /// <summary>Steuerbuchstabe → Brutto laut Steuertabelle (Cent).</summary>
    public Dictionary<string, long> Gross { get; set; } = [];
    /// <summary>Die Zeile SUMME wurde gefunden (der Bon reicht bis dahin).</summary>
    public bool SumFound { get; set; }
    /// <summary>receipt = Kassenbon (mit Positionen), invoice = Rechnung (Betrag, Datum, Absender; Positionen nur aus einer E-Rechnung).</summary>
    public string Kind { get; set; } = "receipt";
    /// <summary>Woher der Text kommt: ocr = Texterkennung, text = Textebene der PDF, einvoice = E-Rechnung (XML).</summary>
    public string Source { get; set; } = "ocr";
    /// <summary>Rechnungsnummer, falls lesbar.</summary>
    public string? Number { get; set; }
    /// <summary>Gutschrift (Geld kommt zurück).</summary>
    public bool Credit { get; set; }
}

/// <summary>
/// Kassenbon lesen (docs/haushalt-konzept.md 1): Positionen bis zur Zeile SUMME, Mengen- und Gewichtszeilen, Rabatt, Pfand/Leergut,
/// Steuertabelle. Fehlende Ziffern werden nur ergänzt, wo der Bon sie eindeutig hergibt; sonst bleibt die Zeile „unsicher“.
/// </summary>
public static class ReceiptParser
{
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    /// <summary>Händler, die der Bon selbst nennt (Kopf, Internetadresse); Name wie in der Liste der Händler.</summary>
    public static readonly string[] KnownMerchants =
    [
        "Lidl", "Aldi Süd", "Aldi Nord", "Aldi", "Netto", "Penny", "Rewe", "Edeka", "Kaufland", "Norma", "Globus", "Marktkauf", "Tegut",
        "dm", "Rossmann", "Müller", "Budni", "Action", "Tedi", "Kik", "Woolworth", "Ikea", "Obi", "Bauhaus", "Hornbach", "Toom",
        "Hagebaumarkt", "MediaMarkt", "Saturn", "Fressnapf", "Decathlon", "Deichmann", "H&M", "C&A", "Thalia",
    ];

    // Händler, die die Menge über den Artikel schreiben („4 x 1,69“, darunter der Artikel); sonst steht sie darunter (Lidl, Aldi, Rewe)
    private static readonly HashSet<string> QtyAbove = new(StringComparer.OrdinalIgnoreCase) { "Netto" };

    private static readonly Regex SumRx = new(@"^\W{0,3}(s\s?[uüvo]\s?[mnh][mnh]?\s?[eéèf3]\b|zu\s*zahlen|gesamt(betrag)?\b|total\b|endsumme|summe\b)", RegexOptions.IgnoreCase);
    private static readonly Regex PayRx = new(@"(karten\s*zahlung|kartenzahlung|ec[- ]?cash|girocard|maestro|visa|mastercard|kreditkarte|\bbar\b|gegeben|\beur\b|€)", RegexOptions.IgnoreCase);
    private static readonly Regex PayEndRx = new(@"^\W{0,3}(karten\s*zahlung|ec[- ]?cash|girocard|bar\b|gegeben)", RegexOptions.IgnoreCase);
    private static readonly Regex NotMerchantRx = new(@"(summe|brutto|mwst|m\.?w\.?st|\bust\b|steuer|\d\s?%|zu\s*zahlen|gesamt|zwischen)", RegexOptions.IgnoreCase);
    /// <summary>Ohne Summenzeile: Steuertabelle, TSE-Angaben und Belegnummern beenden die Positionen (zweiseitige PDFs, Fußzeilen).</summary>
    private static readonly Regex ItemsEndRx = new(@"(^\W{0,3}(mwst|m\.?w\.?st|ust|steuer|netto|brutto)\b.*\b(netto|brutto|mwst|steuer)\b|\btse\b|signatur|seriennummer|transaktion|beleg-?nr|bon-?nr|kassen-?nr|vielen\s+dank)", RegexOptions.IgnoreCase);
    /// <summary>Seitenfuß/-kopf mehrseitiger PDFs („Seite 1 von 2“, „Übertrag“): weder Position noch Ende.</summary>
    private static readonly Regex PageLineRx = new(@"(^\W{0,3}seite\s+\d+(\s*(von|/)\s*\d+)?\W*$|übertrag|uebertrag)", RegexOptions.IgnoreCase);
    /// <summary>Spaltenkopf „EUR“, auch mit einem kurzen verlesenen Rest davor („ror EUR“; ohne Ziffern, also kein Artikel).</summary>
    private static readonly Regex HeaderRx = new(@"^\W{0,2}([^\d\s]{1,4}\s+)?(eur|euf|eu|€)\W{0,2}$", RegexOptions.IgnoreCase);
    private static readonly Regex AddressRx = new(@"(www|online|\.de\b|str\.|stra(ss|ß)e|\bweg\b|\d{5}\s|tel\.?|filiale)", RegexOptions.IgnoreCase);
    private static readonly Regex DepositRx = new(@"(pfand|leergut|mehrweg|einweg|pfd\b|ew-|mw-)", RegexOptions.IgnoreCase);
    private static readonly Regex DiscountRx = new(@"(rabatt|preisvorteil|nachlass|coupon|gutschein|aktion|rab\.|sofortrab|ersparnis|vorteil)", RegexOptions.IgnoreCase);
    private static readonly Regex QtyRx = new(@"^\s*(\d{1,3})\s*(st(k|ck)?\.?)?\s*[xX×*“""yı]?\s+(-?\d{1,4}[,.]\d{2})(?!\d)\s*(\S{0,3})\s*$", RegexOptions.IgnoreCase);
    private static readonly Regex WeightRx = new(@"(\d{1,3}[,.]\d{3})\s*(kg)?\s*[xX×*]?\s*(\d{1,4}[,.]\d{2})\s*(eur|€)?\s*(/\s*kg)?", RegexOptions.IgnoreCase);
    private static readonly Regex CurrencyFrontRx = new(@"^(-)?\s?(?:€|\$|£|eur\b|usd\b|gbp\b)\s?(-)?(?=\d)", RegexOptions.IgnoreCase);
    private static readonly Regex ThousandsRx = new(@"^(-?)(\d{1,3}(?:([,.])\d{3})(?:\3\d{3})*)(?!\3)[,.](\d{2})(?!\d)");
    private static readonly Regex MoneyRx = new(@"^(-)?\s?(\d{1,4})[,.](\d{0,2})(?!\d)");
    private static readonly Regex DateRx = new(@"(?<!\d)(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(?!\d)");
    private static readonly Regex IsoDateRx = new(@"(?<!\d)(20\d\d)-(\d\d)-(\d\d)");
    private static readonly Regex PercentRx = new(@"(?<!\d)(\d{1,2})(?:[,.]\d{1,2})?\s?%");

    /// <summary>Klartext zu Zeilen (Tests, PDF mit Textebene): Spalte = Lage.</summary>
    public static List<ReceiptLine> FromText(string text)
    {
        var result = new List<ReceiptLine>();
        int n = 0;
        foreach (var raw in text.Replace("\r", "").Split('\n'))
        {
            var words = new List<ReceiptWord>();
            foreach (Match m in Regex.Matches(raw, @"\S+")) words.Add(new ReceiptWord(m.Value, m.Index, m.Index + m.Length));
            if (words.Count > 0) result.Add(new ReceiptLine(words, n * 20, 20));
            n++;
        }
        return result;
    }

    /// <summary>TSV von Tesseract zu Zeilen (ganze Zeile, ohne Spaltentrennung).</summary>
    public static List<ReceiptLine> FromTsv(string tsv)
    {
        var words = new List<(int Key, int Line, double L, double T, double W, double H, string Text, double Conf)>();
        foreach (var row in tsv.Split('\n'))
        {
            var c = row.TrimEnd('\r').Split('\t');
            if (c.Length < 12 || c[0] != "5") continue;
            var text = c[11].Trim();
            if (text.Length == 0) continue;
            if (!int.TryParse(c[2], out var block) || !int.TryParse(c[3], out var par) || !int.TryParse(c[4], out var ln)) continue;
            double.TryParse(c[6], NumberStyles.Float, Inv, out var l);
            double.TryParse(c[7], NumberStyles.Float, Inv, out var t);
            double.TryParse(c[8], NumberStyles.Float, Inv, out var w);
            double.TryParse(c[9], NumberStyles.Float, Inv, out var h);
            double.TryParse(c[10], NumberStyles.Float, Inv, out var conf);
            words.Add((block * 10000 + par, ln, l, t, w, h, text, conf));
        }
        return words.GroupBy(w => (w.Key, w.Line))
            .Select(g =>
            {
                var ws = g.OrderBy(w => w.L).ToList();
                var top = ws.Min(w => w.T);
                return new ReceiptLine(ws.Select(w => new ReceiptWord(w.Text, w.L, w.L + w.W, w.Conf)).ToList(), top, ws.Max(w => w.T + w.H) - top);
            })
            .OrderBy(l => l.Top + l.Height / 2).ToList();
    }

    /// <summary>Betrag lesen: (Cent, unvollständig = weniger als zwei Nachkommastellen).</summary>
    internal static (long Cents, bool Partial)? Money(string word)
    {
        var w = word.Replace('O', '0').Replace('o', '0').Replace('—', '-').Replace('–', '-');
        // Englische Schreibweise: Währungszeichen vorn („€549.00“, „-€10.00“, „€-10.00“), Tausendertrennzeichen („€1,549.00“, „1.549,00“)
        var cur = CurrencyFrontRx.Match(w);
        if (cur.Success) w = (cur.Groups[1].Success || cur.Groups[2].Success ? "-" : "") + w[cur.Length..];
        var th = ThousandsRx.Match(w);
        if (th.Success) w = th.Groups[1].Value + th.Groups[2].Value.Replace(",", "").Replace(".", "") + "." + th.Groups[4].Value + w[th.Length..];
        var m = MoneyRx.Match(w);
        if (!m.Success) return null;
        var digits = m.Groups[3].Value;
        long cents = long.Parse(m.Groups[2].Value, Inv) * 100 + (digits.Length == 0 ? 0 : digits.Length == 1 ? int.Parse(digits, Inv) * 10 : int.Parse(digits, Inv));
        return (m.Groups[1].Success ? -cents : cents, digits.Length < 2);
    }

    private static long Cents(string s) => (long)Math.Round(decimal.Parse(s.Replace(',', '.'), Inv) * 100, MidpointRounding.AwayFromZero);

    private sealed class Row
    {
        public required ReceiptLine Line { get; init; }
        public string Text => Line.Text;
        public string Name = "";
        public long? Amount;
        public bool Partial;
        public bool Negative;
        public bool LowConf;
        public string? Tax;
        public string Type = "";   // item, name, qty, weight, skip
        public decimal Qty;
        public long Price;
        public long? WeightAmount;
    }

    public static ReceiptResult Parse(List<ReceiptLine> lines, IEnumerable<string>? merchants = null)
    {
        var result = new ReceiptResult();
        if (lines.Count == 0) return result;
        var known = (merchants ?? []).Concat(KnownMerchants).Where(m => m.Trim().Length > 1).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        // Waagrechte Lage relativ zur Breite des Bons (Fotos: links und rechts Hintergrund)
        var all = lines.SelectMany(l => l.Words).ToList();
        double minL = all.Min(w => w.Left), maxR = all.Max(w => w.Right);
        double Rel(double x) => maxR > minL ? (x - minL) / (maxR - minL) : 0;

        result.Merchant = FindMerchant(lines, known);
        result.Date = FindDate(lines);
        int sumAt = lines.FindIndex(l => SumRx.IsMatch(l.Text));
        result.SumFound = sumAt >= 0;
        // Summenzeile unlesbar: die erste Zahlungszeile (Kartenzahlung, Bar) beendet die Positionen
        if (sumAt < 0)
        {
            sumAt = lines.FindIndex(l => PayEndRx.IsMatch(l.Text) && l.Words.Any(w => Money(w.Text) != null));
            // Darüber stehende, verlesene Summenzeilen mit demselben Betrag (und Trennstriche) gehören nicht zu den Positionen
            if (sumAt > 0 && RightMoney(lines[sumAt], Rel, false) is long paid)
                while (sumAt > 0 && (RightMoney(lines[sumAt - 1], Rel, false) == paid || !lines[sumAt - 1].Text.Any(char.IsLetterOrDigit)))
                    sumAt--;
        }
        var end = sumAt >= 0 ? sumAt : lines.Count;
        // Spaltenkopf „EUR“ im Kopfbereich: Positionen beginnen danach. Über dem Bon mitfotografierte Coupons, QR-Codes und Logos
        // ergeben verlesene Zeilen, daher bis zu 30 Zeilen weit suchen; die Anschrift steht über dem Spaltenkopf.
        var top = lines.Take(Math.Min(end, 30)).ToList();
        int header = top.FindIndex(l => HeaderRx.IsMatch(l.Text.Trim()));
        int address = header >= 0 ? top.Take(header).ToList().FindLastIndex(l => AddressRx.IsMatch(l.Text))
            : top.Take(12).ToList().FindLastIndex(l => AddressRx.IsMatch(l.Text)) is var a and >= 0 ? a : top.FindLastIndex(l => AddressRx.IsMatch(l.Text));
        int head = Math.Max(header, address);

        // Zeilen deuten
        var rows = new List<Row>();
        bool started = head >= 0;
        for (int i = head + 1; i < end; i++)
        {
            if (PageLineRx.IsMatch(lines[i].Text)) continue;
            if (sumAt < 0 && started && ItemsEndRx.IsMatch(lines[i].Text)) break;
            var r = Classify(lines[i], Rel);
            if (!started)
            {
                // Kopf (Händler, Anschrift) bis zur ersten Zeile mit Betrag oder Menge
                if (r.Type is "item" or "qty" or "weight") started = true;
                else continue;
            }
            // Datum/Uhrzeit unter der Anschrift, vor der ersten Position: Kopf, keine Position
            if (r.Type is not ("item" or "qty" or "weight") && !rows.Any(x => x.Type is "item" or "qty" or "weight") && DateRx.IsMatch(lines[i].Text)) continue;
            if (r.Type != "skip") rows.Add(r);
        }

        result.Total = FindTotal(lines, sumAt, Rel);
        result.Payment = FindPayment(lines, sumAt);
        ReadTaxTable(lines, sumAt, Rel, result);
        var letters = result.Rates.Keys.ToHashSet();

        // Mengenzeilen gehören zum Artikel darunter oder darüber: was die Beträge belegen, sonst die Art des Händlers
        int up = 0, down = 0;
        for (int i = 0; i < rows.Count; i++)
        {
            if (rows[i].Type != "qty") continue;
            var p = Product(rows[i].Qty, rows[i].Price);
            if (i > 0 && rows[i - 1].Type == "item" && rows[i - 1].Amount == p && !rows[i - 1].Partial) up++;
            if (i + 1 < rows.Count && rows[i + 1].Type == "item" && rows[i + 1].Amount == p && !rows[i + 1].Partial) down++;
        }
        bool qtyAbove = down != up ? down > up : result.Merchant != null && QtyAbove.Contains(result.Merchant);

        var items = new List<ReceiptItem>();
        var source = new Dictionary<ReceiptItem, Row>();
        ReceiptItem? last = null;
        Row? pendingName = null;
        Row? pendingQty = null;
        ReceiptItem Add(Row r, string name)
        {
            var it = new ReceiptItem
            {
                Name = Clean(name), Amount = r.Amount, Unsure = r.Amount == null || r.Partial || r.LowConf, Tax = Letter(r.Tax, letters),
                Top = (int)r.Line.Top, Height = (int)Math.Ceiling(r.Line.Height),
            };
            it.Kind = DepositRx.IsMatch(it.Name) ? "deposit"
                : (r.Amount < 0 || r.Negative) && (DiscountRx.IsMatch(it.Name) || last != null) ? "discount" : "item";
            items.Add(it);
            source[it] = r;
            return it;
        }
        void Stretch(ReceiptItem it, Row r)
        {
            var top = Math.Min(it.Top ?? (int)r.Line.Top, (int)r.Line.Top);
            var bottom = Math.Max((it.Top ?? 0) + (it.Height ?? 0), (int)Math.Ceiling(r.Line.Top + r.Line.Height));
            it.Top = top; it.Height = bottom - top;
        }
        void FlushName()
        {
            if (pendingName == null) return;
            // Name ohne Betrag und ohne Gewichtszeile danach: Betrag nicht lesbar
            last = Add(pendingName, pendingName.Name);
            pendingName = null;
        }
        void ApplyQty(ReceiptItem it, Row q)
        {
            it.Qty = q.Qty; it.Price = q.Price; it.Unit = q.Type == "weight" ? "kg" : null;
            var p = q.Type == "weight" ? Product(q.Qty, q.Price) : Product(q.Qty, q.Price);
            Stretch(it, q);
            // Betrag und Menge × Preis bestätigen sich gegenseitig
            if (it.Amount == p && !(source.TryGetValue(it, out var own) && own.Partial)) { it.Unsure = false; return; }
            if (it.Unsure && it.Amount is { } part && source.TryGetValue(it, out var src) && src.Partial && !Fits(p, part)) return;
            it.Amount = p; it.Calc = true; it.Unsure = q.LowConf;
        }

        for (int i = 0; i < rows.Count; i++)
        {
            var r = rows[i];
            switch (r.Type)
            {
                case "name":
                    FlushName();
                    pendingName = r;
                    break;
                case "item":
                {
                    FlushName();
                    var it = Add(r, r.Name);
                    if (pendingQty != null) { ApplyQty(it, pendingQty); pendingQty = null; }
                    last = it;
                    break;
                }
                case "qty":
                    if (pendingQty != null) pendingQty = null;
                    if (qtyAbove || last == null || pendingName != null)
                    {
                        // Menge über dem Artikel; ohne Artikel darunter doch zum vorigen
                        int k = i + 1;
                        if (k < rows.Count && rows[k].Type is "item" or "name") { FlushName(); pendingQty = r; }
                        else if (last != null) { FlushName(); ApplyQty(last, r); }
                    }
                    else ApplyQty(last, r);
                    break;
                case "weight":
                    if (pendingName != null)
                    {
                        // Name in der Zeile davor, Gewicht und (meist) Betrag hier
                        var it = Add(r, pendingName.Name);
                        it.Top = (int)pendingName.Line.Top; it.Height = (int)Math.Ceiling(pendingName.Line.Height);
                        Stretch(it, r);
                        pendingName = null;
                        ApplyQty(it, r);
                        last = it;
                    }
                    else if (last != null) ApplyQty(last, r);
                    break;
            }
        }
        FlushName();

        // Steuersatz je Position
        foreach (var it in items)
            if (it.Tax != null && result.Rates.TryGetValue(it.Tax, out var rate)) it.Rate = rate;
        // Rabatt ohne eigenen Buchstaben: wie der Artikel darüber
        for (int i = 1; i < items.Count; i++)
            if (items[i].Kind == "discount" && items[i].Tax == null) { items[i].Tax = items[i - 1].Tax; items[i].Rate = items[i - 1].Rate; }

        // Ergänzen, wo eindeutig: je Steuersatz (Brutto laut Tabelle), dann über die Summe
        foreach (var (letter, gross) in result.Gross)
        {
            var group = items.Where(x => x.Tax == letter).ToList();
            FillOne(group, gross, source);
        }
        if (result.Total is { } total) FillOne(items, total, source);
        result.Items = items;
        return result;
    }

    /// <summary>Genau eine unsichere Zeile: Rest bis zur Summe; ein angefangener Betrag muss dazu passen.</summary>
    private static void FillOne(List<ReceiptItem> items, long total, Dictionary<ReceiptItem, Row> source)
    {
        var open = items.Where(x => x.Unsure).ToList();
        if (open.Count != 1 || items.Any(x => !x.Unsure && x.Amount == null)) return;
        var rest = total - items.Where(x => !x.Unsure).Sum(x => x.Amount ?? 0);
        var it = open[0];
        if (it.Amount is { } part && source.TryGetValue(it, out var r) && r.Partial && !Fits(rest, part)) return;
        if (rest == 0 || Math.Abs(rest) > Math.Abs(total) + 100_00) return;
        it.Amount = rest; it.Calc = true; it.Unsure = false;
    }

    /// <summary>Passt ein Betrag zu einem angefangenen („4,5“ → 4,50 bis 4,59)?</summary>
    private static bool Fits(long value, long partial)
    {
        var a = Math.Abs(value); var p = Math.Abs(partial);
        return Math.Sign(value) == Math.Sign(partial) && a >= p && a <= p + 9 || a == p;
    }

    private static long Product(decimal qty, long price) => (long)Math.Round(qty * price, MidpointRounding.AwayFromZero);

    private static Row Classify(ReceiptLine line, Func<double, double> rel)
    {
        var text = line.Text.Replace('—', '-').Replace('–', '-');
        var r = new Row { Line = line };
        var letters = Regex.Replace(text, @"[^\p{L}]", "");
        // Ziffern dieser Zeile unsicher gelesen (gilt für Mengen- und Gewichtszeilen)
        r.LowConf = line.Words.Any(w => w.Text.Any(char.IsDigit) && w.Conf < 70);

        // Mengenzeile „2 x 1,29“
        var q = QtyRx.Match(text);
        if (q.Success && int.TryParse(q.Groups[1].Value, out var n) && n > 0)
        {
            r.Type = "qty"; r.Qty = n; r.Price = Cents(q.Groups[4].Value);
            return r;
        }
        // Gewicht „0,484 kg x 2,29 EUR/kg“ oder „1,140 x 2,99  3,41 B“
        var wm = WeightRx.Match(text);
        if (wm.Success && (wm.Groups[2].Success || wm.Groups[5].Success || Regex.IsMatch(text, @"^\s*\d{1,3}[,.]\d{3}\s*[xX×*]")))
        {
            var before = text[..wm.Index];
            if (Regex.Replace(before, @"[^\p{L}]", "").Length <= 2)
            {
                r.Type = "weight";
                r.Qty = decimal.Parse(wm.Groups[1].Value.Replace(',', '.'), Inv);
                r.Price = Cents(wm.Groups[3].Value);
                // Betrag rechts daneben
                var after = text[(wm.Index + wm.Length)..];
                var am = Regex.Match(after, @"(-?\d{1,4}[,.]\d{0,2})(?!\d)\s*(\S{0,3})");
                if (am.Success && Money(am.Groups[1].Value) is { } mv)
                {
                    r.Amount = mv.Cents; r.Partial = mv.Partial;
                    r.Tax = am.Groups[2].Value.Trim('*', ' ') is { Length: > 0 } tx ? tx : null;
                }
                return r;
            }
        }
        // Spaltenkopf „kg  EUR/kg  EUR“, „EUR“
        var stripped = Regex.Replace(text, @"(?i)\b(eu[rf]|k[g9]|stk|€)\b|[/€*:\-–=_.,|]", "").Trim();
        if (Regex.Replace(stripped, @"[^\p{L}\d]", "").Length == 0) { r.Type = "skip"; return r; }

        // Betrag: das rechteste Wort in der rechten Hälfte, das wie ein Betrag beginnt
        int at = -1;
        for (int i = line.Words.Count - 1; i >= 1; i--)
        {
            if (rel(line.Words[i].Left) < 0.5) break;
            var w = line.Words[i].Text;
            // „- 0,60“: Minus als eigenes Wort
            // Ein Wort mit „kg“, „L“, „%“ direkt dahinter ist Teil des Namens (0,75L)
            if (Money(w) != null && !Regex.IsMatch(w, @"^-?\d{1,4}[,.]\d{1,3}(l|kg|g|ml|cl|%)$", RegexOptions.IgnoreCase) || Regex.IsMatch(w, @"^-?\d{1,4}[,.]$"))
            {
                at = i;
                break;
            }
        }
        if (at > 0)
        {
            var w = line.Words[at].Text;
            var mv = Money(w);
            if (mv == null) { r.Amount = null; r.Partial = true; }
            else { r.Amount = mv.Value.Cents; r.Partial = mv.Value.Partial; }
            // Unsicher gelesene Ziffern (Tesseract-Sicherheit) nicht als Tatsache nehmen
            // Betrag weit links der Betragsspalte: eher eine verlesene Mengenzeile
            r.LowConf = line.Words[at].Conf < 70 || rel(line.Words[at].Right) < 0.8;
            if (at > 0 && line.Words[at - 1].Text == "-" && r.Amount > 0) r.Amount = -r.Amount;
            r.Negative = r.Amount < 0;
            // Steuerbuchstabe: Rest des Worts oder das nächste kurze Wort
            var tail = Regex.Replace(w, @"^-?\s?\d{1,4}[,.]\d{0,2}", "").Trim('*', '(', '[', '{', '!', ':', ';', '\'', '"', ' ');
            if (tail.Length is 1 or 2) r.Tax = tail;
            else if (at + 1 < line.Words.Count && line.Words[at + 1].Text.Trim('*', '(', ')', '.', ',') is { Length: 1 or 2 } nx) r.Tax = nx;
            var nameWords = line.Words.Take(at).Select(x => x.Text).ToList();
            if (nameWords.Count > 0 && nameWords[^1] == "-") nameWords.RemoveAt(nameWords.Count - 1);
            r.Name = string.Join(' ', nameWords);
            if (Regex.Replace(r.Name, @"[^\p{L}]", "").Length < 3) { r.Type = "skip"; return r; }
            r.Type = "item";
            return r;
        }
        if (letters.Length >= 3) { r.Type = "name"; r.Name = text.Trim(); return r; }
        r.Type = "skip";
        return r;
    }

    /// <summary>Steuerbuchstabe; verlesene Zeichen nur ersetzen, wenn die Steuertabelle die Buchstaben nennt.</summary>
    private static string? Letter(string? raw, HashSet<string> letters)
    {
        if (string.IsNullOrEmpty(raw)) return null;
        var c = raw.Trim().ToUpperInvariant();
        if (c.Length == 2 && c[0] == '*') c = c[1..];
        if (c.Length != 1) c = c[..1];
        if (letters.Count == 0) return c[0] is >= 'A' and <= 'F' ? c : null;
        if (letters.Contains(c)) return c;
        string? map = c switch
        {
            "N" or "H" or "4" or "R" or "Ä" or "Á" or "Ո" or "M" => "A",
            "8" or "D" or "3" or "0" or "O" or "ß" or "E" or "6" or "I" or "L" or "P" => "B",
            "G" or "(" or "6C" => "C",
            _ => null,
        };
        return map != null && letters.Contains(map) ? map : null;
    }

    private static string Clean(string name) =>
        Regex.Replace(Regex.Replace(name, @"[|_~]+", " "), @"\s{2,}", " ").Trim(' ', '.', ',', '-', ':', ';', '*', '\'', '"');

    private static string? FindMerchant(List<ReceiptLine> lines, List<string> known)
    {
        // Summen- und Steuerzeilen nie als Händler lesen („Summe netto“ ist nicht Netto)
        var usable = lines.Select(l => l.Text).Where(t => !NotMerchantRx.IsMatch(t)).ToList();
        var head = string.Join('\n', lines.Take(Math.Min(lines.Count, 12)).Select(l => l.Text).Where(t => !NotMerchantRx.IsMatch(t)));
        var all = string.Join('\n', usable);
        foreach (var text in new[] { head, all })
            foreach (var m in known.OrderByDescending(k => k.Length))
            {
                var pattern = m.Length <= 3
                    ? $@"(?<![\p{{L}}]){Regex.Escape(m)}(?![\p{{L}}])"     // dm, Obi: ganzes Wort
                    : $@"(?<![\p{{L}}]){Regex.Escape(m).Replace(@"\ ", @"[\s-]?")}";
                if (Regex.IsMatch(text, pattern, m.Length <= 3 ? RegexOptions.None : RegexOptions.IgnoreCase)) return m;
            }
        return lines.Take(5).Select(l => l.Text.Trim()).FirstOrDefault(t => Regex.Replace(t, @"[^\p{L}]", "").Length >= 3);
    }

    internal static string? FindDate(List<ReceiptLine> lines)
    {
        foreach (var l in lines)
        {
            foreach (Match m in DateRx.Matches(l.Text))
            {
                int d = int.Parse(m.Groups[1].Value, Inv), mo = int.Parse(m.Groups[2].Value, Inv), y = int.Parse(m.Groups[3].Value, Inv);
                if (y < 100) y += 2000;
                if (d is >= 1 and <= 31 && mo is >= 1 and <= 12 && y is >= 2000 and <= 2099 && DateTime.DaysInMonth(y, mo) >= d)
                    return $"{y:0000}-{mo:00}-{d:00}";
            }
        }
        foreach (var l in lines)
            if (IsoDateRx.Match(l.Text) is { Success: true } m && DateOnly.TryParseExact(m.Value, "yyyy-MM-dd", Inv, DateTimeStyles.None, out var iso))
                return iso.ToString("yyyy-MM-dd", Inv);
        return null;
    }

    private static long? RightMoney(ReceiptLine line, Func<double, double> rel, bool clean)
    {
        for (int i = line.Words.Count - 1; i >= 0; i--)
        {
            if (rel(line.Words[i].Left) < 0.35) break;
            if (Money(line.Words[i].Text) is { } mv && (!clean || !mv.Partial)) return mv.Cents;
        }
        return null;
    }

    /// <summary>Bonsumme: Zeile SUMME, sonst die Zahlungszeilen darunter; bei Widerspruch zählt, was öfter dasteht.</summary>
    private static long? FindTotal(List<ReceiptLine> lines, int sumAt, Func<double, double> rel)
    {
        if (sumAt < 0) return null;
        var votes = new List<long>();
        for (int i = sumAt; i < Math.Min(lines.Count, sumAt + 25); i++)
        {
            var l = lines[i];
            bool sum = SumRx.IsMatch(l.Text), pay = PayRx.IsMatch(l.Text);
            if (!sum && !pay) continue;
            // Bonus-Block („Punkte auf 108,39 €“) und Steuertabelle nicht mitzählen
            if (Regex.IsMatch(l.Text, @"(?i)punkte|payback|mwst|brutto|netto|%")) continue;
            // Die Summenzeile zählt doppelt (gegen „Bar 10,00“)
            if (RightMoney(l, rel, true) is { } v && v > 0) { votes.Add(v); if (sum) votes.Add(v); }
        }
        if (votes.Count == 0)
            return RightMoney(lines[sumAt], rel, false);
        return votes.GroupBy(v => v).OrderByDescending(g => g.Count()).ThenBy(g => votes.IndexOf(g.Key)).First().Key;
    }

    private static string? FindPayment(List<ReceiptLine> lines, int sumAt)
    {
        if (sumAt < 0) return null;
        var text = string.Join('\n', lines.Skip(sumAt).Take(30).Select(l => l.Text));
        if (Regex.IsMatch(text, @"(?i)karte|girocard|ec[- ]?cash|maestro|visa|mastercard|kontaktlos|debit|kredit")) return "card";
        if (Regex.IsMatch(text, @"(?i)\bbar\b|gegeben|rückgeld|zurück")) return "cash";
        return null;
    }

    /// <summary>
    /// Steuertabelle nach der Summe: je Zeile Buchstabe, Satz, Steuer/Netto/Brutto. Brutto ist der Betrag, der Netto plus Steuer ist;
    /// ist der Satz verlesen, ergibt er sich aus Brutto und Netto. Ist der Buchstabe verlesen, zählt die Reihenfolge (A, B, …).
    /// </summary>
    private static void ReadTaxTable(List<ReceiptLine> lines, int sumAt, Func<double, double> rel, ReceiptResult result)
    {
        if (sumAt < 0) return;
        var rows = new List<(string? Letter, int? Rate, long? Gross)>();
        for (int i = sumAt + 1; i < lines.Count; i++)
        {
            var l = lines[i];
            var first = l.Words[0].Text.Trim('*', '=', ':', '.');
            if (Regex.IsMatch(l.Text, @"(?i)summe|gesamt|punkte|payback|ersparnis")) { if (rows.Count > 0) break; continue; }
            var money = l.Words.Skip(1).Where(w => !w.Text.Contains('%')).Select(w => Money(w.Text)).OfType<(long Cents, bool Partial)>().Where(m => !m.Partial).Select(m => m.Cents).ToList();
            var pct = PercentRx.Match(l.Text);
            bool letterLike = first.Length == 1 || (first.Length == 2 && first.EndsWith('='));
            if (!letterLike || (money.Count < 2 && !pct.Success)) { if (rows.Count > 0 && money.Count < 2) break; continue; }
            int? rate = pct.Success ? int.Parse(pct.Groups[1].Value, Inv) : null;
            long? gross = null;
            long? net = null;
            // Brutto = Netto + Steuer
            for (int a = 0; a < money.Count && gross == null; a++)
                for (int b = 0; b < money.Count && gross == null; b++)
                    for (int c = 0; c < money.Count && gross == null; c++)
                        if (a != b && b != c && a != c && Math.Abs(money[a] - money[b] - money[c]) <= 1 && money[b] != money[c])
                        { gross = money[a]; net = Math.Max(money[b], money[c]); }
            // Steuerbetrag verlesen: Brutto und Netto im Verhältnis eines gültigen Satzes (Netto darf Cent verlieren)
            if (gross == null)
            {
                var all = l.Words.Skip(1).Where(w => !w.Text.Contains('%')).Select(w => Money(w.Text)).OfType<(long Cents, bool Partial)>().ToList();
                for (int a = 0; a < all.Count && gross == null; a++)
                    for (int b = a + 1; b < all.Count && gross == null; b++)
                        if (!all[a].Partial && all[b].Cents >= 100 && all[a].Cents > all[b].Cents)
                        {
                            double q = (double)all[a].Cents / all[b].Cents - 1;
                            foreach (var cand in new[] { 5, 7, 10, 16, 19, 20 })
                                if (Math.Abs(q - cand / 100.0) < (all[b].Partial ? 0.003 : 0.0015)) { gross = all[a].Cents; rate = cand; break; }
                        }
            }
            if (gross != null && net is > 0)
            {
                var r = (int)Math.Round(((double)gross.Value / net.Value - 1) * 100);
                if (rate == null || rate != r && r is 0 or 5 or 7 or 10 or 16 or 19 or 20) rate = r;
            }
            if (rate is not (0 or 5 or 7 or 10 or 16 or 19 or 20)) rate = null;
            // Buchstaben jenseits von F sind verlesen (N statt A)
            string? letter = first.Length >= 1 && first[0] is >= 'A' and <= 'F' ? first[..1] : null;
            if (rate != null || gross != null) rows.Add((letter, rate, gross));
            if (rows.Count >= 4) break;
        }
        if (rows.Count == 0) return;
        // Verlesene Buchstaben: in der Reihenfolge A, B, … – nur, wenn die gelesenen dazu passen
        bool ordered = rows.Select((x, i) => x.Letter == null || x.Letter == ((char)('A' + i)).ToString()).All(x => x);
        for (int i = 0; i < rows.Count; i++)
        {
            var letter = ordered ? ((char)('A' + i)).ToString() : rows[i].Letter;
            if (letter == null) continue;
            if (rows[i].Rate is { } rt) result.Rates[letter] = rt;
            if (rows[i].Gross is { } g) result.Gross[letter] = g;
        }
    }
}
