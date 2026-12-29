using System.Security.Claims;
using DmOffice.Core;
using DmOffice.Dav;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;

namespace DmOffice.Emergency;

/// <summary>Notfallzugang einrichten, anfragen, widersprechen, zuruecknehmen - und das Konto im Notfall oeffnen.</summary>
public static class EmergencyApi
{
    /// <summary>Sitzung im Konto des Besitzers ueber einen gewaehrten Notfallzugang - Wert: Kennung der Anfrage.</summary>
    public const string SessionClaim = "dm:emergency";

    /// <param name="Content">Notfalltext oder Dateien kommen gleich dazu (zählt wie Inhalt, auch wenn noch nichts gespeichert ist).</param>
    public record PackageBody(string? Id, string Name, List<long>? Folders, bool Account, bool Admin, List<string>? Requesters,
        List<string>? ExtraVetoers, List<string>? NoVeto, int WaitDays, bool Content = false, List<ContactBody>? Contacts = null);
    /// <summary>Person ohne Konto: Id leer = neu.</summary>
    public record ContactBody(string? Id, string Name, string? Email = null);
    public record TextBody(string Html);
    public record AdminBody(bool Accounts);
    public record FilesBody(List<long> Ids);
    public record CodeBody(string Code);
    // [feature:emergrant]
    /// <summary>Sofort gewähren: Passwort (und Code) oder Signatur des Biometrie-Schlüssels über die Challenge.</summary>
    public record GrantBody(string? Password = null, string? Code = null, string? KeyId = null, string? Signature = null);
    public record BioKeyBody(string PublicKey, string? Device, string? Password = null, string? Code = null);
    public record DisabledBody(bool Disabled);

    /// <summary>Einmal-Challenges für die Biometrie-Bestätigung: Anfrage+Benutzer → (Nonce, gültig bis).</summary>
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, (string Nonce, DateTime Until)> Challenges = new();

    /// <summary>Signierter Text: an Anfrage und Nonce gebunden, damit eine Signatur nur genau einmal für genau diese Anfrage gilt.</summary>
    public static string GrantMessage(string requestId, string nonce) => $"dmoffice-emergency-grant:{requestId}:{nonce}";

    /// <summary>Prüft die ECDSA-Signatur (P-256, SHA-256, DER) mit dem gespeicherten öffentlichen Schlüssel.</summary>
    internal static bool VerifyBio(string publicKeySpki, string message, string signature)
    {
        try
        {
            using var ec = System.Security.Cryptography.ECDsa.Create();
            ec.ImportSubjectPublicKeyInfo(Convert.FromBase64String(publicKeySpki), out _);
            return ec.VerifyData(System.Text.Encoding.UTF8.GetBytes(message), Convert.FromBase64String(signature),
                System.Security.Cryptography.HashAlgorithmName.SHA256, System.Security.Cryptography.DSASignatureFormat.Rfc3279DerSequence);
        }
        catch (Exception e) when (e is FormatException or System.Security.Cryptography.CryptographicException) { return false; }
    }

    private static IResult AdminInBrowser() => Results.Json(new
    {
        error = "Ein Notfallpaket mit Verwaltungsrechten kann nur im Browser mit deinem Passwort sofort gewährt werden.", browser = true,
    }, statusCode: 403);

    /// <summary>Challenge verbrauchen (einmal verwendbar, zwei Minuten gültig).</summary>
    private static string? TakeChallenge(string requestId, string user) =>
        Challenges.TryRemove(requestId + "|" + user, out var c) && c.Until > DateTime.UtcNow ? c.Nonce : null;
    // [/feature:emergrant]

    /// <summary>Falsche Notfallcodes je Person und Paket - nach fünf Fehlversuchen eine Stunde Pause.</summary>
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, (int N, DateTime Since)> Tries = new();
    private const int MaxTries = 5;

    private static EmergencyPackage? Own(HttpContext http, EmergencyStore store, string id) =>
        store.Package(id) is { } p && p.Owner == http.Space().User.Id ? p : null;

    /// <summary>Paket, für das <paramref name="me"/> eine gewährte Anfrage hat.</summary>
    private static EmergencyPackage? Granted(EmergencyStore store, string id, string me) =>
        store.Package(id) is { } p && store.RequestsOf(id).Any(r => r.Requester == me && r.State == EmergencyRequest.Granted) ? p : null;

    /// <summary>Privater Schlüssel aus dem Notfallcode - null: falsch oder zu viele Fehlversuche.</summary>
    /// <param name="http">Anfrage - für die Adresse (Alarm bei Fehlversuchen, Schalter emeralarm).</param>
    internal static byte[]? Unlock(EmergencyPackage p, string me, string code, EmergencyStore store, HttpContext? http = null)
    {
        var k = me + "/" + p.Id;
        var locked = Tries.TryGetValue(k, out var t) && t.N >= MaxTries && DateTime.UtcNow - t.Since < TimeSpan.FromHours(1);
        // [feature:emeralarm]
        // Adresse nach einem Alarm gebremst: der Code wird gar nicht erst geprüft
        var alarmOn = Features.On(Features.EmergencyAlarm);
        var ip = http == null ? null : Auth.IpKey(http.Connection.RemoteIpAddress);
        if (alarmOn && !locked && !EmergencyAlarm.MayTry(ip, DateTime.UtcNow)) locked = true;
        // [/feature:emeralarm]
        if (!locked)
        {
            var key = EmergencyContent.PrivateFromCode(p, code ?? "");
            if (key != null) { Tries.TryRemove(k, out _); return key; }
            Tries.AddOrUpdate(k, (1, DateTime.UtcNow), (_, o) => DateTime.UtcNow - o.Since > TimeSpan.FromHours(1) ? (1, DateTime.UtcNow) : (o.N + 1, o.Since));
            store.Logged(p.Id, null, me, "Falscher Notfallcode");
        }
        // [feature:emeralarm]
        // Jeder Fehlversuch zählt für den Alarm - auch während der Sperre je Benutzer oder der Bremse je Adresse
        if (alarmOn)
        {
            if (http != null && ip is not null and not "?")
                SecurityCenter.Shared?.Suspicious(ip, "notfallcode", EmergencyAlarm.IsSlowed(ip, DateTime.UtcNow) ? 10 : 2, http.Request.Method, http.Request.Path.Value ?? "",
                    http.Request.Headers.UserAgent, "falscher Notfallcode");
            if (EmergencyAlarm.Failed(p, ip, DateTime.UtcNow) is { } alarm)
            {
                store.Logged(p.Id, null, "dmoffice", $"Alarm: {alarm.Count} Fehlversuche mit dem Notfallcode in 10 Minuten von {alarm.Ips.Count} Adresse(n) – diese Adressen werden gebremst");
                http?.RequestServices.GetService<EmergencyService>()?.Alarmed(p, alarm);
            }
        }
        // [/feature:emeralarm]
        return null;
    }

