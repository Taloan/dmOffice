// [feature:dmdoc]
using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Core;

namespace DmOffice.Tests;

/// <summary>Dokumente mit internen Spalten: in Ordnern finden und im ZIP durch Kopien ohne diese Spalten ersetzen.</summary>
[Collection("server")]
public class DocCopiesTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public DocCopiesTests(ChatFixture fx)
    {
        _fx = fx;
        Tresor.ArgonMemory = 1024; Tresor.ScryptCost = 1024; Tresor.ArgonIterations = 1;
    }

    private const string Intern = """{"format":"dmdoc","doc":{"attrs":{"priv":[2,3]}},"files":{}}""";
    private const string Offen = """{"format":"dmdoc","doc":{"attrs":{"priv":[]},"text":"er schrieb \"priv\":[2]"},"files":{}}""";

    private static async Task Save(HttpClient c, string path, string text) =>
        Assert.Equal(HttpStatusCode.OK, (await c.PostAsJsonAsync("/api/files/save", new { path, text, create = true })).StatusCode);

    private static async Task<string[]> Find(HttpClient c, params string[] paths)
    {
        var r = await c.PostAsJsonAsync("/api/files/internal-docs", new { paths });
        Assert.True(r.IsSuccessStatusCode, await r.Content.ReadAsStringAsync());
        return (await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("paths").EnumerateArray().Select(x => x.GetString()!).Order().ToArray();
    }

    private static async Task<Dictionary<string, string>> Zip(HttpClient c, string path, params (string Of, string Name, string Text)[] copies)
    {
        var form = new MultipartFormDataContent { { new StringContent(path), "paths" }, { new StringContent("alles"), "name" } };
        foreach (var x in copies)
        {
            form.Add(new StringContent(x.Of), "copyOf");
            form.Add(new ByteArrayContent(Encoding.UTF8.GetBytes(x.Text)), "copy", x.Name);
        }
        var r = await c.PostAsync("/api/files/zip", form);
        Assert.True(r.IsSuccessStatusCode, await r.Content.ReadAsStringAsync());
        using var zip = new ZipArchive(await r.Content.ReadAsStreamAsync());
        return zip.Entries.Where(e => !e.FullName.EndsWith('/')).ToDictionary(e => e.FullName, e => { using var s = new StreamReader(e.Open()); return s.ReadToEnd(); });
    }

    [Fact]
    public async Task Ordner_findet_Dokumente_und_ZIP_nimmt_die_Kopien()
    {
        var c = _fx.As("dora");
        await c.PostAsJsonAsync("/api/files/mkdir", new { path = "dcp" });
        await c.PostAsJsonAsync("/api/files/mkdir", new { path = "dcp/unter" });
        await Save(c, "dcp/unter/Angebot.dmdoc", Intern);
        await Save(c, "dcp/Brief.dmdoc", Offen);
        await Save(c, "dcp/Notiz.txt", Intern);
        Assert.Equal(["dcp/unter/Angebot.dmdoc"], await Find(c, "dcp"));
        Assert.Empty(await Find(c, "dcp/Brief.dmdoc", "dcp/Notiz.txt"));
        Assert.Contains("dcp/unter/Angebot.dmdoc", await Find(c, ""));

        var zip = await Zip(c, "dcp", ("dcp/unter/Angebot.dmdoc", "Angebot (ohne interne Spalten).dmdoc", "Kopie"));
        Assert.Equal("Kopie", zip["dcp/unter/Angebot (ohne interne Spalten).dmdoc"]);
        Assert.Equal(3, zip.Count);
        Assert.DoesNotContain("dcp/unter/Angebot.dmdoc", zip.Keys);
        // Ohne Kopien wie gespeichert
        Assert.Equal(Intern, (await Zip(c, "dcp"))["dcp/unter/Angebot.dmdoc"]);
    }

    [Fact]
    public async Task Im_Tresor_ebenso()
    {
        var c = _fx.As("dora");
        await c.PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-pass-1", name = "Test" });
        await c.PostAsJsonAsync("/api/files/mkdir", new { path = "tresor:/dcp" });
        await Save(c, "tresor:/dcp/Angebot.dmdoc", Intern);
        Assert.Equal(["tresor:/dcp/Angebot.dmdoc"], await Find(c, "tresor:/dcp"));
        var zip = await Zip(c, "tresor:/dcp", ("tresor:/dcp/Angebot.dmdoc", "Angebot (ohne interne Spalten).dmdoc", "Kopie"));
        Assert.Equal("Kopie", Assert.Single(zip).Value);
        Assert.Equal("dcp/Angebot (ohne interne Spalten).dmdoc", Assert.Single(zip).Key);
    }

    [Fact]
    public async Task Unvollstaendige_Kopien_brechen_ab()
    {
        var c = _fx.As("dora");
        await Save(c, "dcp-x.dmdoc", Intern);
        var form = new MultipartFormDataContent { { new StringContent("dcp-x.dmdoc"), "paths" }, { new StringContent("dcp-x.dmdoc"), "copyOf" } };
        Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsync("/api/files/zip", form)).StatusCode);
    }
}
// [/feature:dmdoc]
