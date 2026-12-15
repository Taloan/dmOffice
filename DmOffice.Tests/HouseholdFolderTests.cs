using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Household;

namespace DmOffice.Tests;

/// <summary>
/// Ordner Household (Kennung hhfolder): Systemordner des Haushalts, immer ausgeblendet unter Dateien (Liste, Suche, „Zuletzt verwendet“) und über WebDAV –
/// ohne Einstellung. Über seinen Pfad bleibt er für den Haushalt erreichbar.
/// </summary>
[Collection("server")]
public class HouseholdFolderTests : IClassFixture<FilesServerFixture>
{
    private readonly FilesServerFixture _fx;
    public HouseholdFolderTests(FilesServerFixture fx) => _fx = fx;

    private async Task<string> Propfind(string url)
    {
        var req = new HttpRequestMessage(new HttpMethod("PROPFIND"), url);
        req.Headers.Add("Depth", "1");
        return await (await _fx.Client().SendAsync(req)).Content.ReadAsStringAsync();
    }

    private static IEnumerable<string> Paths(JsonElement r) =>
        r.GetProperty("items").EnumerateArray().Select(i => i.TryGetProperty("item", out var x) ? x : i).Select(i => i.GetProperty("path").GetString() ?? "");

    [Fact]
    public async Task Ordner_Household_ist_immer_ausgeblendet_und_bleibt_erreichbar()
    {
        if (!Features.On(Features.Household) || !Features.On(Features.HouseholdFolder)) return;
        var name = "bon-" + Guid.NewGuid().ToString("N")[..6] + ".pdf";
        var path = HouseholdApi.HouseholdDir + "/Receipts/2026/" + name;
        FileStore.EnsureDir(_fx.Db, HouseholdApi.HouseholdDir + "/Receipts/2026");
        FileStore.Put(_fx.Db, path, "%PDF-1.4"u8.ToArray(), "application/pdf");
        var c = _fx.Client();

        Assert.DoesNotContain(HouseholdApi.HouseholdDir, Paths(await c.GetFromJsonAsync<JsonElement>("/api/files?path=")));
        Assert.DoesNotContain(path, Paths(await c.GetFromJsonAsync<JsonElement>("/api/files/search?q=" + name[..10])));
        Assert.DoesNotContain(path, Paths(await c.GetFromJsonAsync<JsonElement>("/api/files/recent")));
        Assert.DoesNotContain(">/remote.php/webdav/" + HouseholdApi.HouseholdDir + "/<", await Propfind("/remote.php/webdav/"));
        Assert.NotEqual(HttpStatusCode.OK, (await c.GetAsync("/remote.php/webdav/" + path)).StatusCode);

        // Der Haushalt öffnet Belege weiter über den Pfad; die Ablage behält die Datei
        Assert.Equal(HttpStatusCode.OK, (await c.GetAsync("/api/files/download?path=" + Uri.EscapeDataString(path))).StatusCode);
        Assert.NotNull(FileStore.Get(_fx.Db, path));
    }

    [Fact]
    public async Task Galerie_laesst_Household_fest_weg_ohne_Foto_Ausnahme()
    {
        if (!Features.On(Features.Household) || !Features.On(Features.HouseholdFolder)) return;
        var name = "inv-" + Guid.NewGuid().ToString("N")[..6] + ".png";
        var path = "Household/Inventory/2026/" + name;
        FileStore.EnsureDir(_fx.Db, "Household/Inventory/2026");
        FileStore.Put(_fx.Db, path, Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), "image/png");
        var c = _fx.Client();

        // Ansicht Fotos (Suche nach Art) wie die Galerie: ohne Household, auch ohne Eintrag in den Foto-Ausnahmen
        Assert.DoesNotContain(path, Paths(await c.GetFromJsonAsync<JsonElement>("/api/files/search?photos=true&type=image&q=" + name[..10])));

        // Frühere Foto-Ausnahmen für Household verschwinden beim Öffnen des Haushalts, andere bleiben
        Assert.True((await c.PutAsJsonAsync("/api/files/photo-excludes", new { folders = new[] { "Household/Receipts", "Household/Inventory", "Musik" } })).IsSuccessStatusCode);
        Assert.True((await c.GetAsync("/api/household")).IsSuccessStatusCode);
        var left = (await c.GetFromJsonAsync<JsonElement>("/api/files/photo-excludes")).EnumerateArray().Select(x => x.GetString()).ToList();
        Assert.Equal(["Musik"], left);
    }
}
