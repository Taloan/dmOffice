using System.Text.RegularExpressions;
using DmOffice.Core;

namespace DmOffice.Tests;

/// <summary>
/// Englische Fassung der Sicherheitshinweise: Alle Stellen, die einen Hinweis an die Person auslösen, werden aus dem Quelltext gelesen, damit ein neuer
/// Text ohne englische Fassung auffällt (ergänzen in SecurityNoticeText.cs).
/// </summary>
public class SecurityNoticeTextTests
{
    /// <summary>Aufruf und Stelle des Textes darin.</summary>
    private static readonly (string Call, int Arg)[] Calls =
    [
        ("SecurityNotice.Important(", 2), ("SecurityNotice.ByAdmin(", 3), ("core.Notify(", 2),
    ];

    /// <summary>Reichen nur weiter, was ihre Aufrufer übergeben.</summary>
    private static readonly string[] PassOn =
    [
    ];

    private static string Root()
    {
        for (var d = new DirectoryInfo(AppContext.BaseDirectory); d != null; d = d.Parent)
            if (File.Exists(Path.Combine(d.FullName, "DmOffice.slnx"))) return d.FullName;
        throw new InvalidOperationException("Quelltext nicht gefunden (DmOffice.slnx).");
    }

    private static string Source(string file) => Regex.Replace(File.ReadAllText(file), @"^\s*//.*$", "", RegexOptions.Multiline);

    /// <summary>Ende einer Zeichenkette, die bei <paramref name="i"/> beginnt (auch $"…" mit Ausdrücken darin).</summary>
    private static int SkipString(string s, int i)
    {
        var interp = s[i] == '$';
        if (interp) i++;
        for (i++; s[i] != '"'; i++)
        {
            if (s[i] == '\\') i++;
            else if (interp && s[i] == '{') i = SkipTo(s, i + 1, "}");
        }
        return i;
    }

    private static bool StringAt(string s, int i) => s[i] == '"' || s[i] == '$' && s[i + 1] == '"';

    /// <summary>Nächstes Zeichen aus <paramref name="ends"/> auf derselben Ebene.</summary>
    private static int SkipTo(string s, int i, string ends)
    {
        for (var depth = 0; i < s.Length; i++)
        {
            if (StringAt(s, i)) { i = SkipString(s, i); continue; }
            if (s[i] == '\'') { i += s[i + 1] == '\\' ? 3 : 2; continue; }
            if (depth == 0 && ends.Contains(s[i])) return i;
            if ("([{".Contains(s[i])) depth++;
            else if (")]}".Contains(s[i])) depth--;
        }
        return s.Length;
    }

    private static List<string> Split(string s, string at)
    {
        var parts = new List<string>();
        for (var i = 0; i <= s.Length;)
        {
            var end = SkipTo(s, i, at);
            parts.Add(s[i..end].Trim());
            i = end + 1;
        }
        return parts;
    }

    /// <summary>Alle Texte, die ein Ausdruck ergeben kann; was sich erst beim Lauf entscheidet, steht als „X“.</summary>
    private static List<string> Values(string expr, string source, int at)
    {
        expr = expr.Trim();
        var cond = Regex.IsMatch(expr, @"(?<!\?)\?[^?.\[]") ? SkipTo(expr, 0, "?") : expr.Length;
        if (cond < expr.Length)
        {
            var colon = SkipTo(expr, cond + 1, ":");
            return [.. Values(expr[(cond + 1)..colon], source, at), .. Values(expr[(colon + 1)..], source, at)];
        }
        var parts = Split(expr, "+");
        if (parts.Count > 1) return parts.Select(p => Values(p, source, at)).Aggregate((a, b) => a.SelectMany(x => b.Select(y => x + y)).ToList());
        if (StringAt(expr, 0))
        {
            var interp = expr[0] == '$';
            var all = new List<string> { "" };
            for (var i = interp ? 2 : 1; i < expr.Length - 1; i++)
            {
                List<string> next = [expr[i].ToString()];
                if (interp && expr[i] == '{')
                {
                    var end = SkipTo(expr, i + 1, "}");
                    next = Values(expr[(i + 1)..end], source, at);
                    i = end;
                }
                all = all.SelectMany(x => next.Select(y => x + y)).ToList();
            }
            return all;
        }
        // Örtliche Variable, Aufzählung oder kleine Hilfsmethode derselben Datei
        if (Regex.IsMatch(expr, @"^\w+$") && Regex.Matches(source[..at], $@"\bvar {expr} = ").LastOrDefault() is { } v)
            return Values(source[(v.Index + v.Length)..SkipTo(source, v.Index + v.Length, ";")], source, v.Index);
        if (Regex.Match(expr, @"^string\.Join\("", "", (\w+)\)$") is { Success: true } join)
        {
            var added = Regex.Matches(source[..at], $@"\b{join.Groups[1].Value}\.Add\(")
                .SelectMany(m => Values(source[(m.Index + m.Length)..SkipTo(source, m.Index + m.Length, ")")], source, m.Index)).Where(x => x != "X").ToList();
            if (added.Count > 0) return [.. added, string.Join(", ", added)];
        }
        if (Regex.Match(expr, @"^(\w+)\(") is { Success: true } call && Regex.Match(source, $@"static string {call.Groups[1].Value}\([^)]*\) => \w+ switch\s*\{{(.*?)\}};", RegexOptions.Singleline) is { Success: true } body)
            return Regex.Matches(body.Groups[1].Value, @"=> ""([^""]*)""").Select(m => m.Groups[1].Value).ToList();
        // Dieselbe Hilfsmethode aus einer anderen Klasse, sie steht in der Datei ihres Namens
        if (Regex.Match(expr, @"^([A-Z]\w+)\.(\w+\(.*)$", RegexOptions.Singleline) is { Success: true } other
            && Directory.EnumerateFiles(Path.Combine(Root(), "DmOffice.Server"), other.Groups[1].Value + ".cs", SearchOption.AllDirectories).FirstOrDefault() is { } path)
            return Values(other.Groups[2].Value, Source(path), 0);
        return ["X"];
    }

