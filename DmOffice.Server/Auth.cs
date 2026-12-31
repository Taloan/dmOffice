using System.Collections.Concurrent;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using DmOffice.Core;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.Extensions.Options;

namespace DmOffice;

/// <summary>
/// Zwei Wege hinein: die Weboberflaeche mit Anmeldename und Passwort
/// (Cookie), und DAV-Programme mit Anmeldename und App-Passwort (Basic).
/// Das Login-Passwort gilt fuer DAV nicht - ein App-Passwort laesst sich
/// einzeln widerrufen, das Login-Passwort steht in keinem Handy.
/// </summary>
public static class Auth
{
    /// <summary>TOTP-Code oder ein unbenutzter Wiederherstellungscode (danach verbraucht).</summary>
    public static bool CheckSecondFactor(UserStore users, UserRecord u, string code)
    {
        if (u.TotpSecret == null) return true;
        // Zwei gleichzeitige Anfragen mit demselben Code: nur eine darf ihn verbrauchen (frisch gelesen unter der Sperre)
        lock (SecondFactorGates.GetOrAdd(u.Id, _ => new object()))
        {
            u = users.ById(u.Id) ?? u;
            return CheckSecondFactorLocked(users, u, code);
        }
    }

    private static readonly ConcurrentDictionary<string, object> SecondFactorGates = new();

    private static bool CheckSecondFactorLocked(UserStore users, UserRecord u, string code)
    {
        if (u.TotpSecret == null) return true;
        long? step = null;
        try { step = Totp.Verify(users.Unwrap(u.TotpSecret), code, u.TotpLastStep); }
        catch (System.Security.Cryptography.CryptographicException) { /* Geheimnis nicht lesbar - Wiederherstellungscode hilft weiter */ }
        if (step is long s)
        {
            users.Update(u.Id, x => x.TotpLastStep = s);
            return true;
        }
        var hash = Passwords.TokenHash(code.Trim());
        if (u.RecoveryCodes.Contains(hash))
        {
            users.Update(u.Id, x => x.RecoveryCodes.Remove(hash));
            return true;
        }
        return false;
    }

    public const string AppPasswordScheme = "AppPassword";
    private static readonly ConcurrentDictionary<string, (int Count, DateTime Until, DateTime Last)> Failures = new();
    /// <summary>So lange nach dem letzten Fehlversuch beginnt der Zähler wieder bei null (Sperre klingt ab).</summary>
    private static readonly TimeSpan FailuresForget = TimeSpan.FromHours(1);

    public static ClaimsPrincipal Principal(UserRecord u, string scheme) =>
        new(new ClaimsIdentity(new[]
        {
            new Claim(ClaimTypes.NameIdentifier, u.Id),
            new Claim(ClaimTypes.Name, u.Login),
            new Claim(ClaimTypes.Role, u.IsAdmin ? "admin" : "user"),
            new Claim(StampClaim, u.Stamp)
        }, scheme));

    public const string StampClaim = "dm:stamp";
    /// <summary>Antwort, wenn sich ein gesperrtes Konto anmelden will.</summary>
    public const string LockedError = "Dieses Konto ist gesperrt. Bitte an die Verwaltung wenden.";
    /// <summary>Bereich eines App-Passworts (AppPasswords.ScopeNotizi), fehlt bei vollem Zugang.</summary>
    public const string ScopeClaim = "dm:scope";

