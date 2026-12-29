// [feature:fraudshare]
using System.Diagnostics;
using System.Runtime.CompilerServices;
using DmOffice.Core;
using Microsoft.Data.Sqlite;
using MimeKit;
using MimeKit.Cryptography;

namespace DmOffice.Mail;

/// <summary>Bestand des Dienstes: laden, vergleichen, werten und die zuletzt zugestellten Mails nachprüfen.</summary>
public sealed partial class FraudShare
{
    // ---------------- Laden ----------------

    private Task _running = Task.CompletedTask;
    /// <summary>Beginn der laufenden Abfrage.</summary>
    private long _runningSince;

    /// <summary>Neue Mail bei einem Teilnehmer: Liegt die letzte Abfrage mehr als zehn Minuten zurück, zuerst die Änderungen laden. Gleichzeitige
    /// Eingänge warten auf dieselbe Abfrage, höchstens bis <see cref="WaitLimit"/> nach deren Beginn; danach wird mit dem vorhandenen Bestand
    /// geprüft. Antwortet der Dienst nicht, hält eine Abfrage also nur einmal auf, nicht jede weitere Mail bis zu ihrem Abbruch.</summary>
    public async Task BeforeCheck(UserSpace space, CancellationToken ct)
    {
        try
        {
            if (!On(space)) return;
            var t = Refresh();
            if (!t.IsCompleted && WaitLimit - Stopwatch.GetElapsedTime(Volatile.Read(ref _runningSince)) is var left && left > TimeSpan.Zero) await Task.WhenAny(t, Task.Delay(left, ct));
        }
        // Die Zustellung hängt nie an der Liste
        catch (Exception e) when (e is not OperationCanceledException) { _log?.LogWarning("Fraud & Junk Prevention: {Error}", e.Message); }
        ct.ThrowIfCancellationRequested();
    }

    /// <summary>E-Mail-Modul geöffnet: im selben Abstand im Hintergrund nachladen.</summary>
    public void Opened(UserSpace space)
    {
        if (On(space)) _ = Refresh();
        // Noch etwas zurückzunehmen oder aufzuräumen
        else if (HasDb) Signal();
    }

    /// <summary>Wieder erlaubt (Verwaltung): Teilnehmer bekommen den aktuellen Bestand.</summary>
    public void Reopened()
    {
        if (!Available) return;
        if (Participants().On.Count > 0) Joined();
        // Inzwischen beendete Teilnahmen: zurücknehmen
        else if (HasDb) Signal();
    }

    private bool Fresh()
    {
        using var conn = Open();
        return Get(conn, "version") != null && Get(conn, "error") == null && GetLong(conn, "queried") is { } q && NowUnix() - q is >= 0 and <= 600; // QueryEvery
    }

    /// <summary>Laufende Abfrage oder, wenn fällig, eine neue. Auch ein Fehlversuch zählt als Abfrage.</summary>
    internal Task Refresh(bool force = false)
    {
        lock (_lock)
        {
            if (!_running.IsCompleted) return _running;
            if (!Available || !_client.Configured) return Task.CompletedTask;
            var now = NowUnix();
            using (var conn = Open())
            {
                if (!force && GetLong(conn, "queried") is { } last && now >= last && now - last <= (long)QueryEvery.TotalSeconds) return Task.CompletedTask;
                Set(conn, "queried", now);
            }
            _runningSince = Stopwatch.GetTimestamp();
            return _running = Task.Run(LoadAsync);
        }
    }

    /// <summary>Auf Wunsch des Benutzers: höchstens alle zehn Sekunden eine Abfrage; gewartet wird höchstens zwanzig Sekunden, geladen wird danach weiter.</summary>
    public async Task RefreshNow(CancellationToken ct)
    {
        long? last;
        using (var conn = Open()) last = GetLong(conn, "queried");
        var now = NowUnix();
        var load = Refresh(force: last is not { } q || now < q || now - q >= 10);
        try { await load.WaitAsync(TimeSpan.FromSeconds(20), ct); } catch (TimeoutException) { }
    }