    private static List<(string Where, string Text)> All()
    {
        var root = Root();
        var found = new List<(string, string)>();
        foreach (var file in new[] { "DmOffice.Server", "plugins" }.SelectMany(d => Directory.EnumerateFiles(Path.Combine(root, d), "*.cs", SearchOption.AllDirectories))
                     .Where(f => !Regex.IsMatch(f, @"[\\/](bin|obj|node_modules|tests)[\\/]") && !PassOn.Contains(Path.GetFileName(f))))
        {
            var source = Source(file);
            foreach (var (name, arg) in Calls)
                for (var i = source.IndexOf(name, StringComparison.Ordinal); i >= 0; i = source.IndexOf(name, i + 1, StringComparison.Ordinal))
                {
                    var start = i + name.Length;
                    var args = Split(source[start..SkipTo(source, start, ")")], ",");
                    // Steht nur im Protokoll
                    found.AddRange(Values(args[arg], source, i).Select(t => (Path.GetFileName(file) + ": " + args[arg], t)));
                }
        }
        return found;
    }

    [Fact]
    public void Jeder_gemeldete_Text_hat_eine_englische_Fassung()
    {
        var all = All();
        // Die Suche selbst: bekannte Stellen jeder Bauart
        foreach (var known in new[]
                 {
                     "Verwaltungsrecht entzogen", "Mail-Weiterleitung an X", "neuer Browser (X, Adresse X)",
                 })
            Assert.Contains(all, x => x.Text == known);
        var missing = all.Where(x => x.Text == "X" || SecurityNoticeText.English(x.Text) is not { } en || en == x.Text || Regex.IsMatch(en, "[äöüÄÖÜß„]|[{}]"))
            .Select(x => $"{x.Text}  ({x.Where})").Distinct().ToList();
        Assert.True(missing.Count == 0, "Ohne englische Fassung in SecurityNoticeText.cs:\n" + string.Join("\n", missing));
    }

    [Theory]
    [InlineData("neuer Browser (Firefox unter Windows, Adresse 10.0.0.1)", "new browser (Firefox on Windows, address 10.0.0.1)")]
    [InlineData("neuer Browser (unbekannter Browser, Adresse ::1)", "new browser (unknown browser, address ::1)")]
    [InlineData("neues App-Passwort „Handy unter Strom“", "new app password “Handy unter Strom”")]
    [InlineData("Anmeldung über OIDC gelöst", "OIDC sign-in removed")]
    [InlineData("Anmeldung über OIDC verknüpft (Einladung)", "sign-in via OIDC linked (invitation)")]
    [InlineData("Tresor: Zugang widerrufen (Wiederherstellungsschlüssel)", "vault: access revoked (recovery key)")]
    [InlineData("neuer Zugang für „{to}“ (Tresor)", "new access for “{to}” (vault)")]
    public void Namen_bleiben_der_Rest_wird_uebersetzt(string de, string en) => Assert.Equal(en, SecurityNoticeText.English(de));

    [Fact]
    public void Unbekanntes_bleibt_deutsch()
    {
        Assert.Null(SecurityNoticeText.English("Tresor: neuer Zugang (Brieftaube)"));
        Assert.Null(SecurityNoticeText.English("Postfach a@b.de: Alias x hinzugefügt, etwas Neues"));
        Assert.Equal("etwas Neues", SecurityNoticeText.In("etwas Neues", english: true));
        Assert.Equal("Passwort geändert", SecurityNoticeText.In("Passwort geändert", english: false));
    }
}
