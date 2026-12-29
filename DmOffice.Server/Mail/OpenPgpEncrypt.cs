using DmOffice.Core;
using MimeKit;
using Org.BouncyCastle.Bcpg;
using Org.BouncyCastle.Bcpg.OpenPgp;
using Org.BouncyCastle.Security;

namespace DmOffice.Mail;

/// <summary>
/// Mails verschlüsselt senden (Kennung pgpencrypt, docs/openpgp-konzept.md): PGP/MIME an alle Empfänger und an den eigenen
/// Schlüssel, die Signatur im verschlüsselten Teil. Fehlt ein Schlüssel, geht die Mail nicht raus - nie ersatzweise unverschlüsselt.
/// </summary>
public static class OpenPgpEncrypt
{
    /// <summary>State: confirmed, unconfirmed (Schlüssel kam nur per Mail) oder missing.
    /// Several: Für die Adresse sind mehrere unbestätigte Schlüssel bekannt, verwendet wird der zuerst bekannte.</summary>
    public sealed record Recipient(string Email, string State, string? Fingerprint = null, bool Several = false);

    public static bool On => Features.On(Features.Pgp) && Features.On(Features.PgpDecrypt) && Features.On(Features.PgpEncrypt);

    /// <summary>Schlüssel, mit dem sich an diesen Ring verschlüsseln lässt: gebunden, gültig und dafür vorgesehen, der neueste zuerst.</summary>
    internal static PgpPublicKey? KeyOf(PgpPublicKeyRing ring)
    {
        var master = ring.GetPublicKey();
        if (master.HasRevocation() || OpenPgpKeys.Expired(master)) return null;
        return ring.GetPublicKeys().Where(k => k.IsEncryptionKey && !k.HasRevocation() && !OpenPgpKeys.Expired(k) && OpenPgpKeys.Bound(ring, k) && Meant(k))
            .OrderBy(k => k.IsMasterKey).ThenByDescending(k => k.CreationTime).FirstOrDefault();
    }

    /// <summary>Laut Kennzeichen zum Verschlüsseln gedacht; ohne Kennzeichen (alte Schlüssel) zählt das Verfahren.</summary>
    private static bool Meant(PgpPublicKey k)
    {
        var flags = k.GetSignatures().OfType<PgpSignature>().Where(s => s.HasSubpackets).Select(s => s.GetHashedSubPackets().GetKeyFlags()).Where(f => f != 0).ToList();
        return flags.Count == 0 || flags.Any(f => (f & (PgpKeyFlags.CanEncryptCommunications | PgpKeyFlags.CanEncryptStorage)) != 0);
    }

    private static (PgpPublicKey Key, bool Confirmed, string Fingerprint, bool Several)? Find(UserDb db, string email)
    {
        var address = email.Trim().ToLowerInvariant();
        (PgpPublicKey Key, string Fingerprint)? first = null;
        var unconfirmed = 0;
        // Unbestätigt gilt der zuerst bekannte: Ein später per Mail eingesammelter Schlüssel (Autocrypt, Anhang) verdrängt ihn nie
        foreach (var info in OpenPgpKeys.ForEmail(db, address).OrderBy(i => i.Added).ThenBy(i => i.Fingerprint, StringComparer.Ordinal))
        {
            if (OpenPgpKeys.ByFingerprint(db, info.Fingerprint) is not { } k || KeyOf(k.Ring) is not { } key) continue;
            // Ein bestätigter Schlüssel dieser Adresse geht immer vor
            if (k.Confirmed && k.ConfirmedEmails.Contains(address)) return (key, true, info.Fingerprint, false);
            first ??= (key, info.Fingerprint);
            unconfirmed++;
        }
        if (first is not { } f) return null;
        return (f.Key, false, f.Fingerprint, unconfirmed > 1);
    }

    public static Recipient Check(UserDb db, string email) =>
        Find(db, email) is { } k ? new Recipient(email, k.Confirmed ? "confirmed" : "unconfirmed", k.Fingerprint, k.Several) : new Recipient(email, "missing");

