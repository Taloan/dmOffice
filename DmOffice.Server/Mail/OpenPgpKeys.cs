using System.Text;
using DmOffice.Core;
using Org.BouncyCastle.Bcpg;
using Org.BouncyCastle.Bcpg.OpenPgp;
using Org.BouncyCastle.Crypto.Generators;
using Org.BouncyCastle.Crypto.Parameters;
using Org.BouncyCastle.Security;

namespace DmOffice.Mail;

/// <summary>
/// OpenPGP-Schlüssel je Benutzer (docs/openpgp-konzept.md): öffentliche Schlüssel anderer (aus angehängten Schlüsseln,
/// Autocrypt-Kopfzeilen, WKD oder von Hand importiert) und je Mailkonto ein eigener Schlüssel zum Signieren. Alles in
/// eigenen Tabellen der Benutzerdatenbank (per CREATE IF NOT EXISTS, keine Migration) - der private Schlüssel liegt wie
/// die Zugangsdaten der Mailkonten in der verschlüsselten Benutzerdatenbank.
/// </summary>
public static class OpenPgpKeys
{
    /// <summary>Woher ein Schlüssel kommt. Bestätigt sind: von Hand importiert, per WKD vom Mailanbieter des Absenders,
    /// eigene, und von Hand bestätigte - aus einer Mail (Anhang, Autocrypt) sind sie es erst nach dem Bestätigen.</summary>
    public const string Own = "own", Import = "import", Wkd = "wkd", Attached = "attached", Autocrypt = "autocrypt";

    public sealed record KeyInfo(string Fingerprint, List<string> Emails, List<string> UserIds, string Source, bool Confirmed,
        DateTime Created, DateTime? Expires, bool Revoked, string Algorithm, DateTime Added);

    public sealed record OwnKey(string Account, string Fingerprint, PgpSecretKeyRing Secret, DateTime Created, bool Generated = false)
    {
        /// <summary>So geht der Schlüssel nach außen, mit dem Unterschlüssel zum Verschlüsseln. Fehlt er, lehnen andere
        /// Programme (Proton) das Antworten ab, sobald sie dem Schlüssel vertrauen. Ist das Entschlüsseln deaktiviert: ohne ihn.</summary>
        public PgpPublicKeyRing Public => Generated && !Features.On(Features.PgpDecrypt) ? WithoutSubkeys(PublicOf(Secret)) : PublicOf(Secret);
    }

    public sealed class Settings
    {
        /// <summary>Unbekannte Schlüssel beim Mailanbieter des Absenders nachschlagen (Web Key Directory).</summary>
        public bool Wkd { get; set; } = true;
        public Dictionary<string, AccountSettings> Accounts { get; set; } = new();
    }

    public sealed class AccountSettings
    {
        /// <summary>Neue Mails aus diesem Konto standardmäßig signieren (im Editor umschaltbar).</summary>
        public bool Sign { get; set; }
        /// <summary>Den eigenen öffentlichen Schlüssel als Datei mitschicken (nur bei signierten Mails).</summary>
        public bool AttachKey { get; set; }
        /// <summary>Kopfzeile „Autocrypt“ mit dem öffentlichen Schlüssel setzen (bei jeder Mail aus dem Konto).</summary>
        public bool Autocrypt { get; set; }
    }

    private static readonly SecureRandom Random = new();

