// [feature:fraudshare]
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using DmOffice.Core;
using Microsoft.Data.Sqlite;
using MimeKit;

namespace DmOffice.Mail;

/// <summary>
/// „dmOffice Fraud &amp; Junk Prevention“ (Kennung fraudshare): freiwilliges gemeinsames Wissen über Junk und Phishing aller dmOffice-Installationen,
/// neben dem gemeinsamen Junk-Wissen eines Servers (<see cref="JunkPrints"/>). Wer teilnimmt, meldet mit „Junk“, „Phishing melden“, „Kein Junk“ und
/// „Kein Betrug“ und nutzt die Liste; geprüft wird auf diesem Server. Übertragen werden nur Prüfsummen (<see cref="FraudMarks"/>) mit der festen
/// Kennung dieser Installation, nie Mails, Inhalte oder Benutzer. Gemeldet wird je Merkmal, wie viele Benutzer es wie einstufen.
/// Je Benutzer und Mail gilt genau eine Einstufung (Junk, Phishing oder Kein Junk), je Benutzer und Merkmal seine jüngste.
/// Datenbank fraudshare.db (verschlüsselt, Schlüssel in keys/): Stimmen, Warteschlange, Liste mit Version und die Merkmale der Mails der letzten 48 Stunden.
/// Solange niemand teilnimmt, entsteht weder die Datenbank noch eine Verbindung.
/// </summary>
public sealed partial class FraudShare
{
    /// <summary>Für die statischen Aufrufer (Spamfilter, Mailabruf) - beim Start gesetzt.</summary>
    public static FraudShare? Shared { get; set; }

    public const string Junk = "junk", Phishing = "phishing", Good = "good";

    /// <summary>So lange wartet eine Meldung, bis sie hinausgeht - solange lässt sich ein Klick zurücknehmen.</summary>
    internal static readonly TimeSpan SendAfter = TimeSpan.FromMinutes(1);
    /// <summary>Nicht abgesetzte Meldungen verfallen nach dieser Zeit - nicht, wenn nur eine Grenze des Dienstes der Grund ist.</summary>
    internal static readonly TimeSpan GiveUp = TimeSpan.FromDays(7);
    /// <summary>So alt darf eine Einstufung sein, um in den gemeldeten Stand zu zählen; so lange gilt eine Meldung beim Dienst.</summary>
    internal static readonly TimeSpan VoteValid = TimeSpan.FromDays(30);
    /// <summary>So lange gelten beim Dienst Meldungen einer als vertrauenswürdig gekennzeichneten Installation. Ob diese dazugehört, weiß sie nicht -
    /// darum bleibt jede Stimme hier so lange, damit sie sich zurücknehmen lässt.</summary>
    internal static readonly TimeSpan KeepVotes = TimeSpan.FromDays(180);
    /// <summary>Abstand der Abfragen, gemessen an der letzten Abfrage der Installation.</summary>
    internal static readonly TimeSpan QueryEvery = TimeSpan.FromMinutes(10);
    /// <summary>Ein älterer Bestand gilt bis zur nächsten gelungenen Abfrage nicht.</summary>
    internal static readonly TimeSpan ListValid = TimeSpan.FromDays(7);
    /// <summary>So lange werden die Merkmale zugestellter Mails gemerkt.</summary>
    internal static readonly TimeSpan SeenKeep = TimeSpan.FromHours(48);
    /// <summary>So lange wartet die Zustellung höchstens auf den Dienst.</summary>
    internal TimeSpan WaitLimit { get; init; } = TimeSpan.FromSeconds(3);

    private readonly DataPaths _paths;
    private readonly Vault _vault;
    private readonly ServerConfig? _config;
    private readonly Func<IEnumerable<(string Id, UserSpace? Space)>> _users;
    private readonly FraudClient _client;
    private readonly ILogger? _log;
    private readonly object _lock = new();
    private string? _connectionString;

    internal Func<DateTimeOffset> Now { get; set; } = () => DateTimeOffset.UtcNow;
    private long NowUnix() => Now().ToUnixTimeSeconds();

    static FraudShare() => SQLitePCL.Batteries_V2.Init();

    public FraudShare(DataPaths paths, Vault vault, ServerConfig config, UserStore users, Spaces spaces, ILogger<FraudShare> log)
        : this(paths, vault, config, () => users.All().Select(u => (u.Id, TryGet(spaces, u.Id))), new FraudClient(), log) { }

    /// <param name="users">Alle Benutzer; ohne Bereich, wenn er sich gerade nicht öffnen lässt (Datenänderung nach einem Update)</param>
    internal FraudShare(DataPaths paths, Vault vault, ServerConfig? config, Func<IEnumerable<(string Id, UserSpace? Space)>> users, FraudClient client, ILogger? log = null)
    {
        (_paths, _vault, _config, _users, _client, _log) = (paths, vault, config, users, client, log);
    }

    private static UserSpace? TryGet(Spaces spaces, string id)
    {
        try { return spaces.Get(id); }
        catch (Exception) { return null; }
    }

    // ---------------- Teilnahme ----------------

    /// <summary>Gibt es den Dienst auf diesem Server (Kennung, vom Admin nicht abgeschaltet)?</summary>
    public bool Available => Features.On(Features.FraudShare) && _config?.Current.FraudShareOff != true;

    /// <summary>Nimmt dieser Benutzer teil (und ist der Dienst auf dem Server erlaubt)?</summary>
    public bool On(UserSpace space) => Available && space.Settings.Spam.FraudShare;

