// [feature:filecmds]
using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Storage;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>Eigenschaften und ZIP für externe Ordner (Kennung filecmds, Storage/ExternalFolderExtras.cs).</summary>
[Collection("server")]
public class ExternalFolderExtrasTests : IClassFixture<FilesServerFixture>
{
    private readonly FilesServerFixture _fx;
    public ExternalFolderExtrasTests(FilesServerFixture fx) => _fx = fx;

    /// <summary>Externer Ordner auf dem Server mit Inhalt: Fotos/a.jpg (3 Bytes), Fotos/Urlaub/b.txt (5 Bytes), leer/</summary>
    private async Task With(Func<string, string, Task> test)
    {
        var config = _fx.Factory.Services.GetRequiredService<ServerConfig>();
        var me = _fx.Factory.Services.GetRequiredService<UserStore>().ByLogin(FilesServerFixture.Login)!.Id;
        var root = Directory.CreateTempSubdirectory("dmext-extras").FullName;
        var before = config.Current.ExternalFolders;
        var id = "ext" + Guid.NewGuid().ToString("N")[..8];
        try
        {
            config.Update(s => s.ExternalFolders = [new ExternalFolderDef { Id = id, Name = "NAS", Path = root, Users = [me] }]);
            Directory.CreateDirectory(Path.Combine(root, "Fotos", "Urlaub"));
            Directory.CreateDirectory(Path.Combine(root, "leer"));
            await File.WriteAllBytesAsync(Path.Combine(root, "Fotos", "a.jpg"), [1, 2, 3]);
            await File.WriteAllTextAsync(Path.Combine(root, "Fotos", "Urlaub", "b.txt"), "hallo");
            await test(id, root);
        }
        finally
        {
            config.Update(s => s.ExternalFolders = before);
            try { Directory.Delete(root, true); } catch (IOException) { }
        }
    }

    [Fact]
    public Task Eigenschaften_zaehlen_rekursiv() => With(async (id, _) =>
    {
        var p = await _fx.Client().GetFromJsonAsync<JsonElement>($"/api/files/external/props?mount={id}&path=Fotos");
        Assert.Equal(2, p.GetProperty("files").GetInt64());
        Assert.Equal(1, p.GetProperty("folders").GetInt64());
        Assert.Equal(8, p.GetProperty("bytes").GetInt64());
        Assert.False(p.GetProperty("partial").GetBoolean());
        var all = await _fx.Client().GetFromJsonAsync<JsonElement>($"/api/files/external/props?mount={id}&path=");
        Assert.Equal(3, all.GetProperty("folders").GetInt64());
        Assert.Equal(HttpStatusCode.NotFound, (await _fx.Client().GetAsync($"/api/files/external/props?mount={id}&path=Fotos/a.jpg")).StatusCode);
    });

    [Fact]
    public Task Eigenschaften_mit_Grenze_melden_Teilergebnis() => With(async (id, _) =>
    {
        var max = ExternalFolderExtras.MaxEntries;
        ExternalFolderExtras.MaxEntries = 1;
        try
        {
            var p = await _fx.Client().GetFromJsonAsync<JsonElement>($"/api/files/external/props?mount={id}&path=");
            Assert.True(p.GetProperty("partial").GetBoolean());
        }
        finally { ExternalFolderExtras.MaxEntries = max; }
    });

    [Fact]
    public Task Zip_enthaelt_Ordner_und_Dateien_relativ_zum_Ordner() => With(async (id, _) =>
    {
        var r = await _fx.Client().PostAsync("/api/files/external/zip", new FormUrlEncodedContent([
            new("mount", id), new("paths", "Fotos"), new("paths", "leer"), new("base", ""), new("name", "Auswahl")]));
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        using var zip = new ZipArchive(new MemoryStream(await r.Content.ReadAsByteArrayAsync()));
        var names = zip.Entries.Select(e => e.FullName).ToHashSet();
        Assert.Contains("Fotos/a.jpg", names);
        Assert.Contains("Fotos/Urlaub/b.txt", names);
        Assert.Contains("leer/", names);
        using var b = new StreamReader(zip.GetEntry("Fotos/Urlaub/b.txt")!.Open());
        Assert.Equal("hallo", await b.ReadToEndAsync());
    });

    [Fact]
    public Task Zip_ueber_der_Grenze_wird_abgelehnt() => With(async (id, _) =>
    {
        var before = FilesApi.ZipLimitOf;
        FilesApi.ZipLimitOf = () => 4;
        try
        {
            var r = await _fx.Client().PostAsync("/api/files/external/zip", new FormUrlEncodedContent([new("mount", id), new("paths", "Fotos")]));
            Assert.Equal((HttpStatusCode)413, r.StatusCode);
        }
        finally { FilesApi.ZipLimitOf = before; }
    });

    [Fact]
    public async Task Ohne_Freischaltung_nicht_da()
    {
        var before = Features.InReleaseOff.ToList();
        Features.Set(before.Append(Features.FileCmds));
        try
        {
            await With(async (id, _) =>
            {
                Assert.Equal(HttpStatusCode.NotFound, (await _fx.Client().GetAsync($"/api/files/external/props?mount={id}&path=")).StatusCode);
                Assert.Equal(HttpStatusCode.NotFound, (await _fx.Client().GetAsync($"/api/files/external/zip?mount={id}&paths=Fotos")).StatusCode);
            });
        }
        finally { Features.Set(before); }
    }
}
// [/feature:filecmds]
