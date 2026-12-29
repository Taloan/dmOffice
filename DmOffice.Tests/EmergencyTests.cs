using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Emergency;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>
/// Notfallzugang: anfragen, ein Widerspruch genuegt, Herausgenommene zaehlen nicht mehr, nach der Frist gewaehrt, zuruecknehmen,
/// Verwaltung, und was eine Notfallsitzung nicht darf.
/// </summary>
[Collection("server")]
public class EmergencyTests : IClassFixture<SharedCalendarFixture>
{
    private readonly SharedCalendarFixture _fx;
    public EmergencyTests(SharedCalendarFixture fx) => _fx = fx;

    private string Id(string login) => _fx.Users[login].Id;
    private T Get<T>() where T : notnull => _fx.Factory.Services.GetRequiredService<T>();
    private static async Task<JsonElement> Json(HttpResponseMessage r) => await r.Content.ReadFromJsonAsync<JsonElement>();

    /// <summary>Notfallcode für ein Paket anlegen (Tresor der Besitzerin in einem Wegwerf-Ordner).</summary>
    private string Keys(string owner, string package)
    {
        var dir = Directory.CreateTempSubdirectory("tresor-").FullName;
        using var tresor = new TresorDb(Path.Combine(dir, "t.db"), System.Security.Cryptography.RandomNumberGenerator.GetBytes(32), Path.Combine(dir, "blobs"));
        return Get<EmergencyContent>().CreateKeys(tresor, owner, package);
    }

    private async Task<long> Folder(string login, string path)
    {
        Assert.Equal(HttpStatusCode.OK, (await _fx.As(login).PostAsJsonAsync("/api/files/mkdir", new { path })).StatusCode);
        return FileStore.Get(Get<Spaces>().Get(Id(login)).Db, path)!.FileId;
    }

