using DmOffice.Core;
using DmOffice.Mail;
using MailKit;
using MailStore = DmOffice.Mail.MailStore;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Schlüssel der bearbeiteten Mails (mail_processed): je Mail gleich über Ordner hinweg, Bestand vor der Umstellung gilt weiter.</summary>
public class MailProcessedTests
{
    private static UserDb Open(string dir) => new(Path.Combine(dir, "u.db"), new byte[32], "t");

    private static void Mail(UserDb db, string folder, uint uid, string? id, string subject, string? name = "Bank", long date = 1000, long size = 100) =>
        db.Exec("INSERT INTO mail(account,folder,uid,message_id,subject,from_name,from_addr,date,size) VALUES('a',$f,$u,$m,$s,$n,'a@bank.example',$d,$z)",
            ("$f", folder), ("$u", (long)uid), ("$m", id), ("$s", subject), ("$n", name), ("$d", date), ("$z", size));

    private static string Key(UserDb db, string folder, uint uid) => MailStore.ProcessKeys(db, "a", folder)[uid];

    [Fact]
    public void Gleiche_Mail_gleicher_Schluessel_andere_Mail_anderer()
    {
        var db = Open(Directory.CreateTempSubdirectory("dmkey").FullName);
        Mail(db, "INBOX", 1, "x@bank.example", "Auszug  Mai");
        Mail(db, "Archiv", 9, "<x@bank.example>", "Auszug Mai", date: 5000, size: 130); // Datum und Größe zählt nicht jeder Server gleich
        Mail(db, "INBOX", 2, "x@bank.example", "Gewinn");
        Mail(db, "INBOX", 3, "x@bank.example", "Auszug Mai", name: "Andere");
        Mail(db, "INBOX", 4, null, "Auszug Mai");
        Assert.Equal(Key(db, "INBOX", 1), Key(db, "Archiv", 9));
        Assert.Equal(4, MailStore.ProcessKeys(db, "a", "INBOX").Values.Distinct().Count());
        // Vor dem Eintragen aus den Kopfdaten des Servers derselbe Schlüssel wie danach
        var e = new Envelope { MessageId = "x@bank.example", Subject = "Auszug  Mai" };
        e.From.Add(new MailboxAddress("Bank", "a@bank.example"));
        Assert.Equal(Key(db, "INBOX", 1), MailStore.ProcessKey(e));
        Assert.Null(MailStore.ProcessKey(new Envelope()));
    }

    [Fact]
    public void Bestand_wird_in_einem_Zug_uebernommen()
    {
        var dir = Directory.CreateTempSubdirectory("dmkey").FullName;
        var old = Open(dir);
        Mail(old, "INBOX", 1, "x@bank.example", "Eins");
        Mail(old, "Archiv", 2, "<y@bank.example>", "Zwei");
        Mail(old, "INBOX", 3, "neu@bank.example", "Drei");
        MailStore.SetProcessed(old, "a", ["mid:x@bank.example", "mid:y@bank.example", "mid:weg@bank.example"], MailStore.StageDone);
        MailStore.SetProcessed(old, "a", ["mid:x@bank.example"], MailStore.StageForwarded);
        old.Exec("INSERT INTO mail_processed(account,key,stage,tries,at) VALUES('a','mid:neu@bank.example',1,4,$t)", ("$t", DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
        // Bricht mittendrin ab: alles beim Alten, der nächste Start holt es nach
        old.Exec("CREATE TRIGGER stop BEFORE INSERT ON mail_processed WHEN NEW.key LIKE '%:y@bank.example' BEGIN SELECT RAISE(ABORT, 'aus'); END");
        Assert.ThrowsAny<Exception>(() => MailStore.Processed(Open(dir), "a"));
        Assert.Equal(4L, old.Scalar("SELECT COUNT(*) FROM mail_processed WHERE key LIKE 'mid:%'"));
        Assert.Equal(4L, old.Scalar("SELECT COUNT(*) FROM mail_processed"));
        old.Exec("DROP TRIGGER stop");

        var db = Open(dir);
        var known = MailStore.Processed(db, "a");
        Assert.Equal((MailStore.StageDone, 0), known[Key(db, "INBOX", 1)]);
        Assert.Equal((MailStore.StageDone, 0), known[Key(db, "Archiv", 2)]);
        Assert.Equal((MailStore.StageForwarded, 4), known[Key(db, "INBOX", 3)]); // schon weitergeleitet, noch offen
        // Eine andere Mail mit derselben Message-ID gilt als neu
        Assert.False(MailStore.Known(known, MailStore.ProcessKey("x@bank.example", "Anders", "Bank", "a@bank.example")!, out _));
        // Zu dieser lag keine Mail hier: weiter bekannt, bis sie zurückkommt; danach gilt der neue Schlüssel
        var back = MailStore.ProcessKey("weg@bank.example", "Zurück", "Bank", "a@bank.example")!;
        Assert.True(MailStore.Known(known, back, out var p) && p.Stage == MailStore.StageDone);
        MailStore.AdoptProcessed(db, "a", [back], known);
        Assert.Equal(0L, db.Scalar("SELECT COUNT(*) FROM mail_processed WHERE key LIKE 'mid:%'"));
        Assert.Equal(MailStore.StageDone, MailStore.Processed(db, "a")[back].Stage);
        Assert.False(MailStore.Known(known, MailStore.ProcessKey("weg@bank.example", "Anders", "Bank", "a@bank.example")!, out _));
    }
}