    /// <summary>Fehlertext zum falschen Notfallcode (auch für die Seite hinter dem Link).</summary>
    internal static string WrongCodeText(string package, string me, string lang = "de", HttpContext? http = null) =>
        // [feature:emeralarm]
        Features.On(Features.EmergencyAlarm) && http != null && EmergencyAlarm.IsSlowed(Auth.IpKey(http.Connection.RemoteIpAddress), DateTime.UtcNow)
            ? (lang == "en" ? "Too many wrong emergency codes were entered. Please wait a few minutes before trying again." : "Es wurden zu viele falsche Notfallcodes eingegeben. Bitte warte ein paar Minuten, bevor du es erneut versuchst.") :
        // [/feature:emeralarm]
        Tries.TryGetValue(me + "/" + package, out var t) && t.N >= MaxTries
            ? (lang == "en" ? "Too many wrong emergency codes. You can try again in one hour." : "Der Notfallcode wurde zu oft falsch eingegeben. In einer Stunde ist eine neue Eingabe möglich.")
            : (lang == "en" ? "The emergency code is not correct." : "Der Notfallcode stimmt nicht.");

    /// <summary>Ohne Notfallcode lässt sich ein Paket nicht anfordern.</summary>
    internal static string NoCodeText(string owner, string lang = "de") => lang == "en"
        ? $"This emergency package has no emergency code yet, so it cannot be requested. Please contact {owner}."
        : $"Für dieses Notfallpaket gibt es noch keinen Notfallcode. Deshalb kann es nicht angefordert werden. Bitte wende dich an {owner}.";

    /// <summary>Nur für Tests: Fehlversuche vergessen.</summary>
    internal static void ResetTries()
    {
        Tries.Clear();
        EmergencyAlarm.Reset(); // [feature:emeralarm]
    }

    private static IResult WrongCode(string package, string me, HttpContext http) =>
        Results.Json(new { error = WrongCodeText(package, me, "de", http) }, statusCode: 403);

    /// <summary>Was eine Notfallsitzung nicht darf: Zugang und Sicherheit des Besitzers aendern, den Notfallzugang selbst verwalten, die Verwaltung.</summary>
    public static bool Blocked(string path, string method)
    {
        var p = path.TrimEnd('/');
        var get = HttpMethods.IsGet(method) || HttpMethods.IsHead(method);
        if (Starts(p, "/api/admin") || Starts(p, "/api/auth/2fa") || Starts(p, "/api/auth/password")) return true;
        // Unter /api/auth nur Zustand, Sitzungsliste und Abmelden: "Überall abmelden", Verknüpfung lösen, Konto löschen usw. stellten
        // sonst ein neues Cookie aus - ohne Notfall-Kennung und damit ohne diese Sperren
        if (Starts(p, "/api/auth") && !(get && (Starts(p, "/api/auth/state") || Starts(p, "/api/auth/sessions") || Starts(p, "/api/auth/oidc/me")))
            && !(HttpMethods.IsPost(method) && p.Equals("/api/auth/logout", StringComparison.OrdinalIgnoreCase))) return true;
        // Kein Umschlag (E2E): er liefe mit dem Stempel des Kontos weiter - ohne diese Sperren und ueber ein Zuruecknehmen hinaus
        if (Starts(p, "/api/e2e/register")) return true;
        // Keine Tickets: die Anfrage dahinter liefe ohne Notfall-Kennung und damit ohne diese Sperren
        if (Starts(p, "/api/tickets")) return true;
        if (!get && (Starts(p, "/api/emergency") || Starts(p, "/api/settings/app-passwords"))) return true;
        // [feature:emergrant]
        // Wie der Besitzer bestätigt und auf welchen Geräten er Schlüssel hat, geht eine Notfallsitzung nichts an
        if (Starts(p, "/api/emergency/confirm") || Starts(p, "/api/emergency/biokeys")) return true;
        // [/feature:emergrant]
        // Notfallcode und Notfalltext des Besitzers nicht über eine Notfallsitzung
        if (Starts(p, "/api/emergency/packages") && (p.EndsWith("/code", StringComparison.OrdinalIgnoreCase) || p.EndsWith("/text", StringComparison.OrdinalIgnoreCase))) return true;
        // Nichts, was nach dem Zurücknehmen weiter Daten nach außen gibt: Weiterleitungen, Datensicherung, externe Ziele, Links
        if (!get && (Starts(p, "/api/settings/rules") || Starts(p, "/api/plainbackup") || Starts(p, "/api/files/external") || Starts(p, "/api/files/links")
            || Starts(p, "/api/gallery/albums") && p.Contains("/links"))) return true;
        // Kein neues oder geändertes Importprofil der Galerie: es sortierte auch später weiter Fotos um, etwa in einen geteilten Ordner.
        // Die Vorschau bleibt frei, Anstoßen auch, solange dadurch kein geteiltes Smart-Album wachsen könnte (prüft der Aufruf selbst)
        if (!get && Starts(p, "/api/gallery/imports") && !p.EndsWith("/run", StringComparison.OrdinalIgnoreCase) && !p.EndsWith("/preview", StringComparison.OrdinalIgnoreCase)) return true;
        // Ebenso im DMS: Ablageprofile und Quellen ordneten auch später weiter Dokumente ein. Vorschau, Anstoßen und Neu-Ablegen bleiben frei
        if (!get && (Starts(p, "/api/dms/profiles") || Starts(p, "/api/dms/sources") || Starts(p, "/api/dms/mail-sources"))
            && !p.EndsWith("/run", StringComparison.OrdinalIgnoreCase) && !p.EndsWith("/preview", StringComparison.OrdinalIgnoreCase)
            && !p.EndsWith("/refile", StringComparison.OrdinalIgnoreCase)) return true;
        // Keine Freigaben und Mitgliedschaften an andere Konten: sie gälten über das Zurücknehmen hinaus
        if (!get && (Segment(p, "shares") || Segment(p, "members") || Segment(p, "invite") || Segment(p, "access")
            || Segment(p, "team"))) return true; // team: Projektteam, macht Mitglieder der Aufgabenliste
        return false;
    }