    [Fact]
    public async Task Anfrage_Widerspruch_Frist_und_Zuruecknehmen()
    {
        var path = "Verträge-" + Guid.NewGuid().ToString("N")[..6];
        var folder = await Folder("anna", path);
        // Mit Ben ist der Ordner schon geteilt - er darf darum widersprechen
        Assert.Equal(HttpStatusCode.OK, (await _fx.As("anna").PutAsJsonAsync("/api/files/shares", new { path, members = new[] { Id("ben") }, readOnly = Array.Empty<string>() })).StatusCode);

        // Einrichten nur im Browser - ein Handy (App-Passwort) darf das nicht
        Assert.Equal(HttpStatusCode.Forbidden, (await _fx.As("anna").PutAsJsonAsync("/api/emergency/packages", new
        {
            name = "Familie", folders = new[] { folder }, requesters = new[] { Id("cleo") }, waitDays = 3,
        })).StatusCode);
        var store = Get<EmergencyStore>();
        var pkg = store.Save(Id("anna"), new EmergencyPackage { Name = "Familie", Folders = [folder], Requesters = [Id("cleo")], WaitDays = 3 }).Id;

        // Nur wer anfragen darf, sieht das Paket
        Assert.Equal(HttpStatusCode.NotFound, (await _fx.As("dora").GetAsync($"/api/emergency/packages/{pkg}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await _fx.As("cleo").GetAsync($"/api/emergency/packages/{pkg}")).StatusCode);

        // Ohne Notfallcode lässt sich das Paket nicht anfordern
        Assert.Equal(HttpStatusCode.BadRequest, (await _fx.As("cleo").PostAsJsonAsync($"/api/emergency/packages/{pkg}/request", new { code = "" })).StatusCode);
        var code = Keys(Id("anna"), pkg);
        // Falscher Notfallcode: abgelehnt, keine Anfrage
        Assert.Equal(HttpStatusCode.Forbidden, (await _fx.As("cleo").PostAsJsonAsync($"/api/emergency/packages/{pkg}/request", new { code = "AAAA-AAAA-AAAA-AAAA-AAAA" })).StatusCode);
        Assert.Empty(store.RequestsOf(pkg));
        // Dora darf nicht, auch nicht mit dem richtigen Code
        Assert.Equal(HttpStatusCode.NotFound, (await _fx.As("dora").PostAsJsonAsync($"/api/emergency/packages/{pkg}/request", new { code })).StatusCode);

        // Cleo fragt an: Anna und Ben sehen das rote Abzeichen, Dora nicht
        var ask = await _fx.As("cleo").PostAsJsonAsync($"/api/emergency/packages/{pkg}/request", new { code = code.ToLowerInvariant().Replace("-", " ") });
        Assert.Equal(HttpStatusCode.OK, ask.StatusCode);
        var req = (await Json(ask)).GetProperty("id").GetString()!;
        foreach (var (who, n) in new[] { ("anna", 1), ("ben", 1), ("dora", 0), ("cleo", 0) })
            Assert.Equal(n, (await Json(await _fx.As(who).GetAsync("/api/emergency/badge"))).GetProperty("count").GetInt32());
        // Nicht zweimal, und Cleo kann nicht gegen sich selbst widersprechen
        Assert.Equal(HttpStatusCode.BadRequest, (await _fx.As("cleo").PostAsJsonAsync($"/api/emergency/packages/{pkg}/request", new { code })).StatusCode);
        Assert.NotEqual(HttpStatusCode.OK, (await _fx.As("cleo").PostAsync($"/api/emergency/requests/{req}/deny", null)).StatusCode);

        // Ben: „Kein Notfall“ - ein Widerspruch genuegt; Cleo darf nicht gleich wieder
        Assert.Equal(HttpStatusCode.OK, (await _fx.As("ben").PostAsync($"/api/emergency/requests/{req}/deny", null)).StatusCode);
        Assert.Equal(EmergencyRequest.Denied, store.Request(req)!.State);
        Assert.Equal(HttpStatusCode.BadRequest, (await _fx.As("cleo").PostAsJsonAsync($"/api/emergency/packages/{pkg}/request", new { code })).StatusCode);

        // Anna nimmt Ben das Widerspruchsrecht: sein Widerspruch zaehlt nicht mehr, die Frist laeuft weiter
        store.Save(Id("anna"), new EmergencyPackage { Id = pkg, Name = "Familie", Folders = [folder], Requesters = [Id("cleo")], NoVeto = [Id("ben")], WaitDays = 3 });
        Assert.Equal(EmergencyRequest.Open, store.Request(req)!.State);
        Assert.Equal(0, (await Json(await _fx.As("ben").GetAsync("/api/emergency/badge"))).GetProperty("count").GetInt32());

        // Vor der Frist nichts, danach genau der Ordner zum Lesen
        var svc = Get<EmergencyService>();
        svc.Tick(DateTime.UtcNow.AddDays(1));
        Assert.Equal(EmergencyRequest.Open, store.Request(req)!.State);
        svc.Tick(DateTime.UtcNow.AddDays(4));
        Assert.Equal(EmergencyRequest.Granted, store.Request(req)!.State);
        var share = Get<FolderShareStore>().Of(Id("anna"), folder)!;
        Assert.Contains(Id("cleo"), share.Members);
        Assert.Contains(Id("cleo"), share.ReadOnly);
        Assert.Contains(Id("ben"), share.Members);

        // Zuruecknehmen: nur was der Notfall hinzugefuegt hat - Ben bleibt
        Assert.Equal(HttpStatusCode.OK, (await _fx.As("anna").PostAsync($"/api/emergency/requests/{req}/revoke", null)).StatusCode);
        share = Get<FolderShareStore>().Of(Id("anna"), folder)!;
        Assert.DoesNotContain(Id("cleo"), share.Members);
        Assert.Contains(Id("ben"), share.Members);
        Assert.Equal(EmergencyRequest.Revoked, store.Request(req)!.State);

        store.Delete(Id("anna"), pkg);
        Assert.Null(store.Package(pkg));
    }

    [Fact]
    public async Task Person_ohne_Konto_fragt_ueber_ihren_Link_an_und_bekommt_nach_der_Frist_ein_Konto()
    {
        var path = "Ordner-" + Guid.NewGuid().ToString("N")[..6];
        var folder = await Folder("anna", path);
        var mails = new List<(string To, string Subject, string Text)>();
        EmergencyMail.Capture = (to, subject, text) => { lock (mails) mails.Add((to, subject, text)); };
        var store = Get<EmergencyStore>();
        var pkg = store.Save(Id("anna"), new EmergencyPackage
        {
            Name = "Ohne Konto", Folders = [folder], WaitDays = 2, LinkBase = "https://office.example",
            Contacts = [new EmergencyContact { Name = "Erika Muster", Email = "Erika.Muster@example.org" }],
        });
        try
        {
            var contact = Assert.Single(pkg.Contacts);
            Assert.Equal("erika.muster@example.org", contact.Email);
            var token = store.TokenOf(contact);
            var anon = _fx.Factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
            FormUrlEncodedContent Form(params (string, string)[] f) => new(f.Select(x => new KeyValuePair<string, string>(x.Item1, x.Item2)));

            // Falscher Link: nichts; richtiger: Seite ohne Anmeldung
            Assert.Equal(HttpStatusCode.NotFound, (await anon.GetAsync("/n/" + new string('x', 43))).StatusCode);
            var page = await anon.GetAsync("/n/" + token);
            Assert.Equal(HttpStatusCode.OK, page.StatusCode);
            Assert.Contains("Erika Muster", await page.Content.ReadAsStringAsync());

            // Ohne Notfallcode im Paket: kein Formular, Anfordern abgelehnt
            Assert.DoesNotContain("name=\"code\"", await page.Content.ReadAsStringAsync());
            Assert.Equal(HttpStatusCode.BadRequest, (await anon.PostAsync($"/n/{token}/request", Form(("code", "x")))).StatusCode);
            var code = Keys(Id("anna"), pkg.Id);
            Assert.Contains("name=\"code\"", await (await anon.GetAsync("/n/" + token)).Content.ReadAsStringAsync());

            // Anfordern nur mit dem Notfallcode - keine Mail dafür
            Assert.Equal(HttpStatusCode.Forbidden, (await anon.PostAsync($"/n/{token}/request", Form(("code", "AAAA-AAAA-AAAA-AAAA-AAAA")))).StatusCode);
            Assert.Empty(store.RequestsOf(pkg.Id));
            Assert.Empty(mails);
            Assert.Equal(HttpStatusCode.Redirect, (await anon.PostAsync($"/n/{token}/request", Form(("code", code)))).StatusCode);
            var req = Assert.Single(store.RequestsOf(pkg.Id));
            Assert.Equal(EmergencyStore.ContactPrefix + contact.Id, req.Requester);
            Assert.Equal(EmergencyRequest.Open, req.State);
            // Anna darf widersprechen und sieht die Anfrage
            Assert.Contains(store.ToDecide(Id("anna")), r => r.Id == req.Id);
            Assert.Contains("Erika Muster", Get<EmergencyService>().Name(req.Requester));
            // Nicht zweimal
            Assert.Equal(HttpStatusCode.BadRequest, (await anon.PostAsync($"/n/{token}/request", Form(("code", code)))).StatusCode);

            // Vor der Frist kein Konto; danach Konto, Ordner zum Lesen und Mail mit Anmeldename
            var svc = Get<EmergencyService>();
            svc.Tick(DateTime.UtcNow.AddDays(1));
            Assert.Null(store.Package(pkg.Id)!.Contacts[0].UserId);
            svc.Tick(DateTime.UtcNow.AddDays(3));
            var granted = store.Request(req.Id)!;
            Assert.Equal(EmergencyRequest.Granted, granted.State);
            var userId = store.Package(pkg.Id)!.Contacts[0].UserId!;
            Assert.Equal(userId, granted.Requester);
            Assert.Contains(userId, store.Package(pkg.Id)!.Requesters);
            var user = Get<UserStore>().ById(userId)!;
            Assert.Equal("erika.muster", user.Login);
            Assert.Equal("Erika Muster", user.DisplayName);
            Assert.Contains(userId, Get<FolderShareStore>().Of(Id("anna"), folder)!.ReadOnly);
            for (var i = 0; i < 50 && !mails.Any(m => m.Text.Contains("erika.muster")); i++) await Task.Delay(100);
            Assert.Contains(mails, m => m.Text.Contains("Anmeldename: erika.muster") && m.Text.Contains("/n/" + token));

            // Passwort über den Link: wieder mit dem Notfallcode, nur einmal
            Assert.Equal(HttpStatusCode.Forbidden, (await anon.PostAsync($"/n/{token}/password", Form(("code", "AAAA-AAAA-AAAA-AAAA-AAAA"), ("password", "Notfall-2026!"), ("password2", "Notfall-2026!")))).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await anon.PostAsync($"/n/{token}/password", Form(("code", code), ("password", "Notfall-2026!"), ("password2", "anders-2026!")))).StatusCode);
            Assert.Equal(HttpStatusCode.Redirect, (await anon.PostAsync($"/n/{token}/password", Form(("code", code), ("password", "Notfall-2026!"), ("password2", "Notfall-2026!")))).StatusCode);
            Assert.True(Passwords.Verify("Notfall-2026!", Get<UserStore>().ById(userId)!.PasswordHash));
            Assert.True(store.Package(pkg.Id)!.Contacts[0].PasswordSet);
            Assert.Throws<InvalidOperationException>(() => store.SetPassword(pkg.Id, contact.Id, "Nochmal-2026!"));
            Assert.Contains("erika.muster", await (await anon.GetAsync("/n/" + token)).Content.ReadAsStringAsync());

            // Zurücknehmen: Ordner weg, das angelegte Konto bleibt gesperrt
            Assert.True(store.Request(req.Id)!.CreatedAccount);
            store.Revoke(req.Id, Id("anna"));
            Assert.DoesNotContain(userId, Get<FolderShareStore>().Of(Id("anna"), folder)?.Members ?? []);
            Assert.True(Get<UserStore>().ById(userId)!.Locked);
            Get<UserStore>().Delete(userId);
            store.Forget(userId);
        }
        finally
        {
            EmergencyMail.Capture = null;
            store.Delete(Id("anna"), pkg.Id);
        }
    }

    [Fact]
    public void Benutzer_ohne_Konto_nur_mit_Freigabe_der_Verwaltung()
    {
        var store = Get<EmergencyStore>();
        var config = Get<ServerConfig>();
        var before = config.Current.EmergencyAccounts;
        EmergencyPackage? p = null;
        try
        {
            config.Update(c => c.EmergencyAccounts = false);
            // Ben ist kein Administrator: ohne Freigabe kein Benutzer ohne Konto
            Assert.False(store.AccountsAllowed(Id("ben")));
            Assert.True(store.AccountsAllowed(Id("anna")));
            Assert.Throws<ArgumentException>(() => store.Save(Id("ben"), new EmergencyPackage { Name = "Ben", Account = true, WaitDays = 1, Contacts = [new EmergencyContact { Name = "Ohne" }] }));

            config.Update(c => c.EmergencyAccounts = true);
            p = store.Save(Id("ben"), new EmergencyPackage { Name = "Ben", Account = true, WaitDays = 1, Contacts = [new EmergencyContact { Name = "Ohne" }] });
            var c = p.Contacts[0];

            // Freigabe entzogen: Bearbeiten behält den Eintrag, Anfordern geht nicht mehr
            config.Update(x => x.EmergencyAccounts = false);
            p = store.Save(Id("ben"), new EmergencyPackage { Id = p.Id, Name = "Ben 2", Account = true, WaitDays = 1, Contacts = [new EmergencyContact { Id = c.Id, Name = "Ohne" }] });
            Assert.Throws<InvalidOperationException>(() => store.Ask(p.Id, EmergencyStore.ContactPrefix + c.Id));

            // Während der Frist entzogen: kein Konto, die Anfrage endet
            config.Update(x => x.EmergencyAccounts = true);
            var r = store.Ask(p.Id, EmergencyStore.ContactPrefix + c.Id);
            config.Update(x => x.EmergencyAccounts = false);
            Assert.Equal(EmergencyRequest.Denied, store.Grant(r.Id).State);
            Assert.Null(store.Package(p.Id)!.Contacts[0].UserId);
            Assert.Throws<InvalidOperationException>(() => store.SetPassword(p.Id, c.Id, "Notfall-2026!"));
        }
        finally
        {
            config.Update(x => x.EmergencyAccounts = before);
            if (p != null) store.Delete(Id("ben"), p.Id);
        }
    }

    [Fact]
    public void Person_ohne_Konto_entfernt_beendet_ihre_offene_Anfrage_neue_Adresse_nicht()
    {
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage
        {
            Name = "Adresse", Account = true, WaitDays = 5, Contacts = [new EmergencyContact { Name = "Max", Email = "max@example.org" }],
        });
        var c = p.Contacts[0];
        var r = store.Ask(p.Id, EmergencyStore.ContactPrefix + c.Id);
        // Name ändern: Anfrage läuft weiter, Link bleibt
        p = store.Save(Id("anna"), new EmergencyPackage { Id = p.Id, Name = "Adresse", Account = true, WaitDays = 5, Contacts = [new EmergencyContact { Id = c.Id, Name = "Max M.", Email = "max@example.org" }] });
        Assert.Equal(EmergencyRequest.Open, store.Request(r.Id)!.State);
        Assert.Equal(c.TokenHash, p.Contacts[0].TokenHash);
        // Neue oder keine Adresse: die Anfrage läuft weiter (angefordert wird mit dem Notfallcode, die Mail ist nur ein Hinweis)
        store.Save(Id("anna"), new EmergencyPackage { Id = p.Id, Name = "Adresse", Account = true, WaitDays = 5, Contacts = [new EmergencyContact { Id = c.Id, Name = "Max M.", Email = "" }] });
        Assert.Equal(EmergencyRequest.Open, store.Request(r.Id)!.State);
        // Entfernt: die Anfrage endet
        store.Save(Id("anna"), new EmergencyPackage { Id = p.Id, Name = "Adresse", Account = true, WaitDays = 5, Requesters = [Id("cleo")] });
        Assert.Equal(EmergencyRequest.Withdrawn, store.Request(r.Id)!.State);
        // Ungültige Adresse oder niemand, der anfragen darf: abgelehnt
        Assert.Throws<ArgumentException>(() => store.Save(Id("anna"), new EmergencyPackage { Name = "X", Account = true, Contacts = [new EmergencyContact { Name = "Y", Email = "kein-at" }] }));
        Assert.Throws<ArgumentException>(() => store.Save(Id("anna"), new EmergencyPackage { Name = "X", Account = true }));
        store.Delete(Id("anna"), p.Id);
    }

    [Fact]
    public async Task Rechte_nur_bis_zur_eigenen_Ebene()
    {
        // Ben ist kein Administrator: Admin-Rechte kann er auch über ein Notfallpaket nicht weitergeben
        var res = await _fx.As("ben").PutAsJsonAsync("/api/emergency/packages", new { name = "Hinterhalt", admin = true, requesters = new[] { Id("dora") }, waitDays = 1 });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.False(EmergencyStore.MayGrant(Get<UserStore>().ById(Id("ben"))!, true));
        Assert.True(EmergencyStore.MayGrant(Get<UserStore>().ById(Id("ben"))!, false));
        Assert.True(EmergencyStore.MayGrant(Get<UserStore>().ById(Id("anna"))!, true));
        // Paket von früher (Besitzer inzwischen kein Admin): beim Gewähren keine Admin-Rechte
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("ben"), new EmergencyPackage { Name = "Alt", Admin = true, Requesters = [Id("dora")], WaitDays = 1 });
        store.Ask(p.Id, Id("dora"));
        Get<EmergencyService>().Tick(DateTime.UtcNow.AddDays(2));
        Assert.False(Get<UserStore>().ById(Id("dora"))!.IsAdmin);
        store.Delete(Id("ben"), p.Id);
    }

