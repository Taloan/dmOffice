// [feature:dmtable]
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>Gemeinsames Bearbeiten in Einzelschritten: Reihenfolge, Wiederholung, Rechte, Änderung von außen, Neustart mittendrin.</summary>
[Collection("server")]
public class CoEditTests : IClassFixture<SharedCalendarFixture>
{
    private const string Api = "/api/files/coedit/", Format = "dmtable/1";
    private readonly SharedCalendarFixture _fx;
    public CoEditTests(SharedCalendarFixture fx) => _fx = fx;

    private UserDb Db(string login = "anna") => _fx.Factory.Services.GetRequiredService<Spaces>().Get(_fx.Users[login].Id).Db;
    private static async Task<JsonElement> Json(Task<HttpResponseMessage> t)
    {
        var r = await t;
        Assert.True(r.IsSuccessStatusCode, (int)r.StatusCode + " " + await r.Content.ReadAsStringAsync());
        return await r.Content.ReadFromJsonAsync<JsonElement>();
    }
    private static string S(JsonElement e, string k) => e.GetProperty(k).GetString()!;
    private static long N(JsonElement e, string k) => e.GetProperty(k).GetInt64();
    private static string[] Data(JsonElement e) => e.GetProperty("steps").EnumerateArray().Select(x => S(x, "data")).ToArray();
    private static Task<JsonElement> Open(HttpClient c, string path, string format = Format, string? key = null) =>
        Json(c.GetAsync($"{Api}open?path={Uri.EscapeDataString(path)}&format={Uri.EscapeDataString(format)}" + (key == null ? "" : "&key=" + key)));
    private static Task<HttpResponseMessage> Step(HttpClient c, JsonElement o, long @base, string key, string data) =>
        c.PostAsJsonAsync(Api + "steps", new { id = N(o, "id"), session = S(o, "session"), @base, key, data });
    private static Task<HttpResponseMessage> Save(HttpClient c, JsonElement o, long seq, string text) =>
        c.PostAsJsonAsync(Api + "save", new { id = N(o, "id"), session = S(o, "session"), seq, text });
    private static Task<HttpResponseMessage> Wait(HttpClient c, JsonElement o, long since, int timeout = 0, string? tag = null, string? client = null) =>
        c.GetAsync($"{Api}wait?id={N(o, "id")}&session={S(o, "session")}&since={since}&timeout={timeout}" + (tag == null ? "" : "&tag=" + tag) + (client == null ? "" : "&client=" + client));

    private string NewFile(string text = "Anfang")
    {
        var dir = "Tabellen-" + Guid.NewGuid().ToString("N")[..8];
        FileStore.EnsureDir(Db(), dir);
        FileStore.Put(Db(), dir + "/plan.dmtable", Encoding.UTF8.GetBytes(text), null);
        return dir + "/plan.dmtable";
    }
    private async Task Share(string path, string[] members, string[]? readOnly = null)
    {
        string[] Ids(string[]? l) => (l ?? []).Select(m => _fx.Users[m].Id).ToArray();
        (await _fx.As("anna").PutAsJsonAsync("/api/files/shares", new { path = path[..path.IndexOf('/')], members = Ids(members), readOnly = Ids(readOnly) })).EnsureSuccessStatusCode();
    }
    private static string Seen(string path) => $"Mit mir geteilt/{path[..path.IndexOf('/')]} (von Anna)/plan.dmtable";
    private string Text(string path) => Encoding.UTF8.GetString(FileStore.Data(Db(), path)!);

