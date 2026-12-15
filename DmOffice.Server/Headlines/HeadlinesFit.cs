using System.Text;
using System.Text.RegularExpressions;
using DmOffice.Core;

namespace DmOffice.Headlines;

/// <summary>
/// Stichwörter und Bewertungen der Schlagzeilen (Kennung headlines): Einschließen (mindestens eines muss in Titel oder Anriss
/// vorkommen) und Ausschließen, global und je Quelle; dazu „passt“/„passt nicht“ je Schlagzeile und eine daraus gelernte
/// Schätzung für die unbewerteten (wie im Watcher: naiver Bayes über Wörter, Wortpaare und Quelle). Alles je Benutzer.
/// </summary>
public static class HeadlinesFit
{
    public const string Key = "headlines.fit";
    public const int MaxRatings = 3000, MaxWords = 100;

    /// <summary>Eine Bewertung; Titel, Anriss und Quelle bleiben zum Lernen, auch wenn der Feed den Artikel nicht mehr führt.</summary>
    public sealed class HlRating
    {
        public string Mark { get; set; } = "";
        public int Fit { get; set; }
        public string Title { get; set; } = "";
        public string? Summary { get; set; }
        public string Source { get; set; } = "";
    }

    public sealed class HlRatings
    {
        public List<HlRating> Items { get; set; } = [];
    }

    private static readonly object Lock = new();

    /// <summary>Stichwörter bereinigen: leere und doppelte weg, höchstens <see cref="MaxWords"/> zu je 80 Zeichen.</summary>
    public static List<string> CleanWords(IEnumerable<string>? words) =>
        (words ?? []).Select(w => w.Trim()).Where(w => w.Length > 0).Select(w => w.Length > 80 ? w[..80] : w)
            .Distinct(StringComparer.OrdinalIgnoreCase).Take(MaxWords).ToList();

    /// <summary>Artikel bewerten (1 passt, -1 passt nicht, 0 Bewertung entfernen); die ältesten fallen über <see cref="MaxRatings"/> heraus.</summary>
    public static void Rate(UserDb db, IEnumerable<HlRating> items, int fit)
    {
        fit = Math.Sign(fit);
        lock (Lock)
        {
            var r = db.GetJson<HlRatings>(Key);
            foreach (var i in items)
            {
                r.Items.RemoveAll(x => x.Mark == i.Mark);
                if (fit != 0) r.Items.Add(new HlRating { Mark = i.Mark, Fit = fit, Title = Cut(i.Title, 300), Summary = i.Summary is { } s ? Cut(s, 400) : null, Source = i.Source });
            }
            if (r.Items.Count > MaxRatings) r.Items.RemoveRange(0, r.Items.Count - MaxRatings);
            db.SetJson(Key, r);
        }
    }

    private static string Cut(string s, int n) => s.Length > n ? s[..n] : s;

    // ---------- Stichwörter ----------

    private static readonly Dictionary<string, Regex> Cache = new();