    /// <summary>Notfallsitzung: Kennung dazu, Rolle immer "user" - auch wenn der Besitzer Admin ist.</summary>
    public static ClaimsPrincipal AsEmergency(ClaimsPrincipal p, string requestId)
    {
        var id = (ClaimsIdentity)p.Identity!;
        foreach (var c in id.FindAll(ClaimTypes.Role).ToList()) id.RemoveClaim(c);
        id.AddClaim(new Claim(ClaimTypes.Role, "user"));
        id.AddClaim(new Claim(SessionClaim, requestId));
        return p;
    }

    /// <summary>Läuft diese Anfrage in einer Notfallsitzung (im Konto des Besitzers, über einen gewährten Notfallzugang)?</summary>
    public static bool InSession(HttpContext http) => http.User.FindFirst(SessionClaim) != null;

    /// <summary>Antworttext für alles, was eine Notfallsitzung nicht darf.</summary>
    public const string NotAllowed = "Im Notfallzugang nicht erlaubt.";

    /// <summary>Antworttext, wenn in einer Notfallsitzung etwas in einen geteilten Ordner soll.</summary>
    public const string NoIntoSharedFolder = "Im Notfallzugang lässt sich nichts in einen geteilten Ordner verschieben oder kopieren.";

    /// <summary>Antworttext, wenn ein Foto in einer Notfallsitzung an einen Ort soll, an dem es ein Smart-Album zeigt, das andere sehen.</summary>
    public const string NoIntoShownAlbum = "Im Notfallzugang lässt sich das hier nicht ablegen: Ein geteiltes Smart-Album würde es zeigen.";

    /// <summary>Antworttext, wenn in einer Notfallsitzung eine Sidecar-Datei wegfallen soll und ein Smart-Album, das andere sehen, das Foto ohne sie zeigte.</summary>
    public const string NoGoneFromShownAlbum = "Im Notfallzugang lässt sich das nicht löschen: Ein geteiltes Smart-Album würde danach ein weiteres Foto zeigen.";

    /// <summary>Antworttext, wenn in einer Notfallsitzung etwas in einen geteilten Kalender, eine geteilte Liste oder ein geteiltes Adressbuch soll.</summary>
    public const string NoIntoSharedList = "Im Notfallzugang lässt sich nichts in einen geteilten Kalender, eine geteilte Liste oder ein geteiltes Adressbuch verschieben.";

    /// <summary>
    /// Notfallsitzung: Was der Besitzer mit anderen teilt, wächst nicht. Nichts aus seiner übrigen Ablage wandert in einen Ordner, den er
    /// mit anderen teilt oder für den es einen öffentlichen Link gibt (auch einen abgelaufenen: der Besitzer kann ihn verlängern) - weder
    /// verschoben noch kopiert. Freigabe und Link gälten dafür weiter, auch nach dem Zurücknehmen des Notfallzugangs.
    /// Innerhalb desselben geteilten Ordners bleibt alles frei. from und to: Pfade in der Ablage des Besitzers; from null: von außerhalb.
    /// </summary>
    public static void NoMoveIntoShared(HttpContext http, UserSpace owner, string? from, string to)
    {
        if (!InSession(http)) return;
        var shares = http.RequestServices.GetRequiredService<FolderShareStore>();
        foreach (var at in SharedAbove(shares, owner.Db, FileStore.Parent(to)))
            if (from?.StartsWith(at + "/", StringComparison.Ordinal) != true) throw new UnauthorizedAccessException(NoIntoSharedFolder);
    }

    /// <summary>Der Ordner und die darüber, soweit der Besitzer sie teilt oder es einen öffentlichen Link dafür gibt.</summary>
    private static List<string> SharedAbove(FolderShareStore shares, UserDb db, string? folder)
    {
        var shared = new List<string>();
        for (var at = folder; !string.IsNullOrEmpty(at); at = FileStore.Parent(at))
            if (FileStore.Get(db, at) is { } dir && (shares.Of(db.UserId, dir.FileId) != null || Links.List(db, dir.FileId).Count > 0)) shared.Add(at);
        return shared;
    }

    /// <summary>
    /// Wie <see cref="NoMoveIntoShared(HttpContext, UserSpace, string?, string)"/>, für Orte, wie die Sitzung sie anspricht. Dazu gehört
    /// der Weg in einen Ordner, den andere mit dem Besitzer teilen, und in einen Teamspeicher: Was dort liegt, sehen die anderen weiter.
    /// </summary>
    public static void NoMoveIntoShared(HttpContext http, FileLoc from, FileLoc to)
    {
        if (!InSession(http)) return;
        if (to.Mount != null)
        {
            if (from.Mount == null || from.Db != to.Db || from.Mount.Share.Id != to.Mount.Share.Id) throw new UnauthorizedAccessException(NoIntoSharedFolder);
            // Innerhalb derselben Freigabe: frei, außer in einen Ordner darin, den noch andere sehen
            NoMoveIntoShared(http, to.Space, from.Path, to.Path);
            return;
        }
        NoMoveIntoShared(http, to.Space, from.Mount == null && from.Db == to.Db ? from.Path : null, to.Path);
    }

    /// <summary>Wie oben, für etwas, das von außerhalb der Dateiablage kommt (Tresor).</summary>
    public static void NoMoveIntoShared(HttpContext http, FileLoc to)
    {
        if (!InSession(http)) return;
        if (to.Mount != null) throw new UnauthorizedAccessException(NoIntoSharedFolder);
        NoMoveIntoShared(http, to.Space, null, to.Path);
    }