    [Fact]
    public async Task Schritte_bekommen_eine_Reihenfolge_und_Wiederholtes_gilt_einmal()
    {
        var path = NewFile();
        await Share(path, ["cleo"]);
        HttpClient anna = _fx.As("anna"), cleo = _fx.As("cleo");
        var a = await Open(anna, path);
        var c = await Open(cleo, Seen(path));
        Assert.Equal("Anfang", S(a, "text"));
        Assert.Equal(S(a, "session"), S(c, "session"));
        Assert.NotEqual(N(a, "id"), N(c, "id"));

        Assert.Equal(1, N(await Json(Step(anna, a, 0, "a1", "eins")), "seq"));
        // Cleo kennt „eins“ noch nicht: bekommt es und sendet danach neu
        var behind = await Json(Step(cleo, c, 0, "c1", "zwei"));
        Assert.Equal("behind", S(behind, "state"));
        Assert.Equal(["eins"], Data(behind));
        Assert.False(behind.GetProperty("steps")[0].GetProperty("mine").GetBoolean());
        Assert.Equal(2, N(await Json(Step(cleo, c, 1, "c1", "zwei")), "seq"));
        // Antwort verloren, noch einmal gesendet: gleiche Nummer, nichts doppelt
        Assert.Equal(2, N(await Json(Step(cleo, c, 1, "c1", "zwei")), "seq"));
        // Gleiche Kennung bei einem anderen Benutzer ist eine andere Sendung
        Assert.Equal(3, N(await Json(Step(anna, a, 2, "c1", "drei")), "seq"));
        Assert.Equal(["eins", "zwei", "drei"], Data(await Json(Wait(anna, a, 0))));
        Assert.Equal(["eins", "zwei", "drei"], Data(await Open(cleo, Seen(path))));
        Assert.Equal(2, N(await Open(cleo, Seen(path), key: "c1"), "known"));
        Assert.Equal(JsonValueKind.Null, (await Open(cleo, Seen(path), key: "a1")).GetProperty("known").ValueKind);

        // Viele gleichzeitig: lückenlose Nummern, jede Sendung genau einmal
        await Task.WhenAll(Enumerable.Range(0, 24).Select(async i =>
        {
            var (http, o) = i % 2 == 0 ? (anna, a) : (cleo, c);
            for (long b = 3; ;)
            {
                var r = await Json(Step(http, o, b, "p" + i, "p" + i));
                if (S(r, "state") == "ok") break;
                b = r.GetProperty("steps").EnumerateArray().Max(x => N(x, "seq"));
            }
        }));
        var all = await Open(anna, path);
        Assert.Equal(Enumerable.Range(1, 27).Select(x => (long)x), all.GetProperty("steps").EnumerateArray().Select(x => N(x, "seq")));
        Assert.Equal(24, Data(all).Where(x => x[0] == 'p').Distinct().Count());
    }

    [Fact]
    public async Task Warten_kehrt_bei_einem_neuen_Schritt_sofort_zurueck()
    {
        var path = NewFile();
        var anna = _fx.As("anna");
        var a = await Open(anna, path);
        var tag = S(await Json(Wait(anna, a, 0)), "tag");
        var waiting = Wait(anna, a, 0, 25, tag);
        await Task.Delay(300);
        Assert.False(waiting.IsCompleted);
        var t = System.Diagnostics.Stopwatch.StartNew();
        await Json(Step(anna, a, 0, "k", "eins"));
        Assert.Equal(["eins"], Data(await Json(waiting)));
        Assert.True(t.Elapsed < TimeSpan.FromSeconds(1.5), t.Elapsed.ToString());
    }

    [Fact]
    public async Task Datei_schreiben_kuerzt_und_verliert_nichts()
    {
        var path = NewFile();
        var anna = _fx.As("anna");
        var a = await Open(anna, path);
        await Json(Step(anna, a, 0, "1", "eins"));
        await Json(Step(anna, a, 1, "2", "zwei"));
        Assert.Equal("changed", S(await Json(Save(anna, a, 3, "zu weit")), "state"));
        Assert.Equal(1, N(await Json(Save(anna, a, 1, "Anfang+eins")), "base"));
        Assert.Equal("Anfang+eins", Text(path));
        var b = await Open(anna, path);
        Assert.Equal("Anfang+eins", S(b, "text"));
        Assert.Equal(["zwei"], Data(b));
        Assert.Equal(S(a, "session"), S(b, "session"));
        // Älterer Stand von einem langsameren Gerät: die Datei bleibt
        Assert.Equal(1, N(await Json(Save(anna, a, 1, "alt")), "base"));
        Assert.Equal("Anfang+eins", Text(path));
        // Wer kurz fort war, bekommt auch schon geschriebene Schritte noch
        Assert.Equal(["eins", "zwei"], Data(await Json(Wait(anna, a, 0))));
        await Json(Save(anna, a, 2, "Anfang+eins+zwei"));
        Assert.Empty(Data(await Open(anna, path)));
        Assert.Equal(2, N(await Json(Step(anna, a, 2, "2", "zwei")), "seq"));
        Assert.Equal(3, N(await Json(Step(anna, a, 2, "3", "drei")), "seq"));
        // Umbenennen und Verschieben: alles hängt an der Datei, nicht am Pfad
        FileStore.MoveOrCopy(Db(), path, path.Replace("plan", "neu"), false, false);
        var moved = await Json(Wait(anna, a, 2));
        Assert.Equal(["drei"], Data(moved));
        Assert.Equal(path.Replace("plan", "neu"), S(moved, "path"));
        await Json(Save(anna, a, 3, "alles"));
        Assert.Equal("alles", Text(path.Replace("plan", "neu")));
    }

