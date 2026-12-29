using System.IO.Compression;
using System.Text.Json;
using System.Text.RegularExpressions;
using DmOffice.Core;
using MailKit;
using Microsoft.Data.Sqlite;
using MimeKit;

namespace DmOffice.Mail;

public record Addr(string? Name, string Address);

public sealed record FolderRow(string Account, string Path, string Name, string Delimiter, string? Special,
    bool Selectable, long UidValidity, long ModSeq, int Unread, int Total, string? Synced);

public sealed record MailRow(long Id, string Account, string Folder, uint Uid, string? MessageId, string Subject,
    Addr? From, List<Addr> To, List<Addr> Cc, DateTimeOffset Date, long Size, bool Seen, bool Flagged, bool Answered,
    bool Forwarded, bool HasAttachments, string Preview, double? Spam, bool Cached, List<string> Keywords, bool? Focus = null)
{
    /// <summary>Nur in Suchergebnissen: gefunden im Inhalt dieses Anhangs (Search/TextIndex.cs).</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public DmOffice.Search.AttachmentMatch? Match { get; init; }
    /// <summary>An diesen Catchall-Alias gegangen (CatchallAliases.Tag).</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? Alias { get; init; }
    /// <summary>Zustand des Alias: „open“, „blocked“ oder „unknown“ (Adresse der Domain, nicht in der Liste).</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? AliasState { get; init; }
    /// <summary>Nur bei „Ähnliche Mails“ (SimilarMail.cs): 1 sehr ähnlich, 2 ähnlich, 3 entfernt ähnlich.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public int? Similar { get; init; }
    // [feature:mailthreads]
    /// <summary>Nur in der Ansicht „Als Unterhaltungen“: Schlüssel der Unterhaltung, Zahl ihrer Mails und der ungelesenen (kontoweit).</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? ThreadKey { get; init; }
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public int? ThreadCount { get; init; }
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public int? ThreadUnread { get; init; }
    // [/feature:mailthreads]
}