    /// <summary>
    /// Prüfung für alles, was in einer Notfallsitzung in der Ablage des Besitzers einen neuen Ort bekommt: Kein Smart-Album mit Mitgliedern
    /// oder öffentlichem Link zeigt dadurch mehr als vorher - es zeigte die Fotos auch nach dem Zurücknehmen des Notfallzugangs. Und
    /// nichts, was es in der Ablage, im Tresor oder im DMS schon gibt, landet in einem Ordner, den andere sehen - gleich, wer es dorthin
    /// legt (auch das DMS beim Einordnen). Neu Hochgeladenes darf dorthin. Ein Hintergrundlauf aus der Sitzung behält die Prüfung; nach
    /// einem Tag gilt er nicht mehr als Teil der Anfrage.
    /// </summary>
    private static Action<UserDb, IReadOnlyList<FileStore.Placed>> Placing(IServiceProvider services, string? owner)
    {
        var spaces = services.GetRequiredService<Spaces>();
        var albums = services.GetRequiredService<DmOffice.Gallery.AlbumStore>();
        var shares = services.GetRequiredService<FolderShareStore>();
        var until = DateTime.UtcNow.AddDays(1);
        return (db, items) =>
        {
            if (db.UserId != owner || DateTime.UtcNow > until) return;
            foreach (var folder in items.Where(i => i.Elsewhere || (i.From?.Path ?? i.Meta) != null).GroupBy(i => FileStore.Parent(i.To.Path)))
                foreach (var at in SharedAbove(shares, db, folder.Key))
                    if (folder.Any(i => i.Elsewhere || !(i.From?.Path ?? i.Meta)!.StartsWith(at + "/", StringComparison.Ordinal)))
                        throw new UnauthorizedAccessException(NoIntoSharedFolder);
            if (DmOffice.Gallery.AlbumApi.ShownWouldGrow(spaces.Get(owner), albums, items))
                throw new UnauthorizedAccessException(items.All(i => i.Gone) ? NoGoneFromShownAlbum : NoIntoShownAlbum);
        };
    }

    /// <summary>Notfallsitzung: wie oben, für ein neues Foto in einem Galerie-Ordner, das aus dem Foto <paramref name="from"/> entsteht.</summary>
    public static void NoneIntoShownAlbum(HttpContext http, string source, string from, string to)
    {
        if (!InSession(http)) return;
        if (DmOffice.Gallery.AlbumApi.ShownWouldGrow(http.Space(), http.RequestServices.GetRequiredService<ServerConfig>(),
                http.RequestServices.GetRequiredService<DmOffice.Gallery.AlbumStore>(), source, from, to))
            throw new UnauthorizedAccessException(NoIntoShownAlbum);
    }

    /// <summary>Notfallsitzung: wie oben, für alles, was die Galerie sonst wachsen lässt; <paramref name="grows"/> prüft es mit den Alben.</summary>
    public static void NoneIntoShownAlbum(HttpContext http, Func<DmOffice.Gallery.AlbumStore, bool> grows)
    {
        if (InSession(http) && grows(http.RequestServices.GetRequiredService<DmOffice.Gallery.AlbumStore>())) throw new UnauthorizedAccessException(NoIntoShownAlbum);
    }

    /// <summary>
    /// Notfallsitzung: Kein vorhandener Eintrag wandert in einen Kalender, eine Liste oder ein Adressbuch, das mit anderen geteilt ist -
    /// dort bliebe er für die anderen sichtbar, auch nach dem Zurücknehmen des Notfallzugangs. owner: wem das Ziel gehört.
    /// </summary>
    public static void NoMoveIntoSharedList(HttpContext http, UserSpace owner, long collection)
    {
        if (!InSession(http)) return;
        if (owner.User.Id != http.Space().User.Id || http.RequestServices.GetRequiredService<DmOffice.Pim.ShareStore>().Of(owner.User.Id, collection) != null)
            throw new UnauthorizedAccessException(NoIntoSharedList);
    }

    /// <summary>
    /// Notfallsitzung: Keine Notiz und kein Ordner wandert in einen Notizordner, den der Besitzer mit anderen teilt (er selbst oder ein
    /// Ordner darüber). Innerhalb desselben geteilten Ordners bleibt alles frei.
    /// </summary>
    /// <param name="from">Ordner, in dem die Notiz bisher liegt, oder der Ordner, der umgehängt wird (null: oberste Ebene).</param>
    /// <param name="to">Zielordner (null oder leer: oberste Ebene).</param>
    public static void NoMoveIntoSharedNotes(HttpContext http, UserSpace owner, DmOffice.Notes.NotesDb db, string? from, string? to)
    {
        if (!InSession(http)) return;
        var shares = http.RequestServices.GetRequiredService<DmOffice.Pim.ShareStore>();
        var seen = new HashSet<string>();
        for (var at = to; !string.IsNullOrEmpty(at) && seen.Add(at); at = db.FolderParent(at))
            if (shares.OfFolder(owner.User.Id, at) != null && (string.IsNullOrEmpty(from) || !db.FolderTree(at).Contains(from)))
                throw new UnauthorizedAccessException(NoIntoSharedFolder);
    }

    // Ein verlorenes Handy (App-Passwort) darf anfragen und widersprechen, aber die Notfallpakete nicht aendern
    private static bool ViaDevice(HttpContext http) => http.User.HasClaim(c => c.Type == Auth.DeviceClaim);
    private const string DeviceError = "Notfallzugänge richtest du im Browser ein.";

    /// <summary>Kommt der Abschnitt im Pfad vor (/api/pim/shares/3, /api/chat/rooms/4/members)?</summary>
    private static bool Segment(string p, string name) =>
        p.Split('/', StringSplitOptions.RemoveEmptyEntries).Any(x => x.Equals(name, StringComparison.OrdinalIgnoreCase));

    private static bool Starts(string p, string prefix) =>
        p.Equals(prefix, StringComparison.OrdinalIgnoreCase) || p.StartsWith(prefix + "/", StringComparison.OrdinalIgnoreCase);

    public static void Use(WebApplication app)
    {
        // Was eine Notfallsitzung ins DMS gab, ordnet der Hintergrund später ein - mit derselben Prüfung
        DmOffice.Dms.DmsImport.EmergencyCheck = owner => FileStore.CheckPlacing(Placing(app.Services, owner));
        app.Use(Guard);
    }

    private static async Task Guard(HttpContext ctx, RequestDelegate next)
    {
        if (ctx.User.FindFirst(SessionClaim) != null && Blocked(ctx.Request.Path, ctx.Request.Method))
        {
            ctx.Response.StatusCode = 403;
            await ctx.Response.WriteAsJsonAsync(new { error = "Im Notfallzugang nicht erlaubt." });
            return;
        }
        if (!InSession(ctx)) { await next(ctx); return; }
        using (FileStore.CheckPlacing(Placing(ctx.RequestServices, ctx.User.FindFirstValue(ClaimTypes.NameIdentifier)))) await next(ctx);
    }