    /// <summary>Nach einem neuen Stempel: diese Sitzung behalten, alle anderen fallen raus (auch aus der Sitzungsliste).</summary>
    public static Task Reissue(HttpContext http, UserStore users, string id)
    {
        var sid = CookieSessions.Of(http.User);
        var u = users.ById(id)!;
        CookieSessions.EndAll(http.RequestServices, id, sid, u.Stamp);
        var principal = WithSession(Principal(u, CookieAuthenticationDefaults.AuthenticationScheme), sid);
        // Notfallsitzung bleibt Notfallsitzung (Kennung, Sperren, 12 Stunden) - nie eine volle Sitzung daraus
        if (http.User.FindFirstValue(DmOffice.Emergency.EmergencyApi.SessionClaim) is { } emergency)
        {
            DmOffice.Emergency.EmergencyApi.AsEmergency(principal, emergency);
            return http.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, principal, new AuthenticationProperties { IsPersistent = false, ExpiresUtc = DateTimeOffset.UtcNow.AddHours(12) });
        }
        return http.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, principal,
            new AuthenticationProperties { IsPersistent = true, ExpiresUtc = DateTimeOffset.UtcNow.AddDays(30) });
    }

    /// <summary>Neue Anmeldung im Browser: mit Eintrag in der Sitzungsliste.</summary>
    /// <returns>Kennung der neuen Sitzung (für Cookies, die an die Sitzung gebunden sind)</returns>
    public static async Task<string?> SignInNew(HttpContext http, UserRecord u, AuthenticationProperties props)
    {
        var sid = CookieSessions.Start(http, u.Id, u.Stamp);
        await http.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, WithSession(Principal(u, CookieAuthenticationDefaults.AuthenticationScheme), sid), props);
        return sid;
    }

    private static ClaimsPrincipal WithSession(ClaimsPrincipal p, string? sid)
    {
        if (sid != null) ((ClaimsIdentity)p.Identity!).AddClaim(new Claim(CookieSessions.Claim, sid));
        return p;
    }

    /// <summary>Jede Anfrage mit Cookie: gibt es den Benutzer noch, stimmt der Stempel?
    /// Die Rolle kommt immer aus users.json - ein entzogenes Admin-Recht gilt sofort.</summary>
    public static async Task Validate(CookieValidatePrincipalContext ctx)
    {
        var users = ctx.HttpContext.RequestServices.GetRequiredService<UserStore>();
        var p = ctx.Principal;
        var u = users.ById(p?.FindFirstValue(ClaimTypes.NameIdentifier) ?? "");
        // Notfallsitzung (Version 2): gilt nur, solange der Notfallzugang gewaehrt ist - Zuruecknehmen wirft sie sofort hinaus
        var emergency = p?.FindFirstValue(DmOffice.Emergency.EmergencyApi.SessionClaim);
        var sid = p == null ? null : CookieSessions.Of(p);
        // Gesperrtes Konto (Verwaltung): keine Sitzung mehr, auch keine Notfallsitzung
        if (u == null || u.LockedOut || (p!.FindFirstValue(StampClaim) ?? "") != u.Stamp
            || (sid != null && !CookieSessions.Valid(ctx.HttpContext, u.Id, sid))
            || (emergency != null && !(Features.On(Features.Emergency) && ctx.HttpContext.RequestServices.GetRequiredService<DmOffice.Emergency.EmergencyStore>().MayEnter(emergency, u.Id)))
            )
        {
            // Echtes, nur abgelaufenes Cookie (vom Server ausgestellt, nicht fälschbar): keine Anfrage eines Fremden,
            // zählt bei der Bremse für Anfragen ohne Anmeldung nicht mit
            ctx.HttpContext.Items[AnonThrottle.TrustedItem] = true;
            ctx.RejectPrincipal();
            await ctx.HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return;
        }
        // Notfallsitzung: nie Admin, auch wenn der Besitzer es ist. Ebenso eingeschränkte Sitzungen
        var admin = u.IsAdmin && emergency == null;
        if (p!.IsInRole("admin") != admin || p.FindFirstValue(ClaimTypes.Name) != u.Login)
        {
            var fresh = WithSession(Principal(u, CookieAuthenticationDefaults.AuthenticationScheme), sid);
            if (emergency != null) DmOffice.Emergency.EmergencyApi.AsEmergency(fresh, emergency);
            ctx.ReplacePrincipal(fresh);
            ctx.ShouldRenew = true;
        }
    }

    /// <summary>Fuer unbekannte Anmeldenamen genauso lange rechnen wie fuer bekannte.</summary>
    internal static readonly string DummyHash = Passwords.Hash(Guid.NewGuid().ToString());

    /// <summary>Bremse gegen Durchprobieren - je Adresse und je Anmeldename
    /// (gegen wechselnde Adressen). Schluessel fuer Namen: NameKey(login).</summary>
    public static bool Blocked(string key) => Failures.TryGetValue(key, out var f) && f.Until > DateTime.UtcNow;

    /// <summary>Fuer die Meldung beim Sperren (gesetzt beim Start).</summary>
    public static Microsoft.Extensions.Logging.ILogger? Log { get; set; }

    private static DateTime _lastFailurePrune;

    /// <summary>Schluessel einer Adresse fuer die Fehlversuche: IPv4, bei IPv6 das /64-Netz - sonst haette ein
    /// Angreifer mit einem /64 unbegrenzt viele Schluessel (und je fuenf Versuche).</summary>
    private static string Cut(string? s) => s == null ? "" : s.Length > 60 ? s[..60] : s;

    /// <summary>Adresse zum Anzeigen: IPv4 ohne den Vorsatz „::ffff:“, den der Server bei gemischten Anschlüssen davorsetzt.</summary>
    public static string IpText(System.Net.IPAddress? ip) => ip == null ? "" : (ip.IsIPv4MappedToIPv6 ? ip.MapToIPv4() : ip).ToString();
    /// <summary>Dasselbe für schon gespeicherte Texte (Sitzungen, Protokolle).</summary>
    public static string IpText(string text) => MappedIp.Replace(text, "$1");
    private static readonly System.Text.RegularExpressions.Regex MappedIp = new(@"::ffff:(\d{1,3}(?:\.\d{1,3}){3})", System.Text.RegularExpressions.RegexOptions.IgnoreCase);

    public static string IpKey(System.Net.IPAddress? ip) => ip == null ? "?" : AnonThrottle.KeyOf(ip) ?? ip.ToString();

    public static void Failed(string key, string? why = null)
    {
        // Nicht endlos wachsen lassen: ab 10 000 Eintraegen hoechstens alle 10 s alles wegraeumen, was gerade
        // nicht gesperrt ist (abgelaufene Sperren und Zaehler unter der Schwelle)
        if (Failures.Count > 10_000 && DateTime.UtcNow - _lastFailurePrune > TimeSpan.FromSeconds(10))
        {
            _lastFailurePrune = DateTime.UtcNow;
            // Nur Abgeklungenes: sonst setzte ein Angreifer mit vielen Adressen die Zähler aller Namen zurück
            foreach (var (k, v) in Failures.ToArray())
                if (v.Until < DateTime.UtcNow && DateTime.UtcNow - v.Last > FailuresForget)
                    Failures.TryRemove(new KeyValuePair<string, (int, DateTime, DateTime)>(k, v));
        }
        var now = DateTime.UtcNow;
        var (count, _, _) = Failures.AddOrUpdate(key, (1, DateTime.MinValue, now), (_, previous) =>
        {
            var last = previous.Last > now ? previous.Last : now;
            var next = now - previous.Last <= FailuresForget ? previous.Count + 1 : 1;
            return (next, next >= 5 ? last.AddMinutes(Math.Min(30, next)) : DateTime.MinValue, last);
        });
        if (count == 5) Log?.LogWarning("Zu viele Fehlversuche von {Key} ({Why}) - fuer {Minutes} Minuten gesperrt", key, why ?? "Anmeldung", Math.Min(30, count));
    }

    public static string NameKey(string login) => "u:" + UserStore.Normalize(login);

    /// <summary>Anspruch einer Anmeldung mit App-Passwort (Handy-App) - nie mit Admin-Rolle.</summary>
    public const string DeviceClaim = "dm:device";
    /// <summary>Id des benutzten App-Passworts - fuer die Geraete-Registrierung (E2e).</summary>
    public const string AppPasswordIdClaim = "dm:apppw";
    /// <summary>Id des App-Passworts bei CalDAV/CardDAV-Zugriffen (WebDAV der App).</summary>
    public const string DavPasswordClaim = "dm:davpw";

    /// <summary>Id des App-Passworts, mit dem die Anfrage kam (App, Ticket der App, CalDAV) - sonst null (Browser). Der Tresor ist je Gerät offen.</summary>
    public static string? DeviceOf(HttpContext http) =>
        http.User.FindFirstValue(AppPasswordIdClaim) is { Length: > 0 } a ? a
        : http.User.FindFirstValue(DavPasswordClaim) is { Length: > 0 } d ? d : null;
    /// <summary>Id des App-Passworts der Anmeldung (App oder Innenteil des Umschlags einer App) - sonst null.</summary>
    public static string? AppPasswordIdOf(ClaimsPrincipal user) => user.FindFirstValue(AppPasswordIdClaim) is { Length: > 0 } a ? a : null;
    /// <summary>Anfrage kam aus dem verschluesselten Umschlag (E2e) - dort darf sich kein weiteres Geraet registrieren.</summary>
    public const string EnvelopeClaim = "dm:envelope";

    /// <summary>
    /// Was ein App-Passwort ausser DAV darf: Mail, Kalender, Kontakte, Notizen, Dateien und ein paar
    /// Einstellungen zum Lesen. Nicht: Verwaltung, Anmeldung/Passwort/2FA, Mail-Konten mit ihren
    /// Passwoertern, weitere App-Passwoerter (sonst koennte ein verlorenes Handy sich selbst verlaengern).
    /// </summary>
    public static bool AppPasswordAllowed(string path)
    {
        var p = path.TrimEnd('/');
        if (DavLike(p)) return true;
        if (!p.StartsWith("/api/", StringComparison.OrdinalIgnoreCase)) return false;
        if (p.Equals("/api/auth/state", StringComparison.OrdinalIgnoreCase)) return true;
        if (p.Equals("/api/e2e/register", StringComparison.OrdinalIgnoreCase)) return true;
        if (p.StartsWith("/api/e2e/unregister/", StringComparison.OrdinalIgnoreCase)) return true;
        if (p.Equals("/api/push/register", StringComparison.OrdinalIgnoreCase)) return true;
        if (p.Equals("/api/tickets", StringComparison.OrdinalIgnoreCase)) return true;
        // Eigenes Konto löschen auch aus der App; verlangt zusätzlich das Passwort des Kontos
        if (p.Equals("/api/auth/delete-account", StringComparison.OrdinalIgnoreCase) || p.Equals("/api/auth/delete-account/impact", StringComparison.OrdinalIgnoreCase)) return true;
        foreach (var prefix in new[] { "/api/mail", "/api/pim", "/api/notes", "/api/files", "/api/office", "/api/chat", "/api/journal", "/api/emergency", "/api/gallery", "/api/audio", "/api/dashboard", "/api/coach", "/api/tresor", "/api/dms" })
            if (p.Equals(prefix, StringComparison.OrdinalIgnoreCase) || p.StartsWith(prefix + "/", StringComparison.OrdinalIgnoreCase)) return true;
        // [feature:household]
        // Haushalt aus der App: Bons fotografieren, lesen lassen und prüfen
        if (p.Equals("/api/household", StringComparison.OrdinalIgnoreCase) || p.StartsWith("/api/household/", StringComparison.OrdinalIgnoreCase)) return true;
        // [/feature:household]
        // [feature:gatekeeper]
        // GateKeeper: Zähler für die App und der Tunnel (WebSocket mit Ticket)
        if (p.Equals("/api/gatekeeper", StringComparison.OrdinalIgnoreCase) || p.StartsWith("/api/gatekeeper/", StringComparison.OrdinalIgnoreCase)) return true;
        // [/feature:gatekeeper]
        // [feature:headlines]
        if (p.Equals("/api/headlines", StringComparison.OrdinalIgnoreCase) || p.StartsWith("/api/headlines/", StringComparison.OrdinalIgnoreCase)) return true;
        // [/feature:headlines]
        foreach (var exact in new[] { "/api/activity", "/api/activity/control", "/api/settings/dav", "/api/settings/ui", "/api/settings/categories", "/api/settings/search-folders", "/api/settings/security-log" })
            if (p.Equals(exact, StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }



    /// <summary>
    /// Schranke fuer Geraete- und Umschlag-Anfragen, auf dem bereits von Kestrel normalisierten Pfad - als
    /// zweite Verteidigungslinie hinter der Pfadpruefung im Umschlag (E2e). Faengt ab, falls ein Pfad die
    /// erste Pruefung formal erfuellt, aber in Wahrheit woanders hinzeigt (z. B. ueber "..").
    /// Anmeldung, Passwort und 2FA (/api/auth/*) bleiben fuer Geraet und Umschlag grundsaetzlich gesperrt;
    /// die Weboberflaeche ruft diese Wege ohnehin direkt auf, nicht durch den Umschlag.
    /// </summary>
    public static bool DeviceRequestAllowed(HttpContext http)
    {
        var u = http.User;
        bool device = u.HasClaim(c => c.Type == DeviceClaim);
        bool envelope = u.HasClaim(c => c.Type == EnvelopeClaim);
        if (!device && !envelope) return true;
        var path = http.Request.Path.Value ?? "";
        var p = path.TrimEnd('/');
        if (p.StartsWith("/api/auth/", StringComparison.OrdinalIgnoreCase)
            && !p.Equals("/api/auth/state", StringComparison.OrdinalIgnoreCase)
            && !p.Equals("/api/auth/logout", StringComparison.OrdinalIgnoreCase)
            // Verlangt zusätzlich Passwort und Zweitfaktor des Kontos, ein App-Passwort allein genügt nicht
            && !p.Equals("/api/auth/delete-account", StringComparison.OrdinalIgnoreCase)
            && !p.Equals("/api/auth/delete-account/impact", StringComparison.OrdinalIgnoreCase))
            return false;
        // App-Geraet (Rolle "user"): zusaetzlich die Freigabeliste auf dem echten Pfad erzwingen.
        // Browser-Umschlag laeuft wie das Cookie und ist hier nicht weiter eingeschraenkt.
        if (device && !AppPasswordAllowed(path)) return false;
        return true;
    }

    /// <summary>
    /// Schutz gegen CSRF von Nachbar-Seiten derselben Domain (SameSite=Lax schuetzt nur gegen fremde Domains): eine
    /// aendernde Anfrage (nicht GET/HEAD/OPTIONS), die per Anmelde-Cookie angemeldet ist, muss laut Browser von der
    /// eigenen Seite kommen. Sec-Fetch-Site setzt der Browser selbst (nicht von Skripten faelschbar) und haengt nicht
    /// an Proxy- oder Host-Einstellungen. Fehlt der Kopf (alte Browser), zählt Origin: Schema, Rechnername und Port müssen
    /// zur öffentlichen Adresse der Anfrage passen (nach X-Forwarded-Proto/-Host eines vertrauten Proxys). Ohne beide Köpfe
    /// (Apps, Programme) wird nicht geblockt.
    /// </summary>
    public static bool CrossSiteCookieWrite(HttpContext http)
    {
        if (HttpMethods.IsGet(http.Request.Method) || HttpMethods.IsHead(http.Request.Method) || HttpMethods.IsOptions(http.Request.Method)) return false;
        if (http.User.Identity is not { IsAuthenticated: true, AuthenticationType: CookieAuthenticationDefaults.AuthenticationScheme }) return false;
        // Die Oberfläche ruft die Schnittstelle per fetch auf; ein abgeschicktes Formular (Seitenwechsel) ändert dort
        // nichts - auch nicht von der eigenen Seite aus. Ausnahme: die Downloads, die bewusst so laufen.
        if (http.Request.Headers["Sec-Fetch-Mode"].ToString() == "navigate" && http.Request.Path.StartsWithSegments("/api")
            && !http.Request.Path.StartsWithSegments("/api/files/zip")
            && !http.Request.Path.StartsWithSegments("/api/files/external/zip") && !http.Request.Path.StartsWithSegments("/api/dms/docs/download"))
            return true;
        var site = http.Request.Headers["Sec-Fetch-Site"].ToString();
        if (site.Length > 0) return site is "cross-site" or "same-site";
        var origin = http.Request.Headers.Origin.ToString();
        if (origin.Length == 0) return false;
        return !SameOrigin(origin, http.Request.Scheme, http.Request.Host);
    }

    /// <summary>Stimmt Origin mit Schema, Rechnername und Port der Anfrage überein? Fehlende Ports gelten als Standardport des Schemas.</summary>
    public static bool SameOrigin(string origin, string scheme, HostString host)
    {
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var o) || o.Scheme is not ("http" or "https") || !host.HasValue) return false;
        if (!string.Equals(o.Scheme, scheme, StringComparison.OrdinalIgnoreCase)) return false;
        if (!string.Equals(o.IdnHost.Trim('[', ']'), HostName(host.Host), StringComparison.OrdinalIgnoreCase)) return false;
        var port = host.Port ?? (string.Equals(scheme, "https", StringComparison.OrdinalIgnoreCase) ? 443 : 80);
        return o.Port == port;
    }

    private static string HostName(string host)
    {
        host = host.Trim('[', ']');
        try { return new System.Globalization.IdnMapping().GetAscii(host); }
        catch (ArgumentException) { return host; }
    }

    /// <summary>WWW-Authenticate: Basic nur fuer DAV - im Browser loest der Kopf sonst ein Anmeldefenster aus.</summary>
    public static bool BasicChallenge(string path) => DavLike(path);

    /// <summary>DAV und was Nextcloud-Clients brauchen (WebDAV unter /remote.php, OCS-Abfragen, Vorschaubilder) - nur mit App-Passwort.</summary>
    public static bool DavLike(string path) =>
        path.StartsWith("/dav", StringComparison.OrdinalIgnoreCase) || path.StartsWith("/.well-known", StringComparison.OrdinalIgnoreCase)
        || path.StartsWith("/remote.php/", StringComparison.OrdinalIgnoreCase) || path.StartsWith("/ocs/", StringComparison.OrdinalIgnoreCase)
        || path.StartsWith("/index.php/core/preview", StringComparison.OrdinalIgnoreCase)
        || path.StartsWith("/index.php/apps/files/api/v1/thumbnail/", StringComparison.OrdinalIgnoreCase);

    /// <summary>Principal fuer ein Geraet: wie <see cref="Principal"/>, aber immer Rolle "user" und mit Geraete-Anspruch.</summary>
    public static ClaimsPrincipal DevicePrincipal(UserRecord u, string scheme, string appPasswordId = "") =>
        new(new ClaimsIdentity(new[]
        {
            new Claim(ClaimTypes.NameIdentifier, u.Id),
            new Claim(ClaimTypes.Name, u.Login),
            new Claim(ClaimTypes.Role, "user"),
            new Claim(StampClaim, u.Stamp),
            new Claim(DeviceClaim, "1"),
            new Claim(AppPasswordIdClaim, appPasswordId)
        }, scheme));

    public static void Succeeded(string ip) => Failures.TryRemove(ip, out _);

    /// <summary>
    /// Passwort eines öffentlichen Links: gesperrt wird je Adresse (nach fünf Fehlern) - der Link für alle erst nach
    /// <see cref="LinkFailuresAll"/> Fehlern innerhalb einer Stunde. Sonst sperrte ein Fremder mit fünf Versuchen den Empfänger aus.
    /// </summary>
    public const int LinkFailuresAll = 50;

    public static bool LinkBlocked(string linkKey, string ipKey) =>
        Blocked(linkKey + "|" + ipKey) || Blocked(ipKey) || Recent(linkKey) >= LinkFailuresAll;

    public static void LinkFailed(string linkKey, string ipKey)
    {
        Failed(linkKey + "|" + ipKey, "Passwort eines Links");
        Failed(ipKey, "Passwort eines Links");
        // Zählt nur mit (gesperrt wird über LinkBlocked)
        var now = DateTime.UtcNow;
        Failures.AddOrUpdate(linkKey, _ => (1, DateTime.MinValue, now), (_, f) => (now - f.Last <= FailuresForget ? f.Count + 1 : 1, DateTime.MinValue, now));
    }

    public static void LinkSucceeded(string linkKey, string ipKey) => Succeeded(linkKey + "|" + ipKey);

    private static int Recent(string key) => Failures.TryGetValue(key, out var f) && DateTime.UtcNow - f.Last <= FailuresForget ? f.Count : 0;

    /// <summary>
    /// Anmeldung gelungen: der Name ist frei, die Adresse bekommt nur einen Versuch gutgeschrieben - sonst setzte jemand mit
    /// eigenem Konto die Bremse seiner Adresse zwischen den Versuchen an fremden Konten immer wieder zurück.
    /// </summary>
    public static void SucceededLogin(string ip, string nameKey)
    {
        Failures.TryRemove(nameKey, out _);
        while (Failures.TryGetValue(ip, out var f) && f.Until <= DateTime.UtcNow)
        {
            if (f.Count <= 1
                ? Failures.TryRemove(new KeyValuePair<string, (int, DateTime, DateTime)>(ip, f))
                : Failures.TryUpdate(ip, (f.Count - 1, f.Until, f.Last), f)) break;
        }
    }

    /// <summary>Einmal-Code fuer die Ersteinrichtung (nur solange es keinen Benutzer gibt). Beim Start ins Log
    /// geschrieben, damit nicht der erste Fremde, der die frische Instanz erreicht, das Verwaltungskonto anlegt.
    /// Per Umgebungsvariable DMOFFICE_SETUP_CODE fest vorgebbar.</summary>
    public static string? SetupCode { get; private set; }
    public static void EnsureSetupCode(ILogger log)
    {
        if (SetupCode != null) return;
        // Von außen gesetzter Code (DMOFFICE_SETUP_CODE, etwa vom Desktop-Programm): Wer ihn gesetzt hat, kennt ihn; er gehört nicht ins Protokoll
        if (Environment.GetEnvironmentVariable("DMOFFICE_SETUP_CODE")?.Trim() is { Length: > 0 } fixedCode)
        {
            SetupCode = fixedCode;
            log.LogWarning("Ersteinrichtung: Zum Anlegen des Verwaltungskontos den Code aus DMOFFICE_SETUP_CODE eingeben.");
            return;
        }
        SetupCode = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
        log.LogWarning("Ersteinrichtung: Zum Anlegen des Verwaltungskontos diesen Code eingeben: {Code}", SetupCode);
    }

    /// <summary>
    /// Vor der Ersteinrichtung: Es muss ein Code gelten. Wurde der Server erst nach dem Start leer (etwa das einzige Konto eines
    /// Demo-Servers gelöscht), gibt es noch keinen - dann jetzt einen ausgeben; die Anfrage scheitert am fehlenden Code.
    /// </summary>
    private static void RequireSetupCode(HttpContext http)
    {
        EnsureSetupCode(http.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("DmOffice.Auth"));
    }

    /// <summary>Der Code ist verbraucht: Auch die Aufforderung im Systemprotokoll ist damit überholt.</summary>
    private static void SetupCodeUsed()
    {
        if (SetupCode is { } used) SystemLog.Withdraw(used);
        SetupCode = null;
    }

    public record LoginBody(string Login, string Password, string? Code);

    private const string KnownCookie = "dm_known", KnownKey = "auth.known-browsers";

    /// <summary>
    /// Anmeldung aus einem Browser, in dem diese Person sich noch nie angemeldet hat: Meldung per Pukki und Mail. Der Browser
    /// trägt dafür eine Kennung im Cookie (ein Jahr); gespeichert ist nur ihr Hash (höchstens 30 je Person). Die erste
    /// Anmeldung nach Einführung (noch keine Liste) zählt still als bekannt - sonst bekäme jeder beim nächsten Mal eine Meldung.
    /// </summary>
    /// <summary>
    /// Schlüssel für die Fehlversuche aus einem Browser, in dem sich dieses Konto schon angemeldet hat (Cookie aus
    /// <see cref="KnownBrowser"/>), sonst null. Ein solcher Browser zählt eigene Fehlversuche und ist von der Sperre des
    /// Anmeldenamens nicht betroffen.
    /// </summary>
    private static string? DeviceKey(HttpContext http, UserRecord? u)
    {
        if (u == null || HttpCookies.Token(http.Request, KnownCookie) is not { } token) return null;
        try
        {
            var stored = http.RequestServices.GetRequiredService<Spaces>().Get(u.Id).Db.Get(KnownKey);
            if (stored == null) return null;
            var hash = Passwords.TokenHash(token);
            return (System.Text.Json.JsonSerializer.Deserialize<List<string>>(stored) ?? []).Contains(hash) ? "d:" + u.Id + ":" + hash : null;
        }
        catch (Exception e) when (e is not OutOfMemoryException) { return null; }
    }

    /// <summary>
    /// Secure für Cookies: Die Anfrage kam über HTTPS - direkt oder laut X-Forwarded-Proto eines Proxys, auch eines noch nicht
    /// bestätigten. Nur für dieses Merkmal: Eine falsche Angabe kann der Absender nur sich selbst schicken, sein Browser nimmt das
    /// Cookie über reines HTTP dann nicht an.
    /// </summary>
    public static bool HttpsForCookies(HttpRequest r) =>
        r.IsHttps || string.Equals(r.Headers["X-Forwarded-Proto"].ToString().Split(',')[0].Trim(), "https", StringComparison.OrdinalIgnoreCase);

    internal static void KnownBrowser(HttpContext http, UserRecord u)
    {
        try
        {
            var db = http.RequestServices.GetRequiredService<Spaces>().Get(u.Id).Db;
            var stored = db.Get(KnownKey);
            var list = stored == null ? [] : System.Text.Json.JsonSerializer.Deserialize<List<string>>(stored) ?? [];
            var token = HttpCookies.Token(http.Request, KnownCookie) ?? E2e.Base64Url(RandomNumberGenerator.GetBytes(24));
            var hash = Passwords.TokenHash(token);
            if (!list.Contains(hash))
            {
                if (stored != null)
                    SecurityNotice.Important(http.RequestServices, u.Id,
                        $"neuer Browser ({BrowserName(http.Request.Headers.UserAgent.ToString())}, Adresse {IpText(http.Connection.RemoteIpAddress)})", login: true);
                list.Add(hash);
                if (list.Count > 30) list.RemoveRange(0, list.Count - 30);
                db.Set(KnownKey, System.Text.Json.JsonSerializer.Serialize(list));
            }
            HttpCookies.Append(http, KnownCookie, token, new CookieOptions
            {
                HttpOnly = true, SameSite = SameSiteMode.Strict, Secure = HttpsForCookies(http.Request), Path = "/", IsEssential = true,
                Expires = DateTimeOffset.UtcNow.AddYears(1),
            });
        }
        catch (Exception e) when (e is not OutOfMemoryException) { /* Meldung ist Zusatz - Anmeldung geht trotzdem */ }
    }

    /// <summary>Kurzer Name des Browsers für die Meldung, etwa „Firefox unter Windows“.</summary>
    internal static string BrowserName(string ua)
    {
        var browser = ua.Contains("Edg/") ? "Edge" : ua.Contains("OPR/") ? "Opera" : ua.Contains("Firefox/") ? "Firefox"
            : ua.Contains("Chrome/") ? "Chrome" : ua.Contains("Safari/") ? "Safari" : "unbekannter Browser";
        var os = ua.Contains("Android") ? "Android" : ua.Contains("iPhone") || ua.Contains("iPad") ? "iOS" : ua.Contains("Windows") ? "Windows"
            : ua.Contains("Mac OS X") ? "macOS" : ua.Contains("Linux") ? "Linux" : null;
        return os == null ? browser : browser + " unter " + os;
    }
    public record CodeBody(string Code);
    public record PasswordBody(string? Password, string? Code = null);

    /// <summary>
    /// Bestätigung mit dem Anmelde-Passwort (und bei Zwei-Faktor dem Code, wenn needCode) für Heikles aus einer laufenden Sitzung -
    /// mit derselben Fehlversuchsbremse wie die Anmeldung. Null: in Ordnung, sonst die Fehlermeldung.
    /// </summary>
    internal static bool LastAdmin(UserStore users, UserRecord u) => u.IsAdmin && !users.All().Any(x => x.Id != u.Id && x.IsAdmin && !x.LockedOut);

    /// <summary>Wie ein Konto heikle Änderungen bestätigt: Passwort (und Code), ohne eigenes Passwort (über OIDC angelegt) nur
    /// mit Code oder - ohne Zwei-Faktor - mit einer frischen Anmeldung beim Anbieter.</summary>
    public static string ConfirmMode(UserRecord u) => !u.NoOwnPassword ? (u.TwoFactor ? "password+code" : "password") : u.TwoFactor ? "code" : "provider";

    public static IResult? Confirm(UserStore users, UserRecord u, string? password, string? code, bool needCode, HttpContext? http = null)
    {
        var key = "confirm:" + u.Id;
        if (Blocked(key)) return Results.Json(new { error = "Zu viele Versuche, bitte kurz warten." }, statusCode: 429);
        // Kein eigenes Passwort (über den Anbieter angelegt): der Code ersetzt das Passwort; ohne Zwei-Faktor eine frische
        // Anmeldung beim Anbieter in dieser Sitzung (einmal verwendbar)
        if (u.NoOwnPassword && u.OidcSubject != null)
        {
            if (u.TwoFactor)
            {
                if (!CheckSecondFactor(users, u, code ?? "")) { Failed(key, "Code zur Bestätigung"); return Results.BadRequest(new { error = "Code falsch." }); }
                Succeeded(key);
                return null;
            }
            if (http != null && Oidc.ConsumeReauth(u.Id, CookieSessions.Of(http.User))) return null;
            return Results.Json(new { error = "Bitte zuerst bei OIDC bestätigen.", reauth = true }, statusCode: 403);
        }
        var fromHome = false;
        if (!fromHome && (string.IsNullOrEmpty(password) || !Passwords.Verify(password, u.PasswordHash)))
        {
            Failed(key, "Passwort zur Bestätigung");
            return Results.BadRequest(new { error = "Passwort falsch." });
        }
        if (needCode && u.TwoFactor && !CheckSecondFactor(users, u, code ?? ""))
        {
            Failed(key, "Code zur Bestätigung");
            return Results.BadRequest(new { error = "Code falsch." });
        }
        Succeeded(key);
        return null;
    }
    public record SetupBody(string Login, string DisplayName, string Password, string? Code = null);
    /// <summary>Wiederherstellen aus einer S3-Sicherung statt Neueinrichtung (Version 2).</summary>
    public record RestoreBody(string? Code, string? Endpoint, string? Region, string? Bucket, string? Prefix, string? AccessKey, string? SecretKey, string? Name = null,
        string? Target = null, string? WebDavUrl = null, string? WebDavUser = null, string? WebDavPassword = null, string? Folder = null);
    public record ProfileBody(string? Code, string? Text);
    public record RestoreKeyBody(string? Code, string? Url, string? Fingerprint = null); // [feature:sftptrust]
    public record ChangeBody(string? Old, string New, string? Code = null);

    public static void Map(WebApplication app)
    {
        var api = app.MapGroup("/api/auth");

        api.MapGet("/state", async (HttpContext http, UserStore users, ServerConfig config) =>
        {
            // Ohne Anmeldepflicht prüft ASP.NET nur das Cookie (Standardschema). Die App meldet sich mit App-Passwort bzw. im
            // Umschlag an - ohne diese Prüfung sah sie hier „nicht angemeldet“ und übernahm die Release-Liste nicht.
            var principal = http.User;
            if (principal.Identity?.IsAuthenticated != true)
            {
                var r = await http.AuthenticateAsync(AppPasswordScheme);
                if (r.Succeeded) principal = r.Principal!;
            }
            var loggedIn = principal.Identity?.IsAuthenticated == true;
            UserRecord? me = loggedIn ? users.ById(principal.FindFirstValue(ClaimTypes.NameIdentifier) ?? "") : null;
            return new
            {
                setupNeeded = users.Empty,
                setupCode = users.Empty && SetupCode != null,
                // Demo-Server: Zugangsdaten für die Anmeldeseite und den Hinweis oben
                demo = Demo.Enabled ? new { login = Demo.Login, password = Demo.Password } : null,
                // Anmeldung über einen Identitätsanbieter: Beschriftung des Knopfs, null wenn nicht eingerichtet
                oidc = Oidc.ButtonName(config),
                // Anmeldename und Passwort nur für Administratoren: die Anmeldeseite zeigt zuerst den OIDC-Knopf
                oidcOnly = Oidc.OnlyOidc(config),
                // Release-Liste: in dieser Version nicht freigeschaltete Funktionen - Web und App blenden sie aus
                featuresOff = Features.Off,
                // Öffentliche Adresse für Links, die andere öffnen (Freigabelinks); null: die Adresse im Browser
                publicUrl = me != null ? PublicAddress.Configured(config) : null, // [feature:publicurl]
                // Plugins mit Version, api-Stufe und an/aus (positive Liste); fehlt bei ausgeschalteter Kennung plugins
                plugins = me != null && Features.On(Features.Plugins) ? DmOffice.Plugins.PluginApi.List() : null,
                loggedIn = me != null,
                user = me == null ? null : new { me.Id, me.Login, me.DisplayName, me.IsAdmin, me.TwoFactor, oidcLinked = me.OidcSubject != null,
                    // Dateiablage hat jedes Konto; das Feld bleibt für ältere Apps, die es auswerten
                    files = true,
                    // Audiothek: Modul eingeschaltet
                    audio = DmOffice.Audio.AudioFolders.Enabled(me) }
            };
        });

        // Ersteinrichtung: statt eines neuen Verwaltungskontos alles aus einer S3-Sicherung zurueckholen (Version 2).
        // Nur solange es keinen Benutzer gibt und mit dem Einrichtungscode; der Hauptschluessel muss derselbe sein.
        async Task<IResult?> CodeGate(string? given, HttpContext http, UserStore users)
        {
            if (!users.Empty) return Results.Conflict(new { error = "Bereits eingerichtet." });
            var ip = IpKey(http.Connection.RemoteIpAddress);
            if (Blocked(ip)) return Results.Json(new { error = "Zu viele Versuche, bitte kurz warten." }, statusCode: 429);
            RequireSetupCode(http);
            if (SetupCode is { } code && !CryptographicOperations.FixedTimeEquals(
                    System.Text.Encoding.UTF8.GetBytes(given?.Trim() ?? ""), System.Text.Encoding.UTF8.GetBytes(code)))
            {
                Failed(ip, "Einrichtungscode");
                await Task.Delay(700);
                return Results.BadRequest(new { error = "Einrichtungscode falsch. Er steht im Server-Protokoll (docker logs)." });
            }
            return null;
        }
        async Task<IResult?> RestoreGate(RestoreBody body, HttpContext http, UserStore users)
        {
            if (await CodeGate(body.Code, http, users) is { } stop) return stop;
            if (body.Target == "folder")
            {
                if (string.IsNullOrWhiteSpace(body.Folder) || !Path.IsPathFullyQualified(body.Folder.Trim()) || !Directory.Exists(body.Folder.Trim()))
                    return Results.BadRequest(new { error = "Den Ordner gibt es auf dem Server nicht." });
            }
            else if (body.Target == "webdav" ? !DmOffice.Storage.RemoteDrivers.ValidUrl(body.WebDavUrl)
                     : !Uri.TryCreate(body.Endpoint?.Trim(), UriKind.Absolute, out var u) || u.Scheme is not ("http" or "https"))
                return Results.BadRequest(new { error = body.Target == "webdav" ? DmOffice.Storage.RemoteDrivers.UrlProblem : "Die Adresse muss mit http:// oder https:// beginnen." });
            return null;
        }
        IBlobRemote RemoteFor(RestoreBody b) => b.Target switch
        {
            "webdav" => new DmOffice.Storage.DriverRemote(DmOffice.Storage.RemoteDrivers.Open(b.WebDavUrl!.Trim(), b.WebDavUser, b.WebDavPassword)),
            "folder" => new DmOffice.Storage.DriverRemote(new DmOffice.Storage.FolderDriver(b.Folder!.Trim())),
            _ => S3Remote.Create((b.Endpoint ?? "").Trim().TrimEnd('/'), b.Region ?? "", (b.Bucket ?? "").Trim(), (b.AccessKey ?? "").Trim(), b.SecretKey ?? ""),
        };

        // Zugangsdaten für den Notfall (aus der Verwaltung → Storage) einlesen: mit dem Hauptschlüssel dieses Servers öffnen
        // und die Felder zurückgeben - passt der Schlüssel nicht, merkt man es hier schon, nicht erst an der Sicherung
        api.MapPost("/restore/profile", async (ProfileBody body, HttpContext http, UserStore users, Vault vault) =>
        {
            if (await CodeGate(body.Code, http, users) is { } stop) return stop;
            try
            {
                return StorageProfile.Open(vault, body.Text ?? "") is { } p && (p.Core ?? p.Files) is { } core ? Results.Ok(new { core, files = p.Files, own = p.Core != null })
                    : Results.BadRequest(new { error = "Darin stehen keine Zugangsdaten von dmOffice – die Zeile beginnt mit „dmoffice-zugang:“." });
            }
            catch (CryptographicException)
            {
                return Results.BadRequest(new { error = "Die Zugangsdaten passen nicht zum Hauptschlüssel dieses Servers. In der Container-Vorlage muss derselbe DMOFFICE_MASTER_KEY stehen wie beim alten Server." });
            }
        });
        // [feature:sftptrust]
        // SFTP-Ziel beim Wiederherstellen: Fingerabdruck zeigen und bestätigen (noch ohne Konto, daher mit dem Einrichtungscode)
        api.MapPost("/restore/host-key", async (RestoreKeyBody body, HttpContext http, UserStore users, CancellationToken ct) =>
        {
            if (await CodeGate(body.Code, http, users) is { } stop) return stop;
            if (!DmOffice.Storage.SftpDriver.TryParse(body.Url, out var host, out var port, out _, out _)) return Results.BadRequest(new { error = "Die Adresse muss die Form sftp://server:port/ordner haben." });
            return Results.Ok(await DmOffice.Storage.SftpDriver.ProbeHostAsync(host, port, null, ct));
        });
        api.MapPost("/restore/trust-host", async (RestoreKeyBody body, HttpContext http, UserStore users, CancellationToken ct) =>
        {
            if (await CodeGate(body.Code, http, users) is { } stop) return stop;
            if (!DmOffice.Storage.SftpDriver.TryParse(body.Url, out var host, out var port, out _, out _)) return Results.BadRequest(new { error = "Die Adresse muss die Form sftp://server:port/ordner haben." });
            var info = await DmOffice.Storage.SftpDriver.ProbeHostAsync(host, port, null, ct);
            if (info.Fingerprint != body.Fingerprint?.Trim())
                return Results.Json(new { error = "Der Server meldet inzwischen einen anderen Fingerabdruck. Bitte noch einmal prüfen." }, statusCode: 409);
            if (info.State != "trusted") DmOffice.Storage.SftpDriver.ConfirmHost(info.Host, info.Port, info.Fingerprint);
            return Results.Ok(info with { Known = info.Fingerprint, State = "trusted" });
        });
        // [/feature:sftptrust]
        api.MapPost("/restore/list", async (RestoreBody body, HttpContext http, UserStore users, CancellationToken ct) =>
        {
            if (await RestoreGate(body, http, users) is { } stop) return stop;
            try { using var remote = RemoteFor(body); return Results.Ok(await S3Backup.ListAsync(remote, body.Prefix, ct)); }
            catch (Exception e) when (e is not OperationCanceledException) { return Results.BadRequest(new { error = "Speicherziel: " + S3Remote.Describe(e) }); }
        });
        // Vor dem Wiederherstellen: Wie viele Inhalte des Stands fehlen am Ziel seiner Einstellungen? Rührt am Ziel nichts an.
        api.MapPost("/restore/check", async (RestoreBody body, HttpContext http, UserStore users, ILoggerFactory logs, CancellationToken ct) =>
        {
            if (await RestoreGate(body, http, users) is { } stop) return stop;
            var raw = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(raw);
            try
            {
                using var remote = RemoteFor(body);
                var stand = (await S3Backup.ListAsync(remote, body.Prefix, ct)).FirstOrDefault(s => s.Name == body.Name)
                    ?? throw new KeyNotFoundException("Diesen Stand gibt es dort nicht.");
                var file = Path.Combine(raw, stand.Name + ".dmb");
                await remote.DownloadAsync(stand.Key, file, ct);
                var key = Environment.GetEnvironmentVariable("DMOFFICE_MASTER_KEY");
                if (string.IsNullOrWhiteSpace(key)) return Results.Ok(new { checkedFiles = false, total = 0L, missing = 0L, reason = "Ohne DMOFFICE_MASTER_KEY lässt sich das nicht vorab prüfen.", damaged = Array.Empty<string>() });
                using var reader = StandReader.Open(file, key);
                // Datenbanken, die beim Sichern beschädigt waren und in diesem Stand fehlen: vor dem Wiederherstellen nennen
                var damaged = reader.Manifest.Missing.ToArray();
                try
                {
                    var (total, missing) = await RestoreCheck.CountAsync(reader, ct);
                    return Results.Ok(new { checkedFiles = true, total, missing, reason = (string?)null, damaged });
                }
                catch (Exception e) when (e is not OperationCanceledException)
                {
                    logs.CreateLogger("DmOffice.Restore").LogWarning("Prüfung vor dem Wiederherstellen: {Error}", e.Message);
                    return Results.Ok(new { checkedFiles = false, total = 0L, missing = 0L, reason = (string?)S3Remote.Describe(e), damaged });
                }
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                logs.CreateLogger("DmOffice.Restore").LogWarning("Prüfung vor dem Wiederherstellen: {Error}", e.Message);
                return Results.Ok(new { checkedFiles = false, total = 0L, missing = 0L, reason = (string?)S3Remote.Describe(e), damaged = Array.Empty<string>() });
            }
            finally { try { Directory.Delete(raw, recursive: true); } catch (IOException) { } }
        });
        api.MapPost("/restore/run", async (RestoreBody body, HttpContext http, UserStore users, DataPaths paths, Vault vault,
            IHostApplicationLifetime life, ILoggerFactory logs, CancellationToken ct) =>
        {
            if (await RestoreGate(body, http, users) is { } stop) return stop;
            try
            {
                using var remote = RemoteFor(body);
                var stand = (await S3Backup.ListAsync(remote, body.Prefix, ct)).FirstOrDefault(s => s.Name == body.Name)
                    ?? throw new KeyNotFoundException("Diesen Stand gibt es dort nicht.");
                var manifest = await S3Backup.RestoreAsync(paths, vault, remote, stand, ct);
                logs.CreateLogger("DmOffice.Restore").LogWarning("Aus dem Core-Backup {Name} wiederhergestellt ({Users} Benutzer) - der Server startet neu", stand.Name, manifest.Users.Count);
                // Datenbanken, die beim Sichern beschädigt waren, stecken nicht in diesem Stand, nur in einem älteren
                if (manifest.Missing.Count > 0) logs.CreateLogger("DmOffice.Restore").LogWarning("Im Stand {Name} fehlen Datenbanken, die beim Sichern beschädigt waren: {Missing}", stand.Name, string.Join(", ", manifest.Missing));
                SetupCodeUsed();
                // Neu starten, damit Benutzer, Einstellungen und Schluessel aus der Sicherung geladen werden (Docker startet neu)
                _ = Task.Run(async () => { await Task.Delay(1500); life.StopApplication(); });
                return Results.Ok(new { users = manifest.Users.Select(x => x.Login), manifest.AppVersion, created = manifest.Created, missing = manifest.Missing });
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                return Results.BadRequest(new { error = e is Amazon.Runtime.AmazonServiceException or HttpRequestException ? "Speicherziel: " + S3Remote.Describe(e) : e.Message });
            }
        });

        api.MapPost("/setup", async (SetupBody body, HttpContext http, UserStore users) =>
        {
            if (!users.Empty) return Results.Conflict(new { error = "Bereits eingerichtet." });
            // Einmal-Code aus dem Server-Log verlangen, falls einer gesetzt ist (konstante Zeit, mit Fehlversuchssperre)
            var ip = IpKey(http.Connection.RemoteIpAddress);
            if (Blocked(ip)) return Results.Json(new { error = "Zu viele Versuche, bitte kurz warten." }, statusCode: 429);
            RequireSetupCode(http);
            if (SetupCode is { } code && !CryptographicOperations.FixedTimeEquals(
                    System.Text.Encoding.UTF8.GetBytes(body.Code?.Trim() ?? ""), System.Text.Encoding.UTF8.GetBytes(code)))
            {
                Failed(ip, "Einrichtungscode");
                await Task.Delay(700);
                return Results.BadRequest(new { error = "Einrichtungscode falsch. Er steht im Server-Protokoll (docker logs)." });
            }
            try
            {
                var u = users.CreateFirstAdmin(body.Login, body.DisplayName, body.Password);
                if (u == null) return Results.Conflict(new { error = "Bereits eingerichtet." });
                SetupCodeUsed();
                await SignInNew(http, u, new AuthenticationProperties { IsPersistent = true });
                return Results.Ok();
            }
            catch (ArgumentException ex) { return Results.BadRequest(new { error = ex.Message }); }
        });


        api.MapPost("/login", async (LoginBody body, HttpContext http, UserStore users, ServerConfig config) =>
        {
            var ip = Auth.IpKey(http.Connection.RemoteIpAddress);
            var nameKey = NameKey(body.Login ?? "");
            var u = users.ByLogin(body.Login ?? "");
            // Browser, in dem sich dieses Konto schon angemeldet hat: eigener Zähler statt dem des Namens
            var device = DeviceKey(http, u);
            if (Blocked(ip) || Blocked(device ?? nameKey)) return Results.Json(new { error = "Zu viele Versuche, bitte kurz warten." }, statusCode: 429);
            var ok = await Passwords.VerifyLimitedAsync(body.Password ?? "", u?.PasswordHash ?? DummyHash, http.RequestAborted);
            if (ok == null) return Results.Json(new { error = "Der Server ist gerade ausgelastet. Bitte gleich noch einmal versuchen." }, statusCode: 503);
            if (ok == false || u == null)
            {
                Failed(ip); Failed(device ?? nameKey);
                // Security Center: festhalten, wer es auf welches Konto versucht (verdächtig, sperrt erst bei vielen)
                SecurityCenter.Shared?.Suspicious(ip, "anmeldung", 2, "POST", "/api/auth/login", http.Request.Headers.UserAgent,
                    u == null ? $"unbekannter Anmeldename „{Cut(body.Login)}“" : $"falsches Passwort für „{u.Login}“");
                await Task.Delay(700);
                return Results.Json(new { error = "Anmeldename oder Passwort falsch." }, statusCode: 401);
            }
            // Anmeldung nur über den Anbieter: erst nach geprüftem Passwort sagen, sonst verriete die Antwort, welche Konten es gibt
            if (Oidc.PasswordBlocked(config, u)) return Results.Json(new { error = Oidc.OnlyOidcError }, statusCode: 403);
            // Gesperrt: erst nach geprüftem Passwort sagen (sonst verriete die Antwort, welche Konten es gibt)
            if (u.LockedOut) return Results.Json(new { error = LockedError, locked = true }, statusCode: 403);
            if (u.TwoFactor)
            {
                // Passwort stimmt - ohne Code nur die Frage danach, keine Anmeldung
                if (string.IsNullOrWhiteSpace(body.Code)) return Results.Ok(new { twoFactor = true });
                if (!CheckSecondFactor(users, u, body.Code))
                {
                    Failed(ip); Failed(device ?? nameKey);
                    SecurityCenter.Shared?.Suspicious(ip, "anmeldung", 2, "POST", "/api/auth/login", http.Request.Headers.UserAgent, $"falscher Zweitfaktor für „{u.Login}“ (Passwort stimmte)");
                    await Task.Delay(700);
                    return Results.Json(new { error = "Code falsch oder abgelaufen.", twoFactor = true }, statusCode: 401);
                }
            }
            // Aus einem bekannten Browser bleibt der Zähler des Namens stehen
            SucceededLogin(ip, device ?? nameKey);
            users.UpgradeHash(u, body.Password ?? "");
            await SignInNew(http, u, new AuthenticationProperties { IsPersistent = true, ExpiresUtc = DateTimeOffset.UtcNow.AddDays(30) });
            KnownBrowser(http, u);
            return Results.Ok(new { twoFactor = false });
        });

        // ---------------- Zwei-Faktor-Anmeldung ----------------

        api.MapPost("/2fa/begin", (PasswordBody body, HttpContext http, UserStore users) =>
        {
            var id = http.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
            var u = users.ById(id)!;
            // Laufende 2FA nur ueber "Ausschalten" (mit Passwort und Code) ersetzen
            if (u.TwoFactor) return Results.BadRequest(new { error = "Zwei-Faktor-Anmeldung ist schon an - erst ausschalten." });
            // Mit dem Passwort bestätigt - sonst könnte eine übernommene Sitzung 2FA mit eigenem Gerät einschalten und aussperren
            if (Confirm(users, u, body.Password, null, needCode: false, http) is { } refused) return refused;
            var secret = Totp.NewSecret();
            users.Update(id, x => x.TotpPending = users.Wrap(secret));
            return Results.Ok(new { uri = Totp.Uri(secret, u.Login), secret = Totp.Base32(secret) });
        }).RequireAuthorization();

        api.MapPost("/2fa/confirm", async (CodeBody body, HttpContext http, UserStore users) =>
        {
            var id = http.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
            var u = users.ById(id)!;
            if (u.TwoFactor) return Results.BadRequest(new { error = "Zwei-Faktor-Anmeldung ist schon an - erst ausschalten." });
            if (u.TotpPending == null) return Results.BadRequest(new { error = "Erst einrichten." });
            // Mit derselben Bremse wie beim Anmelden: sonst ließe sich der Code der Einrichtung durchprobieren
            var key = "2fa:" + id;
            if (Blocked(key)) return Results.Json(new { error = "Zu viele Versuche, bitte kurz warten." }, statusCode: 429);
            var secret = users.Unwrap(u.TotpPending);
            if (Totp.Verify(secret, body.Code, 0) is not long step)
            {
                Failed(key, "Zwei-Faktor einrichten");
                return Results.BadRequest(new { error = "Code stimmt nicht - Uhrzeit am Handy prüfen." });
            }
            var codes = Totp.NewRecoveryCodes();
            users.Update(id, x =>
            {
                x.TotpSecret = x.TotpPending;
                x.TotpPending = null;
                x.TotpLastStep = step;
                x.RecoveryCodes = codes.Select(Passwords.TokenHash).ToList();
                x.NewStamp();
            });
            await Reissue(http, users, id);
            http.RequestServices.GetRequiredService<DmOffice.Emergency.EmergencyStore>().ForgetBioKeys(id); // [feature:emergrant]
            SecurityNotice.Important(http.RequestServices, id, "Zwei-Faktor-Anmeldung eingeschaltet");
            return Results.Ok(new { recoveryCodes = codes });
        }).RequireAuthorization();

        api.MapPost("/2fa/recovery", (LoginBody body, HttpContext http, UserStore users) =>
        {
            // Neue Wiederherstellungscodes - mit Passwort bestaetigt
            var id = http.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
            var u = users.ById(id)!;
            if (!u.TwoFactor) return Results.BadRequest(new { error = "Zwei-Faktor-Anmeldung ist aus." });
            // Passwort und Code - neue Codes allein mit dem Passwort umgingen die Zwei-Faktor-Anmeldung dauerhaft
            if (Confirm(users, u, body.Password, body.Code, needCode: true, http) is { } refused) return refused;
            var codes = Totp.NewRecoveryCodes();
            users.Update(id, x => x.RecoveryCodes = codes.Select(Passwords.TokenHash).ToList());
            SecurityNotice.Important(http.RequestServices, id, "neue Wiederherstellungscodes für die Zwei-Faktor-Anmeldung");
            return Results.Ok(new { recoveryCodes = codes });
        }).RequireAuthorization();

        api.MapPost("/2fa/disable", async (LoginBody body, HttpContext http, UserStore users) =>
        {
            var id = http.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
            var u = users.ById(id)!;
            if (Confirm(users, u, body.Password, body.Code, needCode: true, http) is { } refused) return refused;
            users.Update(id, x => { x.TotpSecret = null; x.TotpPending = null; x.RecoveryCodes.Clear(); x.NewStamp(); });
            await Reissue(http, users, id);
            http.RequestServices.GetRequiredService<DmOffice.Emergency.EmergencyStore>().ForgetBioKeys(id); // [feature:emergrant]
            SecurityNotice.Important(http.RequestServices, id, "Zwei-Faktor-Anmeldung ausgeschaltet");
            return Results.Ok();
        }).RequireAuthorization();

        api.MapPost("/logout", async (HttpContext http, ServerConfig config, IHttpClientFactory factory, Microsoft.AspNetCore.DataProtection.IDataProtectionProvider dp) =>
        {
            Tresor.Close(http);
            CryptomatorPaths.LockAccess(http);
            if (http.User.FindFirstValue(ClaimTypes.NameIdentifier) is { } me && CookieSessions.Of(http.User) is { } sid) CookieSessions.End(http.RequestServices, me, sid);
            // Web-Push-Abos von vor der Bindung an die Sitzung enden mit dem nächsten Abmelden (die übrigen mit ihrer Sitzung)
            if (http.User.FindFirstValue(ClaimTypes.NameIdentifier) is { } who && http.User.FindFirst(DeviceClaim) == null
                && http.User.FindFirst(DmOffice.Emergency.EmergencyApi.SessionClaim) == null)
                http.RequestServices.GetService<WebPush>()?.EndUnbound(who);
            await http.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            // Über den Identitätsanbieter angemeldet: auf Wunsch auch dort abmelden (die Oberfläche leitet dorthin weiter)
            return Results.Ok(new { redirect = await Oidc.EndSessionUrl(http, config, factory, dp) });
        });

        // Sitzungsliste: wo bin ich angemeldet (Browser); einzelne abmelden
        api.MapGet("/sessions", (HttpContext http) =>
        {
            var id = http.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
            var mine = CookieSessions.Of(http.User);
            var stamp = http.RequestServices.GetRequiredService<UserStore>().ById(id)!.Stamp;
            return Results.Ok(CookieSessions.List(http.RequestServices, id, stamp)
                .Select(e => new { e.Id, e.Created, e.Seen, e.Browser, e.Address, current = e.Id == mine,
                }));
        }).RequireAuthorization();
        api.MapDelete("/sessions/{sid}", (string sid, HttpContext http) =>
        {
            var id = http.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
            if (!CookieSessions.End(http.RequestServices, id, sid)) return Results.NotFound();
            SecurityNotice.Own(http.RequestServices, id, "Browser abgemeldet");
            return Results.Ok();
        }).RequireAuthorization();

        api.MapPost("/password", async (ChangeBody body, HttpContext http, UserStore users) =>
        {
            var id = http.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
            var u = users.ById(id)!;
            // Auch mit OIDC verknüpfte Konten ändern ihr Passwort (es gilt für die Anmeldung mit Anmeldename und Passwort und zum Bestätigen);
            // ohne eigenes Passwort bestätigen sie mit Code bzw. beim Anbieter
            if (Confirm(users, u, body.Old, body.Code, needCode: false, http) is { } refused) return refused;
            if (body.New.Length < 8) return Results.BadRequest(new { error = "Mindestens 8 Zeichen." });
            if (UserStore.PasswordProblem(body.New) is { } weak) return Results.BadRequest(new { error = weak });
            // Neuer Stempel: alle anderen Sitzungen sind abgemeldet, diese bekommt ein neues Cookie
            users.Update(id, x => { x.PasswordHash = Passwords.Hash(body.New); x.NoOwnPassword = false; x.NewStamp(); });
            CryptomatorPaths.LockAll(id);
            await Reissue(http, users, id);
            http.RequestServices.GetRequiredService<DmOffice.Emergency.EmergencyStore>().ForgetBioKeys(id); // [feature:emergrant]
            SecurityNotice.Important(http.RequestServices, id, "Passwort geändert");
            return Results.Ok();
        }).RequireAuthorization();

        // Eigenes Konto löschen: zuerst, was das für andere bedeutet
        api.MapGet("/delete-account/impact", (HttpContext http, UserStore users, DmOffice.Dav.FolderShareStore files, DmOffice.Pim.ShareStore pim, DmOffice.Notes.NoteShareStore notes) =>
        {
            var id = http.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
            var u = users.ById(id)!;
            var mine = files.All().Where(s => s.Owner == id).Select(s => s.Members)
                .Concat(pim.All().Where(s => s.Owner == id).Select(s => s.Members))
                .Concat(notes.All().Where(s => s.Owner == id).Select(s => s.Members)).Where(m => m.Count > 0).ToList();
            var members = mine.SelectMany(m => m).Distinct().Select(m => users.ById(m)?.DisplayName).OfType<string>().OrderBy(n => n).ToList();
            return new { twoFactor = u.TwoFactor, lastAdmin = LastAdmin(users, u), shares = mine.Count, members };
        }).RequireAuthorization();

        // Eigenes Konto löschen: Passwort und Zweitfaktor, dann sofort; das Aufräumen am Ziel folgt direkt danach (ErasedUsersJob)
        api.MapPost("/delete-account", async (PasswordBody body, HttpContext http, UserStore users, ILoggerFactory logs) =>
        {
            var id = http.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
            var u = users.ById(id)!;
            if (http.User.FindFirstValue(DmOffice.Emergency.EmergencyApi.SessionClaim) != null)
                return Results.Json(new { error = "Im Notfallzugang lässt sich das Konto nicht löschen." }, statusCode: 403);
            if (LastAdmin(users, u)) return Results.BadRequest(new { error = "Du bist der einzige Admin. Lege zuerst einen weiteren Admin an." });
            if (Confirm(users, u, body.Password, body.Code, needCode: true, http) is { } refused) return refused;
            AdminApi.DeleteUser(http.RequestServices, id);
            logs.CreateLogger("DmOffice.Auth").LogWarning("Konto {Id} wurde von seinem Inhaber gelöscht", id);
            await http.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return Results.Ok();
        }).RequireAuthorization();

        // Überall abmelden: neuer Stempel - alle Sitzungen (Browser, Notfallsitzungen) sind abgemeldet, diese bekommt ein neues Cookie.
        // App-Passwörter bleiben (eigene Liste unter Geräte & Sync), offene Cryptomator-Tresore werden gesperrt.
        api.MapPost("/logout-all", async (HttpContext http, UserStore users) =>
        {
            var id = http.User.FindFirstValue(ClaimTypes.NameIdentifier)!;
            users.Update(id, x => x.NewStamp());
            CryptomatorPaths.LockAll(id);
            await Reissue(http, users, id);
            http.RequestServices.GetService<WebPush>()?.EndUnbound(id); // Web-Push-Abos von vor der Bindung an die Sitzung
            http.RequestServices.GetRequiredService<DmOffice.Emergency.EmergencyStore>().ForgetBioKeys(id); // [feature:emergrant]
            SecurityNotice.Own(http.RequestServices, id, "überall abgemeldet");
            return Results.Ok();
        }).RequireAuthorization();
    }
}