    /// <param name="On">nehmen teil</param>
    /// <param name="Unsure">lassen sich gerade nicht lesen - ihre Stimmen bleiben unangetastet</param>
    private sealed record People(HashSet<string> On, HashSet<string> Unsure);

    private People Participants()
    {
        var p = new People([], []);
        foreach (var (id, space) in _users())
            if (space == null) p.Unsure.Add(id);
            else if (space.Settings.Spam.FraudShare) p.On.Add(id);
        return p;
    }

    /// <summary>Teilnahme begonnen: den ganzen Bestand laden (im Hintergrund, <see cref="FraudShareJob"/>).</summary>
    public void Joined()
    {
        // Neuer Anlauf nach einer Sperre: ist sie aufgehoben, geht es weiter, sonst sagt es der Dienst gleich wieder
        Set("blocked", null);
        lock (_lock) { _fails = 0; _retryAt = null; }
        _ = Refresh(force: !Fresh());
        Signal();
    }

    /// <summary>Teilnahme beendet: wartende Meldungen dieses Benutzers löschen, seine Stimmen zurücknehmen. Nimmt danach niemand mehr teil, geht
    /// nur noch das Zurücknehmen hinaus, bei Störungen bis zu sieben Tage lang erneut; dann ist Schluss mit jeder Verbindung.
    /// Das geht auch, wenn der Admin den Dienst abgeschaltet hat.</summary>
    public void Left(string userId)
    {
        if (!HasDb) return;
        using (var conn = Open())
        using (var tx = conn.BeginTransaction())
        {
            Leave(conn, userId);
            // Die sieben Tage gelten ab dieser Rücknahme
            Set(conn, "leaving", null);
            tx.Commit();
        }
        Signal();
    }

    private void Leave(SqliteConnection conn, string userId)
    {
        var marks = UserDb.Query(conn, "SELECT DISTINCT v.k, v.h FROM votes v JOIN mails m ON m.id = v.id WHERE m.user = $u", r => new FraudMark(r.GetString(0), r.GetString(1)), ("$u", userId));
        UserDb.Exec(conn, "DELETE FROM mails WHERE user = $u", ("$u", userId));
        UserDb.Exec(conn, "DELETE FROM seen WHERE user = $u", ("$u", userId));
        // Sofort fällig: hier gibt es nichts mehr zurückzunehmen
        Touch(conn, marks, NowUnix() - (long)SendAfter.TotalSeconds);
    }

    // ---------------- Datenbank ----------------

    private string DbFile => Path.Combine(_paths.Root, "fraudshare.db");
    private bool HasDb => _connectionString != null || File.Exists(DbFile);

    private SqliteConnection Open()
    {
        lock (_lock)
            if (_connectionString == null)
            {
                var cs = UserDb.ConnectionStringOf(DbFile, LoadSecret("fraudshare.key", () => RandomNumberGenerator.GetBytes(32)));
                try { Create(cs); }
                catch (SqliteException e) when (e.SqliteErrorCode is 26 or 11)
                {
                    // Passt nicht zum Schlüssel oder ist beschädigt: Der Inhalt lässt sich neu laden, die Kennung liegt in keys/
                    SqliteConnection.ClearAllPools();
                    foreach (var end in new[] { "", "-wal", "-shm" }) File.Delete(DbFile + end);
                    Create(cs);
                }
                _connectionString = cs;
            }
        return Connect(_connectionString);
    }

    private static SqliteConnection Connect(string cs)
    {
        var conn = new SqliteConnection(cs);
        conn.Open();
        using var pragma = conn.CreateCommand();
        pragma.CommandText = "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=30000; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;";
        pragma.ExecuteNonQuery();
        return conn;
    }