    public static void Map(WebApplication app)
    {
        var api = app.MapGroup("/api/emergency").RequireAuthorization();

        // Fuer das rote Abzeichen oben: offene Anfragen, bei denen ich widersprechen darf; dazu, ob dies eine Notfallsitzung ist
        api.MapGet("/badge", (HttpContext http, EmergencyStore store, EmergencyService svc) =>
        {
            var me = http.Space().User.Id;
            var session = http.User.FindFirstValue(SessionClaim) is { } rid && store.Request(rid) is { } r ? new { requester = svc.Name(r.Requester), owner = svc.Name(me) } : null;
            // [feature:emergrant]
            // Gewährte Zugänge auf meine Notfallpakete - eigenes rotes Abzeichen, damit ein heimlich gewährter Zugang auffällt
            var granted = session == null && Features.On(Features.EmergencyGrant)
                ? store.GrantedFor(me).Select(g => store.Package(g.Package) is { } p ? new
                {
                    g.Id, package = p.Id, packageName = p.Name, requesterName = svc.Name(g.Requester), since = g.Decided, p.Account, p.Disabled,
                } : null).Where(x => x != null).ToList()
                : null;
            return new { count = session != null ? 0 : store.ToDecide(me).Count, session, granted };
            // [feature:emergrant:else]
            // return new { count = session != null ? 0 : store.ToDecide(me).Count, session };
            // [/feature:emergrant]
        });

        api.MapGet("", (HttpContext http, EmergencyStore store, EmergencyService svc, FolderShareStore shares, EmergencyContent content) =>
        {
            var space = http.Space();
            var me = space.User.Id;
            var inSession = http.User.FindFirst(SessionClaim) != null;
            object Req(EmergencyRequest r) => new
            {
                r.Id, r.Requester, requesterName = svc.Name(r.Requester), r.State, r.Created, r.Due, r.Decided,
                decidedByName = r.DecidedBy == null ? null : svc.Name(r.DecidedBy),
            };
            var mine = store.OwnedBy(me).Select(content.Refresh).Select(p =>
            {
                var fromShares = p.Folders.SelectMany(f => shares.Of(me, f)?.Members ?? new List<string>()).ToHashSet();
                return new
                {
                    p.Id, p.Name, p.Account, p.Admin, p.WaitDays, p.Requesters, p.ExtraVetoers, p.NoVeto,
                    p.Disabled, // [feature:emergrant]
                    // Personen ohne Konto mit ihrem Link (nur hier, für den Besitzer)
                    // In einer Notfallsitzung nie die Links der Benutzer ohne Konto
                    contacts = p.Contacts.Select(c => new { c.Id, c.Name, c.Email, token = inSession ? null : store.TokenOf(c), c.UserId, c.PasswordSet }),
                    folders = p.Folders.Select(f => new { id = f, path = FileStore.ById(space.Db, f)?.Path }),
                    hasKey = p.PublicKey != null, p.HasText, p.TextChanged,
                    files = p.Files.Select(f => new { f.Id, f.Name, f.Path, f.Size, f.Copied, f.Missing }),
                    vetoers = store.Vetoers(p).Where(v => v != me).Select(v => new { id = v, name = svc.Name(v), fromShare = fromShares.Contains(v) }),
                    // Herausgenommene aus den Freigaben - zum Wieder-Hinzunehmen
                    shareMembers = fromShares.Select(v => new { id = v, name = svc.Name(v) }),
                    requests = store.RequestsOf(p.Id).Take(20).Select(Req),
                    log = store.LogOf(p.Id).Take(30).Select(l => new { l.At, who = l.Who == "dmoffice" ? "dmOffice" : svc.Name(l.Who), l.What }),
                };
            });
            var forMe = store.RequestableBy(me).Select(p => new
            {
                p.Id, p.Name, ownerName = svc.Name(p.Owner), p.WaitDays, content = svc.Content(p), parts = svc.ContentParts(p), p.Account,
                sealedContent = p.PublicKey != null && (p.HasText || p.Files.Count > 0), hasKey = p.PublicKey != null,
                request = store.RequestsOf(p.Id).Where(r => r.Requester == me).Select(Req).FirstOrDefault(),
            });
            var toDecide = store.ToDecide(me).Select(r => store.Package(r.Package) is { } p ? new
            {
                r.Id, packageName = p.Name, ownerName = svc.Name(p.Owner), own = p.Owner == me, requesterName = svc.Name(r.Requester), r.Due, content = svc.Content(p), parts = svc.ContentParts(p),
            } : null).Where(x => x != null);
            // Mailkonto: nur für Hinweise an Benutzer ohne Konto
            return new { mine, forMe, toDecide, canMail = EmergencyMail.CanSend(space), contactsAllowed = store.AccountsAllowed(me) };
        });

        // Verwaltung: ob Benutzer ohne Verwaltungsrecht Personen ohne Konto eintragen dürfen
        var admin = app.MapGroup("/api/admin/emergency").RequireAuthorization("admin");
        admin.MapGet("", (ServerConfig config) => Results.Ok(new { accounts = config.Current.EmergencyAccounts }));
        admin.MapPut("", (AdminBody body, ServerConfig config) =>
        {
            config.Update(c => c.EmergencyAccounts = body.Accounts);
            return Results.Ok(new { accounts = body.Accounts });
        });

        // [feature:emergrant]
        // Wie sich der Besitzer beim sofortigen Gewähren bestätigt: Passwort/Code/Anbieter - und welche Biometrie-Schlüssel er hat
        api.MapGet("/confirm", (HttpContext http, UserStore users, EmergencyStore store) =>
        {
            if (!Features.On(Features.EmergencyGrant) || users.ById(http.Space().User.Id) is not { } u) return Results.NotFound();
            if (http.User.FindFirst(SessionClaim) != null) return Results.Json(new { error = "Im Notfallzugang nicht erlaubt." }, statusCode: 403);
            return Results.Ok(new { mode = Auth.ConfirmMode(u), bioKeys = store.BioKeysOf(u.Id, u.Stamp).Select(k => new { k.Id, k.Device, k.Created }) });
        });

        // Biometrie-Schlüssel der App anmelden - nur mit Passwort (und Code), sonst könnte jeder am entsperrten Handy einen eigenen hinterlegen
        api.MapPost("/biokeys", (BioKeyBody body, HttpContext http, UserStore users, EmergencyStore store) =>
        {
            if (!Features.On(Features.EmergencyGrant) || users.ById(http.Space().User.Id) is not { } u) return Results.NotFound();
            if (Auth.Confirm(users, u, body.Password, body.Code, needCode: true, http) is { } refused) return refused;
            try
            {
                using var ec = System.Security.Cryptography.ECDsa.Create();
                ec.ImportSubjectPublicKeyInfo(Convert.FromBase64String(body.PublicKey), out _);
                if (ec.KeySize != 256) return Results.BadRequest(new { error = "Dieser Schlüssel wird nicht unterstützt." });
            }
            catch (Exception e) when (e is FormatException or System.Security.Cryptography.CryptographicException)
            { return Results.BadRequest(new { error = "Dieser Schlüssel wird nicht unterstützt." }); }
            var k = store.AddBioKey(u.Id, body.PublicKey, body.Device ?? "", u.Stamp);
            // Jede Registrierung fällt auf: Protokoll, Pukki (Push) und Mail an sich selbst
            SecurityNotice.Important(http.RequestServices, u.Id, $"Bestätigen mit dem Fingerabdruck für „Sofort gewähren“ im Notfallzugang eingerichtet ({k.Device})");
            return Results.Ok(new { k.Id });
        });

        api.MapDelete("/biokeys/{id}", (string id, HttpContext http, EmergencyStore store) =>
        {
            if (!Features.On(Features.EmergencyGrant)) return Results.NotFound();
            store.RemoveBioKey(http.Space().User.Id, id);
            SecurityNotice.Own(http.RequestServices, http.Space().User.Id, "Bestätigen mit dem Fingerabdruck für den Notfallzugang auf einem Gerät entfernt");
            return Results.Ok();
        });

        // Challenge für die Biometrie: die App signiert sie mit dem Schlüssel, den nur ein starker Fingerabdruck freigibt
        api.MapPost("/requests/{id}/challenge", (string id, HttpContext http, EmergencyStore store) =>
        {
            if (!Features.On(Features.EmergencyGrant)) return Results.NotFound();
            var me = http.Space().User.Id;
            if (store.Request(id) is not { State: EmergencyRequest.Open } r || store.Package(r.Package) is not { } pkg || pkg.Owner != me)
                return Results.NotFound(new { error = "Diese Anfrage ist nicht mehr offen." });
            if (pkg.Admin) return AdminInBrowser();
            var nonce = Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(24));
            Challenges[id + "|" + me] = (nonce, DateTime.UtcNow.AddMinutes(2));
            return Results.Ok(new { nonce, message = GrantMessage(id, nonce) });
        });