/// <summary>Basic mit Anmeldename und App-Passwort - fuer /dav, /.well-known und die Web-API der Handy-App
/// (dort eingeschraenkt, siehe Auth.AppPasswordAllowed, und ohne Admin-Rolle).</summary>
/// <summary>
/// Sitzungscookie mit Secure, sobald die Anfrage über HTTPS kam - auch hinter einem Reverse-Proxy, der in der Verwaltung noch nicht
/// bestätigt ist (Auth.HttpsForCookies). Sonst ginge das erste Cookie nach der Anmeldung ohne Secure hinaus.
/// </summary>
public sealed class SecureForwardedCookies : ICookieManager
{
    private readonly ChunkingCookieManager _inner = new();

    public string? GetRequestCookie(HttpContext context, string key) =>
        _inner.GetRequestCookie(context, key) ?? _inner.GetRequestCookie(context, key + HttpCookies.Suffix);

    public void AppendResponseCookie(HttpContext context, string key, string? value, CookieOptions options)
    {
        if (Auth.HttpsForCookies(context.Request)) options.Secure = true;
        _inner.AppendResponseCookie(context, key, value, options);
        if (!options.Secure) _inner.AppendResponseCookie(context, key + HttpCookies.Suffix, value, options);
    }

    public void DeleteCookie(HttpContext context, string key, CookieOptions options)
    {
        if (Auth.HttpsForCookies(context.Request)) options.Secure = true;
        _inner.DeleteCookie(context, key, options);
        _inner.DeleteCookie(context, key + HttpCookies.Suffix, options);
    }
}

