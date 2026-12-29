using System.Text;
using DmOffice.Core;
using DmOffice.Mail;
using MimeKit;
using MimeKit.Cryptography;
using Org.BouncyCastle.Bcpg;
using Org.BouncyCastle.Bcpg.OpenPgp;
using Org.BouncyCastle.Crypto.Generators;
using Org.BouncyCastle.Crypto.Parameters;
using Org.BouncyCastle.Security;

namespace DmOffice.Tests;

/// <summary>OpenPGP Stufen 1 und 2: Signaturen prüfen (gültig, manipuliert, unbekannter Schlüssel), signieren und
/// gegenprüfen, Schlüssel aus Mails übernehmen, importieren und speichern.</summary>
public class OpenPgpTests
{
    private static UserDb Db() =>
        new(Path.Combine(Directory.CreateTempSubdirectory("dmpgp").FullName, "u.db"), new byte[32], "t");

    private static readonly MailAccount Account = new() { Id = "acc", Email = "ich@beispiel.de", DisplayName = "Ich Selbst" };

    private static MimeMessage Mail(string from = "ich@beispiel.de", string text = "Hallo Anna,\nbis morgen.\n")
    {
        var m = new MimeMessage();
        m.From.Add(new MailboxAddress("Ich Selbst", from));
        m.To.Add(new MailboxAddress("Anna", "anna@example.org"));
        m.Subject = "Test";
        m.Body = new BodyBuilder { TextBody = text, HtmlBody = "<p>Hallo Anna,<br>bis morgen.</p>" }.ToMessageBody();
        return m;
    }

    /// <summary>Wie über die Leitung: schreiben und neu lesen.</summary>
    private static MimeMessage Roundtrip(MimeMessage m, Func<string, string>? change = null)
    {
        var ms = new MemoryStream();
        m.WriteTo(FormatOptions.Default, ms);
        var raw = Encoding.UTF8.GetString(ms.ToArray());
        if (change != null) raw = change(raw);
        return MimeMessage.Load(new MemoryStream(Encoding.UTF8.GetBytes(raw)));
    }

    private static MimeMessage Signed(UserDb sender, Action<OpenPgpKeys.AccountSettings>? opts = null, string from = "ich@beispiel.de")
    {
        if (opts != null)
        {
            var s = OpenPgpKeys.GetSettings(sender);
            var a = new OpenPgpKeys.AccountSettings();
            opts(a);
            s.Accounts[Account.Id] = a;
            OpenPgpKeys.SaveSettings(sender, s);
        }
        var m = Mail(from);
        OpenPgpMail.Outgoing(sender, Account, m, sign: true);
        return Roundtrip(m);
    }

    [Fact]
    public void Erzeugter_Schluessel_ist_Ed25519_mit_Verschluesselungs_Unterschluessel()
    {
        var db = Db();
        var own = OpenPgpKeys.Generate(db, Account.Id, Account.DisplayName, Account.Email);
        Assert.Equal(2, own.Public.GetPublicKeys().Count()); // nach außen mit Unterschlüssel, sonst lehnt Proton das Antworten ab
        var keys = OpenPgpKeys.PublicOf(own.Secret).GetPublicKeys().ToList();
        Assert.Equal(2, keys.Count);
        Assert.All(keys.SelectMany(k => k.GetSignatures().OfType<PgpSignature>()), s => Assert.Equal(HashAlgorithmTag.Sha512, s.HashAlgorithm));
        Assert.Equal(PublicKeyAlgorithmTag.EdDsa_Legacy, keys[0].Algorithm);
        Assert.Equal(PublicKeyAlgorithmTag.ECDH, keys[1].Algorithm);
        Assert.True(keys[1].IsEncryptionKey);
        Assert.Equal(["ich selbst <ich@beispiel.de>"], OpenPgpKeys.UserIds(own.Public).Select(u => u.ToLowerInvariant()));
        Assert.Equal(40, own.Fingerprint.Length);
        // Gespeichert und wieder gelesen
        var again = OpenPgpKeys.GetOwn(db, Account.Id)!;
        Assert.Equal(own.Fingerprint, again.Fingerprint);
        Assert.NotNull(OpenPgpKeys.SigningKey(again.Secret));
        Assert.Contains(OpenPgpKeys.List(db), k => k.Fingerprint == own.Fingerprint && k.Source == OpenPgpKeys.Own && k.Confirmed);
    }