        // Sofort gewähren - nur der Besitzer, bestätigt mit Passwort (und Code) oder starker Biometrie der App
        api.MapPost("/requests/{id}/grant", (string id, GrantBody body, HttpContext http, UserStore users, EmergencyStore store, EmergencyService svc) =>
        {
            if (!Features.On(Features.EmergencyGrant) || users.ById(http.Space().User.Id) is not { } u) return Results.NotFound();
            if (store.Request(id) is not { State: EmergencyRequest.Open } open || store.Package(open.Package) is not { } pkg || pkg.Owner != u.Id)
                return Results.NotFound(new { error = "Diese Anfrage ist nicht mehr offen." });
            // Verwaltungsrechte weitergeben: nur im Browser mit Passwort (und Code), nie per Biometrie oder aus der App
            if (pkg.Admin && (body.KeyId != null || ViaDevice(http))) return AdminInBrowser();
            if (body.KeyId != null)
            {
                var nonce = TakeChallenge(id, u.Id);
                if (nonce == null || store.BioKey(u.Id, body.KeyId, u.Stamp) is not { } key || body.Signature == null || !VerifyBio(key.PublicKey, GrantMessage(id, nonce), body.Signature))
                    return Results.BadRequest(new { error = "Die Bestätigung mit dem Fingerabdruck ist fehlgeschlagen. Bitte versuche es erneut oder bestätige mit deinem Passwort.", bio = true });
            }
            else if (Auth.Confirm(users, u, body.Password, body.Code, needCode: true, http) is { } refused) return refused;
            EmergencyRequest r;
            try { r = store.GrantNow(id, u.Id); }
            catch (InvalidOperationException e) { return Results.Conflict(new { error = e.Message }); }
            svc.GrantedNow(store.Package(r.Package)!, r);
            return Results.Ok();
        });

        // Notfallpaket deaktivieren (auch am Handy, z. B. aus dem Abzeichen) oder wieder aktivieren (nur im Browser, wie alle Änderungen)
        api.MapPost("/packages/{id}/disabled", (string id, DisabledBody body, HttpContext http, EmergencyStore store, EmergencyService svc) =>
        {
            if (!Features.On(Features.EmergencyGrant) || Own(http, store, id) is not { } p) return Results.NotFound();
            if (!body.Disabled && ViaDevice(http)) return Results.Json(new { error = DeviceError }, statusCode: 403);
            foreach (var r in store.SetDisabled(p.Owner, id, body.Disabled)) svc.Ended(p, r);
            // Deaktivieren beendet auch gewährte Zugänge dieses Pakets - wie „Zugriff beenden“ bei jedem einzelnen
            if (body.Disabled)
                foreach (var g in store.GrantedOf(id))
                    try { svc.Revoked(p, store.Revoke(g.Id, p.Owner)); }
                    catch (InvalidOperationException) { /* gleichzeitig schon beendet */ }
            return Results.Ok();
        });
        // [/feature:emergrant]


