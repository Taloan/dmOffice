using DmOffice.Chat;
using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Core;

/// <summary>
/// Tresor-Konzept Stufe 1 (docs/tresor-konzept.md): Ändert die Verwaltung etwas an der Sicherheit eines Kontos (Passwort gesetzt,
/// Zwei-Faktor aufgehoben, Verwaltungsrecht), erfährt die Person es sofort - von Pukki im Chat (also auch per Push
/// aufs Handy) und per Mail an sich selbst über ihr erstes Mailkonto. Alles steht im Sicherheitsprotokoll des Kontos (Einstellungen →
/// Sicherheit) und im Server-Protokoll. Eigene Änderungen stehen nur im Protokoll. Pukki schreibt in der Sprache der Person, die Mail in der
/// des Mailkontos; die englische Fassung der eingesetzten Texte steht in <see cref="SecurityNoticeText"/>.
/// </summary>
public static class SecurityNotice
{
    public sealed record Entry(DateTime At, string What, string? By);

    private const string Key = "security.log";
    private const int Keep = 100;

    public static List<Entry> Of(UserDb db) => db.GetJson<List<Entry>>(Key) ?? [];

    /// <summary>Eigene Änderung (Passwort, Zwei-Faktor): nur ins Protokoll.</summary>
    public static void Own(IServiceProvider services, string userId, string what) => Write(services, userId, what, null);

    /// <summary>Die Verwaltung hat etwas geändert: Protokoll, Server-Protokoll, Pukki und Mail.</summary>
    public static void ByAdmin(IServiceProvider services, string userId, string adminId, string what)
    {
        var users = services.GetRequiredService<UserStore>();
        if (users.ById(userId) is not { } u) return;
        // Selbst in der Verwaltung am eigenen Konto: keine Nachricht an sich selbst
        if (adminId == userId) { Write(services, userId, what, null); return; }
        var admin = users.ById(adminId);
        var by = admin == null ? "?" : string.IsNullOrWhiteSpace(admin.DisplayName) ? admin.Login : admin.DisplayName;
        Write(services, userId, what, by);
        var log = services.GetRequiredService<ILoggerFactory>().CreateLogger("DmOffice.Security");
        log.LogWarning("Sicherheit: {What} für {User} durch {Admin}", what, u.Login, admin?.Login ?? adminId);

        try
        {
            FromPukki(services, userId,
                $"🔐 {by} hat in der Verwaltung an deinem Konto etwas geändert: {what}. " +
                "Falls du das nicht selbst warst und auch nicht darum gebeten hast, wende dich bitte an deinen Administrator. Das Sicherheitsprotokoll steht unter Einstellungen → Sicherheit.",
                $"🔐 {by} changed something about your account in the administration: {SecurityNoticeText.In(what, english: true)}. " +
                "If you did not do this yourself and did not ask for it, please contact your administrator. The security log is under Settings → Security.");
        }
        catch (Exception e) when (e is not OutOfMemoryException) { log.LogWarning("Sicherheitsnachricht an {User} (Chat): {Error}", u.Login, e.Message); }
        try { MailToSelf(services, userId, what, by); }
        catch (Exception e) when (e is not OutOfMemoryException) { log.LogWarning("Sicherheitsnachricht an {User} (Mail): {Error}", u.Login, e.Message); }
    }

