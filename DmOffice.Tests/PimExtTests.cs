using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using DmOffice.Chat;
using DmOffice.Core;
using DmOffice.Pim;
using DmOffice.Plugins;
using DmOffice.Sdk;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>Platzhalter für Zuständige (K4) ohne Server.</summary>
public class PimAssigneeTests
{
    [Fact]
    public void Platzhalter_erkennen_und_bilden()
    {
        Assert.True(PimAssignee.IsPlaceholder("fn:Elektrik"));
        Assert.False(PimAssignee.IsPlaceholder("ben"));
        Assert.False(PimAssignee.IsPlaceholder(null));
        Assert.Equal("Elektrik", PimAssignee.PlaceholderText("fn:Elektrik"));
        Assert.Equal("fn:Elektrik", PimAssignee.Placeholder("  Elektrik "));
        Assert.Null(PimAssignee.Placeholder("   "));
        Assert.Equal(3 + 80, PimAssignee.Placeholder(new string('x', 200))!.Length);
    }
}

/// <summary>
/// pimext (K1-K7): Schnittstellen für Plugins über den echten Server - Rechte (nie mehr als der Benutzer), Ereignisse (Fehler und
/// Langsamkeit der Empfänger stören CalDAV und Web nicht), Anspruch auf Listen, Freigaben, Meldungen, Abwesenheit.
/// </summary>
[Collection("server")]
public class PimExtTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public PimExtTests(ChatFixture fx) => _fx = fx;

    private T Get<T>() where T : notnull => _fx.Factory.Services.GetRequiredService<T>();

    // Projekte verlangt eine Sitzung (wie in ProjectApiTests), App-Passwörter reichen dort nicht
    private async Task<HttpClient> Session(string login)
    {
        var c = _fx.Factory.CreateClient(new() { HandleCookies = true });
        Assert.True((await c.PostAsJsonAsync("/api/auth/login", new { login, password = "geheim-123456" })).IsSuccessStatusCode);
        return c;
    }

    private static string Todo(string uid, string summary) =>
        $"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//test//EN\r\nBEGIN:VTODO\r\nUID:{uid}\r\nDTSTAMP:20261201T000000Z\r\nSUMMARY:{summary}\r\nEND:VTODO\r\nEND:VCALENDAR\r\n";

    private static HttpContext As(string userId) =>
        new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, userId)], "test")) };

    /// <summary>Empfänger für Tests: merkt sich Änderungen, wirft oder trödelt auf Wunsch.</summary>
    private sealed class Probe(string key) : IPimListener
    {
        public string Key => key;
        public readonly List<PimChange> Seen = new();
        public Action? Before;
        public void Changed(PimChange change)
        {
            Before?.Invoke();
            lock (Seen) Seen.Add(change);
        }
        public List<PimChange> For(string owner, long coll) { lock (Seen) return Seen.Where(c => c.OwnerId == owner && c.Collection == coll).ToList(); }
    }

    private T WithProbe<T>(Probe p, Func<T> run)
    {
        var hub = Get<PimEventHub>();
        hub.Add(p);
        try { return run(); } finally { hub.Remove(p); }
    }

    private async Task WithProbeAsync(Probe p, Func<Task> run)
    {
        var hub = Get<PimEventHub>();
        hub.Add(p);
        try { await run(); } finally { hub.Remove(p); }
    }

    // ---------------- K1: IPim ----------------

    [Fact]
    public void IPim_sieht_nur_Eigenes_und_Freigegebenes_mit_den_Rechten_der_Freigabe()
    {
        var pim = Get<IPim>();
        var anna = pim.For(_fx.Id("anna"), "probe");
        var ben = pim.For(_fx.Id("ben"), "probe");
        var list = anna.CreateCollection("PimExt Rechte", "#123456", "Beschreibung");
        Assert.True(list.Own && list.CanWrite);
        Assert.Equal("Beschreibung", list.Description);
        anna.Put(list.Id, "a.ics", Todo("a", "Eins"));

        // Fremd: gibt es nicht
        Assert.Null(ben.Collection(list.Id));
        Assert.Throws<KeyNotFoundException>(() => ben.Items(list.Id));
        Assert.Throws<KeyNotFoundException>(() => ben.Put(list.Id, "x.ics", Todo("x", "X")));
        Assert.DoesNotContain(ben.Collections(), c => c.OwnerId == _fx.Id("anna") && c.OwnerCollection == list.Id);

        // Nur lesen freigegeben: sehen ja, schreiben nein
        Get<ISharing>().For(_fx.Id("anna")).ShareList(list.Id, [_fx.Id("ben")], [_fx.Id("ben")]);
        var shared = ben.Collections().Single(c => c.OwnerId == _fx.Id("anna") && c.OwnerCollection == list.Id);
        Assert.True(shared.Id < 0);
        Assert.False(shared.Own || shared.CanWrite);
        Assert.Single(ben.Items(shared.Id));
        Assert.Throws<UnauthorizedAccessException>(() => ben.Put(shared.Id, "x.ics", Todo("x", "X")));
        Assert.Throws<UnauthorizedAccessException>(() => ben.Delete(shared.Id, "a.ics"));
        Assert.Throws<UnauthorizedAccessException>(() => ben.UpdateCollection(shared.Id, "Neu", null, null));
        Assert.Throws<UnauthorizedAccessException>(() => ben.DeleteCollection(shared.Id));

        // Schreibend freigegeben: Einträge ja, die Sammlung selbst bleibt Sache des Besitzers
        Get<ISharing>().For(_fx.Id("anna")).ShareList(list.Id, [_fx.Id("ben")]);
        Assert.True(ben.Collection(shared.Id)!.CanWrite);
        var etag = ben.Put(shared.Id, "b.ics", Todo("b", "Zwei"));
        Assert.Equal(2, anna.Items(list.Id).Count);
        // ETag passt nicht: nichts überschrieben
        var ex = Assert.Throws<InvalidOperationException>(() => ben.Put(shared.Id, "b.ics", Todo("b", "Drei"), ifMatch: "\"falsch\""));
        Assert.Equal("precondition", ex.Message);
        Assert.Contains("Zwei", anna.Item(list.Id, "b.ics")!.Data);
        ben.Put(shared.Id, "b.ics", Todo("b", "Drei"), ifMatch: etag);
        Assert.Contains("Drei", anna.Item(list.Id, "b.ics")!.Data);
        Assert.Throws<UnauthorizedAccessException>(() => ben.DeleteCollection(shared.Id));

        // Reservierte Sammlungen bekommt ein Plugin nie zu sehen
        var db = _fx.Space("anna").Db;
        var reserved = PimStore.Collections(db, PimStore.Calendar).Where(PimStore.IsReserved).Select(c => c.Id).ToHashSet();
        Assert.DoesNotContain(anna.Collections(), c => c.Own && reserved.Contains(c.Id));

        anna.DeleteCollection(list.Id);
        Assert.Null(anna.Collection(list.Id));
        Assert.Null(ben.Collection(shared.Id));
    }

    [Fact]
    public void Ohne_pimext_wirft_die_Schnittstelle_fuer_Plugins_der_Kern_arbeitet_weiter()
    {
        var before = Features.InReleaseOff.ToList();
        Features.Set(before.Append(Features.PimExt).Distinct());
        try
        {
            Assert.Throws<InvalidOperationException>(() => Get<IPim>().For(_fx.Id("anna"), "probe"));
            Assert.Throws<InvalidOperationException>(() => Get<IUserNotify>().Language(_fx.Id("anna")));
            Assert.Throws<InvalidOperationException>(() => Get<IAbsence>().Spans(_fx.Id("anna"), new DateOnly(2026, 12, 1), new DateOnly(2026, 12, 31)));
            Assert.Throws<InvalidOperationException>(() => Get<ISharing>().For(_fx.Id("anna")));
            // Kern (Projekte) nutzt dieselbe Klasse ohne Schalter
            Assert.NotNull(Get<PluginPim>().For(_fx.Id("anna"), "projects").Collections());
        }
        finally { Features.Set(before); }
    }

    // ---------------- K3: Ereignisse ----------------

    [Fact]
    public async Task Aenderungen_aus_CalDAV_und_Web_kommen_als_Ereignis_an()
    {
        var anna = Get<IPim>().For(_fx.Id("anna"), "probe");
        var list = anna.CreateCollection("PimExt Ereignisse", null, null);
        var uri = PimStore.Find(_fx.Space("anna").Db, list.Id)!.Uri;
        var p = new Probe("probeereignis");
        await WithProbeAsync(p, async () =>
        {
            // CalDAV
            var put = new HttpRequestMessage(HttpMethod.Put, $"/dav/calendars/anna/{uri}/dav1.ics") { Content = new StringContent(Todo("dav1", "Per CalDAV"), Encoding.UTF8, "text/calendar") };
            Assert.Equal(HttpStatusCode.Created, (await _fx.As("anna").SendAsync(put)).StatusCode);
            var seen = p.For(_fx.Id("anna"), list.Id);
            Assert.Contains(seen, c => c.Uri == "dav1.ics" && !c.CollectionDeleted);
            Assert.Contains(seen, c => c.ActorId == _fx.Id("anna"));
            // Weboberfläche
            var r = await _fx.As("anna").PostAsJsonAsync("/api/pim/tasks", new { list = list.Id, title = "Per Web" });
            Assert.True(r.IsSuccessStatusCode);
            Assert.True(p.For(_fx.Id("anna"), list.Id).Count >= 2);
            // CalDAV löschen
            var del = new HttpRequestMessage(HttpMethod.Delete, $"/dav/calendars/anna/{uri}/dav1.ics");
            Assert.Equal(HttpStatusCode.NoContent, (await _fx.As("anna").SendAsync(del)).StatusCode);
            // Liste löschen
            Assert.True((await _fx.As("anna").DeleteAsync($"/api/pim/collections/{list.Id}")).IsSuccessStatusCode);
            Assert.Contains(p.For(_fx.Id("anna"), list.Id), c => c.CollectionDeleted);
        });
    }

    [Fact]
    public async Task Fehler_und_Langsamkeit_eines_Empfaengers_stoeren_CalDAV_und_Web_nicht()
    {
        var hub = Get<PimEventHub>();
        var anna = Get<IPim>().For(_fx.Id("anna"), "probe");
        var list = anna.CreateCollection("PimExt Störer", null, null);
        var uri = PimStore.Find(_fx.Space("anna").Db, list.Id)!.Uri;
        var bad = new Probe("probefehler") { Before = () => throw new InvalidOperationException("kaputt") };
        var slow = new Probe("probelangsam") { Before = () => Thread.Sleep(3000) };
        var budget = hub.Budget;
        hub.Budget = TimeSpan.FromMilliseconds(200);
        try
        {
            await WithProbeAsync(bad, () => WithProbeAsync(slow, async () =>
            {
                var sw = Stopwatch.StartNew();
                var put = new HttpRequestMessage(HttpMethod.Put, $"/dav/calendars/anna/{uri}/s1.ics") { Content = new StringContent(Todo("s1", "Trotzdem"), Encoding.UTF8, "text/calendar") };
                Assert.Equal(HttpStatusCode.Created, (await _fx.As("anna").SendAsync(put)).StatusCode);
                var r = await _fx.As("anna").PostAsJsonAsync("/api/pim/tasks", new { list = list.Id, title = "Auch per Web" });
                Assert.True(r.IsSuccessStatusCode);
                sw.Stop();
                // Ohne Budget wären es mindestens 6 s
                Assert.True(sw.Elapsed < TimeSpan.FromSeconds(4), $"zu langsam: {sw.Elapsed}");
            }));
        }
        finally { hub.Budget = budget; }
        Assert.Equal(2, anna.Items(list.Id).Count);
        anna.DeleteCollection(list.Id);
    }

    [Fact]
    public void Eigene_Aenderungen_kommen_beim_Absender_nicht_wieder_an()
    {
        var p = new Probe("probeselbst");
        WithProbe(p, () =>
        {
            var self = Get<IPim>().For(_fx.Id("cleo"), "probeselbst");
            var list = self.CreateCollection("PimExt Selbst", null, null);
            self.Put(list.Id, "a.ics", Todo("a", "Eins"));
            Assert.Empty(p.For(_fx.Id("cleo"), list.Id));
            Get<IPim>().For(_fx.Id("cleo"), "andere").Put(list.Id, "b.ics", Todo("b", "Zwei"));
            Assert.Contains(p.For(_fx.Id("cleo"), list.Id), c => c.Uri == "b.ics" && c.Source == "andere");
            self.DeleteCollection(list.Id);
            return 0;
        });
    }

    // ---------------- K2: Anspruch auf Listen ----------------


    // ---------------- K5: Freigaben ----------------

    [Fact]
    public void Freigaben_nur_fuer_Eigenes_und_nur_an_Benutzer()
    {
        var anna = Get<ISharing>().For(_fx.Id("anna"));
        var list = Get<IPim>().For(_fx.Id("anna"), "probe").CreateCollection("PimExt Freigabe", null, null);
        anna.ShareList(list.Id, [_fx.Id("ben"), _fx.Id("anna"), "gibt-es-nicht", _fx.Id("cleo")], [_fx.Id("cleo"), _fx.Id("dora")]);
        var members = anna.ListMembers(list.Id).ToDictionary(m => m.UserId, m => m.Level);
        Assert.Equal(2, members.Count);
        Assert.Equal("share", members[_fx.Id("ben")]);
        Assert.Equal("send", members[_fx.Id("cleo")]);
        // Fremde Listen und freigegebene (negativ) lassen sich nicht weitergeben
        Assert.Throws<KeyNotFoundException>(() => Get<ISharing>().For(_fx.Id("ben")).ShareList(list.Id, [_fx.Id("dora")]));
        Assert.Throws<KeyNotFoundException>(() => Get<ISharing>().For(_fx.Id("ben")).ShareList(-1, [_fx.Id("dora")]));
        // Ordner: nur echte, eigene, teilbare
        Assert.Throws<KeyNotFoundException>(() => anna.ShareFolder("", [_fx.Id("ben")]));
        Assert.Throws<KeyNotFoundException>(() => anna.ShareFolder("gibt/es/nicht", [_fx.Id("ben")]));
        Assert.Throws<ArgumentException>(() => anna.FolderMembers("../etc"));
        anna.ShareList(list.Id, []);
        Assert.Empty(anna.ListMembers(list.Id));
        Get<IPim>().For(_fx.Id("anna"), "probe").DeleteCollection(list.Id);
    }

    // ---------------- K6: Meldungen ----------------

    [Fact]
    public void Meldung_verweist_nur_auf_Listen_die_der_Empfaenger_sieht()
    {
        var pim = Get<IPim>().For(_fx.Id("dora"), "probe");
        var hidden = pim.CreateCollection("PimExt geheim", null, null);
        var open = pim.CreateCollection("PimExt offen", null, null);
        pim.Put(hidden.Id, "h.ics", Todo("h", "Geheim"));
        pim.Put(open.Id, "o.ics", Todo("o", "Offen"));
        Get<ISharing>().For(_fx.Id("dora")).ShareList(open.Id, [_fx.Id("ben")]);
        var notify = Get<IUserNotify>();
        Assert.Contains(notify.Language(_fx.Id("ben")), new[] { "de", "en" });
        var text = "PimExt-Meldung " + Guid.NewGuid().ToString("N")[..8];
        notify.Notify(_fx.Id("ben"), text,
        [
            new PimItemRef(_fx.Id("dora"), hidden.Id, "h.ics", "Geheim"),
            new PimItemRef(_fx.Id("dora"), open.Id, "o.ics", "Offen"),
        ]);
        var chat = Get<ChatStore>();
        var room = chat.DirectRoom(_fx.Id("ben"), Pukki.Id)!.Value;
        var msg = chat.Messages(_fx.Id("ben"), room, limit: 50).Single(m => m.Text == text);
        var only = Assert.Single(msg.Refs);
        Assert.Equal(open.Id, only.Collection);
        Assert.Equal("o.ics", only.Item);
        pim.DeleteCollection(hidden.Id);
        pim.DeleteCollection(open.Id);
    }

    // ---------------- K7: Abwesenheit ----------------

    [Fact]
    public void Abwesenheit_eintragen_und_als_Zeitraum_lesen()
    {
        var absence = Get<IAbsence>();
        var who = _fx.Id("cleo");
        var item = absence.Add(As(who), new DateOnly(2027, 3, 1), new DateOnly(2027, 3, 6), "Urlaub");
        Assert.False(item.Task);
        Assert.Equal(who, item.OwnerId);
        var spans = absence.Spans(who, new DateOnly(2027, 2, 20), new DateOnly(2027, 3, 31));
        Assert.Contains(new DateSpan(new DateOnly(2027, 3, 1), new DateOnly(2027, 3, 6)), spans);
        // Grenzen
        Assert.Throws<ArgumentException>(() => absence.Add(As(who), new DateOnly(2027, 1, 1), new DateOnly(2028, 6, 1), "Zu lang"));
        Assert.Throws<ArgumentException>(() => absence.Add(As(who), new DateOnly(2027, 1, 1), new DateOnly(2027, 1, 2), "  "));
        Assert.Throws<UnauthorizedAccessException>(() => absence.Add(new DefaultHttpContext(), new DateOnly(2027, 1, 1), new DateOnly(2027, 1, 2), "Ohne Anmeldung"));
        // Termindetails gibt es über IAbsence nicht, nur Zeiträume; aufräumen
        PimStore.Delete(_fx.Space("cleo").Db, PimStore.Find(_fx.Space("cleo").Db, item.Collection)!, item.Uri);
    }
}