    private async Task LoadAsync()
    {
        try
        {
            // Ohne Teilnehmer keine Verbindung
            if (Participants().On.Count == 0) return;
            string? epoch;
            long? version;
            using (var conn = Open()) (epoch, version) = (Get(conn, "epoch"), GetLong(conn, "version"));
            // [feature:fraudpairs]
            var (pairs, whole) = PairQuery();
            if (whole) (epoch, version) = (null, null);
            // [/feature:fraudpairs]
            using var limit = new CancellationTokenSource(TimeSpan.FromMinutes(3));
            var a = await _client.ListAsync(epoch, version, limit.Token
                , pairs // [feature:fraudpairs]
                );
            if (!a.Ok)
            {
                Set("error", a.Error);
                _log?.LogDebug("Fraud & Junk Prevention: Bestand nicht geladen ({Error})", a.Error);
                return;
            }
            bool added = a.Changes != null && Apply(a.Changes
                , pairs // [feature:fraudpairs]
                );
            using (var conn = Open()) { Set(conn, "updated", NowUnix()); Set(conn, "error", null); }
            if (added) Recheck();
            if (a.Changes?.Set.Any(e => e.K == FraudMarks.Pair) == true) _ = Task.Run(Unhold); // [feature:fraudpairs]
        }
        catch (Exception e) { _log?.LogWarning("Fraud & Junk Prevention: Bestand nicht geladen: {Error}", e.Message); }
    }

    /// <summary>Änderungen oder ganzen Bestand übernehmen, alles oder nichts. Gibt zurück, ob etwas dazugekommen ist.</summary>
    internal bool Apply(FraudClient.Changes c
        , bool pairs = false // [feature:fraudpairs]
        )
    {
        using var conn = Open();
        using var tx = conn.BeginTransaction();
        var seq = (GetLong(conn, "seq") ?? 0) + 1;
        long added = 0;
        using (var put = conn.CreateCommand())
        {
            // Neu (oder andere Klasse): der Eintrag bekommt den neuen Stand; sonst nur Zahl und Lauf
            put.CommandText = @"INSERT INTO list(h, k, c, n, seq, gen) VALUES($h, $k, $c, $l, $s, $s)
                ON CONFLICT(h, k) DO UPDATE SET seq = CASE WHEN c = excluded.c THEN seq ELSE excluded.seq END, c = excluded.c, n = excluded.n, gen = excluded.gen";
            var (h, k, cl, l) = (put.Parameters.Add("$h", SqliteType.Text), put.Parameters.Add("$k", SqliteType.Text), put.Parameters.Add("$c", SqliteType.Text), put.Parameters.Add("$l", SqliteType.Integer));
            put.Parameters.AddWithValue("$s", seq);
            foreach (var e in c.Set)
            {
                (h.Value, k.Value, cl.Value, l.Value) = (e.H, e.K, e.C, e.Count);
                put.ExecuteNonQuery();
            }
        }
        if (c.Full) UserDb.Exec(conn, "DELETE FROM list WHERE gen <> $s", ("$s", seq));
        else foreach (var (k, h) in c.Del) UserDb.Exec(conn, "DELETE FROM list WHERE h = $h AND k = $k", ("$h", h), ("$k", k));
        if (UserDb.Query(conn, "SELECT COUNT(*) FROM list", r => r.GetInt64(0)).First() > FraudClient.MaxEntries) throw new InvalidDataException("Bestand zu groß");
        added = UserDb.Query(conn, "SELECT COUNT(*) FROM list WHERE seq = $s AND c <> 'good'", r => r.GetInt64(0), ("$s", seq)).First();
        Set(conn, "seq", seq);
        Set(conn, "epoch", c.Epoch);
        Set(conn, "version", c.Version);
        if (c.Full) Set(conn, "pairs", pairs ? 1 : null); // [feature:fraudpairs]
        tx.Commit();
        return added > 0;
    }

    // ---------------- Vergleichen und werten ----------------

    /// <param name="Count">Zahl aus der Liste (<see cref="FraudClient.Entry"/>)</param>
    /// <param name="OfSender">Link auf die Absenderdomain: kein eigener Treffer neben dem Absender</param>
    public sealed record Hit(string Kind, string Hash, string Class, int Count, bool OfSender = false);

    /// <summary>Für die Anzeige: Merkmale der Mail wurden von <paramref name="Count"/> (More: mehr als so vielen) dmOffice-Benutzern gemeldet. 1 heißt nur „bereits gemeldet“.</summary>
    /// <param name="Cls">junk oder phishing</param>
    public sealed record Told(string Cls, int Count, bool More)
    {
        public static Told Of(string cls, int count) => count > 10 ? new(cls, count - 1, true) : new(cls, count, false);
    }

