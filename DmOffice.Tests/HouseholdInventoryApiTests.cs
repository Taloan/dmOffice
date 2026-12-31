using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dms;
using DmOffice.Dav;
using DmOffice.Household;

namespace DmOffice.Tests;

/// <summary>Inventar über die Web-API (Kennung hhitems): Rechte, fremde Dateien, Foto-Upload, Übernahme mit Beleg.</summary>
[Collection("server")]
public class HouseholdInventoryApiTests : IClassFixture<ChatFixture>, IDisposable
{
    private readonly ChatFixture _fx;
    private readonly List<string> _before;

    public HouseholdInventoryApiTests(ChatFixture fx)
    {
        _fx = fx;
        _before = Features.InReleaseOff.ToList();
        Features.Set(_before.Where(x => x is not (Features.Household or Features.HouseholdItems)));
    }

    public void Dispose() => Features.Set(_before);

    private async Task<HttpClient> Session(string login)
    {
        var c = _fx.Factory.CreateClient(new() { HandleCookies = true });
        Assert.True((await c.PostAsJsonAsync("/api/auth/login", new { login, password = "geheim-123456" })).IsSuccessStatusCode);
        c.DefaultRequestHeaders.Add("X-Requested-With", "XMLHttpRequest");
        return c;
    }

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        var text = await r.Content.ReadAsStringAsync();
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {text}");
        return text.Length > 0 ? JsonDocument.Parse(text).RootElement.Clone() : default;
    }

    private static async Task Refused(Task<HttpResponseMessage> call, HttpStatusCode status)
    {
        var r = await call;
        Assert.True(r.StatusCode == status, $"{r.RequestMessage?.Method} {r.RequestMessage?.RequestUri}: {r.StatusCode} {await r.Content.ReadAsStringAsync()}");
    }

    private static MultipartFormDataContent Upload(byte[] data, string name, string kind, long? unit = null)
    {
        var file = new ByteArrayContent(data);
        file.Headers.ContentType = new("image/png");
        var form = new MultipartFormDataContent { { file, "file", name }, { new StringContent(kind), "kind" } };
        if (unit != null) form.Add(new StringContent(unit.Value.ToString()), "unit");
        return form;
    }

    // Kleinstes gültiges PNG (1×1)
    private static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==");

    [Fact]
    public async Task Mitgelieferte_Kategorien_des_Inventars_gelten_als_mitgeliefert()
    {
        var anna = await Session("anna");
        var id = (await Json(await anna.PostAsJsonAsync("/api/household", new { name = "Zuhause" }))).GetProperty("id").GetInt64();
        var info = await Json(await anna.GetAsync($"/api/household/{id}/settings"));
        var defaults = info.GetProperty("defaults").EnumerateArray().Select(x => x.GetString()).ToHashSet();
        var all = info.GetProperty("categories").EnumerateArray().Concat(info.GetProperty("inventoryOnly").EnumerateArray()).Select(x => (Id: x.GetProperty("id").GetString(), Name: x.GetProperty("name").GetString())).ToList();
        Assert.Contains(all, x => x.Id == "furniture");
        Assert.All(all, x => { Assert.Null(x.Name); Assert.Contains(x.Id, defaults); }); // ohne eigenen Namen, die Oberfläche übersetzt die Kennung
    }

    [Fact]
    public async Task Rechte_private_Eintraege_und_Dateien()
    {
        var anna = await Session("anna");
        var ben = await Session("ben");
        var cleo = await Session("cleo");
        var h = (await Json(await anna.PostAsJsonAsync("/api/household", new { name = "Daheim" }))).GetProperty("id").GetInt64();
        var url = $"/api/household/{h}/inventory";
        await Json(await anna.PostAsJsonAsync($"/api/household/{h}/invite", new { user = _fx.Id("ben") }));
        // Eingeladen, aber noch nicht dabei
        await Refused(ben.GetAsync(url), HttpStatusCode.NotFound);
        await Json(await ben.PostAsync($"/api/household/{h}/accept", null));

        async Task<(long Item, long Unit)> Create(object body)
        {
            var r = await Json(await anna.PostAsJsonAsync(url + "/items", body));
            return (r.GetProperty("item").GetProperty("id").GetInt64(), r.GetProperty("units")[0].GetProperty("id").GetInt64());
        }
        var own = new { type = "member", user = _fx.Id("anna") };
        var (item, tv) = await Create(new { name = "Fernseher", properties = new[] { new { name = "Diagonale", value = "55 Zoll" } }, unit = new { price = 49900, value = 39900 } });
        var (secret, ring) = await Create(new { name = "Ring", properties = new[] { new { name = "Karat", value = "750" } }, unit = new { owner = own, @private = true, price = 100000 } });
        // Kategorie für mehrere: fremde private Gegenstände und unbekannte Kategorien ändern nichts
        await Refused(ben.PostAsJsonAsync(url + "/items/category", new { items = new[] { item, secret }, category = "tools" }), HttpStatusCode.NotFound);
        await Refused(anna.PostAsJsonAsync(url + "/items/category", new { items = new[] { item }, category = "gibtsnicht" }), HttpStatusCode.NotFound);
        Assert.Equal(JsonValueKind.Null, (await Json(await anna.GetAsync($"{url}/items/{item}"))).GetProperty("item").GetProperty("category").ValueKind);
        await Json(await anna.PostAsJsonAsync(url + "/items/category", new { items = new[] { item, secret }, category = "tools" }));
        Assert.Equal("tools", (await Json(await anna.GetAsync($"{url}/items/{secret}"))).GetProperty("item").GetProperty("category").GetString());
        // Zweites, privates Exemplar am offenen Gegenstand
        var hidden = (await Json(await anna.PostAsJsonAsync($"{url}/items/{item}/units", new { unit = new { owner = own, @private = true, price = 700, serial = "GEHEIM-1" } })))[0].GetProperty("id").GetInt64();

        // Foto hochladen: eigener Ordner in „Meine Dateien“, von der Galerie ausgenommen
        await Json(await anna.PostAsync($"{url}/items/{item}/upload", Upload(Png, "tv.png", "photo")));
        await Json(await anna.PostAsync($"{url}/items/{item}/upload", Upload(Png, "privat.png", "photo", hidden)));
        await Json(await anna.PostAsync($"{url}/items/{secret}/upload", Upload(Png, "ring.png", "photo", ring)));
        await Refused(anna.PostAsync($"{url}/items/{item}/upload", Upload("<html>"u8.ToArray(), "x.html", "other")), HttpStatusCode.BadRequest);
        await Refused(anna.PostAsync($"{url}/items/{item}/upload", Upload(Png, "falsch.png", "photo", ring)), HttpStatusCode.NotFound);
        var space = _fx.Space("anna");
        Assert.NotNull(FileStore.Get(space.Db, $"{HouseholdInventory.Folder}/{DateTime.Now.Year}/tv.png"));
        Assert.Null(FileStore.Get(space.Db, $"{HouseholdInventory.Folder}/{DateTime.Now.Year}/falsch.png"));
        // [feature:hhfolder]
        // Mit hhfolder lässt die Galerie den Systemordner Household fest weg, ohne Foto-Ausnahme
        if (Features.On(Features.HouseholdFolder)) Assert.DoesNotContain(HouseholdInventory.Folder, space.Settings.PhotoExcludes);
        else Assert.Contains(HouseholdInventory.Folder, space.Settings.PhotoExcludes);
        // [feature:hhfolder:else]
        // Assert.Contains(HouseholdInventory.Folder, space.Settings.PhotoExcludes);
        // [/feature:hhfolder]

        var list = await Json(await ben.GetAsync(url));
        Assert.Equal(["Fernseher"], list.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("item").GetProperty("name").GetString()));
        Assert.Equal(1, list.GetProperty("totals").GetProperty("count").GetInt32());
        Assert.Equal(49900, list.GetProperty("totals").GetProperty("price").GetInt64());
        Assert.Equal(39900, list.GetProperty("totals").GetProperty("value").GetInt64());
        Assert.Equal(150600, (await Json(await anna.GetAsync(url))).GetProperty("totals").GetProperty("price").GetInt64());
        foreach (var path in new[] { url + "?status=all", url + "/meta", url + "/search?q=Fernseher+Ring", $"{url}/items/{item}" })
        {
            var text = (await Json(await ben.GetAsync(path))).GetRawText();
            foreach (var word in new[] { "Ring", "GEHEIM-1", "Karat", "privat.png" }) Assert.False(text.Contains($"\"{word}\""), $"{path}: {word}");
        }
        Assert.Single((await Json(await ben.GetAsync($"{url}?q=55+Zoll"))).GetProperty("items").EnumerateArray());
        var photo = list.GetProperty("items")[0].GetProperty("photo").GetProperty("link").GetInt64();
        Assert.Equal(Png, await (await ben.GetAsync($"{url}/items/{item}/links/{photo}/content")).Content.ReadAsByteArrayAsync());

        // Privates: weder Akte noch Foto noch Änderung - auch nicht über einen anderen Gegenstand oder das offene Exemplar daneben
        var secretPhoto = (await Json(await anna.GetAsync($"{url}/items/{secret}"))).GetProperty("links")[0].GetProperty("id").GetInt64();
        var hiddenPhoto = (await Json(await anna.GetAsync($"{url}/items/{item}"))).GetProperty("links").EnumerateArray()
            .Single(l => l.GetProperty("unit").ValueKind == JsonValueKind.Number).GetProperty("id").GetInt64();
        await Refused(ben.GetAsync($"{url}/items/{secret}"), HttpStatusCode.NotFound);
        await Refused(ben.GetAsync($"{url}/items/{secret}/links/{secretPhoto}/content"), HttpStatusCode.NotFound);
        await Refused(ben.GetAsync($"{url}/items/{secret}/links/{secretPhoto}/thumb"), HttpStatusCode.NotFound);
        await Refused(ben.GetAsync($"{url}/items/{item}/links/{secretPhoto}/content"), HttpStatusCode.NotFound);
        await Refused(ben.GetAsync($"{url}/items/{item}/links/{hiddenPhoto}/content"), HttpStatusCode.NotFound);
        await Refused(ben.DeleteAsync($"{url}/items/{item}/links/{hiddenPhoto}"), HttpStatusCode.NotFound);
        await Refused(ben.PutAsJsonAsync($"{url}/units/{hidden}", new { serial = "x" }), HttpStatusCode.NotFound);
        await Refused(ben.DeleteAsync($"{url}/units/{hidden}"), HttpStatusCode.NotFound);
        await Refused(ben.PutAsJsonAsync($"{url}/items/{secret}", new { name = "x" }), HttpStatusCode.NotFound);
        await Refused(ben.PutAsJsonAsync($"{url}/items/{item}", new { name = "x", unit = new { id = hidden } }), HttpStatusCode.NotFound);
        await Refused(ben.PostAsJsonAsync($"{url}/items/{secret}/units", new { }), HttpStatusCode.NotFound);
        await Refused(ben.DeleteAsync($"{url}/items/{secret}"), HttpStatusCode.NotFound);

        // Ausscheiden und wieder anschaffen: zwei Exemplare, ein Gegenstand
        await Json(await ben.PutAsJsonAsync($"{url}/units/{tv}", new { price = 49900, status = "gone", reason = "sold", proceeds = 10000, statusDate = "2026-10-01" }));
        Assert.Equal(0, (await Json(await ben.GetAsync(url))).GetProperty("items").GetArrayLength());
        Assert.True((await Json(await ben.GetAsync(url + "?status=archive"))).GetProperty("items")[0].GetProperty("archived").GetBoolean());
        await Json(await ben.PostAsJsonAsync($"{url}/items/{item}/units", new { unit = new { price = 59900 } }));
        var record = await Json(await ben.GetAsync($"{url}/items/{item}"));
        Assert.Equal(["gone", "use"], record.GetProperty("units").EnumerateArray().Select(u => u.GetProperty("status").GetString()));
        Assert.Equal("55 Zoll", record.GetProperty("item").GetProperty("properties")[0].GetProperty("value").GetString());

        // Fremde Dateien: weder Pfad noch fileid führen zu Annas Dateien
        var annas = FileStore.Get(space.Db, $"{HouseholdInventory.Folder}/{DateTime.Now.Year}/ring.png")!;
        await Refused(ben.PostAsJsonAsync($"{url}/items/{item}/links", new { kind = "photo", paths = new[] { annas.Path }, user = _fx.Id("anna"), file = annas.FileId }), HttpStatusCode.NotFound);
        await Refused(ben.PostAsJsonAsync($"{url}/items/{item}/links", new { kind = "photo", file = annas.FileId }), HttpStatusCode.BadRequest);

        // Nichtmitglied: nichts davon
        foreach (var path in new[] { url, url + "/meta", url + "/places", $"{url}/items/{item}", $"{url}/items/{item}/links/{photo}/content", $"{url}/positions?entry=1", url + "/search?q=Fern" })
            await Refused(cleo.GetAsync(path), HttpStatusCode.NotFound);
        await Refused(cleo.PostAsJsonAsync(url + "/items", new { name = "x" }), HttpStatusCode.NotFound);
        await Refused(cleo.PostAsJsonAsync($"{url}/items/{item}/units", new { }), HttpStatusCode.NotFound);
        await Refused(cleo.PutAsJsonAsync($"{url}/units/{tv}", new { }), HttpStatusCode.NotFound);
        await Refused(cleo.DeleteAsync($"{url}/units/{tv}"), HttpStatusCode.NotFound);
        await Refused(cleo.PostAsJsonAsync(url + "/places", new { name = "x" }), HttpStatusCode.NotFound);
        await Refused(cleo.PutAsJsonAsync(url + "/categories", new { categories = Array.Empty<object>() }), HttpStatusCode.NotFound);
        await Refused(cleo.PostAsync($"{url}/items/{item}/upload", Upload(Png, "c.png", "photo")), HttpStatusCode.NotFound);
        await Refused(cleo.PostAsJsonAsync(url + "/from-entry", new { entry = 1, index = 0, name = "x", amount = 1 }), HttpStatusCode.NotFound);

        // Übernahme: der Beleg der Buchung hängt als Rechnung am Gegenstand
        FileStore.EnsureDir(space.Db, "Receipts");
        await FileStore.PutNewAsync(space.Db, "Receipts/bon.png", new MemoryStream(Png), "image/png", default);
        var entry = (await Json(await anna.PostAsJsonAsync($"/api/household/{h}/entries", new
        {
            date = "2026-11-01", amount = 7900, payer = new { type = "household" }, payee = new { type = "external", name = "Laden" },
            receiptUser = _fx.Id("anna"), receiptPath = "Receipts/bon.png", items = new[] { new { name = "Mixer", amount = 7900 } },
        }))).GetProperty("id").GetInt64();
        var taken = await Json(await ben.PostAsJsonAsync(url + "/from-entry", new { entry, index = 0, name = "Mixer", amount = 7900 }));
        var mixer = await Json(await ben.GetAsync($"{url}/items/{taken.GetProperty("item").GetInt64()}"));
        var invoice = Assert.Single(mixer.GetProperty("links").EnumerateArray());
        Assert.Equal("invoice", invoice.GetProperty("kind").GetString());
        Assert.True(invoice.GetProperty("available").GetBoolean());
        Assert.Equal(taken.GetProperty("ref").GetString(), Assert.Single((await Json(await anna.GetAsync($"{url}/positions?entry={entry}"))).EnumerateArray()).GetProperty("ref").GetString());

        // Ausgeschalteter Schalter: die Wege gibt es nicht
        Features.Set(_before.Where(x => x != Features.Household).Append(Features.HouseholdItems));
        await Refused(anna.GetAsync(url), HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Sprung_aus_dem_DMS_nur_eigene_Verknuepfungen_in_eigenen_Haushalten()
    {
        var anna = await Session("anna");
        var ben = await Session("ben");
        var cleo = await Session("cleo");
        // Dokument in Annas DMS
        var profile = (await Json(await anna.GetAsync("/api/dms/profiles"))).EnumerateArray().First(p => p.GetProperty("target").GetString() == "files").GetProperty("id").GetString()!;
        await Json(await anna.PostAsync("/api/dms/upload?profile=" + profile,
            new MultipartFormDataContent { { new ByteArrayContent(Encoding.UTF8.GetBytes("Sprungrechnung Waschmaschine")), "file", "sprung.txt" } }));
        await DmsImport.ProcessQueueAsync(_fx.Space("anna"), DmsHost.Current!, 100, default);
        var doc = (await Json(await anna.GetAsync("/api/dms/docs?q=Sprungrechnung"))).GetProperty("items")[0].GetProperty("id").GetInt64();

        var h = (await Json(await anna.PostAsJsonAsync("/api/household", new { name = "Sprunghaus" }))).GetProperty("id").GetInt64();
        await Json(await anna.PostAsJsonAsync($"/api/household/{h}/invite", new { user = _fx.Id("ben") }));
        await Json(await ben.PostAsync($"/api/household/{h}/accept", null));
        var url = $"/api/household/{h}/inventory";
        var item = (await Json(await anna.PostAsJsonAsync(url + "/items", new { name = "Waschmaschine" }))).GetProperty("item").GetProperty("id").GetInt64();
        await Json(await anna.PostAsJsonAsync($"{url}/items/{item}/links", new { dms = doc, kind = "invoice" }));

        var hit = Assert.Single((await Json(await anna.GetAsync($"/api/household/inventory/dms/{doc}"))).EnumerateArray());
        Assert.Equal(h, hit.GetProperty("household").GetInt64());
        Assert.Equal(item, hit.GetProperty("item").GetInt64());
        Assert.Equal("Waschmaschine", hit.GetProperty("name").GetString());
        Assert.Equal("Sprunghaus", hit.GetProperty("householdName").GetString());
        // Gleiche Nummer im Tresor ist ein anderes Dokument
        Assert.Empty((await Json(await anna.GetAsync($"/api/household/inventory/dms/{doc}?area=tresor"))).EnumerateArray());
        // Mitglied ohne eigene Verknüpfung und Fremder sehen nichts
        Assert.Empty((await Json(await ben.GetAsync($"/api/household/inventory/dms/{doc}"))).EnumerateArray());
        Assert.Empty((await Json(await cleo.GetAsync($"/api/household/inventory/dms/{doc}"))).EnumerateArray());

        // Ausgeschalteter Schalter: den Weg gibt es nicht
        Features.Set(_before.Where(x => x != Features.Household).Append(Features.HouseholdItems));
        await Refused(anna.GetAsync($"/api/household/inventory/dms/{doc}"), HttpStatusCode.NotFound);
    }
}