    internal static void Ensure(UserDb db)
    {
        db.Exec(@"
        CREATE TABLE IF NOT EXISTS pgp_keys (fingerprint TEXT PRIMARY KEY, emails TEXT NOT NULL, ring BLOB NOT NULL, source TEXT NOT NULL,
            confirmed INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL, updated INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS pgp_key_ids (key_id INTEGER NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY (key_id, fingerprint));
        CREATE TABLE IF NOT EXISTS pgp_own (account TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, secret BLOB NOT NULL, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS pgp_former (fingerprint TEXT PRIMARY KEY, account TEXT NOT NULL, secret BLOB NOT NULL, removed INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS pgp_wkd (email TEXT PRIMARY KEY, checked INTEGER NOT NULL, found INTEGER NOT NULL);");
        db.AddColumns("pgp_own", ("generated", "INTEGER NOT NULL DEFAULT 0"));
        if (db.Scalar("SELECT 1 FROM pragma_table_info('pgp_keys') WHERE name='confirmed_emails'") != null) return;
        // Einer zugleich je Datenbank, sonst fügten gleichzeitige Aufrufe die Spalte zweimal hinzu
        using var hold = db.HoldWrites();
        if (db.Scalar("SELECT 1 FROM pragma_table_info('pgp_keys') WHERE name='confirmed_emails'") != null) return;
        // Bestätigt gilt je Adresse: ältere Einträge übernehmen ihre Adressen, per WKD geholte nur die dort abgefragten
        db.Exec(@"ALTER TABLE pgp_keys ADD COLUMN confirmed_emails TEXT NOT NULL DEFAULT '[]';
            UPDATE pgp_keys SET confirmed_emails = emails WHERE confirmed=1 AND source<>'wkd';
            UPDATE pgp_keys SET confirmed_emails = (SELECT coalesce(json_group_array(e.value), '[]') FROM json_each(pgp_keys.emails) e
                WHERE e.value IN (SELECT email FROM pgp_wkd WHERE found=1)) WHERE confirmed=1 AND source='wkd';");
    }

    public static Settings GetSettings(UserDb db) => db.GetJson<Settings>("pgp.settings");
    public static void SaveSettings(UserDb db, Settings s) => db.SetJson("pgp.settings", s);
    public static AccountSettings Of(UserDb db, string account) =>
        GetSettings(db).Accounts.TryGetValue(account, out var a) ? a : new AccountSettings();

    /// <summary>Ohne Angabe im Editor: signieren, wenn eingestellt und ein eigener Schlüssel da ist.</summary>
    public static bool SignsByDefault(UserDb db, string account) => Of(db, account).Sign && GetOwn(db, account) != null;

    // ---------------- öffentliche Schlüssel ----------------

    public static string Fingerprint(PgpPublicKey key) => Convert.ToHexString(key.GetFingerprint());

    /// <summary>Lange Schlüsselkennung als Hex (16 Zeichen), wie sie in Signaturen steht.</summary>
    public static string KeyId(long id) => id.ToString("X16");

    /// <summary>Alle Schlüsselringe aus Text (ASCII-Hülle) oder Binärdaten; Unlesbares: ArgumentException.</summary>
    public static List<PgpPublicKeyRing> ReadPublic(byte[] data)
    {
        try
        {
            using var stream = PgpUtilities.GetDecoderStream(new MemoryStream(data));
            var rings = new PgpPublicKeyRingBundle(stream).GetKeyRings().ToList();
            if (rings.Count == 0) throw new ArgumentException("Darin steht kein öffentlicher OpenPGP-Schlüssel.");
            return rings;
        }
        catch (Exception e) when (e is PgpException or IOException or InvalidOperationException)
        {
            throw new ArgumentException("Darin steht kein lesbarer öffentlicher OpenPGP-Schlüssel.");
        }
    }

    /// <summary>Mailadressen der Benutzerkennungen mit gültiger Eigenbeglaubigung - eine fremde Kennung ohne Unterschrift
    /// des Schlüssels zählt nicht.</summary>
    public static List<string> Emails(PgpPublicKeyRing ring) => UserIds(ring).Select(AddressOf).Where(a => a != null).Select(a => a!).Distinct().ToList();

    public static List<string> UserIds(PgpPublicKeyRing ring)
    {
        var master = ring.GetPublicKey();
        var result = new List<string>();
        foreach (var id in master.GetUserIds().OfType<string>())
        {
            bool ok = false;
            foreach (var sig in master.GetSignaturesForId(id))
            {
                if (sig.KeyId != master.KeyId) continue;
                try { sig.InitVerify(master); ok = sig.VerifyCertification(id, master); }
                catch (PgpException) { }
                if (ok) break;
            }
            if (ok) result.Add(id);
        }
        return result;
    }

    /// <summary>„Name &lt;a@b.de&gt;“ oder „a@b.de“ → a@b.de in Kleinbuchstaben.</summary>
    public static string? AddressOf(string userId)
    {
        var s = userId.Trim();
        int lt = s.LastIndexOf('<'), gt = s.LastIndexOf('>');
        if (lt >= 0 && gt > lt) s = s[(lt + 1)..gt];
        s = s.Trim().ToLowerInvariant();
        return s.Length > 2 && s.IndexOf('@') > 0 && !s.Contains(' ') ? s : null;
    }

    public static string NameOf(string userId)
    {
        int lt = userId.LastIndexOf('<');
        return (lt > 0 ? userId[..lt] : "").Trim().Trim('"');
    }

    /// <summary>Speichert einen Schlüsselring. Ein schon bekannter Schlüssel (gleicher Fingerabdruck) wird nur durch eine
    /// mindestens so verlässliche Quelle ersetzt; bestätigt bleibt bestätigt. Bestätigt gilt je Adresse: eigene und
    /// importierte Schlüssel für alle ihre Adressen, per WKD geholte nur für die abgefragte (<paramref name="queried"/>).
    /// Gibt zurück, ob er neu ist.</summary>
    public static bool Store(UserDb db, PgpPublicKeyRing ring, string source, string? queried = null)
    {
        Ensure(db);
        ring = OnlyBound(ring);
        var fp = Fingerprint(ring.GetPublicKey());
        var confirmed = source is Own or Import or Wkd;
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var old = db.Query("SELECT source, confirmed, ring, confirmed_emails FROM pgp_keys WHERE fingerprint=$f",
            r => (Source: r.GetString(0), Confirmed: r.GetInt64(1) == 1, Ring: (byte[])r[2], ConfirmedEmails: ReadList(r.GetString(3))),
            ("$f", fp)).FirstOrDefault();
        if (old.Source != null)
        {
            if (Rank(source) < Rank(old.Source) && old.Confirmed) return false;
            // Mit dem bekannten Stand zusammenführen: Widerrufe und Unterschlüssel, die schon da waren, gehen nicht verloren
            try { ring = OnlyBound(PgpPublicKeyRing.Join(new PgpPublicKeyRing(old.Ring), ring, false, false)); }
            catch (Exception e) when (e is PgpException or IOException or ArgumentException) { }
        }
        var emails = Emails(ring);
        var sure = new SortedSet<string>(old.ConfirmedEmails ?? []);
        if (source is Own or Import) sure.UnionWith(emails);
        else if (source == Wkd && queried?.Trim().ToLowerInvariant() is { } q && emails.Contains(q)) sure.Add(q);
        sure.IntersectWith(emails);
        var sureJson = System.Text.Json.JsonSerializer.Serialize(sure.ToList());
        if (old.Source != null)
        {
            db.Exec("UPDATE pgp_keys SET emails=$e, ring=$r, source=$s, confirmed=max(confirmed, $c), confirmed_emails=$ce, updated=$n WHERE fingerprint=$f",
                ("$e", System.Text.Json.JsonSerializer.Serialize(emails)), ("$r", ring.GetEncoded()),
                ("$s", Rank(source) >= Rank(old.Source) ? source : old.Source), ("$c", confirmed ? 1 : 0), ("$ce", sureJson), ("$n", now), ("$f", fp));
        }
        else
            db.Exec("INSERT INTO pgp_keys(fingerprint, emails, ring, source, confirmed, confirmed_emails, added, updated) VALUES($f, $e, $r, $s, $c, $ce, $n, $n)",
                ("$f", fp), ("$e", System.Text.Json.JsonSerializer.Serialize(emails)), ("$r", ring.GetEncoded()), ("$s", source), ("$c", confirmed ? 1 : 0),
                ("$ce", sureJson), ("$n", now));
        db.Exec("DELETE FROM pgp_key_ids WHERE fingerprint=$f", ("$f", fp));
        foreach (var k in ring.GetPublicKeys().Where(k => Bound(ring, k)))
            db.Exec("INSERT OR IGNORE INTO pgp_key_ids(key_id, fingerprint) VALUES($k, $f)", ("$k", k.KeyId), ("$f", fp));
        return old.Source == null;
    }

    /// <summary>
    /// Gehört der Schlüssel zum Hauptschlüssel des Rings? Der Hauptschlüssel selbst ja; ein Unterschlüssel nur mit gültiger
    /// Bindungssignatur des Hauptschlüssels (RFC 4880 5.2.1, 0x18), ein Unterschlüssel zum Signieren zusätzlich mit der
    /// eingebetteten Gegensignatur (0x19). Sonst könnte jeder einen eigenen Unterschlüssel neben einen fremden Hauptschlüssel legen.
    /// </summary>
    public static bool Bound(PgpPublicKeyRing ring, PgpPublicKey key) => Binding(ring, key, signing: false);

    /// <summary>
    /// Darf der Schlüssel Mails dieses Rings signieren? Der Hauptschlüssel ja; ein Unterschlüssel nur, wenn seine
    /// Bindungssignatur das Signieren erlaubt und die Gegensignatur (0x19) trägt.
    /// </summary>
    public static bool MaySign(PgpPublicKeyRing ring, PgpPublicKey key) => Binding(ring, key, signing: true);

    private static bool Binding(PgpPublicKeyRing ring, PgpPublicKey key, bool signing)
    {
        var master = ring.GetPublicKey();
        if (key.IsMasterKey) return key.KeyId == master.KeyId;
        foreach (var sig in key.GetSignaturesOfType(PgpSignature.SubkeyBinding).OfType<PgpSignature>())
        {
            if (sig.KeyId != master.KeyId) continue;
            try
            {
                sig.InitVerify(master);
                if (!sig.VerifyCertification(master, key)) continue;
                var flags = sig.HasSubpackets ? sig.GetHashedSubPackets().GetKeyFlags() : 0;
                var canSign = (flags & PgpKeyFlags.CanSign) != 0;
                if (signing ? canSign && BackSigned(sig, master, key) : !canSign || BackSigned(sig, master, key)) return true;
            }
            catch (Exception e) when (e is PgpException or IOException or InvalidOperationException) { }
        }
        return false;
    }

    /// <summary>Eingebettete Gegensignatur des Unterschlüssels (0x19) in der Bindungssignatur.</summary>
    private static bool BackSigned(PgpSignature binding, PgpPublicKey master, PgpPublicKey key)
    {
        foreach (var vector in new[] { binding.GetHashedSubPackets(), binding.GetUnhashedSubPackets() })
        {
            if (vector == null) continue;
            var list = vector.GetEmbeddedSignatures();
            for (int i = 0; i < list.Count; i++)
            {
                var back = list[i];
                if (back.SignatureType != PgpSignature.PrimaryKeyBinding || back.KeyId != key.KeyId) continue;
                back.InitVerify(key);
                if (back.VerifyCertification(master, key)) return true;
            }
        }
        return false;
    }

    /// <summary>Ring ohne Unterschlüssel, die nicht an den Hauptschlüssel gebunden sind.</summary>
    public static PgpPublicKeyRing OnlyBound(PgpPublicKeyRing ring)
    {
        foreach (var k in ring.GetPublicKeys().Where(k => !Bound(ring, k)).ToList())
            ring = PgpPublicKeyRing.RemovePublicKey(ring, k) ?? ring;
        return ring;
    }

    private static int Rank(string source) => source switch { Own => 4, Import => 3, Wkd => 2, _ => 1 };

    /// <summary>Schlüsselring, der den (Unter-)Schlüssel mit dieser Kennung enthält.</summary>
    public static (PgpPublicKeyRing Ring, string Source, bool Confirmed, List<string> ConfirmedEmails)? ByKeyId(UserDb db, long keyId)
    {
        Ensure(db);
        // Nur Ringe, in denen dieser Schlüssel gebunden ist (ältere Einträge können ungebundene Unterschlüssel enthalten)
        return db.Query(@"SELECT k.ring, k.source, k.confirmed, k.confirmed_emails FROM pgp_key_ids i JOIN pgp_keys k ON k.fingerprint = i.fingerprint
                WHERE i.key_id = $k ORDER BY k.confirmed DESC, k.updated DESC LIMIT 20",
            r => ((PgpPublicKeyRing Ring, string Source, bool Confirmed, List<string> ConfirmedEmails)?)(new PgpPublicKeyRing((byte[])r[0]), r.GetString(1), r.GetInt64(2) == 1, ReadList(r.GetString(3))),
            ("$k", keyId)).FirstOrDefault(x => x!.Value.Ring.GetPublicKey(keyId) is { } key && Bound(x.Value.Ring, key));
    }

    public static (PgpPublicKeyRing Ring, string Source, bool Confirmed, List<string> ConfirmedEmails)? ByFingerprint(UserDb db, string fingerprint)
    {
        Ensure(db);
        return db.Query("SELECT ring, source, confirmed, confirmed_emails FROM pgp_keys WHERE fingerprint=$f",
            r => ((PgpPublicKeyRing Ring, string Source, bool Confirmed, List<string> ConfirmedEmails)?)(new PgpPublicKeyRing((byte[])r[0]), r.GetString(1), r.GetInt64(2) == 1, ReadList(r.GetString(3))),
            ("$f", fingerprint.ToUpperInvariant())).FirstOrDefault();
    }

    /// <summary>Ist dieser Ring schon bestätigt gespeichert und enthält er nichts, was dort fehlt (Widerruf, neue Adresse …)?</summary>
    internal static bool KnownConfirmed(UserDb db, PgpPublicKeyRing ring)
    {
        if (ByFingerprint(db, Fingerprint(ring.GetPublicKey())) is not { Confirmed: true } known) return false;
        try { return PgpPublicKeyRing.Join(known.Ring, OnlyBound(ring), false, false).GetEncoded().AsSpan().SequenceEqual(known.Ring.GetEncoded()); }
        catch (Exception e) when (e is PgpException or IOException or ArgumentException) { return false; }
    }

    /// <summary>Bekannte Schlüssel einer Adresse (für Stufe 3: Verschlüsseln).</summary>
    public static List<KeyInfo> ForEmail(UserDb db, string email) =>
        List(db).Where(k => k.Emails.Contains(email.Trim().ToLowerInvariant())).ToList();

    public static List<KeyInfo> List(UserDb db)
    {
        Ensure(db);
        return db.Query("SELECT ring, source, confirmed, added FROM pgp_keys ORDER BY added DESC",
            r => Info(new PgpPublicKeyRing((byte[])r[0]), r.GetString(1), r.GetInt64(2) == 1, DateTimeOffset.FromUnixTimeSeconds(r.GetInt64(3)).UtcDateTime));
    }

    public static KeyInfo Info(PgpPublicKeyRing ring, string source, bool confirmed, DateTime added)
    {
        var k = ring.GetPublicKey();
        var valid = k.GetValidSeconds();
        return new KeyInfo(Fingerprint(k), Emails(ring), UserIds(ring), source, confirmed, k.CreationTime,
            valid > 0 ? k.CreationTime.AddSeconds(valid) : null, k.HasRevocation(), AlgorithmName(k), added);
    }

    public static string AlgorithmName(PgpPublicKey k) => k.Algorithm switch
    {
        PublicKeyAlgorithmTag.EdDsa_Legacy or PublicKeyAlgorithmTag.Ed25519 => "Ed25519",
        PublicKeyAlgorithmTag.Ed448 => "Ed448",
        PublicKeyAlgorithmTag.RsaGeneral or PublicKeyAlgorithmTag.RsaSign => $"RSA {k.BitStrength}",
        PublicKeyAlgorithmTag.ECDsa => $"ECDSA {k.BitStrength}",
        PublicKeyAlgorithmTag.Dsa => $"DSA {k.BitStrength}",
        _ => k.Algorithm.ToString(),
    };

    public static void Confirm(UserDb db, string fingerprint)
    {
        Ensure(db);
        // Bestätigt werden die Adressen, die der Schlüssel beim Bestätigen enthält
        if (db.Exec("UPDATE pgp_keys SET confirmed=1, confirmed_emails=emails, updated=$n WHERE fingerprint=$f",
                ("$n", DateTimeOffset.UtcNow.ToUnixTimeSeconds()), ("$f", fingerprint.ToUpperInvariant())) == 0)
            throw new KeyNotFoundException("Diesen Schlüssel gibt es nicht.");
    }

    /// <summary>Bestätigung zurücknehmen: der Schlüssel bleibt bekannt, gilt aber wieder als unbestätigt.</summary>
    public static void Unconfirm(UserDb db, string fingerprint)
    {
        Ensure(db);
        var fp = fingerprint.ToUpperInvariant();
        if (IsOwn(db, fp)) throw new ArgumentException("Das ist der Schlüssel eines eigenen Kontos.");
        if (db.Exec("UPDATE pgp_keys SET confirmed=0, confirmed_emails='[]', updated=$n WHERE fingerprint=$f",
                ("$n", DateTimeOffset.UtcNow.ToUnixTimeSeconds()), ("$f", fp)) == 0)
            throw new KeyNotFoundException("Diesen Schlüssel gibt es nicht.");
    }

    private static List<string> ReadList(string json)
    {
        try { return System.Text.Json.JsonSerializer.Deserialize<List<string>>(json) ?? []; }
        catch (System.Text.Json.JsonException) { return []; }
    }

    public static void Delete(UserDb db, string fingerprint)
    {
        Ensure(db);
        var fp = fingerprint.ToUpperInvariant();
        if (db.Scalar("SELECT 1 FROM pgp_own WHERE fingerprint=$f", ("$f", fp)) != null)
            throw new ArgumentException("Das ist der Schlüssel eines eigenen Kontos - bitte dort entfernen.");
        db.Exec("DELETE FROM pgp_keys WHERE fingerprint=$f", ("$f", fp));
        db.Exec("DELETE FROM pgp_key_ids WHERE fingerprint=$f", ("$f", fp));
    }

    /// <summary>Öffentliche Schlüssel von Hand importieren (Text oder Datei). Gibt die Fingerabdrücke zurück.</summary>
    public static List<string> ImportPublic(UserDb db, byte[] data)
    {
        var result = new List<string>();
        foreach (var ring in ReadPublic(data))
        {
            Store(db, ring, Import);
            result.Add(Fingerprint(ring.GetPublicKey()));
        }
        return result;
    }

    public static string Armor(PgpPublicKeyRing ring)
    {
        var ms = new MemoryStream();
        using (var armored = new ArmoredOutputStream(ms, new Dictionary<string, string>()))
            ring.Encode(armored);
        return Encoding.ASCII.GetString(ms.ToArray());
    }

    // ---------------- eigene Schlüssel ----------------

    /// <summary>Gehört der Schlüssel zu einem der eigenen Mailkonten?</summary>
    public static bool IsOwn(UserDb db, string fingerprint)
    {
        Ensure(db);
        return db.Scalar("SELECT 1 FROM pgp_own WHERE fingerprint=$f", ("$f", fingerprint)) != null;
    }

    public static OwnKey? GetOwn(UserDb db, string account)
    {
        Ensure(db);
        var own = db.Query("SELECT fingerprint, secret, created, generated FROM pgp_own WHERE account=$a",
            r => new OwnKey(account, r.GetString(0), new PgpSecretKeyRing((byte[])r[1]), DateTimeOffset.FromUnixTimeSeconds(r.GetInt64(2)).UtcDateTime, r.GetInt64(3) == 1),
            ("$a", account)).FirstOrDefault();
        // Bei den bekannten Schlüsseln fehlt der Unterschlüssel noch, wenn ihn 2.3.0 gespeichert hat
        if (own is { Generated: true } && ByFingerprint(db, own.Fingerprint) is { } saved && saved.Ring.GetPublicKeys().Count() < own.Public.GetPublicKeys().Count())
            Store(db, own.Public, Own);
        if (own is not { Generated: false } || Recertified(own.Secret) is not { } ring) return own;
        // Schlüssel aus einer älteren Version: einmal neu beglaubigen, auch den Eintrag unter den bekannten Schlüsseln
        own = own with { Secret = ring, Generated = true };
        db.Exec("UPDATE pgp_own SET secret=$s, generated=1 WHERE account=$a AND fingerprint=$f", ("$s", ring.GetEncoded()), ("$a", account), ("$f", own.Fingerprint));
        db.Exec("UPDATE pgp_keys SET ring=$r WHERE fingerprint=$f", ("$r", own.Public.GetEncoded()), ("$f", own.Fingerprint));
        return own;
    }

    private static PgpPublicKeyRing WithoutSubkeys(PgpPublicKeyRing ring)
    {
        foreach (var k in ring.GetPublicKeys().Where(k => !k.IsMasterKey).ToList()) ring = PgpPublicKeyRing.RemovePublicKey(ring, k) ?? ring;
        return ring;
    }

    /// <summary>Öffentlicher Teil wie bei „gpg --export“: Paket für Paket, geheime Schlüsselpakete werden zu öffentlichen
    /// (Unterschlüssel bleiben Unterschlüssel), Kennungen und Signaturen bleiben.</summary>
    public static PgpPublicKeyRing PublicOf(PgpSecretKeyRing secret)
    {
        var ms = new MemoryStream();
        var output = new BcpgOutputStream(ms);
        var input = new BcpgInputStream(new MemoryStream(secret.GetEncoded()));
        while (input.NextPacketTag() >= 0)
        {
            switch (input.ReadPacket())
            {
                case SecretSubkeyPacket sub:
                    var pk = sub.PublicKeyPacket;
                    new PublicSubkeyPacket(pk.Algorithm, pk.GetTime(), pk.Key).Encode(output);
                    break;
                case SecretKeyPacket main: main.PublicKeyPacket.Encode(output); break;
                case TrustPacket: break;
                case ContainedPacket other: other.Encode(output); break;
            }
        }
        output.Flush();
        return new PgpPublicKeyRing(ms.ToArray());
    }

    /// <summary>Neuer Schlüssel: Ed25519 zum Signieren (Hauptschlüssel) und Curve25519 zum Verschlüsseln (Unterschlüssel,
    /// für Stufe 3) - das Format, das GnuPG, Thunderbird, Proton und K-9/FairEmail lesen.</summary>
    public static OwnKey Generate(UserDb db, string account, string name, string email)
    {
        var now = DateTime.UtcNow;
        var ed = new Ed25519KeyPairGenerator();
        ed.Init(new Ed25519KeyGenerationParameters(Random));
        var signing = new PgpKeyPair(PublicKeyAlgorithmTag.EdDsa_Legacy, ed.GenerateKeyPair(), now);
        var x = new X25519KeyPairGenerator();
        x.Init(new X25519KeyGenerationParameters(Random));
        var encryption = new PgpKeyPair(PublicKeyAlgorithmTag.ECDH, x.GenerateKeyPair(), now);

        var userId = string.IsNullOrWhiteSpace(name) ? $"<{email.Trim()}>" : $"{name.Trim()} <{email.Trim()}>";
        return SaveOwn(db, account, Certified(signing, encryption, userId, null), generated: true);
    }

    /// <summary>Hauptschlüssel und Unterschlüssel beglaubigen, mit SHA-512: SHA-1 (Vorgabe von BouncyCastle) weisen andere
    /// Programme ab, der Schlüssel taugt dort dann weder zum Prüfen noch zum Antworten.</summary>
    private static PgpSecretKeyRing Certified(PgpKeyPair signing, PgpKeyPair? encryption, string userId, DateTime? at)
    {
        var main = new PgpSignatureSubpacketGenerator();
        if (at is { } t1) main.SetSignatureCreationTime(false, t1);
        main.SetKeyFlags(false, PgpKeyFlags.CanCertify | PgpKeyFlags.CanSign);
        main.SetPreferredHashAlgorithms(false, [(int)HashAlgorithmTag.Sha512, (int)HashAlgorithmTag.Sha384, (int)HashAlgorithmTag.Sha256]);
        main.SetPreferredSymmetricAlgorithms(false, [(int)SymmetricKeyAlgorithmTag.Aes256, (int)SymmetricKeyAlgorithmTag.Aes192, (int)SymmetricKeyAlgorithmTag.Aes128]);
        main.SetPreferredCompressionAlgorithms(false, [(int)CompressionAlgorithmTag.ZLib, (int)CompressionAlgorithmTag.Zip, (int)CompressionAlgorithmTag.Uncompressed]);
        main.SetFeature(false, Org.BouncyCastle.Bcpg.Sig.Features.FEATURE_MODIFICATION_DETECTION);
        var gen = new PgpKeyRingGenerator(PgpSignature.PositiveCertification, signing, userId, SymmetricKeyAlgorithmTag.Null,
            HashAlgorithmTag.Sha512, Array.Empty<char>(), true, main.Generate(), null, Random);
        if (encryption != null)
        {
            var sub = new PgpSignatureSubpacketGenerator();
            if (at is { } t2) sub.SetSignatureCreationTime(false, t2);
            sub.SetKeyFlags(false, PgpKeyFlags.CanEncryptCommunications | PgpKeyFlags.CanEncryptStorage);
            gen.AddSubKey(encryption, sub.Generate(), null, HashAlgorithmTag.Sha512);
        }
        return gen.GenerateSecretKeyRing();
    }

    /// <summary>Von dmOffice früher mit SHA-1 beglaubigter Schlüssel: neu beglaubigt, Schlüssel und Fingerabdruck bleiben.
    /// null, wenn es keiner ist. Importierte Schlüssel bleiben, wie sie sind.</summary>
    internal static PgpSecretKeyRing? Recertified(PgpSecretKeyRing ring)
    {
        var keys = ring.GetSecretKeys().ToList();
        var master = keys[0].PublicKey;
        var ids = master.GetUserIds().OfType<string>().ToList();
        if (keys.Count != 2 || ids.Count != 1 || master.Algorithm != PublicKeyAlgorithmTag.EdDsa_Legacy || keys[1].PublicKey.Algorithm != PublicKeyAlgorithmTag.ECDH
            || keys.Any(k => k.IsPrivateKeyEmpty || k.KeyEncryptionAlgorithm != SymmetricKeyAlgorithmTag.Null)
            || keys.SelectMany(k => k.PublicKey.GetSignatures().OfType<PgpSignature>()).Any(s => s.HashAlgorithm != HashAlgorithmTag.Sha1)) return null;
        static PgpKeyPair Pair(PgpSecretKey k) =>
            new(k.PublicKey.Algorithm, k.PublicKey.GetKey(), k.ExtractPrivateKey(Array.Empty<char>()).Key, k.PublicKey.CreationTime);
        var fresh = Certified(Pair(keys[0]), Pair(keys[1]), ids[0], master.CreationTime);
        return fresh.GetSecretKeys().Select(k => Fingerprint(k.PublicKey)).SequenceEqual(keys.Select(k => Fingerprint(k.PublicKey))) ? fresh : null;
    }

    /// <summary>Eigenen Schlüssel importieren (privater Schlüssel, meist mit Passwort geschützt). Gespeichert wird er ohne
    /// das Passwort - geschützt durch die Verschlüsselung der Benutzerdatenbank. Gibt eine Warnung zurück, wenn die
    /// Adresse des Kontos nicht im Schlüssel steht.</summary>
    public static (OwnKey Key, string? Warning) ImportOwn(UserDb db, string account, string email, byte[] data, string? passphrase)
    {
        PgpSecretKeyRing ring;
        try
        {
            using var stream = PgpUtilities.GetDecoderStream(new MemoryStream(data));
            ring = new PgpSecretKeyRingBundle(stream).GetKeyRings().FirstOrDefault()
                   ?? throw new ArgumentException("Darin steht kein privater OpenPGP-Schlüssel.");
        }
        catch (Exception e) when (e is PgpException or IOException or InvalidOperationException)
        {
            throw new ArgumentException("Darin steht kein lesbarer privater OpenPGP-Schlüssel. Bitte den privaten Schlüssel exportieren, nicht den öffentlichen.");
        }
        if (SigningKey(ring) == null) throw new ArgumentException("Dieser Schlüssel kann nicht signieren.");
        var pass = (passphrase ?? "").ToCharArray();
        try
        {
            foreach (var k in ring.GetSecretKeys()) if (!k.IsPrivateKeyEmpty) k.ExtractPrivateKey(pass);
        }
        catch (PgpException)
        {
            throw new ArgumentException(pass.Length == 0 ? "Der Schlüssel ist mit einem Passwort geschützt - bitte angeben." : "Das Passwort des Schlüssels stimmt nicht.");
        }
        if (pass.Length > 0 || ring.GetSecretKeys().Any(k => k.KeyEncryptionAlgorithm != SymmetricKeyAlgorithmTag.Null))
            ring = PgpSecretKeyRing.CopyWithNewPassword(ring, pass, Array.Empty<char>(), SymmetricKeyAlgorithmTag.Null, Random);
        var own = SaveOwn(db, account, ring);
        var warning = Emails(own.Public).Contains(email.Trim().ToLowerInvariant()) ? null
            : $"Die Adresse {email} steht nicht in diesem Schlüssel - Empfänger sehen die Signatur dann nicht als passend an.";
        return (own, warning);
    }

    private static OwnKey SaveOwn(UserDb db, string account, PgpSecretKeyRing ring, bool generated = false)
    {
        Ensure(db);
        var fp = Fingerprint(ring.GetPublicKey());
        var created = DateTime.UtcNow;
        var own = new OwnKey(account, fp, ring, created, generated);
        RemoveOwn(db, account);
        db.Exec("INSERT INTO pgp_own(account, fingerprint, secret, created, generated) VALUES($a, $f, $s, $c, $g)",
            ("$a", account), ("$f", fp), ("$s", ring.GetEncoded()), ("$c", new DateTimeOffset(created).ToUnixTimeSeconds()), ("$g", generated ? 1 : 0));
        Store(db, own.Public, Own);
        return own;
    }

    /// <summary>Alle privaten Schlüssel zum Entschlüsseln: die der Konten und die früheren (nach Ersetzen oder Entfernen) -
    /// sonst wären damit verschlüsselte Mails nicht mehr lesbar.</summary>
    internal static List<PgpSecretKeyRing> Secrets(UserDb db)
    {
        Ensure(db);
        return db.Query("SELECT secret FROM pgp_own UNION ALL SELECT secret FROM pgp_former", r => new PgpSecretKeyRing((byte[])r[0]));
    }

    /// <summary>Eigenen Schlüssel des Kontos entfernen; der private bleibt zum Entschlüsseln alter Mails, der öffentliche bleibt als bekannter Schlüssel (alte Mails lassen
    /// sich weiter prüfen), wenn ihn kein anderes Konto mehr nutzt.</summary>
    public static void RemoveOwn(UserDb db, string account)
    {
        Ensure(db);
        var fp = db.Scalar("SELECT fingerprint FROM pgp_own WHERE account=$a", ("$a", account)) as string;
        if (Features.On(Features.PgpDecrypt))
            db.Exec(@"INSERT OR REPLACE INTO pgp_former(fingerprint, account, secret, removed)
                SELECT fingerprint, account, secret, $n FROM pgp_own WHERE account=$a", ("$a", account), ("$n", DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
        db.Exec("DELETE FROM pgp_own WHERE account=$a", ("$a", account));
        if (fp != null && db.Scalar("SELECT 1 FROM pgp_own WHERE fingerprint=$f", ("$f", fp)) == null)
            db.Exec("UPDATE pgp_keys SET source=$s WHERE fingerprint=$f AND source=$o", ("$s", Import), ("$f", fp), ("$o", Own));
    }

    /// <summary>Schlüssel zum Signieren: ein Unterschlüssel mit Signier-Kennzeichen, sonst der Hauptschlüssel.</summary>
    public static PgpSecretKey? SigningKey(PgpSecretKeyRing ring)
    {
        var keys = ring.GetSecretKeys().Where(k => !k.IsPrivateKeyEmpty && k.IsSigningKey && !k.PublicKey.HasRevocation() && !Expired(k.PublicKey)).ToList();
        return keys.FirstOrDefault(k => !k.IsMasterKey && CanSign(k.PublicKey)) ?? keys.FirstOrDefault(k => k.IsMasterKey);
    }

    private static bool CanSign(PgpPublicKey k) =>
        k.GetSignatures().OfType<PgpSignature>().Any(s => s.HasSubpackets && (s.GetHashedSubPackets().GetKeyFlags() & PgpKeyFlags.CanSign) != 0);

    public static bool Expired(PgpPublicKey k, DateTime? at = null)
    {
        var valid = k.GetValidSeconds();
        return valid > 0 && k.CreationTime.AddSeconds(valid) < (at ?? DateTime.UtcNow);
    }

    // ---------------- WKD-Zwischenspeicher ----------------

    /// <summary>Nicht öfter als einmal am Tag je Adresse beim Anbieter nachfragen.</summary>
    internal static bool WkdDue(UserDb db, string email)
    {
        Ensure(db);
        var at = db.Scalar("SELECT checked FROM pgp_wkd WHERE email=$e", ("$e", email)) as long?;
        return at == null || DateTimeOffset.UtcNow.ToUnixTimeSeconds() - at.Value > 24 * 3600;
    }

    internal static void WkdChecked(UserDb db, string email, bool found) =>
        db.Exec("INSERT INTO pgp_wkd(email, checked, found) VALUES($e, $c, $f) ON CONFLICT(email) DO UPDATE SET checked=$c, found=$f",
            ("$e", email), ("$c", DateTimeOffset.UtcNow.ToUnixTimeSeconds()), ("$f", found ? 1 : 0));
}
