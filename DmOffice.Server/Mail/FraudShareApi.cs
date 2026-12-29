// [feature:fraudshare]
using DmOffice.Core;
using MimeKit;

namespace DmOffice.Mail;

/// <summary>Teilnahme, Status und Melden für die Oberfläche (/api/settings/fraud, /api/mail/fraud, /api/mail/{konto}/report).</summary>
public static class FraudShareApi
{
    public record JoinBody(bool On);

    /// <summary>available: auf diesem Server erlaubt; on: Einstellung des Benutzers; active: beides, die Befehle zum Melden sind da.</summary>
    public static object State(UserSpace space, FraudShare fraud)
    {
        var on = space.Settings.Spam.FraudShare;
        // Den Status der Installation nur zeigen, solange der Benutzer selbst teilnimmt
        var s = on && fraud.Available ? fraud.Status() : null;
        return new
        {
            available = fraud.Available, on, active = on && fraud.Available, version = s?.Version, updated = s?.Updated, outdated = s?.Outdated ?? false, blocked = s?.Blocked ?? false,
            entries = s?.Entries ?? 0, failed = s?.Failed ?? false,
            // Kennung der Installation nur für Admins (in dmOffice Desktop ist es der einzige Benutzer); null, solange nicht angemeldet
            id = space.User.IsAdmin ? s?.Id : null,
        };
    }

    public static void Set(UserSpace space, FraudShare fraud, bool on)
    {
        var before = space.Settings.Spam.FraudShare;
        if (before != on) space.UpdateSettings(s => s.Spam.FraudShare = on);
        if (on) { if (!before || fraud.Status() is { Version: null } or { Blocked: true }) fraud.Joined(); }
        else if (before) fraud.Left(space.User.Id);
    }

    /// <summary>Gehört die Mail zu denen, die man melden kann (nicht Gesendet, Entwürfe, Postausgang)?</summary>
    internal static bool Reportable(UserSpace space, string account, string folder) => MailStore.Folder(space.Db, account, folder)?.Special is not ("sent" or "drafts");

    public static void Map(RouteGroupBuilder api)
    {
        // E-Mail-Modul geöffnet: Bestand im Hintergrund auffrischen, wenn die letzte Abfrage mehr als zehn Minuten zurückliegt
        api.MapPost("/fraud/refresh", (HttpContext http, FraudShare fraud) =>
        {
            if (!Features.On(Features.FraudShare)) return Results.NotFound();
            fraud.Opened(http.Space());
            return Results.NoContent();
        });

        // Eigener Meldestand einer Mail und ob es einen Hinweis zu ihr gibt: für die Klappe „Melden“
        api.MapGet("/{acc}/report", async (string acc, string folder, uint uid, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            var space = http.Space();
            if (FraudShare.Shared is not { } fraud || !fraud.On(space)) return Results.NotFound();
            var account = space.Account(acc);
            return Results.Ok(StandOf(space, fraud, account, folder, uid, await MailApi.Load(space, account, folder, uid, pool, ct)));
        });

        // „Junk melden“, „Phishing melden“, „Als vertrauenswürdig einstufen“: je Aufruf genau eine Mail
        api.MapPost("/{acc}/report", async (string acc, ReportBody body, HttpContext http, ImapPool pool, MailSync sync, MailOutbox outbox, CancellationToken ct) =>
        {
            var space = http.Space();
            if (FraudShare.Shared is not { } fraud || !fraud.On(space)) return Results.NotFound();
            if (body.As is not (FraudShare.Junk or FraudShare.Phishing or FraudShare.Good)) return Results.BadRequest(new { error = "Unbekannte Klasse." });
            var account = space.Account(acc);
            var m = await MailApi.Load(space, account, body.Folder, body.Uid, pool, ct);
            var filed = body.As == FraudShare.Good ? Trust(space, account, body, m, fraud, sync, outbox) : Report(space, account, body, m, fraud, sync, outbox);
            // changed: Diese Mail war bisher anders eingestuft - nur dann nimmt „Rückgängig“ etwas zurück
            return Results.Ok(new { reported = filed == FraudShare.Filed.Reported, changed = filed is FraudShare.Filed.Reported or FraudShare.Filed.Noted });
        });
    }

    // ---------------- Melden: immer nur eine Mail ----------------

    /// <param name="As">junk, phishing oder good</param>
    public record ReportBody(string Folder, uint Uid, string As);