    /// <summary>
    /// Eigene Änderung, die ein Angreifer mit einer übernommenen Sitzung nutzen würde (neuer Zugang, Zwei-Faktor, Passwort):
    /// Protokoll, Pukki und Mail an sich selbst - so fällt sie auf, auch wenn man sie nicht selbst gemacht hat.
    /// </summary>
    /// <param name="login">Neue Anmeldung statt Änderung: anderer Wortlaut in Chat und Mail.</param>
    public static void Important(IServiceProvider services, string userId, string what, bool login = false)
    {
        Write(services, userId, what, null);
        var users = services.GetRequiredService<UserStore>();
        if (users.ById(userId) is not { } u) return;
        var log = services.GetRequiredService<ILoggerFactory>().CreateLogger("DmOffice.Security");
        log.LogInformation("Sicherheit: {What} für {User}", what, u.Login);
        try
        {
            var english = SecurityNoticeText.In(what, english: true);
            FromPukki(services, userId,
                (login ? $"🔐 Neue Anmeldung an deinem Konto: {what}." : $"🔐 An deinem Konto wurde gerade geändert: {what}.")
                + " Falls du das nicht warst, ändere bitte sofort dein Passwort und prüfe Einstellungen → Sicherheit sowie Einstellungen → Geräte & Sync.",
                (login ? $"🔐 New sign-in to your account: {english}." : $"🔐 Your account was just changed: {english}.")
                + " If this was not you, change your password right away and check Settings → Security and Settings → Devices & sync.");
        }
        catch (Exception e) when (e is not OutOfMemoryException) { log.LogWarning("Sicherheitsnachricht an {User} (Chat): {Error}", u.Login, e.Message); }
        try
        {
            var space = services.GetRequiredService<Spaces>().Get(userId);
            var account = space.Settings.AccountsDefaultFirst().FirstOrDefault(a => a.Email.Length > 0 && a.SmtpHost.Length > 0);
            if (account == null) return;
            var en = account.Language == "en";
            what = SecurityNoticeText.In(what, en);
            var m = new MimeMessage();
            var me = new MailboxAddress(string.IsNullOrEmpty(account.DisplayName) ? null : account.DisplayName, account.Email);
            m.From.Add(me);
            m.To.Add(me);
            m.Subject = login
                ? (en ? "dmOffice: new sign-in to your account" : "dmOffice: neue Anmeldung an deinem Konto")
                : (en ? "dmOffice: security change to your account" : "dmOffice: Sicherheitsänderung an deinem Konto");
            m.Body = new TextPart("plain")
            {
                Text = en
                    ? (login ? $"New sign-in to your dmOffice account: {what}" : $"Your dmOffice account was just changed: {what}") + "\n\nIf this was not you, change your password right away and check Settings → Security and Settings → Devices & sync.\n\n" +
                      "This mail was sent by dmOffice from your own mail account to yourself."
                    : (login ? $"Neue Anmeldung an deinem dmOffice-Konto: {what}" : $"An deinem dmOffice-Konto wurde gerade geändert: {what}") + "\n\nFalls du das nicht warst, ändere bitte sofort dein Passwort und prüfe Einstellungen → Sicherheit sowie Einstellungen → Geräte & Sync.\n\n" +
                      "Diese Mail hat dmOffice über dein eigenes Mailkonto an dich selbst geschickt.",
            };
            SecurityMails.Send(space.Db, account, m);
        }
        catch (Exception e) when (e is not OutOfMemoryException) { log.LogWarning("Sicherheitsnachricht an {User} (Mail): {Error}", u.Login, e.Message); }
    }

    private static void Write(IServiceProvider services, string userId, string what, string? by)
    {
        try
        {
            var db = services.GetRequiredService<Spaces>().Get(userId).Db;
            var list = Of(db);
            list.Insert(0, new Entry(DateTime.UtcNow, what, by));
            if (list.Count > Keep) list.RemoveRange(Keep, list.Count - Keep);
            db.SetJson(Key, list);
        }
        catch (Exception e) when (e is not OutOfMemoryException)
        {
            services.GetRequiredService<ILoggerFactory>().CreateLogger("DmOffice.Security").LogWarning("Sicherheitsprotokoll für {User}: {Error}", userId, e.Message);
        }
    }

    /// <summary>Nachricht von Pukki in der Sprache der Person, wie seine übrigen Nachrichten ohne Gerät.</summary>
    internal static void FromPukki(IServiceProvider services, string userId, string de, string en)
    {
        var english = Pukki.WantsEnglish(services.GetRequiredService<Spaces>().Get(userId));
        var chat = services.GetRequiredService<ChatStore>();
        Pukki.Ensure(chat, userId, english);
        chat.Post(Pukki.Id, Pukki.RoomOf(chat, userId) ?? chat.OpenDirect(userId, Pukki.Id), english ? en : de);
    }

    /// <summary>Mail an sich selbst über das Standard-Mailkonto (sonst das nächste mit Versand, Postausgang). Ohne Mailkonto: nur Chat.</summary>
    private static void MailToSelf(IServiceProvider services, string userId, string what, string by)
    {
        var space = services.GetRequiredService<Spaces>().Get(userId);
        var account = space.Settings.AccountsDefaultFirst().FirstOrDefault(a => a.Email.Length > 0 && a.SmtpHost.Length > 0);
        if (account == null) return;
        var en = account.Language == "en";
        what = SecurityNoticeText.In(what, en);
        var m = new MimeMessage();
        var me = new MailboxAddress(string.IsNullOrEmpty(account.DisplayName) ? null : account.DisplayName, account.Email);
        m.From.Add(me);
        m.To.Add(me);
        m.Subject = en ? "dmOffice: security change to your account" : "dmOffice: Sicherheitsänderung an deinem Konto";
        m.Body = new TextPart("plain")
        {
            Text = en
                ? $"{by} changed something about the security of your dmOffice account in the administration: {what}\n\n" +
                  "If you did not ask for this, please talk to the administrator. The security log is under Settings → Security.\n\n" +
                  "This mail was sent by dmOffice from your own mail account to yourself."
                : $"{by} hat in der Verwaltung an der Sicherheit deines dmOffice-Kontos etwas geändert: {what}\n\n" +
                  "Hattest du nicht darum gebeten, wende dich bitte an deinen Administrator. Das Sicherheitsprotokoll steht unter Einstellungen → Sicherheit.\n\n" +
                  "Diese Mail hat dmOffice über dein eigenes Mailkonto an dich selbst geschickt.",
        };
        SecurityMails.Send(space.Db, account, m);
    }
}
