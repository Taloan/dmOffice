using System.Text.RegularExpressions;

namespace DmOffice.Core;

/// <summary>
/// Englische Fassung der Sicherheitshinweise (<see cref="SecurityNotice"/>) für Chat und Mail. Im Protokoll steht weiter der deutsche Text, die
/// Oberfläche übersetzt ihn beim Anzeigen. Jeder Text, den ein Aufrufer meldet, braucht hier eine Zeile; SecurityNoticeTextTests liest die Aufrufer
/// aus dem Quelltext. Wechselnde Teile stehen in geschweiften Klammern: {browser}, {kind} und {changes} werden selbst übersetzt, alles andere
/// (Namen, Adressen) bleibt, wie es ist.
/// </summary>
public static class SecurityNoticeText
{
    private static readonly (string De, string En)[] Texts =
    [
        // Anmeldung
        ("neuer Browser ({browser}, Adresse {address})", "new browser ({browser}, address {address})"),
        ("fehlgeschlagene Anmeldung (falscher Code, Passwort stimmte, {browser}, Adresse {address})", "failed sign-in (wrong code, password was correct, {browser}, address {address})"),
        ("Anmeldung über {name} verknüpft", "sign-in via {name} linked"),
        ("Anmeldung über {name} verknüpft (Einladung)", "sign-in via {name} linked (invitation)"),
        ("Anmeldung über den Identitätsanbieter gelöst, eigenes Passwort festgelegt", "sign-in via the identity provider removed, own password set"),
        ("Einladungslink für die Anmeldung über OIDC erstellt", "invitation link for OIDC sign-in created"),
        ("Vormerkung für die Anmeldung über OIDC entfernt", "reserved OIDC sign-in removed"),
        ("Anmeldung über OIDC vorgemerkt für „{name}“", "OIDC sign-in reserved for “{name}”"),
        ("Anmeldung über OIDC gelöst, Passwort neu gesetzt", "OIDC sign-in removed, password reset"),
        ("Anmeldung über OIDC gelöst", "OIDC sign-in removed"),

        // Passwort und Zwei-Faktor
        ("Passwort geändert", "password changed"),
        ("Passwort neu gesetzt", "password reset"),
        ("Passwort von dmOffice Desktop neu gesetzt (gespeicherte Anmeldung fehlte)", "password reset by dmOffice Desktop (saved sign-in was missing)"),
        ("Zwei-Faktor-Anmeldung eingeschaltet", "two-step verification turned on"),
        ("Zwei-Faktor-Anmeldung ausgeschaltet", "two-step verification turned off"),
        ("Zwei-Faktor-Anmeldung abgeschaltet", "two-step verification turned off"),
        ("neue Wiederherstellungscodes für die Zwei-Faktor-Anmeldung", "new recovery codes for two-step verification"),
        ("Bestätigen mit dem Fingerabdruck für „Sofort gewähren“ im Notfallzugang eingerichtet ({device})", "confirming with a fingerprint set up for “Grant now” in emergency access ({device})"),

        // Zugänge
        ("neues App-Passwort „{name}“", "new app password “{name}”"),
        ("neuer Zugang für „{name}“ (Dateien, Kalender, Kontakte)", "new access for “{name}” (files, calendar, contacts)"),
        ("neuer Zugang für „{name}“ (Ablage)", "new access for “{name}” (files)"),
        ("neuer Zugang für „{name}“ (Tresor)", "new access for “{name}” (vault)"),
        ("neuer Zugang für „{name}“ (Ablage und Tresor)", "new access for “{name}” (files and vault)"),
        ("neuer Zugang für „{name}“ (dmOffice Desktop)", "new access for “{name}” (dmOffice Desktop)"),
        ("neuer Zugang für notizi", "new access for notizi"),
        ("neuer Zugang für notizi (dmOffice Drive)", "new access for notizi (dmOffice Drive)"),

        // Tresor
        ("Tresor eingerichtet", "vault set up"),
        ("Tresor gesperrt", "vault locked"),
        ("Tresor freigegeben", "vault unblocked"),
        ("Tresor zurückgesetzt, alle Dateien im Tresor gelöscht", "vault reset, all files in the vault deleted"),
        ("Tresor zurückgesetzt, alle Dateien und Daten der Module im Tresor gelöscht", "vault reset, all files and module data in the vault deleted"),
        ("Tresor: neuer Zugang ({kind})", "vault: new access ({kind})"),
        ("Tresor: Zugang widerrufen ({kind})", "vault: access revoked ({kind})"),
        ("Tresor: Browser-Zugang aktiviert", "vault: browser access enabled"),
        ("Tresor: zu viele fehlgeschlagene Entsperrversuche, weitere Versuche vorübergehend gesperrt", "vault: too many failed unlock attempts, further attempts blocked for a while"),

        // Konto und Verwaltung
        ("Konto entsperrt", "account unlocked"),
        ("Verwaltungsrecht erteilt", "administrator rights granted"),
        ("Verwaltungsrecht entzogen", "administrator rights removed"),
        ("Deine Datenbank wurde repariert", "your database was repaired"),
        ("Deine Datenbank wurde aus der Sicherung ersetzt", "your database was replaced from the backup"),
        ("Ziel des Datenexports geändert", "data export target changed"),

        // Mail
        ("Mail-Weiterleitung an {to}", "mail forwarding to {to}"),
        ("Mailkonto {mail} hinzugefügt", "mail account {mail} added"),
        ("Mailkonto {mail} entfernt", "mail account {mail} removed"),
    ];

