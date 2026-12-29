using System.Globalization;
using DmOffice.Chat;
using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice.Emergency;

/// <summary>
/// Notfallzugang (Version 2): gewaehrt nach Ablauf der Frist, erinnert alle, die widersprechen duerfen, taeglich - ueber
/// Pukki im Chat, also auch per Push aufs Handy - und sagt dem Anfragenden, wie es ausgegangen ist.
/// </summary>
public sealed class EmergencyService(IServiceProvider services, EmergencyStore store, ILogger<EmergencyService> log) : BackgroundService
{
    public const string DenyKey = "emergency-deny";
    public const string GrantKey = "emergency-grant"; // [feature:emergrant]
    private static readonly TimeSpan RemindEvery = TimeSpan.FromHours(20);

    private static readonly TimeSpan Every = TimeSpan.FromMinutes(1);

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        // Release-Liste: in dieser Version nicht freigeschaltet - nichts im Hintergrund
        if (!DmOffice.Core.Features.InRelease(DmOffice.Core.Features.Emergency)) return;
        try { await Task.Delay(TimeSpan.FromSeconds(20), ct); } catch (OperationCanceledException) { return; }
        ClearSettled(); // [feature:emergrant]
        while (!ct.IsCancellationRequested)
        {
            try { if (DmOffice.Core.Features.On(DmOffice.Core.Features.Emergency)) Tick(DateTime.UtcNow); else store.Postpone(Every); }
            catch (Exception e) { log.LogWarning(e, "Notfallzugang: Durchgang fehlgeschlagen"); }
            try { await Task.Delay(Every, ct); } catch (OperationCanceledException) { return; }
        }
    }

    /// <summary>Faellige Anfragen gewaehren, an offene taeglich erinnern.</summary>
    public void Tick(DateTime now)
    {
        foreach (var r in store.OpenRequests())
        {
            if (store.Package(r.Package) is not { } p) continue;
            if (r.Due <= now)
            {
                var granted = store.Grant(r.Id);
                // Kam „Kein Notfall“ oder Zurückziehen im selben Augenblick, gilt das - keine Meldung „gewährt“
                if (granted.State != EmergencyRequest.Granted) continue;
                log.LogInformation("Notfallzugang: Frist abgelaufen, {Requester} hat Zugriff", Name(r.Requester));
                Granted(p, granted);
            }
            else if (r.LastReminder == null || now - r.LastReminder > RemindEvery)
            {
                Remind(p, r, first: r.LastReminder == null);
                store.Reminded(r.Id);
            }
        }
    }

    // ---------------- Nachrichten ----------------

    /// <summary>Neue Anfrage: gleich alle benachrichtigen, die widersprechen duerfen, und den Anfragenden.</summary>
    public void Asked(EmergencyPackage p, EmergencyRequest r)
    {
        Remind(p, r, first: true);
        store.Reminded(r.Id);
        Tell(r.Requester, En(r.Requester)
            ? $"Your request for the emergency access “{p.Name}” from {Name(p.Owner)} has been received. If nobody confirms by {When(r.Requester, r.Due)} "
                + "that there is no emergency, you get access – I'll let you know."
            : $"Deine Anfrage für den Notfallzugang „{p.Name}“ von {Name(p.Owner)} ist eingegangen. Wenn bis {When(r.Requester, r.Due)} "
                + "niemand bestätigt, dass kein Notfall vorliegt, bekommst du Zugriff – "
                + (IsContact(r.Requester) ? "den Stand kannst du jederzeit über deinen Link sehen." : "ich sage dir Bescheid."));
    }

    private void Remind(EmergencyPackage p, EmergencyRequest r, bool first)
    {
        foreach (var v in store.Vetoers(p).Where(v => v != r.Requester))
        {
            var en = En(v);
            var whose = en ? (v == p.Owner ? "your emergency access" : $"the emergency access of {Name(p.Owner)}")
                : v == p.Owner ? "deinen Notfallzugang" : $"den Notfallzugang von {Name(p.Owner)}";
            var text = en
                ? (first ? "⚠️ " : "⚠️ Reminder: ") + $"{Name(r.Requester)} has requested {whose} “{p.Name}”. "
                    + $"If nobody confirms by {When(v, r.Due)} that there is no emergency, {Name(r.Requester)} gets access to {ContentEn(p)}."
                : (first ? "⚠️ " : "⚠️ Erinnerung: ") + $"{Name(r.Requester)} hat {whose} „{p.Name}“ angefordert. "
                    + $"Wenn niemand bis {When(v, r.Due)} bestätigt, dass kein Notfall vorliegt, bekommt {Name(r.Requester)} Zugriff auf {Content(p)}.";
            var actions = new List<ChatAction> { new(DenyKey, en ? "No emergency" : "Kein Notfall", r.Id) };
            // [feature:emergrant]
            // Nur der Besitzer kann sofort gewähren - die App und das Web fragen dafür Passwort oder Fingerabdruck ab
            if (v == p.Owner && DmOffice.Core.Features.On(DmOffice.Core.Features.EmergencyGrant)) actions.Add(new(GrantKey, en ? "Grant now" : "Sofort gewähren", r.Id));
            // [/feature:emergrant]
            Tell(v, text, actions);
        }
    }

    public void Denied(EmergencyPackage p, EmergencyRequest r)
    {
        var by = Name(r.DecidedBy ?? p.Owner);
        Tell(r.Requester, En(r.Requester) ? $"All good, there is no emergency – {by} has confirmed this for “{p.Name}”."
            : $"Alles gut, es gibt keinen Notfall – {by} hat das für „{p.Name}“ bestätigt.");
        foreach (var v in store.Vetoers(p).Where(v => v != r.Requester && v != r.DecidedBy))
            Tell(v, En(v) ? $"{by} has confirmed that there is no emergency – the request from {Name(r.Requester)} for “{p.Name}” is settled."
                : $"{by} hat bestätigt, dass kein Notfall vorliegt – die Anfrage von {Name(r.Requester)} für „{p.Name}“ ist erledigt.");
        ClearSettled(); // [feature:emergrant]
    }

    private void Granted(EmergencyPackage p, EmergencyRequest r) => Granted(p, r, now: false);

    /// <param name="now">Vom Besitzer sofort gewährt statt nach Ablauf der Frist.</param>
    private void Granted(EmergencyPackage p, EmergencyRequest r, bool now)
    {
        var why = now ? $"{Name(p.Owner)} hat dir für den Notfallzugang „{p.Name}“ sofort Zugriff gegeben."
            : $"Die Frist für den Notfallzugang „{p.Name}“ von {Name(p.Owner)} ist abgelaufen, ohne dass jemand widersprochen hat.";
        var how = new List<string>();
        if (p.Folders.Count > 0) how.Add("die Ordner stehen in der Dateiablage unter „Mit mir geteilt“");
        if (p.HasText || p.Files.Count > 0) how.Add("Notfalltext und Dateien öffnest du mit dem Notfallcode unter Einstellungen → Notfallzugang");
        if (p.Account) how.Add("das Konto öffnest du unter Einstellungen → Notfallzugang");
        if (r.MadeAdmin) how.Add("du hast jetzt Verwaltungsrechte");
        // Person ohne Konto: jetzt hat sie eins - das Passwort legt sie über ihren Link fest
        if (store.ContactByUser(r.Requester) is { } pc && !pc.Contact.PasswordSet && users().ById(r.Requester) is { } u)
            Mail(pc.Package, pc.Contact, why + " "
                + $"Du hast jetzt Zugriff auf {Content(p)}.\n\nDafür hat dmOffice ein Konto für dich angelegt, Anmeldename: {u.Login}. "
                + "Über deinen Link kannst du mit dem Notfallcode dein Passwort festlegen und dich danach anmelden.");
        if (En(r.Requester))
        {
            var whyEn = now ? $"{Name(p.Owner)} has given you immediate access to the emergency access “{p.Name}”."
                : $"The waiting period for the emergency access “{p.Name}” from {Name(p.Owner)} has ended without anyone objecting.";
            var howEn = new List<string>();
            if (p.Folders.Count > 0) howEn.Add("the folders are in File storage under “Shared with me”");
            if (p.HasText || p.Files.Count > 0) howEn.Add("open the emergency text and files with the emergency code under Settings → Emergency access");
            if (p.Account) howEn.Add("open the account under Settings → Emergency access");
            if (r.MadeAdmin) howEn.Add("you now have admin rights");
            Tell(r.Requester, whyEn + " "
                + $"You now have access to {ContentEn(p)}" + (howEn.Count > 0 ? " – " + string.Join("; ", howEn) : "") + ".");
        }
        else Tell(r.Requester, why + " "
            + $"Du hast jetzt Zugriff auf {Content(p)}" + (how.Count > 0 ? " – " + string.Join("; ", how) : "") + ".");
        foreach (var v in store.Vetoers(p).Where(v => v != r.Requester))
            Tell(v, En(v)
                ? now
                    ? (v == p.Owner ? $"You have given {Name(r.Requester)} immediate access to “{p.Name}” ({ContentEn(p)})." : $"{Name(p.Owner)} has given {Name(r.Requester)} immediate access to “{p.Name}” ({ContentEn(p)}).")
                        + " The access can be ended under Settings → Emergency access."
                    : $"The waiting period has ended: {Name(r.Requester)} now has access to “{p.Name}” ({ContentEn(p)}). "
                        + "The access can be ended under Settings → Emergency access."
                : now
                ? (v == p.Owner ? $"Du hast {Name(r.Requester)} sofort Zugriff auf „{p.Name}“ gegeben ({Content(p)})." : $"{Name(p.Owner)} hat {Name(r.Requester)} sofort Zugriff auf „{p.Name}“ gegeben ({Content(p)}).")
                    + " Beenden lässt sich der Zugriff unter Einstellungen → Notfallzugang."
                : $"Die Frist ist abgelaufen: {Name(r.Requester)} hat jetzt Zugriff auf „{p.Name}“ ({Content(p)}). "
                    + "Beenden lässt sich der Zugriff unter Einstellungen → Notfallzugang.");
        ClearSettled(); // [feature:emergrant]
    }

    // [feature:emergrant]
    /// <summary>Der Besitzer hat sofort gewährt (bestätigt mit Passwort oder Biometrie).</summary>
    public void GrantedNow(EmergencyPackage p, EmergencyRequest r) => Granted(p, r, now: true);

    /// <summary>Paket deaktiviert: offene Anfragen sind beendet.</summary>
    public void Ended(EmergencyPackage p, EmergencyRequest r)
    {
        Tell(r.Requester, En(r.Requester) ? $"{Name(p.Owner)} has deactivated the emergency package “{p.Name}”. Your request has therefore ended."
            : $"{Name(p.Owner)} hat das Notfallpaket „{p.Name}“ deaktiviert. Deine Anfrage ist damit beendet.");
        ClearSettled();
    }

    /// <summary>
    /// Knöpfe „Kein Notfall“ und „Sofort gewähren“ aus Pukkis Nachrichten nehmen, sobald über die Anfrage entschieden ist
    /// (auch in älteren Erinnerungen); das Ergebnis steht in Pukkis nächster Nachricht.
    /// </summary>
    public void ClearSettled()
    {
        try
        {
            services.GetRequiredService<ChatStore>().ClearActions("\"emergency-", a => (a.Key == DenyKey || a.Key == GrantKey)
                && store.Request(a.Data ?? "")?.State != EmergencyRequest.Open);
        }
        catch (Exception e) { log.LogWarning(e, "Notfallzugang: Knöpfe entschiedener Anfragen nicht entfernt"); }
    }

    /// <summary>Knopf „Sofort gewähren“ ohne Bestätigung (ältere App): auf die Einstellungen verweisen.</summary>
    public const string GrantFromChatText = "Zum sofortigen Gewähren musst du dich bestätigen. Das geht unter [Einstellungen → Notfallzugang](#/settings/emergency) oder in der aktuellen App.";
    // [/feature:emergrant]

    // [feature:emeralarm]
    /// <summary>Viele falsche Notfallcodes zu einem Paket in kurzer Zeit: Besitzer und Verwaltung erfahren es (Pukki, also auch per Push).</summary>
    public void Alarmed(EmergencyPackage p, EmergencyAlarm.Alarm a)
    {
        log.LogWarning("Notfallzugang: Alarm für Paket {Package} von {Owner} - {Count} falsche Notfallcodes in 10 Minuten von {Ips} Adresse(n): {List}",
            p.Id, Name(p.Owner), a.Count, a.Ips.Count, string.Join(", ", a.Ips));
        Tell(p.Owner, En(p.Owner)
            ? $"🚨 A wrong emergency code was entered {a.Count} times in the last 10 minutes for your emergency package “{p.Name}”. "
                + "This may be an attempt to guess the emergency code. dmOffice is now slowing down the connections involved; your authorized users can still request access. "
                + "If someone requests the emergency access although there is no emergency, confirm with “No emergency”. The log is under Settings → Emergency access."
            : $"🚨 Zu deinem Notfallpaket „{p.Name}“ wurde in den letzten 10 Minuten {a.Count}-mal vergeblich ein Notfallcode eingegeben. "
            + "Das kann ein Versuch sein, den Notfallcode zu erraten. dmOffice bremst die beteiligten Verbindungen jetzt stärker; deine Berechtigten können weiterhin anfordern. "
            + "Fordert jemand den Notfallzugang an, obwohl kein Notfall vorliegt, bestätigst du mit „Kein Notfall“. Das Protokoll steht unter Einstellungen → Notfallzugang.");
        foreach (var admin in users().All().Where(u => u.IsAdmin && u.Id != p.Owner))
            Tell(admin.Id, En(admin.Id)
                ? $"🚨 Security: A wrong emergency code was entered {a.Count} times in the last 10 minutes for the emergency package “{p.Name}” of {Name(p.Owner)} "
                    + $"({a.Ips.Count} {(a.Ips.Count == 1 ? "address" : "addresses")}: {string.Join(", ", a.Ips)}). dmOffice is now slowing down these addresses. "
                    + $"{Name(p.Owner)} has been notified. Details are under Admin → Security."
                : $"🚨 Sicherheit: Zum Notfallpaket „{p.Name}“ von {Name(p.Owner)} wurde in den letzten 10 Minuten {a.Count}-mal vergeblich ein Notfallcode eingegeben "
                + $"({a.Ips.Count} {(a.Ips.Count == 1 ? "Adresse" : "Adressen")}: {string.Join(", ", a.Ips)}). dmOffice bremst diese Adressen jetzt stärker. "
                + $"{Name(p.Owner)} wurde benachrichtigt. Einzelheiten stehen unter Verwaltung → Sicherheit.");
    }
    // [/feature:emeralarm]

    /// <param name="removed">Die Person ohne Konto, wenn sie dabei aus dem Paket genommen wurde: Das Paket kennt sie nicht mehr, ihre
    /// Mailadresse steht nur noch hier. Ihr Link gilt nicht mehr und steht deshalb nicht in der Mail.</param>
    public void Revoked(EmergencyPackage p, EmergencyRequest r, EmergencyContact? removed = null)
    {
        var text = $"{Name(r.DecidedBy ?? p.Owner)} hat den Notfallzugang „{p.Name}“ zurückgenommen.";
        Tell(r.Requester, En(r.Requester) ? $"{Name(r.DecidedBy ?? p.Owner)} has withdrawn the emergency access “{p.Name}”." : text);
        if (removed != null) Mail(p, removed, text, withLink: false);
        else if (store.ContactByUser(r.Requester) is { } pc) Mail(pc.Package, pc.Contact, text);
    }

    public void Entered(EmergencyPackage p, EmergencyRequest r)
    {
        foreach (var v in store.Vetoers(p).Where(v => v != r.Requester))
            Tell(v, En(v) ? $"{Name(r.Requester)} has opened {(v == p.Owner ? "your account" : $"the account of {Name(p.Owner)}")} via the emergency access “{p.Name}”."
                : $"{Name(r.Requester)} hat über den Notfallzugang „{p.Name}“ das Konto von {(v == p.Owner ? "dir" : Name(p.Owner))} geöffnet.");
    }

    /// <summary>Knopf „Kein Notfall“ unter Pukkis Nachricht.</summary>
    public static string DenyFromChat(IServiceProvider services, string user, string requestId)
    {
        var store = services.GetRequiredService<EmergencyStore>();
        try
        {
            var r = store.Deny(requestId, user);
            if (store.Package(r.Package) is { } p) services.GetRequiredService<EmergencyService>().Denied(p, r);
            return English(services, user) ? "Thank you – I have let everyone know that there is no emergency." : "Danke – ich habe Bescheid gegeben, dass kein Notfall vorliegt.";
        }
        catch (Exception e) when (e is InvalidOperationException or KeyNotFoundException or UnauthorizedAccessException) { return e.Message; }
    }

    // ---------------- Hilfen ----------------

    /// <summary>Was das Paket gewaehrt, lesbar: „die Ordner „Verträge“, „Versicherungen“ (lesen), das ganze Konto und Verwaltungsrechte“.</summary>
    public string Content(EmergencyPackage p)
    {
        var parts = new List<string>();
        if (p.Folders.Count > 0)
        {
            var db = services.GetRequiredService<Spaces>().Get(p.Owner).Db;
            var names = p.Folders.Select(f => FileStore.ById(db, f)?.Name).Where(n => !string.IsNullOrEmpty(n)).Select(n => $"„{n}“").ToList();
            parts.Add((names.Count == 1 ? "den Ordner " : "die Ordner ") + List(names) + " (lesen)");
        }
        if (p.HasText) parts.Add("den Notfalltext");
        if (p.Files.Count > 0) parts.Add(p.Files.Count == 1 ? "eine Datei" : $"{p.Files.Count} Dateien");
        if (p.Account) parts.Add("das ganze Konto");
        if (p.Admin) parts.Add("Verwaltungsrechte");
        return parts.Count == 0 ? "nichts" : List(parts);
    }

    /// <summary>Was das Paket gewährt, als Teile für die Oberfläche (dort in der Sprache des Benutzers zusammengesetzt):
    /// folders (names), text, files (count), account, admin.</summary>
    public List<object> ContentParts(EmergencyPackage p)
    {
        var parts = new List<object>();
        if (p.Folders.Count > 0)
        {
            var db = services.GetRequiredService<Spaces>().Get(p.Owner).Db;
            parts.Add(new { kind = "folders", names = p.Folders.Select(f => FileStore.ById(db, f)?.Name).Where(n => !string.IsNullOrEmpty(n)).ToList() });
        }
        if (p.HasText) parts.Add(new { kind = "text" });
        if (p.Files.Count > 0) parts.Add(new { kind = "files", count = p.Files.Count });
        if (p.Account) parts.Add(new { kind = "account" });
        if (p.Admin) parts.Add(new { kind = "admin" });
        return parts;
    }

    /// <summary>Wie <see cref="Content(EmergencyPackage)"/>, englisch - für die Seite des Notfallzugangs.</summary>
    public string ContentEn(EmergencyPackage p)
    {
        var parts = new List<string>();
        if (p.Folders.Count > 0)
        {
            var db = services.GetRequiredService<Spaces>().Get(p.Owner).Db;
            var names = p.Folders.Select(f => FileStore.ById(db, f)?.Name).Where(n => !string.IsNullOrEmpty(n)).Select(n => $"“{n}”").ToList();
            parts.Add((names.Count == 1 ? "the folder " : "the folders ") + ListEn(names) + " (read)");
        }
        if (p.HasText) parts.Add("the emergency text");
        if (p.Files.Count > 0) parts.Add(p.Files.Count == 1 ? "one file" : $"{p.Files.Count} files");
        if (p.Account) parts.Add("the whole account");
        if (p.Admin) parts.Add("administration rights");
        return parts.Count == 0 ? "nothing" : ListEn(parts);
    }

    static string ListEn(IReadOnlyList<string> x) =>
        x.Count <= 1 ? string.Join("", x) : string.Join(", ", x.Take(x.Count - 1)) + " and " + x[^1];

    /// <summary>Aufzählung mit „und“ vor dem letzten Teil: „a, b und c“.</summary>
    static string List(IReadOnlyList<string> x) =>
        x.Count <= 1 ? string.Join("", x) : string.Join(", ", x.Take(x.Count - 1)) + " und " + x[^1];

    public string Name(string userId) =>
        IsContact(userId) ? store.Contact(userId)?.Contact.Name ?? "jemand" :
        services.GetRequiredService<UserStore>().ById(userId) is { } u ? (string.IsNullOrWhiteSpace(u.DisplayName) ? u.Login : u.DisplayName) : "jemand";

    private string When(string user, DateTime utc)
    {
        var en = En(user);
        var culture = en ? CultureInfo.GetCultureInfo("en-GB") : CultureInfo.InvariantCulture;
        var format = en ? "d MMMM yyyy, HH:mm" : "dd.MM.yyyy, HH:mm";
        // Person ohne Konto: Zeitzone des Besitzers
        if (IsContact(user) && store.Contact(user) is { } c) user = c.Package.Owner;
        try { return TimeZoneInfo.ConvertTimeFromUtc(utc, services.GetRequiredService<Spaces>().Get(user).Zone).ToString(format, culture) + (en ? "" : " Uhr"); }
        catch (Exception) { return utc.ToString(format, culture) + " UTC"; }
    }

    /// <summary>Hat der Empfänger eine englische Oberfläche? Wie bei Pukki: die Spracheinstellung des Kontos. Personen ohne Konto
    /// bekommen Mails, die bleiben deutsch.</summary>
    private bool En(string user) => !IsContact(user) && English(services, user);

    private static bool English(IServiceProvider services, string user)
    {
        try { return Pukki.WantsEnglish(services.GetRequiredService<Spaces>().Get(user)); }
        catch (Exception) { return false; }
    }

    private static bool IsContact(string id) => id.StartsWith(EmergencyStore.ContactPrefix, StringComparison.Ordinal);
    private UserStore users() => services.GetRequiredService<UserStore>();

    /// <summary>Link einer Person ohne Konto (Adresse beim letzten Speichern des Pakets).</summary>
    public string? LinkOf(EmergencyPackage p, EmergencyContact c) =>
        p.LinkBase is { Length: > 0 } b ? b.TrimEnd('/') + "/n/" + store.TokenOf(c) : null;

    /// <summary>Mail an eine Person ohne Konto, im Hintergrund; Fehler ins Protokoll.</summary>
    private void Mail(EmergencyPackage p, EmergencyContact c, string text, bool withLink = true)
    {
        // Ohne Mailadresse nur der Link: dort steht der Stand immer
        if (c.Email.Length == 0) return;
        var owner = Name(p.Owner);
        var link = withLink ? LinkOf(p, c) : null;
        var body = text + (link != null ? $"\n\nDein Link: {link}" : "") + "\n\n" + EmergencyMail.Footer(owner);
        UserSpace space;
        try { space = services.GetRequiredService<Spaces>().Get(p.Owner); } catch (KeyNotFoundException) { return; }
        _ = Task.Run(async () =>
        {
            if (await EmergencyMail.SendAsync(space, c.Email, $"Notfallzugang „{p.Name}“ von {owner}", body) is { } error)
            {
                log.LogWarning("Notfallzugang: Mail an eine Person ohne Konto nicht gesendet: {Error}", error);
                store.Logged(p.Id, null, "dmoffice", $"Mail an {c.Name} nicht gesendet: {error}");
            }
        });
    }

    /// <summary>Ueber Pukki - auch wenn der Benutzer die Unterhaltung ausgeblendet hat: ein Notfall geht vor.</summary>
    private void Tell(string user, string text, IReadOnlyList<ChatAction>? actions = null)
    {
        // Person ohne Konto: per Mail
        if (IsContact(user))
        {
            if (store.Contact(user) is { } c) Mail(c.Package, c.Contact, text);
            return;
        }
        try
        {
            var chat = services.GetRequiredService<ChatStore>();
            var room = Pukki.RoomOf(chat, user) ?? chat.OpenDirect(user, Pukki.Id);
            chat.Post(Pukki.Id, room, text, actions: actions);
        }
        catch (Exception e) { log.LogWarning(e, "Notfallzugang: Nachricht an {User} nicht zugestellt", user); }
    }
}