    [Fact]
    public async Task Abbruch_zwischen_Datei_und_Stand_fuehrt_nichts_doppelt_aus()
    {
        var path = NewFile();
        var anna = _fx.As("anna");
        var a = await Open(anna, path);
        await Json(Step(anna, a, 0, "1", "eins"));
        await Json(Step(anna, a, 1, "2", "zwei"));
        CoEdit.AfterWrite = () => throw new IOException("Stromausfall");
        try { Assert.False((await Save(anna, a, 1, "Anfang+eins")).IsSuccessStatusCode); }
        finally { CoEdit.AfterWrite = null; }
        Assert.Equal("Anfang+eins", Text(path));
        Assert.Equal("ok", S(await Json(Wait(anna, a, 2)), "state"));
        var b = await Open(anna, path);
        Assert.Equal(("ok", 1L), (S(b, "state"), N(b, "base")));
        Assert.Equal(["zwei"], Data(b));
        // Danach von außen geändert: Der gemeinsame Stand ist noch vollständig da
        FileStore.Put(Db(), path, Encoding.UTF8.GetBytes("fremd"), null);
        var x = await Open(anna, path);
        Assert.Equal(("changed", "Anfang+eins"), (S(x, "state"), S(x, "text")));
        Assert.Equal(["zwei"], Data(x));
    }

    [Fact]
    public async Task Neustart_des_Servers_behaelt_bestaetigte_Schritte()
    {
        var path = NewFile();
        var anna = _fx.As("anna");
        var a = await Open(anna, path);
        await Json(Step(anna, a, 0, "1", "eins"));
        using var second = new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program>();
        var again = second.CreateClient();
        again.DefaultRequestHeaders.Authorization = anna.DefaultRequestHeaders.Authorization;
        Assert.Equal(["eins"], Data(await Json(Wait(again, a, 0))));
        Assert.Equal(1, N(await Json(Step(again, a, 0, "1", "eins")), "seq"));
        Assert.Equal(2, N(await Json(Step(again, a, 1, "2", "zwei")), "seq"));
        Assert.Equal(["eins", "zwei"], Data(await Open(again, path)));
    }