    public enum Rating { None, Uncertain, Junk }

    /// <param name="Phishing">Der Inhalt ist als Phishing gemeldet: vier Textabschnitte oder ein Anhang</param>
    public sealed record Verdict(Rating Level, bool Phishing, List<Hit> Hits)
    {
        public static readonly Verdict Nothing = new(Rating.None, false, []);

        /// <summary>Höchste Zahl eines einzelnen Merkmals, nicht die Summe; null ohne Befund.</summary>
        public Told? Told
        {
            get
            {
                if (Level == Rating.None) return null;
                var cls = Phishing ? FraudShare.Phishing : FraudShare.Junk;
                return FraudShare.Told.Of(cls, Counted(cls).Max(x => x.Count));
            }
        }

        /// <summary>Treffer, deren Zahl angezeigt wird. Nur der Inhalt: Wie oft Mails mit einer Domain oder Nummer gemeldet sind, sagt nichts über diese Mail.</summary>
        internal List<Hit> Counted(string cls)
        {
            var content = Hits.Where(x => x.Kind is FraudMarks.Text or FraudMarks.File).ToList();
            var same = content.Where(x => x.Class == cls).ToList();
            return same.Count > 0 ? same : content;
        }
    }

    private List<Hit> Hits(UserSpace space, MimeMessage m)
    {
        var (_, marks, ofSender) = Marks(space, m);
        if (marks.Count == 0 || !HasDb) return [];
        using var conn = Open();
        if (GetLong(conn, "updated") is not { } at || NowUnix() - at > (long)ListValid.TotalSeconds) return [];
        var hits = new List<Hit>();
        foreach (var x in marks)
            hits.AddRange(UserDb.Query(conn, "SELECT c, n FROM list WHERE h = $h AND k = $k", r => new Hit(x.Kind, x.Hash, r.GetString(0), r.GetInt32(1), x.Kind == FraudMarks.Link && x.Hash == ofSender), ("$h", x.Hash), ("$k", x.Kind)));
        return hits;
    }

    /// <summary>
    /// Wertung: Gemeldet wird immer eine Mail, nie ein einzelnes Merkmal. Auffällig ist eine andere Mail nur, wenn ihr Inhalt übereinstimmt: vier
    /// Textabschnitte oder ein Anhang zusammen mit einem weiteren Merkmal. Absender, Links und Telefonnummern zählen ohne Inhalt nicht, auch nicht
    /// zusammen und auch nicht bei Phishing: Sie stehen in jeder Mail einer Firma, und Betrüger setzen echte ein. So lässt sich keine Domain und keine
    /// Nummer durch Meldungen verbrennen. Ein bis drei Textabschnitte allein sagen nichts: Die Fußzeile steht in jeder Mail desselben Absenders.
    /// Stimmt nur der Text überein, ist die Mail höchstens „unsicher“: Vorlagen wie die Meldungen von WordPress verschicken viele Websites fast wortgleich.
    /// Junk ist sie erst mit einem weiteren Merkmal der gemeldeten Mail.
    /// </summary>
    /// <param name="brand">Nachweislich von einer der oft nachgeahmten Marken (<see cref="RealBrand"/>): Ihre Texte und Nummern stehen auch in nachgeahmten
    /// Mails und kommen mit deren Meldung in die Liste. Solche Mails gelten höchstens als „unsicher“, außer bei einem gelisteten Anhang.</param>
    /// <param name="real">Absenderdomain bestätigt und kein Anbieter, bei dem sich jeder eine Adresse anlegen kann (<see cref="RealSender"/>): Ist
    /// diese Domain selbst gelistet und der Inhalt nicht als Phishing gemeldet, gilt dieselbe Grenze wie bei einer Marke. Ein seriöser Newsletter bleibt so im
    /// Posteingang. Steht die Domain nicht in der Liste, Text und ein weiteres Merkmal aber schon, bleibt es bei Junk: So sieht Spam über wechselnde Domains aus.</param>
    internal static Verdict Rate(List<Hit> hits, bool brand = false, bool real = false)
    {
        var file = hits.Any(x => x.Kind == FraudMarks.File);
        if (hits.Count(x => x.Kind == FraudMarks.Text) < 4 && !(file && hits.Any(x => x.Kind != FraudMarks.File))) return new Verdict(Rating.None, false, hits);
        var bad = hits.Where(x => x.Class == Phishing).ToList();
        var phishing = bad.Any(x => x.Kind == FraudMarks.File) || bad.Count(x => x.Kind == FraudMarks.Text) >= 4;
        // Nur gleicher Text oder nachweislich echter Absender: höchstens unsicher, außer bei einem gelisteten Anhang
        var level = !file && (hits.All(x => x.Kind == FraudMarks.Text) || brand || real && !phishing && hits.Any(x => x.Kind == FraudMarks.Sender)) ? Rating.Uncertain : Rating.Junk;
        return new Verdict(level, phishing, hits);
    }