    /// <summary>
    /// Stichwort als Muster: ganze Wörter, Groß-/Kleinschreibung egal; Leerzeichen, Bindestrich und Punkt zwischen den Teilen
    /// dürfen fehlen oder wechseln („E-Auto“ findet „E Auto“ und „EAuto“). Ein * am Ende erlaubt weitere Buchstaben („Bahn*“).
    /// </summary>
    public static Regex Build(string term)
    {
        lock (Cache)
        {
            if (Cache.TryGetValue(term, out var cached)) return cached;
            var t = term.Trim();
            bool prefix = t.EndsWith('*');
            var sb = new StringBuilder(@"(?<![\p{L}\p{N}])");
            bool sep = false, any = false;
            foreach (var c in t.TrimEnd('*'))
            {
                if (char.IsLetterOrDigit(c))
                {
                    if (any) sb.Append(sep ? @"[\s\-_./]{0,3}" : @"[\s\-_]?");
                    sb.Append(Regex.Escape(c.ToString()));
                    sep = false; any = true;
                }
                else sep = true;
            }
            sb.Append(prefix ? @"[\p{L}\p{N}]*" : @"(?![\p{L}\p{N}])");
            var rx = new Regex(any ? sb.ToString() : "(?!)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            if (Cache.Count > 5000) Cache.Clear();
            Cache[term] = rx;
            return rx;
        }
    }

    /// <summary>Das erste der Stichwörter, das im Text vorkommt; null, wenn keines.</summary>
    public static string? First(IEnumerable<string> terms, string text) => terms.FirstOrDefault(t => !string.IsNullOrWhiteSpace(t) && Build(t).IsMatch(text));

    /// <summary>
    /// Grund, warum die Stichwörter eine Schlagzeile ausblenden (null: sie bleibt). Ausschließen gewinnt; Einschließen gilt
    /// global und je Quelle getrennt: Hat beides Stichwörter, muss aus beiden Listen eines vorkommen.
    /// </summary>
    public static (string Kind, string? Word)? Blocked(string text, IReadOnlyList<string> include, IReadOnlyList<string> exclude,
        IReadOnlyList<string> srcInclude, IReadOnlyList<string> srcExclude)
    {
        if (First(exclude, text) is { } x) return ("exclude", x);
        if (First(srcExclude, text) is { } y) return ("exclude", y);
        if (include.Count > 0 && First(include, text) == null) return ("include", null);
        if (srcInclude.Count > 0 && First(srcInclude, text) == null) return ("include", null);
        return null;
    }

    // ---------- Lernen ----------

    /// <summary>Geschätzte Übereinstimmung (0…1) und die Wörter, die dafür und dagegen sprechen.</summary>
    public sealed record Guess(double P, List<string> Pro, List<string> Contra);

    /// <summary>Unterhalb dieser Schätzung gilt eine unbewertete Schlagzeile als aussortiert.</summary>
    public const double HideBelow = 0.25;

    public sealed class Learner
    {
        public const int MinPerSide = 2;
        private const double Alpha = 0.5;
        private readonly Dictionary<string, double> _llr;
        public int Positive { get; }
        public int Negative { get; }
        public bool Ready => Positive >= MinPerSide && Negative >= MinPerSide;

        private Learner(Dictionary<string, double> llr, int pos, int neg) { _llr = llr; Positive = pos; Negative = neg; }

        /// <summary>
        /// Lernen aus den Bewertungen. <paramref name="own"/>: die Stichwörter zum Einschließen - sie stehen in jeder gezeigten
        /// Schlagzeile, sagen also nichts darüber, ob sie passt, und werden nicht gelernt.
        /// </summary>
        public static Learner Train(IEnumerable<HlRating> ratings, IEnumerable<string>? own = null)
        {
            var mine = (own ?? []).SelectMany(t => Word.Matches(t.ToLowerInvariant()).Select(m => m.Value.Trim('-'))).ToHashSet();
            bool Own(string f) => mine.Count > 0 && f.Split('_').Any(mine.Contains);
            var pos = new Dictionary<string, double>();
            var neg = new Dictionary<string, double>();
            int np = 0, nn = 0;
            foreach (var r in ratings)
            {
                if (r.Fit == 0) continue;
                var target = r.Fit > 0 ? pos : neg;
                if (r.Fit > 0) np++; else nn++;
                foreach (var f in Features(r.Title, r.Summary, r.Source)) if (!Own(f)) target[f] = target.GetValueOrDefault(f) + 1;
            }
            var llr = new Dictionary<string, double>();
            foreach (var f in pos.Keys.Union(neg.Keys))
            {
                // Anteil der passenden gegen Anteil der unpassenden Schlagzeilen, die das Merkmal tragen (geglättet)
                double pp = (pos.GetValueOrDefault(f) + Alpha) / (np + 2 * Alpha);
                double pn = (neg.GetValueOrDefault(f) + Alpha) / (nn + 2 * Alpha);
                var v = Math.Log(pp / pn);
                if (Math.Abs(v) > 0.2) llr[f] = v;
            }
            return new Learner(llr, np, nn);
        }

        public Guess? Predict(string title, string? summary, string source)
        {
            if (!Ready) return null;
            var hits = Features(title, summary, source).Where(_llr.ContainsKey).Select(f => (f, v: _llr[f])).ToList();
            double score = hits.Count == 0 ? 0 : hits.Sum(h => h.v) / Math.Sqrt(hits.Count);
            return new Guess(1 / (1 + Math.Exp(-score)),
                hits.Where(h => h.v > 0 && !h.f.StartsWith('@')).OrderByDescending(h => h.v).Take(4).Select(h => h.f.Replace('_', ' ')).ToList(),
                hits.Where(h => h.v < 0 && !h.f.StartsWith('@')).OrderBy(h => h.v).Take(4).Select(h => h.f.Replace('_', ' ')).ToList());
        }
    }

    private static readonly Regex Word = new(@"\p{L}[\p{L}\p{N}\-]{2,}");
    private static readonly HashSet<string> Stop = new(StringComparer.Ordinal)
    {
        "der","die","das","und","ist","nicht","mit","auf","für","ein","eine","einen","einem","einer","auch","sich","von","wird","werden","wurde","noch","wie",
        "dass","bei","oder","soll","sind","hat","haben","aus","nach","vor","zum","zur","den","dem","des","als","über","unter","aber","nur","schon","mehr",
        "kann","können","diese","dieser","dieses","sie","ihr","ihre","wir","man","was","wer","wenn","dann","durch","bis","seit","sein","seine","beim","im",
        "the","and","for","with","that","this","from","are","was","were","has","have","had","not","but","will","would","can","could","its","their","they",
        "you","your","our","about","into","than","more","also","new","how","what","when","which","who","all","any","been","just","over","after","before",
        "neue","neuen","neuer","heute","jetzt","mal","sowie","bereits","immer","alle","allen","ganz","sehr","viel","viele","wieder","etwa","rund",
        "ihren","ihrem","ihrer","seinen","seinem","seiner","unsere","kein","keine","keinen","alles","nun","doch","dort","hier","weil","denn","zwei","drei",
        "mehrere","könnte","müssen","muss","darf","will","wollen","gibt","geht","liegt","sieht","zeigt","macht","hatte","sei","waren","ohne","gegen","zwischen",
    };

    /// <summary>Merkmale einer Schlagzeile: Wörter und Wortpaare aus Titel und Anriss, dazu „@quelle“.</summary>
    public static HashSet<string> Features(string title, string? summary, string source)
    {
        var set = new HashSet<string> { "@" + source };
        string? prev = null;
        foreach (Match m in Word.Matches((title + "\n" + summary).ToLowerInvariant()))
        {
            var w = m.Value.Trim('-');
            if (w.Length < 3 || Stop.Contains(w)) { prev = null; continue; }
            set.Add(w);
            if (prev != null) set.Add(prev + "_" + w);
            prev = w;
        }
        return set;
    }
}
