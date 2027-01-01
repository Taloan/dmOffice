// [feature:dmdoc]
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>Speichern der Editoren über /api/files/save in einer Freigabe: „nur lesen“ lehnt jede Art von Speichern ab, mit Schreibrecht geht es.</summary>
[Collection("server")]
public class DocSaveTests(SharedCalendarFixture fx) : IClassFixture<SharedCalendarFixture>
{
    [Theory]
    [InlineData("brief.dmdoc")]
    [InlineData("plan.dmtable")]
    public async Task Nur_lesen_lehnt_das_Speichern_ab(string name)
    {
        var db = fx.Factory.Services.GetRequiredService<Spaces>().Get(fx.Users["anna"].Id).Db;
        var dir = "Freigabe-" + Guid.NewGuid().ToString("N")[..8];
        FileStore.EnsureDir(db, dir);
        FileStore.Put(db, dir + "/" + name, "Anfang"u8.ToArray(), null);
        (await fx.As("anna").PutAsJsonAsync("/api/files/shares", new { path = dir, members = new[] { fx.Users["ben"].Id, fx.Users["cleo"].Id }, readOnly = new[] { fx.Users["ben"].Id } })).EnsureSuccessStatusCode();
        string seen = $"Mit mir geteilt/{dir} (von Anna)/", path = seen + name;
        HttpClient ben = fx.As("ben"), cleo = fx.As("cleo");
        string Text() => Encoding.UTF8.GetString(FileStore.Data(db, dir + "/" + name)!);

        // Lesen geht, der ETag ist also bekannt
        var etag = (await ben.GetFromJsonAsync<JsonElement>("/api/files/info?path=" + Uri.EscapeDataString(path))).GetProperty("item").GetProperty("etag").GetString();
        Assert.False(string.IsNullOrEmpty(etag));
        object[] tries =
        [
            new { path, text = "fremd", etag, sitting = "s1", @explicit = false },
            new { path, text = "fremd", etag, sitting = "s1", @explicit = true },
            new { path, text = "fremd", etag },
            new { path, text = "fremd" },
            new { path = seen + "neu-" + name, text = "fremd", create = true },
        ];
        foreach (var body in tries) Assert.Equal(HttpStatusCode.Forbidden, (await ben.PostAsJsonAsync("/api/files/save", body)).StatusCode);
        Assert.Equal("Anfang", Text());
        Assert.Null(FileStore.Get(db, dir + "/neu-" + name));

        // Wer nur ansehen darf, bekommt bei Dokumenten einen eigenen ETag (DocPublic)
        etag = (await cleo.GetFromJsonAsync<JsonElement>("/api/files/info?path=" + Uri.EscapeDataString(path))).GetProperty("item").GetProperty("etag").GetString();
        (await cleo.PostAsJsonAsync("/api/files/save", new { path, text = "von Cleo", etag, sitting = "s2", @explicit = false })).EnsureSuccessStatusCode();
        Assert.Equal("von Cleo", Text());
    }
}
// [/feature:dmdoc]
