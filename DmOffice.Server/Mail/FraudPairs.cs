// [feature:fraudpairs]
using DmOffice.Core;
using Microsoft.Data.Sqlite;
using MimeKit;

namespace DmOffice.Mail;

/// <summary>
/// Paare für „dmOffice Fraud &amp; Junk Prevention“ (Kennung fraudpairs, Protokoll Abschnitt 13): registrierbare Domain des Absenders und des Linkziels, zusammen
/// eine Prüfsumme. „Kein Betrug“ und „Kein Junk“ melden sie, damit dieselbe Vermutung der Betrugsprüfung bei anderen nicht mehr erscheint.
/// Der Dienst sieht nur die Prüfsumme und kann Ausgenommenes nicht erkennen: Diese Regeln gelten darum beim Melden und beim Auswerten.
/// </summary>
public static class FraudPairs
{
    /// <summary>So viele Paare einer Mail höchstens.</summary>
    public const int Max = FraudMarks.MaxLinks;

    /// <summary>Wert des Merkmals, null: hier gibt es kein Paar - gleiche Domains, Freemail, Ausnahmeliste, gemietete Seiten, Kurzlinks, Weiterleiter und
    /// eigene Domains des Benutzers.</summary>
    /// <param name="path">Pfad des Links (Weiterleiter und Formulare auf Domains, die sonst einer Marke gehören)</param>
    internal static string? Value(string? sender, string? target, string path, FraudMarks.Own own)
    {
        if (Side(sender, "/", own) is not { } from || Side(target, path, own) is not { } to || from == to) return null;
        return from + "|" + to;
    }

    private static string? Side(string? host, string path, FraudMarks.Own own) =>
        FraudMarks.Domain(host, own) is { } d && !SharedSuffixes.Contains(d) && !Excluded.Contains(d) && !PhishCheck.Rented(PhishCheck.Ascii(host)!, path) ? d : null;

    /// <summary>Domains, die der Dienst ausnimmt und <see cref="FraudMarks.Excluded"/> nicht nennt (exempt-domains.txt in dmoffice-cloud). Einem Paar sieht
    /// der Dienst sie nicht an: Hinter Freemail und Webspace stehen viele Unbeteiligte unter derselben Domain.</summary>
    private static readonly HashSet<string> Excluded = new(StringComparer.Ordinal)
    {
        "acrobat.com", "airbnb.de", "aldi-nord.de", "aldi-sued.de", "alternate.de", "aok.de", "barmer.de", "blogspot.de", "claude.com", "cleverreach.de", "cyberport.de",
        "dak.de", "deutsche-rentenversicherung.de", "easyjet.com", "edeka.de", "eurowings.com", "fastmail.com", "flixbus.com", "flixbus.de", "free.fr", "galaxus.de",
        "hey.com", "hosteurope.de", "ikea.de", "kasserver.com", "kaufland.de", "laposte.net", "libero.it", "mcsv.net", "o2.pl", "oebb.at", "office.net", "one.com",
        "onet.pl", "orange.fr", "redditmail.com", "rsgsv.net", "ryanair.com", "sbb.ch", "seznam.cz", "sibmail.com", "squarespace.com", "teamviewer.com", "tk.de",
        "tui.com", "tuta.com", "tutamail.com", "tutanota.de", "valvesoftware.com", "visualstudio.com", "wp.pl", "yahoo.co.uk", "yahoo.fr", "yandex.ru", "your-server.de",
        "zalando.at", "zalando.com",
    };

