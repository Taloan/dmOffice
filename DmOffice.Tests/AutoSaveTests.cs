// [feature:dmtable]
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>Versionen der Editoren: automatisches Speichern wird gebündelt, der Stand vom Beginn der Bearbeitung bleibt immer.</summary>
[Collection("server")]
public class AutoSaveTests : IClassFixture<SharedCalendarFixture>
{
    private readonly SharedCalendarFixture _fx;
    public AutoSaveTests(SharedCalendarFixture fx) => _fx = fx;

    private UserDb Db => _fx.Factory.Services.GetRequiredService<Spaces>().Get(_fx.Users["anna"].Id).Db;
    private static async Task<JsonElement> Json(Task<HttpResponseMessage> t)
    {
        var r = await t;
        Assert.True(r.IsSuccessStatusCode, (int)r.StatusCode + " " + await r.Content.ReadAsStringAsync());
        return await r.Content.ReadFromJsonAsync<JsonElement>();
    }
    private string NewFile(string name = "plan.dmtable", string text = "vorher")
    {
        var dir = "Versionen-" + Guid.NewGuid().ToString("N")[..8];
        FileStore.EnsureDir(Db, dir);
        FileStore.Put(Db, dir + "/" + name, Encoding.UTF8.GetBytes(text), null);
        return dir + "/" + name;
    }
    /// <summary>Wie der Editor: mit dem ETag des jetzigen Stands. sitting null: übriges Speichern.</summary>
    private Task Save(string path, string text, string? sitting, bool @explicit = false, string user = "anna") =>
        Json(_fx.As(user).PostAsJsonAsync("/api/files/save", new { path = user == "anna" ? path : Seen(path), text, etag = FileStore.Get(Db, path)!.Etag, sitting, @explicit }));
    private static string Seen(string path) => $"Mit mir geteilt/{path[..path.IndexOf('/')]} (von Anna)/{path[(path.IndexOf('/') + 1)..]}";
    private async Task Share(string path, string member) =>
        (await _fx.As("anna").PutAsJsonAsync("/api/files/shares", new { path = path[..path.IndexOf('/')], members = new[] { _fx.Users[member].Id }, readOnly = Array.Empty<string>() })).EnsureSuccessStatusCode();
    /// <summary>Inhalte der Versionen, älteste zuerst</summary>
    private string[] Versions(string path)
    {
        var id = FileStore.Get(Db, path)!.FileId;
        return FileStore.Versions(Db, id).Select(v => Encoding.UTF8.GetString(FileStore.VersionData(Db, id, v.Id)!)).Reverse().ToArray();
    }
    private void Later(string path, int minutes) => Db.Exec("UPDATE file_autosaves SET at=at-$m WHERE fileid=$f", ("$m", minutes * 60), ("$f", FileStore.Get(Db, path)!.FileId));
    private async Task Limit(int max, Func<Task> run)
    {
        var old = FileRetention.Load(Db);
        FileRetention.Save(Db, old with { VersionsMode = "fixed", VersionsMax = max, VersionsDays = 0 });
        try { await run(); } finally { FileRetention.Save(Db, old); }
    }

    [Theory]
    [InlineData("plan.dmtable")]
    [InlineData("brief.dmdoc")]
    public async Task Automatisches_Speichern_legt_eine_Version_am_Beginn_und_dann_alle_zehn_Minuten_an(string name)
    {
        var path = NewFile(name);
        for (var i = 1; i <= 5; i++) await Save(path, "a" + i, "s1");
        Assert.Equal(["vorher"], Versions(path));
        Later(path, 11);
        await Save(path, "a6", "s1");
        await Save(path, "a7", "s1");
        Assert.Equal(["vorher", "a5"], Versions(path));
    }

    [Fact]
    public async Task Uebriges_Speichern_bleibt_unveraendert()
    {
        var text = NewFile("notiz.txt");
        foreach (var x in new[] { "1", "2", "3" }) await Save(text, x, "s1");
        Assert.Equal(["vorher", "1", "2"], Versions(text));
        var table = NewFile();
        foreach (var x in new[] { "1", "2", "3" }) await Save(table, x, null);
        Assert.Equal(["vorher", "1", "2"], Versions(table));
    }

    [Fact]
    public async Task Ausdrueckliches_Speichern_und_Aenderungen_von_aussen_bleiben_erhalten()
    {
        var path = NewFile();
        await Save(path, "a1", "s1");
        await Save(path, "bewusst", "s1", true);
        await Save(path, "a2", "s1");
        await Save(path, "a3", "s1");
        Assert.Equal(["vorher", "a1", "bewusst"], Versions(path));
        // Ohne neue Änderung ausdrücklich gespeichert: der automatisch geschriebene Stand bleibt trotzdem, auch nach einem unveränderten automatischen
        await Save(path, "a3", "s1", true);
        await Save(path, "a3", "s1");
        await Save(path, "a4", "s1");
        Assert.Equal(["vorher", "a1", "bewusst", "a3"], Versions(path));
        FileStore.Put(Db, path, "WebDAV"u8.ToArray(), null);
        await Save(path, "a5", "s1");
        Assert.Equal(["vorher", "a1", "bewusst", "a3", "a4", "WebDAV"], Versions(path));
    }