    private readonly ConditionalWeakTable<MimeMessage, object> _brands = new();

    /// <summary>
    /// Stammt die Mail nachweislich von einer Marke aus <see cref="PhishCheck.Brands"/>? Nur diese: Eine bestätigte Absenderdomain hat jeder, der eine
    /// eigene anmeldet. Hier zählt allein die selbst geprüfte DKIM-Signatur, nicht der Prüfvermerk (Authentication-Results): Schreibt der eigene
    /// Mailserver keinen, könnte der Absender ihn fälschen. Den Schlüssel der Marke liefert das DNS; gefragt wird nur, wenn es darauf ankommt.
    /// </summary>
    internal bool RealBrand(MimeMessage m)
    {
        if (_brands.TryGetValue(m, out var known)) return (bool)known;
        var real = false;
        try
        {
            if (m.Headers.Count(h => h.Id == HeaderId.From) == 1 && m.From.Mailboxes.Count() == 1 && PhishCheck.Ascii(PhishCheck.DomainOf(m.From.Mailboxes.First().Address)) is { } host
                && PhishCheck.Registrable(host) is var domain && PhishCheck.Brands.Contains(domain) && !SafeList.Freemail.Contains(domain) && Forwarders.ServiceOf(domain) == null)
            {
                var verifier = new DkimVerifier(BrandKeys);
                real = m.Headers.Where(h => h.Id == HeaderId.DkimSignature).Take(5).Any(h =>
                {
                    var tags = ArcTrust.Tags(h.Value);
                    // Mit „l=“ ist nur der Anfang des Textes unterschrieben, danach kann jeder etwas anhängen
                    if (tags.ContainsKey("l") || !tags.TryGetValue("d", out var d) || PhishCheck.Ascii(d) is not { } signer || PhishCheck.Registrable(signer) != domain) return false;
                    try { return verifier.Verify(m, h).Status == DkimSignatureStatus.Pass; } catch (Exception) { return false; }
                });
            }
        }
        catch (Exception e) { _log?.LogDebug("Fraud & Junk Prevention: Signatur nicht geprüft: {Error}", e.Message); }
        _brands.AddOrUpdate(m, real);
        return real;
    }

    /// <summary>Schlüsselabfrage per DNS; Tests setzen eine eigene.</summary>
    internal IDnsResolver BrandKeys { get; set; } = ArcTrust.Dns;

    /// <summary>Absenderdomain vom eigenen Mailserver bestätigt, ohne Freemail und Alias-Dienste. Mehrere Absender gelten nicht als bestätigt.</summary>
    private static bool RealSender(UserSpace space, MimeMessage m, SpamSignals.Result r) =>
        !r.DmarcFailed && m.Headers.Count(h => h.Id == HeaderId.From) == 1 && m.From.Mailboxes.Count() == 1 && SafeList.Inspect(space.Db, m, r) is { Verified: true, Freemail: false };

    /// <summary>Was die Liste zu dieser Mail sagt. Nichts bei sicheren Absendern und bei Mails, die der Benutzer selbst entlastet hat.</summary>
    public Verdict Check(UserSpace space, MimeMessage m, SpamSignals.Result signals)
    {
        try
        {
            if (!HasDb || !On(space)) return Verdict.Nothing;
            var v = Rate(Hits(space, m));
            if (v.Level == Rating.None) return Verdict.Nothing;
            using (var conn = Open())
                if (OwnOf(conn, space.User.Id, SpamFilter.KeyOf(m)) == Good) return Verdict.Nothing;
            if (AlwaysTrusted(space, m, signals)) return Verdict.Nothing;
            if (v.Level != Rating.Junk) return v;
            return RealSender(space, m, signals) ? Rate(v.Hits, RealBrand(m), real: true) : RealBrand(m) ? Rate(v.Hits, brand: true) : v;
        }
        catch (Exception e) { _log?.LogWarning("Fraud & Junk Prevention: Prüfung: {Error}", e.Message); return Verdict.Nothing; }
    }

