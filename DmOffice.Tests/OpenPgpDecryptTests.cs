using System.Text;
using DmOffice.Core;
using DmOffice.Mail;
using MimeKit;
using MimeKit.Cryptography;
using Org.BouncyCastle.Bcpg;
using Org.BouncyCastle.Bcpg.OpenPgp;
using Org.BouncyCastle.Security;

namespace DmOffice.Tests;

/// <summary>Verschlüsselte Mails lesen: wie andere Programme sie schicken (PGP/MIME, Signatur im verschlüsselten Teil), Inline, Fehlerfälle.</summary>
public class OpenPgpDecryptTests
{
    private static UserDb Db() => new(Path.Combine(Directory.CreateTempSubdirectory("dmpgp").FullName, "u.db"), new byte[32], "t");
    private static readonly MailAccount Me = new() { Id = "acc", Email = "ich@beispiel.de", DisplayName = "Ich" };
    private static readonly MailAccount Anna = new() { Id = "anna", Email = "anna@example.org", DisplayName = "Anna" };

    /// <summary>Verschlüsseln wie ein anderes Programm: nur mit dem, was im veröffentlichten Schlüssel steht.</summary>
    private static string Encrypt(string armoredKey, byte[] plain, PgpSecretKeyRing? signer = null, bool integrity = true, bool compress = false)
    {
        var ring = OpenPgpKeys.ReadPublic(Encoding.ASCII.GetBytes(armoredKey)).Single();
        var key = ring.GetPublicKeys().Last(k => k.IsEncryptionKey);
        var ms = new MemoryStream();
        using (var armored = new ArmoredOutputStream(ms))
        {
            var gen = new PgpEncryptedDataGenerator(SymmetricKeyAlgorithmTag.Aes256, integrity, new SecureRandom());
            gen.AddMethod(key);
            using var enc = gen.Open(armored, new byte[4096]);
            var packer = new PgpCompressedDataGenerator(compress ? CompressionAlgorithmTag.ZLib : CompressionAlgorithmTag.Uncompressed);
            var target = compress ? packer.Open(enc) : enc;
            PgpSignatureGenerator? sig = null;
            if (signer != null)
            {
                var sk = OpenPgpKeys.SigningKey(signer)!;
                sig = new PgpSignatureGenerator(sk.PublicKey.Algorithm, HashAlgorithmTag.Sha512);
                sig.InitSign(PgpSignature.BinaryDocument, sk.ExtractPrivateKey([]));
                sig.GenerateOnePassVersion(false).Encode(target);
                sig.Update(plain);
            }
            var lit = new PgpLiteralDataGenerator();
            using (var w = lit.Open(target, PgpLiteralData.Binary, "", plain.Length, DateTime.UtcNow)) w.Write(plain);
            sig?.Generate().Encode(target);
            if (compress) packer.Close();
        }
        return Encoding.ASCII.GetString(ms.ToArray());
    }

    private static MimeMessage Envelope(string armored, string subject = "Re: hallo")
    {
        var raw = $"""
            From: Anna <anna@example.org>
            To: ich@beispiel.de
            Subject: {subject}
            Message-Id: <1@example.org>
            MIME-Version: 1.0
            Content-Type: multipart/encrypted; protocol="application/pgp-encrypted"; boundary="b"

            --b
            Content-Type: application/pgp-encrypted

            Version: 1

            --b
            Content-Type: application/octet-stream; name="encrypted.asc"
            Content-Disposition: inline; filename="encrypted.asc"

            {armored.Replace("\r", "").Replace("\n", "\n            ").TrimEnd()}
            --b--
            """.Replace("\r", "").Replace("\n            ", "\n");
        return MimeMessage.Load(new MemoryStream(Encoding.ASCII.GetBytes(raw.Replace("\n", "\r\n"))));
    }