        // Gewählte Ordner (Kennungen aus dem Ordnerbrowser): Pfad, ob teilbar, und mit wem schon geteilt (sie dürfen widersprechen).
        // Ohne ids: wie bisher alle eigenen Ordner bis drei Ebenen tief
        api.MapGet("/folders", (string? ids, HttpContext http, FolderShareStore shares) =>
        {
            var space = http.Space();
            var db = space.Db;
            var list = new List<object>();
            if (ids != null)
            {
                foreach (var id in ids.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(x => long.TryParse(x, out var n) ? n : 0).Where(n => n > 0).Distinct())
                    if (FileStore.ById(db, id) is { IsDir: true } f)
                        list.Add(new { id = f.FileId, path = f.Path, shareable = SharedFiles.Shareable(db, f), members = shares.Of(space.User.Id, f.FileId)?.Members ?? new List<string>() });
                return list;
            }
            void Walk(string path, int depth)
            {
                foreach (var f in FileStore.Children(db, path).Where(f => f.IsDir).OrderBy(f => f.Name, StringComparer.CurrentCultureIgnoreCase))
                {
                    if (!SharedFiles.Shareable(db, f)) continue;
                    // Mitglieder der Freigabe: sie duerfen spaeter widersprechen
                    list.Add(new { id = f.FileId, path = f.Path, members = shares.Of(space.User.Id, f.FileId)?.Members ?? new List<string>() });
                    if (depth < 3) Walk(f.Path, depth + 1);
                }
            }
            Walk("", 1);
            return list;
        });

        api.MapPut("/packages", (PackageBody body, HttpContext http, EmergencyStore store, EmergencyService svc) =>
        {
            if (ViaDevice(http)) return Results.Json(new { error = DeviceError }, statusCode: 403);
            var space = http.Space();
            // Nur Rechte bis zur eigenen Ebene (Admin-Rechte nur, wer selbst Administrator ist)
            if (!EmergencyStore.MayGrant(space.User, body.Admin))
                return Results.Json(new { error = "Im Notfallpaket lassen sich nur Rechte bis zur eigenen Ebene weitergeben." }, statusCode: 403);
            var folders = (body.Folders ?? new()).Distinct().ToList();
            foreach (var f in folders)
                if (FileStore.ById(space.Db, f) is not { } dir || !SharedFiles.Shareable(space.Db, dir))
                    return Results.BadRequest(new { error = "Diesen Ordner gibt es nicht oder er lässt sich nicht teilen." });
            var before = body.Id is { Length: > 0 } bid ? store.Package(bid) : null;
            var contacts = body.Contacts ?? new();
            var p = store.Save(space.User.Id, new EmergencyPackage
            {
                Id = body.Id ?? "", Name = body.Name, Folders = folders, Account = body.Account, Admin = body.Admin,
                Requesters = body.Requesters ?? new(), ExtraVetoers = body.ExtraVetoers ?? new(), NoVeto = body.NoVeto ?? new(), WaitDays = body.WaitDays,
                Contacts = contacts.Select(c => new EmergencyContact { Id = c.Id ?? "", Name = c.Name ?? "", Email = c.Email ?? "" }).ToList(),
                LinkBase = PublicAddress.Base(http),
                // Nur für die Prüfung „etwas freigegeben“: Text und Dateien haben eigene Wege
                HasText = body.Content || before?.HasText == true, Files = before?.Files ?? new(),
            }, out var revoked);
            // Wer aus dem Paket genommen wurde und schon Zugriff hatte, erfährt, dass er beendet ist. Eine Person ohne Konto steht jetzt
            // nicht mehr im Paket: ihre Mailadresse kommt aus dem Stand davor
            foreach (var r in revoked)
                svc.Revoked(p, r, before?.Contacts.FirstOrDefault(c => c.UserId == r.Requester && p.Contacts.All(k => k.Id != c.Id)));
            return Results.Ok(new { p.Id });
        });

        api.MapDelete("/packages/{id}", (string id, HttpContext http, EmergencyStore store, EmergencyService svc, EmergencyContent content) =>
        {
            if (ViaDevice(http)) return Results.Json(new { error = DeviceError }, statusCode: 403);
            var me = http.Space().User.Id;
            var p = store.Package(id);
            var granted = p == null ? new List<EmergencyRequest>() : store.RequestsOf(id).Where(r => r.State == EmergencyRequest.Granted).ToList();
            store.Delete(me, id);
            content.Forget(id);
            foreach (var r in granted) if (store.Request(r.Id) is { } done) svc.Revoked(p!, done);
            return Results.Ok();
        });

        // ---------------- Notfallcode, Notfalltext, Referenzkopien (Besitzer) ----------------

        // Schlüssel anlegen: Paketschlüssel und Notfallcode in den Tresor (offen); der Code geht an die Seite zum Ausdrucken
        api.MapPost("/packages/{id}/keys", (string id, HttpContext http, EmergencyContent content) =>
        {
            if (ViaDevice(http)) return Results.Json(new { error = DeviceError }, statusCode: 403);
            var code = content.CreateKeys(Tresor.Db(http), http.Space().User.Id, id);
            return Results.Ok(new { code });
        });
        // Notfallcode noch einmal zeigen (zum Ausdrucken) - nur aus dem offenen Tresor
        api.MapGet("/packages/{id}/code", (string id, HttpContext http, EmergencyStore store) =>
        {
            if (Own(http, store, id) is not { } p) return Results.NotFound(new { error = "Notfallpaket nicht gefunden." });
            var k = EmergencyContent.OwnerKeyOf(Tresor.Db(http), p.Id);
            return k == null ? Results.NotFound(new { error = "Für dieses Paket ist im Tresor kein Notfallcode hinterlegt." }) : Results.Ok(new { code = EmergencyVault.Format(k.Code) });
        });
        api.MapGet("/packages/{id}/text", (string id, HttpContext http, EmergencyStore store, EmergencyContent content) =>
        {
            if (Own(http, store, id) is not { } p) return Results.NotFound(new { error = "Notfallpaket nicht gefunden." });
            if (!p.HasText) return Results.Ok(new { html = "" });
            return Results.Ok(new { html = content.ReadText(p, content.PrivateForOwner(Tresor.Db(http), p)) });
        });
        api.MapPut("/packages/{id}/text", (string id, TextBody body, HttpContext http, EmergencyStore store, EmergencyContent content) =>
        {
            if (ViaDevice(http)) return Results.Json(new { error = DeviceError }, statusCode: 403);
            if (Own(http, store, id) is not { } p) return Results.NotFound(new { error = "Notfallpaket nicht gefunden." });
            content.WriteText(p.Owner, p, body.Html);
            return Results.Ok();
        });
        api.MapPost("/packages/{id}/files", (string id, FilesBody body, HttpContext http, EmergencyContent content) =>
        {
            if (ViaDevice(http)) return Results.Json(new { error = DeviceError }, statusCode: 403);
            var me = http.Space().User.Id;
            var failed = new List<string>();
            foreach (var f in body.Ids.Distinct())
                try { content.AddFile(me, id, f); }
                catch (Exception e) when (e is ArgumentException or InvalidOperationException or KeyNotFoundException or IOException) { failed.Add(e.Message); }
            return Results.Ok(new { failed });
        });
        api.MapDelete("/packages/{id}/files/{file}", (string id, string file, HttpContext http, EmergencyContent content) =>
        {
            if (ViaDevice(http)) return Results.Json(new { error = DeviceError }, statusCode: 403);
            content.RemoveFile(http.Space().User.Id, id, file);
            return Results.Ok();
        });