/// <summary>
/// Cookies über reines HTTP zusätzlich unter einem zweiten Namen. Cookies gelten für alle Ports einer Adresse: Liegt im Browser ein
/// Secure-Cookie desselben Namens (dmOffice dort auch über HTTPS geöffnet), nimmt er das Cookie über HTTP nicht an und schickt das
/// vorhandene auch nicht mit - die Anmeldung bliebe ohne Wirkung. Der erste Name bleibt für alles, was ihn schon kennt.
/// </summary>
internal static class HttpCookies
{
    public const string Suffix = "_http";

    /// <summary>Kennung aus dem Cookie, sonst aus dem zweiten; zu kurze zählen nicht.</summary>
    public static string? Token(HttpRequest r, string name) =>
        r.Cookies[name] is { Length: >= 20 } a ? a : r.Cookies[name + Suffix] is { Length: >= 20 } b ? b : null;

    public static void Append(HttpContext http, string name, string value, CookieOptions options)
    {
        http.Response.Cookies.Append(name, value, options);
        if (!options.Secure) http.Response.Cookies.Append(name + Suffix, value, options);
    }
}

public sealed class AppPasswordHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    private readonly UserStore _users;
    private readonly Spaces _spaces;

    public AppPasswordHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger,
        UrlEncoder encoder, UserStore users, Spaces spaces) : base(options, logger, encoder)
    {
        _users = users;
        _spaces = spaces;
    }

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        // Innenteil eines verschluesselten Umschlags (E2e): einmaliges Zeichen, nur von Loopback
        var session = Request.Headers[E2e.SessionHeader].ToString();
        if (session.Length > 0)
        {
            var s = E2e.TakeSession(session, Context.Connection.RemoteIpAddress);
            var su = s == null ? null : _users.ById(s.Value.UserId);
            if (su == null) return Task.FromResult(AuthenticateResult.Fail("session"));
            if (su.LockedOut) return Task.FromResult(AuthenticateResult.Fail("locked"));
            // Browser-Geraet: wie das Cookie, mit Admin-Rolle; App-Geraet: eingeschraenkt. Leere App-Passwort-Id
            // kennzeichnet "aus dem Umschlag heraus" - so darf sich kein zweites Geraet registrieren.
            var principal = s!.Value.AppPasswordId == null ? Auth.Principal(su, Scheme.Name) : Auth.DevicePrincipal(su, Scheme.Name, s.Value.AppPasswordId);
            ((ClaimsIdentity)principal.Identity!).AddClaim(new Claim(Auth.EnvelopeClaim, "1"));
            if (s.Value.Origin != null) Context.Items[E2e.OriginItem] = s.Value.Origin;
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
        }
        // Ticket der Handy-App (grosse Dateien und Streams ausserhalb des Umschlags): gilt nur fuer genau diese Anfrage
        var ticketHeader = Request.Headers[Tickets.Header].ToString();
        if (ticketHeader.Length > 0) return Task.FromResult(Ticket(ticketHeader));
        var header = Request.Headers.Authorization.ToString();
        if (!header.StartsWith("Basic ", StringComparison.OrdinalIgnoreCase)) return Task.FromResult(AuthenticateResult.NoResult());
        // Ausserhalb der Freigabe zaehlt das App-Passwort nicht - auch nicht als Fehlversuch
        if (!Auth.AppPasswordAllowed(Request.Path.Value ?? "")) return Task.FromResult(AuthenticateResult.NoResult());
        bool dav = Auth.DavLike(Request.Path.Value ?? "");

        var ip = Auth.IpKey(Context.Connection.RemoteIpAddress);
        // Gesperrte Adresse: ein gültiges App-Passwort kommt trotzdem durch (120 Bit Zufall - Raten ist aussichtslos, die Sperre
        // schützt hier nur vor Last). Sonst sperrte ein altes Gerät mit gelöschtem App-Passwort alle Geräte desselben Anschlusses aus.
        var blocked = Auth.Blocked(ip);

        string decoded;
        try { decoded = Encoding.UTF8.GetString(Convert.FromBase64String(header[6..].Trim())); }
        catch { return Task.FromResult(AuthenticateResult.Fail("bad header")); }
        var colon = decoded.IndexOf(':');
        if (colon < 0) return Task.FromResult(AuthenticateResult.Fail("bad header"));

        // Keine Sperre je Anmeldename: App-Passwoerter haben 120 Bit Zufall, Raten ist aussichtslos. Eine Namenssperre
        // haette nur erlaubt, mit dem bekannten Namen die DAV- und App-Zugaenge eines Benutzers lahmzulegen.
        // Die Bremse je Adresse (oben) und die Bremse fuer Unangemeldete bleiben.
        var user = _users.ByLogin(decoded[..colon]);
        if (user != null)
        {
            UserSpace space;
            // Datenbank wartet noch auf ihre Datenaenderung (Platz, Freigabe): kein Zugang, aber auch kein Fehlversuch
            try { space = _spaces.Get(user.Id); }
            catch (UpdatePendingException) { return Task.FromResult(AuthenticateResult.Fail("update pending")); }
            if (AppPasswords.Check(space.Db, decoded[(colon + 1)..]) is { } appPasswordId)
            {
                // Gesperrtes Konto: gültiges App-Passwort, aber kein Zugang (kein Fehlversuch)
                if (user.LockedOut) return Task.FromResult(AuthenticateResult.Fail("locked"));
                var scope = AppPasswords.ScopeOf(space.Db, appPasswordId);
                // notizi-Zugang: nur WebDAV (dort weiter eingegrenzt auf den Abgleichordner), keine Web-API
                if (scope != null && !dav) return Task.FromResult(AuthenticateResult.Fail("scope"));
                Auth.Succeeded(ip);
                var principal = dav ? Auth.Principal(user, Scheme.Name) : Auth.DevicePrincipal(user, Scheme.Name, appPasswordId);
                // WebDAV der App: der Tresor ist je Gerät offen - das Gerät ist dieses App-Passwort
                if (dav) ((ClaimsIdentity)principal.Identity!).AddClaim(new Claim(Auth.DavPasswordClaim, appPasswordId));
                if (scope != null) ((ClaimsIdentity)principal.Identity!).AddClaim(new Claim(Auth.ScopeClaim, scope));
                return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
            }
        }
        if (blocked) return Task.FromResult(AuthenticateResult.Fail("blocked"));
        var agent = Request.Headers.UserAgent.ToString();
        var shortAgent = agent.Length > 60 ? agent[..60] : agent;
        // Früher gültig (gelöscht): ein altes Gerät, kein Raten - festhalten, aber weder Fehlversuch noch Punkte, auch wenn
        // es gerade von einer neuen Adresse kommt (WLAN → Mobilfunk)
        string? old = null;
        if (user != null)
            try { old = AppPasswords.WasValid(_spaces.Get(user.Id).Db, decoded[(colon + 1)..]); }
            catch (UpdatePendingException) { }
        if (old != null)
        {
            SecurityCenter.Shared?.Note(ip, "altes-geraet", Request.Method, Request.Path.Value ?? "", agent, $"gelöschtes App-Passwort „{old}“ von „{user!.Login}“");
            return Task.FromResult(AuthenticateResult.Fail("revoked"));
        }
        // Nie vergeben: Raten oder fremder Name - Fehlversuch und verdächtig
        Auth.Failed(ip, $"App-Passwort für „{decoded[..colon]}“, {shortAgent}");
        SecurityCenter.Shared?.Suspicious(ip, "app-passwort", 2, Request.Method, Request.Path.Value ?? "", agent,
            user == null ? $"unbekannter Anmeldename „{(colon > 60 ? decoded[..60] : decoded[..colon])}“" : $"unbekanntes App-Passwort für „{user.Login}“");
        return Task.FromResult(AuthenticateResult.Fail("wrong"));
    }

    /// <summary>Ticket pruefen: echt und nicht abgelaufen, passt zur Anfrage, Benutzer und Stempel unveraendert,
    /// App-Passwort nicht widerrufen, ein schreibendes Ticket noch unbenutzt. Dann ein Geraete-Principal mit Ticket-Anspruch.</summary>
    private AuthenticateResult Ticket(string token)
    {
        var t = Tickets.Read(Context.RequestServices, token, out var expires);
        if (t == null || !Tickets.Matches(t, Request)) return AuthenticateResult.Fail("ticket");
        var user = _users.ById(t.U);
        if (user == null || user.Stamp != t.S || user.LockedOut) return AuthenticateResult.Fail("ticket");
        if (t.A != null)
        {
            UserSpace space;
            try { space = _spaces.Get(user.Id); }
            catch (UpdatePendingException) { return AuthenticateResult.Fail("update pending"); }
            if (!AppPasswords.Exists(space.Db, t.A)) return AuthenticateResult.Fail("ticket");
        }
        // Aus einer Browser-Sitzung: gilt nur, solange die Sitzung angemeldet ist
        if (t.Sid != null)
        {
            try { if (!CookieSessions.Valid(Context, user.Id, t.Sid)) return AuthenticateResult.Fail("ticket"); }
            catch (UpdatePendingException) { return AuthenticateResult.Fail("update pending"); }
        }
        if (!Tickets.Reading(t.M) && !Tickets.Consume(t.Id, expires)) return AuthenticateResult.Fail("ticket used");
        var principal = Auth.DevicePrincipal(user, Scheme.Name, t.A ?? "");
        var identity = (ClaimsIdentity)principal.Identity!;
        identity.AddClaim(new Claim(Tickets.Claim, t.Id));
        return AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name));
    }

    protected override Task HandleChallengeAsync(AuthenticationProperties properties)
    {
        Response.StatusCode = 401;
        // Nur DAV-Programme brauchen die Aufforderung. Unter /api wuerde sie im Browser das graue
        // Anmeldefenster oeffnen und die Anmeldeseite blockieren - die Handy-App schickt Basic ohnehin vorab.
        if (Auth.BasicChallenge(Request.Path.Value ?? ""))
            Response.Headers.WWWAuthenticate = "Basic realm=\"dmOffice\", charset=\"UTF-8\"";
        return Task.CompletedTask;
    }
}

