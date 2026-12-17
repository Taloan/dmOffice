using System.Runtime.CompilerServices;
using System.Text;
using DmOffice.Core;
using MimeKit;
using Org.BouncyCastle.Bcpg.OpenPgp;

namespace DmOffice.Mail;

/// <summary>
/// Empfangene verschlüsselte Mails lesen (Kennung pgpdecrypt, docs/openpgp-konzept.md): PGP/MIME („multipart/encrypted“) und
/// Inline („BEGIN PGP MESSAGE“). Entschlüsselt wird nur zum Anzeigen und wenn der Benutzer den Inhalt weiterverwendet. In der
/// Datenbank, im Suchindex, im Quelltext und für die KI bleibt die Mail verschlüsselt.
/// </summary>
public static class OpenPgpDecrypt
{
    /// <summary>State: ok, nokey (kein passender privater Schlüssel), error (beschädigt oder ohne Schutz gegen Veränderung).</summary>
    internal sealed record Result(string State, bool Inline, bool Partial, byte[] Data, List<PgpSignature> Signatures);

    private static readonly ConditionalWeakTable<MimeMessage, Result> Done = new();

    /// <summary>Höchstens so viel Klartext je Mail: eine kleine Mail kann sich beim Auspacken stark vergrößern.</summary>
    private const int MaxPlain = 200 * 1024 * 1024;

    private const string Begin = "-----BEGIN PGP MESSAGE-----", End = "-----END PGP MESSAGE-----";

    /// <summary>Ergebnis zu einer Mail, die durch <see cref="Open"/> ging; null: war nicht verschlüsselt.</summary>
    internal static Result? Of(MimeMessage m) => Done.TryGetValue(m, out var r) ? r : null;

    internal static bool IsEncrypted(MimeMessage m) => Root(m) != null || Block(m) != null;

    /// <summary>Nur die ganze Mail, nie ein Teil neben anderem Inhalt: Umgebendes HTML könnte den Klartext nach außen tragen.</summary>
    private static Multipart? Root(MimeMessage m) =>
        m.Body is Multipart mp && mp.ContentType.IsMimeType("multipart", "encrypted")
        && (mp.ContentType.Parameters["protocol"] ?? "").Trim().Equals("application/pgp-encrypted", StringComparison.OrdinalIgnoreCase) ? mp : null;

    private static (string Before, string Armored, string After)? Block(MimeMessage m)
    {
        if (m.TextBody is not { } text) return null;
        var start = text.IndexOf(Begin, StringComparison.Ordinal);
        if (start < 0) return null;
        // Nur am Zeilenanfang: in einer Antwort zitiert („> -----BEGIN …“) ist es keine verschlüsselte Mail
        if (start > 0 && text[start - 1] != '\n') return null;
        var end = text.IndexOf(End, start, StringComparison.Ordinal);
        if (end < 0) return null;
        end += End.Length;
        return (text[..start], text[start..end], text[end..]);
    }

    /// <summary>Verschlüsselte Mail entschlüsseln: Der Inhalt der Mail wird durch den Klartext ersetzt. Geht es nicht, bleibt sie,
    /// wie sie ist (Ergebnis über <see cref="Of"/>).</summary>
    public static MimeMessage Open(UserDb db, MimeMessage m)
    {
        if (!Features.On(Features.Pgp) || !Features.On(Features.PgpDecrypt) || Of(m) != null) return m;
        if (Root(m) is { } root)
        {
            var part = root.OfType<MimePart>().FirstOrDefault(p => p.ContentType.IsMimeType("application", "octet-stream")) ?? (root.Count > 1 ? root[1] as MimePart : null);
            var r = part == null ? Failed("error", false) : Decrypt(db, MailCompose.Decode(part), false);
            if (r.State == "ok")
                try
                {
                    var body = MimeEntity.Load(new MemoryStream(r.Data));
                    // Geschützter Betreff: außen steht nur ein Platzhalter, der echte im verschlüsselten Teil
                    if (body.ContentType.Parameters["protected-headers"] != null && body.Headers[HeaderId.Subject] is { Length: > 0 } subject) m.Subject = subject;
                    m.Body = body;
                }
                catch (FormatException) { r = Failed("error", false); }
            Done.AddOrUpdate(m, r);
        }
        else if (Block(m) is { } block)
        {
            var r = Decrypt(db, Encoding.ASCII.GetBytes(block.Armored), true);
            if (r.State == "ok")
            {
                var outside = block.Before.Trim().Length > 0 || block.After.Trim().Length > 0;
                // Nur als Text und ohne den HTML-Teil der Mail
                var text = new TextPart("plain") { Text = block.Before + Text(r.Data) + block.After };
                var files = m.Attachments.ToList();
                if (files.Count == 0) m.Body = text;
                else
                {
                    var mixed = new Multipart("mixed") { text };
                    foreach (var f in files) mixed.Add(f is MimePart p ? File(db, p) : f);
                    m.Body = mixed;
                }
                r = r with { Partial = outside || files.Count > 0 };
            }
            Done.AddOrUpdate(m, r);
        }
        return m;
    }

