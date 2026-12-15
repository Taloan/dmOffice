using System.Text.RegularExpressions;
using DmOffice.Core;
using MimeKit;

namespace DmOffice.Mail;

/// <summary>Was eine Regel mit einer neuen Mail tun soll - ausgefuehrt im Sync.</summary>
public sealed class RuleOutcome
{
    public bool MarkRead, Flag, Delete;
    public string? MoveTo;
    /// <summary>Entfernen nach Zeit (MailExpiry): Tage ab Eingang; bei mehreren Regeln gilt die kuerzeste Frist.</summary>
    public int? TrashAfterDays, DestroyAfterDays;
    public List<string> CopyTo { get; } = new();
    // [feature:rulecopyread]
    /// <summary>Ziele aus <see cref="CopyTo"/>, deren Kopie als gelesen abgelegt wird.</summary>
    public HashSet<string> CopyRead { get; } = new();
    // [/feature:rulecopyread]
    public List<string> ForwardTo { get; } = new();
    /// <summary>Umleiten (Kennung ruleforward): die Mail unverändert weiterschicken.</summary>
    public List<string> RedirectTo { get; } = new();
    public List<string> Categories { get; } = new();
    public List<string> Applied { get; } = new();
    // [feature:household]
    /// <summary>In den Haushalt (Kennung des Haushalts): Anhänge bzw. Mailtext als Belege zum Prüfen.</summary>
    public List<string> Household { get; } = new();
    // [/feature:household]
}

public static class Rules
{
    // [feature:household]
    /// <summary>Aktion „In den Haushalt“: setzt der Haushalt (Person, Konto, Ordner, UID, Mail, Kennung des Haushalts).</summary>
    public static Func<UserSpace, string, string, uint, MimeMessage, string, CancellationToken, Task>? Household;
    // [/feature:household]

    public static RuleOutcome Evaluate(IEnumerable<MailRule> rules, string accountId, MimeMessage m)
    {
        var outcome = new RuleOutcome();
        foreach (var rule in rules)
        {
            if (!rule.Enabled || (rule.AccountId != null && rule.AccountId != accountId)) continue;
            if (rule.Conditions.Count == 0 || !Matches(rule, m)) continue;
            outcome.Applied.Add(rule.Name);
            bool stop = false;
            foreach (var a in rule.Actions)
            {
                switch (a.Type)
                {
                    case "move": outcome.MoveTo = a.Value; break;
                    case "copy":
                        outcome.CopyTo.Add(a.Value);
                        // [feature:rulecopyread]
                        if (a.Read) outcome.CopyRead.Add(a.Value);
                        // [/feature:rulecopyread]
                        break;
                    case "markRead": outcome.MarkRead = true; break;
                    case "flag": outcome.Flag = true; break;
                    case "category": if (a.Value.Length > 0) outcome.Categories.Add(a.Value); break;
                    case "delete": outcome.Delete = true; break;
                    case "trashAfter": if (Days(a.Value) is int td) outcome.TrashAfterDays = Math.Min(td, outcome.TrashAfterDays ?? td); break;
                    case "destroyAfter": if (Days(a.Value) is int dd) outcome.DestroyAfterDays = Math.Min(dd, outcome.DestroyAfterDays ?? dd); break;
                    case "forward":
                        // Weitergeleitetes nicht noch einmal weiterleiten (zwei Postfaecher, die sich gegenseitig beliefern)
                        if (m.Headers["X-dmOffice-Forwarded"] == null)
                            outcome.ForwardTo.AddRange(a.Value.Split(',', ';').Select(x => x.Trim()).Where(x => x.Contains('@')));
                        break;
                    case "redirect":
                        // Wie Weiterleiten: Umgeleitetes (es trägt das Kennzeichen) nicht noch einmal
                        if (Features.On(Features.RuleForward) && m.Headers["X-dmOffice-Forwarded"] == null)
                            outcome.RedirectTo.AddRange(a.Value.Split(',', ';').Select(x => x.Trim()).Where(x => x.Contains('@')));
                        break;
                    // [feature:household]
                    case "household": if (Features.On(Features.Household) && a.Value.Length > 0) outcome.Household.Add(a.Value); break;
                    // [/feature:household]
                    case "stop": stop = true; break;
                }
            }
            if (stop) break;
        }
        return outcome;
    }

    /// <summary>Was an den Aktionen einer Regel so nicht wirken kann (Zieladressen, Tage) - für das Speichern; sonst null.</summary>
    public static string? Problem(MailRule r)
    {
        foreach (var a in r.Actions)
        {
            if (a.Type is "forward" or "redirect" && ForwardTargets.Invalid(a.Value) is { Count: > 0 } bad)
                return $"Bitte gültige Mailadressen eingeben: {string.Join(", ", bad)}";
            if (a.Type is "trashAfter" or "destroyAfter" && Days(a.Value) == null)
                return $"Bitte eine Zahl von 1 bis 3650 Tagen eingeben, Regel: {r.Name}";
        }
        return null;
    }

    /// <summary>Tage fuer trashAfter/destroyAfter: 1 bis 3650.</summary>
    private static int? Days(string value) => int.TryParse(value, out var d) && d is >= 1 and <= 3650 ? d : null;

    public static bool Matches(MailRule rule, MimeMessage m)
    {
        var results = rule.Conditions.Select(c => Matches(c, m));
        return rule.Match == "any" ? results.Any(x => x) : results.All(x => x);
    }

    private static bool Matches(RuleCondition c, MimeMessage m)
    {
        IEnumerable<string> values = c.Field switch
        {
            "from" => m.From.Mailboxes.Select(a => $"{a.Name} <{a.Address}>"),
            "to" => m.To.Mailboxes.Concat(m.Cc.Mailboxes).Select(a => $"{a.Name} <{a.Address}>"),
            "subject" => new[] { m.Subject ?? "" },
            "body" => new[] { MailStore.BodyText(m) },
            "any" => new[] { m.From.ToString(), m.To.ToString(), m.Cc.ToString(), m.Subject ?? "", MailStore.BodyText(m) },
            var f when f.StartsWith("header:") => m.Headers.Where(h => h.Field.Equals(f[7..], StringComparison.OrdinalIgnoreCase)).Select(h => h.Value),
            _ => Array.Empty<string>()
        };
        var list = values.ToList();
        if (c.Op == "notContains") return list.All(v => !v.Contains(c.Value, StringComparison.OrdinalIgnoreCase));
        return list.Any(v => c.Op switch
        {
            "equals" => v.Trim().Equals(c.Value.Trim(), StringComparison.OrdinalIgnoreCase)
                        || (c.Field is "from" or "to" && v.Contains("<" + c.Value.Trim() + ">", StringComparison.OrdinalIgnoreCase)),
            "startsWith" => v.StartsWith(c.Value, StringComparison.OrdinalIgnoreCase),
            "endsWith" => v.TrimEnd('>').EndsWith(c.Value, StringComparison.OrdinalIgnoreCase),
            "regex" => SafeRegex(v, c.Value),
            _ => v.Contains(c.Value, StringComparison.OrdinalIgnoreCase)
        });
    }

    private static bool SafeRegex(string input, string pattern)
    {
        try { return Regex.IsMatch(input, pattern, RegexOptions.IgnoreCase, TimeSpan.FromMilliseconds(200)); }
        catch { return false; }
    }
}