    [Fact]
    public async Task Aenderung_von_aussen_beendet_die_Sitzung_und_der_Benutzer_entscheidet()
    {
        var path = NewFile();
        var anna = _fx.As("anna");
        var a = await Open(anna, path);
        // Nichts offen: einfach eine neue Sitzung auf dem neuen Inhalt
        FileStore.Put(Db(), path, Encoding.UTF8.GetBytes("von Drive"), null);
        Assert.Equal("changed", S(await Json(Wait(anna, a, 0)), "state"));
        Assert.Equal("changed", S(await Json(Step(anna, a, 0, "1", "eins")), "state"));
        var b = await Open(anna, path);
        Assert.Equal(("ok", "von Drive"), (S(b, "state"), S(b, "text")));
        Assert.NotEqual(S(a, "session"), S(b, "session"));

        // Offene Schritte: nichts still überschreiben, beide Seiten bleiben erreichbar
        await Json(Step(anna, b, 0, "1", "eins"));
        FileStore.Put(Db(), path, Encoding.UTF8.GetBytes("wieder Drive"), null);
        Assert.Equal("changed", S(await Json(Save(anna, b, 1, "gemeinsam")), "state"));
        Assert.Equal("changed", S(await Json(Step(anna, b, 1, "2", "zwei")), "state"));
        Assert.Equal("wieder Drive", Text(path));
        var c = await Open(anna, path);
        Assert.Equal(("changed", "von Drive"), (S(c, "state"), S(c, "text")));
        Assert.Equal(["eins"], Data(c));
        Task<HttpResponseMessage> Resolve(JsonElement o, string etag, string keep, string? text = null) =>
            anna.PostAsJsonAsync(Api + "resolve", new { id = N(o, "id"), session = S(o, "session"), etag, keep, text });
        // Entschieden auf einem Stand, den es nicht mehr gibt
        Assert.Equal("changed", S(await Json(Resolve(c, "\"alt\"", "shared", "gemeinsam")), "state"));
        Assert.Equal("ok", S(await Json(Resolve(c, S(c, "etag"), "shared", "gemeinsam")), "state"));
        Assert.Equal("gemeinsam", Text(path));
        Assert.Contains(FileStore.Versions(Db(), FileStore.Get(Db(), path)!.FileId), v => v.Size == "wieder Drive".Length);
        var d = await Open(anna, path);
        Assert.Equal(("ok", "gemeinsam", 1L), (S(d, "state"), S(d, "text"), N(d, "base")));
        Assert.Equal("changed", S(await Json(Step(anna, b, 1, "2", "zwei")), "state"));

        // Andere Entscheidung: die geänderte Datei, hier eine wiederhergestellte Version
        await Json(Step(anna, d, 1, "3", "drei"));
        // Ohne Änderung von außen lassen sich offene Schritte so nicht verwerfen
        Assert.Equal("changed", S(await Json(Resolve(d, S(d, "etag"), "file")), "state"));
        FileStore.RestoreVersion(Db(), path, FileStore.Versions(Db(), FileStore.Get(Db(), path)!.FileId)[0].Id);
        var e = await Open(anna, path);
        Assert.Equal("changed", S(e, "state"));
        Assert.Equal("ok", S(await Json(Resolve(e, S(e, "etag"), "file")), "state"));
        var f = await Open(anna, path);
        Assert.Equal(("ok", "wieder Drive"), (S(f, "state"), S(f, "text")));
        Assert.Empty(Data(f));
    }

    [Fact]
    public async Task Papierkorb_und_zurueck_behaelt_offene_Schritte()
    {
        var path = NewFile();
        var anna = _fx.As("anna");
        var a = await Open(anna, path);
        await Json(Step(anna, a, 0, "1", "eins"));
        FileStore.Delete(Db(), path, out var trash);
        Assert.Equal(HttpStatusCode.NotFound, (await Wait(anna, a, 1)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Step(anna, a, 1, "2", "zwei")).StatusCode);
        FileStore.Restore(Db(), trash);
        Assert.Equal(["eins"], Data(await Open(anna, path)));
    }

    [Fact]
    public async Task Rechte_gelten_bei_jeder_Anfrage()
    {
        var path = NewFile();
        HttpClient anna = _fx.As("anna"), ben = _fx.As("ben"), cleo = _fx.As("cleo"), dora = _fx.As("dora");
        await Share(path, ["ben", "cleo"], ["ben"]);
        var a = await Open(anna, path);
        var b = await Open(ben, Seen(path));
        var c = await Open(cleo, Seen(path));
        Assert.Equal((true, false, true), (a.GetProperty("write").GetBoolean(), b.GetProperty("write").GetBoolean(), c.GetProperty("write").GetBoolean()));
        await Json(Step(anna, a, 0, "1", "eins"));
        // Nur lesen: zusehen ja, ändern nein
        Assert.Equal(["eins"], Data(await Json(Wait(ben, b, 0))));
        Assert.Equal(HttpStatusCode.Forbidden, (await Step(ben, b, 1, "2", "zwei")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Save(ben, b, 1, "weg")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await ben.PostAsJsonAsync(Api + "resolve", new { id = N(b, "id"), session = S(b, "session"), etag = S(b, "etag"), keep = "file" })).StatusCode);
        // Fremde, auch mit bekannter Id und Sitzung
        foreach (var o in new[] { a, b, c })
        {
            Assert.Equal(HttpStatusCode.NotFound, (await Wait(dora, o, 0)).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await Step(dora, o, 1, "2", "zwei")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await Save(dora, o, 1, "weg")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await dora.PostAsJsonAsync(Api + "presence", new { id = N(o, "id"), client = "x" })).StatusCode);
        }
        Assert.Equal(HttpStatusCode.NotFound, (await dora.GetAsync($"{Api}open?path={Uri.EscapeDataString(Seen(path))}&format=x")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Wait(_fx.Factory.CreateClient(), a, 0)).StatusCode);

