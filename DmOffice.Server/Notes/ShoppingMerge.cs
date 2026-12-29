using System.Globalization;
using System.Text.RegularExpressions;

namespace DmOffice.Notes;

/// <summary>
/// Einkaufsliste aus mehreren Rezepten: dieselbe Zutat mit derselben Einheit wird eine Zeile („1 Zwiebel (80 g)“ und „2 Zwiebeln
/// (160 g)“ → „3 Zwiebeln (240 g)“). Zusammengezählt wird nur Eindeutiges; Spannen („2–3“), ungefähre Mengen und verschiedene
/// Zusätze („gehackt“) bleiben eigene Zeilen. Teelöffel und Esslöffel derselben Zutat gehen zusammen (1 EL = 3 TL). Zeilen ohne Menge, die gleich lauten („Salz“), stehen einmal da.
/// </summary>
public static class ShoppingMerge
{
    // Einheiten, die sich beim Zerlegen nicht mit einem anderen Wort vermischen („Beutel“ → Tüte, „Spritzer“ → Schuss), mit Mehrzahl
    private static readonly Dictionary<string, string> Units = new()
    {
        ["g"] = "g", ["kg"] = "kg", ["ml"] = "ml", ["cl"] = "cl", ["l"] = "l", ["EL"] = "EL", ["TL"] = "TL", ["Tasse"] = "Tassen", ["Glas"] = "Gläser", ["Becher"] = "Becher",
        ["Dose"] = "Dosen", ["Packung"] = "Packungen", ["Bund"] = "Bund", ["Zehe"] = "Zehen", ["Prise"] = "Prisen", ["Scheibe"] = "Scheiben", ["Stück"] = "Stück",
        ["Portion"] = "Portionen", ["Zweig"] = "Zweige", ["Blatt"] = "Blätter", ["Flasche"] = "Flaschen", ["Kopf"] = "Köpfe", ["Knolle"] = "Knollen",
        ["Stange"] = "Stangen", ["Kugel"] = "Kugeln", ["Handvoll"] = "Handvoll", ["Würfel"] = "Würfel",
    };
    // Angabe in Klammern gilt hier meist je Packung („2 Dosen Tomaten (400 g)“)
    private static readonly HashSet<string> Containers = ["Glas", "Becher", "Dose", "Packung", "Flasche"];

    private static readonly Regex Weight = new(@"\(\s*(\d+(?:[.,]\d+)?)\s*(g|ml)\s*\)", RegexOptions.CultureInvariant);
    private static readonly Regex Range = new(@"^[\d.,/½¼¾⅓⅔⅛\s]+(?:-|–|bis)\s*\d", RegexOptions.CultureInvariant);

    private sealed record Part(string Line, FoodText.Item Item, double Amount, double? Grams, string? GramUnit);

    /// <param name="plurals">Einzahl → Mehrzahl von Zutaten ohne Einheit („Ei“ → „Eier“)</param>
    /// <param name="totals">Zeilen, deren Gewicht in Klammern sicher für die ganze Menge gilt</param>
    public static List<string> Merge(IEnumerable<string> lines, IReadOnlyDictionary<string, string>? plurals = null, IReadOnlySet<string>? totals = null)
    {
        var singular = new Dictionary<string, string>();
        var plural = new Dictionary<string, string>();
        foreach (var (one, many) in plurals ?? new Dictionary<string, string>())
        {
            singular.TryAdd(Norm(many), Norm(one));
            plural.TryAdd(Norm(one), many);
        }
        var groups = new List<(string Key, List<Part> Parts, string? Single)>();
        foreach (var raw in lines)
        {
            var line = (raw ?? "").Trim();
            if (line.Length == 0) continue;
            if (Read(line) is not { } p)
            {
                if (line.Any(char.IsDigit) || groups.All(g => !string.Equals(g.Single, line, StringComparison.OrdinalIgnoreCase))) groups.Add(("", [], line));
                continue;
            }
            var name = Norm(p.Item.Name);
            name = singular.GetValueOrDefault(name) ?? name;
            var at = groups.FindIndex(g => g.Parts.Count > 0 && g.Key == Key(p) && SameName(NameOf(g.Parts[0]), name) && Fits(g.Parts[0], p, totals));
            if (at >= 0) groups[at].Parts.Add(p);
            else groups.Add((Key(p), [p], null));
        }
        return groups.Select(g => g.Single ?? (g.Parts.Count == 1 ? g.Parts[0].Line : Text(g.Parts))).ToList();

        string NameOf(Part p) => singular.GetValueOrDefault(Norm(p.Item.Name)) ?? Norm(p.Item.Name);

        string Text(List<Part> parts)
        {
            var unit = parts[0].Item.Unit;
            var sum = parts.Sum(p => p.Amount);
            // Teelöffel und Esslöffel gemischt: ab einem Esslöffel in Esslöffeln
            if (parts.Any(p => p.Item.Unit != unit))
            {
                var spoons = parts.Sum(p => p.Item.Unit == "EL" ? 3 * p.Amount : p.Amount);
                (sum, unit) = spoons >= 3 ? (spoons / 3, "EL") : (spoons, "TL");
            }
            if (Math.Abs(sum - Math.Round(sum)) < 0.02) sum = Math.Round(sum);
            // Beim Zählen die Mehrzahl: bekannt oder aus einer der Zeilen
            var name = unit != null || sum <= 1 ? parts[0].Item.Name
                : plural.GetValueOrDefault(NameOf(parts[0])) ?? parts.MaxBy(p => p.Amount > 1 ? p.Item.Name.Length : 0)!.Item.Name;
            var text = Qty(sum) + " " + (unit == null ? "" : (sum > 1 ? Units[unit] : unit) + " ") + name;
            if (parts[0].Grams is double first)
                text += unit != null && Containers.Contains(unit) ? $" (je {Num(first)} {parts[0].GramUnit})" : $" ({Num(parts.Sum(p => p.Grams!.Value))} {parts[0].GramUnit})";
            return parts[0].Item.Note is { } note ? text + ", " + note : text;
        }
    }