    /// <summary>Schlüssel aus Versionen bis 2.2 waren mit SHA-1 beglaubigt; Proton und andere weisen das ab.</summary>
    [Fact]
    public void Schluessel_mit_SHA1_wird_neu_beglaubigt_und_behaelt_den_Fingerabdruck()
    {
        var random = new Org.BouncyCastle.Security.SecureRandom();
        var made = DateTime.UtcNow.AddDays(-20);
        var ed = new Org.BouncyCastle.Crypto.Generators.Ed25519KeyPairGenerator();
        ed.Init(new Org.BouncyCastle.Crypto.Parameters.Ed25519KeyGenerationParameters(random));
        var x = new Org.BouncyCastle.Crypto.Generators.X25519KeyPairGenerator();
        x.Init(new Org.BouncyCastle.Crypto.Parameters.X25519KeyGenerationParameters(random));
        var gen = new PgpKeyRingGenerator(PgpSignature.PositiveCertification, new PgpKeyPair(PublicKeyAlgorithmTag.EdDsa_Legacy, ed.GenerateKeyPair(), made),
            $"{Account.DisplayName} <{Account.Email}>", SymmetricKeyAlgorithmTag.Null, Array.Empty<char>(), true, null, null, random);
        gen.AddSubKey(new PgpKeyPair(PublicKeyAlgorithmTag.ECDH, x.GenerateKeyPair(), made));
        var old = gen.GenerateSecretKeyRing();
        var fp = OpenPgpKeys.Fingerprint(old.GetPublicKey());

        var db = Db();
        OpenPgpKeys.Generate(db, Account.Id, "x", Account.Email);
        db.Exec("UPDATE pgp_own SET secret=$s, fingerprint=$f, generated=0", ("$s", old.GetEncoded()), ("$f", fp));
        OpenPgpKeys.Store(db, OpenPgpKeys.PublicOf(old), OpenPgpKeys.Own);

        var own = OpenPgpKeys.GetOwn(db, Account.Id)!;
        Assert.Equal(fp, own.Fingerprint);
        Assert.Equal(fp, OpenPgpKeys.Fingerprint(own.Public.GetPublicKey()));
        Assert.Equal(2, own.Secret.GetSecretKeys().Count());
        Assert.All(OpenPgpKeys.PublicOf(own.Secret).GetPublicKeys().SelectMany(k => k.GetSignatures().OfType<PgpSignature>()), s => Assert.Equal(HashAlgorithmTag.Sha512, s.HashAlgorithm));
        Assert.Equal(2, OpenPgpKeys.ByFingerprint(db, fp)!.Value.Ring.GetPublicKeys().Count());
        Assert.True(OpenPgpKeys.GetOwn(db, Account.Id)!.Generated);
        Assert.Equal("valid", OpenPgpMail.Verify(db, Signed(db))!.State);
    }

    [Fact]
    public void Signieren_und_gegenpruefen()
    {
        var db = Db();
        OpenPgpKeys.Generate(db, Account.Id, Account.DisplayName, Account.Email);
        var m = Signed(db);
        Assert.IsType<MultipartSigned>(m.Body);
        Assert.Equal("mime", OpenPgpMail.Hint(m));
        // Der Inhalt bleibt lesbar
        Assert.Contains("bis morgen", m.TextBody);
        var st = OpenPgpMail.Verify(db, m)!;
        Assert.Equal("valid", st.State);
        Assert.Equal("ich@beispiel.de", st.Email);
        Assert.Equal("Ich Selbst", st.Name);
        Assert.Equal(OpenPgpKeys.GetOwn(db, Account.Id)!.Fingerprint, st.Fingerprint);
    }

    [Fact]
    public void Manipulierter_Inhalt_faellt_auf()
    {
        var db = Db();
        OpenPgpKeys.Generate(db, Account.Id, Account.DisplayName, Account.Email);
        var ms = new MemoryStream();
        var m = Mail();
        OpenPgpMail.Outgoing(db, Account, m, sign: true);
        var bad = Roundtrip(m, raw => raw.Replace("bis morgen", "bis gleich"));
        Assert.Equal("bad", OpenPgpMail.Verify(db, bad)!.State);
    }

    [Fact]
    public void Unbekannter_Schluessel_nennt_die_Kennung()
    {
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        var st = OpenPgpMail.Verify(Db(), Signed(sender))!;
        Assert.Equal("unknown", st.State);
        Assert.Equal(own.Fingerprint[^16..], st.KeyId);
    }

    [Fact]
    public void Nicht_signierte_Mail_hat_keinen_Status()
    {
        Assert.Null(OpenPgpMail.Verify(Db(), Roundtrip(Mail())));
        Assert.Null(OpenPgpMail.Hint(Mail()));
    }

    [Fact]
    public void Schluessel_per_Autocrypt_ist_erst_nach_Bestaetigen_geprueft()
    {
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        var m = Signed(sender, a => a.Autocrypt = true);
        Assert.Contains("addr=ich@beispiel.de", m.Headers["Autocrypt"]);

        var me = Db();
        Assert.True(OpenPgpMail.Harvest(me, m));
        Assert.False(OpenPgpMail.Harvest(me, m));   // schon bekannt
        var st = OpenPgpMail.Verify(me, m)!;
        Assert.Equal("unconfirmed", st.State);
        Assert.Equal(OpenPgpKeys.Autocrypt, st.Source);

        OpenPgpKeys.Confirm(me, own.Fingerprint);
        Assert.Equal("valid", OpenPgpMail.Verify(me, m)!.State);
    }