        // ---------------- Nach der Freigabe (Vertrauensperson) ----------------

        // Notfalltext und Dateiliste: Frist abgelaufen (gewährt) und der Notfallcode stimmt
        api.MapPost("/packages/{id}/open", (string id, CodeBody body, HttpContext http, EmergencyStore store, EmergencyContent content) =>
        {
            var me = http.Space().User.Id;
            if (Granted(store, id, me) is not { } p) return Results.NotFound(new { error = "Kein gewährter Notfallzugang." });
            if (Unlock(p, me, body.Code, store, http) is not { } key) return WrongCode(p.Id, me, http);
            p = content.Refresh(p);
            return Results.Ok(new
            {
                html = content.ReadText(p, key),
                files = p.Files.Select(f => new { f.Id, f.Name, f.Size, f.Copied, f.Missing }),
            });
        });
        // Datei herunterladen - der Code steht im Kopf der Anfrage, nicht in der Adresse
        api.MapGet("/packages/{id}/files/{file}", (string id, string file, HttpContext http, EmergencyStore store, EmergencyContent content) =>
        {
            var me = http.Space().User.Id;
            if (Granted(store, id, me) is not { } p) return Results.NotFound(new { error = "Kein gewährter Notfallzugang." });
            if (Unlock(p, me, http.Request.Headers["X-Notfallcode"].ToString(), store, http) is not { } key) return WrongCode(p.Id, me, http);
            var f = p.Files.FirstOrDefault(x => x.Id == file);
            if (f == null) return Results.NotFound(new { error = "Diese Datei gibt es im Paket nicht." });
            store.Logged(p.Id, null, me, $"Datei „{f.Name}“ heruntergeladen");
            return Results.File(content.ReadFile(p, file, key), DavServer.Mime(f.Name), f.Name);
        });

        // Seite fuer den Link: was es ist, ob ich anfragen darf, wie es steht
        api.MapGet("/packages/{id}", (string id, HttpContext http, EmergencyStore store, EmergencyService svc) =>
        {
            var me = http.Space().User.Id;
            if (store.Package(id) is not { } p || !p.Requesters.Contains(me)) return Results.NotFound(new { error = "Diesen Notfallzugang gibt es nicht oder er ist nicht für dich." });
            var r = store.RequestsOf(id).FirstOrDefault(x => x.Requester == me);
            return Results.Ok(new
            {
                p.Id, p.Name, ownerName = svc.Name(p.Owner), p.WaitDays, content = svc.Content(p), parts = svc.ContentParts(p), p.Account, hasKey = p.PublicKey != null,
                request = r == null ? null : new { r.Id, r.State, r.Created, r.Due, r.Decided, decidedByName = r.DecidedBy == null ? null : svc.Name(r.DecidedBy) },
            });
        });

        // Anfordern nur mit dem Notfallcode - wie über den Link für Benutzer ohne Konto
        api.MapPost("/packages/{id}/request", (string id, CodeBody body, HttpContext http, EmergencyStore store, EmergencyService svc) =>
        {
            var me = http.Space().User.Id;
            if (store.Package(id) is not { } p || !EmergencyStore.MayAsk(p, me)) return Results.NotFound(new { error = "Diesen Notfallzugang gibt es nicht oder er ist nicht für dich." });
            if (p.PublicKey == null) return Results.BadRequest(new { error = NoCodeText(svc.Name(p.Owner)) });
            if (Unlock(p, me, body.Code, store, http) == null) return WrongCode(p.Id, me, http);
            var r = store.Ask(id, me);
            svc.Asked(store.Package(id)!, r);
            return Results.Ok(new { r.Id, r.Due });
        });

        api.MapPost("/requests/{id}/deny", (string id, HttpContext http, EmergencyStore store, EmergencyService svc) =>
        {
            var r = store.Deny(id, http.Space().User.Id);
            svc.Denied(store.Package(r.Package)!, r);
            return Results.Ok();
        });

        api.MapPost("/requests/{id}/withdraw", (string id, HttpContext http, EmergencyStore store, EmergencyService svc) =>
        {
            store.Withdraw(id, http.Space().User.Id);
            svc.ClearSettled(); // [feature:emergrant]
            return Results.Ok();
        });

        api.MapPost("/requests/{id}/revoke", (string id, HttpContext http, EmergencyStore store, EmergencyService svc) =>
        {
            var before = store.Request(id);
            var r = store.Revoke(id, http.Space().User.Id);
            var p = store.Package(r.Package)!;
            if (before?.State == EmergencyRequest.Open) svc.Denied(p, r); else svc.Revoked(p, r);
            return Results.Ok();
        });

        // Gewaehrter Zugang zum ganzen Konto: diese Sitzung wird zur Sitzung im Konto des Besitzers (Sicherheit bleibt gesperrt).
        // Unter /api/auth: setzt ein Cookie - laeuft darum nie durch den Umschlag, und Geraete duerfen es nicht
        app.MapPost("/api/auth/emergency/{id}", async (string id, HttpContext http, EmergencyStore store, EmergencyService svc, UserStore users) =>
        {
            var me = http.Space().User.Id;
            if (store.Request(id) is not { State: EmergencyRequest.Granted } r || r.Requester != me
                || store.Package(r.Package) is not { Account: true } p || users.ById(p.Owner) is not { LockedOut: false } owner)
                return Results.NotFound(new { error = "Kein gewährter Zugang zu diesem Konto." });
            var principal = AsEmergency(Auth.Principal(owner, CookieAuthenticationDefaults.AuthenticationScheme), r.Id);
            await http.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, principal,
                new AuthenticationProperties { IsPersistent = false, ExpiresUtc = DateTimeOffset.UtcNow.AddHours(12) });
            store.Logged(p.Id, r.Id, me, "Konto geöffnet");
            svc.Entered(p, r);
            return Results.Ok();
        }).RequireAuthorization();
    }
}