    private static Part? Read(string line)
    {
        if (Range.IsMatch(FoodText.Clean(line)) || FoodText.Ingredient(line) is not { Vague: false, Amount: > 0 and { } amount } item) return null;
        if (item.Unit != null && !Units.ContainsKey(item.Unit)) return null;
        var w = Weight.Match(line);
        return new Part(line, item, amount, w.Success ? double.Parse(w.Groups[1].Value.Replace(',', '.'), CultureInfo.InvariantCulture) : null, w.Success ? w.Groups[2].Value : null);
    }

    private static string Key(Part p) => (p.Item.Unit is "EL" or "TL" ? "Löffel" : p.Item.Unit) + "|" + (p.Item.Note ?? "").Trim().ToLowerInvariant() + "|" + p.GramUnit;

    /// <summary>
    /// Passen die Angaben in Klammern zusammen? Packungen: gleich groß. Sonst zählt das Gewicht der ganzen Menge, und die Stücke
    /// können verschieden schwer sein („1 Avocado (140 g)“, „1½ Avocados (240 g)“) - bis zum Doppelten: „2 Lachsfilets (125 g)“ neben
    /// „1 Lachsfilet (125 g)“ kann auch je Stück gemeint sein. Steht für beide Zeilen fest, dass die ganze Menge gemeint ist, passt es immer.
    /// </summary>
    private static bool Fits(Part a, Part b, IReadOnlySet<string>? totals)
    {
        if (a.Grams is not double x || b.Grams is not double y) return true;   // beide ohne (steht im Schlüssel)
        if (a.Item.Unit != null && Containers.Contains(a.Item.Unit)) return a.Amount == 1 && b.Amount == 1 && Math.Abs(x - y) < 0.5;
        if (totals != null && totals.Contains(a.Line) && totals.Contains(b.Line)) return true;
        static double Pieces(Part p) => p.Item.Unit == "EL" ? 3 * p.Amount : p.Amount;
        var (ra, rb) = (x / Pieces(a), y / Pieces(b));
        return Math.Min(ra, rb) > 0.5 * Math.Max(ra, rb) && (Math.Abs(ra - rb) <= 0.1 * Math.Max(ra, rb) || Math.Abs(x - y) > 0.05 * Math.Max(x, y) || Pieces(a) == Pieces(b));
    }

    private static bool SameName(string a, string b) => a == b || a + "n" == b || b + "n" == a;
    private static string Norm(string s) => Regex.Replace(s.Trim().ToLowerInvariant(), @"\s+", " ");

    private static string Qty(double q)
    {
        foreach (var (v, f) in new[] { (0.25, "¼"), (0.5, "½"), (0.75, "¾"), (1 / 3d, "⅓"), (2 / 3d, "⅔") })
            if (Math.Abs(q - v) < 0.01) return f;
        // Drittel entstehen aus Teelöffeln: „5⅓ EL“ statt „5,33 EL“
        var whole = Math.Floor(q);
        if (Math.Abs(q - whole - 1 / 3d) < 0.01) return Num(whole) + "⅓";
        if (Math.Abs(q - whole - 2 / 3d) < 0.01) return Num(whole) + "⅔";
        return Num(q);
    }

    private static string Num(double v) => v.ToString("0.##", CultureInfo.GetCultureInfo("de-DE"));
}