    [Fact]
    public void Verwaltung_und_Konto_nur_solange_gewaehrt()
    {
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Partner", Account = true, Admin = true, Requesters = [Id("dora")], WaitDays = 1 });
        var r = store.Ask(p.Id, Id("dora"));
        Assert.False(store.MayEnter(r.Id, Id("anna")));
        Get<EmergencyService>().Tick(DateTime.UtcNow.AddDays(2));
        Assert.True(Get<UserStore>().ById(Id("dora"))!.IsAdmin);
        Assert.True(store.MayEnter(r.Id, Id("anna")));
        Assert.False(store.MayEnter(r.Id, Id("ben")));   // nur im Konto des Besitzers

        store.Revoke(r.Id, Id("anna"));
        Assert.False(Get<UserStore>().ById(Id("dora"))!.IsAdmin);
        Assert.False(store.MayEnter(r.Id, Id("anna")));
        store.Delete(Id("anna"), p.Id);
    }

    [Fact]
    public void Kein_Notfall_per_Knopf_im_Chat()
    {
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Knopf", Admin = true, Requesters = [Id("dora")], WaitDays = 5 });
        var r = store.Ask(p.Id, Id("dora"));
        Assert.Contains("Danke", EmergencyService.DenyFromChat(_fx.Factory.Services, Id("anna"), r.Id));
        Assert.Equal(EmergencyRequest.Denied, store.Request(r.Id)!.State);
        Assert.Contains("schon entschieden", EmergencyService.DenyFromChat(_fx.Factory.Services, Id("anna"), r.Id));
        store.Delete(Id("anna"), p.Id);
    }