    /// <summary>Inhalt der Mail an alle Empfänger verschlüsseln. Fehlt ein Schlüssel oder gibt es Bcc-Empfänger: ArgumentException.</summary>
    internal static void Message(UserDb db, PgpSecretKeyRing own, MimeMessage m, PgpSecretKey? signer)
    {
        // Jeder Empfänger sieht, für welche Schlüssel die Mail verschlüsselt ist - Bcc wäre damit verraten
        if (m.Bcc.Mailboxes.Any()) throw new ArgumentException("Eine verschlüsselte E-Mail kann keine Bcc-Empfänger haben, weil die anderen Empfänger sie erkennen könnten.");
        var keys = new List<PgpPublicKey> { OwnKey(own) };
        var missing = new List<string>();
        foreach (var address in m.To.Mailboxes.Concat(m.Cc.Mailboxes).Select(a => a.Address.Trim().ToLowerInvariant()).Distinct())
            if (Find(db, address) is { } k) keys.Add(k.Key); else missing.Add(address);
        if (missing.Count > 0) throw new ArgumentException($"Die E-Mail wurde nicht gesendet. Zum Verschlüsseln fehlt ein gültiger Schlüssel für: {string.Join(", ", missing)}");
        m.Body = Entity(m.Body!, keys, signer);
    }

    /// <summary>Entwurf nur für den eigenen Schlüssel verschlüsseln: Er liegt beim Mailanbieter und kann entschlüsselte Zitate enthalten.</summary>
    internal static void Draft(UserDb db, MailAccount account, MimeMessage m)
    {
        var own = OpenPgpKeys.GetOwn(db, account.Id) ?? throw new ArgumentException(NoKey);
        m.Body = Entity(m.Body!, [OwnKey(own.Secret)], null);
    }

    internal const string NoKey = "Für dieses Konto gibt es keinen OpenPGP-Schlüssel (Einstellungen → E-Mail → OpenPGP).";

    private static PgpPublicKey OwnKey(PgpSecretKeyRing own) =>
        KeyOf(OpenPgpKeys.PublicOf(own)) ?? throw new ArgumentException("Der OpenPGP-Schlüssel dieses Kontos kann nicht verschlüsseln.");

    private static Multipart Entity(MimeEntity body, List<PgpPublicKey> keys, PgpSecretKey? signer)
    {
        using var plain = new MemoryStream();
        var format = FormatOptions.Default.Clone();
        format.NewLineFormat = NewLineFormat.Dos;
        body.WriteTo(format, plain);
        var result = new Multipart("encrypted");
        result.ContentType.Parameters["protocol"] = "application/pgp-encrypted";
        result.Add(new MimePart("application", "pgp-encrypted")
        {
            Content = new MimeContent(new MemoryStream("Version: 1\r\n"u8.ToArray())), ContentTransferEncoding = ContentEncoding.SevenBit,
        });
        result.Add(new MimePart("application", "octet-stream")
        {
            Content = new MimeContent(new MemoryStream(Encrypt(plain.ToArray(), keys, signer))), ContentTransferEncoding = ContentEncoding.SevenBit,
            ContentDisposition = new ContentDisposition(ContentDisposition.Inline) { FileName = "encrypted.asc" },
        });
        return result;
    }

    private static byte[] Encrypt(byte[] plain, List<PgpPublicKey> keys, PgpSecretKey? signer)
    {
        using var ms = new MemoryStream();
        using (var armored = new ArmoredOutputStream(ms, new Dictionary<string, string>()))
        {
            var gen = new PgpEncryptedDataGenerator(SymmetricKeyAlgorithmTag.Aes256, true, new SecureRandom());
            foreach (var k in keys.DistinctBy(k => k.KeyId)) gen.AddMethod(k);
            using var target = gen.Open(armored, new byte[1 << 16]);
            PgpSignatureGenerator? sig = null;
            if (signer != null)
            {
                sig = new PgpSignatureGenerator(signer.PublicKey.Algorithm, HashAlgorithmTag.Sha512);
                sig.InitSign(PgpSignature.BinaryDocument, signer.ExtractPrivateKey([]));
                sig.GenerateOnePassVersion(false).Encode(target);
                sig.Update(plain);
            }
            using (var literal = new PgpLiteralDataGenerator().Open(target, PgpLiteralData.Binary, "", plain.Length, DateTime.UtcNow)) literal.Write(plain);
            sig?.Generate().Encode(target);
        }
        return ms.ToArray();
    }
}