public static class AppPasswords
{
    /// <summary>Bereich "notizi": nur der Abgleichordner von notizi ueber WebDAV, sonst nichts.</summary>
    public const string ScopeNotizi = "notizi";

    /// <summary>Bereich "dav": nur DAV/Dateien (CalDAV, CardDAV, WebDAV, Nextcloud-Clients), keine Web-API.
    /// App-Passwoerter aus dem Nextcloud-Login-Flow bekommen diesen Bereich - so gibt ein per Phishing
    /// erschlichenes Passwort keinen Zugriff auf Mail, Kalender und Notizen ueber die Web-API.</summary>
    public const string ScopeDav = "dav";




    public record Entry(string Id, string Name, string Created, string? LastUsed, string? Scope = null);

    public static List<Entry> List(UserDb db) =>
        db.Query("SELECT id, name, created, last_used, scope FROM app_passwords ORDER BY created",
            r => new Entry(r.GetString(0), r.GetString(1), r.GetString(2), r.IsDBNull(3) ? null : r.GetString(3), r.IsDBNull(4) ? null : r.GetString(4)));

    /// <summary>Grabsteine gelöschter App-Passwörter: nur die Prüfsumme und der Name - damit keins ein zweites Mal vergeben wird
    /// und eine Anmeldung damit als „altes Gerät“ erkennbar ist (gnädiger als ein erratenes).</summary>
    private static void EnsureRevoked(UserDb db) =>
        db.Exec("CREATE TABLE IF NOT EXISTS app_password_revoked (hash TEXT PRIMARY KEY, name TEXT NOT NULL, revoked TEXT NOT NULL)");