/// <summary>
/// Die Mails eines Benutzers in seiner Datenbank: Kopfzeilen sofort,
/// die vollstaendige Nachricht (mit Anhaengen, GZip) nach und nach.
/// Lesen, Liste und Suche gehen nur hierher, nicht zum Server.
/// </summary>
public static class MailStore
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    // ---------------- Ordner ----------------

    public static List<FolderRow> Folders(UserDb db, string account) =>
        db.Query("SELECT account,path,name,delimiter,special,selectable,uidvalidity,modseq,unread,total,synced FROM mail_folders WHERE account=$a",
            ReadFolder, ("$a", account));

    public static FolderRow? Folder(UserDb db, string account, string path) =>
        db.Query("SELECT account,path,name,delimiter,special,selectable,uidvalidity,modseq,unread,total,synced FROM mail_folders WHERE account=$a AND path=$p",
            ReadFolder, ("$a", account), ("$p", path)).FirstOrDefault();

    private static FolderRow ReadFolder(SqliteDataReader r) => new(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3),
        r.IsDBNull(4) ? null : r.GetString(4), r.GetInt64(5) != 0, r.GetInt64(6), r.GetInt64(7), r.GetInt32(8), r.GetInt32(9),
        r.IsDBNull(10) ? null : r.GetString(10));

    /// <summary>Ordnerliste vom Server uebernehmen; was dort fehlt, faellt hier samt Mails weg.</summary>
    public static void ReplaceFolders(UserDb db, string account, List<(string Path, string Name, string Delimiter, string? Special, bool Selectable)> folders)
    {
        using var conn = db.Open();
        using var tx = conn.BeginTransaction();
        var existing = UserDb.Query(conn, "SELECT path FROM mail_folders WHERE account=$a", r => r.GetString(0), ("$a", account)).ToHashSet();
        foreach (var f in folders)
        {
            UserDb.Exec(conn, @"INSERT INTO mail_folders(account,path,name,delimiter,special,selectable) VALUES($a,$p,$n,$d,$s,$sel)
                ON CONFLICT(account,path) DO UPDATE SET name=$n, delimiter=$d, special=$s, selectable=$sel",
                ("$a", account), ("$p", f.Path), ("$n", f.Name), ("$d", f.Delimiter), ("$s", f.Special), ("$sel", f.Selectable ? 1 : 0));
            existing.Remove(f.Path);
        }
        foreach (var gone in existing)
        {
            DeleteFts(conn, "account=$a AND folder=$f", ("$a", account), ("$f", gone));
            UserDb.Exec(conn, "DELETE FROM mail WHERE account=$a AND folder=$f", ("$a", account), ("$f", gone));
            UserDb.Exec(conn, "DELETE FROM mail_folders WHERE account=$a AND path=$f", ("$a", account), ("$f", gone));
        }
        tx.Commit();
    }

    /// <summary>Anzahl der lokal abgelegten Mails je Ordner (was die Liste zeigt).</summary>
    public static Dictionary<string, int> LocalCounts(UserDb db, string account) =>
        db.Query("SELECT folder, COUNT(*) FROM mail WHERE account=$a GROUP BY folder", r => (r.GetString(0), r.GetInt32(1)), ("$a", account))
            .ToDictionary(x => x.Item1, x => x.Item2);

    public static void SetFolderState(UserDb db, string account, string path, long uidValidity, long modSeq, int unread, int total) =>
        db.Exec("UPDATE mail_folders SET uidvalidity=$u, modseq=$m, unread=$un, total=$t, synced=$s WHERE account=$a AND path=$p",
            ("$u", uidValidity), ("$m", modSeq), ("$un", unread), ("$t", total), ("$s", DateTime.UtcNow.ToString("o")),
            ("$a", account), ("$p", path));

    public static void WipeFolder(UserDb db, string account, string path)
    {
        Ensure(db);
        using var conn = db.Open();
        DeleteFts(conn, "account=$a AND folder=$f", ("$a", account), ("$f", path));
        UserDb.Exec(conn, "DELETE FROM mail WHERE account=$a AND folder=$f", ("$a", account), ("$f", path));
        UserDb.Exec(conn, "DELETE FROM mail_fetch_failed WHERE account=$a AND folder=$f", ("$a", account), ("$f", path));
    }

    public static void ForgetAccount(UserDb db, string account)
    {
        Ensure(db);
        using var conn = db.Open();
        DeleteFts(conn, "account=$a", ("$a", account));
        UserDb.Exec(conn, "DELETE FROM mail WHERE account=$a", ("$a", account));
        UserDb.Exec(conn, "DELETE FROM mail_folders WHERE account=$a", ("$a", account));
        UserDb.Exec(conn, "DELETE FROM kv WHERE key LIKE $k", ("$k", "mail." + account + ".%"));
        UserDb.Exec(conn, "DELETE FROM mail_processed WHERE account=$a", ("$a", account));
        UserDb.Exec(conn, "DELETE FROM mail_fetch_failed WHERE account=$a", ("$a", account));
        // alles, was sonst noch am Konto haengt (Wiedervorlagen, Postausgang, Terminerkennung) - falls die Tabellen schon angelegt sind
        foreach (var table in new[] { "mail_followup", "mail_queue", "smart_done", "smart_held", "smart_release",
                 })
            if (UserDb.Query(conn, "SELECT 1 FROM sqlite_master WHERE type='table' AND name=$n", r => 1, ("$n", table)).Count > 0)
                UserDb.Exec(conn, $"DELETE FROM {table} WHERE account=$a", ("$a", account));
    }

    // ---------------- Eigene Tabellen ----------------

    private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<UserDb, object> Ensured = new();

    /// <summary>Tabellen fuer den Mail-Sync anlegen, einmal je Datenbank:
    /// mail_processed - von Spamfilter und Regeln bearbeitete Mails (je Konto, Schluessel siehe ProcessKey);
    /// mail_fetch_failed - Mails, deren Inhalt sich nicht laden liess (spaeter erneut).</summary>
    internal static void Ensure(UserDb db)
    {
        if (Ensured.TryGetValue(db, out _)) return;
        db.Exec(@"CREATE TABLE IF NOT EXISTS mail_processed (
                account TEXT NOT NULL, key TEXT NOT NULL, stage INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL,
                PRIMARY KEY(account, key)) WITHOUT ROWID;
            CREATE INDEX IF NOT EXISTS mail_processed_at ON mail_processed(at);
            CREATE TABLE IF NOT EXISTS mail_fetch_failed (
                account TEXT NOT NULL, folder TEXT NOT NULL, uid INTEGER NOT NULL, tries INTEGER NOT NULL, next INTEGER NOT NULL,
                PRIMARY KEY(account, folder, uid)) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS mail_followup (
                account TEXT NOT NULL, message_id TEXT NOT NULL, due TEXT,
                PRIMARY KEY(account, message_id)) WITHOUT ROWID;
            CREATE INDEX IF NOT EXISTS mail_keywords ON mail(account, folder, seen, keywords) WHERE length(keywords) > 2;");
        AdoptProcessed(db);
        Ensured.AddOrUpdate(db, true);
    }

    private static void DeleteFts(SqliteConnection conn, string where, params (string, object?)[] args) =>
        UserDb.Exec(conn, $"DELETE FROM mail_fts WHERE rowid IN (SELECT id FROM mail WHERE {where})", args);

    // ---------------- Mails ----------------

    public static HashSet<uint> Uids(UserDb db, string account, string folder) =>
        db.Query("SELECT uid FROM mail WHERE account=$a AND folder=$f", r => (uint)r.GetInt64(0), ("$a", account), ("$f", folder)).ToHashSet();

    public static void Insert(UserDb db, string account, string folder, IEnumerable<IMessageSummary> summaries)
    {
        using var conn = db.Open();
        using var tx = conn.BeginTransaction();
        foreach (var s in summaries)
        {
            var e = s.Envelope;
            var from = e?.From.Mailboxes.FirstOrDefault();
            var to = Addrs(e?.To);
            var cc = Addrs(e?.Cc);
            var flags = s.Flags ?? MessageFlags.None;
            var refs = s.References?.FirstOrDefault() ?? e?.InReplyTo ?? e?.MessageId;
            // [feature:mailthreads]
            var threads = Features.On(Features.MailThreads);
            if (threads) refs = ThreadOf(conn, account, s.References?.FirstOrDefault(), e?.InReplyTo, e?.MessageId, e?.Subject, from?.Address, to.Concat(cc),
                e?.Date ?? s.InternalDate);
            // [/feature:mailthreads]
            var date = (e?.Date ?? s.InternalDate ?? DateTimeOffset.UtcNow).ToUnixTimeMilliseconds();
            var id = (long)UserDb.Query(conn, @"INSERT INTO mail(account,folder,uid,message_id,in_reply_to,thread,subject,from_name,from_addr,recipients,date,size,
                    seen,flagged,answered,forwarded,has_att,keywords)
                VALUES($a,$f,$u,$mid,$irt,$th,$s,$fn,$fa,$rc,$d,$sz,$seen,$fl,$an,$fw,$att,$kw)
                ON CONFLICT(account,folder,uid) DO UPDATE SET seen=$seen, keywords=$kw RETURNING id", r => r.GetInt64(0),
                ("$a", account), ("$f", folder), ("$u", (long)s.UniqueId.Id), ("$mid", e?.MessageId), ("$irt", e?.InReplyTo), ("$th", refs),
                ("$s", e?.Subject ?? ""), ("$fn", string.IsNullOrEmpty(from?.Name) ? null : from!.Name), ("$fa", from?.Address),
                ("$rc", JsonSerializer.Serialize(new { to, cc }, Json)), ("$d", date), ("$sz", (long)(s.Size ?? 0)),
                ("$seen", flags.HasFlag(MessageFlags.Seen) ? 1 : 0), ("$fl", flags.HasFlag(MessageFlags.Flagged) ? 1 : 0),
                ("$an", flags.HasFlag(MessageFlags.Answered) ? 1 : 0), ("$fw", s.Keywords?.Contains("$Forwarded") == true ? 1 : 0),
                ("$att", s.Attachments?.Any() == true ? 1 : 0), ("$kw", KeywordText(s.Keywords))).First();
            // [feature:mailthreads]
            // Kam eine Antwort vor dieser Mail an, hängt sie noch an deren Message-ID: in die Unterhaltung dieser Mail holen
            if (threads && Bare(e?.MessageId) is { } own && refs is { } root && root != own)
                UserDb.Exec(conn, "UPDATE mail SET thread=$r WHERE account=$a AND thread=$m", ("$r", root), ("$a", account), ("$m", own));
            // [/feature:mailthreads]
            UserDb.Exec(conn, "DELETE FROM mail_fts WHERE rowid=$id", ("$id", id));
            UserDb.Exec(conn, "INSERT INTO mail_fts(rowid,subject,sender,recipients,body) VALUES($id,$s,$sn,$rc,'')",
                ("$id", id), ("$s", e?.Subject ?? ""), ("$sn", $"{from?.Name} {from?.Address}"),
                ("$rc", string.Join(" ", to.Concat(cc).Select(x => $"{x.Name} {x.Address}"))));
        }
        tx.Commit();
    }

    // [feature:mailthreads]
    /// <summary>Message-ID ohne spitze Klammern und Leerzeichen; leer = null.</summary>
    internal static string? Bare(string? id) =>
        string.IsNullOrWhiteSpace(id) ? null : id.Trim().Trim('<', '>').Trim() is { Length: > 0 } b ? b : null;

    private static readonly Regex SubjectPrefix = new(@"^(re|aw|wg|fw|fwd|sv|vs|antw|tr)(\[\d+\])?\s*:\s*", RegexOptions.IgnoreCase);
    private static readonly Regex ReplyPrefix = new(@"^(re|aw|sv|vs|antw)(\[\d+\])?\s*:", RegexOptions.IgnoreCase);

    /// <summary>Betreff ohne Antwort- und Weiterleitungs-Vorsätze („Re:“, „AW:“, „Fwd:“ …), klein geschrieben.</summary>
    internal static string CleanSubject(string? subject)
    {
        var t = (subject ?? "").Trim();
        for (var m = SubjectPrefix.Match(t); m.Success; m = SubjectPrefix.Match(t)) t = t[m.Length..];
        return t.Trim().ToLowerInvariant();
    }

    /// <summary>Schlüssel der Unterhaltung: erste Referenz (Wurzel), sonst die Unterhaltung der beantworteten Mail, sonst -
    /// nur bei „Re:“/„AW:“ ganz ohne Kopfzeilen - eine Mail mit gleichem Betreff aus den 30 Tagen davor, die Absender oder
    /// Empfänger mit dieser teilt; sonst die eigene Message-ID.</summary>
    internal static string? ThreadOf(SqliteConnection conn, string account, string? firstRef, string? inReplyTo, string? messageId,
        string? subject, string? from, IEnumerable<Addr> recipients, DateTimeOffset? date)
    {
        if (Bare(firstRef) is { } root) return root;
        if (Bare(inReplyTo) is { } parent)
        {
            var t = UserDb.Query(conn, "SELECT thread FROM mail WHERE account=$a AND message_id IN ($m,$b) AND thread IS NOT NULL LIMIT 1",
                r => r.GetString(0), ("$a", account), ("$m", parent), ("$b", "<" + parent + ">")).FirstOrDefault();
            return Bare(t) ?? parent;
        }
        var own = Bare(messageId);
        if (!ReplyPrefix.IsMatch((subject ?? "").TrimStart())) return own;
        var clean = CleanSubject(subject);
        if (clean.Length < 3) return own;
        var people = recipients.Select(a => (string?)a.Address).Append(from).OfType<string>().Where(a => a.Length > 0)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        var at = (date ?? DateTimeOffset.UtcNow).ToUnixTimeMilliseconds();
        var like = "%" + clean.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";
        var candidates = UserDb.Query(conn, @"SELECT thread, subject, from_addr, recipients FROM mail
                WHERE account=$a AND thread IS NOT NULL AND date BETWEEN $from AND $to AND lower(subject) LIKE $like ESCAPE '\'
                ORDER BY date DESC LIMIT 20",
            r => (Thread: r.GetString(0), Subject: r.GetString(1), From: r.IsDBNull(2) ? null : r.GetString(2), Rc: r.GetString(3)),
            ("$a", account), ("$from", at - 30L * 86_400_000), ("$to", at), ("$like", like));
        foreach (var c in candidates)
        {
            if (CleanSubject(c.Subject) != clean) continue;
            var theirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (c.From != null) theirs.Add(c.From);
            if (c.Rc.StartsWith('{') && JsonSerializer.Deserialize<Recipients>(c.Rc, Json) is { } rc)
                foreach (var a in (rc.To ?? new()).Concat(rc.Cc ?? new())) if (a.Address != null) theirs.Add(a.Address);
            // Gemeinsame Beteiligte: derselbe Betreff allein reicht nicht
            if (people.Any(theirs.Contains)) return c.Thread;
        }
        return own;
    }
    // [/feature:mailthreads]

    /// <summary>Die vollstaendige Nachricht ablegen, mit Text fuer die Suche.</summary>
    public static void StoreRaw(UserDb db, string account, string folder, uint uid, byte[] raw, MimeMessage message)
    {
        // Verschlüsselte Mails: kein Geheimtext in Vorschau und Suche, die Hülle ist kein Anhang
        var secret = OpenPgpDecrypt.IsEncrypted(message);
        var text = secret ? "" : BodyText(message);
        var preview = Preview(text);
        bool hasAtt = (!secret || message.TextBody != null) && message.Attachments.Any(a => !a.ContentType.IsMimeType("application", "pgp-signature") && !(a is MimePart p && OpenPgpMail.HiddenKey(db, message, p, junk: false)));
        var gz = Compress(raw);
        Ensure(db);
        using var conn = db.Open();
        var id = UserDb.Query(conn, "SELECT id FROM mail WHERE account=$a AND folder=$f AND uid=$u", r => r.GetInt64(0),
            ("$a", account), ("$f", folder), ("$u", (long)uid)).FirstOrDefault();
        if (id == 0) return;
        // Eine Transaktion statt vier einzelner Schreibvorgaenge: beim Nachladen vieler Inhalte greift der Sync sonst
        // fast ohne Pause nach der Sperre, und andere Schreiber (Oberflaeche, DMS) kommen nicht dazwischen
        using var tx = conn.BeginTransaction();
        UserDb.Exec(conn, "INSERT INTO mail_raw(id, raw) VALUES($id, $r) ON CONFLICT(id) DO UPDATE SET raw=$r", ("$id", id), ("$r", gz));
        UserDb.Exec(conn, "UPDATE mail SET cached=1, preview=$p, has_att=$h WHERE id=$id", ("$p", preview), ("$h", hasAtt ? 1 : 0), ("$id", id));
        UserDb.Exec(conn, "UPDATE mail_fts SET body=$b WHERE rowid=$id", ("$b", text.Length > 30_000 ? text[..30_000] : text), ("$id", id));
        UserDb.Exec(conn, "DELETE FROM mail_fetch_failed WHERE account=$a AND folder=$f AND uid=$u", ("$a", account), ("$f", folder), ("$u", (long)uid));
        tx.Commit();
    }

    /// <summary>Nur den Inhalt ablegen (fuer Messungen und Umzug).</summary>
    internal static void StoreRawRaw(SqliteConnection conn, long id, byte[] gz) =>
        UserDb.Exec(conn, "INSERT INTO mail_raw(id, raw) VALUES($id, $r) ON CONFLICT(id) DO UPDATE SET raw=$r; UPDATE mail SET cached=1 WHERE id=$id;", ("$r", gz), ("$id", id));

    public static void SetSpamScore(UserDb db, string account, string folder, uint uid, double? score) =>
        db.Exec("UPDATE mail SET spam=$s WHERE account=$a AND folder=$f AND uid=$u", ("$s", score), ("$a", account), ("$f", folder), ("$u", (long)uid));

    // Mails, deren Laden zuletzt fehlschlug, bis zum naechsten Versuch auslassen
    private const string NotFailing =
        " AND NOT EXISTS (SELECT 1 FROM mail_fetch_failed x WHERE x.account=mail.account AND x.folder=mail.folder AND x.uid=mail.uid AND x.next > $now)";

    /// <summary>Mails ohne Inhalt hier, neueste zuerst. Mit slim nur die, deren Inhalt "Schlank" behaelt.</summary>
    public static List<(uint Uid, long Size)> MissingBodies(UserDb db, string account, string folder, long maxBytes, int limit, SlimLimit? slim = null)
    {
        Ensure(db);
        var (with, keep) = slim == null ? ("", "") : ($"WITH {KeepCte} ", " AND id IN (SELECT id FROM keep)");
        return db.Query($"{with}SELECT uid, size FROM mail WHERE account=$a AND folder=$f AND cached=0 AND size <= $m{keep}{NotFailing} ORDER BY date DESC LIMIT $l",
            r => ((uint)r.GetInt64(0), r.GetInt64(1)), SlimArgs(slim, ("$a", account), ("$f", folder), ("$m", maxBytes), ("$l", limit),
            ("$now", DateTimeOffset.UtcNow.ToUnixTimeSeconds())));
    }

    /// <summary>Wie MissingBodies mit slim, aber fuer alle Ordner auf einmal - die Auswahl rechnet nur einmal.</summary>
    public static ILookup<string, (uint Uid, long Size)> MissingBodies(UserDb db, string account, long maxBytes, SlimLimit slim)
    {
        Ensure(db);
        return db.Query($"WITH {KeepCte} SELECT folder, uid, size FROM mail WHERE account=$a AND cached=0 AND size <= $m AND id IN (SELECT id FROM keep){NotFailing} ORDER BY date DESC",
                r => (Folder: r.GetString(0), Uid: (uint)r.GetInt64(1), Size: r.GetInt64(2)),
                SlimArgs(slim, ("$a", account), ("$m", maxBytes), ("$now", DateTimeOffset.UtcNow.ToUnixTimeSeconds())))
            .ToLookup(x => x.Folder, x => (x.Uid, x.Size));
    }

    public static int MissingCount(UserDb db, string account, long maxBytes, SlimLimit? slim = null)
    {
        Ensure(db);
        var (with, keep) = slim == null ? ("", "") : ($"WITH {KeepCte} ", " AND id IN (SELECT id FROM keep)");
        return Convert.ToInt32(db.Scalar($"{with}SELECT COUNT(*) FROM mail WHERE account=$a AND cached=0 AND size <= $m{keep}{NotFailing}",
            SlimArgs(slim, ("$a", account), ("$m", maxBytes), ("$now", DateTimeOffset.UtcNow.ToUnixTimeSeconds()))));
    }

    // ---------------- Speichermodus "Schlank" ----------------

    /// <summary>Grenzen fuer "Schlank": Inhalte der Mails, die seit Since (Unix-ms) kamen oder geoeffnet
    /// wurden - die juengsten zuerst, bis sie zusammen Budget Bytes erreichen (Groesse laut Server).</summary>
    public sealed record SlimLimit(long Since, long Budget)
    {
        public static SlimLimit? Of(MailAccount a, DateTimeOffset now) =>
            a.Slim ? new(now.AddDays(-a.SlimDays).ToUnixTimeMilliseconds(), a.SlimMb * 1024L * 1024L) : null;

        /// <summary>Groessere Mails nie vorab - sonst verdraengt eine einzige alle anderen.
        /// Geoeffnet bleiben sie bis zum naechsten Aufraeumen.</summary>
        public long Big => Budget / 4;
    }

    /// <summary>Welche Mails eines Kontos ihren Inhalt behalten - neu angekommene und zuletzt geoeffnete zuerst.</summary>
    private const string KeepCte = @"keep(id) AS (SELECT id FROM (
            SELECT id, SUM(size) OVER (ORDER BY MAX(date, COALESCE(opened, 0)) DESC, id DESC ROWS UNBOUNDED PRECEDING) AS run
            FROM mail WHERE account=$a AND size <= $big AND (date >= $since OR opened >= $since)) WHERE run <= $budget)";

    private static (string, object?)[] SlimArgs(SlimLimit? slim, params (string, object?)[] args) =>
        slim == null ? args : args.Concat(new (string, object?)[] { ("$since", slim.Since), ("$budget", slim.Budget), ("$big", slim.Big) }).ToArray();

    /// <summary>Aufraeumer fuer "Schlank": Inhalte und Anhaenge ausserhalb der Grenzen verwerfen. Kopfdaten,
    /// Flags und Vorschau bleiben; die Suche findet die Mail weiter ueber Kopf und Vorschau. Gibt Zahl
    /// und Bytes (komprimiert) zurueck - frei wird der Platz in der Datei erst mit UserDb.ReclaimIncremental/Compact.</summary>
    public static (int Count, long Bytes) Discard(UserDb db, string account, SlimLimit slim)
    {
        using var conn = db.Open();
        var drop = UserDb.Query(conn, $@"WITH {KeepCte} SELECT m.id, length(r.raw) FROM mail m JOIN mail_raw r ON r.id = m.id
                WHERE m.account=$a AND m.id NOT IN (SELECT id FROM keep)",
            r => (Id: r.GetInt64(0), Bytes: r.GetInt64(1)), SlimArgs(slim, ("$a", account)));
        foreach (var chunk in drop.Chunk(500))
        {
            // Nur Zahlen aus der Datenbank - direkt einsetzen geht
            var ids = string.Join(",", chunk.Select(x => x.Id));
            using var tx = conn.BeginTransaction();
            UserDb.Exec(conn, $"DELETE FROM mail_raw WHERE id IN ({ids})");
            UserDb.Exec(conn, $"UPDATE mail SET cached=0 WHERE id IN ({ids})");
            UserDb.Exec(conn, $"UPDATE mail_fts SET body=(SELECT preview FROM mail WHERE mail.id = mail_fts.rowid) WHERE rowid IN ({ids})");
            tx.Commit();
        }
        return (drop.Count, drop.Sum(x => x.Bytes));
    }

    /// <summary>Geoeffnet: der Inhalt zaehlt bei "Schlank" wieder als juengst (bleibt hier).
    /// Nur ein Hinweis fuer den Aufraeumer: ist die Datenbank gerade gesperrt, scheitert deshalb nicht das Oeffnen der Mail.</summary>
    public static void Opened(UserDb db, string account, string folder, uint uid)
    {
        try
        {
            db.Exec("UPDATE mail SET opened=$t WHERE account=$a AND folder=$f AND uid=$u",
                ("$t", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()), ("$a", account), ("$f", folder), ("$u", (long)uid));
        }
        catch (SqliteException ex) when (ex.SqliteErrorCode is 5 or 6) { /* SQLITE_BUSY/LOCKED: beim naechsten Oeffnen */ }
    }

    /// <summary>Mails ohne Inhalt und ohne Vorschau - bei "Schlank" holt der Sync nur die Vorschau.</summary>
    public static List<uint> MissingPreviews(UserDb db, string account, string folder, int limit) =>
        db.Query("SELECT uid FROM mail WHERE account=$a AND folder=$f AND cached=0 AND preview='' ORDER BY date DESC LIMIT $l",
            r => (uint)r.GetInt64(0), ("$a", account), ("$f", folder), ("$l", limit));

    /// <summary>Vorschau vom Server (ohne Inhalt) ablegen, auch fuer die Suche.</summary>
    public static void SetPreviews(UserDb db, string account, string folder, IEnumerable<(uint Uid, string? Text)> items)
    {
        using var conn = db.Open();
        using var tx = conn.BeginTransaction();
        foreach (var (uid, text) in items)
        {
            // Leer heisst "noch nicht geholt" - eine Mail ohne Text bekommt ein Leerzeichen
            var p = Preview(text ?? "");
            if (p.Length == 0) p = " ";
            var id = UserDb.Query(conn, "UPDATE mail SET preview=$p WHERE account=$a AND folder=$f AND uid=$u AND cached=0 RETURNING id",
                r => r.GetInt64(0), ("$p", p), ("$a", account), ("$f", folder), ("$u", (long)uid)).FirstOrDefault();
            if (id != 0) UserDb.Exec(conn, "UPDATE mail_fts SET body=$p WHERE rowid=$id", ("$p", p), ("$id", id));
        }
        tx.Commit();
    }

    /// <summary>Mails eines Ordners nach UID, nur die ohne Inhalt hier - fuer Treffer der Suche beim Anbieter.</summary>
    public static List<MailRow> NotCached(UserDb db, string account, string folder, IEnumerable<uint> uids)
    {
        var result = new List<MailRow>();
        foreach (var chunk in uids.Chunk(500))
            result.AddRange(db.Query($"SELECT {RowColumns} FROM mail WHERE account=$a AND folder=$f AND cached=0 AND uid IN ({string.Join(",", chunk)})",
                ReadRow, ("$a", account), ("$f", folder)));
        return result;
    }

    /// <summary>Laden fehlgeschlagen: spaeter erneut, mit wachsendem Abstand (10 min, 20 min ... hoechstens ein Tag).</summary>
    public static void BodyFailed(UserDb db, string account, string folder, uint uid)
    {
        Ensure(db);
        using var conn = db.Open();
        var tries = UserDb.Query(conn, "SELECT tries FROM mail_fetch_failed WHERE account=$a AND folder=$f AND uid=$u", r => r.GetInt32(0),
            ("$a", account), ("$f", folder), ("$u", (long)uid)).FirstOrDefault() + 1;
        var wait = TimeSpan.FromMinutes(Math.Min(24 * 60, 10 * Math.Pow(2, Math.Min(tries - 1, 10))));
        UserDb.Exec(conn, @"INSERT INTO mail_fetch_failed(account,folder,uid,tries,next) VALUES($a,$f,$u,$t,$n)
            ON CONFLICT(account,folder,uid) DO UPDATE SET tries=$t, next=$n",
            ("$a", account), ("$f", folder), ("$u", (long)uid), ("$t", tries), ("$n", (DateTimeOffset.UtcNow + wait).ToUnixTimeSeconds()));
    }

    // ---------------- Bearbeitet (Spamfilter und Regeln) ----------------

    /// <summary>Stufen in mail_processed: Weiterleitung schon raus, Kopien schon angelegt (bei
    /// Wiederholung nach einem Fehler nicht noch einmal), fertig.</summary>
    public const int StageForwarded = 1, StageCopied = 2, StageDone = 3;

    /// <summary>Schluessel einer Mail aus Message-ID, Absender und Betreff; null ohne Message-ID. Groesse und Datum gehoeren nicht
    /// hinein: Die Groesse zaehlt nicht jeder Server in jedem Ordner gleich, und ohne Kopfzeile „Date“ steht das Eingangsdatum in der Tabelle.</summary>
    internal static string? ProcessKey(string? messageId, string? subject, string? fromName, string? fromAddr)
    {
        var id = messageId?.Trim().Trim('<', '>').Trim();
        if (string.IsNullOrEmpty(id)) return null;
        static string Flat(string? v) => string.Join(' ', (v ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return KeyPrefix + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(
            Flat(fromAddr).ToLowerInvariant() + "\n" + Flat(fromName) + "\n" + Flat(subject))))[..KeyHash] + ":" + id;
    }

    /// <summary>Derselbe Schluessel aus den Kopfdaten des Servers, bevor die Mail hier eingetragen ist.</summary>
    internal static string? ProcessKey(Envelope? e)
    {
        var from = e?.From.Mailboxes.FirstOrDefault();
        return ProcessKey(e?.MessageId, e?.Subject, from?.Name, from?.Address);
    }

    private const string KeyPrefix = "m2:", OldKeyPrefix = "mid:";
    private const int KeyHash = 32;

    /// <summary>Frueherer Schluessel derselben Mail (nur die Message-ID); null, wenn es keinen gibt.</summary>
    private static string? OldKey(string key) => key.StartsWith(KeyPrefix, StringComparison.Ordinal) ? OldKeyPrefix + key[(KeyPrefix.Length + KeyHash + 1)..] : null;

    /// <summary>Ist die Mail bekannt? Ein frueherer Eintrag, zu dem hier keine Mail lag, gilt weiter, bis eine passende Mail ihn uebernimmt.</summary>
    internal static bool Known(Dictionary<string, (int Stage, int Tries)> processed, string key, out (int Stage, int Tries) entry) =>
        processed.TryGetValue(key, out entry) || OldKey(key) is { } old && processed.TryGetValue(old, out entry);

    /// <summary>Bestand vor dem neuen Schluessel: zu jeder Mail, die hier liegt (gleich in welchem Ordner), den frueheren Eintrag umschreiben.
    /// In einer Transaktion; bricht sie ab, bleibt alles beim Alten und der naechste Start holt es nach.</summary>
    private static void AdoptProcessed(UserDb db)
    {
        using var conn = db.Open();
        var found = UserDb.Query(conn, @"SELECT p.account, p.key, m.message_id, m.subject, m.from_name, m.from_addr FROM mail_processed p
                CROSS JOIN mail m INDEXED BY mail_msgid ON m.account=p.account AND m.message_id IN (substr(p.key,5), '<' || substr(p.key,5) || '>')
                WHERE p.key LIKE 'mid:%'",
            r => (Account: r.GetString(0), Old: r.GetString(1), New: ProcessKey(r.GetString(2), r.GetString(3), r.IsDBNull(4) ? null : r.GetString(4), r.IsDBNull(5) ? null : r.GetString(5))));
        if (found.Count == 0) return;
        using var tx = conn.BeginTransaction();
        foreach (var g in found.Where(x => x.New != null).GroupBy(x => (x.Account, x.Old))) Adopt(conn, g.Key.Account, g.Key.Old, g.Select(x => x.New!).Distinct());
        tx.Commit();
    }

    /// <summary>Wie oben fuer Mails, die erst nach der Umstellung wieder auftauchen; <paramref name="processed"/> bekommt den neuen Stand.</summary>
    internal static void AdoptProcessed(UserDb db, string account, IEnumerable<string> keys, Dictionary<string, (int Stage, int Tries)> processed)
    {
        var found = keys.Distinct().Where(k => !processed.ContainsKey(k) && OldKey(k) is { } old && processed.ContainsKey(old)).ToList();
        if (found.Count == 0) return;
        using var conn = db.Open();
        using var tx = conn.BeginTransaction();
        foreach (var g in found.GroupBy(k => OldKey(k)!))
        {
            Adopt(conn, account, g.Key, g);
            foreach (var k in g) processed[k] = processed[g.Key];
            processed.Remove(g.Key);
        }
        tx.Commit();
    }

    private static void Adopt(SqliteConnection conn, string account, string old, IEnumerable<string> keys)
    {
        foreach (var k in keys)
            UserDb.Exec(conn, @"INSERT INTO mail_processed(account,key,stage,tries,at) SELECT account,$k,stage,tries,at FROM mail_processed WHERE account=$a AND key=$o
                ON CONFLICT(account,key) DO UPDATE SET stage=MAX(stage,excluded.stage)", ("$k", k), ("$a", account), ("$o", old));
        UserDb.Exec(conn, "DELETE FROM mail_processed WHERE account=$a AND key=$o", ("$a", account), ("$o", old));
    }

    /// <summary>Schluessel je Mail, ueber Ordner und Verschieben hinweg gleich (ProcessKey);
    /// ohne Message-ID ein Hash aus Betreff, Datum und Absender.</summary>
    public static Dictionary<uint, string> ProcessKeys(UserDb db, string account, string folder, uint? onlyUid = null)
    {
        var result = new Dictionary<uint, string>();
        (string, object?)[] args = onlyUid is uint uidFilter
            ? [("$a", account), ("$f", folder), ("$u", (long)uidFilter)]
            : [("$a", account), ("$f", folder)];
        foreach (var (uid, mid, subject, date, from, name) in db.Query("SELECT uid, message_id, subject, date, from_addr, from_name FROM mail WHERE account=$a AND folder=$f" + (onlyUid.HasValue ? " AND uid=$u" : ""),
                     r => ((uint)r.GetInt64(0), r.IsDBNull(1) ? null : r.GetString(1), r.GetString(2), r.GetInt64(3), r.IsDBNull(4) ? null : r.GetString(4), r.IsDBNull(5) ? null : r.GetString(5)),
                     args))
        {
            result[uid] = ProcessKey(mid, subject, name, from)
                ?? "h:" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
                    System.Text.Encoding.UTF8.GetBytes(subject + "|" + date + "|" + from)))[..32];
        }
        return result;
    }

    /// <summary>Stufe und Fehlversuche der bekannten Schluessel eines Kontos.</summary>
    public static Dictionary<string, (int Stage, int Tries)> Processed(UserDb db, string account)
    {
        Ensure(db);
        return db.Query("SELECT key, stage, tries FROM mail_processed WHERE account=$a", r => (Key: r.GetString(0), Stage: r.GetInt32(1), Tries: r.GetInt32(2)), ("$a", account))
            .ToDictionary(x => x.Key, x => (x.Stage, x.Tries));
    }

    public static void SetProcessed(UserDb db, string account, IEnumerable<string> keys, int stage)
    {
        Ensure(db);
        using var conn = db.Open();
        using var tx = conn.BeginTransaction();
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        foreach (var k in keys)
            UserDb.Exec(conn, @"INSERT INTO mail_processed(account,key,stage,tries,at) VALUES($a,$k,$s,0,$t)
                ON CONFLICT(account,key) DO UPDATE SET stage=MAX(stage,$s), at=$t", ("$a", account), ("$k", k), ("$s", stage), ("$t", now));
        tx.Commit();
    }

    /// <summary>Fehlversuch zaehlen; gibt die Zahl der Versuche zurueck.</summary>
    public static int ProcessFailed(UserDb db, string account, string key)
    {
        Ensure(db);
        using var conn = db.Open();
        UserDb.Exec(conn, @"INSERT INTO mail_processed(account,key,stage,tries,at) VALUES($a,$k,0,1,$t)
            ON CONFLICT(account,key) DO UPDATE SET tries=tries+1, at=$t", ("$a", account), ("$k", key), ("$t", DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
        return UserDb.Query(conn, "SELECT tries FROM mail_processed WHERE account=$a AND key=$k", r => r.GetInt32(0), ("$a", account), ("$k", key)).First();
    }

    /// <summary>Alte Eintraege wegraeumen.</summary>
    public static void PruneProcessed(UserDb db, TimeSpan age)
    {
        Ensure(db);
        db.Exec("DELETE FROM mail_processed WHERE at < $t", ("$t", (DateTimeOffset.UtcNow - age).ToUnixTimeSeconds()));
    }

    /// <summary>Flags vieler Mails vom Server uebernehmen (voller Abgleich): nur Mails, deren Stand sich hier unterscheidet, in
    /// Portionen je eine Transaktion, dazwischen eine kurze Pause. Eine Schleife aus Einzel-Updates ohne Pause liess bei
    /// Zehntausenden Mails andere Schreiber (Oberflaeche, DMS) bis zur Zeitgrenze warten ("database is locked").</summary>
    public static async Task<int> ApplyFlagsAsync(UserDb db, string account, string folder,
        IEnumerable<(uint Uid, MessageFlags Flags, IEnumerable<string>? Keywords)> items, CancellationToken ct = default)
    {
        var here = db.Query("SELECT uid, seen, flagged, answered, keywords FROM mail WHERE account=$a AND folder=$f",
                r => (Uid: (uint)r.GetInt64(0), Seen: r.GetInt64(1) != 0, Flagged: r.GetInt64(2) != 0, Answered: r.GetInt64(3) != 0, Keywords: r.GetString(4)),
                ("$a", account), ("$f", folder))
            .ToDictionary(x => x.Uid);
        var todo = new List<(uint Uid, bool Seen, bool Flagged, bool Answered, string? Keywords)>();
        foreach (var (uid, flags, keywords) in items)
        {
            if (!here.TryGetValue(uid, out var h)) continue;
            var kw = keywords == null ? null : KeywordText(keywords);
            bool seen = flags.HasFlag(MessageFlags.Seen), flagged = flags.HasFlag(MessageFlags.Flagged), answered = flags.HasFlag(MessageFlags.Answered);
            if (h.Seen == seen && h.Flagged == flagged && h.Answered == answered && (kw == null || kw == h.Keywords)) continue;
            todo.Add((uid, seen, flagged, answered, kw));
        }
        bool first = true;
        foreach (var chunk in todo.Chunk(UserDb.WriteChunk))
        {
            if (!first) await Task.Delay(UserDb.Breather, ct);
            first = false;
            using var conn = db.Open();
            using var tx = conn.BeginTransaction();
            foreach (var x in chunk)
                UserDb.Exec(conn, "UPDATE mail SET seen=$s, flagged=$f, answered=$an, keywords=COALESCE($kw, keywords) WHERE account=$a AND folder=$fo AND uid=$u",
                    ("$s", x.Seen ? 1 : 0), ("$f", x.Flagged ? 1 : 0), ("$an", x.Answered ? 1 : 0), ("$kw", x.Keywords),
                    ("$a", account), ("$fo", folder), ("$u", (long)x.Uid));
            tx.Commit();
        }
        return todo.Count;
    }

    public static void SetFlags(UserDb db, string account, string folder, uint uid, MessageFlags flags, IEnumerable<string>? keywords = null)
    {
        db.Exec("UPDATE mail SET seen=$s, flagged=$f, answered=$an, keywords=COALESCE($kw, keywords) WHERE account=$a AND folder=$fo AND uid=$u",
            ("$s", flags.HasFlag(MessageFlags.Seen) ? 1 : 0), ("$f", flags.HasFlag(MessageFlags.Flagged) ? 1 : 0),
            ("$an", flags.HasFlag(MessageFlags.Answered) ? 1 : 0), ("$kw", keywords == null ? null : KeywordText(keywords)),
            ("$a", account), ("$fo", folder), ("$u", (long)uid));
    }

    /// <summary>Nur unsere Kategorien (dm_...) und $Label1..5 merken - Systemschlagworte wie $Forwarded nicht.</summary>
    private static string KeywordText(IEnumerable<string>? keywords)
    {
        var list = (keywords ?? Enumerable.Empty<string>())
            .Where(k => k.StartsWith("dm_", StringComparison.OrdinalIgnoreCase) || k.StartsWith("$label", StringComparison.OrdinalIgnoreCase))
            .Select(k => k.ToLowerInvariant()).Distinct().ToList();
        return list.Count == 0 ? "" : " " + string.Join(" ", list) + " ";
    }

    public static void SetKeyword(UserDb db, string account, string folder, IEnumerable<uint> uids, string key, bool on)
    {
        using var conn = db.Open();
        using var tx = conn.BeginTransaction();
        foreach (var uid in uids)
        {
            var current = UserDb.Query(conn, "SELECT keywords FROM mail WHERE account=$a AND folder=$f AND uid=$u", r => r.GetString(0),
                ("$a", account), ("$f", folder), ("$u", (long)uid)).FirstOrDefault();
            if (current == null) continue;
            var set = current.Split(' ', StringSplitOptions.RemoveEmptyEntries).ToHashSet();
            if (on) set.Add(key); else set.Remove(key);
            UserDb.Exec(conn, "UPDATE mail SET keywords=$k WHERE account=$a AND folder=$f AND uid=$u",
                ("$k", KeywordText(set)), ("$a", account), ("$f", folder), ("$u", (long)uid));
        }
        tx.Commit();
    }

    public static void SetFlag(UserDb db, string account, string folder, IEnumerable<uint> uids, string column, bool value)
    {
        if (column is not ("seen" or "flagged" or "answered" or "forwarded")) throw new ArgumentException(column);
        using var conn = db.Open();
        using var tx = conn.BeginTransaction();
        foreach (var uid in uids)
            UserDb.Exec(conn, $"UPDATE mail SET {column}=$v WHERE account=$a AND folder=$f AND uid=$u",
                ("$v", value ? 1 : 0), ("$a", account), ("$f", folder), ("$u", (long)uid));
        tx.Commit();
        RecountUnread(conn, account, folder);
    }

    /// <summary>Ungelesen-Zaehler nach einer Aenderung hier - bis der naechste
    /// Sync den Wert vom Server bringt.</summary>
    private static void RecountUnread(SqliteConnection conn, string account, string folder)
    {
        var local = UserDb.Query(conn, "SELECT COUNT(*) FROM mail WHERE account=$a AND folder=$f AND seen=0", r => r.GetInt32(0), ("$a", account), ("$f", folder)).First();
        // Bei "nur N Monate" kann der Server mehr Ungelesene haben als hier liegen - dann den Unterschied behalten
        var known = UserDb.Query(conn, "SELECT value FROM kv WHERE key=$k", r => r.GetString(0), ("$k", $"mail.{account}.outside.{folder}")).FirstOrDefault();
        UserDb.Exec(conn, "UPDATE mail_folders SET unread=$u WHERE account=$a AND path=$f",
            ("$u", local + (int.TryParse(known, out var k) ? k : 0)), ("$a", account), ("$f", folder));
    }

    /// <summary>Ganzer Ordner gelesen - auch der Zaehler fuer Mails ausserhalb des Sync-Zeitraums.</summary>
    public static void MarkFolderRead(UserDb db, string account, string folder)
    {
        using var conn = db.Open();
        UserDb.Exec(conn, "UPDATE mail SET seen=1 WHERE account=$a AND folder=$f AND seen=0", ("$a", account), ("$f", folder));
        UserDb.Exec(conn, "DELETE FROM kv WHERE key=$k", ("$k", $"mail.{account}.outside.{folder}"));
        UserDb.Exec(conn, "UPDATE mail_folders SET unread=0 WHERE account=$a AND path=$f", ("$a", account), ("$f", folder));
    }

    public static void Delete(UserDb db, string account, string folder, IEnumerable<uint> uids)
    {
        Ensure(db);
        using var conn = db.Open();
        // In Portionen: viele auf einmal (Ordner auf dem Server geleert) sperrten die Datenbank sonst lange am Stueck
        foreach (var chunk in uids.Chunk(UserDb.WriteChunk))
        {
            using var tx = conn.BeginTransaction();
            foreach (var uid in chunk)
            {
                UserDb.Exec(conn, "DELETE FROM mail_fts WHERE rowid IN (SELECT id FROM mail WHERE account=$a AND folder=$f AND uid=$u)",
                    ("$a", account), ("$f", folder), ("$u", (long)uid));
                UserDb.Exec(conn, "DELETE FROM mail WHERE account=$a AND folder=$f AND uid=$u", ("$a", account), ("$f", folder), ("$u", (long)uid));
                UserDb.Exec(conn, "DELETE FROM mail_fetch_failed WHERE account=$a AND folder=$f AND uid=$u", ("$a", account), ("$f", folder), ("$u", (long)uid));
            }
            tx.Commit();
        }
        RecountUnread(conn, account, folder);
    }

    internal const string RowColumns =
        "id,account,folder,uid,message_id,subject,from_name,from_addr,recipients,date,size,seen,flagged,answered,forwarded,has_att,preview,spam,cached,keywords,focus";

    /// <summary>Mails nach einer eigenen Bedingung (Spalten der Tabelle mail) (etwa Mails ohne Antwort).</summary>
    internal static List<MailRow> Rows(UserDb db, string where, params (string, object?)[] args) =>
        db.Query($"SELECT {RowColumns} FROM mail WHERE {where}", ReadRow, args);

    /// <summary>Dieselben Spalten mit Tabellenkuerzel "m." - jede einzeln, nicht per Ersetzen (uid, message_id).</summary>
    internal static readonly string Prefixed = string.Join(",", RowColumns.Split(',').Select(c => "m." + c.Trim()));

    internal static MailRow ReadRow(SqliteDataReader r)
    {
        var json = r.GetString(8);
        // Vorgabe der Spalte ist "[]" - nur ein Objekt enthaelt Empfaenger
        var rc = json.StartsWith('{') ? JsonSerializer.Deserialize<Recipients>(json, Json) ?? new Recipients() : new Recipients();
        return new MailRow(r.GetInt64(0), r.GetString(1), r.GetString(2), (uint)r.GetInt64(3), r.IsDBNull(4) ? null : r.GetString(4),
            r.GetString(5), r.IsDBNull(7) ? null : new Addr(r.IsDBNull(6) ? null : r.GetString(6), r.GetString(7)),
            rc.To ?? new(), rc.Cc ?? new(), DateTimeOffset.FromUnixTimeMilliseconds(r.GetInt64(9)), r.GetInt64(10),
            r.GetInt64(11) != 0, r.GetInt64(12) != 0, r.GetInt64(13) != 0, r.GetInt64(14) != 0, r.GetInt64(15) != 0,
            r.GetString(16), r.IsDBNull(17) ? null : r.GetDouble(17), r.GetInt64(18) != 0,
            r.GetString(19).Split(' ', StringSplitOptions.RemoveEmptyEntries).ToList(), r.IsDBNull(20) ? null : r.GetInt64(20) != 0);
    }

    private sealed class Recipients
    {
        public List<Addr>? To { get; set; }
        public List<Addr>? Cc { get; set; }
    }

    /// <summary>Kein Ordner auf dem Server: alle gekennzeichneten Mails eines Kontos (wie "Markiert" bei Proton).</summary>
    public const string FlaggedFolder = "__flagged";

    /// <summary>Kein Ordner auf dem Server: die Posteingaenge aller Konten zusammen ("Alle Posteingaenge").</summary>
    public const string UnifiedFolder = "__unified";

    /// <summary>Konten, deren Posteingang zu „Alle Posteingänge“ gehört (ohne die abgewählten, Kennung „unifiedpick“).</summary>
    public static List<MailAccount> UnifiedAccounts(UserSettings settings) =>
        settings.ActiveMailAccounts().Where(a => a.InUnified || !Features.On(Features.UnifiedPick)).ToList();

    private const string NotDeleted =
        " AND NOT EXISTS (SELECT 1 FROM mail_folders mf WHERE mf.account=mail.account AND mf.path=mail.folder AND mf.special IN ('trash','junk'))";

    /// <summary>Prio-Posteingang: Mails als Relevant (true) oder Sonstige einordnen.</summary>
    public static void SetFocus(UserDb db, string account, string folder, IEnumerable<uint> uids, bool focused)
    {
        foreach (var uid in uids)
            db.Exec("UPDATE mail SET focus=$v WHERE account=$a AND folder=$f AND uid=$u",
                ("$v", focused ? 1 : 0), ("$a", account), ("$f", folder), ("$u", (long)uid));
    }

    /// <summary>Prio-Posteingang: viele Mails auf einmal einordnen, in einer Schreibtransaktion.</summary>
    public static void SetFocus(UserDb db, string account, string folder, IReadOnlyCollection<(uint Uid, bool Focused)> items)
    {
        if (items.Count == 0) return;
        using var w = db.BeginWrite();
        foreach (var (uid, focused) in items)
            UserDb.Exec(w.Conn, "UPDATE mail SET focus=$v WHERE account=$a AND folder=$f AND uid=$u",
                ("$v", focused ? 1 : 0), ("$a", account), ("$f", folder), ("$u", (long)uid));
        w.Commit();
    }

    /// <summary>Ungelesene in Relevant und Sonstige - fuer die Reiter ueber der Liste.</summary>
    public static (int Focused, int Other) FocusUnread(UserDb db, string account, string folder) =>
        db.Query("SELECT COALESCE(SUM(COALESCE(focus,1)=1),0), COALESCE(SUM(focus=0),0) FROM mail WHERE account=$a AND folder=$f AND seen=0",
            r => (r.GetInt32(0), r.GetInt32(1)), ("$a", account), ("$f", folder)).First();

    /// <summary>Alle in Relevant und Sonstige - wenn der Posteingang die Gesamtzahl zeigt.</summary>
    public static (int Focused, int Other) FocusTotal(UserDb db, string account, string folder) =>
        db.Query("SELECT COALESCE(SUM(COALESCE(focus,1)=1),0), COALESCE(SUM(focus=0),0) FROM mail WHERE account=$a AND folder=$f",
            r => (r.GetInt32(0), r.GetInt32(1)), ("$a", account), ("$f", folder)).First();

    public static (int Total, int Unread) FlaggedCounts(UserDb db, string account) =>
        db.Query($"SELECT COUNT(*), COALESCE(SUM(seen=0),0) FROM mail WHERE account=$a AND flagged=1{NotDeleted}",
            r => (r.GetInt32(0), r.GetInt32(1)), ("$a", account)).First();

    /// <summary>Reihenfolge der Mailliste: "newest" (Vorgabe), "oldest", "from", "subject", "size", "attachment", "unread", "flagged".
    /// Gleiche Werte werden nach Datum, neueste zuerst, geordnet. <paramref name="p"/> ist das Tabellenkuerzel samt Punkt.</summary>
    public static string OrderBy(string? sort, string p = "") => sort switch
    {
        "oldest" => $"{p}date ASC, {p}id ASC",
        "from" => $"COALESCE(NULLIF({p}from_name,''), {p}from_addr) COLLATE NOCASE ASC, {p}date DESC",
        "subject" => $"{p}subject COLLATE NOCASE ASC, {p}date DESC",
        "size" => $"{p}size DESC, {p}date DESC",
        "attachment" => $"{p}has_att DESC, {p}date DESC",
        "unread" => $"{p}seen ASC, {p}date DESC",
        "flagged" => $"{p}flagged DESC, {p}date DESC",
        // [feature:mailtocolumn]
        // Spalte „An“: Catchall-Alias, sonst der erste Empfänger (mail_alias_hit legt ToSort/ToWhere vorher an)
        "to" when ToOn => $"{ToKey(p)} COLLATE NOCASE ASC, {p}date DESC",
        // [/feature:mailtocolumn]
        _ => $"{p}date DESC",
    };

    // [feature:mailtocolumn]
    /// <summary>Spalte „An“ eingeschaltet: nur dann sortiert und filtert der Server danach.</summary>
    private static bool ToOn => Features.On(Features.MailToColumn);

    /// <summary>Wert der Spalte „An“ in SQL: Catchall-Alias der Mail, sonst die erste Adresse in An.</summary>
    private static string ToKey(string p)
    {
        // Ohne Kürzel (MailStore.List) die Tabelle nennen - sonst meint message_id in der Unterabfrage die Spalte von h
        var q = p.Length == 0 ? "mail." : p;
        return $"COALESCE((SELECT h.alias FROM mail_alias_hit h WHERE h.message_id={q}message_id), json_extract({q}recipients, '$.to[0].address'), '')";
    }

    /// <summary>Filter „An: Adresse“ - an diese Adresse oder diesen Catchall-Alias gegangen.</summary>
    private static string ToWhere(string p, string param) =>
        $"({p}recipients LIKE '%' || {param} || '%' OR {p}message_id IN (SELECT h.message_id FROM mail_alias_hit h WHERE h.alias={param}))";

    /// <summary>Sortieren und Filtern nach „An“ brauchen die Tabelle mail_alias_hit (auch ohne Catchall-Aliase).</summary>
    private static void ToReady(UserDb db, string? filter, string? sort)
    {
        if (ToOn && (sort == "to" || filter?.StartsWith(ToPrefix) == true)) CatchallAliases.Ensure(db);
    }

    /// <summary>Filter der Spalte „An“: „to:adresse“.</summary>
    public const string ToPrefix = "to:";
    // [/feature:mailtocolumn]

    public static (int Total, List<MailRow> Items) List(UserDb db, string account, string folder, int page, int size, string? filter, string? sort = null)
    {
        var (where, args) = ListWhere(db, account, folder, filter, sort);
        var total = Convert.ToInt32(db.Scalar($"SELECT COUNT(*) FROM mail WHERE {where}", args));
        var items = db.Query($"SELECT {RowColumns} FROM mail WHERE {where} ORDER BY {OrderBy(sort)} LIMIT $n OFFSET $o", ReadRow,
            [.. args, ("$n", size), ("$o", page * size)]);
        return (total, items);
    }

    /// <summary>
    /// Alle Posteingänge: dieselben Zeilen, Anzahl und Ungelesenen wie Query über die Posteingänge, aber je Posteingang über
    /// den Index (mail_list, mail_unseen) - Query musste dafür alle Mails aller Posteingänge lesen und sortieren.
    /// Andere Reihenfolgen als nach Datum laufen weiter über Query.
    /// </summary>
    public static (int Total, int Unread, List<MailRow> Items) Unified(UserDb db, IReadOnlyList<(string Account, string Folder)> inboxes,
        int page, int size, string? filter, string? sort)
    {
        if (inboxes.Count == 0) return (0, 0, []);
        if (sort is not (null or "" or "newest" or "oldest"))
            return Query(db, new MailCriteria { Folders = inboxes.Select(i => i.Account + "|" + i.Folder).ToList() }, page, size, filter, sort);
        int total = 0, unread = 0;
        var rows = new List<MailRow>();
        var take = (page + 1) * size;
        foreach (var (account, folder) in inboxes)
        {
            var (where, args) = ListWhere(db, account, folder, filter, sort);
            total += Convert.ToInt32(db.Scalar($"SELECT COUNT(*) FROM mail WHERE {where}", args));
            unread += Convert.ToInt32(db.Scalar($"SELECT COUNT(*) FROM mail WHERE {where} AND seen=0", args));
            rows.AddRange(db.Query($"SELECT {RowColumns} FROM mail WHERE {where} ORDER BY {OrderBy(sort)} LIMIT $n", ReadRow, [.. args, ("$n", take)]));
        }
        var ordered = sort == "oldest" ? rows.OrderBy(r => r.Date).ThenBy(r => r.Id) : rows.OrderByDescending(r => r.Date).ThenByDescending(r => r.Id);
        return (total, unread, ordered.Skip(page * size).Take(size).ToList());
    }

    // [feature:mailthreads]
    /// <summary>Ansicht „Als Unterhaltungen“: je Unterhaltung im Ordner eine Zeile (ihre neueste Mail dort), nach Datum der
    /// neuesten Mail geordnet. Anzahl und Ungelesene zählen kontoweit (auch Gesendet), ohne Papierkorb und Junk;
    /// dieselbe Mail in zwei Ordnern zählt einmal.</summary>
    public static (int Total, List<MailRow> Items) Threads(UserDb db, string account, string folder, int page, int size, string? filter, string? sort = null)
    {
        var (aliasScope, aliasArgs) = ThreadAliasScope(db, account, folder);
        var view = aliasScope.Length > 0 && folder.StartsWith("ca:", StringComparison.Ordinal);
        var (where, args) = ListWhere(db, account, folder, filter, sort, view ? "account=$a" + NotDeleted + aliasScope : null);
        if (view) args = [.. args, .. aliasArgs];
        const string key = "COALESCE(thread, 'id:' || id)";
        var total = Convert.ToInt32(db.Scalar($"SELECT COUNT(DISTINCT {key}) FROM mail WHERE {where}", args));
        // Ohne eigenen Spaltenwert liefert SQLite bei MAX() die übrigen Spalten der Zeile mit dem größten Datum
        var heads = db.Query($@"SELECT {key} AS k, id, MAX(date) AS d FROM mail WHERE {where} GROUP BY k
                ORDER BY d {(sort == "oldest" ? "ASC" : "DESC")} LIMIT $n OFFSET $o",
            r => (Key: r.GetString(0), Id: r.GetInt64(1)), [.. args, ("$n", size), ("$o", page * size)]);
        if (heads.Count == 0) return (total, new());
        var rows = db.Query($"SELECT {RowColumns} FROM mail WHERE id IN ({string.Join(",", heads.Select(h => h.Id))})", ReadRow).ToDictionary(r => r.Id);
        var items = new List<MailRow>();
        foreach (var (k, id) in heads)
        {
            if (!rows.TryGetValue(id, out var row)) continue;
            var (count, unread) = k.StartsWith("id:") ? (1, row.Seen ? 0 : 1) : db.Query($@"SELECT COUNT(DISTINCT COALESCE(message_id, 'id:' || id)),
                    COUNT(DISTINCT CASE WHEN seen=0 THEN COALESCE(message_id, 'id:' || id) END)
                FROM mail WHERE account=$a AND thread=$k AND (folder=$f OR (1{NotDeleted})){aliasScope}", r => (r.GetInt32(0), r.GetInt32(1)),
                [("$a", account), ("$k", k), ("$f", folder), .. aliasArgs]).First();
            items.Add(row with { ThreadKey = k, ThreadCount = Math.Max(1, count), ThreadUnread = unread });
        }
        return (total, items);
    }

    /// <summary>Alle Mails einer Unterhaltung im Konto, neueste zuerst - auch eigene Antworten aus „Gesendet“. Papierkorb und
    /// Junk nur, wenn die Liste gerade diesen Ordner zeigt; dieselbe Mail in mehreren Ordnern einmal (der gezeigte Ordner zuerst).</summary>
    public static List<MailRow> Conversation(UserDb db, string account, string key, string? folder)
    {
        var (aliasScope, aliasArgs) = ThreadAliasScope(db, account, folder);
        if (key.StartsWith("id:"))
            return long.TryParse(key[3..], out var id) ? Rows(db, "account=$a AND id=$i" + aliasScope,
                [("$a", account), ("$i", id), ("$f", folder), .. aliasArgs]) : new();
        var all = Rows(db, $"account=$a AND thread=$k AND (folder=$f OR (1{NotDeleted})){aliasScope} ORDER BY date DESC, id DESC LIMIT 500",
            [("$a", account), ("$k", key), ("$f", folder), .. aliasArgs]);
        return all.GroupBy(r => Bare(r.MessageId) ?? "id:" + r.Id)
            .Select(g => g.OrderByDescending(r => r.Folder == folder).ThenByDescending(r => r.Folder == "INBOX").First())
            .OrderByDescending(r => r.Date).ThenByDescending(r => r.Id).ToList();
    }

    private static (string Scope, (string, object?)[] Args) ThreadAliasScope(UserDb db, string account, string? folder)
    {
        if (folder == null) return ("", []);
        // [feature:catchalldomains]
        if (CatchallAliases.View(db, folder) is { } view && view.Accounts?.Contains(account) == true && view.Aliases?.SingleOrDefault() is { } key)
        {
            CatchallAliases.Ensure(db);
            var matches = key.StartsWith('@') ? "substr(h.alias,-length($threadAlias))=$threadAlias" : "h.alias=$threadAlias";
            return ($" AND EXISTS (SELECT 1 FROM mail_alias_hit h WHERE h.message_id=mail.message_id AND {matches})"
                + " AND NOT EXISTS (SELECT 1 FROM mail_folders mf WHERE mf.account=mail.account AND mf.path=mail.folder AND mf.special='drafts')",
                [("$threadAlias", key)]);
        }
        // [/feature:catchalldomains]
        var config = CatchallAliases.Load(db);
        if (!CatchallAliases.ActiveFor(config, account)) return ("", []);
        var domains = CatchallAliases.DomainsOf(config, account);
        var alias = CatchallAliases.List(db).FirstOrDefault(a => a.Folder == folder && domains.Contains(CatchallAliases.DomainOf(a.Address)));
        if (alias == null) return ("", []);
        return (" AND (folder=$f OR NOT EXISTS (SELECT 1 FROM mail_alias_hit h WHERE h.message_id=mail.message_id AND h.alias<>$threadAlias))",
            [("$threadAlias", alias.Address)]);
    }
    // [/feature:mailthreads]

    /// <summary>Bedingung der Mailliste (Ordner bzw. „Markiert“ samt Filter) und ihre Parameter.</summary>
    private static (string Where, (string, object?)[] Args) ListWhere(UserDb db, string account, string folder, string? filter, string? sort, string? scopeOverride = null)
    {
        var scope = scopeOverride ?? (folder == FlaggedFolder ? "account=$a AND flagged=1" + NotDeleted : "account=$a AND folder=$f");
        var where = scope + filter switch
        {
            "unread" => " AND seen=0",
            "flagged" => " AND flagged=1",
            "attachments" => " AND has_att=1",
            // Prio-Posteingang: noch nicht eingeordnet zaehlt als Relevant
            "focused" => " AND COALESCE(focus,1)=1",
            "other" => " AND focus=0",
            // Kategorie: "cat:dm_rechnung"
            var f when f != null && f.StartsWith("cat:") => " AND keywords LIKE $kw",
            // [feature:mailtocolumn]
            var f when ToOn && f != null && f.StartsWith(ToPrefix) => " AND " + ToWhere("", "$to"),
            // [/feature:mailtocolumn]
            // [feature:mailavatarfilter]
            var f when f != null && f.StartsWith(FromPrefix) => " AND lower(from_addr)=$from",
            // [/feature:mailavatarfilter]
            _ => ""
        };
        var kw = filter != null && filter.StartsWith("cat:") ? "% " + filter[4..].ToLowerInvariant() + " %" : null;
        string? toAddr = null;
        // [feature:mailtocolumn]
        ToReady(db, filter, sort);
        toAddr = ToOn && filter != null && filter.StartsWith(ToPrefix) ? filter[ToPrefix.Length..].Trim().ToLowerInvariant() : null;
        // [/feature:mailtocolumn]
        string? fromAddr = null;
        // [feature:mailavatarfilter]
        fromAddr = filter != null && filter.StartsWith(FromPrefix) ? filter[FromPrefix.Length..].Trim().ToLowerInvariant() : null;
        // [/feature:mailavatarfilter]
        return (where, [("$a", account), ("$f", folder), ("$kw", kw), ("$to", toAddr), ("$from", fromAddr)]);
    }

    // ---------------- E-Mail-Nachverfolgung ----------------
    // Gekennzeichnete Mails (IMAP \Flagged) sind Aufgaben; das Faelligkeitsdatum steht hier,
    // je Konto nach Message-ID - es bleibt also, wenn die Mail verschoben wird.

    public static void SetFollowUpDue(UserDb db, string account, string folder, IEnumerable<uint> uids, string? due)
    {
        Ensure(db);
        foreach (var uid in uids)
        {
            var mid = db.Scalar("SELECT message_id FROM mail WHERE account=$a AND folder=$f AND uid=$u",
                ("$a", account), ("$f", folder), ("$u", (long)uid)) as string;
            if (string.IsNullOrEmpty(mid)) continue;
            db.Exec("INSERT INTO mail_followup(account,message_id,due) VALUES($a,$m,$d) ON CONFLICT(account,message_id) DO UPDATE SET due=$d",
                ("$a", account), ("$m", mid), ("$d", due));
        }
    }

    /// <summary>Alle gekennzeichneten Mails (ohne Papierkorb, Junk, Entwuerfe) mit Faelligkeit.</summary>
    public static List<(MailRow Mail, string? Due)> FollowUps(UserDb db, int limit = 500, IReadOnlySet<string>? hidden = null)
    {
        Ensure(db);
        var (_, _, items) = Query(db, new MailCriteria { Flagged = true }, 0, limit, hidden: hidden);
        var dues = db.Query("SELECT account, message_id, due FROM mail_followup WHERE due IS NOT NULL",
            r => (r.GetString(0) + "\n" + r.GetString(1), r.GetString(2))).ToDictionary(x => x.Item1, x => x.Item2);
        return items.Select(m => (m, m.MessageId != null && dues.TryGetValue(m.Account + "\n" + m.MessageId, out var d) ? d : null)).ToList();
    }

    public const string SearchPrefix = "sf:";
    public const string CategoryPrefix = "cat:";
    // [feature:mailavatarfilter]
    /// <summary>Filter nach Absender (Klick auf Bild oder Namen in der Liste): „from:adresse“.</summary>
    public const string FromPrefix = "from:";
    // [/feature:mailavatarfilter]

    /// <summary>Mails nach Kriterien ueber alle Konten - fuer Suchordner und Kategorie-Ordner. Konten in <paramref name="hidden"/>
    /// (deaktiviert) bleiben aussen vor.</summary>
    public static (int Total, int Unread, List<MailRow> Items) Query(UserDb db, MailCriteria c, int page, int size, string? filter = null, string? sort = null,
        IReadOnlySet<string>? hidden = null)
    {
        var where = new List<string>();
        var args = new List<(string, object?)>();
        string P(object? v) { var n = "$p" + args.Count; args.Add((n, v)); return n; }

        var join = "";
        if (!string.IsNullOrWhiteSpace(c.Text) && FtsQuery(c.Text) is { Length: > 0 } match)
        {
            join = " JOIN mail_fts ON mail_fts.rowid = m.id";
            where.Add("mail_fts MATCH " + P(match));
        }
        if (c.Accounts is { Count: > 0 }) where.Add("m.account IN (" + string.Join(",", c.Accounts.Select(a => P(a))) + ")");
        if (hidden is { Count: > 0 }) where.Add("m.account NOT IN (" + string.Join(",", hidden.Select(a => P(a))) + ")");
        if (c.Folders is { Count: > 0 })
            where.Add("(" + string.Join(" OR ", c.Folders.Select(f => f.Split('|', 2)).Where(x => x.Length == 2)
                .Select(x => $"(m.account={P(x[0])} AND m.folder={P(x[1])})")) + ")");
        if (c.Categories is { Count: > 0 })
            where.Add("(" + string.Join(" OR ", c.Categories.Select(k => "m.keywords LIKE " + P("% " + k.ToLowerInvariant() + " %"))) + ")");
        if (c.Days is int days && days > 0) where.Add("m.date >= " + P(DateTimeOffset.UtcNow.AddDays(-days).ToUnixTimeMilliseconds()));
        if (DateTime.TryParse(c.From, out var from)) where.Add("m.date >= " + P(new DateTimeOffset(from.Date).ToUnixTimeMilliseconds()));
        if (DateTime.TryParse(c.To, out var to)) where.Add("m.date < " + P(new DateTimeOffset(to.Date.AddDays(1)).ToUnixTimeMilliseconds()));
        if (c.Unread || filter == "unread") where.Add("m.seen=0");
        if (c.Flagged || filter == "flagged") where.Add("m.flagged=1");
        if (c.Attachments || filter == "attachments") where.Add("m.has_att=1");
        if (filter != null && filter.StartsWith(CategoryPrefix)) where.Add("m.keywords LIKE " + P("% " + filter[4..].ToLowerInvariant() + " %"));
        // [feature:mailavatarfilter]
        if (filter != null && filter.StartsWith(FromPrefix)) where.Add("lower(m.from_addr)=" + P(filter[FromPrefix.Length..].Trim().ToLowerInvariant()));
        // [/feature:mailavatarfilter]
        // [feature:mailtocolumn]
        ToReady(db, filter, sort);
        if (ToOn && filter != null && filter.StartsWith(ToPrefix)) where.Add(ToWhere("m.", P(filter[ToPrefix.Length..].Trim().ToLowerInvariant())));
        // [/feature:mailtocolumn]
        // [feature:catchalldomains]
        // Ansicht „Catchall-Aliase“ über mehrere Ordner: an diese Aliase gegangen („x@domain“ oder „@domain“ für alle der Domain)
        if (c.Aliases is { Count: > 0 })
        {
            CatchallAliases.Ensure(db);
            where.Add("m.message_id IN (SELECT h.message_id FROM mail_alias_hit h WHERE " + string.Join(" OR ", c.Aliases.Select(a =>
                a.StartsWith('@') ? "h.alias LIKE " + P("%" + a.ToLowerInvariant()) : "h.alias=" + P(a.ToLowerInvariant()))) + ")");
        }
        // [/feature:catchalldomains]
        if (!c.IncludeDeleted)
            where.Add("NOT EXISTS (SELECT 1 FROM mail_folders mf WHERE mf.account=m.account AND mf.path=m.folder AND mf.special IN ('trash','junk'))");
        // Entwuerfe gehoeren nicht in Suchordner
        where.Add("NOT EXISTS (SELECT 1 FROM mail_folders mf WHERE mf.account=m.account AND mf.path=m.folder AND mf.special='drafts')");

        var w = where.Count == 0 ? "1=1" : string.Join(" AND ", where);
        var (total, unread) = db.Query($"SELECT COUNT(*), COALESCE(SUM(m.seen=0),0) FROM mail m{join} WHERE {w}",
            r => (r.GetInt32(0), r.GetInt32(1)), args.ToArray()).First();
        var all = args.Concat(new (string, object?)[] { ("$n", size), ("$o", page * size) }).ToArray();
        var items = db.Query($"SELECT {Prefixed} FROM mail m{join} WHERE {w} ORDER BY {OrderBy(sort, "m.")} LIMIT $n OFFSET $o", ReadRow, all);
        return (total, unread, items);
    }

    /// <summary>Gesamt und ungelesen je Kategorie in einem Durchgang über die Mails - dieselben Zahlen wie
    /// <see cref="Query"/> mit <c>Categories = { key }</c> (LIKE „% key %“, Groß-/Kleinschreibung nur bei A-Z egal).</summary>
    public static Dictionary<string, (int Total, int Unread)> CategoryCounts(UserDb db, IReadOnlyList<string> keys, IReadOnlySet<string>? hidden = null)
    {
        Ensure(db); // Index über die Mails mit Schlagwörtern
        var result = new Dictionary<string, (int, int)>();
        var plain = new List<(string Key, string Needle)>();
        foreach (var k in keys.Distinct())
            // „%“ ließe sich nicht einfach nachbilden: solche Schlüssel einzeln zählen
            if (k.Contains('%'))
            {
                var (t, u, _) = Query(db, new MailCriteria { Categories = new() { k } }, 0, 0, hidden: hidden);
                result[k] = (t, u);
            }
            else plain.Add((k, " " + AsciiLower(k.ToLowerInvariant()) + " "));
        if (plain.Count == 0) return result;

        var args = new List<(string, object?)>();
        var where = "length(m.keywords) > 2";
        if (hidden is { Count: > 0 })
        {
            where += " AND m.account NOT IN (" + string.Join(",", hidden.Select((a, i) => "$h" + i)) + ")";
            args.AddRange(hidden.Select((a, i) => ("$h" + i, (object?)a)));
        }
        where += " AND NOT EXISTS (SELECT 1 FROM mail_folders mf WHERE mf.account=m.account AND mf.path=m.folder AND mf.special IN ('trash','junk','drafts'))";
        var total = new int[plain.Count];
        var unread = new int[plain.Count];
        db.Query($"SELECT m.keywords, m.seen FROM mail m WHERE {where}", r =>
        {
            var kw = AsciiLower(r.GetString(0));
            var unseen = !r.IsDBNull(1) && r.GetInt64(1) == 0;
            for (var i = 0; i < plain.Count; i++)
                if (LikeContains(kw, plain[i].Needle)) { total[i]++; if (unseen) unread[i]++; }
            return 0;
        }, args.ToArray());
        for (var i = 0; i < plain.Count; i++) result[plain[i].Key] = (total[i], unread[i]);
        return result;
    }

    /// <summary>Wie LIKE „%needle%“: „_“ im Gesuchten steht für ein beliebiges Zeichen.</summary>
    private static bool LikeContains(string text, string needle)
    {
        if (!needle.Contains('_')) return text.Contains(needle, StringComparison.Ordinal);
        for (var start = 0; start + needle.Length <= text.Length; start++)
        {
            var n = 0;
            while (n < needle.Length && (needle[n] == '_' || needle[n] == text[start + n])) n++;
            if (n == needle.Length) return true;
        }
        return false;
    }

    private static string AsciiLower(string s)
    {
        if (!s.Any(c => c is >= 'A' and <= 'Z')) return s;
        return string.Create(s.Length, s, (span, src) => { for (var i = 0; i < src.Length; i++) span[i] = src[i] is >= 'A' and <= 'Z' ? (char)(src[i] + 32) : src[i]; });
    }

    /// <summary>Kriterien fuer einen virtuellen Ordner ("sf:&lt;id&gt;" oder "cat:&lt;schlagwort&gt;"), sonst null.</summary>
    public static MailCriteria? Virtual(UserSettings settings, string folder) =>
        folder.StartsWith(SearchPrefix) ? settings.SearchFolders.FirstOrDefault(f => f.Id == folder[SearchPrefix.Length..])?.Criteria ?? new MailCriteria { Accounts = new() { "-" } } // unbekannt: nichts
        : folder.StartsWith(CategoryPrefix) ? new MailCriteria { Categories = new() { folder[CategoryPrefix.Length..] } }
        : null;

    /// <summary>Volltextsuche, auf Wunsch auf ein Konto und einen Ordner beschraenkt.
    /// Woerter werden als Praefix gesucht; "von:" und "betreff:" schraenken die Spalte ein.</summary>
    /// <param name="withDeleted">Auch Papierkorb und Junk.</param>
    /// <param name="relevance">Nach Treffergüte (BM25) statt nach Datum.</param>
    /// <param name="hidden">Konten, die nicht vorkommen sollen (deaktiviert).</param>
    public static List<MailRow> Search(UserDb db, string query, string? account, string? folder, int limit = 200,
        bool withDeleted = true, bool relevance = false, IReadOnlySet<string>? hidden = null)
    {
        var match = FtsQuery(query);
        if (match.Length == 0) return new();
        var where = "1=1";
        // Kennungen sind Hex (Guid "N"); trotzdem nur Buchstaben und Ziffern in die Abfrage
        if (hidden is { Count: > 0 })
            where += " AND m.account NOT IN (" + string.Join(",", hidden.Select(a => "'" + new string(a.Where(char.IsLetterOrDigit).ToArray()) + "'")) + ")";
        if (!string.IsNullOrEmpty(account)) where += " AND m.account=$a";
        if (!string.IsNullOrEmpty(folder)) where += " AND m.folder=$f";
        if (!withDeleted)
            where += " AND NOT EXISTS (SELECT 1 FROM mail_folders mf WHERE mf.account=m.account AND mf.path=m.folder AND mf.special IN ('trash','junk'))";
        // Betreff und Absender wiegen mehr als der Text
        var order = relevance ? "bm25(mail_fts, 10.0, 5.0, 2.0, 1.0), m.date DESC" : "m.date DESC";
        using var conn = db.Open();
        var rows = UserDb.Query(conn, $@"SELECT {Prefixed} FROM mail_fts JOIN mail m ON m.id = mail_fts.rowid
                           WHERE mail_fts MATCH $q AND {where} ORDER BY {order} LIMIT $l", ReadRow,
            ("$q", match), ("$a", account), ("$f", folder), ("$l", limit));

        // Dazu Treffer im Inhalt der Anhaenge (Volltextsuche, wenn eingeschaltet). Feldangaben (von:, betreff:)
        // gelten der Mail selbst, die freien Woerter dem Anhang.
        var fields = string.Join(" AND ", match.Split(" AND ").Where(p => p.Contains(":\"")));
        var attWhere = where + (fields.Length > 0 ? " AND m.id IN (SELECT rowid FROM mail_fts WHERE mail_fts MATCH $fq)" : "");
        var att = DmOffice.Search.TextIndex.SearchMailAttachments(conn, query, attWhere,
            new (string, object?)[] { ("$a", account), ("$f", folder), ("$fq", fields) }, limit);
        if (att.Count == 0) return rows;
        // Nur Mails, die erst ueber den Anhang gefunden werden, bekommen den Hinweis "im Anhang"
        var result = rows;
        var known = rows.Select(r => r.Id).ToHashSet();
        var extra = att.Keys.Where(id => !known.Contains(id)).ToList();
        if (extra.Count > 0)
        {
            var more = UserDb.Query(conn, $"SELECT {Prefixed} FROM mail m WHERE m.id IN ({string.Join(",", extra)})", ReadRow)
                .Select(r => r with { Match = att[r.Id] });
            // Nach Datum einsortieren; bei Relevanz kommen Treffer im Anhang hinter die im Text
            result = relevance ? result.Concat(more.OrderByDescending(r => r.Date)).ToList()
                : result.Concat(more).OrderByDescending(r => r.Date).ToList();
        }
        return result.Take(limit).ToList();
    }

    internal static string FtsQuery(string query)
    {
        var parts = new List<string>();
        foreach (var raw in query.Split(' ', StringSplitOptions.RemoveEmptyEntries))
        {
            var word = raw;
            string? column = null;
            foreach (var (prefix, col) in new[] { ("von:", "sender"), ("from:", "sender"), ("an:", "recipients"), ("to:", "recipients"),
                         ("betreff:", "subject"), ("subject:", "subject") })
                if (word.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) { column = col; word = word[prefix.Length..]; }
            word = new string(word.Where(c => char.IsLetterOrDigit(c) || c is '@' or '.' or '-' or '_').ToArray());
            // FTS5 trennt an . @ - selbst; in Anfuehrungszeichen bleibt es eine Wortfolge.
            // Nur Satzzeichen ("-") ergaebe eine leere Wortfolge und damit keinen Treffer.
            if (!word.Any(char.IsLetterOrDigit)) continue;
            var term = "\"" + word + "\"*";
            parts.Add(column == null ? term : column + ":" + term);
        }
        return string.Join(" AND ", parts);
    }

    /// <summary>Dieselbe Suche als IMAP SEARCH fuer den Anbieter (Speichermodus "Schlank"): freie Woerter im
    /// ganzen Text (TEXT), von:/an:/betreff: in ihrem Feld. Null, wenn kein freies Wort dabei ist - Kopfdaten
    /// liegen ohnehin hier, da findet die eigene Suche schon alles.</summary>
    public static MailKit.Search.SearchQuery? ImapQuery(string query)
    {
        var parts = new List<MailKit.Search.SearchQuery>();
        bool free = false;
        foreach (var raw in query.Split(' ', StringSplitOptions.RemoveEmptyEntries))
        {
            var word = raw;
            string? column = null;
            foreach (var (prefix, col) in new[] { ("von:", "sender"), ("from:", "sender"), ("an:", "recipients"), ("to:", "recipients"),
                         ("betreff:", "subject"), ("subject:", "subject") })
                if (word.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) { column = col; word = word[prefix.Length..]; }
            word = new string(word.Where(c => char.IsLetterOrDigit(c) || c is '@' or '.' or '-' or '_').ToArray());
            if (!word.Any(char.IsLetterOrDigit)) continue;
            free |= column == null;
            parts.Add(column switch
            {
                "sender" => MailKit.Search.SearchQuery.FromContains(word),
                "recipients" => MailKit.Search.SearchQuery.ToContains(word).Or(MailKit.Search.SearchQuery.CcContains(word)),
                "subject" => MailKit.Search.SearchQuery.SubjectContains(word),
                _ => MailKit.Search.SearchQuery.MessageContains(word),
            });
        }
        return free ? parts.Aggregate((a, b) => a.And(b)) : null;
    }

    /// <summary>
    /// Mail per Message-ID (mit oder ohne spitze Klammern) - Posteingang zuerst, sonst die neueste. Mehrere Mails können dieselbe tragen (Kopie in einem
    /// anderen Ordner, fremde Mail): Vor geht die an der genannten Stelle (at, uid), dann die mit diesem Betreff und Absender.
    /// </summary>
    public static MailRow? ByMessageId(UserDb db, string account, string messageId, string? folder = null, string? at = null, uint? uid = null, string? subject = null, string? from = null)
    {
        var mid = messageId.Trim().Trim('<', '>');
        return db.Query($"SELECT {RowColumns} FROM mail WHERE account=$a AND (message_id=$m OR message_id=$b) AND ($f IS NULL OR folder=$f) ORDER BY (folder=$at AND uid=$u) DESC, (subject=$s AND COALESCE(from_addr,'')=$from) DESC, folder='INBOX' DESC, date DESC, uid DESC LIMIT 1",
            ReadRow, ("$a", account), ("$f", folder), ("$at", at), ("$u", uid is { } n ? (long)n : null), ("$s", subject), ("$from", subject == null ? null : from ?? ""), ("$m", mid), ("$b", "<" + mid + ">")).FirstOrDefault();
    }

    /// <summary>UIDs der Mails dieses Ordners mit einer der Message-IDs (ohne spitze Klammern übergeben; gespeichert mit oder ohne).</summary>
    public static List<uint> UidsByMessageIds(UserDb db, string account, string folder, IEnumerable<string> messageIds)
    {
        var uids = new List<uint>();
        foreach (var mid in messageIds)
            uids.AddRange(db.Query("SELECT uid FROM mail WHERE account=$a AND folder=$f AND (message_id=$m OR message_id=$b)", r => (uint)r.GetInt64(0),
                ("$a", account), ("$f", folder), ("$m", mid), ("$b", "<" + mid + ">")));
        return uids.Distinct().ToList();
    }


    public static MailRow? Row(UserDb db, string account, string folder, uint uid) =>
        db.Query($"SELECT {RowColumns} FROM mail WHERE account=$a AND folder=$f AND uid=$u", ReadRow,
            ("$a", account), ("$f", folder), ("$u", (long)uid)).FirstOrDefault();

    public static byte[]? Raw(UserDb db, string account, string folder, uint uid) =>
        db.Scalar("SELECT r.raw FROM mail m JOIN mail_raw r ON r.id = m.id WHERE m.account=$a AND m.folder=$f AND m.uid=$u", ("$a", account), ("$f", folder), ("$u", (long)uid)) is byte[] gz
            ? Decompress(gz) : null;

    /// <summary>Gespeicherte Mails eines Ordners - fuer das Lernen des Spamfilters.</summary>
    public static IEnumerable<(string Account, string Folder, uint Uid, byte[] Raw)> Cached(UserDb db, string? special, int limit)
    {
        var rows = db.Query(@"SELECT m.account, m.folder, m.uid FROM mail m JOIN mail_folders f ON f.account=m.account AND f.path=m.folder
                              WHERE f.special IS $s AND m.cached=1 ORDER BY m.date DESC LIMIT $l",
            r => (r.GetString(0), r.GetString(1), (uint)r.GetInt64(2)), ("$s", special), ("$l", limit));
        foreach (var (a, f, u) in rows)
            if (Raw(db, a, f, u) is { } raw) yield return (a, f, u, raw);
    }

    // ---------------- Hilfen ----------------

    private static List<Addr> Addrs(InternetAddressList? list) =>
        list?.Mailboxes.Select(a => new Addr(string.IsNullOrEmpty(a.Name) ? null : a.Name, a.Address)).ToList() ?? new();

    public static string BodyText(MimeMessage m)
    {
        var text = m.TextBody;
        if (string.IsNullOrWhiteSpace(text) && m.HtmlBody is { } html) text = MailHtml.ToText(html);
        return (text ?? "").Replace("\r", "");
    }

    private static string Preview(string text)
    {
        // Zitate und Leerzeilen am Anfang zaehlen nicht
        var lines = text.Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0 && !l.StartsWith('>'));
        var p = string.Join(" ", lines);
        return p.Length > 200 ? p[..200] : p;
    }

    public static byte[] Compress(byte[] data)
    {
        using var ms = new MemoryStream();
        using (var gz = new GZipStream(ms, CompressionLevel.Fastest, leaveOpen: true)) gz.Write(data);
        return ms.ToArray();
    }

    public static byte[] Decompress(byte[] data)
    {
        using var gz = new GZipStream(new MemoryStream(data), CompressionMode.Decompress);
        using var ms = new MemoryStream();
        gz.CopyTo(ms);
        return ms.ToArray();
    }
}
