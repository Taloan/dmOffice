using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Dav;
using DmOffice.Office;
using D = DmOffice.Dms.Dms;

namespace DmOffice.Tests;

// [feature:dmsinternal]
/// <summary>Dokumente in der geschützten Ablage des DMS im Office-Editor: Das DMS öffnet sie unter ihrem internen Pfad;
/// alles andere im Systemordner der Ablagebereiche bleibt verborgen.</summary>
[Collection("server")]
public class WopiDmsTests : IClassFixture<WopiFixture>
{
    private readonly WopiFixture _fx;
    public WopiDmsTests(WopiFixture fx) => _fx = fx;

    /// <summary>Datei unter .dms/&lt;Profil&gt; ablegen, auf Wunsch als Dokument des DMS.</summary>
    private string Put(string name, bool doc = true, bool fixedDoc = false)
    {
        Assert.True(DmsAreas.On);
        var db = _fx.Berta.Db;
        var path = DmsAreas.DirOf("p1") + "/2026/" + name;
        FileStore.EnsureDir(db, FileStore.Parent(path));
        FileStore.Put(db, path, OfficeTemplates.Create("docx"), null);
        if (!doc) return path;
        D.Ensure(db);
        db.Exec("INSERT INTO dms_docs(fileid, state, title, imported, original_name, sha256) VALUES($f, 'done', $n, 0, $n, $n)",
            ("$f", FileStore.Get(db, path)!.FileId), ("$n", name));
        if (fixedDoc) D.Fix(db, (long)db.Scalar("SELECT id FROM dms_docs WHERE original_name = $n", ("$n", name))!);
        return path;
    }