    /// <summary>War dieses App-Passwort einmal gültig (gelöscht)? Dann der Name, sonst null.</summary>
    public static string? WasValid(UserDb db, string token)
    {
        EnsureRevoked(db);
        return db.Scalar("SELECT name FROM app_password_revoked WHERE hash=$h", ("$h", Passwords.TokenHash(token))) as string;
    }

    private static readonly object ParentGate = new();

    /// <summary>Spalte parent (kam später dazu): Id des App-Passworts, über das dieses angelegt wurde - etwa der notizi-Zugang,
    /// den sich dmOffice Drive holt. Wird das Eltern-Passwort gelöscht, gehen die abgeleiteten mit (<see cref="Delete"/>).</summary>
    private static void EnsureParent(UserDb db)
    {
        lock (ParentGate)
            if (db.Scalar("SELECT 1 FROM pragma_table_info('app_passwords') WHERE name = 'parent'") == null)
                db.Exec("ALTER TABLE app_passwords ADD COLUMN parent TEXT NULL");
    }

    /// <summary>Ids der App-Passwörter, die über dieses angelegt wurden (optional nur ein Bereich).</summary>
    public static List<string> Children(UserDb db, string parent, string? scope = null)
    {
        EnsureParent(db);
        return db.Query("SELECT id FROM app_passwords WHERE parent=$p AND ($s IS NULL OR scope=$s)", r => r.GetString(0),
            ("$p", parent), ("$s", (object?)scope ?? DBNull.Value));
    }


