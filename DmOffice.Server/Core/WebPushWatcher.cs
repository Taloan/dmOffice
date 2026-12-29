using System.Text.Json;
using DmOffice.Chat;
using DmOffice.Mail;

namespace DmOffice.Core;

/// <summary>
/// Web Push für Mail und Termine: alle 30 Sekunden je Benutzer mit Abo - neue ungelesene Mail im Posteingang
/// (Absender, Betreff) und fällige Erinnerungen. Es gelten die Schalter unter Einstellungen → Benachrichtigungen
/// („E-Mail“, „Kalender“). Der Chat meldet sich selbst (ChatPush), sofort.
/// </summary>
public sealed class WebPushWatcher(WebPush web, Spaces spaces, IServiceProvider services, ILogger<WebPushWatcher> log) : BackgroundService
{
    private readonly Dictionary<(string User, string Account), uint> _mailSeen = new();
    private readonly Dictionary<string, DateTime> _remindedUntil = new();

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(30), stop);
            while (!stop.IsCancellationRequested)
            {
                HashSet<string> users;
                try { users = web.Users(); }
                catch (Exception ex) when (ex is not OutOfMemoryException) { log.LogWarning("Web-Push: {Error}", ex.Message); users = []; }
                foreach (var user in users)
                {
                    try
                    {
                        var space = spaces.Get(user);
                        var (mail, calendar) = Switches(space);
                        if (mail) await NewMail(space, stop);
                        if (calendar) await Reminders(space, stop);
                        else _remindedUntil.Remove(user);
                    }
                    catch (Exception ex) when (!stop.IsCancellationRequested) { log.LogWarning("Web-Push für {User}: {Error}", user, ex.Message); }
                }
                await Task.Delay(TimeSpan.FromSeconds(30), stop);
            }
        }
        catch (OperationCanceledException) { }
    }

    /// <summary>Die Schalter der Oberfläche (ui.prefs) - ohne Eintrag an.</summary>
    private static (bool Mail, bool Calendar) Switches(UserSpace space)
    {
        try
        {
            using var doc = JsonDocument.Parse(space.Db.Get("ui.prefs") ?? "{}");
            bool On(string k) => !doc.RootElement.TryGetProperty(k, out var v) || v.ValueKind != JsonValueKind.False;
            return (On("notifyMail"), On("notifyCalendar"));
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { return (true, true); }
    }

    /// <summary>Neue ungelesene Mail im Posteingang: eine Benachrichtigung je Konto und Runde (die neueste, „+ n weitere“).</summary>
    private async Task NewMail(UserSpace space, CancellationToken ct)
    {
        foreach (var a in space.Settings.ActiveMailAccounts())
        {
            var inbox = MailStore.Folders(space.Db, a.Id).FirstOrDefault(f => f.Special == "inbox");
            if (inbox == null) continue;
            var (_, items) = MailStore.List(space.Db, a.Id, inbox.Path, 0, 20, "unread");
            var max = items.Count == 0 ? 0u : items.Max(m => m.Uid);
            var key = (space.User.Id, a.Id);
            // Beim ersten Blick nichts Altes melden
            if (!_mailSeen.TryGetValue(key, out var seen)) { _mailSeen[key] = max; continue; }
            // Kategorien ohne Benachrichtigung (Einstellungen → Kategorien) nicht melden
            var fresh = items.Where(m => m.Uid > seen && !DmOffice.Settings.Categories.Silenced(space.Settings, m.Keywords)).OrderByDescending(m => m.Date).ToList();
            if (max > seen) _mailSeen[key] = max;
            if (fresh.Count == 0) continue;
            var m = fresh[0];
            await SendMailNotice(space, a, m.From, m.Subject, fresh.Count, ct);
        }
    }

    private Task SendMailNotice(UserSpace space, MailAccount account, Addr? sender, string subject, int count, CancellationToken ct)
    {
        // Feste Texte in der Sprache des Kontos (Einstellung der Oberfläche); Absender und Betreff bleiben, wie sie sind
        var en = Pukki.WantsEnglish(space);
        var from = sender is { } f ? (string.IsNullOrWhiteSpace(f.Name) ? f.Address : f.Name) : account.Name;
        var body = (string.IsNullOrWhiteSpace(subject) ? (en ? "(no subject)" : "(ohne Betreff)") : subject) + (count > 1 ? (en ? $" (+ {count - 1} more)" : $" (+ {count - 1} weitere)") : "");
        return web.Send(space.User.Id, from ?? (en ? "New email" : "Neue E-Mail"), body, "/#/mail", "mail-" + account.Id, ct: ct);
    }

    /// <summary>Erinnerungen, die seit der letzten Runde fällig wurden (eigene und geteilte Kalender).</summary>
    private async Task Reminders(UserSpace space, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var user = space.User.Id;
        if (!_remindedUntil.TryGetValue(user, out var from)) { _remindedUntil[user] = now; return; }
        _remindedUntil[user] = now;
        var today = DateOnly.FromDateTime(Pukki.Now(space));
        var en = Pukki.WantsEnglish(space);
        // Datum und Dauer in der Sprache des Kontos; der Titel des Termins bleibt, wie er ist
        string Local(string de) => en ? Pukki.EnglishText(de, sentences: false) : de;
        // Ab 2.2 (Kennungen calremind ...): mehrere Erinnerungen, Kalender-Standard; ganztägig ohne Uhrzeit
        if (Pim.CalendarReminders.Active)
        {
            foreach (var d in Pim.CalendarReminders.Due(services, space, from, now))
            {
                var lead = (int)Math.Round((d.StartUtc - d.FireUtc).TotalMinutes);
                var text = d.AllDay
                    ? Local(PukkiParse.DayText(DateOnly.ParseExact(d.Start[..10], "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), today) + " (ganztägig)")
                    : Local(PukkiParse.DayText(DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(d.StartUtc, space.Zone)), today) + " "
                      + TimeZoneInfo.ConvertTimeFromUtc(d.StartUtc, space.Zone).ToString("HH:mm") + (lead > 0 ? $" (in {PukkiService.Span(lead)})" : ""));
                await web.Send(user, d.Title, text, "/#/calendar", $"reminder-{d.Title}-{d.StartUtc:yyyyMMddHHmm}-{d.Minutes}", urgent: true, ct);
            }
            return;
        }
        foreach (var (title, start, minutes) in PukkiService.DueReminders(services, space, from, now))
        {
            var local = TimeZoneInfo.ConvertTimeFromUtc(start, space.Zone);
            var when = Local(PukkiParse.DayText(DateOnly.FromDateTime(local), today) + " " + local.ToString("HH:mm") + (minutes > 0 ? $" (in {PukkiService.Span(minutes)})" : ""));
            await web.Send(user, title, when, "/#/calendar", $"reminder-{title}-{start:yyyyMMddHHmm}", urgent: true, ct);
        }
    }
}