    private static void Create(string cs)
    {
        using var conn = Connect(cs);
        UserDb.Exec(conn, @"
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- Einstufungen: je Benutzer und Mail genau eine. Eine andere ersetzt sie mit neuer id, die höchste id ist die jüngste
CREATE TABLE IF NOT EXISTS mails (id INTEGER PRIMARY KEY AUTOINCREMENT, user TEXT NOT NULL, mail TEXT NOT NULL, c TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE (user, mail));
-- Merkmale, die mit einer Einstufung gemeldet sind
CREATE TABLE IF NOT EXISTS votes (h TEXT NOT NULL, k TEXT NOT NULL, id INTEGER NOT NULL REFERENCES mails(id) ON DELETE CASCADE, PRIMARY KEY (h, k, id)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS votes_id ON votes(id);
-- Einstufung, die eine jüngere (id) ersetzt hat, für „Rückgängig“: old, c, at wie in mails, marks: Merkmale als „Art Prüfsumme“ je Zeile
CREATE TABLE IF NOT EXISTS replaced (id INTEGER PRIMARY KEY REFERENCES mails(id) ON DELETE CASCADE, old INTEGER NOT NULL, c TEXT NOT NULL, at INTEGER NOT NULL, marks TEXT NOT NULL);
-- Merkmale, deren Stand sich geändert hat; was gemeldet wird, ergibt sich erst beim Absenden. since: ab hier läuft die Frist zum
-- Verwerfen, leer: hält nur eine Grenze des Dienstes auf
CREATE TABLE IF NOT EXISTS queue (k TEXT NOT NULL, h TEXT NOT NULL, at INTEGER NOT NULL, since INTEGER, rev INTEGER NOT NULL, PRIMARY KEY (k, h)) WITHOUT ROWID;
-- Was der Dienst von dieser Installation hat; junk = -1: unklar, weil eine Meldung ohne Antwort blieb
CREATE TABLE IF NOT EXISTS sent (k TEXT NOT NULL, h TEXT NOT NULL, junk INTEGER NOT NULL, phishing INTEGER NOT NULL, good INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (k, h)) WITHOUT ROWID;
-- Bestand des Dienstes; n: Zahl der Benutzer wie geliefert; seq: eigener Stand, mit dem der Eintrag kam
CREATE TABLE IF NOT EXISTS list (h TEXT NOT NULL, k TEXT NOT NULL, c TEXT NOT NULL, n INTEGER NOT NULL, seq INTEGER NOT NULL, gen INTEGER NOT NULL, PRIMARY KEY (h, k)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS list_seq ON list(seq);
-- Zugestellte Mails der letzten 48 Stunden mit ihren Merkmalen; seq: Stand, mit dem sie geprüft sind
CREATE TABLE IF NOT EXISTS seen (id INTEGER PRIMARY KEY AUTOINCREMENT, user TEXT NOT NULL, account TEXT NOT NULL, folder TEXT NOT NULL, uid INTEGER NOT NULL,
    mail TEXT NOT NULL, at INTEGER NOT NULL, seq INTEGER NOT NULL, UNIQUE (user, account, folder, uid));
CREATE TABLE IF NOT EXISTS seen_marks (h TEXT NOT NULL, k TEXT NOT NULL, id INTEGER NOT NULL REFERENCES seen(id) ON DELETE CASCADE, PRIMARY KEY (h, k, id)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS seen_marks_id ON seen_marks(id);");
    }

    private byte[] LoadSecret(string name, Func<byte[]> create)
    {
        Directory.CreateDirectory(_paths.Keys);
        var file = Path.Combine(_paths.Keys, name);
        if (!File.Exists(file))
        {
            var fresh = create();
            File.WriteAllText(file, _vault.Wrap(fresh));
            return fresh;
        }
        var wrapped = File.ReadAllText(file).Trim();
        try { return _vault.Unwrap(wrapped); }
        catch (CryptographicException) when (_vault.Previous != null)
        {
            var key = Vault.Unwrap(_vault.Previous, wrapped);
            File.WriteAllText(file, _vault.Wrap(key));
            return key;
        }
    }

    private static string? Get(SqliteConnection conn, string key) =>
        UserDb.Query(conn, "SELECT value FROM kv WHERE key = $k", r => r.GetString(0), ("$k", key)).FirstOrDefault();

    private static long? GetLong(SqliteConnection conn, string key) => long.TryParse(Get(conn, key), out var n) ? n : null;

    private static void Set(SqliteConnection conn, string key, object? value)
    {
        if (value == null) UserDb.Exec(conn, "DELETE FROM kv WHERE key = $k", ("$k", key));
        else UserDb.Exec(conn, "INSERT INTO kv(key, value) VALUES($k, $v) ON CONFLICT(key) DO UPDATE SET value = $v", ("$k", key), ("$v", Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture)));
    }

    private void Set(string key, object? value) { using var conn = Open(); Set(conn, key, value); }

    // ---------------- Merkmale einer Mail ----------------

    private sealed record Cached(string User, List<FraudMark> Marks, string? SenderAsLink);
    private readonly ConditionalWeakTable<MimeMessage, Cached> _marks = new();

    internal List<FraudMark> MarksOf(UserSpace space, MimeMessage m) => Marks(space, m).Marks;

    private Cached Marks(UserSpace space, MimeMessage m)
    {
        if (_marks.TryGetValue(m, out var c) && c.User == space.User.Id) return c;
        var own = FraudMarks.OwnOf(space, OwnUrl);
        c = new Cached(space.User.Id, FraudMarks.Of(m, own), FraudMarks.SenderAsLink(m, own));
        _marks.AddOrUpdate(m, c);
        return c;
    }

    private string? OwnUrl =>
        // [feature:publicurl]
        PublicAddress.Configured(_config) ??
        // [/feature:publicurl]
        null;

    // ---------------- Melden ----------------

    /// <summary>Same: diese Mail hat der Benutzer schon so eingestuft, nichts geschieht. Nothing: nichts gemerkt (keine Teilnahme).
    /// Noted: gemerkt, aber es gibt kein Merkmal zu melden. Reported: neu gemeldet.</summary>
    public enum Filed { Nothing, Same, Noted, Reported }

    /// <summary>„Junk“ oder „Phishing melden“ geklickt. Ersetzt eine andere Einstufung derselben Mail.</summary>
    /// <param name="more">weitere Merkmale, die sich nicht aus der Mail allein ergeben</param>
    public Filed Report(UserSpace space, MimeMessage m, string cls, IReadOnlyList<FraudMark>? more = null)
    {
        if (cls is not (Junk or Phishing)) throw new ArgumentException("Unbekannte Klasse.", nameof(cls));
        return Click(space, () => Classify(space.User.Id, SpamFilter.KeyOf(m), cls, _ => MarksOf(space, m).Concat(more ?? [])));
    }

    /// <summary>Melden ist Zugabe: Verschieben und Lernen scheitern nie daran.</summary>
    private Filed Click(UserSpace space, Func<Filed> action)
    {
        try { return On(space) ? action() : Filed.Nothing; }
        catch (Exception e) { _log?.LogWarning("Fraud & Junk Prevention: Meldung nicht gemerkt: {Error}", e.Message); return Filed.Nothing; }
    }

    /// <summary>„Kein Junk“ oder „Kein Betrug“: immer „good“ für Absender, Links und Telefonnummern. Es ist eine erwünschte Mail, darum
    /// Textabschnitte und Anhänge nur, wenn genau dieses Merkmal in der Liste steht oder schon von hier gemeldet ist. Die Mail gilt danach
    /// für diesen Benutzer nicht mehr als auffällig.</summary>
    public Filed Clear(UserSpace space, MimeMessage m, IReadOnlyList<FraudMark>? more = null) => Click(space, () => Classify(space.User.Id, SpamFilter.KeyOf(m), Good, conn => MarksOf(space, m).Where(x =>
        x.Kind is FraudMarks.Sender or FraudMarks.Link or FraudMarks.Phone
        || UserDb.Query(conn, "SELECT 1 FROM list WHERE h = $h AND k = $k UNION ALL SELECT 1 FROM sent WHERE h = $h AND k = $k AND (junk <> 0 OR phishing > 0)", r => 1, ("$h", x.Hash), ("$k", x.Kind)).Count > 0).Concat(more ?? [])));

    /// <summary>So hat der Benutzer genau diese Mail eingestuft; null: gar nicht.</summary>
    public string? OwnOf(UserSpace space, string mail)
    {
        if (!HasDb) return null;
        using var conn = Open();
        return OwnOf(conn, space.User.Id, mail);
    }

    private static string? OwnOf(SqliteConnection conn, string user, string mail) =>
        UserDb.Query(conn, "SELECT c FROM mails WHERE user = $u AND mail = $m", r => r.GetString(0), ("$u", user), ("$m", mail)).FirstOrDefault();

    public bool Is(UserSpace space, string mail, string cls) => OwnOf(space, mail) == cls;

    /// <summary>Rückgängig oder aus Junk herausgezogen: Einstufung dieser Mails zurücknehmen (Kennungen wie SpamFilter.KeyOf).</summary>
    /// <param name="good">true: ein „Kein Junk“ zurücknehmen, false: eine Meldung als Junk oder Phishing</param>
    /// <param name="undo">Rückgängig: Hat diese Einstufung eine andere ersetzt, gilt die vorige wieder</param>
    public void Withdraw(UserSpace space, IEnumerable<string> mails, bool good = false, bool undo = false) => Click(space, () =>
    {
        if (!HasDb) return Filed.Nothing;
        using (var conn = Open())
        using (var tx = conn.BeginTransaction())
        {
            foreach (var mail in mails)
                foreach (var id in UserDb.Query(conn, "SELECT id FROM mails WHERE user = $u AND mail = $m AND (c = 'good') = $g", r => r.GetInt64(0), ("$u", space.User.Id), ("$m", mail), ("$g", good ? 1 : 0)))
                {
                    var before = undo ? UserDb.Query(conn, "SELECT old, c, at, marks FROM replaced WHERE id = $i", r => (Id: r.GetInt64(0), C: r.GetString(1), At: r.GetInt64(2), Marks: r.GetString(3)), ("$i", id)) : [];
                    var marks = Drop(conn, id);
                    foreach (var b in before)
                    {
                        var old = b.Marks.Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(x => x.Split(' ')).Select(x => new FraudMark(x[0], x[1])).ToList();
                        // Mit der alten id: In der Reihenfolge der Einstufungen steht sie wieder an ihrem Platz
                        UserDb.Exec(conn, "INSERT INTO mails(id, user, mail, c, at) VALUES($i, $u, $m, $c, $t)", ("$i", b.Id), ("$u", space.User.Id), ("$m", mail), ("$c", b.C), ("$t", b.At));
                        foreach (var x in old) UserDb.Exec(conn, "INSERT INTO votes(h, k, id) VALUES($h, $k, $i)", ("$h", x.Hash), ("$k", x.Kind), ("$i", b.Id));
                        marks = marks.Concat(old).Distinct().ToList();
                    }
                    Touch(conn, marks, NowUnix());
                }
            tx.Commit();
        }
        Signal();
        return Filed.Nothing;
    });

    /// <summary>Einstufung entfernen; gibt ihre Merkmale zurück.</summary>
    private static List<FraudMark> Drop(SqliteConnection conn, long id)
    {
        var old = UserDb.Query(conn, "SELECT k, h FROM votes WHERE id = $i", r => new FraudMark(r.GetString(0), r.GetString(1)), ("$i", id));
        UserDb.Exec(conn, "DELETE FROM mails WHERE id = $i", ("$i", id));
        return old;
    }

    /// <summary>Einstufung einer Mail festhalten. Die Transaktion sperrt sofort (BEGIN IMMEDIATE): Von gleichzeitigen Anfragen zur selben Mail
    /// meldet genau eine; der eindeutige Schlüssel (user, mail) stellt das auch in der Datenbank sicher.</summary>
    private Filed Classify(string user, string mail, string cls, Func<SqliteConnection, IEnumerable<FraudMark>> pick)
    {
        var now = NowUnix();
        List<FraudMark> marks;
        using (var conn = Open())
        using (var tx = conn.BeginTransaction())
        {
            var had = UserDb.Query(conn, "SELECT id, c, at FROM mails WHERE user = $u AND mail = $m", r => (Id: r.GetInt64(0), C: r.GetString(1), At: r.GetInt64(2)), ("$u", user), ("$m", mail));
            if (had.Any(x => x.C == cls)) return Filed.Same;
            marks = pick(conn).Distinct().ToList();
            var dropped = had.Select(x => (Mail: x, Marks: Drop(conn, x.Id))).ToList();
            var old = dropped.SelectMany(x => x.Marks);
            var id = UserDb.Query(conn, "INSERT INTO mails(user, mail, c, at) VALUES($u, $m, $c, $t) RETURNING id", r => r.GetInt64(0), ("$u", user), ("$m", mail), ("$c", cls), ("$t", now)).First();
            foreach (var x in marks) UserDb.Exec(conn, "INSERT INTO votes(h, k, id) VALUES($h, $k, $i)", ("$h", x.Hash), ("$k", x.Kind), ("$i", id));
            foreach (var x in dropped)
                UserDb.Exec(conn, "INSERT INTO replaced(id, old, c, at, marks) VALUES($i, $o, $c, $t, $m)", ("$i", id), ("$o", x.Mail.Id), ("$c", x.Mail.C), ("$t", x.Mail.At), ("$m", string.Join('\n', x.Marks.Select(v => v.Kind + " " + v.Hash))));
            Touch(conn, old.Concat(marks).Distinct(), now);
            // Der Benutzer hat selbst entschieden: nicht nachträglich noch einmal prüfen
            UserDb.Exec(conn, "DELETE FROM seen WHERE user = $u AND mail = $m", ("$u", user), ("$m", mail));
            tx.Commit();
        }
        Signal();
        return marks.Count > 0 ? Filed.Reported : Filed.Noted;
    }

    private static void Touch(SqliteConnection conn, IEnumerable<FraudMark> marks, long at)
    {
        foreach (var x in marks)
            UserDb.Exec(conn, "INSERT INTO queue(k, h, at, since, rev) VALUES($k, $h, $t, $t, 1) ON CONFLICT(k, h) DO UPDATE SET at = $t, since = $t, rev = rev + 1",
                ("$k", x.Kind), ("$h", x.Hash), ("$t", at));
    }

    /// <summary>Stand der Installation zu einem Merkmal: je Benutzer seine jüngste Einstufung, gezählt bis 30 Tage zurück. Gibt es nur ältere,
    /// zählen diese: Bei einer vertrauenswürdigen Installation gelten sie beim Dienst noch, und alles 0 nähme sie zurück.</summary>
    private (FraudClient.Tally Votes, long At) Wanted(SqliteConnection conn, string k, string h)
    {
        var votes = UserDb.Query(conn, "SELECT m.user, m.c, m.at FROM votes v JOIN mails m ON m.id = v.id WHERE v.h = $h AND v.k = $k ORDER BY m.id",
            r => (User: r.GetString(0), C: r.GetString(1), At: r.GetInt64(2)), ("$h", h), ("$k", k)).GroupBy(x => x.User).Select(g => g.Last()).ToList();
        var valid = NowUnix() - (long)VoteValid.TotalSeconds;
        if (votes.Any(x => x.At >= valid)) votes.RemoveAll(x => x.At < valid);
        return (new(votes.Count(x => x.C == Junk), votes.Count(x => x.C == Phishing), votes.Count(x => x.C == Good)), votes.Count > 0 ? votes.Max(x => x.At) : 0);
    }

    // ---------------- Absenden ----------------

    private readonly SemaphoreSlim _signal = new(0, 1), _work = new(1, 1);
    private int _fails;
    private DateTimeOffset? _retryAt;

    private void Signal() { try { _signal.Release(); } catch (SemaphoreFullException) { } }

    internal Task WaitForWork(TimeSpan? delay, CancellationToken ct) =>
        _signal.WaitAsync(delay is { } d ? d < TimeSpan.Zero ? TimeSpan.Zero : d > TimeSpan.FromHours(6) ? TimeSpan.FromHours(6) : d : Timeout.InfiniteTimeSpan, ct);

    /// <summary>Kennung dieser Installation, sobald es sie gibt.</summary>
    private ECDsa Key()
    {
        var pkcs8 = LoadSecret("fraudshare-id.key", () => { using var fresh = ECDsa.Create(ECCurve.NamedCurves.nistP256); return fresh.ExportPkcs8PrivateKey(); });
        var key = ECDsa.Create();
        key.ImportPkcs8PrivateKey(pkcs8, out _);
        return key;
    }

    /// <summary>
    /// Ein Durchgang: fällige Meldungen gesammelt absenden, vor der ersten die Installation anmelden. Gibt zurück, wann wieder etwas zu tun ist (null: erst nach
    /// dem nächsten Anstoß). Ohne Teilnehmer und auf einem Server, auf dem der Admin den Dienst abgeschaltet hat, geht nichts hinaus außer dem
    /// Zurücknehmen beim Beenden.
    /// </summary>
    internal async Task<TimeSpan?> WorkAsync(CancellationToken ct)
    {
        if (!HasDb || !Features.On(Features.FraudShare)) return null;
        await _work.WaitAsync(ct);
        try
        {
            using var conn = Open();
            for (; ; )
            {
                var participants = Participants();
                Tidy(conn, participants);
                if (!_client.Configured) return null;
                if (Get(conn, "blocked") != null) return null;
                if (participants.On.Count > 0)
                {
                    if (Available) break;
                    return await RetractAsync(conn, ct);
                }
                if (participants.Unsure.Count > 0) return TimeSpan.FromMinutes(10);
                if (await RetractAsync(conn, ct) is { } later) return later;
                if (Forget(conn)) return null;
                // Während des Sendens nimmt wieder jemand teil: weiter wie sonst
            }
            Set(conn, "leaving", null);
            if (_retryAt is { } until && until > Now()) return until - Now();
            // Nichts fällig: weder Kennung noch Anmeldung - auch nicht nach einem Klick, der innerhalb der Minute zurückgenommen wurde. Die Liste
            // lädt Refresh ohne Kennung.
            if (Due(conn, 1).Count == 0) { (_fails, _retryAt) = (0, null); return Next(conn); }
            using var key = Key();
            if (GetLong(conn, "registered") == null)
            {
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
                limit.CancelAfter(TimeSpan.FromMinutes(20));
                var a = await _client.RegisterAsync(key, NowUnix, limit.Token);
                if (a.Outcome != FraudClient.Outcome.Ok) return Failed(conn, a, "Anmeldung");
                Set(conn, "registered", NowUnix());
                _log?.LogInformation("Fraud & Junk Prevention: Installation angemeldet");
            }
            var size = FraudClient.MaxItems;
            while (Due(conn, size) is { Count: > 0 } batch)
            {
                batch = Unmixed(batch); // [feature:fraudpairs]
                var a = await Send(conn, key, batch, ct);
                if (a.Outcome == FraudClient.Outcome.Ok) continue;
                if (Postpone(conn, a, batch)) continue; // [feature:fraudpairs]
                if (a.Outcome == FraudClient.Outcome.Unknown)
                {
                    // Beim Dienst nicht (mehr) bekannt: neu anmelden und alle geltenden Einstufungen erneut melden
                    UserDb.Exec(conn, "DELETE FROM kv WHERE key = 'registered'; DELETE FROM sent;");
                    Touch(conn, UserDb.Query(conn, "SELECT DISTINCT v.k, v.h FROM votes v JOIN mails m ON m.id = v.id WHERE m.at >= $t", r => new FraudMark(r.GetString(0), r.GetString(1)),
                        ("$t", NowUnix() - (long)VoteValid.TotalSeconds)), NowUnix() - (long)SendAfter.TotalSeconds);
                    return Failed(conn, a, "Meldung");
                }
                if (a.Outcome == FraudClient.Outcome.TooLarge && batch.Count > 1) { size = batch.Count / 2; continue; }
                if (a.Outcome is FraudClient.Outcome.Rejected or FraudClient.Outcome.TooLarge)
                {
                    // Lehnt der Dienst genau diese Meldung ab, würde er es wieder tun
                    _log?.LogWarning("Fraud & Junk Prevention: Meldung abgelehnt ({Code})", a.Code);
                    foreach (var x in batch) Done(conn, x);
                    continue;
                }
                return Failed(conn, a, "Meldung");
            }
            (_fails, _retryAt) = (0, null);
            return Next(conn);
        }
        finally { _work.Release(); }
    }

    /// <summary>Zeit bis zur nächsten wartenden Meldung; null: keine.</summary>
    private TimeSpan? Next(SqliteConnection conn) =>
        UserDb.Query(conn, "SELECT MIN(at) FROM queue", r => r.IsDBNull(0) ? (long?)null : r.GetInt64(0)).First() is { } next
            ? TimeSpan.FromSeconds(next - NowUnix()) + SendAfter + TimeSpan.FromSeconds(1) : null;

    /// <summary>Niemand nimmt mehr teil: alles zurücknehmen, was der Dienst von hier noch hat. Vom Admin abgeschaltet: nur die Stimmen derer, die
    /// ihre Teilnahme beendet haben; die der übrigen Teilnehmer bleiben. Gibt zurück, wann es weitergeht, wenn der Dienst es
    /// gerade nicht annimmt; null: fertig oder nach sieben Tagen aufgegeben (dann verfallen die Meldungen beim Dienst).</summary>
    private async Task<TimeSpan?> RetractAsync(SqliteConnection conn, CancellationToken ct)
    {
        // Nicht angemeldet: Der Dienst hat nichts von hier
        if (GetLong(conn, "registered") == null) return null;
        var open = Due(conn, null).Where(x => Reduces(conn, x)).ToList();
        if (open.Count == 0) return null;
        open = open.OrderBy(x => x.K == FraudMarks.Pair).ToList(); // [feature:fraudpairs]
        if (_retryAt is { } until && until > Now()) return until - Now();
        using var key = Key();
        for (int i = 0, size = FraudClient.MaxItems; i < open.Count;)
        {
            var batch = open.Skip(i).Take(size).ToList();
            batch = batch.TakeWhile(x => (x.K == FraudMarks.Pair) == (batch[0].K == FraudMarks.Pair)).ToList(); // [feature:fraudpairs]
            var a = await Send(conn, key, batch, ct);
            if (a.Outcome == FraudClient.Outcome.TooLarge && batch.Count > 1) { size = batch.Count / 2; continue; }
            if (a.Outcome is FraudClient.Outcome.Rejected or FraudClient.Outcome.TooLarge)
            {
                _log?.LogWarning("Fraud & Junk Prevention: Rücknahme abgelehnt ({Code})", a.Code);
                foreach (var x in batch) Done(conn, x);
            }
            else if (a.Outcome == FraudClient.Outcome.Unknown)
            {
                // Beim Dienst gelöscht, mit allen Meldungen
                Set(conn, "registered", null);
                return null;
            }
            else if (a.Outcome != FraudClient.Outcome.Ok)
            {
                var since = GetLong(conn, "leaving");
                if (since == null) Set(conn, "leaving", since = NowUnix());
                var wait = Failed(conn, a, "Rücknahme");
                return NowUnix() - since < (long)GiveUp.TotalSeconds ? wait : null;
            }
            i += batch.Count;
        }
        (_fails, _retryAt) = (0, null);
        Set(conn, "leaving", null);
        return null;
    }

    /// <summary>Nimmt dieser Stand beim Dienst nur Stimmen zurück? Ist unklar, was er hat (sent = -1), zählt nur die vollständige Rücknahme.</summary>
    private static bool Reduces(SqliteConnection conn, Pending x) => x.Votes.Empty || UserDb.Query(conn, "SELECT junk, phishing, good FROM sent WHERE k = $k AND h = $h",
        r => new FraudClient.Tally(r.GetInt32(0), r.GetInt32(1), r.GetInt32(2)), ("$k", x.K), ("$h", x.H)).FirstOrDefault() is var had
        && x.Votes != had && x.Votes.Junk <= had.Junk && x.Votes.Phishing <= had.Phishing && x.Votes.Good <= had.Good;

    private TimeSpan? Failed(SqliteConnection conn, FraudClient.Answer a, string what)
    {
        if (a.Outcome == FraudClient.Outcome.Blocked)
        {
            Set(conn, "blocked", NowUnix());
            _log?.LogWarning("Fraud & Junk Prevention: Der Dienst nimmt von dieser Installation keine Meldungen an ({Code})", a.Code);
            return null;
        }
        // Hält nur eine Grenze des Dienstes die Meldungen auf, läuft ihre Frist zum Verwerfen nicht
        if (a.Outcome == FraudClient.Outcome.Limited) UserDb.Exec(conn, "UPDATE queue SET since = NULL");
        else UserDb.Exec(conn, "UPDATE queue SET since = $t WHERE since IS NULL", ("$t", NowUnix()));
        // Unbekannt: gleich neu anmelden, aber nicht endlos im Kreis
        var wait = a.Outcome == FraudClient.Outcome.Unknown && _fails == 0 ? TimeSpan.Zero
            : a.Retry is { } r && r > TimeSpan.Zero ? (r > TimeSpan.FromHours(24) ? TimeSpan.FromHours(24) : r)
            : TimeSpan.FromMinutes(Math.Min(60, Math.Pow(2, Math.Min(_fails, 6))));
        _fails++;
        _retryAt = Now() + wait;
        if (_fails <= 1) _log?.LogInformation("Fraud & Junk Prevention: {What} später erneut ({Code})", what, a.Code);
        return wait;
    }

    private sealed record Pending(string K, string H, FraudClient.Tally Votes, long Rev);

    /// <summary>Fällige Meldungen, die ältesten zuerst. Hat der Dienst genau diesen Stand schon und ist seitdem keine Einstufung dazugekommen,
    /// fällt die Meldung weg; eine neue mit gleichen Zahlen geht hinaus und verlängert die Frist beim Dienst.</summary>
    /// <param name="max">höchstens so viele; null: alle wartenden, auch die noch nicht fälligen</param>
    private List<Pending> Due(SqliteConnection conn, int? max)
    {
        for (var due = max == null ? long.MaxValue : NowUnix() - (long)SendAfter.TotalSeconds; ;)
        {
            var rows = UserDb.Query(conn, "SELECT k, h, rev FROM queue WHERE at <= $t ORDER BY at LIMIT $n", r => (K: r.GetString(0), H: r.GetString(1), Rev: r.GetInt64(2)), ("$t", due), ("$n", max ?? -1));
            var list = new List<Pending>();
            foreach (var q in rows)
            {
                var (votes, at) = Wanted(conn, q.K, q.H);
                var sent = UserDb.Query(conn, "SELECT junk, phishing, good, at FROM sent WHERE k = $k AND h = $h", r => (Votes: new FraudClient.Tally(r.GetInt32(0), r.GetInt32(1), r.GetInt32(2)), At: r.GetInt64(3)), ("$k", q.K), ("$h", q.H)).FirstOrDefault();
                var x = new Pending(q.K, q.H, votes, q.Rev);
                if (votes == sent.Votes && at < sent.At || votes.Empty && sent.Votes.Empty) Done(conn, x); else list.Add(x);
            }
            if (list.Count > 0 || rows.Count == 0 || max == null) return list;
        }
    }

    private static void Done(SqliteConnection conn, Pending x) =>
        UserDb.Exec(conn, "DELETE FROM queue WHERE k = $k AND h = $h AND rev = $r", ("$k", x.K), ("$h", x.H), ("$r", x.Rev));

    private async Task<FraudClient.Answer> Send(SqliteConnection conn, ECDsa key, IReadOnlyList<Pending> batch, CancellationToken ct)
    {
        var started = NowUnix();
        void Note(IEnumerable<(Pending X, FraudClient.Tally Votes)> rows, bool done)
        {
            using var tx = conn.BeginTransaction();
            foreach (var (x, v) in rows)
            {
                if (v.Empty) UserDb.Exec(conn, "DELETE FROM sent WHERE k = $k AND h = $h", ("$k", x.K), ("$h", x.H));
                else UserDb.Exec(conn, "INSERT OR REPLACE INTO sent(k, h, junk, phishing, good, at) VALUES($k, $h, $j, $p, $g, $t)",
                    ("$k", x.K), ("$h", x.H), ("$j", v.Junk), ("$p", v.Phishing), ("$g", v.Good), ("$t", started));
                if (done) Done(conn, x);
            }
            tx.Commit();
        }
        // Bleibt die Antwort aus, kann der Dienst die Meldung trotzdem haben: dann gilt sein Stand als unklar und wird in jedem Fall neu gemeldet
        Note(batch.Select(x => (x, new FraudClient.Tally(-1, 0, 0))), done: false);
        var a = await _client.ReportAsync(key, batch.Select(x => new FraudClient.Item(x.K, x.H, x.Votes)).ToList(), NowUnix, ct);
        if (a.Outcome == FraudClient.Outcome.Ok) Note(batch.Select(x => (x, x.Votes)), done: true);
        return a;
    }

    /// <summary>Verfallenes entfernen; Stimmen von Benutzern, die nicht mehr teilnehmen oder gelöscht sind, zurücknehmen.</summary>
    private void Tidy(SqliteConnection conn, People participants)
    {
        var now = NowUnix();
        using var tx = conn.BeginTransaction();
        foreach (var user in UserDb.Query(conn, "SELECT user FROM mails UNION SELECT user FROM seen", r => r.GetString(0)))
            if (!participants.On.Contains(user) && !participants.Unsure.Contains(user)) Leave(conn, user);
        // Die Einstufung selbst bleibt, damit niemand dieselbe Mail später noch einmal meldet
        UserDb.Exec(conn, "DELETE FROM votes WHERE id IN (SELECT id FROM mails WHERE at < $t)", ("$t", now - (long)KeepVotes.TotalSeconds));
        UserDb.Exec(conn, "DELETE FROM sent WHERE at < $t", ("$t", now - (long)KeepVotes.TotalSeconds));
        UserDb.Exec(conn, "DELETE FROM replaced WHERE id IN (SELECT id FROM mails WHERE at < $t)", ("$t", now - 86400));
        // Vom Admin abgeschaltet: Was sich noch nicht zurücknehmen ließ, bleibt vorgemerkt
        if (!Available) UserDb.Exec(conn, "UPDATE queue SET since = NULL WHERE NOT EXISTS (SELECT 1 FROM votes v WHERE v.h = queue.h AND v.k = queue.k)");
        UserDb.Exec(conn, "DELETE FROM queue WHERE since < $t", ("$t", now - (long)GiveUp.TotalSeconds));
        UserDb.Exec(conn, "DELETE FROM seen WHERE at < $t", ("$t", now - (long)SeenKeep.TotalSeconds));
        tx.Commit();
    }

    /// <summary>Niemand nimmt mehr teil: Bestand, Stimmen und Warteschlange entfernen. Kennung und Anmeldung bleiben - wer wieder teilnimmt,
    /// meldet mit derselben Kennung. false: Inzwischen nimmt wieder jemand teil, nichts entfernt. Gelesen wird das erst, wenn die Datenbank
    /// für andere gesperrt ist: Eine Meldung von danach bleibt also.</summary>
    private bool Forget(SqliteConnection conn)
    {
        using var tx = conn.BeginTransaction();
        if (Participants() is not { On.Count: 0, Unsure.Count: 0 }) return false;
        UserDb.Exec(conn, "DELETE FROM mails; DELETE FROM queue; DELETE FROM sent; DELETE FROM seen; DELETE FROM list; DELETE FROM kv WHERE key IN ('epoch','version','updated','queried','error','leaving');");
        Set(conn, "pairs", null); // [feature:fraudpairs]
        tx.Commit();
        return true;
    }

    // ---------------- Status ----------------

    /// <param name="Version">Version des Bestands; null: noch keiner geladen</param>
    /// <param name="Updated">letzte gelungene Abfrage</param>
    /// <param name="Outdated">Bestand älter als sieben Tage: gilt bis zur nächsten gelungenen Abfrage nicht</param>
    /// <param name="Blocked">Der Dienst nimmt von dieser Installation keine Meldungen an</param>
    /// <param name="Entries">Als Junk oder Phishing gemeldete Merkmale im Bestand</param>
    /// <param name="Waiting">Merkmale, deren Meldung noch wartet</param>
    /// <param name="Failed">Die letzte Abfrage der Liste ist gescheitert</param>
    public sealed record State(long? Version, DateTimeOffset? Updated, bool Outdated, bool Blocked, int Entries, int Waiting, string? Id, bool Failed = false);

    public State Status()
    {
        if (!HasDb) return new(null, null, false, false, 0, 0, null);
        using var conn = Open();
        var updated = GetLong(conn, "updated");
        string? id = null;
        if (GetLong(conn, "registered") != null) { using var key = Key(); id = FraudClient.IdOf(key); }
        int Count(string table) => (int)UserDb.Query(conn, "SELECT COUNT(*) FROM " + table, r => r.GetInt64(0)).First();
        return new(GetLong(conn, "version"), updated is { } u ? DateTimeOffset.FromUnixTimeSeconds(u) : null, updated is { } x && NowUnix() - x > (long)ListValid.TotalSeconds,
            Get(conn, "blocked") != null, Count("list WHERE c <> 'good'"), Count("queue"), id, Get(conn, "error") != null);
    }
}
// [/feature:fraudshare]