    /// <summary>Endungen, unter denen verschiedene Inhaber ihre Domain haben, die <see cref="PhishCheck.Registrable"/> aber für eine einzige Domain hält:
    /// Ein Paar gälte sonst für alle zugleich.</summary>
    private static readonly HashSet<string> SharedSuffixes = new(StringComparer.Ordinal)
    {
        "uk.com", "de.com", "eu.com", "us.com", "co.com", "br.com", "cn.com", "gb.net", "gr.com", "hu.net", "in.net", "jp.net", "jpn.com", "mex.com", "ru.com", "sa.com",
        "se.net", "uk.net", "za.com", "za.bz", "com.de", "com.se", "eu.org", "us.org", "ae.org", "radio.am", "radio.fm", "id.au", "asn.au", "nom.br", "web.za", "school.nz", "geek.nz",
        "in.rs", "from.hr", "iz.hr", "biz.tr", "info.tr", "web.tr", "biz.pl", "info.pl", "waw.pl", "firm.in", "gen.in", "ind.in", "asso.fr", "nom.fr", "sch.uk", "nhs.uk", "police.uk", "eu.int",
        "nom.es", "info.hu", "shop.hu", "co.de", "in.ua", "kiev.ua", "msk.ru", "spb.ru", "biz.at", "info.at", "ath.cx", "blogdns.com", "homeip.net", "dnsalias.com", "hopto.org", "zapto.org", "sytes.net",
    };
}

public sealed partial class FraudShare
{
    private static bool PairsOn => Features.On(Features.FraudPairs);

    /// <summary>Paare einer Mail zum Melden; leer, wenn der eigene Mailserver die Absenderdomain nicht bestätigt hat.</summary>
    /// <param name="cls">good: nur Paare, zu denen die Betrugsprüfung einen Hinweis gegeben hat. junk, phishing: auch solche, deren Hinweis die Liste gerade
    /// unterdrückt oder die bei einem bekannten Absender keinen auslösen - sonst fiele ein Eintrag nie wieder heraus</param>
    public List<FraudMark> PairsOf(UserSpace space, MailAccount account, MimeMessage m, string cls)
    {
        try
        {
            if (!PairsOn || !On(space)) return [];
            var own = new Lazy<FraudMarks.Own>(() => FraudMarks.OwnOf(space, OwnUrl));
            var good = cls == Good;
            var released = good ? PairFilter(space) : null;
            var found = new HashSet<string>();
            PhishCheck.Mismatches(space, account, m, stranger: !good, (sender, target, path) =>
            {
                if (released?.Invoke(sender, target, path) == true) return true;
                if (found.Count < FraudPairs.Max && FraudPairs.Value(sender, target, path, own.Value) is { } v) found.Add(v);
                // Bei Junk und Phishing jedes Paar der Mail, nicht nur die ersten drei, die als Hinweis erschienen
                return !good;
            });
            return found.Select(v => new FraudMark(FraudMarks.Pair, FraudMarks.Hash(FraudMarks.Pair, v))).ToList();
        }
        // Die übrigen Merkmale werden trotzdem gemeldet
        catch (Exception e) { _log?.LogWarning("Fraud & Junk Prevention: Paare nicht gemeldet: {Error}", e.Message); return []; }
    }

    /// <summary>Für die Betrugsprüfung einer Mail: Ist die Verbindung von Absender- und Zieldomain freigegeben? null ohne Teilnahme. Gefragt wird nur bei
    /// bestätigter Absenderdomain (PhishCheck.Analyze). Im Zweifel false, dann bleibt es beim Hinweis.</summary>
    internal Func<string, string, string, bool>? PairFilter(UserSpace space)
    {
        if (!PairsOn || !HasDb || !On(space)) return null;
        var own = new Lazy<FraudMarks.Own>(() => FraudMarks.OwnOf(space, OwnUrl));
        var known = new Dictionary<string, bool>();
        return (sender, target, path) =>
        {
            try
            {
                if (FraudPairs.Value(sender, target, path, own.Value) is not { } v) return false;
                if (!known.TryGetValue(v, out var yes)) known[v] = yes = Released(v);
                return yes;
            }
            catch (Exception e) { _log?.LogWarning("Fraud & Junk Prevention: Prüfung: {Error}", e.Message); return false; }
        };
    }