    /// <summary>Bei Inline-PGP ist jeder Anhang einzeln verschlüsselt („Rechnung.pdf.pgp“).</summary>
    private static MimePart File(UserDb db, MimePart p)
    {
        var name = p.FileName ?? "";
        if (!name.EndsWith(".pgp", StringComparison.OrdinalIgnoreCase) && !name.EndsWith(".gpg", StringComparison.OrdinalIgnoreCase)) return p;
        var r = Decrypt(db, MailCompose.Decode(p), true);
        if (r.State != "ok") return p;
        var plain = name[..^4];
        return new MimePart(ContentType.Parse(MimeTypes.GetMimeType(plain)))
        {
            Content = new MimeContent(new MemoryStream(r.Data)), ContentDisposition = new ContentDisposition(ContentDisposition.Attachment),
            ContentTransferEncoding = ContentEncoding.Base64, FileName = plain,
        };
    }

    private static string Text(byte[] data)
    {
        try { return new UTF8Encoding(false, true).GetString(data); }
        catch (DecoderFallbackException) { return Encoding.Latin1.GetString(data); }
    }

    private static Result Failed(string state, bool inline) => new(state, inline, false, [], []);

    private static Result Decrypt(UserDb db, byte[] data, bool inline)
    {
        try
        {
            using var input = PgpUtilities.GetDecoderStream(new MemoryStream(data));
            var factory = new PgpObjectFactory(input);
            PgpObject? o;
            while ((o = factory.NextPgpObject()) is not null and not PgpEncryptedDataList) { }
            if (o is not PgpEncryptedDataList list) return Failed("error", inline);
            var secrets = OpenPgpKeys.Secrets(db);
            foreach (var enc in list.GetEncryptedDataObjects().OfType<PgpPublicKeyEncryptedData>())
            {
                // Kennung 0: Der Absender nennt den Empfänger nicht, dann alle eigenen Schlüssel versuchen
                var keys = secrets.SelectMany(s => s.GetSecretKeys()).Where(k => !k.IsPrivateKeyEmpty && k.PublicKey.IsEncryptionKey && (enc.KeyId == 0 || k.KeyId == enc.KeyId)).ToList();
                foreach (var key in keys)
                {
                    Stream clear;
                    try { clear = enc.GetDataStream(key.ExtractPrivateKey([])); }
                    catch (Exception e) when (enc.KeyId == 0 && Broken(e)) { continue; }
                    // Ohne Prüfsumme ließe sich der Inhalt unterwegs unbemerkt verändern (EFAIL): nicht anzeigen
                    if (!enc.IsIntegrityProtected()) return Failed("error", inline);
                    var (plain, sigs) = Read(new PgpObjectFactory(clear), 0);
                    if (plain == null) return Failed("error", inline);
                    // Rest lesen, erst dann steht die Prüfsumme fest
                    clear.CopyTo(Stream.Null);
                    return enc.Verify() ? new Result("ok", inline, false, plain, sigs) : Failed("error", inline);
                }
            }
            return Failed("nokey", inline);
        }
        catch (Exception e) when (Broken(e)) { return Failed("error", inline); }
    }

    private static bool Broken(Exception e) => e is PgpException or IOException or ArgumentException or InvalidOperationException or FormatException
        or InvalidCastException or NotSupportedException or IndexOutOfRangeException or Org.BouncyCastle.Crypto.CryptoException or Org.BouncyCastle.Security.GeneralSecurityException;

    private static (byte[]? Plain, List<PgpSignature> Signatures) Read(PgpObjectFactory factory, int depth)
    {
        byte[]? plain = null;
        var sigs = new List<PgpSignature>();
        while (factory.NextPgpObject() is { } o)
            switch (o)
            {
                case PgpCompressedData packed when depth < 4 && plain == null:
                    var inner = Read(new PgpObjectFactory(packed.GetDataStream()), depth + 1);
                    plain = inner.Plain;
                    sigs.AddRange(inner.Signatures);
                    break;
                case PgpLiteralData literal when plain == null: plain = ReadAll(literal.GetInputStream()); break;
                case PgpSignatureList l: for (var i = 0; i < l.Count; i++) sigs.Add(l[i]); break;
            }
        return (plain, sigs);
    }

    private static byte[] ReadAll(Stream s)
    {
        using var ms = new MemoryStream();
        var buffer = new byte[81920];
        for (int n; (n = s.Read(buffer, 0, buffer.Length)) > 0;)
        {
            if (ms.Length + n > MaxPlain) throw new IOException("Der entschlüsselte Inhalt ist zu groß.");
            ms.Write(buffer, 0, n);
        }
        return ms.ToArray();
    }
}
