using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Emergency;
using DmOffice.Gallery;
using DmOffice.Notes;
using DmOffice.Pim;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>
/// Notfallzugang und Freigaben: Eine Notfallsitzung gibt niemandem etwas, das über das Zurücknehmen hinaus gälte (Alben, Gruppenräume,
/// geteilte Ordner), und wer aus dem Paket genommen wird, verliert auch einen schon gewährten Zugang.
/// </summary>
[Collection("server")]
public class EmergencySharingTests : IClassFixture<SharedCalendarFixture>
{
    private readonly SharedCalendarFixture _fx;
    public EmergencySharingTests(SharedCalendarFixture fx) => _fx = fx;

    private string Id(string login) => _fx.Users[login].Id;
    private T Get<T>() where T : notnull => _fx.Factory.Services.GetRequiredService<T>();
    private static async Task<JsonElement> Json(HttpResponseMessage r) => await r.Content.ReadFromJsonAsync<JsonElement>();

    private async Task<HttpClient> Browser(string login)
    {
        var b = _fx.Factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = true });
        (await b.PostAsJsonAsync("/api/auth/login", new { login, password = "geheim-123456" })).EnsureSuccessStatusCode();
        return b;
    }

    private async Task<long> Folder(string login, string path)
    {
        Assert.Equal(HttpStatusCode.OK, (await _fx.As(login).PostAsJsonAsync("/api/files/mkdir", new { path })).StatusCode);
        return FileStore.Get(Get<Spaces>().Get(Id(login)).Db, path)!.FileId;
    }

    /// <summary>Ben in einer Notfallsitzung in Annas Konto; am Ende nimmt <paramref name="test"/> nichts selbst zurück.</summary>
    private async Task InSession(string name, Func<HttpClient, Task> test)
    {
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = name, Account = true, Requesters = [Id("ben")], WaitDays = 1 });
        var r = store.Ask(p.Id, Id("ben"));
        Get<EmergencyService>().Tick(DateTime.UtcNow.AddDays(2));
        try
        {
            var b = await Browser("ben");
            Assert.Equal(HttpStatusCode.OK, (await b.PostAsync($"/api/auth/emergency/{r.Id}", null)).StatusCode);
            await test(b);
        }
        finally
        {
            if (store.Request(r.Id)?.State == EmergencyRequest.Granted) store.Revoke(r.Id, Id("anna"));
            store.Delete(Id("anna"), p.Id);
        }
    }

    // [feature:modgroups]
    /// <summary>Notfallzugang deaktiviert: Eine schon geöffnete Notfallsitzung endet.</summary>
    [Fact]
    public Task Deaktivierter_Notfallzugang_beendet_die_Notfallsitzung() => InSession("Modul", async b =>
    {
        Assert.Equal(HttpStatusCode.OK, (await b.GetAsync("/api/files/?path=")).StatusCode);
        Features.SetModulesOff([Features.Emergency]);
        try { Assert.Equal(HttpStatusCode.Unauthorized, (await b.GetAsync("/api/files/?path=")).StatusCode); }
        finally { Features.SetModulesOff([]); }
    });
    // [/feature:modgroups]

    /// <summary>Solange der Notfallzugang deaktiviert ist, steht die Frist offener Anfragen still.</summary>
    [Fact]
    public void Frist_offener_Anfragen_laesst_sich_anhalten()
    {
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Pause", Account = true, Requesters = [Id("ben")], WaitDays = 1 });
        try
        {
            var r = store.Ask(p.Id, Id("ben"));
            store.Postpone(TimeSpan.FromDays(3));
            Assert.Equal(r.Due.AddDays(3), store.Request(r.Id)!.Due);
            Get<EmergencyService>().Tick(DateTime.UtcNow.AddDays(2));
            Assert.Equal(EmergencyRequest.Open, store.Request(r.Id)!.State);
        }
        finally { store.Delete(Id("anna"), p.Id); }
    }

    /// <summary>In einer Notfallsitzung bekommt ein Album keine neuen Mitglieder, und ein geteiltes Smart-Album keinen anderen Filter.</summary>
    [Fact]
    public Task Notfallsitzung_teilt_kein_Album() => InSession("Album", async b =>
    {
        var albums = Get<AlbumStore>();
        var rule = JsonSerializer.Serialize(new { cols = new[] { "type" }, sel = new[] { new[] { "JPG" } } });
        var wider = JsonSerializer.Serialize(new { cols = new[] { "type" }, sel = new[] { Array.Empty<string>() } });
        var id = (await Json(await b.PostAsJsonAsync("/api/gallery/albums", new { name = "Notfall", kind = "smart", rule }))).GetProperty("id").GetInt64();
        try
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await b.PutAsJsonAsync($"/api/gallery/albums/{id}", new { name = "Anders", members = new[] { Id("ben") } })).StatusCode);
            var a = albums.Get(id)!;
            Assert.Empty(a.Members);
            Assert.Equal("Notfall", a.Name); // abgelehnt heißt: nichts davon übernommen
            // Umbenennen und der Filter eines Albums, das niemand sonst sieht, gehen weiter
            Assert.Equal(HttpStatusCode.OK, (await b.PutAsJsonAsync($"/api/gallery/albums/{id}", new { name = "Anders", rule, members = Array.Empty<string>() })).StatusCode);

            // Anna selbst teilt mit Ben: die Notfallsitzung lässt die Mitglieder, wie sie sind, holt niemanden dazu und weitet den Filter nicht
            Assert.Equal(HttpStatusCode.OK, (await (await Browser("anna")).PutAsJsonAsync($"/api/gallery/albums/{id}", new { members = new[] { Id("ben") } })).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await b.PutAsJsonAsync($"/api/gallery/albums/{id}", new { name = "Geteilt", rule, members = new[] { Id("ben") } })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await b.PutAsJsonAsync($"/api/gallery/albums/{id}", new { members = new[] { Id("ben"), Id("cleo") } })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await b.PutAsJsonAsync($"/api/gallery/albums/{id}", new { rule = wider })).StatusCode);
            a = albums.Get(id)!;
            Assert.Equal(new[] { Id("ben") }, a.Members);
            Assert.Equal(rule, a.Rule);
            // Mitglieder herausnehmen bleibt möglich
            Assert.Equal(HttpStatusCode.OK, (await b.PutAsJsonAsync($"/api/gallery/albums/{id}", new { members = Array.Empty<string>() })).StatusCode);
            Assert.Empty(albums.Get(id)!.Members);
        }
        finally { albums.Delete(id); }
    });

    /// <summary>In einer Notfallsitzung bleibt, was ein öffentlich gezeigtes Album zeigt: kein anderer Filter, keine weiteren Fotos.</summary>
    [Fact]
    public Task Notfallsitzung_weitet_kein_gezeigtes_Album() => InSession("Gezeigt", async b =>
    {
        var albums = Get<AlbumStore>();
        var rule = JsonSerializer.Serialize(new { cols = new[] { "type" }, sel = new[] { new[] { "JPG" } } });
        var wider = JsonSerializer.Serialize(new { cols = new[] { "type" }, sel = new[] { Array.Empty<string>() } });
        var smart = albums.Create(Id("anna"), "Gezeigt", Album.Smart, rule);
        var held = albums.Create(Id("anna"), "Fest", Album.Fixed, null);
        var bens = albums.Create(Id("ben"), "Bens Album", Album.Fixed, null);
        try
        {
            // Ohne Link und ohne Mitglieder: Filter ändern und Fotos hineinlegen gehen
            Assert.Equal(HttpStatusCode.OK, (await b.PutAsJsonAsync($"/api/gallery/albums/{smart}", new { rule })).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await b.PostAsJsonAsync($"/api/gallery/albums/{held}/add", new { paths = Array.Empty<string>() })).StatusCode);

            // Anna hat beide über einen Link gezeigt
            albums.CreateLink(smart, null, null, false);
            albums.CreateLink(held, null, null, false);
            Assert.Equal(HttpStatusCode.Forbidden, (await b.PutAsJsonAsync($"/api/gallery/albums/{smart}", new { rule = wider })).StatusCode);
            Assert.Equal(rule, albums.Get(smart)!.Rule);
            Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsJsonAsync($"/api/gallery/albums/{held}/add", new { paths = Array.Empty<string>() })).StatusCode);
            // Umbenennen bleibt
            Assert.Equal(HttpStatusCode.OK, (await b.PutAsJsonAsync($"/api/gallery/albums/{smart}", new { name = "Gezeigt 2", rule })).StatusCode);

            // Ein Album mit Mitgliedern, auch das eines anderen, in dem Anna Mitglied ist: nichts hinein
            albums.DeleteLink(held, albums.Links(held)[0].Id);
            albums.SetMembers(held, [Id("cleo")]);
            albums.SetMembers(bens, [Id("anna")]);
            Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsJsonAsync($"/api/gallery/albums/{held}/add", new { paths = Array.Empty<string>() })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsJsonAsync($"/api/gallery/albums/{bens}/add", new { paths = Array.Empty<string>() })).StatusCode);
            // Anna selbst legt weiter hinein
            Assert.Equal(HttpStatusCode.OK, (await (await Browser("anna")).PostAsJsonAsync($"/api/gallery/albums/{bens}/add", new { paths = Array.Empty<string>() })).StatusCode);
        }
        finally { albums.Delete(smart); albums.Delete(held); albums.Delete(bens); }
    });

    /// <summary>In einer Notfallsitzung entsteht kein Gruppenraum: er wäre mit den Mitgliedern der Gruppe geteilt.</summary>
    [Fact]
    public Task Notfallsitzung_richtet_keinen_Gruppenraum_ein() => InSession("Gruppenraum", async b =>
    {
        var title = "Notfallgruppe " + Guid.NewGuid().ToString("N")[..6];
        var created = await b.PostAsJsonAsync("/api/chat/rooms", new { title, members = new[] { Id("ben") } });
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        var room = (await Json(created)).GetProperty("id").GetInt64();
        foreach (var kind in new[] { "folder", "calendar", "list", "notes" })
            Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsJsonAsync($"/api/chat/rooms/{room}/spaces", new { kind })).StatusCode);
        Assert.Empty((await Json(await b.GetAsync($"/api/chat/rooms/{room}/spaces"))).EnumerateArray());
        Assert.DoesNotContain(Get<FolderShareStore>().All(), s => s.Owner == Id("anna") && s.Members.Contains(Id("ben")));
        Assert.Null(FileStore.Get(Get<Spaces>().Get(Id("anna")).Db, "Gruppen/" + title));
        // Anna selbst richtet ihn ein
        Assert.Equal(HttpStatusCode.OK, (await (await Browser("anna")).PostAsJsonAsync($"/api/chat/rooms/{room}/spaces", new { kind = "folder" })).StatusCode);
        Assert.True((await (await Browser("anna")).DeleteAsync($"/api/chat/rooms/{room}/spaces/folder")).IsSuccessStatusCode);
    });

    /// <summary>In einer Notfallsitzung wandert nichts aus der übrigen Ablage in einen Ordner, den die Besitzerin mit anderen teilt.</summary>
    [Fact]
    public async Task Notfallsitzung_verschiebt_nichts_in_geteilte_Ordner()
    {
        var x = Guid.NewGuid().ToString("N")[..6];
        string shared = "Geteilt-" + x, own = "Privat-" + x, other = "Sonst-" + x;
        await Folder("anna", shared);
        await Folder("anna", shared + "/Innen");
        await Folder("anna", own);
        await Folder("anna", own + "/Tief");
        await Folder("anna", other);
        Assert.Equal(HttpStatusCode.OK, (await _fx.As("anna").PutAsJsonAsync("/api/files/shares", new { path = shared, members = new[] { Id("ben") }, readOnly = Array.Empty<string>() })).StatusCode);
        var db = Get<Spaces>().Get(Id("anna")).Db;
        await Folder("anna", shared + "/Mitte");
        // Ben teilt einen eigenen Ordner mit Anna
        await Folder("ben", "Bens-" + x);
        await Folder("ben", "Bens-" + x + "/Drin");
        Assert.Equal(HttpStatusCode.OK, (await _fx.As("ben").PutAsJsonAsync("/api/files/shares", new { path = "Bens-" + x, members = new[] { Id("anna") }, readOnly = Array.Empty<string>() })).StatusCode);
        var theirs = $"Mit mir geteilt/Bens-{x} (von Ben)";
        await InSession("Verschieben", async b =>
        {
            Task<HttpResponseMessage> Move(string from, string to, bool copy = false) => b.PostAsJsonAsync("/api/files/move", new { from, to, copy });
            // Hinein, auch in einen Unterordner: nein - der Ordner bleibt, wo er ist
            Assert.Equal(HttpStatusCode.Forbidden, (await Move(own, shared + "/" + own)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await Move(own + "/Tief", shared + "/Innen/Tief")).StatusCode);
            Assert.NotNull(FileStore.Get(db, own + "/Tief"));
            Assert.Null(FileStore.Get(db, shared + "/" + own));
            // Innerhalb des geteilten Ordners, heraus und zwischen ungeteilten Ordnern: ja
            Assert.Equal(HttpStatusCode.OK, (await Move(shared + "/Innen", shared + "/Umbenannt")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Move(shared + "/Umbenannt", other + "/Heraus")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Move(own + "/Tief", other + "/Tief")).StatusCode);

            // Auch keine Kopie hinein; innerhalb, heraus und zwischen ungeteilten Ordnern wird weiter kopiert
            Assert.Equal(HttpStatusCode.Forbidden, (await Move(own, shared + "/Kopie", copy: true)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await Move(other + "/Tief", shared + "/Mitte/Tief", copy: true)).StatusCode);
            Assert.Null(FileStore.Get(db, shared + "/Kopie"));
            Assert.Null(FileStore.Get(db, shared + "/Mitte/Tief"));
            Assert.Equal(HttpStatusCode.OK, (await Move(shared + "/Mitte", shared + "/Mitte 2", copy: true)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Move(shared + "/Mitte", other + "/Mitte", copy: true)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Move(own, other + "/Kopie", copy: true)).StatusCode);

            // Ebenso nichts in einen Ordner, den jemand anderes mit Anna teilt - weder verschoben noch kopiert
            Assert.Equal(HttpStatusCode.Forbidden, (await Move(own, theirs + "/" + own)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await Move(own, theirs + "/" + own, copy: true)).StatusCode);
            Assert.NotNull(FileStore.Get(db, own));
            Assert.Null(FileStore.Get(Get<Spaces>().Get(Id("ben")).Db, "Bens-" + x + "/" + own));
            // Innerhalb von Bens Ordner und aus ihm heraus (als Kopie) geht es weiter
            Assert.Equal(HttpStatusCode.OK, (await Move(theirs + "/Drin", theirs + "/Drin 2")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Move(theirs + "/Drin 2", other + "/Von Ben")).StatusCode);
        });
        // Anna selbst verschiebt, wohin sie will
        Assert.Equal(HttpStatusCode.OK, (await (await Browser("anna")).PostAsJsonAsync("/api/files/move", new { from = own, to = shared + "/" + own, copy = false })).StatusCode);
    }

    /// <summary>In einer Notfallsitzung ist ein Ordner mit öffentlichem Link als Ziel gesperrt wie einer, der mit Benutzern geteilt ist.</summary>
    [Fact]
    public async Task Notfallsitzung_verschiebt_nichts_in_Ordner_mit_oeffentlichem_Link()
    {
        var x = Guid.NewGuid().ToString("N")[..6];
        string open = "Offen-" + x, own = "Privat-" + x, other = "Sonst-" + x, bens = "Bens-Link-" + x;
        foreach (var f in new[] { open, open + "/Innen", own, own + "/Tief", own + "/Zwei", other }) await Folder("anna", f);
        Assert.Equal(HttpStatusCode.OK, (await _fx.As("anna").PostAsJsonAsync("/api/files/links", new { path = open, mode = "read" })).StatusCode);
        var db = Get<Spaces>().Get(Id("anna")).Db;
        FileStore.Put(db, own + "/brief.txt", "privat"u8.ToArray(), "text/plain");
        using (var ms = new MemoryStream())
        {
            using (var zip = new System.IO.Compression.ZipArchive(ms, System.IO.Compression.ZipArchiveMode.Create, true))
            using (var w = new StreamWriter(zip.CreateEntry("drin.txt").Open())) w.Write("privat");
            FileStore.Put(db, own + "/archiv.zip", ms.ToArray(), "application/zip");
        }
        // Ben teilt einen Ordner mit Anna; einen Ordner darin hat er zusätzlich öffentlich verlinkt
        foreach (var f in new[] { bens, bens + "/Offen", bens + "/Drin" }) await Folder("ben", f);
        Assert.Equal(HttpStatusCode.OK, (await _fx.As("ben").PutAsJsonAsync("/api/files/shares", new { path = bens, members = new[] { Id("anna") }, readOnly = Array.Empty<string>() })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await _fx.As("ben").PostAsJsonAsync("/api/files/links", new { path = bens + "/Offen", mode = "read" })).StatusCode);
        var theirs = $"Mit mir geteilt/{bens} (von Ben)";
        var room = (await Json(await _fx.As("anna").PostAsJsonAsync("/api/chat/rooms", new { title = "Ablage-" + x, members = new[] { Id("ben") } }))).GetProperty("id").GetInt64();
        var message = (await Json(await _fx.As("anna").PostAsync($"/api/chat/rooms/{room}/upload?name=chat-{x}.txt", new StringContent("privat")))).GetProperty("id").GetInt64();
        await InSession("Öffentlich", async b =>
        {
            Task<HttpResponseMessage> Move(string from, string to, bool copy = false) => b.PostAsJsonAsync("/api/files/move", new { from, to, copy });
            // Hinein, auch in einen Unterordner: weder verschoben noch kopiert
            Assert.Equal(HttpStatusCode.Forbidden, (await Move(own + "/brief.txt", open + "/brief.txt")).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await Move(own + "/Tief", open + "/Innen/Tief")).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await Move(own, open + "/Kopie", copy: true)).StatusCode);
            Assert.NotNull(FileStore.Get(db, own + "/brief.txt"));
            Assert.NotNull(FileStore.Get(db, own + "/Tief"));
            // Auch nicht als Inhalt eines Archivs
            Task<HttpResponseMessage> Extract(string target) => b.PostAsJsonAsync("/api/files/archive/extract", new { path = own + "/archiv.zip", target });
            Assert.Equal(HttpStatusCode.Forbidden, (await Extract(open)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Extract(own + "/Zwei")).StatusCode);
            Assert.Equal(open + "/Innen", Assert.Single(FileStore.Children(db, open)).Path);
            // Auch nicht als gespeicherte Kopie aus dem Chat
            Task<HttpResponseMessage> Save(string folder) => b.PostAsJsonAsync($"/api/chat/messages/{message}/refs/0/save", new { folder });
            Assert.Equal(HttpStatusCode.Forbidden, (await Save(open)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Save(own + "/Zwei")).StatusCode);
            Assert.Equal(open + "/Innen", Assert.Single(FileStore.Children(db, open)).Path);
            // Innerhalb des Ordners, heraus und zwischen Ordnern ohne Link: ja
            Assert.Equal(HttpStatusCode.OK, (await Move(open + "/Innen", open + "/Umbenannt")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Move(open + "/Umbenannt", other + "/Heraus")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Move(own + "/Tief", other + "/Tief")).StatusCode);
            // In Bens Ordner: nicht in den verlinkten darin, sonst frei
            Assert.Equal(HttpStatusCode.Forbidden, (await Move(theirs + "/Drin", theirs + "/Offen/Drin")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Move(theirs + "/Drin", theirs + "/Drin 2")).StatusCode);
        });
        // Anna selbst verschiebt weiter hinein
        Assert.Equal(HttpStatusCode.OK, (await (await Browser("anna")).PostAsJsonAsync("/api/files/move", new { from = own, to = open + "/" + own, copy = false })).StatusCode);
    }

    /// <summary>
    /// Das DMS ordnet in einer Notfallsitzung nichts in einen Ordner ein, den andere sehen: weder beim Bestätigen und Neu-Ablegen noch
    /// später im Hintergrund. Das Dokument bleibt liegen, die übrigen der Auswahl kommen an ihren Platz.
    /// </summary>
    [Fact]
    public async Task Notfallsitzung_laesst_das_DMS_nichts_in_geteilte_Ordner_einordnen()
    {
        var x = Guid.NewGuid().ToString("N")[..6];
        string files = "Akten-" + x, open = "Offen-" + x, own = "Privat-" + x;
        var space = Get<Spaces>().Get(Id("anna"));
        var db = space.Db;
        var features = Features.InReleaseOff.ToList();
        // Ablage in einem sichtbaren Ordner - nur der lässt sich teilen
        Features.Set(features.Append("dmsinternal")); // [feature:dmsinternal]
        try
        {
            var host = DmOffice.Dms.DmsHost.Current!;
            string Profile(string folder) => DmOffice.Dms.DmsFiling.Save(space, new() { Name = folder, Folder = folder, Folders = "{correspondent}", Names = "{title}" }, host, host).Id;
            string normal = Profile(files), shown = Profile(open);
            var anna = await Browser("anna");
            async Task<long> Upload(HttpClient c, string profile, string name)
            {
                using var form = new MultipartFormDataContent { { new ByteArrayContent(System.Text.Encoding.UTF8.GetBytes(name + " Schreiben " + x)), "file", name + ".txt" } };
                var r = await c.PostAsync("/api/dms/upload?profile=" + profile, form);
                Assert.Equal(HttpStatusCode.OK, r.StatusCode);
                return (await Json(r)).GetProperty("files")[0].GetProperty("id").GetInt64();
            }
            async Task Work() { for (var i = 0; i < 3; i++) await DmOffice.Dms.DmsImport.ProcessQueueAsync(space, host, 100, default); }
            string PathOf(long doc) => FileStore.ById(db, DmOffice.Dms.Dms.Get(db, doc).FileId)!.Path;
            async Task<string> Correspondent(string name) => (await Json(await anna.PostAsJsonAsync("/api/dms/lists", new { kind = "correspondent", name }))).GetProperty("id").GetString()!;
            string seen = await Correspondent("Gesehen " + x), alone = await Correspondent("Allein " + x);
            await Folder("anna", files);
            await Folder("anna", files + "/Gesehen " + x);
            await Folder("anna", open);
            await Folder("anna", own);
            Assert.Equal(HttpStatusCode.OK, (await anna.PutAsJsonAsync("/api/files/shares", new { path = files + "/Gesehen " + x, members = new[] { Id("ben") }, readOnly = Array.Empty<string>() })).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await anna.PostAsJsonAsync("/api/files/links", new { path = open, mode = "read" })).StatusCode);
            long a = await Upload(anna, normal, "erstes"), z = await Upload(anna, normal, "zweites");
            await Work();
            string inbox = PathOf(a), inbox2 = PathOf(z);
            Assert.StartsWith(files + "/.INBOX/", inbox);
            FileStore.Put(db, own + "/brief.txt", System.Text.Encoding.UTF8.GetBytes("privater Brief " + x), "text/plain");
            long taken = 0;
            await InSession("DMS", async b =>
            {
                // Bestätigen mit einem Korrespondenten, dessen Ordner Anna teilt: das Dokument bleibt, wo es liegt
                var r = await b.PutAsJsonAsync($"/api/dms/docs/{a}", new { correspondent = seen, confirm = true });
                Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
                Assert.Equal(EmergencyApi.NoIntoSharedFolder, (await Json(r)).GetProperty("error").GetString());
                Assert.Equal(inbox, PathOf(a));
                // In einer Auswahl hält es die anderen nicht auf
                Assert.Equal(HttpStatusCode.OK, (await b.PutAsJsonAsync($"/api/dms/docs/{z}", new { confirm = true })).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await b.PutAsJsonAsync($"/api/dms/docs/{z}", new { correspondent = alone })).StatusCode);
                Assert.Equal(files + "/Allein " + x + "/zweites.txt", PathOf(z));
                FileStore.MoveOrCopy(db, PathOf(z), inbox2, overwrite: false, copy: false);
                Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsJsonAsync("/api/dms/docs/refile", new { ids = new[] { a, z } })).StatusCode);
                Assert.Equal(inbox, PathOf(a));
                Assert.Equal(files + "/Allein " + x + "/zweites.txt", PathOf(z));
                // Auch nicht über ein anderes Ablageprofil; das bisherige gilt weiter. Und kein Ordner entsteht dort
                Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsJsonAsync("/api/dms/docs/refile", new { ids = new[] { z }, profile = shown })).StatusCode);
                Assert.Equal(normal, DmOffice.Dms.Dms.Get(db, z).Profile);
                Assert.Empty(FileStore.Children(db, open));
                // Kein neues oder geändertes Profil und keine Quelle, die später weiter einordnen
                Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsJsonAsync("/api/dms/profiles", new { name = "Neu", folder = open })).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await b.PutAsJsonAsync("/api/dms/profiles/" + normal, new { name = "Neu", folder = open })).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsJsonAsync("/api/dms/sources", new { folder = own })).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await b.PostAsJsonAsync("/api/dms/profiles/preview", new { name = "Neu", folder = open, folders = "", names = "{title}" })).StatusCode);

                // Aus der Ablage ins DMS: Der Hintergrund legt es ab - mit derselben Prüfung
                var add = await b.PostAsJsonAsync("/api/dms/import-files", new { paths = new[] { own + "/brief.txt" }, profile = shown, move = false });
                Assert.Equal(HttpStatusCode.OK, add.StatusCode);
                taken = (await Json(add)).GetProperty("files")[0].GetProperty("id").GetInt64();
                await Work();
                Assert.Empty(FileStore.Children(db, open));
                // Neu Hochgeladenes darf dorthin, wie in der Dateiablage
                var up = await Upload(b, shown, "neu");
                await Work();
                Assert.StartsWith(open + "/", PathOf(up));
            });
            var held = DmOffice.Dms.Dms.Get(db, taken);
            Assert.Equal(("error", EmergencyApi.NoIntoSharedFolder), (held.State, held.Error));
            // Anna selbst: erneut verarbeiten und ablegen gehen
            Assert.True((await anna.PostAsync($"/api/dms/docs/{taken}/retry", null)).IsSuccessStatusCode);
            await Work();
            Assert.StartsWith(open + "/", PathOf(taken));
            Assert.Equal(HttpStatusCode.OK, (await anna.PostAsJsonAsync("/api/dms/docs/refile", new { ids = new[] { a } })).StatusCode);
            Assert.Equal(files + "/Gesehen " + x + "/erstes.txt", PathOf(a));
        }
        finally { Features.Set(features); }
    }

    /// <summary>In einer Notfallsitzung kommt aus dem offenen Tresor weder eine Datei noch ein Dokument in einen Ordner, den andere sehen.</summary>
    [Fact]
    public async Task Notfallsitzung_holt_nichts_aus_dem_Tresor_in_geteilte_Ordner()
    {
        Tresor.ArgonMemory = 1024; Tresor.ScryptCost = 1024; Tresor.ArgonIterations = 1;
        var x = Guid.NewGuid().ToString("N")[..6];
        string open = "Offen-" + x, own = "Privat-" + x;
        var space = Get<Spaces>().Get(Id("anna"));
        var db = space.Db;
        var features = Features.InReleaseOff.ToList();
        Features.Set(features.Append("dmsinternal")); // [feature:dmsinternal]
        Tresor.Delete(Id("anna"));
        try
        {
            await Folder("anna", open);
            await Folder("anna", own);
            Assert.Equal(HttpStatusCode.OK, (await _fx.As("anna").PostAsJsonAsync("/api/files/links", new { path = open, mode = "read" })).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await _fx.As("anna").PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-pass-1", name = "Test" })).StatusCode);
            var host = DmOffice.Dms.DmsHost.Current!;
            var inTresor = DmOffice.Dms.DmsFiling.Save(space, new() { Name = "Tresor " + x, Target = "tresor", Folder = "Akten" }, host, host).Id;
            var shown = DmOffice.Dms.DmsFiling.Save(space, new() { Name = "Offen " + x, Folder = open }, host, host).Id;
            var hidden = DmOffice.Dms.DmsFiling.Save(space, new() { Name = "Privat " + x, Folder = own }, host, host).Id;
            await InSession("Tresor", async b =>
            {
                Assert.Equal(HttpStatusCode.OK, (await b.PostAsJsonAsync("/api/tresor/open", new { password = "tresor-pass-1" })).StatusCode);
                var file = (await Json(await b.PostAsync("/api/tresor/files/upload?parent=0&name=geheim.txt", new StringContent("geheim")))).GetProperty("id").GetInt64();
                Task<HttpResponseMessage> Out(string folder) => b.PostAsJsonAsync("/api/tresor/files/copy-out", new { ids = new[] { file }, folder });
                Assert.Equal(HttpStatusCode.Forbidden, (await Out(open)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await Out(open + "/Neu")).StatusCode);
                Assert.Empty(FileStore.Children(db, open));
                Assert.Equal(HttpStatusCode.OK, (await Out(own)).StatusCode);
                Assert.NotNull(FileStore.Get(db, own + "/geheim.txt"));

                // Ein Dokument des DMS im Tresor: bleibt dort, im offenen Bereich entsteht auch kein halbes
                using var form = new MultipartFormDataContent { { new StringContent("Befund " + x), "file", "befund.txt" } };
                Assert.Equal(HttpStatusCode.OK, (await b.PostAsync("/api/dms/upload?profile=" + inTresor, form)).StatusCode);
                var store = DmOffice.Dms.DmsStore.ForTresor(db, Tresor.DbOf(Id("anna"))!);
                await DmOffice.Dms.DmsImport.ProcessQueueAsync(space, host, 100, default, store);
                var doc = Assert.Single(DmOffice.Dms.Dms.Docs(store, new(), 0, 10).Items).Id;
                var docs = Convert.ToInt64(db.Scalar("SELECT COUNT(*) FROM dms_docs"));
                var moved = await Json(await b.PostAsJsonAsync("/api/dms/docs/move-area", new { ids = new[] { doc }, to = "files", profile = shown }));
                Assert.Equal(0, moved.GetProperty("moved").GetInt32());
                Assert.Equal(EmergencyApi.NoIntoSharedFolder, moved.GetProperty("failed")[0].GetProperty("error").GetString());
                Assert.Equal(docs, Convert.ToInt64(db.Scalar("SELECT COUNT(*) FROM dms_docs")));
                Assert.Empty(FileStore.Children(db, open));
                Assert.Equal(1, (await Json(await b.PostAsJsonAsync("/api/dms/docs/move-area", new { ids = new[] { doc }, to = "files", profile = hidden }))).GetProperty("moved").GetInt32());
            });
        }
        finally { Tresor.Delete(Id("anna")); Features.Set(features); }
    }

    /// <summary>
    /// In einer Notfallsitzung zeigt ein Smart-Album, das andere sehen (Mitglieder oder öffentlicher Link), kein weiteres Foto - gleich, ob
    /// es verschoben, kopiert, hochgeladen, ausgepackt oder aus dem Papierkorb geholt wird.
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Notfallsitzung_laesst_kein_geteiltes_Smart_Album_wachsen(bool byLink)
    {
        var x = Guid.NewGuid().ToString("N")[..6];
        string hidden = "Versteckt-" + x, seen = "Fotos-" + x, more = "Mehr-" + x;
        var space = Get<Spaces>().Get(Id("anna"));
        var (db, albums) = (space.Db, Get<AlbumStore>());
        foreach (var f in new[] { hidden, hidden + "/Tief", seen, more }) await Folder("anna", f);
        // Genug, dass es als Bild gilt; der Filter richtet sich nach dem Dateityp und (zweites Album) nach dem Jahr
        byte[] jpg = [0xFF, 0xD8, 0xFF, 0xD9];
        foreach (var f in new[] { hidden + "/a.jpg", hidden + "/Tief/b.jpg", hidden + "/c.png", hidden + "/notiz.txt", seen + "/schon.jpg", seen + "/weg.jpg" }) FileStore.Put(db, f, jpg, null);
        Assert.True(FileStore.Delete(db, seen + "/weg.jpg", out var trashed));
        using (var ms = new MemoryStream())
        {
            using (var zip = new System.IO.Compression.ZipArchive(ms, System.IO.Compression.ZipArchiveMode.Create, true))
            using (var s = zip.CreateEntry("drin.jpg").Open()) s.Write(jpg);
            FileStore.Put(db, hidden + "/archiv.zip", ms.ToArray(), "application/zip");
        }
        var excludes = space.Settings.PhotoExcludes.ToList();
        space.UpdateSettings(s => s.PhotoExcludes = [.. excludes, hidden]);
        static string Rule(string attr, string value) => JsonSerializer.Serialize(new { cols = new[] { attr }, sel = new[] { new[] { value } } });
        var album = albums.Create(Id("anna"), "Gezeigt", Album.Smart, Rule("type", "JPG"));
        var alone = albums.Create(Id("anna"), "Nur für Anna", Album.Smart, Rule("type", "PNG"));
        List<AlbumApi.Photo> Shown() => AlbumApi.Media(space, Get<ServerConfig>()).Where(p => AlbumApi.Matches(Rule("type", "JPG"), p, space.Zone)).ToList();
        var before = Shown().Select(p => p.Ref).Order().ToList();
        try
        {
            if (byLink) await Json(await (await Browser("anna")).PostAsJsonAsync($"/api/gallery/albums/{album}/links", new { download = false }));
            else albums.SetMembers(album, [Id("cleo")]);
            Assert.Equal(byLink, albums.Links(album).Count > 0);
            await InSession("Smart", async b =>
            {
                Task<HttpResponseMessage> Move(string from, string to, bool copy = false) => b.PostAsJsonAsync("/api/files/move", new { from, to, copy });
                async Task<HttpResponseMessage> Upload(string dir, string name, string conflict = "fail")
                {
                    using var form = new MultipartFormDataContent { { new ByteArrayContent(jpg), "file", name } };
                    return await b.PostAsync($"/api/files/upload?path={dir}&conflict={conflict}", form);
                }
                async Task No(Task<HttpResponseMessage> call)
                {
                    var r = await call;
                    Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
                    Assert.Equal(EmergencyApi.NoIntoShownAlbum, (await Json(r)).GetProperty("error").GetString());
                }
                // Aus dem ausgenommenen Ordner in einen, den die Galerie zeigt: verschoben, kopiert, als Ordner
                await No(Move(hidden + "/a.jpg", seen + "/a.jpg"));
                await No(Move(hidden + "/a.jpg", seen + "/a.jpg", copy: true));
                await No(Move(hidden + "/Tief", seen + "/Tief"));
                // Der ausgenommene Ordner selbst unter anderem Namen, und ein anderer Dateityp durch Umbenennen
                await No(Move(hidden, "Sichtbar-" + x));
                await No(Move(hidden + "/c.png", seen + "/c.jpg"));
                // Kopie eines gezeigten Fotos, Hochladen, Auspacken, Papierkorb
                await No(Move(seen + "/schon.jpg", more + "/schon.jpg", copy: true));
                await No(Upload(seen, "neu.jpg"));
                await No(b.PostAsJsonAsync("/api/files/archive/extract", new { path = hidden + "/archiv.zip", target = seen }));
                await No(b.PostAsJsonAsync("/api/files/trash/restore", new { ids = new[] { trashed } }));
                Assert.Equal(before, Shown().Select(p => p.Ref).Order());
                Assert.NotNull(FileStore.Get(db, hidden + "/Tief/b.jpg"));

                // Frei: zwischen gezeigten Ordnern, was der Filter nicht trifft (auch im ungeteilten Album), im ausgenommenen Ordner
                Assert.Equal(HttpStatusCode.OK, (await Move(seen + "/schon.jpg", more + "/schon.jpg")).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await Move(hidden + "/c.png", seen + "/c.png")).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await Move(hidden + "/notiz.txt", seen + "/notiz.txt")).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await Upload(hidden, "neu.jpg")).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await Move(hidden + "/a.jpg", hidden + "/Tief/a.jpg")).StatusCode);
                Assert.Equal(before, Shown().Select(p => p.Ref).Order());

                // Filter nach Aufnahmedaten: Sind sie noch nicht gelesen, könnte das Album das Foto zeigen
                albums.Update(album, null, Rule("camera", "Nikon"));
                await No(Upload(seen, "kamera.jpg"));
                Assert.Equal(HttpStatusCode.OK, (await Move(more + "/schon.jpg", seen + "/schon.jpg")).StatusCode);
                FileMeta.Refresh(space, hidden + "/Tief/a.jpg");
                Assert.Equal(HttpStatusCode.OK, (await Move(hidden + "/Tief/a.jpg", seen + "/a.jpg")).StatusCode);
                // Ein anderes Foto an der Stelle eines gezeigten
                await No(Upload(seen, "a.jpg", "replace"));
                Assert.Equal(HttpStatusCode.Forbidden, (await b.PutAsJsonAsync($"/api/gallery/albums/{album}", new { rule = Rule("type", "PNG") })).StatusCode);
            });
            // Anna selbst legt weiter ab, auch mit geteiltem Album
            albums.Update(album, null, Rule("type", "JPG"));
            Assert.Equal(HttpStatusCode.OK, (await (await Browser("anna")).PostAsJsonAsync("/api/files/move", new { from = hidden + "/Tief", to = seen + "/Tief", copy = false })).StatusCode);
            Assert.True(Shown().Count > before.Count);
            // Sieht das Album niemand sonst, ist auch die Notfallsitzung frei
            albums.Delete(album);
            await InSession("Smart frei", async b =>
                Assert.Equal(HttpStatusCode.OK, (await b.PostAsJsonAsync("/api/files/move", new { from = hidden + "/neu.jpg", to = seen + "/neu.jpg", copy = false })).StatusCode));
        }
        finally
        {
            space.UpdateSettings(s => s.PhotoExcludes = excludes);
            albums.Delete(album); albums.Delete(alone);
        }
    }

    /// <summary>Ein neues Foto in einem Galerie-Ordner zählt für geteilte Smart-Alben nach Quelle und Dateityp, ungeteilte zählen nicht.</summary>
    [Fact]
    public void Neues_Foto_im_Galerie_Ordner_zaehlt_fuer_geteilte_Smart_Alben()
    {
        var space = Get<Spaces>().Get(Id("anna"));
        var albums = Get<AlbumStore>();
        bool Grows(string source, string to = "a_bearbeitet.jpg") => AlbumApi.ShownWouldGrow(space, Get<ServerConfig>(), albums, source, "a.jpg", to);
        var id = albums.Create(Id("anna"), "Quelle", Album.Smart, JsonSerializer.Serialize(new { cols = new[] { "source", "year" }, sel = new[] { new[] { "ext:eins" }, new[] { "2020" } } }));
        try
        {
            Assert.False(Grows("eins"));
            albums.SetMembers(id, [Id("cleo")]);
            Assert.True(Grows("eins"));
            Assert.False(Grows("zwei"));
            Assert.False(Grows("eins", "a.xmp"));
        }
        finally { albums.Delete(id); }
    }

    private static string Rule(params (string Attr, string Value)[] by) =>
        JsonSerializer.Serialize(new { cols = by.Select(x => x.Attr), sel = by.Select(x => new[] { x.Value }) });

    private static async Task Refused(Task<HttpResponseMessage> call)
    {
        var r = await call;
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        Assert.Equal(EmergencyApi.NoIntoShownAlbum, (await Json(r)).GetProperty("error").GetString());
    }

    private static async Task Works(Task<HttpResponseMessage> call) => Assert.Equal(HttpStatusCode.OK, (await call).StatusCode);

    /// <summary>
    /// In einer Notfallsitzung bekommt kein Foto Angaben, durch die es ein geteiltes Smart-Album erst zeigte - einzeln oder in einer
    /// Auswahl, mit und ohne Schreiben in die Datei. Alles andere lässt sich weiter eintragen.
    /// </summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Notfallsitzung_bringt_kein_Foto_durch_Angaben_in_ein_geteiltes_Smart_Album(bool toFile)
    {
        var x = Guid.NewGuid().ToString("N")[..6];
        string seen = "Angaben-" + x, hidden = "Verborgen-" + x;
        var space = Get<Spaces>().Get(Id("anna"));
        var (db, albums) = (space.Db, Get<AlbumStore>());
        string a = seen + "/a.jpg", b5 = seen + "/b.jpg", raw = seen + "/c.nef", twin = seen + "/c.dng", away = hidden + "/d.jpg";
        foreach (var f in new[] { seen, hidden }) await Folder("anna", f);
        foreach (var f in new[] { a, b5, away }) FileStore.Put(db, f, FileMetaTests.ExifJpeg(), "image/jpeg");
        foreach (var f in new[] { raw, twin }) FileStore.Put(db, f, "kein echtes RAW"u8.ToArray(), null);
        var rated = seen + "/e.jpg";
        FileStore.Put(db, rated, PhotoMeta.WriteJpeg(FileMetaTests.ExifJpeg(), new PhotoMeta.Fields(Rating: 5)), "image/jpeg");
        foreach (var f in new[] { a, b5, raw, twin, away, rated }) FileMeta.Refresh(space, f);
        var (excludes, write) = (space.Settings.PhotoExcludes.ToList(), space.Settings.PhotoWriteXmp);
        space.UpdateSettings(s => { s.PhotoExcludes = [.. excludes, hidden]; s.PhotoWriteXmp = toFile; });
        var stars = albums.Create(Id("anna"), "Fünf Sterne", Album.Smart, Rule(("rating", "5")));
        var family = albums.Create(Id("anna"), "Familie", Album.Smart, Rule(("keyword", "Familie"), ("rating", "3")));
        var dng = albums.Create(Id("anna"), "DNG", Album.Smart, Rule(("type", "DNG"), ("rating", "4")));
        FileMeta.Row? Row(string path) => FileMeta.List(db, null).FirstOrDefault(m => m.Path == path);
        async Task<List<(string? Id, string? Error)>> Info(HttpClient c, object body)
        {
            var r = await c.PostAsJsonAsync("/api/gallery/info", body);
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            await GalleryInfo.AllPending();
            return (await Json(r)).GetProperty("failed").EnumerateArray().Select(f => (f.GetProperty("id").GetString(), f.GetProperty("error").GetString())).ToList();
        }
        try
        {
            Assert.Empty(await Info(await Browser("anna"), new { items = new[] { b5 }, rating = 5 }));
            Assert.Empty(await Info(await Browser("anna"), new { items = new[] { rated }, rating = 1 }));
            foreach (var id in new[] { stars, family, dng }) albums.SetMembers(id, [Id("cleo")]);
            await InSession("Angaben", async b =>
            {
                // In einer Auswahl bleibt nur das Foto, wie es ist, das dazukäme
                Assert.Equal([(a, EmergencyApi.NoIntoShownAlbum)], await Info(b, new { items = new[] { a, b5, away }, rating = 5 }));
                Assert.Null(Row(a)!.Rating);
                Assert.Equal(5, Row(away)!.Rating);   // zeigt die Galerie nicht
                // Was kein Filter trifft, geht; das zweite von zwei nötigen Merkmalen nicht mehr
                Assert.Empty(await Info(b, new { items = new[] { a }, title = "Am See", addKeywords = new[] { "Familie" } }));
                Assert.Equal([(a, EmergencyApi.NoIntoShownAlbum)], await Info(b, new { items = new[] { a }, rating = 3 }));
                Assert.Empty(await Info(b, new { items = new[] { a }, rating = 2 }));
                Assert.Equal((2, "Am See", "Familie"), (Row(a)!.Rating, Row(a)!.Title, Row(a)!.Keywords));
                // Aus dem Album heraus geht, zurück nicht mehr
                Assert.Empty(await Info(b, new { items = new[] { b5 }, rating = 1 }));
                Assert.Equal([(b5, EmergencyApi.NoIntoShownAlbum)], await Info(b, new { items = new[] { b5 }, rating = 5 }));
                if (!toFile)
                {
                    // Nur in dmOffice herabgestuft: am neuen Ort gälten wieder die fünf Sterne aus der Datei
                    await Refused(b.PostAsJsonAsync("/api/files/move", new { from = rated, to = seen + "/anderswo.jpg", copy = false }));
                    Assert.NotNull(FileStore.Get(db, rated));
                    return;
                }

                // RAW: Die Sidecar-Datei gilt auch für das Foto gleichen Namens daneben
                Assert.Equal([(raw, EmergencyApi.NoIntoShownAlbum)], await Info(b, new { items = new[] { raw }, rating = 4 }));
                Assert.Empty(await Info(b, new { items = new[] { raw }, rating = 1 }));
                Assert.Equal(1, Row(raw)!.Rating);
                // Auch nicht, wenn die Sidecar-Datei selbst ersetzt, dazugelegt oder entfernt wird
                var xmp = System.Text.Encoding.UTF8.GetBytes(PhotoMeta.WriteXmp(null, new PhotoMeta.Fields(Rating: 5), packet: true));
                async Task<HttpResponseMessage> Upload(string dir, string name)
                {
                    using var form = new MultipartFormDataContent { { new ByteArrayContent(xmp), "file", name } };
                    return await b.PostAsync($"/api/files/upload?path={dir}&conflict=replace", form);
                }
                await Refused(Upload(seen, "c.xmp"));
                await Refused(Upload(seen, "c.nef.xmp"));
                await Works(Upload(seen, "fremd.xmp"));
                await Works(Upload(hidden, "c.nef.xmp"));
                await Refused(b.PostAsJsonAsync("/api/files/move", new { from = hidden + "/c.nef.xmp", to = seen + "/c.nef.xmp", copy = false }));
                Assert.Equal(1, Row(raw)!.Rating);
                // Ebenso wenig wandert das RAW neben eine Sidecar-Datei, die ihm andere Angaben gäbe
                await Folder("anna", seen + "/Neben");
                FileStore.Put(db, seen + "/Neben/c.nef.xmp", xmp, null);
                await Refused(b.PostAsJsonAsync("/api/files/move", new { from = raw, to = seen + "/Neben/c.nef", copy = false }));
                Assert.NotNull(FileStore.Get(db, raw));
            });
            // Anna selbst vergibt weiter jede Bewertung
            Assert.Empty(await Info(await Browser("anna"), new { items = new[] { a }, rating = 5 }));
            Assert.Equal(5, Row(a)!.Rating);
        }
        finally
        {
            space.UpdateSettings(s => { s.PhotoExcludes = excludes; s.PhotoWriteXmp = write; });
            foreach (var id in new[] { stars, family, dng }) albums.Delete(id);
        }
    }

    /// <summary>Annas Ablage mit einem geteilten Smart-Album „Bewertung 5“ und einer Notfallsitzung von Ben darin.</summary>
    private async Task WithFiveStars(string name, bool toFile, Action<UserSpace> prepare, Func<HttpClient, UserSpace, Task> test)
    {
        var space = Get<Spaces>().Get(Id("anna"));
        var albums = Get<AlbumStore>();
        var write = space.Settings.PhotoWriteXmp;
        space.UpdateSettings(s => s.PhotoWriteXmp = toFile);
        var album = albums.Create(Id("anna"), "Fünf Sterne", Album.Smart, Rule(("rating", "5")));
        try
        {
            prepare(space);
            albums.SetMembers(album, [Id("cleo")]);
            await InSession(name, b => test(b, space));
        }
        finally
        {
            space.UpdateSettings(s => s.PhotoWriteXmp = write);
            albums.Delete(album);
        }
    }

    private static byte[] Stars(int rating) => PhotoMeta.WriteJpeg(FileMetaTests.ExifJpeg(), new PhotoMeta.Fields(Rating: rating));
    private static byte[] StarsXmp(int rating) => System.Text.Encoding.UTF8.GetBytes(PhotoMeta.WriteXmp(null, new PhotoMeta.Fields(Rating: rating), packet: true));
    private static int? RatingOf(UserSpace space, string path)
    {
        FileMeta.Refresh(space, path);
        return FileMeta.List(space.Db, null).FirstOrDefault(m => m.Path == path)?.Rating;
    }
    private static Task<HttpResponseMessage> MoveTo(HttpClient b, string from, string to, bool copy = false) => b.PostAsJsonAsync("/api/files/move", new { from, to, copy });

    /// <summary>In einer Notfallsitzung bringt eine frühere Version eines Fotos oder seiner Sidecar-Datei es nicht in ein geteiltes Smart-Album.</summary>
    [Fact]
    public Task Notfallsitzung_holt_keine_fruehere_Version_in_ein_geteiltes_Smart_Album()
    {
        var dir = "Versionen-" + Guid.NewGuid().ToString("N")[..6];
        string best = dir + "/best.jpg", plain = dir + "/plain.jpg", raw = dir + "/c.nef", xmp = dir + "/c.xmp", raw2 = dir + "/d.nef", xmp2 = dir + "/d.nef.xmp";
        return WithFiveStars("Versionen", true, space =>
        {
            FileStore.EnsureDir(space.Db, dir);
            foreach (var (path, before) in new[] { (best, 5), (plain, 3) })
                foreach (var r in new[] { before, 1 }) FileStore.Put(space.Db, path, Stars(r), "image/jpeg");
            foreach (var path in new[] { raw, raw2 }) FileStore.Put(space.Db, path, "kein echtes RAW"u8.ToArray(), null);
            foreach (var (path, before) in new[] { (xmp, 5), (xmp2, 3) })
                foreach (var r in new[] { before, 1 }) FileStore.Put(space.Db, path, StarsXmp(r), null);
            foreach (var path in new[] { best, plain, raw, raw2 }) Assert.Equal(1, RatingOf(space, path));
        }, async (b, space) =>
        {
            Task<HttpResponseMessage> Restore(string path) =>
                b.PostAsJsonAsync("/api/files/versions/restore", new { path, id = Assert.Single(FileStore.Versions(space.Db, FileStore.Get(space.Db, path)!.FileId)).Id });
            await Refused(Restore(best));
            await Refused(Restore(xmp));
            Assert.Equal((1, 1), (RatingOf(space, best), RatingOf(space, raw)));
            // Was der Filter nicht trifft, kommt zurück
            await Works(Restore(plain));
            await Works(Restore(xmp2));
            Assert.Equal((3, 3), (RatingOf(space, plain), RatingOf(space, raw2)));
        });
    }

    /// <summary>
    /// Angaben nur in dmOffice hängen am Ort: In einer Notfallsitzung lässt sich ein solches Foto verschieben, wenn das geteilte
    /// Smart-Album es auch nach den Angaben in der Datei nicht zeigt.
    /// </summary>
    [Fact]
    public Task Notfallsitzung_verschiebt_Fotos_mit_Angaben_nur_in_dmOffice()
    {
        var x = Guid.NewGuid().ToString("N")[..6];
        string dir = "Titel-" + x, a = dir + "/a.jpg", b2 = dir + "/b.jpg", left = dir + "/frei.jpg", best = dir + "/best.jpg";
        return WithFiveStars("Titel", false, space =>
        {
            FileStore.EnsureDir(space.Db, dir);
            foreach (var path in new[] { a, b2 }) FileStore.Put(space.Db, path, FileMetaTests.ExifJpeg(), "image/jpeg");
            FileStore.Put(space.Db, best, Stars(5), "image/jpeg");
            PhotoMarks.Set(space.Db, a, new PhotoMeta.Fields(Title: "Am See"), null);
            PhotoMarks.Set(space.Db, best, new PhotoMeta.Fields(Rating: 1), null);
            PhotoMarks.Set(space.Db, left, new PhotoMeta.Fields(Rating: 5), null);   // von einem Foto, das dort einmal lag
            foreach (var path in new[] { a, b2, best }) FileMeta.Refresh(space, path);
        }, async (b, space) =>
        {
            await Works(MoveTo(b, a, dir + "/umbenannt.jpg"));
            Assert.Null(RatingOf(space, dir + "/umbenannt.jpg"));
            // An einem Ort, für den schon fünf Sterne vermerkt sind, und mit fünf Sternen in der Datei: nein
            await Refused(MoveTo(b, b2, left));
            await Refused(MoveTo(b, best, dir + "/anderswo.jpg"));
            await Refused(MoveTo(b, dir, "Titel2-" + x));
            Assert.True(FileStore.Delete(space.Db, best));
            PhotoMarks.Set(space.Db, b2, new PhotoMeta.Fields(Rating: 2), null);
            await Works(MoveTo(b, dir, "Titel2-" + x));
        });
    }

    /// <summary>
    /// In einer Notfallsitzung wandern ein RAW und seine Sidecar-Datei einzeln weiter, solange das Foto dadurch keine Angaben bekommt, mit
    /// denen es ein geteiltes Smart-Album zeigte - auch nicht die aus der Datei selbst.
    /// </summary>
    [Fact]
    public Task Notfallsitzung_verschiebt_RAW_und_Sidecar_Datei_einzeln()
    {
        var x = Guid.NewGuid().ToString("N")[..6];
        string dir = "Roh-" + x, to = dir + "/Ziel";
        return WithFiveStars("Roh", true, space =>
        {
            FileStore.EnsureDir(space.Db, to);
            FileStore.EnsureDir(space.Db, dir + "/Beide");
            foreach (var n in new[] { "/c", "/d", "/e" })
            {
                FileStore.Put(space.Db, dir + n + ".nef", "kein echtes RAW"u8.ToArray(), null);
                FileStore.Put(space.Db, dir + n + ".xmp", StarsXmp(1), null);
                Assert.Equal(1, RatingOf(space, dir + n + ".nef"));
            }
            // Fünf Sterne im Foto selbst, in der Sidecar-Datei nur einer
            foreach (var n in new[] { "/best", "/Beide/best" })
            {
                FileStore.Put(space.Db, dir + n + ".nef", Stars(5), null);
                FileStore.Put(space.Db, dir + n + ".xmp", StarsXmp(1), null);
                Assert.Equal(1, RatingOf(space, dir + n + ".nef"));
            }
        }, async (b, space) =>
        {
            // Erst das Foto, dann die Sidecar-Datei, und umgekehrt; das Foto allein unter anderem Namen
            await Works(MoveTo(b, dir + "/c.nef", to + "/c.nef"));
            await Works(MoveTo(b, dir + "/c.xmp", to + "/c.xmp"));
            await Works(MoveTo(b, dir + "/d.xmp", to + "/d.xmp"));
            await Works(MoveTo(b, dir + "/d.nef", to + "/d.nef"));
            await Works(MoveTo(b, dir + "/e.nef", dir + "/e2.nef"));
            Assert.Equal((1, 1), (RatingOf(space, to + "/c.nef"), RatingOf(space, to + "/d.nef")));

            // Ohne die Sidecar-Datei gälten die fünf Sterne im Foto
            await Refused(MoveTo(b, dir + "/best.nef", to + "/best.nef"));
            await Refused(MoveTo(b, dir + "/best.nef", to + "/best.nef", copy: true));
            await Refused(MoveTo(b, dir + "/best.xmp", to + "/best.xmp"));
            await Refused(MoveTo(b, dir + "/best.xmp", dir + "/anders.xmp"));
            Assert.Equal(1, RatingOf(space, dir + "/best.nef"));
            // Mit dem ganzen Ordner bleiben sie zusammen, auch wenn er einen anderen ersetzt; eine Kopie der Sidecar-Datei schadet nicht
            await Works(MoveTo(b, dir + "/best.xmp", to + "/best.xmp", copy: true));
            await Works(MoveTo(b, dir + "/Beide", dir + "/Beide2"));
            Assert.Equal(1, RatingOf(space, dir + "/Beide2/best.nef"));
            FileStore.EnsureDir(space.Db, dir + "/Allein");
            FileStore.Put(space.Db, dir + "/Allein/best.xmp", StarsXmp(1), null);
            Assert.True(FileStore.Delete(space.Db, to + "/best.xmp"));
            FileStore.EnsureDir(space.Db, "Aus-" + x);
            FileStore.Put(space.Db, "Aus-" + x + "/best.nef", Stars(5), null);
            FileStore.Put(space.Db, "Aus-" + x + "/best.nef.xmp", StarsXmp(1), null);
            FileMeta.Refresh(space, "Aus-" + x + "/best.nef");
            Assert.True(FileStore.Delete(space.Db, "Aus-" + x + "/best.nef.xmp"));
            var excludes = space.Settings.PhotoExcludes.ToList();
            space.UpdateSettings(s => s.PhotoExcludes = [.. excludes, "Aus-" + x]);
            try
            {
                FileMeta.Refresh(space, "Aus-" + x + "/best.nef");
                await Refused(b.PostAsJsonAsync("/api/files/move", new { from = "Aus-" + x, to = dir + "/Allein", copy = false, conflict = "replace" }));
            }
            finally { space.UpdateSettings(s => s.PhotoExcludes = excludes); }
        });
    }

    /// <summary>
    /// Löscht eine Notfallsitzung eine Auswahl, kommt es auf ihre Reihenfolge nicht an: Ein Foto geht mit seiner Sidecar-Datei. Bliebe es
    /// ohne sie zurück und zeigte es dadurch ein geteiltes Smart-Album, wird nichts gelöscht.
    /// </summary>
    [Fact]
    public Task Notfallsitzung_loescht_eine_Auswahl_ganz_oder_gar_nicht()
    {
        var dir = "Weg-" + Guid.NewGuid().ToString("N")[..6];
        return WithFiveStars("Weg", true, space =>
        {
            FileStore.EnsureDir(space.Db, dir);
            foreach (var n in new[] { "/a.jpg", "/b.jpg" }) FileStore.Put(space.Db, dir + n, FileMetaTests.ExifJpeg(), "image/jpeg");
            foreach (var n in new[] { "/c", "/d" })
            {
                FileStore.Put(space.Db, dir + n + ".nef", Stars(5), null);
                FileStore.Put(space.Db, dir + n + ".xmp", StarsXmp(1), null);
                Assert.Equal(1, RatingOf(space, dir + n + ".nef"));
            }
        }, async (b, space) =>
        {
            Task<HttpResponseMessage> Delete(params string[] names) => b.PostAsJsonAsync("/api/files/delete", new { paths = names.Select(n => dir + n) });
            var r = await Delete("/a.jpg", "/c.xmp", "/c.nef");
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            Assert.Equal(3, (await Json(r)).GetProperty("trash").GetArrayLength());
            r = await Delete("/b.jpg", "/d.xmp");
            Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
            Assert.Equal(EmergencyApi.NoGoneFromShownAlbum, (await Json(r)).GetProperty("error").GetString());
            Assert.Equal(["b.jpg", "d.nef", "d.xmp"], FileStore.Children(space.Db, dir).Select(f => f.Name).Order());
            await Works(Delete("/d.nef"));
            await Works(Delete("/d.xmp"));
        });
    }

    /// <summary>
    /// In einer Notfallsitzung kommt keine neue Quelle in die Galerie, aus der ein geteiltes Smart-Album wachsen könnte: kein Galerie-Ordner,
    /// kein Lauf eines Importprofils (auch nicht über eine Datei in seinem Quellordner), keine aufgehobene Foto-Ausnahme.
    /// </summary>
    [Fact]
    public async Task Notfallsitzung_oeffnet_geteilten_Smart_Alben_keine_neue_Quelle()
    {
        var x = Guid.NewGuid().ToString("N")[..6];
        string inbox = "Eingang-" + x, target = "Sortiert-" + x;
        var space = Get<Spaces>().Get(Id("anna"));
        var (db, albums, config) = (space.Db, Get<AlbumStore>(), Get<ServerConfig>());
        foreach (var f in new[] { inbox, target, "Sonst-" + x }) await Folder("anna", f);
        var root = Directory.CreateTempSubdirectory("dmnotfall").FullName;
        var (mounts, sources, imports, excludes) = (config.Current.ExternalFolders, GalleryFolders.Of(db), ImportProfiles.Of(db), space.Settings.PhotoExcludes.ToList());
        var album = albums.Create(Id("anna"), "Gezeigt", Album.Smart, Rule(("type", "JPG")));
        try
        {
            foreach (var d in new[] { "eins", "zwei", "drei" }) Directory.CreateDirectory(Path.Combine(root, d));
            config.Update(s => s.ExternalFolders = [new DmOffice.Storage.ExternalFolderDef { Id = "nf" + x, Name = "Archiv", Path = root }]);
            var there = new GallerySource { Mount = "nf" + x, Path = "eins", Watch = false };
            GalleryFolders.Save(db, [there]);
            var profile = new ImportProfile { Name = "Kamera", Sources = [new("", inbox)], Target = target, Folders = "{exif_year}", Names = "{original_name}" };
            ImportProfiles.Save(db, [profile]);
            space.UpdateSettings(s => s.PhotoExcludes = [.. excludes, inbox, "ext:" + there.Id + "/eins/privat"]);
            albums.SetMembers(album, [Id("cleo")]);
            await InSession("Quellen", async b =>
            {
                Task<HttpResponseMessage> Add(string path) => b.PostAsJsonAsync("/api/gallery/sources", new { mount = "nf" + x, path });
                Task<HttpResponseMessage> Change(object body) => b.PutAsJsonAsync("/api/gallery/sources/" + there.Id, body);
                Task<HttpResponseMessage> Scan() => b.PostAsync($"/api/gallery/sources/{there.Id}/scan", null);
                Task<HttpResponseMessage> Relink() => b.PostAsJsonAsync($"/api/gallery/sources/{there.Id}/relink", new { mount = "nf" + x, path = "drei" });
                Task<HttpResponseMessage> Run() => b.PostAsync($"/api/gallery/imports/{profile.Id}/run", null);
                Task<HttpResponseMessage> Excludes(params string[] add) => b.PutAsJsonAsync("/api/files/photo-excludes", new { folders = excludes.Concat(add) });
                async Task<HttpResponseMessage> Upload(string name)
                {
                    using var form = new MultipartFormDataContent { { new ByteArrayContent([0xFF, 0xD8, 0xFF, 0xD9]), "file", name } };
                    return await b.PostAsync($"/api/files/upload?path={inbox}&conflict=fail", form);
                }
                string ext = "ext:" + there.Id + "/eins/privat";

                await Refused(Add("zwei"));
                await Refused(Change(new { watch = true }));
                await Refused(Scan());
                await Refused(Relink());
                // Umstellen der Sidecar-Dateien liest den ganzen Ordner neu ein, auch was seit dem letzten Mal dazukam
                await Refused(Change(new { sidecars = false }));
                var only = Assert.Single(GalleryFolders.Of(db));
                Assert.Equal(("eins", false, true), (only.Path, only.Watch, only.Sidecars));
                // Ein überwachter Ordner nimmt Neues ohnehin auf, und der Filter fragt nach keiner Angabe
                there.Watch = true;
                GalleryFolders.Save(db, [there]);
                await Works(Change(new { sidecars = false }));
                (there.Watch, there.Sidecars) = (false, false);
                GalleryFolders.Save(db, [there]);

                await Refused(Run());
                Assert.False(ImportProfileJob.IsRunning(Id("anna"), profile.Id));
                // Der Quellordner ist aus der Galerie ausgenommen, aber der Hintergrund sortierte das Foto gleich hinein
                await Refused(Upload("neu.jpg"));
                await Works(Upload("neu.png"));
                ImportProfiles.Save(db, [new ImportProfile { Id = profile.Id, Name = "Kamera", Sources = profile.Sources, Target = target, Active = false }]);
                await Works(Upload("ruht.jpg"));
                ImportProfiles.Save(db, [profile]);
                JobControl.Pause(Id("anna"), Activity.GalleryImport);
                await Refused(b.PostAsJsonAsync("/api/activity/control", new { kind = Activity.GalleryImport, action = "resume" }));
                Assert.True(JobControl.Paused(Id("anna"), Activity.GalleryImport));

                // Ausnahmen: weniger nicht, mehr und größere schon
                await Refused(Excludes(inbox));
                await Refused(Excludes(ext));
                await Refused(Excludes(inbox + "/Tief", ext));
                Assert.Contains(inbox, space.Settings.PhotoExcludes);
                await Works(Excludes(inbox, ext, "Sonst-" + x));
                await Works(Excludes(inbox, "ext:" + there.Id + "/eins", "Sonst-" + x));

                // Der Filter lässt nur den vorhandenen Galerie-Ordner zu: alles andere ist frei
                albums.Update(album, null, Rule(("source", "ext:" + there.Id), ("rating", "5")));
                await Refused(Scan());
                await Refused(Change(new { sidecars = true }));
                await Refused(Excludes(inbox));
                await Works(Excludes("ext:" + there.Id + "/eins"));
                await Works(Add("zwei"));
                await Works(Run());
                await Works(Upload("frei.jpg"));
            });
            // Anna selbst
            albums.Update(album, null, Rule(("type", "JPG")));
            var anna = await Browser("anna");
            await Works(anna.PostAsJsonAsync("/api/gallery/sources", new { mount = "nf" + x, path = "drei" }));
            await Works(anna.PostAsync($"/api/gallery/imports/{profile.Id}/run", null));
            await Works(anna.PutAsJsonAsync("/api/files/photo-excludes", new { folders = excludes }));
        }
        finally
        {
            albums.Delete(album);
            JobControl.Resume(Id("anna"), Activity.GalleryImport);
            ImportProfiles.Save(db, imports);
            GalleryFolders.Save(db, sources);
            config.Update(s => s.ExternalFolders = mounts);
            space.UpdateSettings(s => s.PhotoExcludes = excludes);
            try { Directory.Delete(root, true); } catch (IOException) { /* wird noch eingelesen */ }
        }
    }

    /// <summary>In einer Notfallsitzung wandert keine Notiz und kein Notizordner in einen Notizordner, der mit anderen geteilt ist.</summary>
    [Fact]
    public async Task Notfallsitzung_legt_nichts_in_geteilte_Notizordner()
    {
        var x = Guid.NewGuid().ToString("N")[..6];
        var anna = _fx.As("anna");
        async Task<string> NoteFolder(HttpClient c, string name, string? parent = null) =>
            (await Json(await c.PostAsJsonAsync("/api/notes/folders", new { name, parent }))).GetProperty("id").GetString()!;
        async Task<long> Note(HttpClient c, string folder) => (await Json(await c.PostAsJsonAsync("/api/notes", new { folder }))).GetProperty("id").GetInt64();
        var shared = await NoteFolder(anna, "Geteilt-" + x);
        var inner = await NoteFolder(anna, "Innen", shared);
        var own = await NoteFolder(anna, "Privat-" + x);
        var other = await NoteFolder(anna, "Sonst-" + x);
        var note = await Note(anna, own);
        var inShared = await Note(anna, shared);
        Assert.Equal(HttpStatusCode.OK, (await anna.PutAsJsonAsync($"/api/notes/shares/{shared}", new { members = new[] { Id("ben") }, readOnly = Array.Empty<string>() })).StatusCode);
        // Ben teilt einen eigenen Notizordner mit Anna
        var bens = await NoteFolder(_fx.As("ben"), "Bens-" + x);
        Assert.Equal(HttpStatusCode.OK, (await _fx.As("ben").PutAsJsonAsync($"/api/notes/shares/{bens}", new { members = new[] { Id("anna") }, readOnly = Array.Empty<string>() })).StatusCode);
        var db = NotesDb.Of(Get<Spaces>().Get(Id("anna")));
        await InSession("Notizen", async b =>
        {
            Task<HttpResponseMessage> Put(long id, string folder) => b.PutAsJsonAsync($"/api/notes/{id}/meta", new { folder });
            Task<HttpResponseMessage> MoveFolder(string id, string parent) => b.PostAsJsonAsync($"/api/notes/folders/{id}/move", new { parent });
            // Eine Notiz aus den übrigen Notizen: nicht in den geteilten Ordner, nicht in einen darunter, nicht in Bens Ordner
            Assert.Equal(HttpStatusCode.Forbidden, (await Put(note, shared)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await Put(note, inner)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await Put(note, bens)).StatusCode);
            Assert.Equal(own, db.GetNote(note)!.Folder);
            // Ein Ordner ebenso
            Assert.Equal(HttpStatusCode.Forbidden, (await MoveFolder(own, shared)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await MoveFolder(own, inner)).StatusCode);
            Assert.Null(db.FolderParent(own));
            // Innerhalb des geteilten Ordners, heraus und zwischen ungeteilten Ordnern: ja
            Assert.Equal(HttpStatusCode.OK, (await Put(inShared, inner)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Put(inShared, other)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await Put(note, other)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await MoveFolder(own, other)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await MoveFolder(inner, other)).StatusCode);
        });
        // Anna selbst legt hinein, was sie will
        Assert.Equal(HttpStatusCode.OK, (await (await Browser("anna")).PutAsJsonAsync($"/api/notes/{note}/meta", new { folder = shared })).StatusCode);
        Assert.Equal(shared, db.GetNote(note)!.Folder);
    }

    /// <summary>In einer Notfallsitzung wandert kein vorhandener Eintrag in eine Liste oder ein Adressbuch, das mit anderen geteilt ist.</summary>
    [Fact]
    public async Task Notfallsitzung_verschiebt_keine_Eintraege_in_Geteiltes()
    {
        var x = Guid.NewGuid().ToString("N")[..6];
        UserSpace anna = Get<Spaces>().Get(Id("anna")), ben = Get<Spaces>().Get(Id("ben"));
        var shares = Get<ShareStore>();
        var own = PimStore.CreateCollection(anna.Db, PimStore.Calendar, "nf-own-" + x, "Privat", null, "VTODO");
        var other = PimStore.CreateCollection(anna.Db, PimStore.Calendar, "nf-other-" + x, "Sonst", null, "VTODO");
        var shared = PimStore.CreateCollection(anna.Db, PimStore.Calendar, "nf-shared-" + x, "Geteilt", null, "VTODO");
        var bens = PimStore.CreateCollection(ben.Db, PimStore.Calendar, "nf-ben-" + x, "Bens Liste", null, "VTODO");
        var book = PimStore.CreateCollection(anna.Db, PimStore.AddressBook, "nf-book-" + x, "Adressen", null, "VCARD");
        var sharedBook = PimStore.CreateCollection(anna.Db, PimStore.AddressBook, "nf-sbook-" + x, "Geteilte Adressen", null, "VCARD");
        shares.Set(Id("anna"), shared.Id, [Id("ben")]);
        shares.Set(Id("anna"), sharedBook.Id, [Id("ben")]);
        shares.Set(Id("ben"), bens.Id, [Id("anna")]);
        var toBen = -shares.Of(Id("ben"), bens.Id)!.Id;
        static string Uri(JsonElement saved) => saved.GetProperty("id").GetString()![(saved.GetProperty("id").GetString()!.IndexOf('/') + 1)..];
        try
        {
            var uri = Uri(await Json(await _fx.As("anna").PostAsJsonAsync("/api/pim/tasks", new { list = own.Id, title = "Privates" })));
            var card = Uri(await Json(await _fx.As("anna").PostAsJsonAsync("/api/pim/contacts", new { book = book.Id, displayName = "Erika Muster" })));
            await InSession("Listen", async b =>
            {
                Task<HttpResponseMessage> Move(long to) => b.PostAsJsonAsync("/api/pim/tasks", new { list = own.Id, uri, title = "Privates", moveTo = to });
                // Nicht in die Liste, die Anna teilt, und nicht in die, die Ben mit ihr teilt
                Assert.Equal(HttpStatusCode.Forbidden, (await Move(shared.Id)).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden, (await Move(toBen)).StatusCode);
                Assert.NotNull(PimStore.Object(anna.Db, own.Id, uri));
                Assert.Null(PimStore.Object(anna.Db, shared.Id, uri));
                Assert.Null(PimStore.Object(ben.Db, bens.Id, uri));
                // Ein Kontakt nicht in das geteilte Adressbuch
                Assert.Equal(HttpStatusCode.Forbidden, (await b.PostAsJsonAsync("/api/pim/contacts", new { book = book.Id, uri = card, displayName = "Erika Muster", moveTo = sharedBook.Id })).StatusCode);
                Assert.NotNull(PimStore.Object(anna.Db, book.Id, card));
                // Zwischen ungeteilten Listen und Neues in der geteilten Liste: ja
                Assert.Equal(HttpStatusCode.OK, (await Move(other.Id)).StatusCode);
                Assert.Equal(HttpStatusCode.OK, (await b.PostAsJsonAsync("/api/pim/tasks", new { list = shared.Id, title = "Neu" })).StatusCode);
            });
            // Anna selbst verschiebt, wohin sie will
            Assert.Equal(HttpStatusCode.OK, (await (await Browser("anna")).PostAsJsonAsync("/api/pim/tasks", new { list = other.Id, uri, title = "Privates", moveTo = shared.Id })).StatusCode);
        }
        finally
        {
            shares.Set(Id("anna"), shared.Id, []);
            shares.Set(Id("anna"), sharedBook.Id, []);
            shares.Set(Id("ben"), bens.Id, []);
        }
    }

    /// <summary>Wer aus dem Paket genommen wird, verliert auch den schon gewährten Zugang: Notfallsitzung und hinzugefügte Ordnerfreigabe.</summary>
    [Fact]
    public async Task Entfernter_Berechtigter_verliert_gewaehrten_Zugang()
    {
        var folder = await Folder("anna", "Entzug-" + Guid.NewGuid().ToString("N")[..6]);
        var store = Get<EmergencyStore>();
        var shares = Get<FolderShareStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage { Name = "Entzug", Account = true, Folders = [folder], Requesters = [Id("cleo"), Id("dora")], WaitDays = 1 });
        try
        {
            var cleo = store.Ask(p.Id, Id("cleo"));
            var dora = store.Ask(p.Id, Id("dora"));
            Get<EmergencyService>().Tick(DateTime.UtcNow.AddDays(2));
            Assert.True(store.MayEnter(dora.Id, Id("anna")));
            Assert.Contains(Id("dora"), shares.Of(Id("anna"), folder)!.Members);

            // Anna nimmt Dora heraus (im Browser, wie im Dialog)
            var saved = await (await Browser("anna")).PutAsJsonAsync("/api/emergency/packages", new
            {
                id = p.Id, name = "Entzug", account = true, folders = new[] { folder }, requesters = new[] { Id("cleo") }, waitDays = 1,
            });
            Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
            Assert.Equal(EmergencyRequest.Revoked, store.Request(dora.Id)!.State);
            Assert.False(store.MayEnter(dora.Id, Id("anna")));
            Assert.DoesNotContain(Id("dora"), shares.Of(Id("anna"), folder)!.Members);
            // Dora erfährt davon
            var chat = Get<DmOffice.Chat.ChatStore>();
            var room = DmOffice.Chat.Pukki.RoomOf(chat, Id("dora"));
            Assert.NotNull(room);
            Assert.Contains(chat.Messages(Id("dora"), room!.Value, limit: 50), m => (m.Text ?? "").Contains("„Entzug“ zurückgenommen"));
            // Cleo bleibt im Paket und behält den Zugang
            Assert.Equal(EmergencyRequest.Granted, store.Request(cleo.Id)!.State);
            Assert.True(store.MayEnter(cleo.Id, Id("anna")));
            Assert.Contains(Id("cleo"), shares.Of(Id("anna"), folder)!.Members);
        }
        finally { store.Delete(Id("anna"), p.Id); }
    }

    /// <summary>Auch eine Person ohne eigenes Konto erfährt, dass ihr Zugang beendet ist, wenn sie aus dem Paket genommen wird: per Mail.</summary>
    [Fact]
    public async Task Entfernte_Person_ohne_Konto_erfaehrt_es_per_Mail()
    {
        var folder = await Folder("anna", "Entzug-Mail-" + Guid.NewGuid().ToString("N")[..6]);
        var mails = new List<(string To, string Subject, string Text)>();
        EmergencyMail.Capture = (to, subject, text) => { lock (mails) mails.Add((to, subject, text)); };
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage
        {
            Name = "Entzug Mail", Folders = [folder], WaitDays = 1, LinkBase = "https://office.example", Requesters = [Id("cleo")],
            Contacts = [new EmergencyContact { Name = "Erika Entzug", Email = "erika.entzug@example.org" }],
        });
        string? account = null;
        try
        {
            var contact = Assert.Single(p.Contacts);
            var r = store.Ask(p.Id, EmergencyStore.ContactPrefix + contact.Id);
            Get<EmergencyService>().Tick(DateTime.UtcNow.AddDays(2));
            Assert.Equal(EmergencyRequest.Granted, store.Request(r.Id)!.State);
            account = store.Package(p.Id)!.Contacts[0].UserId;
            Assert.NotNull(account);

            // Anna nimmt die Person heraus (im Browser, wie im Dialog: ohne den Eintrag und ohne das für sie angelegte Konto)
            var saved = await (await Browser("anna")).PutAsJsonAsync("/api/emergency/packages", new
            {
                id = p.Id, name = "Entzug Mail", folders = new[] { folder }, requesters = new[] { Id("cleo") }, waitDays = 1,
            });
            Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
            Assert.Equal(EmergencyRequest.Revoked, store.Request(r.Id)!.State);
            bool Told() { lock (mails) return mails.Any(m => m.To == "erika.entzug@example.org" && m.Text.Contains("„Entzug Mail“ zurückgenommen")); }
            for (var i = 0; i < 50 && !Told(); i++) await Task.Delay(100);
            Assert.True(Told());
            // Ihr Link gilt nicht mehr und steht nicht in dieser Mail
            lock (mails) Assert.DoesNotContain(mails, m => m.Text.Contains("zurückgenommen") && m.Text.Contains("/n/"));
        }
        finally
        {
            EmergencyMail.Capture = null;
            store.Delete(Id("anna"), p.Id);
            if (account != null) { Get<UserStore>().Delete(account); store.Forget(account); }
        }
    }

    /// <summary>
    /// Wer als Person ohne Konto herausgenommen wird, verliert auch das für sie angelegte Konto unter den Berechtigten, selbst wenn der
    /// Aufruf es noch nennt. Andere Berechtigte bleiben, und ausdrücklich eintragen lässt sich das Konto danach wieder.
    /// </summary>
    [Fact]
    public async Task Entfernte_Person_ohne_Konto_verliert_auch_ihr_Konto_im_Paket()
    {
        var folder = await Folder("anna", "Entzug-Konto-" + Guid.NewGuid().ToString("N")[..6]);
        var store = Get<EmergencyStore>();
        var p = store.Save(Id("anna"), new EmergencyPackage
        {
            Name = "Entzug Konto", Folders = [folder], WaitDays = 1, Requesters = [Id("cleo")],
            Contacts = [new EmergencyContact { Name = "Erwin Entzug", Email = "" }, new EmergencyContact { Name = "Berta Bleibt", Email = "" }],
        });
        var accounts = new List<string>();
        try
        {
            var asked = p.Contacts.Select(c => store.Ask(p.Id, EmergencyStore.ContactPrefix + c.Id).Id).ToList();
            Get<EmergencyService>().Tick(DateTime.UtcNow.AddDays(2));
            var now = store.Package(p.Id)!.Contacts;
            accounts.AddRange(now.Select(c => c.UserId!));
            Assert.All(asked, r => Assert.Equal(EmergencyRequest.Granted, store.Request(r)!.State));
            var (gone, stays) = (now.Single(c => c.Name == "Erwin Entzug"), now.Single(c => c.Name == "Berta Bleibt"));
            var anna = await Browser("anna");
            Task<HttpResponseMessage> Save(string[] requesters, object[] contacts) => anna.PutAsJsonAsync("/api/emergency/packages",
                new { id = p.Id, name = "Entzug Konto", folders = new[] { folder }, requesters, contacts, waitDays = 1 });

            // Nur der Kontakt fehlt, das Konto steht noch unter den Berechtigten
            var bertas = new object[] { new { id = stays.Id, name = stays.Name, email = "" } };
            Assert.Equal(HttpStatusCode.OK, (await Save([Id("cleo"), gone.UserId!, stays.UserId!], bertas)).StatusCode);
            Assert.Equal(new[] { Id("cleo"), stays.UserId! }.Order(), store.Package(p.Id)!.Requesters.Order());
            Assert.Equal(EmergencyRequest.Revoked, store.Request(asked[p.Contacts.FindIndex(c => c.Id == gone.Id)])!.State);
            Assert.Equal(EmergencyRequest.Granted, store.Request(asked[p.Contacts.FindIndex(c => c.Id == stays.Id)])!.State);
            Assert.DoesNotContain(gone.UserId!, Get<FolderShareStore>().Of(Id("anna"), folder)?.Members ?? []);
            Assert.True(Get<UserStore>().ById(gone.UserId!)!.Locked);

            // Danach ausdrücklich als Benutzer eingetragen: ein gewöhnlicher Berechtigter, der beim nächsten Speichern bleibt
            for (var i = 0; i < 2; i++)
            {
                Assert.Equal(HttpStatusCode.OK, (await Save([Id("cleo"), gone.UserId!, stays.UserId!], bertas)).StatusCode);
                Assert.Contains(gone.UserId!, store.Package(p.Id)!.Requesters);
            }

            // Bliebe niemand übrig, ändert sich nichts
            Assert.Equal(HttpStatusCode.BadRequest, (await Save([stays.UserId!], [])).StatusCode);
            Assert.Equal(EmergencyRequest.Granted, store.Request(asked[p.Contacts.FindIndex(c => c.Id == stays.Id)])!.State);
            Assert.Single(store.Package(p.Id)!.Contacts);
        }
        finally
        {
            store.Delete(Id("anna"), p.Id);
            foreach (var a in accounts) { Get<UserStore>().Delete(a); store.Forget(a); }
        }
    }
}