    /// <param name="Own">So hat der Benutzer genau diese Mail eingestuft (junk, phishing, good); null: noch nicht</param>
    /// <param name="Flagged">Die Mail liegt im Junk-Ordner, oder dmOffice zeigt einen Betrugs- oder Junk-Hinweis</param>
    /// <param name="Reportable">false: Gesendetes und Entwürfe</param>
    public sealed record Stand(string? Own, bool Flagged, bool Reportable);

    internal static Stand StandOf(UserSpace space, FraudShare fraud, MailAccount account, string folder, uint uid, MimeMessage m)
    {
        if (!Reportable(space, account.Id, folder)) return new(null, false, false);
        var flagged = MailStore.Folder(space.Db, account.Id, folder)?.Special == "junk" || MailStore.Row(space.Db, account.Id, folder, uid)?.Spam >= Unsure
            || HasWarning(space, account, folder, uid, m) || fraud.TellOf(space, account, m) != null;
        return new(fraud.OwnOf(space, SpamFilter.KeyOf(m)), flagged, true);
    }

    /// <summary>Ab diesem Wert steht über der Mail „Der Spamfilter ist unsicher“ (ReadingPane).</summary>
    private const double Unsure = 0.2;

    private static bool HasWarning(UserSpace space, MailAccount account, string folder, uint uid, MimeMessage m)
    {
        var key = MailVirus.KeyOf(m, account.Id, folder, uid);
        if (MailVirus.Of(space.Db, key) != null) return true;
        var found = PhishCheck.Check(space, account, m);
        // [feature:phishtrust]
        if (Features.On(Features.PhishTrust)) found = PhishDismissed.Apply(space.Db, key, found);
        // [/feature:phishtrust]
        // [feature:mailtoself]
        if (found is [{ Kind: "toself" }]) return false; // nur ein Hinweis, für sich allein keine Warnung
        // [/feature:mailtoself]
        return found is { Count: > 0 };
    }

    /// <summary>„Junk melden“ und „Phishing melden“: melden, als Junk lernen und nach Junk verschieben; im Junk-Ordner bleibt die Mail liegen.</summary>
    private static FraudShare.Filed Report(UserSpace space, MailAccount account, ReportBody body, MimeMessage m, FraudShare fraud, MailSync sync, MailOutbox outbox)
    {
        var junk = MailStore.Folders(space.Db, account.Id).FirstOrDefault(f => f.Special == "junk") ?? throw new InvalidOperationException("Kein Junk-Ordner gefunden.");
        var filed = !Reportable(space, account.Id, body.Folder) ? FraudShare.Filed.Nothing : fraud.Report(space, m, body.As
            , fraud.PairsOf(space, account, m, body.As) // [feature:fraudpairs]
            );
        // Im Junk-Ordner schon gleich gemeldet: nichts zu tun
        if (junk.Path == body.Folder && filed == FraudShare.Filed.Same) return filed;
        SpamFilter.Train(space.Db, m, spam: true);
        JunkPrints.Shared?.Report(space, m);
        // Bei Phishing kein automatisches Abmelden: Das bestätigte einem Betrüger die Adresse
        if (body.As == FraudShare.Junk) AutoUnsubscribe.Trigger(space, account, m, body.Folder, [body.Uid]);
        if (junk.Path != body.Folder) MailApi.Move(space, account, outbox, sync, body.Folder, [body.Uid], junk.Path);
        return filed;
    }

    /// <summary>„Als vertrauenswürdig einstufen“, auch „Kein Junk“ und „Kein Betrug“ über der Mail: als gut lernen, Hinweise ausblenden, aus Junk
    /// zurück in den Posteingang. Gemeldet wird nur, wenn es einen Hinweis gab.</summary>
    private static FraudShare.Filed Trust(UserSpace space, MailAccount account, ReportBody body, MimeMessage m, FraudShare fraud, MailSync sync, MailOutbox outbox)
    {
        var stand = StandOf(space, fraud, account, body.Folder, body.Uid, m);
        if (!stand.Flagged) return FraudShare.Filed.Nothing;
        var filed = fraud.Clear(space, m
            , fraud.PairsOf(space, account, m, FraudShare.Good) // [feature:fraudpairs]
            );
        SpamFilter.Train(space.Db, m, spam: false);
        JunkPrints.Shared?.Withdraw(space, m);
        // [feature:phishtrust]
        if (Features.On(Features.PhishTrust)) PhishDismissed.Mark(space.Db, MailVirus.KeyOf(m, account.Id, body.Folder, body.Uid));
        // [/feature:phishtrust]
        SmartMail.Confirmed(space); // [feature:smarthold]
        if (MailStore.Folder(space.Db, account.Id, body.Folder)?.Special == "junk")
        {
            SmartMail.Release(space, account.Id, m.MessageId); // [feature:smarthold]
            MailApi.UnreadIfWanted(space, account, outbox, body.Folder, [body.Uid]);
            MailApi.Move(space, account, outbox, sync, body.Folder, [body.Uid], MailStore.Folders(space.Db, account.Id).First(f => f.Special == "inbox").Path);
        }
        else
        {
            MailStore.SetSpamScore(space.Db, account.Id, body.Folder, body.Uid, 0);
            sync.Touch(space.User.Id);
        }
        return filed;
    }