    /// <summary>Art eines Zugangs zum Tresor.</summary>
    private static readonly Dictionary<string, string> Kinds = new()
    {
        ["Passwort"] = "password", ["Passkey"] = "passkey", ["Gerät"] = "device", ["Wiederherstellungsschlüssel"] = "recovery key", ["SSH-Schlüssel"] = "SSH key", ["?"] = "?",
    };

    private sealed record Template(Regex Rx, string[] Names, string En);

    // Mehr fester Text geht vor: „Anmeldung über OIDC gelöst“ ist genauer als ein Muster mit Namen
    private static readonly Template[] Templates = Texts.OrderByDescending(t => Regex.Replace(t.De, @"\{[a-z]+\}", "").Length).Select(t => new Template(
        new Regex("^" + string.Join("(.*)", Regex.Split(t.De, @"\{[a-z]+\}").Select(Regex.Escape)) + "$", RegexOptions.Singleline | RegexOptions.NonBacktracking),
        Regex.Matches(t.De, @"\{([a-z]+)\}").Select(m => m.Groups[1].Value).ToArray(), t.En)).ToArray();

    /// <summary>Englische Fassung; null: Dafür gibt es keine.</summary>
    public static string? English(string what)
    {
        foreach (var t in Templates)
        {
            if (t.Rx.Match(what) is not { Success: true } m) continue;
            var values = new Dictionary<string, string>();
            for (var i = 0; i < t.Names.Length; i++)
                if (Part(t.Names[i], m.Groups[i + 1].Value) is { } v) values[t.Names[i]] = v;
            if (values.Count == t.Names.Length) return Regex.Replace(t.En, @"\{([a-z]+)\}", x => values[x.Groups[1].Value]);
        }
        return null;
    }

    /// <summary>Text für einen Hinweis in dieser Sprache; ohne englische Fassung (Texte aus Erweiterungen) der deutsche.</summary>
    internal static string In(string what, bool english) => english ? English(what) ?? what : what;

    private static string? Part(string name, string value) => name switch
    {
        "browser" => value.Replace("unbekannter Browser", "unknown browser").Replace(" unter ", " on "),
        "kind" => Kinds.GetValueOrDefault(value),
        "changes" => Changes(value),
        _ => value,
    };

    private static readonly Regex ChangeRx = new(@"\G(?:^|, )(?:Alias (?<alias>.+?) (?<how>hinzugefügt|entfernt)|Anzeigename „(?<name>.*?)“|(?<free>Kontingent ohne Grenze)|Kontingent (?<mb>\S+) MB)",
        RegexOptions.Singleline);

    /// <summary>Aufzählung der Änderungen an einem Postfach (Erweiterung Mailserver); null: Ein Teil ist unbekannt.</summary>
    private static string? Changes(string value)
    {
        var list = new List<string>();
        var end = 0;
        for (var m = ChangeRx.Match(value); m.Success; m = m.NextMatch())
        {
            list.Add(m.Groups["alias"].Success ? $"alias {m.Groups["alias"].Value} {(m.Groups["how"].Value == "entfernt" ? "removed" : "added")}"
                : m.Groups["name"].Success ? $"display name “{m.Groups["name"].Value}”"
                : m.Groups["free"].Success ? "quota without limit" : $"quota {m.Groups["mb"].Value} MB");
            end = m.Index + m.Length;
        }
        return list.Count > 0 && end == value.Length ? string.Join(", ", list) : null;
    }
}
