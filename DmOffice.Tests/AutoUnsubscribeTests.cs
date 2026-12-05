using DmOffice.Core;
using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Automatisch abmelden beim Verschieben in den Junk-Ordner (Mail/AutoUnsubscribe.cs).</summary>
[Collection("autounsub")]
public class AutoUnsubscribeTests
{
    private static (UserSpace Space, MailAccount Account) NewSpace(bool on)
    {
        var dir = Directory.CreateTempSubdirectory("dmunsub");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        var space = new UserSpace(new UserRecord { Login = "t", Id = "u" + Guid.NewGuid().ToString("N")[..6] }, db);
        var account = new MailAccount { Email = "ich@example.org", ImapHost = "imap.example.org", FocusedInbox = true };
        space.UpdateSettings(s => { s.MailAccounts.Add(account); s.AutoUnsubscribe = on; });
        foreach (var (path, special) in new[] { ("INBOX", "inbox"), ("Spam", "junk"), ("Trash", "trash") })
            db.Exec("INSERT INTO mail_folders(account,path,name,special) VALUES($a,$p,$p,$s)", ("$a", account.Id), ("$p", path), ("$s", special));
        return (space, account);
    }

    private static uint _uid;

    /// <summary>Frühere Post des Absenders, so viele Tage alt.</summary>
    private static void Earlier(UserSpace space, MailAccount account, string from, string folder = "INBOX", params int[] days)
    {
        foreach (var d in days)
            space.Db.Exec("INSERT INTO mail(account,folder,uid,message_id,subject,from_addr,recipients,date,size) VALUES($a,$f,$u,$m,'x',$from,'{}',$d,1)",
                ("$a", account.Id), ("$f", folder), ("$u", (long)++_uid), ("$m", Guid.NewGuid().ToString("N") + "@x"), ("$from", from),
                ("$d", DateTimeOffset.UtcNow.AddDays(-d).ToUnixTimeMilliseconds()));
    }

    private static MimeMessage Newsletter(string from, string? listId = "news.example.com", string? header = "<https://example.com/u>",
        bool oneClick = true, string? auth = "dmarc=pass header.from=example.com")
    {
        var m = new MimeMessage { Subject = "Angebote der Woche" };
        if (auth != null) m.Headers.Add("Authentication-Results", "mx.example.org; " + auth);
        m.From.Add(new MailboxAddress("Shop", from));
        m.To.Add(new MailboxAddress("", "ich@example.org"));
        if (header != null) m.Headers.Add("List-Unsubscribe", header);
        if (oneClick) m.Headers.Add("List-Unsubscribe-Post", "List-Unsubscribe=One-Click");
        if (listId != null) m.Headers.Add("List-Id", listId);
        m.Body = new TextPart("plain") { Text = "Neues aus dem Laden." };
        return m;
    }

    private static Task? Move(UserSpace space, MailAccount account, MimeMessage m, string folder = "INBOX") =>
        AutoUnsubscribe.Trigger(space, account, m, folder, []);

    [Fact]
    public async Task Meldet_einmal_je_Liste_ab_und_haelt_das_Ergebnis_fest()
    {
        var (space, account) = NewSpace(on: true);
        Earlier(space, account, "news@example.com", days: [2, 20, 45]);
        var calls = 0;
        AutoUnsubscribe.Attempt = (_, _) => { Interlocked.Increment(ref calls); return Task.FromResult((AutoUnsubscribe.Done, (string?)"oneclick")); };
        try
        {
            var first = Move(space, account, Newsletter("news@example.com"));
            Assert.NotNull(first);
            // Zweite Mail derselben Liste im selben Zug: kein zweiter Versuch
            Assert.Null(Move(space, account, Newsletter("news@example.com")));
            await first!;
            Assert.Equal(1, calls);
            var e = Assert.Single(AutoUnsubscribe.Log(space.Db));
            Assert.Equal(AutoUnsubscribe.Done, e.Result);
            Assert.Equal("oneclick", e.How);
            Assert.Equal("Shop <news@example.com>", e.Sender);
            // Mail ohne Abmeldung: nichts zu tun
            Assert.Null(Move(space, account, Newsletter("x@example.net", "andere", header: null)));
        }
        finally { AutoUnsubscribe.Attempt = null; }
    }