    /// <summary>
    /// Eine schon zugestellte Mail, zu der neue Einträge der Liste passen: Ungelesen wird sie behandelt wie beim Eintreffen (Bewertung, Junk).
    /// Gelesen bleibt sie liegen und bekommt höchstens die Markierung „unsicher“, damit der Hinweis über der Mail steht.
    /// </summary>
    internal static void Found(FraudShare fraud, UserSpace space, FraudShare.SeenMail x, MailSync sync, MailOutbox outbox)
    {
        if (!fraud.On(space) || space.User.LockedOut) return;
        var account = space.Settings.ActiveMailAccounts().FirstOrDefault(a => a.Id == x.Account);
        if (account == null || MailStore.Folder(space.Db, x.Account, x.Folder)?.Special != "inbox") return;
        if (MailStore.Row(space.Db, x.Account, x.Folder, x.Uid) is not { } row || MailStore.Raw(space.Db, x.Account, x.Folder, x.Uid) is not { } raw) return;
        var m = MimeMessage.Load(new MemoryStream(raw));
        if (SpamFilter.KeyOf(m) != x.Mail) return;
        var spam = space.Settings.Spam;
        // 0: von Hand als „Kein Junk“ entschieden
        if (spam.Enabled && row.Spam != 0)
        {
            var (nspam, nham) = SpamFilter.Counts(space.Db);
            var learned = nspam >= spam.MinTrained && nham >= spam.MinTrained;
            var (score, _, signals) = SpamSignals.Judge(space, account, m, learned ? SpamFilter.Score(space.Db, m) : null);
            if (score is double s && signals.Fraud.Level != FraudShare.Rating.None)
            {
                if (row.Seen) s = Math.Min(s, Math.Max(spam.HamCutoff, spam.SpamCutoff - 0.01));
                MailStore.SetSpamScore(space.Db, x.Account, x.Folder, x.Uid, s);
                if (!row.Seen && s >= spam.SpamCutoff && MailStore.Folders(space.Db, x.Account).FirstOrDefault(f => f.Special == "junk") is { } junk)
                {
                    JunkLearn.MarkMoved(space.Db, m);
                    if (Features.On(Features.JunkRead) && spam.JunkMarkRead) MailApi.SetFlags(space, account, outbox, x.Folder, [x.Uid], seen: true, flagged: null);
                    MailApi.Move(space, account, outbox, sync, x.Folder, [x.Uid], junk.Path);
                }
            }
        }
        sync.Touch(space.User.Id);
    }
}

/// <summary>Hintergrundarbeit von <see cref="FraudShare"/>: gesammelte Meldungen absenden, vor der ersten anmelden, zugestellte Mails nachprüfen. Kein
/// Zeitgeber - ohne Anstoß (Meldung, Teilnahme, neue Einträge) ruht sie.</summary>
public sealed class FraudShareJob(FraudShare fraud, Spaces spaces, MailSync sync, MailOutbox outbox, ILogger<FraudShareJob> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        await Task.Yield();
        fraud.Found = x => FraudShareApi.Found(fraud, spaces.Get(x.User), x, sync, outbox);
        TimeSpan? wait = TimeSpan.FromSeconds(30);
        while (!stop.IsCancellationRequested)
        {
            try
            {
                await fraud.WaitForWork(wait, stop);
                wait = await fraud.WorkAsync(stop);
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { return; }
            catch (Exception e)
            {
                log.LogWarning("Fraud & Junk Prevention: {Error}", e.Message);
                wait = TimeSpan.FromMinutes(5);
            }
        }
    }
}
// [/feature:fraudshare]