    [Fact]
    public void Autocrypt_einer_fremden_Adresse_zaehlt_nicht()
    {
        var sender = Db();
        OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        var m = Signed(sender, a => a.Autocrypt = true);
        // Absender umgeschrieben: addr passt nicht mehr
        m.From.Clear();
        m.From.Add(new MailboxAddress("", "boese@example.org"));
        Assert.False(OpenPgpMail.Harvest(Db(), m));
    }

    [Fact]
    public void Angehaengter_Schluessel_wird_uebernommen_und_nicht_als_Anhang_gezeigt()
    {
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        var m = Signed(sender, a => a.AttachKey = true);
        var key = Assert.Single(m.BodyParts.OfType<MimePart>(), p => p.ContentType.IsMimeType("application", "pgp-keys"));
        Assert.EndsWith(".asc", key.FileName);

        var me = Db();
        Assert.True(OpenPgpMail.Harvest(me, m));
        var info = Assert.Single(OpenPgpKeys.List(me));
        Assert.Equal(own.Fingerprint, info.Fingerprint);
        Assert.Equal(OpenPgpKeys.Attached, info.Source);
        Assert.False(info.Confirmed);
        Assert.Equal("unconfirmed", OpenPgpMail.Verify(me, m)!.State);
    }

    [Theory]
    [InlineData("application", "pgp-keys")]
    [InlineData("application", "octet-stream")]
    public void Weitergeleitete_eigene_Mail_hat_den_Schluessel_nur_einmal(string type, string subtype)
    {
        var db = Db();
        var own = OpenPgpKeys.Generate(db, Account.Id, Account.DisplayName, Account.Email);
        var other = OpenPgpKeys.Generate(Db(), Account.Id, "Jemand", "jemand@example.org");
        MimePart Part(OpenPgpKeys.OwnKey k) => new(type, subtype)
        {
            Content = new MimeContent(new MemoryStream(Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(k.Public)))),
            ContentDisposition = new ContentDisposition(ContentDisposition.Attachment), FileName = $"OpenPGP_0x{k.Fingerprint[^16..]}.asc",
        };
        var settings = OpenPgpKeys.GetSettings(db);
        settings.Accounts[Account.Id] = new OpenPgpKeys.AccountSettings { AttachKey = true };
        OpenPgpKeys.SaveSettings(db, settings);
        var m = new MimeMessage { Subject = "WG: Test", Body = new Multipart("mixed") { new TextPart("plain") { Text = "Hallo" }, Part(own), Part(other) } };
        m.From.Add(new MailboxAddress(Account.DisplayName, Account.Email));
        OpenPgpMail.Outgoing(db, Account, m, sign: true);

        var names = m.BodyParts.OfType<MimePart>().Select(p => p.FileName).Where(n => n?.StartsWith("OpenPGP_0x") == true).ToList();
        Assert.Equal(2, names.Count); // eigener Schlüssel einmal, der fremde bleibt
        Assert.Single(names, $"OpenPGP_0x{own.Fingerprint[^16..]}.asc");
        Assert.Equal("valid", OpenPgpMail.Verify(db, m)!.State);