    private static byte[] Inner(string extra = "")
    {
        var b = new BodyBuilder { TextBody = "Geheime Antwort", HtmlBody = "<p>Geheime Antwort</p>" };
        b.Attachments.Add("plan.pdf", new byte[] { 1, 2, 3 }, new ContentType("application", "pdf"));
        using var ms = new MemoryStream();
        b.ToMessageBody().WriteTo(ms);
        return [.. Encoding.ASCII.GetBytes(extra), .. ms.ToArray()];
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void Antwort_mit_Signatur_wird_entschluesselt_und_die_Signatur_geprueft(bool compress)
    {
        var db = Db();
        var own = OpenPgpKeys.Generate(db, Me.Id, Me.DisplayName, Me.Email);
        var anna = OpenPgpKeys.Generate(Db(), Anna.Id, Anna.DisplayName, Anna.Email);
        var m = Envelope(Encrypt(OpenPgpKeys.Armor(own.Public), Inner(), anna.Secret, compress: compress));
        Assert.True(OpenPgpDecrypt.IsEncrypted(m));
        Assert.Null(OpenPgpDecrypt.Of(m));

        OpenPgpDecrypt.Open(db, m);
        Assert.Equal("ok", OpenPgpDecrypt.Of(m)!.State);
        Assert.Contains("Geheime Antwort", m.HtmlBody);
        Assert.Equal("plan.pdf", Assert.Single(m.Attachments).ContentDisposition.FileName);
        Assert.Equal("mime", OpenPgpMail.Hint(m));
        Assert.Equal("unknown", OpenPgpMail.Verify(db, m)!.State);
        OpenPgpKeys.Store(db, anna.Public, OpenPgpKeys.Attached);
        Assert.Equal("unconfirmed", OpenPgpMail.Verify(db, m)!.State);
        OpenPgpKeys.Confirm(db, anna.Fingerprint);
        Assert.Equal("valid", OpenPgpMail.Verify(db, m)!.State);
        Assert.NotNull(MailAiReply.Blocked(m)); // geht auch entschlüsselt nicht an die KI
    }

    [Fact]
    public void Ohne_passenden_Schluessel_bleibt_die_Mail_wie_sie_ist()
    {
        var other = OpenPgpKeys.Generate(Db(), Me.Id, Me.DisplayName, Me.Email);
        var db = Db();
        OpenPgpKeys.Generate(db, Me.Id, Me.DisplayName, Me.Email);
        var m = OpenPgpDecrypt.Open(db, Envelope(Encrypt(OpenPgpKeys.Armor(other.Public), Inner())));
        Assert.Equal("nokey", OpenPgpDecrypt.Of(m)!.State);
        Assert.True(m.Body.ContentType.IsMimeType("multipart", "encrypted"));
    }

    [Fact]
    public void Nach_Ersetzen_und_Entfernen_des_Schluessels_bleiben_alte_Mails_lesbar()
    {
        var db = Db();
        var first = OpenPgpKeys.Generate(db, Me.Id, Me.DisplayName, Me.Email);
        var armored = Encrypt(OpenPgpKeys.Armor(first.Public), Inner());
        OpenPgpKeys.Generate(db, Me.Id, Me.DisplayName, Me.Email);
        Assert.Equal("ok", OpenPgpDecrypt.Of(OpenPgpDecrypt.Open(db, Envelope(armored)))!.State);
        OpenPgpKeys.RemoveOwn(db, Me.Id);
        Assert.Null(OpenPgpKeys.GetOwn(db, Me.Id));
        Assert.Equal("ok", OpenPgpDecrypt.Of(OpenPgpDecrypt.Open(db, Envelope(armored)))!.State);
    }

    [Fact]
    public void Ohne_Pruefsumme_oder_veraendert_wird_nichts_angezeigt()
    {
        var db = Db();
        var key = OpenPgpKeys.Armor(OpenPgpKeys.Generate(db, Me.Id, Me.DisplayName, Me.Email).Public);
        Assert.Equal("error", OpenPgpDecrypt.Of(OpenPgpDecrypt.Open(db, Envelope(Encrypt(key, Inner(), integrity: false))))!.State);

        using var s = PgpUtilities.GetDecoderStream(new MemoryStream(Encoding.ASCII.GetBytes(Encrypt(key, Inner()))));
        var bytes = new MemoryStream();
        s.CopyTo(bytes);
        var data = bytes.ToArray();
        data[^40] ^= 1;
        var ms = new MemoryStream();
        using (var a = new ArmoredOutputStream(ms)) a.Write(data);
        var m = OpenPgpDecrypt.Open(db, Envelope(Encoding.ASCII.GetString(ms.ToArray())));
        Assert.Equal("error", OpenPgpDecrypt.Of(m)!.State);
        Assert.DoesNotContain("Geheime", m.ToString());
    }

    [Fact]
    public void Inline_mit_einzeln_verschluesseltem_Anhang()
    {
        var db = Db();
        var key = OpenPgpKeys.Armor(OpenPgpKeys.Generate(db, Me.Id, Me.DisplayName, Me.Email).Public);
        var b = new BodyBuilder { TextBody = Encrypt(key, "Grüße"u8.ToArray()), HtmlBody = "<img src='https://fremd.example/?x='>" };
        b.Attachments.Add("plan.pdf.pgp", Encoding.ASCII.GetBytes(Encrypt(key, [1, 2, 3])), new ContentType("application", "octet-stream"));
        var m = new MimeMessage { Body = b.ToMessageBody() };
        m.From.Add(MailboxAddress.Parse("anna@example.org"));
        OpenPgpDecrypt.Open(db, m);
        Assert.Equal("Grüße", m.TextBody!.Trim());
        Assert.Null(m.HtmlBody); // fremdes HTML neben dem Klartext fällt weg
        var file = Assert.IsType<MimePart>(Assert.Single(m.Attachments));
        Assert.Equal("plan.pdf", file.FileName);
        Assert.Equal([1, 2, 3], MailCompose.Decode(file));
    }

    [Fact]
    public void Zitierter_Block_gilt_nicht_als_verschluesselt()
    {
        var m = new MimeMessage { Body = new TextPart("plain") { Text = "Geht nicht:\n> -----BEGIN PGP MESSAGE-----\n> abc\n> -----END PGP MESSAGE-----\n" } };
        Assert.False(OpenPgpDecrypt.IsEncrypted(m));
    }

    [Fact]
    public void Schluessel_aus_2_3_0_bekommt_den_Unterschluessel_auch_bei_den_bekannten()
    {
        var db = Db();
        var own = OpenPgpKeys.Generate(db, Me.Id, Me.DisplayName, Me.Email);
        var bare = PgpPublicKeyRing.RemovePublicKey(own.Public, own.Public.GetPublicKeys().Last());
        db.Exec("UPDATE pgp_keys SET ring=$r WHERE fingerprint=$f", ("$r", bare.GetEncoded()), ("$f", own.Fingerprint));
        OpenPgpKeys.GetOwn(db, Me.Id);
        Assert.Equal(2, OpenPgpKeys.ByFingerprint(db, own.Fingerprint)!.Value.Ring.GetPublicKeys().Count());
    }
}
