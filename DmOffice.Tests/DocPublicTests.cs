// [feature:dmdoc]
using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice.Tests;

/// <summary>
/// Interne Spalten eines Dokuments kommen bei niemandem an, der nur ansehen darf: Freigabe ohne Schreibrecht, Link, Chat – über keinen Weg.
/// Gesucht wird in allen Antworten (Text, Kopfzeilen, entpackte ZIPs) nach den Werten und Formeln der internen Spalten.
/// </summary>
[Collection("server")]
public class DocPublicTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public DocPublicTests(ChatFixture fx)
    {
        _fx = fx;
        Tresor.ArgonMemory = 1024; Tresor.ScryptCost = 1024; Tresor.ArgonIterations = 1;
    }

    /// <summary>Je Test ein eigener Inhalt: Gleicher Inhalt hätte denselben ETag und damit denselben bereinigten Stand.</summary>
    private readonly string _lauf = " " + Guid.NewGuid().ToString("N");
    private static readonly string[] Geheim = ["47110815", "Einkaufspreis", "ROUND(C2*1.35", "SW50ZXJuZXNCaWxk"];
    private string Voll(string stand = "eins") => """
        {"format":"dmdoc","version":1,"doc":{"type":"doc","content":[{"type":"calc","attrs":{"priv":[2],"cells":["Verkauf","=ROUND(C2*1.35,2)","Einkaufspreis","47110815"]}},{"type":"image","attrs":{"file":"offen"}},{"type":"image","attrs":{"file":"intern"}},{"type":"paragraph","text":"§"}]},"files":{"offen":{"name":"a.png","mime":"image/png","data":"T2ZmZW4="},"intern":{"name":"b.png","mime":"image/png","data":"SW50ZXJuZXNCaWxk"}}}
        """.Trim().Replace("§", stand + _lauf);
    private string Rein(string stand = "eins") => """{"type":"doc","content":[{"type":"calc","attrs":{"priv":[],"cells":["Verkauf","63,60 €"]}},{"type":"image","attrs":{"file":"offen"}},{"type":"paragraph","text":"§"}]}""".Replace("§", stand + _lauf);

    private HttpClient Anna => _fx.As("anna");
    private HttpClient Ben => _fx.As("ben");
    private static string Q(string s) => Uri.EscapeDataString(s);

    private static async Task<JsonElement> Json(Task<HttpResponseMessage> t)
    {
        var r = await t;
        Assert.True(r.IsSuccessStatusCode, (int)r.StatusCode + " " + await r.Content.ReadAsStringAsync());
        return await r.Content.ReadFromJsonAsync<JsonElement>();
    }

    /// <summary>Antwort samt Kopfzeilen als Text, ZIPs entpackt; darin darf nichts Internes stehen.</summary>
    private static async Task<(HttpStatusCode Code, string Text)> Sauber(Task<HttpResponseMessage> t, string? etag = null)
    {
        var r = await t;
        var body = await r.Content.ReadAsByteArrayAsync();
        var text = new StringBuilder(r.Headers.ToString()).Append(r.Content.Headers).Append(Encoding.UTF8.GetString(body));
        if (body.AsSpan().StartsWith("PK"u8))
        {
            using var zip = new ZipArchive(new MemoryStream(body));
            foreach (var e in zip.Entries) { using var s = new StreamReader(e.Open()); text.Append('\n').Append(e.FullName).Append('\n').Append(s.ReadToEnd()); }
        }
        var all = text.ToString();
        foreach (var g in Geheim) Assert.DoesNotContain(g, all);
        if (etag != null) Assert.DoesNotContain(etag.Trim('"'), all);
        return (r.StatusCode, all);
    }

    private async Task<(string Dir, string Path, string Etag)> Neu(bool bereinigt = true, string[]? lesen = null, string[]? schreiben = null, string[]? zeigen = null)
    {
        var dir = "dp-" + Guid.NewGuid().ToString("N")[..8];
        await Json(Anna.PostAsJsonAsync("/api/files/mkdir", new { path = dir }));
        var path = dir + "/Angebot.dmdoc";
        var etag = (await Json(Anna.PostAsJsonAsync("/api/files/save", new { path, text = Voll(), create = true, @public = bereinigt ? Rein() : null }))).GetProperty("etag").GetString()!;
        string[] r = lesen ?? [], w = schreiben ?? [], z = zeigen ?? [];
        if (r.Length + w.Length + z.Length > 0)
            (await Anna.PutAsJsonAsync("/api/files/shares", new { path = dir, members = r.Concat(w).Concat(z).Select(_fx.Id), readOnly = r.Concat(z).Select(_fx.Id), showOnly = z.Select(_fx.Id) })).EnsureSuccessStatusCode();
        return (dir, path, etag);
    }
    private static string Bei(string path) => $"Mit mir geteilt/{path[..path.IndexOf('/')]} (von Anna){path[path.IndexOf('/')..]}";

    private static Task<HttpResponseMessage> Dav(HttpClient c, string method, string path, params (string, string)[] headers)
    {
        var req = new HttpRequestMessage(new HttpMethod(method), "/remote.php/webdav/" + string.Join('/', path.Split('/').Select(Uri.EscapeDataString)));
        foreach (var (k, v) in headers) req.Headers.TryAddWithoutValidation(k, v);
        return c.SendAsync(req);
    }

    [Fact]
    public async Task Nur_ansehen_bekommt_auf_keinem_Weg_interne_Werte()
    {
        var (dir, path, etag) = await Neu(lesen: ["ben"], schreiben: ["cleo"]);
        var p = Bei(path);
        var (code, text) = await Sauber(Ben.GetAsync($"/api/files/download?path={Q(p)}&inline=true"), etag);
        Assert.Equal(HttpStatusCode.OK, code);
        Assert.Contains("63,60 €", text);
        Assert.Contains("T2ZmZW4=", text);
        Assert.Contains("\"format\":\"dmdoc\"", text);
        Assert.Contains("63,60 €", (await Sauber(Ben.GetAsync($"/api/files/download?path={Q(p)}"), etag)).Text);

        // Angaben, Listen, Suche
        foreach (var url in new[] { $"info?path={Q(p)}", $"versions?path={Q(p)}", $"?path={Q(p[..p.LastIndexOf('/')])}", $"search?q=Angebot&content=true", "search?q=47110815&content=true", "search/content?q=47110815" })
            Assert.Equal(HttpStatusCode.OK, (await Sauber(Ben.GetAsync("/api/files/" + url), etag)).Code);
        Assert.Empty((await Json(Ben.PostAsJsonAsync("/api/files/internal-docs", new { paths = new[] { p } }))).GetProperty("paths").EnumerateArray());

        // ZIP, einzeln und als Ordner
        Assert.Contains("63,60 €", (await Sauber(Ben.GetAsync($"/api/files/zip?paths={Q(p)}"), etag)).Text);
        Assert.Contains("63,60 €", (await Sauber(Ben.GetAsync($"/api/files/zip?paths={Q(p[..p.LastIndexOf('/')])}"), etag)).Text);

        // WebDAV: Größe, ETag und Inhalt passen zusammen
        var head = await Dav(Ben, "HEAD", p);
        var get = await Dav(Ben, "GET", p);
        Assert.Equal(get.Content.Headers.ContentLength, head.Content.Headers.ContentLength);
        Assert.Equal((await get.Content.ReadAsByteArrayAsync()).Length, get.Content.Headers.ContentLength);
        Assert.Contains("63,60 €", (await Sauber(Dav(Ben, "GET", p), etag)).Text);
        Assert.Contains($"<d:getcontentlength>{get.Content.Headers.ContentLength}</d:getcontentlength>", (await Sauber(Dav(Ben, "PROPFIND", p, ("Depth", "1")), etag)).Text, StringComparison.OrdinalIgnoreCase);
        await Sauber(Dav(Ben, "PROPFIND", p[..p.LastIndexOf('/')], ("Depth", "1")), etag);
        Assert.Equal(HttpStatusCode.NotModified, (await Dav(Ben, "GET", p, ("If-None-Match", get.Headers.ETag!.ToString()))).StatusCode);

        // Gemeinsames Bearbeiten
        var open = await Json(Ben.GetAsync($"/api/files/coedit/open?path={Q(p)}&format=dmdoc/1"));
        await Sauber(Ben.GetAsync($"/api/files/coedit/open?path={Q(p)}&format=dmdoc/1"), etag);
        Assert.False(open.GetProperty("write").GetBoolean());

        // Kopien: zu mir, in den Tresor, per WebDAV, einzeln und als Ordner
        await Json(Ben.PostAsJsonAsync("/api/files/move", new { from = p, to = dir + "-a.dmdoc", copy = true }));
        await Json(Ben.PostAsJsonAsync("/api/files/move", new { from = p[..p.LastIndexOf('/')], to = dir + "-b", copy = true }));
        await Json(Ben.PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-pass-1", name = "Test" }));
        await Json(Ben.PostAsJsonAsync("/api/files/move", new { from = p[..p.LastIndexOf('/')], to = $"tresor:/{dir}", copy = true }));
        Assert.Equal(HttpStatusCode.Created, (await Dav(Ben, "COPY", p, ("Destination", $"http://localhost/remote.php/webdav/{dir}-c.dmdoc"))).StatusCode);
        foreach (var own in new[] { dir + "-a.dmdoc", dir + "-b/Angebot.dmdoc", $"tresor:/{dir}/Angebot.dmdoc", dir + "-c.dmdoc" })
            Assert.Contains("63,60 €", (await Sauber(Ben.GetAsync($"/api/files/download?path={Q(own)}&inline=true"))).Text);

        // Eigentümerin und Schreibende: unverändert vollständig
        Assert.Equal(Voll(), await Anna.GetStringAsync($"/api/files/download?path={Q(path)}&inline=true"));
        Assert.Equal(Voll(), await _fx.As("cleo").GetStringAsync($"/api/files/download?path={Q(p)}&inline=true"));
        Assert.Equal(Voll(), await (await Dav(Anna, "GET", path)).Content.ReadAsStringAsync());
        Assert.Equal(Voll(), await (await Dav(_fx.As("cleo"), "GET", p)).Content.ReadAsStringAsync());
        Assert.Equal(etag, (await Json(_fx.As("cleo").GetAsync($"/api/files/info?path={Q(p)}"))).GetProperty("item").GetProperty("etag").GetString());
    }

    [Fact]
    public async Task Ohne_bereinigten_Stand_wird_nicht_ausgeliefert_bis_jemand_ihn_nachtraegt()
    {
        var (dir, path, etag) = await Neu(bereinigt: false, lesen: ["ben"]);
        var p = Bei(path);
        foreach (var t in new[] { Ben.GetAsync($"/api/files/download?path={Q(p)}&inline=true"), Ben.GetAsync($"/api/files/download?path={Q(p)}"), Ben.GetAsync($"/api/files/coedit/open?path={Q(p)}&format=dmdoc/1"),
            Ben.PostAsJsonAsync("/api/files/move", new { from = p, to = dir + "-x.dmdoc", copy = true }), Ben.PostAsJsonAsync("/api/files/move", new { from = p[..p.LastIndexOf('/')], to = dir + "-y", copy = true }) })
        {
            var (code, text) = await Sauber(t, etag);
            Assert.Equal(HttpStatusCode.Forbidden, code);
            Assert.Contains("interne Spalten", text);
        }
        Assert.Equal(HttpStatusCode.Forbidden, (await Sauber(Dav(Ben, "GET", p), etag)).Code);
        await Sauber(Ben.GetAsync($"/api/files/info?path={Q(p)}"), etag);
        Assert.Equal(HttpStatusCode.NotFound, (await Ben.GetAsync($"/api/files/info?path={dir}-y")).StatusCode);
        // Im ZIP steht, was fehlt und warum
        var zip = (await Sauber(Ben.GetAsync($"/api/files/zip?paths={Q(p[..p.LastIndexOf('/')])}"), etag)).Text;
        Assert.Contains("Angebot.dmdoc – nicht enthalten.txt", zip);

        // Nachtragen: nur mit Schreibrecht, nur zum jetzigen Inhalt, nur ohne interne Spalten
        Assert.Equal(HttpStatusCode.Forbidden, (await Ben.PostAsJsonAsync("/api/files/public-doc", new { path = p, etag, @public = Rein() })).StatusCode);
        async Task<bool> Kept(string e, string doc) => (await Json(Anna.PostAsJsonAsync("/api/files/public-doc", new { path, etag = e, @public = doc }))).GetProperty("kept").GetBoolean();
        Assert.False(await Kept("\"anders\"", Rein()));
        Assert.False(await Kept(etag, Rein().Replace("\"priv\":[]", "\"priv\":[2]")));
        Assert.False(await Kept(etag, Rein().Replace("\"priv\":[]", "\"priv\":[],\"comments\":{\"C2\":{\"t\":\"Einkaufspreis prüfen\"}}")));
        Assert.False(await Kept(etag, "kein JSON"));
        Assert.Equal(HttpStatusCode.Forbidden, (await Ben.GetAsync($"/api/files/download?path={Q(p)}")).StatusCode);
        Assert.True(await Kept(etag, Rein()));
        Assert.Contains("63,60 €", (await Sauber(Ben.GetAsync($"/api/files/download?path={Q(p)}&inline=true"), etag)).Text);
    }

    [Fact]
    public async Task Fruehere_Versionen_und_Umbenennen()
    {
        var (dir, path, etag) = await Neu(lesen: ["ben"]);
        // Zweiter Stand ohne, dritter mit bereinigtem Stand: Die erste Version geht, die zweite nicht
        var e2 = (await Json(Anna.PostAsJsonAsync("/api/files/save", new { path, text = Voll("zwei"), etag }))).GetProperty("etag").GetString()!;
        await Json(Anna.PostAsJsonAsync("/api/files/save", new { path, text = Voll("drei"), etag = e2, @public = Rein("drei") }));
        await Json(Anna.PostAsJsonAsync("/api/files/move", new { from = path, to = dir + "/Neu.dmdoc" }));
        var p = Bei(dir + "/Neu.dmdoc");
        Assert.Contains("drei", (await Sauber(Ben.GetAsync($"/api/files/download?path={Q(p)}&inline=true"))).Text);
        var versions = (await Json(Ben.GetAsync($"/api/files/versions?path={Q(p)}"))).GetProperty("items").EnumerateArray().Select(v => v.GetProperty("id").GetInt64()).ToArray();
        Assert.Equal(2, versions.Length);
        var (code, text) = await Sauber(Ben.GetAsync($"/api/files/download?path={Q(p)}&version={versions[0]}"), e2);
        Assert.Equal(HttpStatusCode.Forbidden, code);
        Assert.Contains("Diese Version enthält interne Spalten", text);
        Assert.Contains("eins", (await Sauber(Ben.GetAsync($"/api/files/download?path={Q(p)}&version={versions[1]}"), etag)).Text);
        Assert.Equal(Voll("zwei"), await Anna.GetStringAsync($"/api/files/download?path={Q(dir + "/Neu.dmdoc")}&version={versions[0]}"));
    }

    [Fact]
    public async Task Kopie_in_einen_Ordner_mit_Schreibrecht_verraet_nichts()
    {
        // Beide Ordner gehören Anna: Ben darf im einen nur ansehen, im anderen schreiben
        var (_, path, _) = await Neu(lesen: ["ben"]);
        var (ziel, _, _) = await Neu(schreiben: ["ben"]);
        var to = Bei(ziel + "/Kopie.dmdoc");
        await Json(Ben.PostAsJsonAsync("/api/files/move", new { from = Bei(path), to, copy = true }));
        Assert.Contains("63,60 €", (await Sauber(Ben.GetAsync($"/api/files/download?path={Q(to)}&inline=true"))).Text);
        Assert.Equal(HttpStatusCode.Created, (await Dav(Ben, "COPY", Bei(path), ("Destination", "http://localhost/remote.php/webdav/" + string.Join('/', Bei(ziel + "/Dav.dmdoc").Split('/').Select(Uri.EscapeDataString))))).StatusCode);
        Assert.Contains("63,60 €", (await Sauber(Ben.GetAsync($"/api/files/download?path={Q(Bei(ziel + "/Dav.dmdoc"))}"))).Text);
        // Original unberührt
        Assert.Equal(Voll(), await Anna.GetStringAsync($"/api/files/download?path={Q(path)}&inline=true"));
    }

    [Fact]
    public async Task Links_und_nur_gezeigte_Ordner()
    {
        var (dir, path, etag) = await Neu(zeigen: ["ben"]);
        Assert.Contains("63,60 €", (await Sauber(Ben.GetAsync($"/api/files/download?path={Q(Bei(path))}&inline=true"), etag)).Text);
        var anon = _fx.Factory.CreateClient();
        foreach (var (target, rel) in new[] { (path, ""), (dir, "Angebot.dmdoc") })
        {
            var token = (await Json(Anna.PostAsJsonAsync("/api/files/links", new { path = target, mode = "read" }))).GetProperty("token").GetString();
            var at = "/api/public/" + token;
            Assert.Equal(HttpStatusCode.OK, (await Sauber(anon.GetAsync(at + "/"), etag)).Code);
            foreach (var inline in new[] { "true", "false" })
                Assert.Contains("63,60 €", (await Sauber(anon.GetAsync($"{at}/download?path={rel}&inline={inline}"), etag)).Text);
            Assert.Contains("63,60 €", (await Sauber(anon.GetAsync($"{at}/zip?path="), etag)).Text);
            await Sauber(anon.GetAsync($"{at}/thumb?path={rel}"), etag);
        }
        // Neuer Stand ohne bereinigten: Der Link liefert nichts mehr aus
        await Json(Anna.PostAsJsonAsync("/api/files/save", new { path, text = Voll("zwei"), etag }));
        var t2 = (await Json(Anna.PostAsJsonAsync("/api/files/links", new { path, mode = "read", maxDownloads = 1 }))).GetProperty("token").GetString();
        for (var i = 0; i < 2; i++) // zählt nicht als Abruf
            Assert.Equal(HttpStatusCode.Forbidden, (await Sauber(anon.GetAsync($"/api/public/{t2}/download?inline=true"))).Code);
    }

    [Fact]
    public async Task Im_Chat_verschickt()
    {
        var (dir, path, etag) = await Neu();
        long Id(string p) => FileStore.Get(_fx.Space("anna").Db, p)!.FileId;
        var room = (await Json(Anna.PostAsJsonAsync("/api/chat/rooms", new { members = new[] { _fx.Id("ben") } }))).GetProperty("id").GetInt64();
        var id = (await Json(Anna.PostAsJsonAsync($"/api/chat/rooms/{room}/messages", new { text = "", refs = new object[] { new { type = "file", fileId = Id(path), mode = "send" }, new { type = "folder", fileId = Id(dir), mode = "send" } } }))).GetProperty("id").GetInt64();
        var at = $"/api/chat/messages/{id}/refs/";
        foreach (var url in new[] { "0/file", "0/file?inline=true", "1/folder/file?path=Angebot.dmdoc" })
            Assert.Contains("63,60 €", (await Sauber(Ben.GetAsync(at + url), etag)).Text);
        Assert.Equal(HttpStatusCode.OK, (await Sauber(Ben.GetAsync(at + "1/folder"), etag)).Code);
        foreach (var (url, body) in new (string, object)[] { ("0/save", new { }), ("1/folder/save", new { path = "Angebot.dmdoc" }) })
        {
            var saved = (await Json(Ben.PostAsJsonAsync(at + url, body))).GetProperty("path").GetString()!;
            Assert.Contains("63,60 €", (await Sauber(Ben.GetAsync($"/api/files/download?path={Q(saved)}"))).Text);
        }
        Assert.Contains("63,60 €", (await Sauber(Ben.GetAsync($"/api/chat/rooms/{room}/export"), etag)).Text);
        // Die Absenderin selbst: vollständig
        Assert.Equal(Voll(), await Anna.GetStringAsync(at + "0/file?inline=true"));
    }

    [Fact]
    public async Task Gemeinsames_Bearbeiten_gibt_Lesenden_weder_Schritte_noch_Auswahl()
    {
        var (_, path, etag) = await Neu(lesen: ["ben"]);
        const string api = "/api/files/coedit/";
        var a = await Json(Anna.GetAsync($"{api}open?path={Q(path)}&format=dmdoc/1"));
        var b = await Json(Ben.GetAsync($"{api}open?path={Q(Bei(path))}&format=dmdoc/1"));
        long aid = a.GetProperty("id").GetInt64(), bid = b.GetProperty("id").GetInt64();
        string As = a.GetProperty("session").GetString()!, Bs = b.GetProperty("session").GetString()!;
        Assert.Equal(1, (await Json(Anna.PostAsJsonAsync(api + "steps", new { id = aid, session = As, @base = 0, key = "k1", data = "47110815" }))).GetProperty("seq").GetInt64());
        await Json(Anna.PostAsJsonAsync(api + "presence", new { id = aid, client = "a", sel = "Einkaufspreis" }));
        var (_, text) = await Sauber(Ben.GetAsync($"{api}wait?id={bid}&session={Bs}&since=0&timeout=0&client=b"), etag);
        Assert.Contains("\"name\":\"Anna\"", text);
        await Sauber(Ben.GetAsync($"{api}open?path={Q(Bei(path))}&format=dmdoc/1"), etag);
        // Mit der Kennung der Schreibenden kommt Ben ebenso wenig an die Schritte
        Assert.Contains("changed", (await Sauber(Ben.GetAsync($"{api}wait?id={bid}&session={As}&since=0&timeout=0"), etag)).Text);
        Assert.Equal(HttpStatusCode.Forbidden, (await Ben.PostAsJsonAsync(api + "steps", new { id = bid, session = As, @base = 1, key = "k", data = "x" })).StatusCode);
        // Speichern: Ben erfährt davon und bekommt den neuen Stand
        await Json(Anna.PostAsJsonAsync(api + "save", new { id = aid, session = As, seq = 1, text = Voll("zwei"), @public = Rein("zwei") }));
        Assert.Contains("changed", (await Sauber(Ben.GetAsync($"{api}wait?id={bid}&session={Bs}&since=0&timeout=5"))).Text);
        Assert.Contains("zwei", (await Sauber(Ben.GetAsync($"{api}open?path={Q(Bei(path))}&format=dmdoc/1"))).Text);
    }

    [Fact]
    public async Task Nach_dem_Ablegen_steht_fest_wer_interne_Spalten_sieht_und_wem_der_Stand_fehlt()
    {
        async Task<(string[] People, bool Viewers, string[] Missing)> Wer(HttpClient c, string p)
        {
            var r = await Json(c.PostAsJsonAsync("/api/files/internal-docs", new { paths = new[] { p } }));
            string[] L(string k) => r.GetProperty(k).EnumerateArray().Select(x => x.GetString()!).ToArray();
            return (L("people"), r.GetProperty("viewers").GetBoolean(), L("missing"));
        }
        var (dir, path, _) = await Neu(bereinigt: false, lesen: ["ben"], schreiben: ["cleo"]);
        var a = await Wer(Anna, path);
        Assert.Equal(["Cleo"], a.People);
        Assert.True(a.Viewers);
        Assert.Equal([path], a.Missing);
        Assert.Equal(["Anna"], (await Wer(_fx.As("cleo"), Bei(dir + "/Angebot.dmdoc"))).People);
        var (_, allein, _) = await Neu();
        var b = await Wer(Anna, allein);
        Assert.Empty(b.People);
        Assert.False(b.Viewers);
        Assert.Empty(b.Missing);
        await Json(Anna.PostAsJsonAsync("/api/files/links", new { path = allein, mode = "read" }));
        Assert.True((await Wer(Anna, allein)).Viewers);
    }

    [Fact]
    public async Task Dokument_ohne_interne_Spalten_bleibt_unveraendert()
    {
        var (dir, _, _) = await Neu(lesen: ["ben"]);
        var text = """{"format":"dmdoc","version":1,"doc":{"type":"doc","attrs":{"priv":[]}},"files":{}}""";
        await Json(Anna.PostAsJsonAsync("/api/files/save", new { path = dir + "/Brief.dmdoc", text, create = true }));
        Assert.Equal(text, await Ben.GetStringAsync($"/api/files/download?path={Q(Bei(dir + "/Brief.dmdoc"))}&inline=true"));
    }

    [Fact]
    public void Erkennt_interne_Spalten_auch_ueber_Stueckgrenzen()
    {
        foreach (var pad in new[] { 0, 128 * 1024 - 5, 128 * 1024 - 1, 256 * 1024 - 260 })
            Assert.True(DocCopies.Mentions(new MemoryStream(Encoding.UTF8.GetBytes(new string('x', pad) + "\"priv\":[3]" + new string('y', 300_000)))));
        Assert.False(DocCopies.Mentions(new MemoryStream(Encoding.UTF8.GetBytes(new string('x', 400_000) + "\"priv\":[]"))));
    }
}
// [/feature:dmdoc]