    /// <summary>Pukkis Nachrichten zum Notfallzugang in der Sprache der Oberfläche des Empfängers.</summary>
    [Fact]
    public void Nachrichten_in_der_Sprache_des_Empfaengers()
    {
        var store = Get<EmergencyStore>();
        var annaDb = Get<Spaces>().Get(Id("anna")).Db;
        var before = annaDb.Get("ui.prefs");
        annaDb.Set("ui.prefs", "{\"language\":\"en\"}");
        try
        {
            var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Sprache", Account = true, Requesters = [Id("dora")], WaitDays = 5 });
            var r = store.Ask(p.Id, Id("dora"));
            Get<EmergencyService>().Asked(p, r);
            var chat = Get<DmOffice.Chat.ChatStore>();
            List<string> Texts(string login) => DmOffice.Chat.Pukki.RoomOf(chat, Id(login)) is { } room
                ? chat.Messages(Id(login), room, limit: 50).Select(m => m.Text ?? "").ToList() : new();
            Assert.Contains(Texts("anna"), t => t.Contains("has requested your emergency access “Sprache”") && t.Contains("the whole account"));
            Assert.Contains(Texts("dora"), t => t.Contains("Deine Anfrage für den Notfallzugang „Sprache“"));
            Assert.Contains("Thank you", EmergencyService.DenyFromChat(_fx.Factory.Services, Id("anna"), r.Id));
            Assert.Contains(Texts("dora"), t => t.Contains("Alles gut, es gibt keinen Notfall") && t.Contains("„Sprache“"));
            store.Delete(Id("anna"), p.Id);
        }
        finally { if (before != null) annaDb.Set("ui.prefs", before); else annaDb.Set("ui.prefs", "{}"); }
    }