    /// <summary>Steht das Paar im gültigen Bestand und keine seiner beiden Domains in der Negativliste?</summary>
    private bool Released(string pair)
    {
        var (from, to) = (pair[..pair.IndexOf('|')], pair[(pair.IndexOf('|') + 1)..]);
        using var conn = Open();
        if (GetLong(conn, "updated") is not { } at || NowUnix() - at > (long)ListValid.TotalSeconds) return false;
        return UserDb.Query(conn, @"SELECT 1 FROM list WHERE h = $p AND k = 'pair' AND c = 'good'
                AND NOT EXISTS (SELECT 1 FROM list WHERE k = 'sender' AND h IN ($fs, $ts) OR k = 'link' AND h IN ($fl, $tl))", r => 1,
            ("$p", FraudMarks.Hash(FraudMarks.Pair, pair)), ("$fs", FraudMarks.Hash(FraudMarks.Sender, from)), ("$ts", FraudMarks.Hash(FraudMarks.Sender, to)),
            ("$fl", FraudMarks.Hash(FraudMarks.Link, from)), ("$tl", FraudMarks.Hash(FraudMarks.Link, to))).Count > 0;
    }

    /// <summary>Paare abfragen? Schaltet das um, passt der eigene Stand nicht mehr: Ein Bestand ohne Paare kennt die älteren nicht (einmal alles laden),
    /// und ohne die Funktion blieben ihre Einträge für immer stehen.</summary>
    /// <returns>ob nach Paaren gefragt wird und ob dafür der ganze Bestand nötig ist</returns>
    private (bool Ask, bool Whole) PairQuery()
    {
        using var conn = Open();
        var have = Get(conn, "pairs") != null;
        if (PairsOn) return (true, !have);
        if (have) UserDb.Exec(conn, "DELETE FROM list WHERE k = 'pair'; DELETE FROM kv WHERE key = 'pairs';");
        return (false, false);
    }

    /// <summary>Neue Paare: Mails, deren Termine wegen eines Hinweises zurückgehalten sind, noch einmal prüfen. Ohne solche Mails ist das je Benutzer eine Abfrage.</summary>
    internal void Unhold()
    {
        // [feature:smarthold]
        foreach (var (_, space) in _users())
            try { if (space is { User.LockedOut: false } && On(space)) SmartMail.Confirmed(space); }
            catch (Exception e) { _log?.LogWarning("Fraud & Junk Prevention: Termine nicht nachgetragen: {Error}", e.Message); }
        // [/feature:smarthold]
    }

    /// <summary>Lehnt ein Dienst ohne Paare eine Meldung ab, geht sie später noch einmal hinaus, bis sie nach <see cref="GiveUp"/> verfällt.</summary>
    internal static readonly TimeSpan PairRetry = TimeSpan.FromHours(6);

    /// <summary>Paare und andere Merkmale nie in einer Meldung: Ein Dienst, der Paare nicht kennt, lehnt sonst alles ab.</summary>
    private static List<Pending> Unmixed(List<Pending> batch)
    {
        var others = batch.Where(x => x.K != FraudMarks.Pair).ToList();
        return others.Count > 0 ? others : batch;
    }

    /// <summary>Abgelehnte Paare zurückstellen. false: nicht zuständig.</summary>
    private bool Postpone(SqliteConnection conn, FraudClient.Answer a, List<Pending> batch)
    {
        if (a is not { Outcome: FraudClient.Outcome.Rejected, Code: "request" } || batch.Any(x => x.K != FraudMarks.Pair)) return false;
        _log?.LogInformation("Fraud & Junk Prevention: Der Dienst nimmt noch keine Paare an, später erneut");
        foreach (var x in batch)
        {
            // Der Dienst hat davon nichts: auch nichts zurückzunehmen
            UserDb.Exec(conn, "DELETE FROM sent WHERE k = $k AND h = $h AND junk < 0", ("$k", x.K), ("$h", x.H));
            if (x.Votes.Empty) Done(conn, x);
            else UserDb.Exec(conn, "UPDATE queue SET at = $t WHERE k = $k AND h = $h AND rev = $r", ("$t", NowUnix() + (long)PairRetry.TotalSeconds), ("$k", x.K), ("$h", x.H), ("$r", x.Rev));
        }
        return true;
    }
}
// [/feature:fraudpairs]