    /// <summary>Für die Meldungen über der Mail, bei jedem Öffnen aus dem aktuellen Bestand gelesen; null ohne Teilnahme oder Befund.</summary>
    public Told? TellOf(UserSpace space, MailAccount account, MimeMessage m) =>
        HasDb && On(space) ? Check(space, m, SpamSignals.Of(m, [account.ImapHost, PhishCheck.DomainOf(account.Email)])).Told : null;

    // [feature:fraudbox]
    /// <summary>Kasten „andere dmOffice-Benutzer“ über der Mail.</summary>
    /// <param name="Cls">Einstufung der anderen: junk oder phishing</param>
    /// <param name="Who">others: Count andere (More: mehr als so viele); own: nur der Benutzer selbst; unsure: lässt sich nicht sicher sagen</param>
    /// <param name="Confirmed">Der Benutzer hat genau diese Mail schon so gemeldet</param>
    public sealed record Box(string Cls, string Who, int Count, bool More, bool Confirmed);

    /// <summary>Der Dienst rechnet jede Minute; so lange kann eine Meldung unterwegs sein, bis sie in der Liste mitzählt.</summary>
    private const long CountedAfter = 180;

    public Box? BoxOf(UserSpace space, MailAccount account, MimeMessage m)
    {
        if (!Features.On(Features.FraudBox) || !HasDb || !On(space)) return null;
        var v = Check(space, m, SpamSignals.Of(m, [account.ImapHost, PhishCheck.DomainOf(account.Email)]));
        if (v.Told is not { } told) return null;
        using var conn = Open();
        var hits = v.Counted(told.Cls);
        int others = 0, unsure = 0;
        var own = false;
        foreach (var x in hits)
        {
            var (n, mine) = OthersOf(conn, space.User.Id, x, told.Cls);
            if (n is { } known) others = Math.Max(others, known); else unsure = Math.Max(unsure, x.Count);
            own |= mine;
        }
        var confirmed = OwnOf(conn, space.User.Id, SpamFilter.KeyOf(m)) == told.Cls;
        if (unsure > others || others == 0 && !own) return new(told.Cls, "unsure", 0, false, confirmed);
        if (others == 0) return new(told.Cls, "own", 0, false, confirmed);
        var t = FraudShare.Told.Of(told.Cls, others);
        return new(told.Cls, "others", t.Count, t.More, confirmed);
    }

    /// <summary>Zahl der anderen zu einem Merkmal wie in der Liste (über 10 vergröbert), ohne die eigene Stimme; nie zu hoch. null: nicht sicher zu
    /// sagen. Mine: Der Benutzer hat das Merkmal selbst so gemeldet.</summary>
    private (int? Others, bool Mine) OthersOf(SqliteConnection conn, string user, Hit x, string cls)
    {
        var votes = UserDb.Query(conn, "SELECT m.user, m.c, m.at FROM votes v JOIN mails m ON m.id = v.id WHERE v.h = $h AND v.k = $k ORDER BY m.id",
            r => (User: r.GetString(0), C: r.GetString(1), At: r.GetInt64(2)), ("$h", x.Hash), ("$k", x.Kind));
        var bad = votes.GroupBy(v => v.User).Where(g => g.Last().C != Good).Select(g => (User: g.Key, g.Last().C, First: g.Min(v => v.At))).ToList();
        if (bad.FirstOrDefault(v => v.User == user) is not { User: not null } me) return (x.Count, false);
        var mine = me.C == cls;
        // Noch nicht beim Dienst oder erst nach dem Laden der Liste gemeldet: Die eigene Stimme zählt dort nicht mit
        var sent = UserDb.Query(conn, "SELECT junk, at FROM sent WHERE h = $h AND k = $k", r => (Junk: r.GetInt64(0), At: r.GetInt64(1)), ("$h", x.Hash), ("$k", x.Kind));
        var updated = GetLong(conn, "updated") ?? 0;
        if (sent.Count == 0 || me.First >= updated) return (x.Count, mine);
        if (bad.Count > 1 || x.Count > 10 || sent[0].Junk < 0 || sent[0].At + CountedAfter > updated) return (null, mine);
        return (x.Count - 1, mine);
    }
    // [/feature:fraudbox]