    private async Task<HttpClient> Browser(string login)
    {
        var b = _fx.Factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = true });
        (await b.PostAsJsonAsync("/api/auth/login", new { login, password = "geheim-123456" })).EnsureSuccessStatusCode();
        return b;
    }

    [Fact]
    public async Task Konto_eines_Admins_nur_mit_Rolle_user()
    {
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Konto", Account = true, Requesters = [Id("ben")], WaitDays = 1, Contacts = [new EmergencyContact { Name = "Ohne Konto" }] });
        var r = store.Ask(p.Id, Id("ben"));
        Get<EmergencyService>().Tick(DateTime.UtcNow.AddDays(2));
        try
        {
            var b = await Browser("ben");
            Assert.Equal(HttpStatusCode.OK, (await b.PostAsync($"/api/auth/emergency/{r.Id}", null)).StatusCode);
            // Im Konto von Anna, aber ohne Verwaltung - auch bei den folgenden Anfragen (Rolle wird je Anfrage geprüft)
            for (var i = 0; i < 2; i++)
            {
                Assert.Equal(HttpStatusCode.Forbidden, (await b.GetAsync("/api/chat/admin/rights")).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsJsonAsync("/api/tickets", new { method = "GET", url = "/api/files" })).StatusCode);
            }
            Assert.Equal(HttpStatusCode.OK, (await b.GetAsync("/api/auth/state")).StatusCode);
            // Die Links der Benutzer ohne Konto bleiben in der Notfallsitzung verborgen
            var mine = (await Json(await b.GetAsync("/api/emergency"))).GetProperty("mine");
            Assert.All(mine.EnumerateArray().SelectMany(x => x.GetProperty("contacts").EnumerateArray()), c => Assert.Equal(JsonValueKind.Null, c.GetProperty("token").ValueKind));
            Assert.Contains(mine.EnumerateArray(), x => x.GetProperty("contacts").GetArrayLength() > 0);
            // Anna selbst bleibt Admin
            Assert.Equal(HttpStatusCode.OK, (await (await Browser("anna")).GetAsync("/api/chat/admin/rights")).StatusCode);
        }
        finally
        {
            store.Revoke(r.Id, Id("anna"));
            store.Delete(Id("anna"), p.Id);
        }
    }

    // [feature:emergrant]
    /// <summary>
    /// Sofort gewähren über gefälschte Aufrufe: nur der Besitzer, nur mit Passwort oder gültiger Biometrie-Signatur,
    /// Signatur nur einmal und nur für genau diese Anfrage, nicht aus der Notfallsitzung, nicht bei ausgeschaltetem Schalter.
    /// </summary>
    [Fact]
    public async Task Sofort_gewaehren_nur_bestaetigt_vom_Besitzer()
    {
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Sofort", Account = true, Requesters = [Id("ben"), Id("cleo")], WaitDays = 30 });
        var r = store.Ask(p.Id, Id("ben"));
        var other = store.Ask(p.Id, Id("cleo"));
        var anna = await Browser("anna");
        var ben = await Browser("ben");
        string url = $"/api/emergency/requests/{r.Id}";
        try
        {
            // Ohne Bestätigung, mit falschem Passwort, vom Anfragenden selbst: nichts
            Assert.Equal(HttpStatusCode.BadRequest, (await anna.PostAsJsonAsync(url + "/grant", new { })).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await anna.PostAsJsonAsync(url + "/grant", new { password = "falsch" })).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await ben.PostAsJsonAsync(url + "/grant", new { password = "geheim-123456" })).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await ben.PostAsync(url + "/challenge", null)).StatusCode);
            // Ein Fremder mit eigenem Biometrie-Schlüssel: der Schlüssel gilt nur für sein eigenes Konto
            using var benKey = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
            var benReg = await ben.PostAsJsonAsync("/api/emergency/biokeys", new { publicKey = Convert.ToBase64String(benKey.ExportSubjectPublicKeyInfo()), device = "x", password = "geheim-123456" });
            Assert.Equal(HttpStatusCode.OK, benReg.StatusCode);
            var benKeyId = (await Json(benReg)).GetProperty("id").GetString()!;
            Assert.Equal(EmergencyRequest.Open, store.Request(r.Id)!.State);

            // Biometrie-Schlüssel anmelden geht nur mit Passwort
            using var key = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
            var spki = Convert.ToBase64String(key.ExportSubjectPublicKeyInfo());
            Assert.Equal(HttpStatusCode.BadRequest, (await anna.PostAsJsonAsync("/api/emergency/biokeys", new { publicKey = spki, device = "Handy" })).StatusCode);
            var reg = await anna.PostAsJsonAsync("/api/emergency/biokeys", new { publicKey = spki, device = "Handy", password = "geheim-123456" });
            Assert.Equal(HttpStatusCode.OK, reg.StatusCode);
            var keyId = (await Json(reg)).GetProperty("id").GetString()!;
            string Sign(string msg) => Convert.ToBase64String(key.SignData(System.Text.Encoding.UTF8.GetBytes(msg),
                System.Security.Cryptography.HashAlgorithmName.SHA256, System.Security.Cryptography.DSASignatureFormat.Rfc3279DerSequence));

            // Signatur ohne Challenge, mit fremdem Schlüssel, für eine andere Anfrage, mit erfundener Nonce: abgelehnt
            Assert.Equal(HttpStatusCode.BadRequest, (await anna.PostAsJsonAsync(url + "/grant", new { keyId, signature = Sign(EmergencyApi.GrantMessage(r.Id, "x")) })).StatusCode);
            var nonce = (await Json(await anna.PostAsync(url + "/challenge", null))).GetProperty("nonce").GetString()!;
            Assert.Equal(HttpStatusCode.BadRequest, (await anna.PostAsJsonAsync(url + "/grant", new { keyId = benKeyId, signature = Convert.ToBase64String(benKey.SignData(
                System.Text.Encoding.UTF8.GetBytes(EmergencyApi.GrantMessage(r.Id, nonce)), System.Security.Cryptography.HashAlgorithmName.SHA256, System.Security.Cryptography.DSASignatureFormat.Rfc3279DerSequence)) })).StatusCode);
            // Die Challenge ist damit verbraucht - auch die richtige Signatur geht jetzt nicht mehr
            Assert.Equal(HttpStatusCode.BadRequest, (await anna.PostAsJsonAsync(url + "/grant", new { keyId, signature = Sign(EmergencyApi.GrantMessage(r.Id, nonce)) })).StatusCode);
            nonce = (await Json(await anna.PostAsync(url + "/challenge", null))).GetProperty("nonce").GetString()!;
            Assert.Equal(HttpStatusCode.BadRequest, (await anna.PostAsJsonAsync(url + "/grant", new { keyId, signature = Sign(EmergencyApi.GrantMessage(other.Id, nonce)) })).StatusCode);
            Assert.Equal(EmergencyRequest.Open, store.Request(r.Id)!.State);

            // Schalter aus: der Endpunkt gibt es nicht
            var before = Features.InReleaseOff.ToList();
            Features.Set(before.Append(Features.EmergencyGrant));
            try { Assert.Equal(HttpStatusCode.NotFound, (await anna.PostAsJsonAsync(url + "/grant", new { password = "geheim-123456" })).StatusCode); }
            finally { Features.Set(before); }
            Assert.Equal(EmergencyRequest.Open, store.Request(r.Id)!.State);

            // Richtig signiert: gewährt; eine zweite Verwendung derselben Signatur geht ins Leere
            nonce = (await Json(await anna.PostAsync(url + "/challenge", null))).GetProperty("nonce").GetString()!;
            var sig = Sign(EmergencyApi.GrantMessage(r.Id, nonce));
            Assert.Equal(HttpStatusCode.OK, (await anna.PostAsJsonAsync(url + "/grant", new { keyId, signature = sig })).StatusCode);
            Assert.Equal(EmergencyRequest.Granted, store.Request(r.Id)!.State);
            Assert.Equal(HttpStatusCode.NotFound, (await anna.PostAsJsonAsync(url + "/grant", new { keyId, signature = sig })).StatusCode);

            // Abzeichen: Anna sieht den gewährten Zugang
            var granted = (await Json(await anna.GetAsync("/api/emergency/badge"))).GetProperty("granted");
            Assert.Contains(granted.EnumerateArray(), g => g.GetProperty("id").GetString() == r.Id);

            // Ben im Konto von Anna: kann die zweite Anfrage nicht sofort gewähren, keinen Schlüssel anmelden, nichts deaktivieren
            Assert.Equal(HttpStatusCode.OK, (await ben.PostAsync($"/api/auth/emergency/{r.Id}", null)).StatusCode);
            var o = $"/api/emergency/requests/{other.Id}";
            Assert.Equal(HttpStatusCode.Forbidden, (await ben.PostAsJsonAsync(o + "/grant", new { password = "geheim-123456" })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await ben.PostAsync(o + "/challenge", null)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await ben.PostAsJsonAsync("/api/emergency/biokeys", new { publicKey = spki, password = "geheim-123456" })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await ben.PostAsJsonAsync($"/api/emergency/packages/{p.Id}/disabled", new { disabled = false })).StatusCode);
            Assert.Equal(EmergencyRequest.Open, store.Request(other.Id)!.State);

            // Deaktivieren am Handy geht, beendet offene Anfragen; Aktivieren nur im Browser; deaktiviert lässt sich nichts anfordern
            Assert.Equal(HttpStatusCode.OK, (await _fx.As("anna").PostAsJsonAsync($"/api/emergency/packages/{p.Id}/disabled", new { disabled = true })).StatusCode);
            Assert.Equal(EmergencyRequest.Denied, store.Request(other.Id)!.State);
            Assert.Throws<InvalidOperationException>(() => store.Ask(p.Id, Id("cleo")));
            Assert.Equal(HttpStatusCode.Forbidden, (await _fx.As("anna").PostAsJsonAsync($"/api/emergency/packages/{p.Id}/disabled", new { disabled = false })).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await anna.PostAsJsonAsync($"/api/emergency/packages/{p.Id}/disabled", new { disabled = false })).StatusCode);
            Assert.False(store.Package(p.Id)!.Disabled);
        }
        finally
        {
            foreach (var x in store.RequestsOf(p.Id).Where(x => x.State is EmergencyRequest.Granted or EmergencyRequest.Open)) store.Revoke(x.Id, Id("anna"));
            store.Delete(Id("anna"), p.Id);
            foreach (var who in new[] { "anna", "ben" }) foreach (var k in store.BioKeysOf(Id(who))) store.RemoveBioKey(Id(who), k.Id);
        }
    }
    // [/feature:emergrant]

    // [feature:emergrant]
    [Fact]
    public void Knoepfe_verschwinden_nach_der_Entscheidung()
    {
        var store = Get<EmergencyStore>();
        var svc = Get<EmergencyService>();
        var chat = Get<DmOffice.Chat.ChatStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Knöpfe", HasText = true, Requesters = [Id("dora")], WaitDays = 5 });
        var r = store.Ask(p.Id, Id("dora"));
        svc.Asked(store.Package(p.Id)!, r);
        bool Buttons() => DmOffice.Chat.Pukki.RoomOf(chat, Id("anna")) is { } room
            && chat.Messages(Id("anna"), room, limit: 50).Any(m => m.Actions?.Any(a => a.Data == r.Id) == true);
        Assert.True(Buttons());
        // Entschieden (hier über die Einstellungen statt den Knopf): auch ältere Nachrichten verlieren die Knöpfe
        svc.Denied(store.Package(p.Id)!, store.Deny(r.Id, Id("anna")));
        Assert.False(Buttons());
        store.Delete(Id("anna"), p.Id);
    }

    private List<string> PukkiTexts(string login)
    {
        var chat = Get<DmOffice.Chat.ChatStore>();
        return DmOffice.Chat.Pukki.RoomOf(chat, Id(login)) is { } room ? chat.Messages(Id(login), room, limit: 50).Select(m => m.Text ?? "").ToList() : new();
    }

    private static string SignWith(System.Security.Cryptography.ECDsa key, string msg) => Convert.ToBase64String(key.SignData(System.Text.Encoding.UTF8.GetBytes(msg),
        System.Security.Cryptography.HashAlgorithmName.SHA256, System.Security.Cryptography.DSASignatureFormat.Rfc3279DerSequence));

    /// <summary>
    /// Sicherheitspunkte 2.3: jede Registrierung meldet sich beim Besitzer, „Überall abmelden“ (neuer Stempel) macht Schlüssel ungültig,
    /// ein Schlüssel aus einem alten Stempel gilt nicht, /confirm zeigt in der Notfallsitzung nichts, Notfallpaket deaktivieren beendet
    /// auch gewährte Zugänge, ein Paket mit Verwaltungsrechten lässt sich nur im Browser mit Passwort sofort gewähren.
    /// </summary>
    [Fact]
    public async Task Sofort_gewaehren_Schluessel_Deaktivieren_und_Verwaltung()
    {
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Stempel", Account = true, Requesters = [Id("ben"), Id("cleo")], WaitDays = 30 });
        var admin = store.Save(Id("anna"), new EmergencyPackage { Name = "Verwaltung", Admin = true, Requesters = [Id("dora")], WaitDays = 30 });
        var anna = await Browser("anna");
        using var key = System.Security.Cryptography.ECDsa.Create(System.Security.Cryptography.ECCurve.NamedCurves.nistP256);
        var spki = Convert.ToBase64String(key.ExportSubjectPublicKeyInfo());
        try
        {
            // Registrierung fällt auf: Pukki meldet sie dem Besitzer; „Überall abmelden“ löscht den Schlüssel
            var dora = await Browser("dora");
            var reg = await dora.PostAsJsonAsync("/api/emergency/biokeys", new { publicKey = spki, device = "Pixel Test", password = "geheim-123456" });
            Assert.Equal(HttpStatusCode.OK, reg.StatusCode);
            var doraKey = (await Json(reg)).GetProperty("id").GetString()!;
            Assert.Contains(PukkiTexts("dora"), t => t.Contains("Fingerabdruck") && t.Contains("Pixel Test"));
            var keys = (await Json(await dora.GetAsync("/api/emergency/confirm"))).GetProperty("bioKeys");
            Assert.Contains(keys.EnumerateArray(), k => k.GetProperty("id").GetString() == doraKey);
            Assert.Equal(HttpStatusCode.OK, (await dora.PostAsync("/api/auth/logout-all", null)).StatusCode);
            Assert.Empty(store.BioKeysOf(Id("dora")));
            Assert.Equal(0, (await Json(await dora.GetAsync("/api/emergency/confirm"))).GetProperty("bioKeys").GetArrayLength());

            // Schlüssel aus einem alten Stempel (etwa Passwort durch die Verwaltung neu gesetzt): gilt nicht und verschwindet
            store.AddBioKey(Id("anna"), spki, "alt", "alter-stempel");
            var r = store.Ask(p.Id, Id("ben"));
            var url = $"/api/emergency/requests/{r.Id}";
            var stale = store.BioKeysOf(Id("anna")).Single().Id;
            var nonce = (await Json(await anna.PostAsync(url + "/challenge", null))).GetProperty("nonce").GetString()!;
            Assert.Equal(HttpStatusCode.BadRequest, (await anna.PostAsJsonAsync(url + "/grant", new { keyId = stale, signature = SignWith(key, EmergencyApi.GrantMessage(r.Id, nonce)) })).StatusCode);
            Assert.Empty(store.BioKeysOf(Id("anna")));
            Assert.Equal(EmergencyRequest.Open, store.Request(r.Id)!.State);

            // Neu registriert: gewährt per Fingerabdruck
            var keyId = (await Json(await anna.PostAsJsonAsync("/api/emergency/biokeys", new { publicKey = spki, device = "Pixel Test", password = "geheim-123456" }))).GetProperty("id").GetString()!;
            nonce = (await Json(await anna.PostAsync(url + "/challenge", null))).GetProperty("nonce").GetString()!;
            Assert.Equal(HttpStatusCode.OK, (await anna.PostAsJsonAsync(url + "/grant", new { keyId, signature = SignWith(key, EmergencyApi.GrantMessage(r.Id, nonce)) })).StatusCode);
            Assert.Equal(EmergencyRequest.Granted, store.Request(r.Id)!.State);

            // In der Notfallsitzung: keine Gerätenamen
            var ben = await Browser("ben");
            Assert.Equal(HttpStatusCode.OK, (await ben.PostAsync($"/api/auth/emergency/{r.Id}", null)).StatusCode);
            var inSession = await ben.GetAsync("/api/emergency/confirm");
            Assert.Equal(HttpStatusCode.Forbidden, inSession.StatusCode);
            Assert.DoesNotContain("Pixel", await inSession.Content.ReadAsStringAsync());

            // Notfallpaket deaktivieren (am Handy): der gewährte Zugang endet mit, die offene Anforderung auch
            var open = store.Ask(p.Id, Id("cleo"));
            Assert.Equal(HttpStatusCode.OK, (await _fx.As("anna").PostAsJsonAsync($"/api/emergency/packages/{p.Id}/disabled", new { disabled = true })).StatusCode);
            Assert.Equal(EmergencyRequest.Revoked, store.Request(r.Id)!.State);
            Assert.Equal(EmergencyRequest.Denied, store.Request(open.Id)!.State);
            Assert.DoesNotContain((await Json(await anna.GetAsync("/api/emergency/badge"))).GetProperty("granted").EnumerateArray(), g => g.GetProperty("id").GetString() == r.Id);

            // Paket mit Verwaltungsrechten: nicht per Fingerabdruck, nicht aus der App - nur im Browser mit Passwort
            var a = store.Ask(admin.Id, Id("dora"));
            var au = $"/api/emergency/requests/{a.Id}";
            var ch = await anna.PostAsync(au + "/challenge", null);
            Assert.Equal(HttpStatusCode.Forbidden, ch.StatusCode);
            Assert.True((await Json(ch)).GetProperty("browser").GetBoolean());
            Assert.Equal(HttpStatusCode.Forbidden, (await anna.PostAsJsonAsync(au + "/grant", new { keyId, signature = "eA==" })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await _fx.As("anna").PostAsJsonAsync(au + "/grant", new { password = "geheim-123456" })).StatusCode);
            Assert.Equal(EmergencyRequest.Open, store.Request(a.Id)!.State);
            Assert.Equal(HttpStatusCode.OK, (await anna.PostAsJsonAsync(au + "/grant", new { password = "geheim-123456" })).StatusCode);
            Assert.Equal(EmergencyRequest.Granted, store.Request(a.Id)!.State);
        }
        finally
        {
            foreach (var pkg in new[] { p, admin })
            {
                foreach (var x in store.RequestsOf(pkg.Id).Where(x => x.State is EmergencyRequest.Granted or EmergencyRequest.Open)) store.Revoke(x.Id, Id("anna"));
                store.Delete(Id("anna"), pkg.Id);
            }
            store.ForgetBioKeys(Id("anna"));
            store.ForgetBioKeys(Id("dora"));
        }
    }
    // [/feature:emergrant]

    // [feature:emeralarm]
    /// <summary>Schwelle Berechtigte × 3 + Puffer in zehn Minuten über alle Adressen; danach nur die beteiligten Adressen gebremst, nie alle.</summary>
    [Fact]
    public void Alarm_Schwelle_und_Bremse_nur_fuer_beteiligte_Adressen()
    {
        EmergencyAlarm.Reset();
        try
        {
            var p = new EmergencyPackage { Id = "alarm-" + Guid.NewGuid().ToString("N")[..6], Requesters = ["a", "b"], Contacts = [new EmergencyContact { Id = "k", Name = "K" }] };
            Assert.Equal(3 * 3 + EmergencyAlarm.Buffer, EmergencyAlarm.Threshold(p));
            var t0 = DateTime.UtcNow;
            // Älter als zehn Minuten: zählt nicht mit
            for (var i = 0; i < 13; i++) Assert.Null(EmergencyAlarm.Failed(p, "1.1.1." + i, t0.AddMinutes(-20).AddSeconds(i)));
            for (var i = 0; i < 13; i++) Assert.Null(EmergencyAlarm.Failed(p, i % 2 == 0 ? "2.2.2.2" : "3.3.3.3", t0.AddSeconds(i)));
            Assert.False(EmergencyAlarm.IsSlowed("2.2.2.2", t0.AddSeconds(13)));
            var alarm = EmergencyAlarm.Failed(p, "4.4.4.4", t0.AddSeconds(20));
            Assert.NotNull(alarm);
            Assert.Equal(14, alarm!.Count);
            Assert.Equal(new[] { "2.2.2.2", "3.3.3.3", "4.4.4.4" }, alarm.Ips.Order());
            Assert.False(EmergencyAlarm.IsSlowed("1.1.1.0", t0.AddSeconds(21)));
            // Kein zweiter Alarm in der nächsten Stunde; neue Adressen mit Fehlversuch werden mitgebremst
            Assert.Null(EmergencyAlarm.Failed(p, "5.5.5.5", t0.AddSeconds(30)));
            Assert.True(EmergencyAlarm.IsSlowed("5.5.5.5", t0.AddSeconds(31)));
            // Gebremst heißt: eine Prüfung je Abstand, nicht gesperrt; fremde Adressen prüfen frei
            Assert.False(EmergencyAlarm.MayTry("2.2.2.2", t0.AddSeconds(40)));
            Assert.True(EmergencyAlarm.MayTry("2.2.2.2", t0.AddSeconds(21) + EmergencyAlarm.SlowStep));
            Assert.False(EmergencyAlarm.MayTry("2.2.2.2", t0.AddSeconds(22) + EmergencyAlarm.SlowStep));
            Assert.True(EmergencyAlarm.MayTry("9.9.9.9", t0.AddSeconds(40)));
            // Nach Ablauf der Bremse wieder frei
            Assert.True(EmergencyAlarm.MayTry("3.3.3.3", t0.AddHours(2)));
        }
        finally { EmergencyAlarm.Reset(); }
    }

    /// <summary>Über die Schnittstelle: viele falsche Codes lösen eine Nachricht an Besitzer und Verwaltung aus; der richtige Code bleibt
    /// für die übrigen Berechtigten nutzbar (keine Sperre für alle).</summary>
    [Fact]
    public async Task Alarm_bei_Fehlversuchen_meldet_Besitzer_und_Verwaltung()
    {
        EmergencyApi.ResetTries();
        var store = Get<EmergencyStore>();
        // Besitzerin Cleo (keine Verwaltungsrechte), Anna verwaltet; berechtigt Ben und Dora → Schwelle 11
        var p = store.Save(Id("cleo"), new EmergencyPackage { Name = "Alarmtest-" + Guid.NewGuid().ToString("N")[..4], Account = true, Requesters = [Id("ben"), Id("dora")], WaitDays = 30 });
        try
        {
            var code = Keys(Id("cleo"), p.Id);
            var threshold = EmergencyAlarm.Threshold(store.Package(p.Id)!);
            Assert.Equal(11, threshold);
            for (var i = 0; i < threshold; i++)
            {
                Assert.DoesNotContain(PukkiTexts("cleo"), t => t.Contains(p.Name) && t.Contains("vergeblich"));
                Assert.Equal(HttpStatusCode.Forbidden, (await _fx.As("ben").PostAsJsonAsync($"/api/emergency/packages/{p.Id}/request", new { code = "AAAA-AAAA-AAAA-AAAA-AAAA" })).StatusCode);
            }
            Assert.Single(PukkiTexts("cleo"), t => t.Contains(p.Name) && t.Contains("vergeblich"));
            Assert.Single(PukkiTexts("anna"), t => t.Contains(p.Name) && t.Contains("vergeblich"));
            Assert.Contains(store.LogOf(p.Id), l => l.What.StartsWith("Alarm:"));
            // Weitere Fehlversuche: kein zweiter Alarm
            await _fx.As("ben").PostAsJsonAsync($"/api/emergency/packages/{p.Id}/request", new { code = "AAAA-AAAA-AAAA-AAAA-AAAA" });
            Assert.Single(PukkiTexts("cleo"), t => t.Contains(p.Name) && t.Contains("vergeblich"));
            // Ben ist durch seine eigene Sperre draußen, Dora kommt mit dem richtigen Code weiter
            Assert.Equal(HttpStatusCode.Forbidden, (await _fx.As("ben").PostAsJsonAsync($"/api/emergency/packages/{p.Id}/request", new { code })).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await _fx.As("dora").PostAsJsonAsync($"/api/emergency/packages/{p.Id}/request", new { code })).StatusCode);
        }
        finally
        {
            foreach (var x in store.RequestsOf(p.Id).Where(x => x.State is EmergencyRequest.Granted or EmergencyRequest.Open)) store.Revoke(x.Id, Id("cleo"));
            store.Delete(Id("cleo"), p.Id);
            EmergencyApi.ResetTries();
        }
    }
    // [/feature:emeralarm]

    [Theory]
    [InlineData("/api/auth/password", "POST", true)]
    [InlineData("/api/auth/2fa/disable", "POST", true)]
    [InlineData("/api/admin/users", "GET", true)]
    [InlineData("/api/settings/app-passwords", "POST", true)]
    [InlineData("/api/settings/app-passwords", "GET", false)]
    [InlineData("/api/emergency/packages", "PUT", true)]
    [InlineData("/api/emergency", "GET", false)]
    [InlineData("/api/e2e/register", "POST", true)]
    [InlineData("/api/files", "GET", false)]
    [InlineData("/api/mail/messages", "GET", false)]
    [InlineData("/api/auth/logout-all", "POST", true)]
    [InlineData("/api/auth/oidc/unlink", "POST", true)]
    [InlineData("/api/auth/delete-account", "POST", true)]
    [InlineData("/api/auth/sessions/abc", "DELETE", true)]
    [InlineData("/api/auth/state", "GET", false)]
    [InlineData("/api/auth/sessions", "GET", false)]
    [InlineData("/api/auth/logout", "POST", false)]
    [InlineData("/api/tickets", "POST", true)]
    [InlineData("/api/gallery/imports", "POST", true)]
    [InlineData("/api/gallery/imports/abc", "PUT", true)]
    [InlineData("/api/gallery/imports/abc/run", "POST", false)]
    [InlineData("/api/gallery/imports", "GET", false)]
    [InlineData("/api/emergency/requests/x/grant", "POST", true)] // [feature:emergrant]
    [InlineData("/api/emergency/biokeys", "POST", true)] // [feature:emergrant]
    [InlineData("/api/emergency/confirm", "GET", true)] // [feature:emergrant]
    public void Notfallsitzung_darf_Sicherheit_nicht_aendern(string path, string method, bool blocked) =>
        Assert.Equal(blocked, EmergencyApi.Blocked(path, method));
    /// <summary>Zählt ein Widerspruch nicht mehr, haben die übrigen ab dann wieder die volle Frist, nicht die alte (womöglich abgelaufene).</summary>
    [Fact]
    public async Task Ungueltiger_Widerspruch_oeffnet_mit_neuer_Frist()
    {
        var path = "Frist-" + Guid.NewGuid().ToString("N")[..6];
        var folder = await Folder("anna", path);
        Assert.Equal(HttpStatusCode.OK, (await _fx.As("anna").PutAsJsonAsync("/api/files/shares", new { path, members = new[] { Id("ben") }, readOnly = Array.Empty<string>() })).StatusCode);
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Frist", Folders = [folder], Requesters = [Id("cleo")], WaitDays = 1 });
        try
        {
            var r = store.Ask(p.Id, Id("cleo"));
            store.Deny(r.Id, Id("ben"));
            // Ben darf nicht mehr widersprechen, die Frist wird länger: die alte (1 Tag) gilt nicht mehr, die übrigen haben die neue
            store.Save(Id("anna"), new EmergencyPackage { Id = p.Id, Name = "Frist", Folders = [folder], Requesters = [Id("cleo")], NoVeto = [Id("ben")], WaitDays = 5 });
            var reopened = store.Request(r.Id)!;
            Assert.Equal(EmergencyRequest.Open, reopened.State);
            Assert.True(reopened.Due > DateTime.UtcNow.AddDays(4.9));
            Get<EmergencyService>().Tick(DateTime.UtcNow.AddDays(2));
            Assert.Equal(EmergencyRequest.Open, store.Request(r.Id)!.State);
        }
        finally { store.Delete(Id("anna"), p.Id); }
    }

    /// <summary>Wer aus dem Paket genommen wird, dessen offene Anfrage endet - sie wird nicht mehr gewährt.</summary>
    [Fact]
    public void Entfernter_Anfragender_bekommt_keinen_Zugriff()
    {
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Entfernt", Account = true, Requesters = [Id("cleo"), Id("dora")], WaitDays = 1 });
        try
        {
            var r = store.Ask(p.Id, Id("dora"));
            store.Save(Id("anna"), new EmergencyPackage { Id = p.Id, Name = "Entfernt", Account = true, Requesters = [Id("cleo")], WaitDays = 1 });
            Assert.Equal(EmergencyRequest.Withdrawn, store.Request(r.Id)!.State);
            Get<EmergencyService>().Tick(DateTime.UtcNow.AddDays(2));
            Assert.NotEqual(EmergencyRequest.Granted, store.Request(r.Id)!.State);
        }
        finally { store.Delete(Id("anna"), p.Id); }
    }

    /// <summary>Wer über ein Paket Mitglied der Ordnerfreigabe wurde, darf bei genau diesem Paket nicht widersprechen.</summary>
    [Fact]
    public async Task Gewaehrter_Zugang_gibt_kein_Widerspruchsrecht_im_selben_Paket()
    {
        var folder = await Folder("anna", "Veto-" + Guid.NewGuid().ToString("N")[..6]);
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Veto", Folders = [folder], Requesters = [Id("cleo"), Id("dora")], WaitDays = 1 });
        try
        {
            var cleo = store.Ask(p.Id, Id("cleo"));
            Get<EmergencyService>().Tick(DateTime.UtcNow.AddDays(2));
            Assert.Equal(EmergencyRequest.Granted, store.Request(cleo.Id)!.State);
            Assert.Contains(Id("cleo"), Get<FolderShareStore>().Of(Id("anna"), folder)!.Members);
            Assert.DoesNotContain(Id("cleo"), store.Vetoers(store.Package(p.Id)!));
            var dora = store.Ask(p.Id, Id("dora"));
            Assert.Throws<UnauthorizedAccessException>(() => store.Deny(dora.Id, Id("cleo")));
            Assert.Throws<UnauthorizedAccessException>(() => store.Revoke(dora.Id, Id("cleo")));
            store.Revoke(cleo.Id, Id("anna"));
        }
        finally { store.Delete(Id("anna"), p.Id); }
    }

    /// <summary>Aus einer Notfallsitzung keine Anhänge und Verweise - ein Ordner-Verweis gälte über das Zurücknehmen hinaus.</summary>
    [Fact]
    public async Task Notfallsitzung_verschickt_keine_Verweise()
    {
        var folder = await Folder("anna", "Verweis-" + Guid.NewGuid().ToString("N")[..6]);
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Verweis", Account = true, Requesters = [Id("ben")], WaitDays = 1 });
        var r = store.Ask(p.Id, Id("ben"));
        Get<EmergencyService>().Tick(DateTime.UtcNow.AddDays(2));
        try
        {
            var room = Get<DmOffice.Chat.ChatStore>().OpenDirect(Id("anna"), Id("ben"));
            var b = await Browser("ben");
            Assert.Equal(HttpStatusCode.OK, (await b.PostAsync($"/api/auth/emergency/{r.Id}", null)).StatusCode);
            var withRef = new { text = "Ordner", refs = new[] { new { type = "folder", fileId = folder } } };
            Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsJsonAsync($"/api/chat/rooms/{room}/messages", withRef)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsync($"/api/chat/rooms/{room}/upload?name=a.txt", new StringContent("x"))).StatusCode);
            // Text ohne Anhang geht weiter
            Assert.Equal(HttpStatusCode.OK, (await b.PostAsJsonAsync($"/api/chat/rooms/{room}/messages", new { text = "Hallo" })).StatusCode);
            // Anna selbst darf den Ordner verschicken - und eine Notfallsitzung ihn nicht weiterleiten oder wieder freigeben
            var own = await (await Browser("anna")).PostAsJsonAsync($"/api/chat/rooms/{room}/messages", withRef);
            Assert.Equal(HttpStatusCode.OK, own.StatusCode);
            var msg = (await Json(own)).GetProperty("id").GetInt64();
            Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsJsonAsync($"/api/chat/messages/{msg}/forward", new { rooms = new[] { room } })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await b.PutAsJsonAsync($"/api/chat/messages/{msg}/refs/0", new { revoke = false })).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await b.PutAsJsonAsync($"/api/chat/messages/{msg}/refs/0", new { revoke = true })).StatusCode);
        }
        finally
        {
            store.Revoke(r.Id, Id("anna"));
            store.Delete(Id("anna"), p.Id);
        }
    }
}