        // Während der Sitzung auf „nur lesen“ gestellt, dann ganz entzogen: die wartende Anfrage merkt es
        var tag = S(await Json(Wait(cleo, c, 1)), "tag");
        var waiting = Wait(cleo, c, 1, 25, tag);
        await Task.Delay(200);
        await Share(path, ["ben", "cleo"], ["ben", "cleo"]);
        Assert.False((await Json(waiting)).GetProperty("write").GetBoolean());
        Assert.Equal(HttpStatusCode.Forbidden, (await Step(cleo, c, 1, "2", "zwei")).StatusCode);
        tag = S(await Json(Wait(cleo, c, 1)), "tag");
        waiting = Wait(cleo, c, 1, 25, tag);
        await Task.Delay(200);
        await Share(path, ["ben"], ["ben"]);
        Assert.Equal(HttpStatusCode.NotFound, (await waiting).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Step(cleo, c, 1, "2", "zwei")).StatusCode);
    }

    [Fact]
    public async Task Anwesenheit_mit_Auswahl_nur_im_Arbeitsspeicher()
    {
        var path = NewFile();
        await Share(path, ["ben"], ["ben"]);
        HttpClient anna = _fx.As("anna"), ben = _fx.As("ben");
        var a = await Open(anna, path);
        var b = await Open(ben, Seen(path));
        Task<HttpResponseMessage> Here(HttpClient c, JsonElement o, string client, string? sel, bool leave = false) => c.PostAsJsonAsync(Api + "presence", new { id = N(o, "id"), client, sel, leave });
        (await Here(anna, a, "ca", "s!A1")).EnsureSuccessStatusCode();
        (await Here(ben, b, "cb", "geheim!B2")).EnsureSuccessStatusCode();
        // Fremde Kennung benutzt: ändert die Auswahl des anderen nicht
        (await Here(ben, b, "ca", "gefälscht")).EnsureSuccessStatusCode();
        var r = await Json(Wait(anna, a, 0, client: "ca"));
        var people = r.GetProperty("people").EnumerateArray().Select(x => (S(x, "name"), S(x, "sel"), x.GetProperty("me").GetBoolean())).ToList();
        Assert.Equal([("Anna", "s!A1", true), ("Ben", "geheim!B2", false), ("Ben", "gefälscht", false)], people);
        Assert.Equal(3, r.GetProperty("people").EnumerateArray().Select(x => N(x, "color")).Distinct().Count());
        var waiting = Wait(anna, a, 0, 25, S(r, "tag"), "ca");
        (await Here(ben, b, "cb", null, true)).EnsureSuccessStatusCode();
        Assert.Equal(2, (await Json(waiting)).GetProperty("people").GetArrayLength());
        Assert.Equal(HttpStatusCode.BadRequest, (await Here(anna, a, "ca", new string('x', 501))).StatusCode);
        foreach (var t in new[] { "coedit", "coedit_steps" })
            Assert.Empty(Db().Query($"SELECT * FROM {t}", x => Enumerable.Range(0, x.FieldCount).Select(i => x.GetValue(i) as string).ToList()).SelectMany(x => x).Where(x => x?.Contains("geheim!B2") == true));
    }

    [Fact]
    public async Task Wer_nur_liest_stellt_weder_Format_noch_Sitzung_um()
    {
        var path = NewFile();
        HttpClient anna = _fx.As("anna"), ben = _fx.As("ben");
        await Share(path, ["ben"], ["ben"]);
        var a = await Open(anna, path);
        await Json(Step(anna, a, 0, "1", "eins"));
        // Offene Schritte: Ein Leser mit erfundenem höheren Format sperrte früher alle anderen dauerhaft aus
        Assert.Equal("version", S(await Open(ben, Seen(path), "dmtable/9999"), "state"));
        Assert.Equal(HttpStatusCode.BadRequest, (await ben.GetAsync(Api + "open?path=" + Uri.EscapeDataString(Seen(path)) + "&format=dmtable/999999999")).StatusCode);
        var again = await Open(anna, path);
        Assert.Equal(("ok", S(a, "session")), (S(again, "state"), S(again, "session")));
        Assert.Equal("ok", S(await Json(Step(anna, a, 1, "2", "zwei")), "state"));
        // Nichts offen: auch dann beginnt ein Leser keine Sitzung in einem anderen Format
        await Json(Save(anna, a, 2, "fertig"));
        Assert.Equal("version", S(await Open(ben, Seen(path), "dmtable/9999"), "state"));
        Assert.Equal("ok", S(await Open(anna, path), "state"));
    }

    [Fact]
    public async Task Grenzen_und_Formate()
    {
        var path = NewFile();
        var anna = _fx.As("anna");
        var a = await Open(anna, path);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await Step(anna, a, 0, "1", new string('x', CoEdit.MaxStep + 1))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Step(anna, a, 0, "", "x")).StatusCode);
        Assert.Equal("changed", S(await Json(Step(anna, a, 5, "1", "x")), "state"));
        var big = new string('x', CoEdit.MaxStep);
        long n = 0;
        JsonElement r;
        while (S(r = await Json(Step(anna, a, n, "b" + n, big)), "state") == "ok") n++;
        Assert.Equal("full", S(r, "state"));
        Assert.Equal(CoEdit.MaxOpenBytes / CoEdit.MaxStep, n);
        // Große Rückstände kommen in mehreren Antworten
        Assert.InRange(Data(await Json(Wait(anna, a, 0))).Length, 1, 2);
        // Ein anderes Format der Schritte erst, wenn nichts mehr offen ist
        Assert.Equal("version", S(await Open(anna, path, "andere/2"), "state"));
        Assert.Equal("version", S(await Open(anna, path, "dmtable/0"), "state"));
        await Json(Save(anna, a, n, "fertig"));
        Assert.Equal("ok", S(await Json(Step(anna, a, n, "weiter", "x")), "state"));
        await Json(Save(anna, a, n + 1, "fertig 2"));
        Assert.Equal("ok", S(await Open(anna, path, "dmtable/2"), "state"));
        Assert.Equal("changed", S(await Json(Wait(anna, a, n + 1)), "state"));
        // Gekürzt: Schritte bis zur Obergrenze, ihre Kennungen bleiben
        Assert.True(Convert.ToInt64(Db().Scalar("SELECT COUNT(*) FROM coedit_steps WHERE fileid=$f", ("$f", FileStore.Get(Db(), path)!.FileId))) == n + 1);
        Assert.Equal(0L, Convert.ToInt64(Db().Scalar("SELECT COUNT(*) FROM coedit_steps WHERE fileid=$f AND data IS NOT NULL", ("$f", FileStore.Get(Db(), path)!.FileId))));
    }

    [Fact]
    public async Task Neuere_Oberflaeche_uebernimmt_offene_Schritte_der_aelteren()
    {
        var path = NewFile();
        var anna = _fx.As("anna");
        var a = await Open(anna, path);
        Assert.Equal(1, N(await Json(Step(anna, a, 0, "a1", "eins")), "seq"));
        Assert.Equal(2, N(await Json(Step(anna, a, 1, "a2", "zwei")), "seq"));

        var b = await Open(anna, path, "dmtable/12");
        Assert.Equal("ok", S(b, "state"));
        Assert.Equal("Anfang", S(b, "text"));
        Assert.Equal(["eins", "zwei"], Data(b));
        Assert.NotEqual(S(a, "session"), S(b, "session"));
        // Die ältere kann weder anhängen noch speichern noch neu öffnen
        Assert.Equal("changed", S(await Json(Step(anna, a, 2, "a3", "alt")), "state"));
        Assert.Equal("changed", S(await Json(Save(anna, a, 2, "alt")), "state"));
        Assert.Equal("changed", S(await Json(Wait(anna, a, 2)), "state"));
        Assert.Equal("version", S(await Open(anna, path), "state"));
        Assert.Equal("Anfang", Text(path));

        Assert.Equal(3, N(await Json(Step(anna, b, 2, "b1", "drei")), "seq"));
        await Json(Save(anna, b, 3, "fertig"));
        Assert.Equal("fertig", Text(path));
        // Zweimal dasselbe Format: gleiche Sitzung
        Assert.Equal(S(b, "session"), S(await Open(anna, path, "dmtable/12"), "session"));
    }

}
// [/feature:dmtable]
