using System.Security.Cryptography;
using System.Text;
using DmOffice.Core;
using MimeKit;

namespace DmOffice.Mail;

/// <summary>
/// Eigene Sicherheitsmails (<see cref="SecurityNotice"/>: neue Anmeldung, geändertes Passwort) gehen über das Mailkonto des Benutzers an ihn selbst und
/// kommen wie jede fremde Mail herein. Der Junk-Filter verschiebt sie nicht. Erkannt werden sie weder am Absender noch an einer Kopfzeile, die jeder
/// setzen kann, sondern daran, dass dieser Server sie verschickt hat: Er merkt sich eine zufällige Message-ID und dazu die Prüfsumme von Empfänger,
/// Betreff und Text. Wer die Message-ID später erfährt (sie steht in Antworten und Weiterleitungen), kann damit keinen anderen Inhalt durchbringen.
/// </summary>
public static class SecurityMails
{
    /// <summary>So viele bleiben gemerkt, die ältesten fallen weg - ohne Frist, denn der Posteingang lässt sich jederzeit neu einordnen.</summary>
    internal const int Keep = 1000;

    private static void Ensure(UserDb db) =>
        db.Exec("CREATE TABLE IF NOT EXISTS security_mails (id INTEGER PRIMARY KEY, mid TEXT NOT NULL UNIQUE, sum TEXT NOT NULL)");

    /// <summary>Adresse ist die des Benutzers, als Name steht „dmOffice“ da: So ist im Posteingang zu sehen, wer geschrieben hat.</summary>
    public static void Address(MailAccount account, MimeMessage m)
    {
        m.From.Add(new MailboxAddress("dmOffice", account.Email));
        m.To.Add(new MailboxAddress(string.IsNullOrEmpty(account.DisplayName) ? null : account.DisplayName, account.Email));
    }

    /// <summary>Kopie in „Gesendet“? Eine Sicherheitsmail hat der Benutzer nicht geschrieben, sie gehört nur in den Posteingang.</summary>
    internal static bool SavesCopy(UserDb db, MailAccount account, MimeMessage m) => account.SaveSentCopy && !Is(db, m);

    /// <summary>In den Postausgang legen und merken.</summary>
    public static void Send(UserDb db, MailAccount account, MimeMessage m)
    {
        var domain = PhishCheck.Ascii(PhishCheck.DomainOf(account.Email));
        m.MessageId = Convert.ToHexString(RandomNumberGenerator.GetBytes(20)).ToLowerInvariant() + "@" + (string.IsNullOrEmpty(domain) ? "dmoffice.invalid" : domain);
        Ensure(db);
        if (Sum(m) is { } sum)
        {
            db.Exec("INSERT INTO security_mails(mid, sum) VALUES($m, $s)", ("$m", m.MessageId), ("$s", sum));
            db.Exec("DELETE FROM security_mails WHERE id <= (SELECT MAX(id) FROM security_mails) - $k", ("$k", Keep));
        }
        MailQueue.Add(db, account.Id, account.Id, new MailCompose.Draft { To = account.Email, Subject = m.Subject }, m, DateTime.UtcNow);
    }

    /// <summary>Hat dieser Server genau diese Mail als Sicherheitsmail an diesen Benutzer verschickt?</summary>
    public static bool Is(UserDb db, MimeMessage m)
    {
        if (string.IsNullOrEmpty(m.MessageId) || Sum(m) is not { } sum) return false;
        Ensure(db);
        return db.Scalar("SELECT sum FROM security_mails WHERE mid = $m", ("$m", m.MessageId)) as string == sum;
    }

    /// <summary>Prüfsumme von Empfänger, Betreff und Text; null, wenn die Mail anders aufgebaut ist als eine Sicherheitsmail (weitere Empfänger,
    /// Antwortadresse, HTML, Anhang). Leerraum zählt nicht: Mailserver brechen Zeilen um.</summary>
    private static string? Sum(MimeMessage m)
    {
        if (m.Body is not TextPart { IsPlain: true } body || m.From.Count != 1 || m.To.Count != 1 || m.Cc.Count > 0 || m.ReplyTo.Count > 0) return null;
        if (m.From[0] is not MailboxAddress from || m.To[0] is not MailboxAddress to || !from.Address.Equals(to.Address, StringComparison.OrdinalIgnoreCase)) return null;
        static string Flat(string? s) => string.Join(' ', (s ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('\n', to.Address.ToLowerInvariant(), Flat(m.Subject), Flat(body.Text)))));
    }
}