    private Task<HttpResponseMessage> Open(string path, bool? dms = true, bool? view = null) =>
        _fx.Client().PostAsJsonAsync("/api/office/open", new { path, dms, view });

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode} {await r.Content.ReadAsStringAsync()}");
        return JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.Clone();
    }

    [Fact]
    public async Task Dokument_des_DMS_oeffnet_unter_seinem_internen_Pfad_zum_Bearbeiten()
    {
        var path = Put("Angebot.docx");
        var s = await Json(await Open(path));
        Assert.True(s.GetProperty("write").GetBoolean());
        Assert.Contains("WOPISrc=", s.GetProperty("url").GetString());
        // Nur ansehen, wenn die Oberfläche es so verlangt
        Assert.False((await Json(await Open(path, view: true))).GetProperty("write").GetBoolean());
    }

    /// <summary>DMS deaktiviert: Die Dokumente bleiben verborgen und gesperrt, auch unter ihrem internen Pfad.</summary>
    [Fact]
    public async Task Bei_deaktiviertem_DMS_sind_die_Dokumente_ueber_keinen_Weg_erreichbar()
    {
        var path = Put("Geheim.docx");
        var off = DmOffice.Core.Features.Off;
        DmOffice.Core.Features.SetModulesOff(["dms"]);
        try
        {
            Assert.Equal(HttpStatusCode.NotFound, (await Open(path)).StatusCode);
            var u = Uri.EscapeDataString(path);
            Assert.False((await _fx.Client().GetAsync("/api/files/download?path=" + u)).IsSuccessStatusCode);
            Assert.False((await _fx.Client().PostAsJsonAsync("/api/files/delete", new { paths = new[] { path } })).IsSuccessStatusCode);
            Assert.DoesNotContain("\".dms\"", await _fx.Client().GetStringAsync("/api/files/?path="));
            Assert.False((await _fx.Client().GetAsync("/dav/" + path)).IsSuccessStatusCode);
            Assert.NotNull(FileStore.Get(_fx.Berta.Db, path));
        }
        finally { DmOffice.Core.Features.SetModulesOff([]); }
        Assert.Equal(off.Order(), DmOffice.Core.Features.Off.Order());
        Assert.Equal(HttpStatusCode.OK, (await Open(path)).StatusCode);
    }

    /// <summary>Anfrage des Office-Servers an die Datei hinter der Antwort von /api/office/open (signiert für die eingestellte Adresse).</summary>
    private async Task<HttpResponseMessage> Wopi(JsonElement opened, HttpMethod method, string suffix, byte[]? save = null, Action<HttpRequestMessage>? more = null)
    {
        var token = opened.GetProperty("token").GetString()!;
        var src = Uri.UnescapeDataString(opened.GetProperty("url").GetString()!.Split("WOPISrc=")[1].Split('&')[0]);
        var req = _fx.Office.Request(method, new Uri(src).AbsolutePath + suffix, token, null, src + suffix + "?access_token=" + Uri.EscapeDataString(token));
        if (save != null)
        {
            req.Headers.Add("X-WOPI-Override", "PUT");
            req.Content = new ByteArrayContent(save);
        }
        more?.Invoke(req);
        return await _fx.Client(null).SendAsync(req);
    }

    /// <summary>Der Office-Server liest das geöffnete Dokument des DMS und speichert es an seinem internen Pfad.</summary>
    [Fact]
    public async Task Office_Server_liest_und_speichert_das_Dokument_des_DMS()
    {
        var path = Put("Protokoll.docx");
        var s = await Json(await Open(path));
        var info = await Json(await Wopi(s, HttpMethod.Get, ""));
        Assert.Equal("Protokoll.docx", info.GetProperty("BaseFileName").GetString());
        Assert.True(info.GetProperty("UserCanWrite").GetBoolean());
        var get = await Wopi(s, HttpMethod.Get, "/contents");
        Assert.Equal(HttpStatusCode.OK, get.StatusCode);
        Assert.Equal(OfficeTemplates.Create("docx"), await get.Content.ReadAsByteArrayAsync());
        var fresh = Samples.Docx("Im Office-Editor geändert");
        Assert.Equal(HttpStatusCode.OK, (await Wopi(s, HttpMethod.Post, "/contents", fresh)).StatusCode);
        Assert.Equal(fresh, FileStore.Data(_fx.Berta.Db, path));
    }

    /// <summary>„Speichern unter“ legt nichts am DMS vorbei in dessen Ordner: Die Oberfläche bietet es nicht an, der Aufruf wird abgelehnt.</summary>
    [Fact]
    public async Task Speichern_unter_gibt_es_neben_einem_Dokument_des_DMS_nicht()
    {
        var path = Put("Konzept.docx");
        var s = await Json(await Open(path));
        Assert.True((await Json(await Wopi(s, HttpMethod.Get, ""))).GetProperty("UserCanNotWriteRelative").GetBoolean());
        foreach (var header in new[] { "X-WOPI-SuggestedTarget", "X-WOPI-RelativeTarget" })
        {
            var r = await Wopi(s, HttpMethod.Post, "", Samples.Docx("Daneben"), q => { q.Headers.Remove("X-WOPI-Override"); q.Headers.Add("X-WOPI-Override", "PUT_RELATIVE"); q.Headers.Add(header, "Kopie.docx"); });
            Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
        }
        Assert.Null(FileStore.Get(_fx.Berta.Db, FileStore.Parent(path) + "/Kopie.docx"));
    }

    /// <summary>Ein fixiertes Dokument liest der Office-Server, er speichert es aber nicht - auch nicht mit dem Zugang zum Ansehen.</summary>
    [Fact]
    public async Task Office_Server_speichert_ein_fixiertes_Dokument_nicht()
    {
        var path = Put("Urkunde.docx", fixedDoc: true);
        var s = await Json(await Open(path));
        var info = await Json(await Wopi(s, HttpMethod.Get, ""));
        Assert.False(info.GetProperty("UserCanWrite").GetBoolean());
        Assert.Equal(HttpStatusCode.OK, (await Wopi(s, HttpMethod.Get, "/contents")).StatusCode);
        var put = await Wopi(s, HttpMethod.Post, "/contents", Samples.Docx("Nachträglich geändert"));
        Assert.False(put.IsSuccessStatusCode, $"{(int)put.StatusCode}");
        Assert.Equal(OfficeTemplates.Create("docx"), FileStore.Data(_fx.Berta.Db, path));

        // Wird ein zum Bearbeiten geöffnetes Dokument danach fixiert, speichert der Office-Server ab da nicht mehr
        var later = Put("Zusage.docx");
        var open = await Json(await Open(later));
        Assert.True(open.GetProperty("write").GetBoolean());
        var db = _fx.Berta.Db;
        D.Fix(db, (long)db.Scalar("SELECT id FROM dms_docs WHERE original_name = $n", ("$n", "Zusage.docx"))!);
        var after = await Wopi(open, HttpMethod.Post, "/contents", Samples.Docx("Nach dem Fixieren"));
        Assert.False(after.IsSuccessStatusCode, $"{(int)after.StatusCode}");
        Assert.Equal(OfficeTemplates.Create("docx"), FileStore.Data(db, later));
    }

    [Fact]
    public async Task Fixiertes_Dokument_oeffnet_nur_zum_Ansehen()
    {
        var s = await Json(await Open(Put("Vertrag.docx", fixedDoc: true)));
        Assert.False(s.GetProperty("write").GetBoolean());
    }

    [Fact]
    public async Task Im_Systemordner_der_Ablage_oeffnet_nur_was_ein_Dokument_des_DMS_ist()
    {
        // Eine Datei dort, die kein Dokument ist, gibt es auch für das DMS nicht
        Assert.Equal(HttpStatusCode.NotFound, (await Open(Put("Fremd.docx", doc: false))).StatusCode);
        // Ohne die Angabe des DMS bleibt der interne Pfad verborgen, auch für ein Dokument
        var path = Put("Brief.docx");
        Assert.Equal(HttpStatusCode.NotFound, (await Open(path, dms: null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Open(path, dms: false)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Open(DmsAreas.DirOf("p1") + "/2026/Fehlt.docx")).StatusCode);
    }
}
// [/feature:dmsinternal]