    /// <summary>Sichere Absender, Adressbuch und Gesendet gehen vor - auch wenn „Sichere Absender nie Junk“ aus ist. Nicht bei nachweislich
    /// gefälschter Absenderadresse, wie überall (<see cref="SpamSignals.Trusted"/>).</summary>
    private static bool AlwaysTrusted(UserSpace space, MimeMessage m, SpamSignals.Result r) =>
        SecurityMails.Is(space.Db, m) || SafeList.Trusts(space.Db, m, r) || (!r.DmarcFailed && SafeSenders.IsKnown(space, m));

    // ---------------- Schon zugestellte Mails ----------------

    /// <summary>Eigener Stand des Bestands (zählt mit jeder Änderung hoch) - vor der Prüfung einer Mail lesen, für <see cref="Remember"/>.</summary>
    public long Seq() { if (!HasDb) return 0; using var conn = Open(); return GetLong(conn, "seq") ?? 0; }

    /// <summary>Mail bleibt im Posteingang: Merkmale für 48 Stunden merken.</summary>
    /// <param name="seq">Stand, mit dem sie geprüft ist</param>
    public void Remember(UserSpace space, MailAccount account, string folder, uint uid, MimeMessage m, long seq)
    {
        try
        {
            if (!On(space) || MarksOf(space, m) is not { Count: > 0 } marks) return;
            var now = NowUnix();
            long current;
            using (var conn = Open())
            {
                using var tx = conn.BeginTransaction();
                UserDb.Exec(conn, "DELETE FROM seen WHERE at < $t OR (user = $u AND account = $a AND folder = $f AND uid = $i)", ("$t", now - (long)SeenKeep.TotalSeconds),
                    ("$u", space.User.Id), ("$a", account.Id), ("$f", folder), ("$i", (long)uid));
                var id = UserDb.Query(conn, "INSERT INTO seen(user, account, folder, uid, mail, at, seq) VALUES($u, $a, $f, $i, $m, $t, $s) RETURNING id", r => r.GetInt64(0),
                    ("$u", space.User.Id), ("$a", account.Id), ("$f", folder), ("$i", (long)uid), ("$m", SpamFilter.KeyOf(m)), ("$t", now), ("$s", seq)).First();
                foreach (var x in marks) UserDb.Exec(conn, "INSERT OR IGNORE INTO seen_marks(h, k, id) VALUES($h, $k, $i)", ("$h", x.Hash), ("$k", x.Kind), ("$i", id));
                current = GetLong(conn, "seq") ?? 0;
                tx.Commit();
            }
            // Der Bestand ist während der Prüfung neuer geworden
            if (current != seq) _ = Task.Run(Recheck);
        }
        catch (Exception e) { _log?.LogWarning("Fraud & Junk Prevention: {Error}", e.Message); }
    }

    public sealed record SeenMail(string User, string Account, string Folder, uint Uid, string Mail);

    /// <summary>Behandelt eine zugestellte Mail, zu der neue Merkmale gekommen sind (<see cref="FraudShareJob"/>).</summary>
    internal Action<SeenMail>? Found { get; set; }

    private readonly object _recheck = new();

    /// <summary>Mails der letzten 48 Stunden gegen genau die Einträge prüfen, die seit ihrer Prüfung dazugekommen sind.</summary>
    internal void Recheck()
    {
        if (Found is not { } found || !Available) return;
        lock (_recheck)
        {
            List<SeenMail> hits;
            using (var conn = Open())
            {
                using var tx = conn.BeginTransaction();
                hits = UserDb.Query(conn, @"SELECT DISTINCT s.user, s.account, s.folder, s.uid, s.mail FROM seen s JOIN seen_marks x ON x.id = s.id JOIN list l ON l.h = x.h AND l.k = x.k
                        WHERE l.seq > s.seq AND s.at >= $t", r => new SeenMail(r.GetString(0), r.GetString(1), r.GetString(2), (uint)r.GetInt64(3), r.GetString(4)),
                    ("$t", NowUnix() - (long)SeenKeep.TotalSeconds));
                UserDb.Exec(conn, "UPDATE seen SET seq = (SELECT CAST(value AS INTEGER) FROM kv WHERE key = 'seq')");
                tx.Commit();
            }
            foreach (var h in hits)
                try { found(h); }
                catch (Exception e) { _log?.LogWarning("Fraud & Junk Prevention: Nachprüfung: {Error}", e.Message); }
        }
    }
}
// [/feature:fraudshare]