    [Fact]
    public async Task Fehlgeschlagenes_wird_beim_naechsten_Mal_wieder_versucht()
    {
        var (space, account) = NewSpace(on: true);
        Earlier(space, account, "a@example.com", days: [2, 20, 45]);
        AutoUnsubscribe.Attempt = (_, _) => Task.FromResult((AutoUnsubscribe.Failed, (string?)null));
        try
        {
            await Move(space, account, Newsletter("a@example.com"))!;
            Assert.Equal(AutoUnsubscribe.Failed, AutoUnsubscribe.Log(space.Db).Single().Result);
            Assert.NotNull(Move(space, account, Newsletter("a@example.com")));
        }
        finally { AutoUnsubscribe.Attempt = null; }
    }

    [Fact]
    public void Schalter_aus_oder_Smart_Inbox_aus_tut_nichts()
    {
        var (space, account) = NewSpace(on: false);
        Earlier(space, account, "b@example.com", days: [2, 20, 45]);
        Assert.Null(Move(space, account, Newsletter("b@example.com")));
        space.UpdateSettings(s => { s.AutoUnsubscribe = true; s.SmartInbox = false; });
        Assert.Null(Move(space, account, Newsletter("b@example.com")));
        Assert.Empty(AutoUnsubscribe.Log(space.Db));
    }

    [Fact]
    public void Ohne_alle_Voraussetzungen_wird_nichts_abgemeldet()
    {
        var (space, account) = NewSpace(on: true);
        const string from = "news@example.com";
        Earlier(space, account, from, days: [2, 20, 45]);
        AutoUnsubscribe.Attempt = (_, _) => Task.FromResult((AutoUnsubscribe.Done, (string?)"oneclick"));
        try
        {
            // Liegt schon im Junk
            Assert.Null(Move(space, account, Newsletter(from), "Spam"));
            // Keine Abmeldung mit einem Klick, auch mit mailto
            Assert.Null(Move(space, account, Newsletter(from, oneClick: false)));
            Assert.Null(Move(space, account, Newsletter(from, header: "<mailto:ab@example.com>")));
            // Absender nicht bestätigt oder Bestätigung von fremdem Server
            Assert.Null(Move(space, account, Newsletter(from, auth: null)));
            Assert.Null(Move(space, account, Newsletter(from, auth: "dmarc=fail header.from=example.com")));
            Assert.Null(Move(space, account, Newsletter(from, auth: "dkim=pass header.d=versand.example.net")));
            // Befund der Phishing-Prüfung: Linktext zeigt eine andere Adresse als das Ziel
            var phish = Newsletter(from, auth: "dkim=pass header.d=example.com");
            phish.Body = new TextPart("html") { Text = "<a href=\"https://boese.example.net/x\">www.sparkasse.de</a>" };
            Assert.Null(Move(space, account, phish));
            // Alles erfüllt (bestätigt durch DKIM der Absenderdomain)
            Assert.NotNull(Move(space, account, Newsletter(from, auth: "dkim=pass header.d=example.com")));
        }
        finally { AutoUnsubscribe.Attempt = null; }
    }

    [Theory]
    [InlineData("INBOX", new[] { 2, 45 })]          // zu wenige
    [InlineData("INBOX", new[] { 2, 10, 20 })]      // noch zu neu
    [InlineData("Spam", new[] { 2, 20, 45 })]       // nur Junk
    [InlineData("Trash", new[] { 2, 20, 45 })]
    public void Ohne_laengere_Vorgeschichte_wird_nichts_abgemeldet(string folder, int[] days)
    {
        var (space, account) = NewSpace(on: true);
        Earlier(space, account, "neu@example.com", folder, days);
        Assert.Null(Move(space, account, Newsletter("neu@example.com")));
        Assert.Empty(AutoUnsubscribe.Log(space.Db));
    }

    [Theory]
    [InlineData("Ihre Bestellung ist unterwegs", "<p>Auftragsnummer: <b>123456-654321</b></p>", false)]
    [InlineData("Rechnung", "<p>Rechnungs-Nr. RE-2026-00123</p>", false)]
    [InlineData("Your order", "<p>Order number #A1B2-99887</p>", false)]
    [InlineData("Angebote der Woche", "<p>Jetzt bestellen und 20 % sparen. Bestellnummer im Warenkorb eingeben.</p>", true)]
    [InlineData("Black Friday", "<p>Order now – no. 1 deals 2026</p>", true)]
    public void Mails_zu_einem_Auftrag_gelten_nicht_als_Newsletter(string subject, string html, bool newsletter)
    {
        var m = Newsletter("news@example.com");
        m.Subject = subject;
        m.Body = new TextPart("html") { Text = html };
        Assert.Equal(newsletter, Unsubscribe.Offer(m) != null);
        Assert.NotNull(Unsubscribe.Of(m));
    }
}