    /// <summary>parent: Id des App-Passworts, über das dieses angelegt wird - es endet mit ihm. withoutRaw: ohne Zugriff auf /api/tresor/raw.</summary>
    public static string Create(UserDb db, string name, string? scope = null, string? parent = null, bool withoutRaw = false)
    {
        EnsureRevoked(db);
        EnsureParent(db);
        var token = Passwords.NewToken();
        // Nie ein früheres wieder vergeben (bei 120 Bit Zufall ohnehin kaum möglich)
        while (db.Scalar("SELECT 1 FROM app_password_revoked WHERE hash=$h", ("$h", Passwords.TokenHash(token))) != null) token = Passwords.NewToken();
        db.Exec("INSERT INTO app_passwords(id,name,hash,created,scope,parent) VALUES($i,$n,$h,$c,$s,$p)",
            ("$i", Guid.NewGuid().ToString("N")), ("$n", string.IsNullOrWhiteSpace(name) ? "Gerät" : name.Trim()),
            ("$h", Passwords.TokenHash(token)), ("$c", DateTime.UtcNow.ToString("o")), ("$s", (object?)scope ?? DBNull.Value),
            ("$p", (object?)parent ?? DBNull.Value));
        return token;
    }

    /// <summary>Hat sich ein eigener notizi-Zugang schon einmal angemeldet? Erst dann sehen alle anderen Zugaenge den
    /// Abgleichordner nicht mehr - sonst sperrte schon der Knopf "notizi verbinden" die bisherige Verbindung aus,
    /// bevor notizi umgestellt ist.</summary>
    public static bool HasNotiziScope(UserDb db) =>
        Convert.ToInt64(db.Scalar("SELECT COUNT(*) FROM app_passwords WHERE scope=$s AND last_used IS NOT NULL", ("$s", ScopeNotizi))) > 0;