    [Fact]
    public async Task Neue_Bearbeitung_und_anderer_Benutzer_bekommen_immer_eine_eigene_Version()
    {
        var path = NewFile();
        await Share(path, "cleo");
        await Save(path, "a1", "s1");
        await Save(path, "a2", "s1");
        // Gleich danach neu geöffnet
        await Save(path, "b1", "s2");
        await Save(path, "b2", "s2");
        Assert.Equal(["vorher", "a2"], Versions(path));
        // Gleiche Kennung eines anderen Benutzers gilt nicht als dieselbe Bearbeitung
        await Save(path, "c1", "s2", user: "cleo");
        await Save(path, "b3", "s2");
        Assert.Equal(["vorher", "a2", "b2", "c1"], Versions(path));
    }

    [Fact]
    public async Task Die_letzte_Fassung_vor_der_Bearbeitung_geht_nie_verloren()
    {
        var path = NewFile();
        await Limit(3, async () =>
        {
            for (var i = 1; i <= 8; i++) { await Save(path, "a" + i, "s1"); await Save(path, "a" + i + "x", "s1", i % 2 == 0); Later(path, 11); }
            var v = Versions(path);
            Assert.Equal(3, v.Length);
            Assert.Equal("vorher", v[0]);
            // Auch das stündliche Aufräumen lässt sie stehen, in beiden Arten
            FileRetention.Apply(Db, DateTime.UtcNow);
            Assert.Equal(v, Versions(path));
            // Die nächste Bearbeitung schützt ihren eigenen Beginn
            await Save(path, "b1", "s2");
            for (var i = 2; i <= 8; i++) { Later(path, 11); await Save(path, "b" + i, "s2"); }
            v = Versions(path);
            Assert.Equal(3, v.Length);
            Assert.Equal("a8x", v[0]);
        });
        var auto = NewFile();
        await Save(auto, "a1", "s1");
        await Save(auto, "a2", "s1", true);
        await Save(auto, "a3", "s1");
        FileRetention.Apply(Db, DateTime.UtcNow);
        Assert.Contains("vorher", Versions(auto));
    }

    [Fact]
    public async Task Gemeinsamer_Stand_wird_gebuendelt_und_behaelt_den_Stand_vor_jedem_weiteren_Benutzer()
    {
        const string api = "/api/files/coedit/";
        var path = NewFile();
        await Share(path, "cleo");
        HttpClient anna = _fx.As("anna"), cleo = _fx.As("cleo");
        Task<JsonElement> Open(HttpClient c, string p) => Json(c.GetAsync($"{api}open?path={Uri.EscapeDataString(p)}&format=dmtable%2F1"));
        Task<JsonElement> Post(HttpClient c, string what, object body) => Json(c.PostAsJsonAsync(api + what, body));
        long n = 0;
        async Task Write(HttpClient c, JsonElement o, string text, bool @explicit = false)
        {
            long id = o.GetProperty("id").GetInt64();
            var session = o.GetProperty("session").GetString();
            Assert.Equal("ok", (await Post(c, "steps", new { id, session, @base = n, key = "k" + n, data = text })).GetProperty("state").GetString());
            n++;
            Assert.Equal("ok", (await Post(c, "save", new { id, session, seq = n, text, @explicit })).GetProperty("state").GetString());
        }
        var a = await Open(anna, path);
        await Post(anna, "presence", new { id = a.GetProperty("id").GetInt64(), client = "a", sel = "" });
        await Write(anna, a, "a1");
        await Write(anna, a, "a2");
        Assert.Equal(["vorher"], Versions(path));
        var c = await Open(cleo, Seen(path));
        await Write(cleo, c, "c1");
        await Write(anna, a, "a3");
        await Write(cleo, c, "c2");
        Assert.Equal(["vorher", "a2"], Versions(path));
        // Strg+S ohne offene Änderung: der geschriebene Stand bleibt
        await Post(anna, "save", new { id = a.GetProperty("id").GetInt64(), session = a.GetProperty("session").GetString(), seq = n, text = "c2", @explicit = true });
        await Write(anna, a, "a4");
        Assert.Equal(["vorher", "a2", "c2"], Versions(path));
        // Alle fort, gleich wieder geöffnet: neue Bearbeitung
        await Post(anna, "presence", new { id = a.GetProperty("id").GetInt64(), client = "a", leave = true });
        a = await Open(anna, path);
        await Write(anna, a, "a5");
        Assert.Equal(["vorher", "a2", "c2", "a4"], Versions(path));
    }
}
// [/feature:dmtable]