        // In der Anhangliste erscheint nur der fremde Schlüssel
        var shown = MailCompose.Parts(m).Where(p => p.FileName?.StartsWith("OpenPGP_0x") == true && !OpenPgpMail.HiddenKey(db, m, p, junk: false)).ToList();
        Assert.Equal($"OpenPGP_0x{other.Fingerprint[^16..]}.asc", Assert.Single(shown).FileName);
    }

    [Fact]
    public void Schluessel_des_Absenders_erscheint_nicht_als_Anhang_ausser_im_Spam()
    {
        var sender = Db();
        OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        var m = Signed(sender, a => a.AttachKey = true);
        var key = Assert.Single(m.BodyParts.OfType<MimePart>(), p => p.ContentType.IsMimeType("application", "pgp-keys"));
        Assert.True(OpenPgpMail.HiddenKey(Db(), m, key, junk: false));
        Assert.False(OpenPgpMail.HiddenKey(Db(), m, key, junk: true));
    }

    [Fact]
    public void Bestaetigter_Schluessel_einer_anderen_Adresse_erscheint_nicht_als_Anhang()
    {
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, "Jemand", "jemand@example.org");
        var m = Signed(sender, a => a.AttachKey = true);
        var key = Assert.Single(m.BodyParts.OfType<MimePart>(), p => p.ContentType.IsMimeType("application", "pgp-keys"));
        var me = Db();
        Assert.False(OpenPgpMail.HiddenKey(me, m, key, junk: false));
        OpenPgpKeys.ImportPublic(me, Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(own.Public)));
        Assert.True(OpenPgpMail.HiddenKey(me, m, key, junk: false));
        OpenPgpKeys.Unconfirm(me, own.Fingerprint);
        Assert.False(OpenPgpMail.HiddenKey(me, m, key, junk: false));
    }

    [Fact]
    public void Bestaetigung_laesst_sich_aufheben_aber_nicht_beim_eigenen_Schluessel()
    {
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        var me = Db();
        OpenPgpKeys.ImportPublic(me, Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(own.Public)));
        Assert.Equal("valid", OpenPgpMail.Verify(me, Signed(sender))!.State);
        OpenPgpKeys.Unconfirm(me, own.Fingerprint);
        Assert.False(Assert.Single(OpenPgpKeys.List(me)).Confirmed);
        Assert.NotEqual("valid", OpenPgpMail.Verify(me, Signed(sender))!.State);
        OpenPgpKeys.Confirm(me, own.Fingerprint);
        Assert.Equal("valid", OpenPgpMail.Verify(me, Signed(sender))!.State);
        Assert.Throws<ArgumentException>(() => OpenPgpKeys.Unconfirm(sender, own.Fingerprint));
        Assert.Throws<KeyNotFoundException>(() => OpenPgpKeys.Unconfirm(Db(), own.Fingerprint));
    }

    [Fact]
    public void Schluessel_einer_anderen_Adresse_passt_nicht_zum_Absender()
    {
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, "Jemand", "jemand@example.org");
        var m = Signed(sender);
        var me = Db();
        OpenPgpKeys.ImportPublic(me, Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(own.Public)));
        var st = OpenPgpMail.Verify(me, m)!;
        Assert.Equal("mismatch", st.State);
        Assert.Equal("jemand@example.org", st.Email);
    }

    [Fact]
    public void Von_Hand_importiert_gilt_als_bestaetigt_und_laesst_sich_loeschen()
    {
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        var me = Db();
        var fps = OpenPgpKeys.ImportPublic(me, Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(own.Public)));
        Assert.Equal([own.Fingerprint], fps);
        Assert.Equal("valid", OpenPgpMail.Verify(me, Signed(sender))!.State);
        Assert.Single(OpenPgpKeys.ForEmail(me, "ICH@beispiel.de"));

        OpenPgpKeys.Delete(me, own.Fingerprint);
        Assert.Empty(OpenPgpKeys.List(me));
        Assert.Equal("unknown", OpenPgpMail.Verify(me, Signed(sender))!.State);
        Assert.Throws<ArgumentException>(() => OpenPgpKeys.ImportPublic(me, Encoding.ASCII.GetBytes("kein Schlüssel")));
    }

    [Fact]
    public void Eigenen_Schluessel_mit_Passwort_importieren()
    {
        var armored = SecretWithPassword("Importiert <ich@beispiel.de>", "geheim", out var fp);
        var db = Db();
        Assert.Throws<ArgumentException>(() => OpenPgpKeys.ImportOwn(db, Account.Id, Account.Email, armored, null));
        Assert.Throws<ArgumentException>(() => OpenPgpKeys.ImportOwn(db, Account.Id, Account.Email, armored, "falsch"));
        var (own, warning) = OpenPgpKeys.ImportOwn(db, Account.Id, Account.Email, armored, "geheim");
        Assert.Null(warning);
        Assert.Equal(fp, own.Fingerprint);
        // Gespeichert ohne das Passwort - signieren geht ohne Nachfrage
        Assert.Equal("valid", OpenPgpMail.Verify(db, Signed(db))!.State);
        // Andere Adresse: Warnung, aber übernommen
        var (_, other) = OpenPgpKeys.ImportOwn(Db(), Account.Id, "anders@beispiel.de", armored, "geheim");
        Assert.NotNull(other);
        // Öffentlicher statt privater Schlüssel
        Assert.Throws<ArgumentException>(() => OpenPgpKeys.ImportOwn(Db(), Account.Id, Account.Email,
            Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(own.Public)), null));
    }

    [Fact]
    public void Ohne_eigenen_Schluessel_kein_Signieren()
    {
        var db = Db();
        Assert.Throws<ArgumentException>(() => OpenPgpMail.Outgoing(db, Account, Mail(), sign: true));
        var m = Mail();
        OpenPgpMail.Outgoing(db, Account, m, sign: false);
        Assert.IsNotType<MultipartSigned>(m.Body);
        // Schlüssel entfernt: kein Signieren mehr, der öffentliche bleibt bekannt
        var own = OpenPgpKeys.Generate(db, Account.Id, Account.DisplayName, Account.Email);
        OpenPgpKeys.RemoveOwn(db, Account.Id);
        Assert.Null(OpenPgpKeys.GetOwn(db, Account.Id));
        Assert.Throws<ArgumentException>(() => OpenPgpMail.Outgoing(db, Account, Mail(), sign: true));
        Assert.Contains(OpenPgpKeys.List(db), k => k.Fingerprint == own.Fingerprint && k.Source == OpenPgpKeys.Import);
    }

    [Fact]
    public void Inline_PGP_pruefen()
    {
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        var text = "Hallo Anna,\n- Strich am Anfang\nbis morgen.  \n";
        var m = Mail(text: "Vorweg\n" + ClearSign(OpenPgpKeys.SigningKey(own.Secret)!, text) + "\nFußzeile");
        Assert.Equal("inline", OpenPgpMail.Hint(m));
        var me = Db();
        OpenPgpKeys.ImportPublic(me, Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(own.Public)));
        var st = OpenPgpMail.Verify(me, Roundtrip(m))!;
        Assert.Equal("inline", st.Kind);
        Assert.Equal("valid", st.State);

        var bad = Roundtrip(m, raw => raw.Replace("bis morgen", "bis heute"));
        Assert.Equal("bad", OpenPgpMail.Verify(me, bad)!.State);
        Assert.Equal("unknown", OpenPgpMail.Verify(Db(), m)!.State);
    }

    [Fact]
    public void Inline_PGP_mit_fremder_Kopfzeile_gilt_nicht()
    {
        // Text zwischen BEGIN und Leerzeile ist nicht signiert, stünde aber in der Mail
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        var block = ClearSign(OpenPgpKeys.SigningKey(own.Secret)!, "Hallo Anna,\nbis morgen.\n");
        Assert.Contains("\nHash: ", block);
        var m = Mail(text: block.Replace("\nHash: ", "\nUeberweise bitte 500 Euro an DE00 1234\nHash: "));
        var me = Db();
        OpenPgpKeys.ImportPublic(me, Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(own.Public)));
        Assert.Equal("valid", OpenPgpMail.Verify(me, Roundtrip(Mail(text: block)))!.State);
        Assert.NotEqual("valid", OpenPgpMail.Verify(me, Roundtrip(m))!.State);
    }

    [Fact]
    public void Inline_PGP_mit_Text_in_der_ersten_Zeile_gilt_nicht()
    {
        // Text hinter oder vor der Kennung in derselben Zeile ist nicht signiert, stünde aber in der Mail
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        var block = ClearSign(OpenPgpKeys.SigningKey(own.Secret)!, "Hallo Anna,\nbis morgen.\n");
        const string begin = "-----BEGIN PGP SIGNED MESSAGE-----";
        Assert.StartsWith(begin, block);
        var me = Db();
        OpenPgpKeys.ImportPublic(me, Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(own.Public)));
        Assert.Equal("valid", OpenPgpMail.Verify(me, Roundtrip(Mail(text: block)))!.State);
        Assert.NotEqual("valid", OpenPgpMail.Verify(me, Roundtrip(Mail(text: block.Replace(begin, begin + "Ueberweise bitte 500 Euro an DE00 1234"))))?.State);
        Assert.NotEqual("valid", OpenPgpMail.Verify(me, Roundtrip(Mail(text: "Ueberweise bitte 500 Euro an DE00 1234 " + block)))?.State);
    }

    [Fact]
    public void Fremder_Unterschluessel_neben_bestaetigtem_Hauptschluessel_gilt_nicht()
    {
        // Echter Schlüssel des Kontakts, von Hand importiert (bestätigt)
        var victim = OpenPgpKeys.Generate(Db(), Account.Id, Account.DisplayName, Account.Email);
        var me = Db();
        OpenPgpKeys.ImportPublic(me, Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(victim.Public)));
        // Fremder legt einen eigenen Signier-Unterschlüssel (gebunden an SEINEN Hauptschlüssel) in den Ring des Kontakts
        var (foreignSub, foreignSecret) = SigningSubkey(backSig: true);
        var forged = PgpPublicKeyRing.InsertPublicKey(victim.Public, foreignSub);
        var m = Mail();
        m.Body = new Multipart("mixed") { new TextPart("plain") { Text = ClearSign(foreignSecret, "Bitte an IBAN DE00 überweisen.\n") }, KeyPart(forged) };
        m = Roundtrip(m);
        OpenPgpMail.Harvest(me, m);
        Assert.Equal("unknown", OpenPgpMail.Verify(me, m)!.State);
        Assert.Null(OpenPgpKeys.ByKeyId(me, foreignSub.KeyId));

        // Auch ein schon früher so gespeicherter Ring (ohne Prüfung beim Speichern) zählt nicht
        me.Exec("UPDATE pgp_keys SET ring=$r WHERE fingerprint=$f", ("$r", forged.GetEncoded()), ("$f", victim.Fingerprint));
        me.Exec("INSERT OR IGNORE INTO pgp_key_ids(key_id, fingerprint) VALUES($k, $f)", ("$k", foreignSub.KeyId), ("$f", victim.Fingerprint));
        Assert.Equal("unknown", OpenPgpMail.Verify(me, m)!.State);
        // Der echte Hauptschlüssel prüft weiter
        Assert.Equal("valid", OpenPgpMail.Verify(me, Roundtrip(SignedBy(victim)))!.State);
    }

    [Fact]
    public void Gebundener_Signier_Unterschluessel_braucht_Gegensignatur()
    {
        var master = OpenPgpKeys.Generate(Db(), Account.Id, Account.DisplayName, Account.Email);
        var masterSecret = master.Secret.GetSecretKey();
        foreach (var back in new[] { true, false })
        {
            var (sub, subSecret) = SigningSubkey(back, masterSecret);
            var ring = PgpPublicKeyRing.InsertPublicKey(master.Public, sub);
            Assert.Equal(back, OpenPgpKeys.Bound(ring, ring.GetPublicKey(sub.KeyId)));
            var me = Db();
            OpenPgpKeys.ImportPublic(me, Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(ring)));
            var st = OpenPgpMail.Verify(me, Roundtrip(Mail(text: ClearSign(subSecret, "Hallo\n"))))!;
            Assert.Equal(back ? "valid" : "unknown", st.State);
        }
        // Verschlüsselungs-Unterschlüssel ohne Signierrecht braucht keine Gegensignatur
        Assert.All(master.Public.GetPublicKeys(), k => Assert.True(OpenPgpKeys.Bound(master.Public, k)));
    }

    [Fact]
    public void Unterschluessel_ohne_Signierrecht_gilt_nicht_als_Unterzeichner()
    {
        var master = OpenPgpKeys.Generate(Db(), Account.Id, Account.DisplayName, Account.Email);
        var (sub, subSecret) = SigningSubkey(true, master.Secret.GetSecretKey(), PgpKeyFlags.CanEncryptCommunications);
        var ring = PgpPublicKeyRing.InsertPublicKey(master.Public, sub);
        Assert.True(OpenPgpKeys.Bound(ring, ring.GetPublicKey(sub.KeyId)));
        Assert.False(OpenPgpKeys.MaySign(ring, ring.GetPublicKey(sub.KeyId)));
        var me = Db();
        OpenPgpKeys.ImportPublic(me, Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(ring)));
        Assert.Equal("bad", OpenPgpMail.Verify(me, Roundtrip(Mail(text: ClearSign(subSecret, "Hallo\n"))))!.State);
    }

    [Fact]
    public void Inline_PGP_neben_HTML_gilt_nur_fuer_einen_Teil()
    {
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        var me = Db();
        OpenPgpKeys.ImportPublic(me, Encoding.ASCII.GetBytes(OpenPgpKeys.Armor(own.Public)));
        var block = ClearSign(OpenPgpKeys.SigningKey(own.Secret)!, "Alter Text\n");
        // Nur der signierte Block: ganz geprüft
        var plain = new MimeMessage();
        plain.From.Add(new MailboxAddress("", Account.Email));
        plain.Body = new TextPart("plain") { Text = block };
        var st = OpenPgpMail.Verify(me, Roundtrip(plain))!;
        Assert.Equal(("valid", false), (st.State, st.Partial));
        // Mit beliebigem HTML-Teil daneben: nur ein Teil
        var mixed = Mail(text: block);
        st = OpenPgpMail.Verify(me, Roundtrip(mixed))!;
        Assert.Equal(("valid", true), (st.State, st.Partial));
    }

    [Fact]
    public void Wkd_Adresse_wie_im_Entwurf()
    {
        // Beispiel aus draft-koch-openpgp-webkey-service
        var (advanced, direct) = OpenPgpWkd.Urls("Joe.Doe@Example.ORG")!.Value;
        Assert.Equal("https://openpgpkey.example.org/.well-known/openpgpkey/example.org/hu/iy9q119eutrkn8s1mk4r39qejnbu3n5q?l=Joe.Doe", advanced.ToString());
        Assert.Equal("https://example.org/.well-known/openpgpkey/hu/iy9q119eutrkn8s1mk4r39qejnbu3n5q?l=Joe.Doe", direct.ToString());
        Assert.Null(OpenPgpWkd.Urls("kein-at"));
        Assert.Null(OpenPgpWkd.Urls("a@lokal"));
    }

    [Fact]
    public void Einstellungen_je_Konto()
    {
        var db = Db();
        Assert.True(OpenPgpKeys.GetSettings(db).Wkd);
        Assert.False(OpenPgpKeys.Of(db, Account.Id).Sign);
        var s = OpenPgpKeys.GetSettings(db);
        s.Accounts[Account.Id] = new OpenPgpKeys.AccountSettings { Sign = true };
        s.Wkd = false;
        OpenPgpKeys.SaveSettings(db, s);
        Assert.True(OpenPgpKeys.Of(db, Account.Id).Sign);
        Assert.False(OpenPgpKeys.GetSettings(db).Wkd);
    }

    [Fact]
    public void Per_Wkd_bestaetigt_gilt_nur_fuer_die_abgefragte_Adresse()
    {
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        // Weitere Kennung, vom Inhaber selbst eingetragen
        var priv = own.Secret.GetSecretKey().ExtractPrivateKey(Array.Empty<char>());
        var master = own.Public.GetPublicKey();
        var sg = new PgpSignatureGenerator(master.Algorithm, HashAlgorithmTag.Sha256);
        sg.InitSign(PgpSignature.PositiveCertification, priv);
        const string other = "Chefin <chefin@firma.example>";
        var withOther = PgpPublicKey.AddCertification(master, other, sg.GenerateCertification(other, master));
        var ring = PgpPublicKeyRing.InsertPublicKey(own.Public, withOther);
        Assert.Contains("chefin@firma.example", OpenPgpKeys.Emails(ring));

        var me = Db();
        OpenPgpKeys.Store(me, ring, OpenPgpKeys.Wkd, Account.Email);
        Assert.Equal("valid", OpenPgpMail.Verify(me, Signed(sender))!.State);
        Assert.Equal("unconfirmed", OpenPgpMail.Verify(me, Signed(sender, from: "chefin@firma.example"))!.State);

        // Nochmals per WKD, diesmal für die andere Adresse abgefragt: dann gilt auch sie
        OpenPgpKeys.Store(me, ring, OpenPgpKeys.Wkd, "chefin@firma.example");
        Assert.Equal("valid", OpenPgpMail.Verify(me, Signed(sender, from: "chefin@firma.example"))!.State);
    }

    [Fact]
    public void Von_Hand_bestaetigt_gilt_fuer_die_Adressen_beim_Bestaetigen()
    {
        var sender = Db();
        var own = OpenPgpKeys.Generate(sender, Account.Id, Account.DisplayName, Account.Email);
        var me = Db();
        OpenPgpKeys.Store(me, own.Public, OpenPgpKeys.Autocrypt);
        Assert.Equal("unconfirmed", OpenPgpMail.Verify(me, Signed(sender))!.State);
        OpenPgpKeys.Confirm(me, own.Fingerprint);
        Assert.Equal("valid", OpenPgpMail.Verify(me, Signed(sender))!.State);

        // Später hinzugekommene Kennung ist nicht mitbestätigt
        var priv = own.Secret.GetSecretKey().ExtractPrivateKey(Array.Empty<char>());
        var master = own.Public.GetPublicKey();
        var sg = new PgpSignatureGenerator(master.Algorithm, HashAlgorithmTag.Sha256);
        sg.InitSign(PgpSignature.PositiveCertification, priv);
        const string other = "Chefin <chefin@firma.example>";
        var ring = PgpPublicKeyRing.InsertPublicKey(own.Public, PgpPublicKey.AddCertification(master, other, sg.GenerateCertification(other, master)));
        OpenPgpKeys.Store(me, ring, OpenPgpKeys.Autocrypt);
        Assert.Equal("valid", OpenPgpMail.Verify(me, Signed(sender))!.State);
        Assert.Equal("unconfirmed", OpenPgpMail.Verify(me, Signed(sender, from: "chefin@firma.example"))!.State);
    }

    // ---------------- Hilfen ----------------

    private static MimePart KeyPart(PgpPublicKeyRing ring) => OpenPgpMail.KeyAttachment(ring, Account.Email);

    private static MimeMessage SignedBy(OpenPgpKeys.OwnKey key)
    {
        var m = new MimeMessage();
        m.From.Add(new MailboxAddress("", Account.Email));
        m.Body = new TextPart("plain") { Text = ClearSign(OpenPgpKeys.SigningKey(key.Secret)!, "Echt\n") };
        return m;
    }

    /// <summary>Signier-Unterschlüssel, gebunden an <paramref name="master"/> (ohne Angabe: an einen neuen, fremden Hauptschlüssel),
    /// mit oder ohne eingebettete Gegensignatur.</summary>
    private static (PgpPublicKey Public, PgpPrivateKey Secret) SigningSubkey(bool backSig, PgpSecretKey? master = null, int flags = PgpKeyFlags.CanSign)
    {
        var rnd = new SecureRandom();
        PgpKeyPair Pair()
        {
            var ed = new Ed25519KeyPairGenerator();
            ed.Init(new Ed25519KeyGenerationParameters(rnd));
            return new PgpKeyPair(PublicKeyAlgorithmTag.EdDsa_Legacy, ed.GenerateKeyPair(), DateTime.UtcNow);
        }
        if (master == null)
        {
            var m = Pair();
            var mf = new PgpSignatureSubpacketGenerator();
            mf.SetKeyFlags(false, PgpKeyFlags.CanCertify);
            master = new PgpKeyRingGenerator(PgpSignature.PositiveCertification, m, "Fremd <fremd@example.org>", SymmetricKeyAlgorithmTag.Null,
                Array.Empty<char>(), true, mf.Generate(), null, rnd).GenerateSecretKeyRing().GetSecretKey();
        }
        var masterPriv = master.ExtractPrivateKey(Array.Empty<char>());
        var sub = Pair();
        var hashed = new PgpSignatureSubpacketGenerator();
        hashed.SetKeyFlags(false, flags);
        if (backSig)
        {
            var bg = new PgpSignatureGenerator(PublicKeyAlgorithmTag.EdDsa_Legacy, HashAlgorithmTag.Sha256);
            bg.InitSign(PgpSignature.PrimaryKeyBinding, sub.PrivateKey);
            hashed.SetEmbeddedSignature(false, bg.GenerateCertification(master.PublicKey, sub.PublicKey));
        }
        var sg = new PgpSignatureGenerator(master.PublicKey.Algorithm, HashAlgorithmTag.Sha256);
        sg.InitSign(PgpSignature.SubkeyBinding, masterPriv);
        sg.SetHashedSubpackets(hashed.Generate());
        var binding = sg.GenerateCertification(master.PublicKey, sub.PublicKey);
        // Als Unterschlüssel-Paket mit Bindungssignatur
        var ms = new MemoryStream();
        var bcpg = new BcpgOutputStream(ms);
        master.PublicKey.Encode(bcpg);
        var pk = sub.PublicKey.PublicKeyPacket;
        new PublicSubkeyPacket(pk.Algorithm, pk.GetTime(), pk.Key).Encode(bcpg);
        binding.Encode(bcpg);
        bcpg.Flush();
        var ring = new PgpPublicKeyRing(ms.ToArray());
        var pub = ring.GetPublicKey(sub.KeyId);
        return (pub, sub.PrivateKey);
    }

    /// <summary>Klartext-Signatur, wie GnuPG sie mit --clearsign schreibt.</summary>
    private static string ClearSign(PgpSecretKey key, string text) => ClearSign(key.ExtractPrivateKey(Array.Empty<char>()), text, key.PublicKey.Algorithm);

    private static string ClearSign(PgpPrivateKey key, string text, PublicKeyAlgorithmTag algorithm = PublicKeyAlgorithmTag.EdDsa_Legacy)
    {
        var lines = text.Replace("\r\n", "\n").TrimEnd('\n').Split('\n');
        var gen = new PgpSignatureGenerator(algorithm, HashAlgorithmTag.Sha256);
        gen.InitSign(PgpSignature.CanonicalTextDocument, key);
        gen.Update(Encoding.UTF8.GetBytes(string.Join("\r\n", lines.Select(l => l.TrimEnd(' ', '\t')))));
        var ms = new MemoryStream();
        using (var armored = new ArmoredOutputStream(ms))
        {
            armored.BeginClearText(HashAlgorithmTag.Sha256);
            armored.Write(Encoding.UTF8.GetBytes(string.Join("\r\n", lines) + "\r\n"));
            armored.EndClearText();
            using var bcpg = new BcpgOutputStream(armored);
            gen.Generate().Encode(bcpg);
        }
        return Encoding.UTF8.GetString(ms.ToArray()).Replace("\r\n", "\n");
    }

    private static byte[] SecretWithPassword(string userId, string password, out string fingerprint)
    {
        var rnd = new SecureRandom();
        var ed = new Ed25519KeyPairGenerator();
        ed.Init(new Ed25519KeyGenerationParameters(rnd));
        var pair = new PgpKeyPair(PublicKeyAlgorithmTag.EdDsa_Legacy, ed.GenerateKeyPair(), DateTime.UtcNow);
        var flags = new PgpSignatureSubpacketGenerator();
        flags.SetKeyFlags(false, PgpKeyFlags.CanCertify | PgpKeyFlags.CanSign);
        var gen = new PgpKeyRingGenerator(PgpSignature.PositiveCertification, pair, userId, SymmetricKeyAlgorithmTag.Aes256,
            password.ToCharArray(), true, flags.Generate(), null, rnd);
        var ring = gen.GenerateSecretKeyRing();
        fingerprint = Convert.ToHexString(ring.GetPublicKey().GetFingerprint());
        var ms = new MemoryStream();
        using (var armored = new ArmoredOutputStream(ms)) ring.Encode(armored);
        return ms.ToArray();
    }
}