    public static string? ScopeOf(UserDb db, string id) => db.Scalar("SELECT scope FROM app_passwords WHERE id=$i", ("$i", id)) as string;

    public static bool Exists(UserDb db, string id) => db.Scalar("SELECT 1 FROM app_passwords WHERE id=$i", ("$i", id)) != null;

    /// <summary>Umbenennen: Der Name ist nur eine Bezeichnung für die Liste, am Zugang ändert sich nichts.</summary>
    public static void Rename(UserDb db, string id, string? name)
    {
        var n = (name ?? "").Trim();
        if (n.Length == 0) throw new ArgumentException("Bitte einen Namen angeben.");
        if (n.Length > 80) throw new ArgumentException("Der Name darf höchstens 80 Zeichen lang sein.");
        if (db.Exec("UPDATE app_passwords SET name=$n WHERE id=$i", ("$n", n), ("$i", id)) == 0) throw new KeyNotFoundException("App-Passwort nicht gefunden.");
    }

    /// <summary>
    /// Beim Koppeln nennt die Handy-App ihr Gerät (Hersteller und Modell). Steht noch der vorgegebene Name „Handy-App · Datum“ da,
    /// tritt das Gerät an die Stelle des Datums; einen selbst vergebenen Namen lässt das unberührt.
    /// </summary>
    public static void NameDevice(UserDb db, string id, string? device)
    {
        var d = System.Text.RegularExpressions.Regex.Replace(device ?? "", @"\s+", " ").Trim();
        if (d.Length == 0) return;
        if (d.Length > 60) d = d[..60];
        if (db.Scalar("SELECT name FROM app_passwords WHERE id=$i", ("$i", id)) is not string name) return;
        var m = System.Text.RegularExpressions.Regex.Match(name, @"^(.+) · [\d./\-]+$");
        if (!m.Success) return;
        db.Exec("UPDATE app_passwords SET name=$n WHERE id=$i", ("$n", m.Groups[1].Value + " · " + d), ("$i", id));
    }

    public static void Delete(UserDb db, string id)
    {
        EnsureRevoked(db);
        // Abgeleitete Zugänge enden mit: sonst gälte etwa der notizi-Zugang eines gesperrten Drive-Geräts weiter
        foreach (var child in Children(db, id)) Delete(db, child);
        db.Exec("INSERT OR IGNORE INTO app_password_revoked(hash, name, revoked) SELECT hash, name, $t FROM app_passwords WHERE id=$i",
            ("$t", DateTime.UtcNow.ToString("o")), ("$i", id));
        E2e.DeleteForAppPassword(db, id);
        db.Exec("DELETE FROM app_passwords WHERE id=$i", ("$i", id));
    }

    private static readonly ConcurrentDictionary<string, DateTime> Touched = new();

    /// <summary>Id des passenden App-Passworts, null wenn keins passt.</summary>
    public static string? Check(UserDb db, string token)
    {
        var hash = Passwords.TokenHash(token);
        var id = db.Scalar("SELECT id FROM app_passwords WHERE hash=$h", ("$h", hash)) as string;
        if (id == null) return null;
        Touch(db, id);
        return id;
    }

    /// <summary>Zuletzt benutzt - hoechstens einmal je Stunde schreiben. Auch fuer die App ueber den Umschlag (E2e): dort
    /// kommt das App-Passwort nicht bei jeder Anfrage mit, sonst stuende sie in der Liste als lange unbenutzt.</summary>
    public static void Touch(UserDb db, string id)
    {
        if (Touched.TryGetValue(id, out var t) && DateTime.UtcNow - t <= TimeSpan.FromHours(1)) return;
        Touched[id] = DateTime.UtcNow;
        db.Exec("UPDATE app_passwords SET last_used=$t WHERE id=$i", ("$t", DateTime.UtcNow.ToString("o")), ("$i", id));
    }
}
