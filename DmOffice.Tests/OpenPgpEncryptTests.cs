using DmOffice.Core;
using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Verschlüsselt senden: lesbar für Empfänger und Absender, nie ersatzweise unverschlüsselt.</summary>
public class OpenPgpEncryptTests
{
    private static UserDb Db() => new(Path.Combine(Directory.CreateTempSubdirectory("dmpgp").FullName, "u.db"), new byte[32], "t");
    private static readonly MailAccount Me = new() { Id = "acc", Email = "ich@beispiel.de", DisplayName = "Ich" };
    private static readonly MailAccount Anna = new() { Id = "anna", Email = "anna@example.org", DisplayName = "Anna" };

    private static MimeMessage Mail(string? cc = null, string? bcc = null) => MailCompose.Build(Me,
        new MailCompose.Draft { To = "Anna <Anna@Example.org>", Cc = cc ?? "", Bcc = bcc ?? "", Subject = "Plan", Html = "<p>Geheime Grüße</p>" },
        [("plan.pdf", "application/pdf", [1, 2, 3])]);

    private static MimeMessage Wire(MimeMessage m)
    {
        var ms = new MemoryStream();
        m.WriteTo(ms);
        ms.Position = 0;
        return MimeMessage.Load(ms);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Empfaenger_und_Absender_koennen_lesen(bool sign)
    {
        UserDb mine = Db(), hers = Db();
        var own = OpenPgpKeys.Generate(mine, Me.Id, Me.DisplayName, Me.Email);
        var anna = OpenPgpKeys.Generate(hers, Anna.Id, Anna.DisplayName, Anna.Email);
        OpenPgpKeys.Store(mine, anna.Public, OpenPgpKeys.Attached);
        OpenPgpKeys.Store(hers, own.Public, OpenPgpKeys.Import);
        var m = Mail();
        OpenPgpMail.Outgoing(mine, Me, m, sign, encrypt: true);
        var raw = Wire(m).ToString();
        Assert.DoesNotContain("plan.pdf", raw);
        Assert.Equal("Plan", m.Subject);
        foreach (var db in new[] { hers, mine })
        {
            var got = OpenPgpDecrypt.Open(db, Wire(m));
            Assert.Equal("ok", OpenPgpDecrypt.Of(got)!.State);
            Assert.Contains("Geheime Grüße", got.HtmlBody);
            Assert.Equal([1, 2, 3], MailCompose.Decode((MimePart)got.Attachments.Single()));
            Assert.Equal(sign ? "valid" : null, OpenPgpMail.Verify(db, got)?.State);
        }
        Assert.Equal("nokey", OpenPgpDecrypt.Of(OpenPgpDecrypt.Open(Db(), Wire(m)))!.State);
    }

    [Fact]
    public void Fehlender_Schluessel_oder_Bcc_verhindert_das_Senden()
    {
        var db = Db();
        Assert.Throws<ArgumentException>(() => OpenPgpMail.Outgoing(db, Me, Mail(), sign: false, encrypt: true)); // kein eigener Schlüssel
        OpenPgpKeys.Generate(db, Me.Id, Me.DisplayName, Me.Email);
        Assert.Contains("anna@example.org", Assert.Throws<ArgumentException>(() => OpenPgpMail.Outgoing(db, Me, Mail(), true, encrypt: true)).Message);
        OpenPgpKeys.Store(db, OpenPgpKeys.Generate(Db(), Anna.Id, "Anna", Anna.Email).Public, OpenPgpKeys.Import);
        var e = Assert.Throws<ArgumentException>(() => OpenPgpMail.Outgoing(db, Me, Mail(cc: "bert@example.org"), true, encrypt: true));
        Assert.Contains("bert@example.org", e.Message);
        Assert.DoesNotContain("anna@", e.Message);
        Assert.Contains("Bcc", Assert.Throws<ArgumentException>(() => OpenPgpMail.Outgoing(db, Me, Mail(bcc: "x@example.org"), true, encrypt: true)).Message);
    }

    [Fact]
    public void Bestaetigter_Schluessel_geht_vor()
    {
        var db = Db();
        var good = OpenPgpKeys.Generate(Db(), Anna.Id, "Anna", Anna.Email);
        OpenPgpKeys.Store(db, good.Public, OpenPgpKeys.Attached);
        Assert.Equal("unconfirmed", OpenPgpEncrypt.Check(db, Anna.Email).State);
        OpenPgpKeys.Confirm(db, good.Fingerprint);
        // Später mit einer gefälschten Mail untergeschoben
        OpenPgpKeys.Store(db, OpenPgpKeys.Generate(Db(), Anna.Id, "Anna", Anna.Email).Public, OpenPgpKeys.Attached);
        Assert.Equal(new OpenPgpEncrypt.Recipient(Anna.Email, "confirmed", good.Fingerprint), OpenPgpEncrypt.Check(db, Anna.Email));
        Assert.Equal("missing", OpenPgpEncrypt.Check(db, "bert@example.org").State);
    }

    [Fact]
    public void Unbestaetigt_gilt_der_zuerst_bekannte_Schluessel()
    {
        var db = Db();
        var first = OpenPgpKeys.Generate(Db(), Anna.Id, "Anna", Anna.Email);
        OpenPgpKeys.Store(db, first.Public, OpenPgpKeys.Attached);
        Assert.Equal(new OpenPgpEncrypt.Recipient(Anna.Email, "unconfirmed", first.Fingerprint), OpenPgpEncrypt.Check(db, Anna.Email));
        db.Exec("UPDATE pgp_keys SET added=added-100 WHERE fingerprint=$f", ("$f", first.Fingerprint));
        // Später mit einer gefälschten Mail untergeschoben: verdrängt den bekannten nicht, wird aber gemeldet
        var late = OpenPgpKeys.Generate(Db(), Anna.Id, "Anna", Anna.Email);
        OpenPgpKeys.Store(db, late.Public, OpenPgpKeys.Attached);
        Assert.Equal(new OpenPgpEncrypt.Recipient(Anna.Email, "unconfirmed", first.Fingerprint, true), OpenPgpEncrypt.Check(db, Anna.Email));
        OpenPgpKeys.Confirm(db, late.Fingerprint);
        Assert.Equal(new OpenPgpEncrypt.Recipient(Anna.Email, "confirmed", late.Fingerprint), OpenPgpEncrypt.Check(db, Anna.Email));
    }

    [Fact]
    public void Entwurf_ist_nur_fuer_den_Absender_lesbar()
    {
        var db = Db();
        OpenPgpKeys.Generate(db, Me.Id, Me.DisplayName, Me.Email);
        var m = Mail(bcc: "x@example.org"); // im Entwurf erlaubt
        OpenPgpEncrypt.Draft(db, Me, m);
        Assert.Contains("Geheime Grüße", OpenPgpDecrypt.Open(db, Wire(m)).HtmlBody);
    }
}
