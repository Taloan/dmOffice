using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using DmOffice.Audio;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Headlines;
using DmOffice.Household;
using DmOffice.Storage;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>Datenexport der neueren Module (Kennung exportmore): je Bereich nur, was der Benutzer in der Oberfläche sieht.</summary>
[Collection("server")] // Schalter gelten prozessweit
public class PlainBackupModulesTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public PlainBackupModulesTests(ChatFixture fx) => _fx = fx;

    private static readonly string[] Switches =
        [Features.ExportMore, Features.Tasks, Features.Household, Features.HouseholdItems, Features.Audio, Features.Headlines,
        ];

    private static async Task With(Func<Task> run)
    {
        var before = Features.InReleaseOff.ToList();
        Features.Set(before.Where(x => !Switches.Contains(x)));
        try { await run(); }
        finally { Features.Set(before); }
    }

    private IServiceProvider Services => _fx.Factory.Services;

    /// <summary>Ein Export in einen leeren Ordner; zurück kommen alle Dateien außer .trash und der LIESMICH.</summary>
    private async Task<(Dictionary<string, string> Files, PlainBackup.Result Result)> Export(string who, params string[] areas)
    {
        var space = _fx.Space(who);
        var target = Directory.CreateTempSubdirectory("dmplain-neu").FullName;
        var tmp = Directory.CreateTempSubdirectory("dmplain-neu-tmp").FullName;
        try
        {
            var s = new PlainBackupSettings { Enabled = true, Target = PlainBackup.WebDav, Url = "https://" + Guid.NewGuid().ToString("N") + ".example/", Areas = [.. areas] };
            var now = new DateTime(2026, 11, 30, 2, 0, 0, DateTimeKind.Utc);
            var items = PlainBackupAreas.Items(space, s, Services);
            var result = await PlainBackup.RunAsync(space.Db, s, new FolderDriver(target), items, tmp,
                () => PlainBackupReadMe.Text(space, s, now, Services), null, CancellationToken.None, () => now);
            var files = Directory.GetFiles(target, "*", SearchOption.AllDirectories)
                .ToDictionary(f => Path.GetRelativePath(target, f).Replace('\\', '/'), f => File.ReadAllText(f));
            return (files, result);
        }
        finally
        {
            foreach (var d in new[] { target, tmp }) try { Directory.Delete(d, true); } catch (IOException) { }
        }
    }

    private async Task<HttpClient> Login(string login)
    {
        var c = _fx.Factory.CreateClient(new() { HandleCookies = true });
        Assert.True((await c.PostAsJsonAsync("/api/auth/login", new { login, password = "geheim-123456" })).IsSuccessStatusCode);
        return c;
    }


    // [feature:household]
    [Fact]
    public Task Haushalt_nur_fuer_aktive_Mitglieder_ohne_Privates_anderer() => With(async () =>
    {
        var store = Services.GetRequiredService<HouseholdStore>();
        var (anna, ben, cleo) = (_fx.Id("anna"), _fx.Id("ben"), _fx.Id("cleo"));
        var h = store.Create(anna, "Zuhause");
        store.Invite(h, anna, ben);
        store.Accept(h.Id, ben);
        store.Invite(store.Get(h.Id)!, anna, cleo); // eingeladen, nicht angenommen
        h = store.Get(h.Id)!;
        store.Save(h, new HhEntry { Date = "2026-11-02", Amount = 1234, Payer = HhParty.Home, Payee = new(HhParty.External, null, "Markt"), Category = "food", Note = "Wocheneinkauf" }, anna);
        // [feature:hhitems]
        var camera = store.CreateInventoryItem(h, new HhInventoryItem { Name = "Kamera" }, new HhInventoryUnit(), 1, ben);
        store.CreateInventoryItem(h, new HhInventoryItem { Name = "Tagebuchschrank" }, new HhInventoryUnit { Owner = new(HhParty.Member, ben), Private = true }, 1, ben);
        var db = _fx.Space("ben").Db;
        await FileStore.PutNewAsync(db, "kamera.jpg", new MemoryStream("Bild"u8.ToArray()), "image/jpeg", default);
        store.LinkFile(h.Id, camera.Id, null, "photo", ben, db, "kamera.jpg");
        // [/feature:hhitems]

        var (files, result) = await Export("anna", PlainBackup.Household);
        Assert.Null(result.Error);
        Assert.Equal(0, result.Failed);
        var entries = files["Haushalt/Zuhause/Buchungen.csv"];
        Assert.Contains("Wocheneinkauf", entries);
        Assert.Contains(";12,34;-12,34;", entries);
        // [feature:hhitems]
        var inventory = files["Haushalt/Zuhause/Inventar/Inventar.csv"];
        Assert.Contains("Kamera", inventory);
        Assert.DoesNotContain("Tagebuchschrank", inventory);
        Assert.DoesNotContain(files.Values, v => v.Contains("Tagebuchschrank"));
        Assert.Equal("Bild", files["Haushalt/Zuhause/Inventar/Kamera/kamera.jpg"]);
        Assert.Contains("Inventar/Kamera/kamera.jpg", files["Haushalt/Zuhause/Inventar/Fotos und Dokumente.csv"]);
        Assert.Contains("Tagebuchschrank", (await Export("ben", PlainBackup.Household)).Files["Haushalt/Zuhause/Inventar/Inventar.csv"]);
        // [/feature:hhitems]
        Assert.DoesNotContain((await Export("cleo", PlainBackup.Household)).Files.Keys, k => k.StartsWith("Haushalt/"));
    });
    // [/feature:household]

    [Fact]
    public Task Wiedergabelisten_als_M3U_nur_die_eigenen() => With(async () =>
    {
        var config = Services.GetRequiredService<ServerConfig>();
        var root = Directory.CreateTempSubdirectory("dmplain-musik").FullName;
        var (folders, off) = (config.Current.ExternalFolders, config.Current.ModulesOff);
        config.Update(s => { s.ExternalFolders = [new ExternalFolderDef { Id = "musik09", Name = "Musik", Path = root }]; s.ModulesOff = []; });
        try
        {
            File.WriteAllBytes(Path.Combine(root, "Lied.mp3"), new byte[400]);
            var cleo = _fx.Space("cleo");
            var client = _fx.As("cleo");
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/audio/sources", new { mount = "musik09", path = "" })).StatusCode);
            var src = AudioFolders.Of(cleo.Db).Single(x => x.Mount == "musik09");
            await AudioFolders.ScanAsync(cleo, config, src, CancellationToken.None);
            var made = await client.PostAsJsonAsync("/api/audio/playlists", new { name = "Abend", tracks = new[] { src.Id + "/Lied.mp3" } });
            Assert.True(made.IsSuccessStatusCode, await made.Content.ReadAsStringAsync());

            var (files, result) = await Export("cleo", PlainBackup.Audio);
            Assert.Null(result.Error);
            var list = files["Audiothek/Abend.m3u8"];
            Assert.StartsWith("#EXTM3U\n", list);
            Assert.Contains("\nMusik/Lied.mp3\n", list);
            Assert.DoesNotContain(root, list);
            Assert.DoesNotContain((await Export("dora", PlainBackup.Audio)).Files.Keys, k => k.StartsWith("Audiothek/"));
        }
        finally
        {
            config.Update(s => { s.ExternalFolders = folders; s.ModulesOff = off; });
            try { Directory.Delete(root, true); } catch (IOException) { }
        }
    });

    // [feature:headlines]
    [Fact]
    public Task Abos_als_OPML_ohne_Zugangsdaten() => With(async () =>
    {
        _fx.Space("dora").Db.SetJson(HeadlinesApi.Key, new HeadlinesApi.HlSettings
        {
            Sources = [new HeadlinesApi.HlSource { Id = "a", Url = "https://ich:geheim@feeds.example/rss?x=1&y=2", Name = "Beispiel & Co" }],
        });
        var (files, result) = await Export("dora", PlainBackup.Headlines);
        Assert.Null(result.Error);
        var opml = System.Xml.Linq.XDocument.Parse(files["Schlagzeilen/Abos.opml"]);
        var line = Assert.Single(opml.Descendants("outline"));
        Assert.Equal("https://feeds.example/rss?x=1&y=2", line.Attribute("xmlUrl")!.Value);
        Assert.Equal("Beispiel & Co", line.Attribute("text")!.Value);
        Assert.DoesNotContain("geheim", files["Schlagzeilen/Abos.opml"]);
    });

    [Fact]
    public Task Nicht_lesbarer_Bereich_behaelt_seine_Kopie_am_Ziel_und_der_Lauf_gilt_als_unvollstaendig() => With(async () =>
    {
        var space = _fx.Space("cleo");
        var target = Directory.CreateTempSubdirectory("dmplain-luecke").FullName;
        var tmp = Directory.CreateTempSubdirectory("dmplain-luecke-tmp").FullName;
        var s = new PlainBackupSettings { Enabled = true, Target = PlainBackup.WebDav, Url = "https://" + Guid.NewGuid().ToString("N") + ".example/", Areas = [PlainBackup.Headlines] };
        var now = new DateTime(2026, 11, 30, 2, 0, 0, DateTimeKind.Utc);
        async Task<(PlainBackup.Result Result, List<PlainGap> Gaps)> Run()
        {
            var gaps = new List<PlainGap>();
            var items = PlainBackupAreas.Items(space, s, Services, gaps);
            now = now.AddDays(1);
            return (await PlainBackup.RunAsync(space.Db, s, new FolderDriver(target), items, tmp, () => "x", null, CancellationToken.None, () => now, gaps), gaps);
        }
        var copy = Path.Combine(target, "Schlagzeilen", "Abos.opml");
        var trash = Path.Combine(target, PlainBackup.Trash);
        try
        {
            space.Db.SetJson(HeadlinesApi.Key, new HeadlinesApi.HlSettings { Sources = [new HeadlinesApi.HlSource { Id = "a", Url = "https://feeds.example/rss", Name = "Beispiel" }] });
            var first = await Run();
            Assert.Null(first.Result.Error);
            Assert.Empty(first.Gaps);
            Assert.True(File.Exists(copy));

            // Die Angaben des Bereichs lassen sich nicht lesen: Er liefert nichts, obwohl es die Abos noch gibt
            space.Db.Set(HeadlinesApi.Key, "{kein json");
            var broken = await Run();
            Assert.Equal("Schlagzeilen", Assert.Single(broken.Gaps).Folder);
            Assert.True(File.Exists(copy));
            Assert.False(Directory.Exists(trash));
            Assert.Equal(0, broken.Result.Trashed);
            Assert.True(broken.Result.Failed > 0);
            Assert.Equal(PlainBackup.GapText + ": Schlagzeilen", broken.Result.Error);
            Assert.Equal(1L, space.Db.Scalar("SELECT COUNT(*) FROM plain_items WHERE path='Schlagzeilen/Abos.opml'"));

            // Wieder lesbar und wirklich geleert: Erst jetzt gilt die Datei als gelöscht und wandert nach .trash
            space.Db.SetJson(HeadlinesApi.Key, new HeadlinesApi.HlSettings());
            var empty = await Run();
            Assert.Null(empty.Result.Error);
            Assert.Empty(empty.Gaps);
            Assert.False(File.Exists(copy));
            Assert.True(File.Exists(Path.Combine(trash, "Schlagzeilen", "Abos.opml")));
        }
        finally
        {
            space.Db.SetJson(HeadlinesApi.Key, new HeadlinesApi.HlSettings());
            space.Db.Exec("DELETE FROM plain_items; DELETE FROM plain_trash;");
            foreach (var d in new[] { target, tmp }) try { Directory.Delete(d, true); } catch (IOException) { }
        }
    });
    // [/feature:headlines]


    [Fact]
    public void Ohne_Schalter_keine_neuen_Bereiche()
    {
        var before = Features.InReleaseOff.ToList();
        Features.Set(before.Where(x => !Switches.Contains(x)).Append(Features.ExportMore));
        try
        {
            var areas = PlainBackupAreas.Available(_fx.Space("anna"), Services);
            Assert.Empty(areas.Intersect(PlainBackup.MoreAreas));
        }
        finally { Features.Set(before); }
    }
}
