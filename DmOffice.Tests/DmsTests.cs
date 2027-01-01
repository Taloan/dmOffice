using System.Text;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Dms;
using DmOffice.Storage;
using D = DmOffice.Dms.Dms;

namespace DmOffice.Tests;

public class DmsTests
{
    private static (UserSpace Space, DmsHost Host) NewSpace()
    {
        var dir = Directory.CreateTempSubdirectory("dmdms");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        var host = new DmsHost(new ServerConfig(new DataPaths(Path.Combine(dir.FullName, "data"))));
        DmsHost.Current = host;
        return (new UserSpace(new UserRecord { Login = "t", Id = "u" + Guid.NewGuid().ToString("N")[..6] }, db), host);
    }

    // [feature:dmsinternal]
    /// <summary>Wurzel der Ablage des Standardprofils (intern .dms/&lt;Id&gt;).</summary>
    private static string Root(UserSpace space) => DmsFiling.RootOf(DmsFiling.Of(space).Single(p => p.Default));
    // [feature:dmsinternal:else]
    // /// <summary>Wurzel der Ablage des Standardprofils (Zielordner).</summary>
    // private static string Root(UserSpace space) => "Dokumente";
    // [/feature:dmsinternal]

    [Fact]
    public async Task Baum_nimmt_jede_Ebene_nur_einmal()
    {
        var (space, host) = NewSpace();
        var tags = Enumerable.Range(0, 6).Select(i => D.Create(space.Db, D.Tag, "t" + i, null, null, D.None, null, false).Id).ToList();
        var doc = await Import(space, host, "baum.txt", "Ein Dokument");
        D.Apply(space.Db, [doc.Id], new D.Change(Tags: tags));
        var once = System.Text.Json.JsonSerializer.Serialize(D.Tree(space, ["tag"], _ => ""));
        var often = System.Text.Json.JsonSerializer.Serialize(D.Tree(space, Enumerable.Repeat("tag", 12).ToList(), _ => ""));
        Assert.Equal(once, often);
    }

    [Theory]
    [InlineData("m1", "Scan", "m1", "Scan/Archiv", true)]
    [InlineData("m1", "Scan/Archiv", "m1", "Scan", true)]
    [InlineData("m1", "", "m1", "Archiv", true)]
    [InlineData("m1", "scan", "m1", "Scan", true)]
    [InlineData("m1", "Scan", "m1", "Scan2", false)]
    [InlineData("m1", "Scan", "m2", "Scan/Archiv", false)]
    public void Quelle_und_Ablage_im_selben_externen_Ordner(string mount, string folder, string target, string targetFolder, bool overlap) =>
        Assert.Equal(overlap, DmsSources.Overlap(mount, folder, new DmsProfile { Target = "external", Mount = target, Folder = targetFolder }));

    [Fact]
    public void Quelle_und_Ablage_an_verschiedenen_Orten()
    {
        Assert.False(DmsSources.Overlap(null, "Scan", new DmsProfile { Target = "external", Mount = "m1", Folder = "Scan" }));
        Assert.False(DmsSources.Overlap("m1", "Scan", new DmsProfile { Target = "files", Folder = "Scan" }));
        Assert.False(DmsSources.Overlap(null, "Scan", new DmsProfile { Target = "tresor", Folder = "Scan" }));
        // [feature:dmsinternal]
        Assert.True(DmsSources.Overlap("m1", "Scan", new DmsProfile { Target = "external", Mount = "m1", Folder = "Scan/Ablage" }));
        // Intern liegt die Ablage unter .dms/<Id>; der Zielordner zählt nicht mehr
        Assert.False(DmsSources.Overlap(null, "Scan", new DmsProfile { Target = "files", Folder = "Scan/Ablage" }));
        Assert.True(DmsSources.Overlap(null, ".dms", new DmsProfile { Id = "p1", Target = "files" }));
        // [feature:dmsinternal:else]
        // Assert.True(DmsSources.Overlap(null, "Scan", new DmsProfile { Target = "files", Folder = "Scan/Ablage" }));
        // [/feature:dmsinternal]
    }

    [Fact]
    public async Task Rolle_hat_immer_genau_ein_Dokument()
    {
        var (space, host) = NewSpace();
        var role = D.Create(space.Db, D.Role, "Testament", null, null, null, null, false);
        Assert.Equal(D.None, role.Match);
        Assert.Throws<ArgumentException>(() => D.Create(space.Db, D.Role, "Unter", role.Id, null, null, null, false));
        var alt = await Import(space, host, "testament_2020.txt", "Mein Testament vom 01.02.2020");
        var neu = await Import(space, host, "testament_2026.txt", "Mein Testament vom 01.10.2026");

        D.Apply(space.Db, [alt.Id], new D.Change(Role: role.Id));
        Assert.True(D.Get(space.Db, alt.Id).RoleCurrent);
        // Ein zweites Dokument bekommt die Rolle: das bisherige bleibt als frühere Version
        D.Apply(space.Db, [neu.Id], new D.Change(Role: role.Id));
        var a = D.Get(space.Db, alt.Id);
        var n = D.Get(space.Db, neu.Id);
        Assert.True(n.RoleCurrent);
        Assert.Equal(role.Id, a.Role);
        Assert.False(a.RoleCurrent);
        Assert.NotNull(a.RoleReplaced);
        Assert.Equal(neu.Id, D.Roles(space.Db)[role.Id].Doc);
        // Mehrere auf einmal: nicht erlaubt
        Assert.Throws<ArgumentException>(() => D.Apply(space.Db, [alt.Id, neu.Id], new D.Change(Role: role.Id)));
        // Entfernen beim geltenden: die Rolle hat dann keines
        D.Apply(space.Db, [neu.Id], new D.Change(Role: ""));
        Assert.Null(D.Get(space.Db, neu.Id).Role);
        Assert.False(D.Roles(space.Db).ContainsKey(role.Id));
        // Rolle löschen: an den Dokumenten weg
        D.Delete(space.Db, role.Id);
        Assert.Null(D.Get(space.Db, alt.Id).Role);
    }

    [Fact]
    public async Task Rolle_im_Dateinamen_nach_Einstellung_und_nur_beim_geltenden_Dokument()
    {
        Assert.Equal("[Elster] a", DmsFiling.WithRole("a", "Elster", "start"));
        Assert.Equal("a [Elster]", DmsFiling.WithRole("a", "Elster", "end"));
        Assert.Equal("a", DmsFiling.WithRole("a", "Elster", null));
        Assert.Equal("a", DmsFiling.WithoutRoles("[Elster] a", ["Elster"]));
        Assert.Equal("a", DmsFiling.WithoutRoles("a [Elster]", ["Elster"]));

        var (space, host) = NewSpace();
        var profile = new DmsProfile { Default = true, Name = "Standard", Folder = "Dokumente", Folders = "", Names = "{title}", Follow = true };
        space.Db.SetJson(DmsFiling.Key, new List<DmsProfile> { profile });
        var role = D.Create(space.Db, D.Role, "Elster Zertifikat", null, null, null, null, false);
        var alt = await Import(space, host, "alt.txt", "Zertifikat alt");
        var neu = await Import(space, host, "neu.txt", "Zertifikat neu");
        // Aus: kein Zusatz
        DmsApi.Change(space, [alt.Id], new DmsApi.DocBody("Zertifikat 2025", null, null, null, null, null, null, true, role.Id));
        Assert.EndsWith("/Zertifikat 2025.txt", D.Get(space.Db, alt.Id).Path);
        // Am Ende: Einstellung benennt die vorhandenen Rollendokumente um
        var s = DmsImport.Settings(space.Db); s.RoleInName = "end"; DmsImport.SaveSettings(space.Db, s);
        DmsImport.SyncRoleTags(space, host, space.Db);
        Assert.EndsWith("/Zertifikat 2025 [Elster Zertifikat].txt", D.Get(space.Db, alt.Id).Path);
        // Rolle wechselt: das neue trägt sie, das alte verliert sie
        DmsApi.Change(space, [neu.Id], new DmsApi.DocBody("Zertifikat 2026", null, null, null, null, null, null, true, role.Id));
        Assert.EndsWith("/Zertifikat 2026 [Elster Zertifikat].txt", D.Get(space.Db, neu.Id).Path);
        Assert.EndsWith("/Zertifikat 2025.txt", D.Get(space.Db, alt.Id).Path);
        // Am Anfang
        s.RoleInName = "start"; DmsImport.SaveSettings(space.Db, s);
        DmsImport.SyncRoleTags(space, host, space.Db);
        Assert.EndsWith("/[Elster Zertifikat] Zertifikat 2026.txt", D.Get(space.Db, neu.Id).Path);

        // Profil folgt den Angaben nicht: bleibt im Ordner, nur der Name ändert sich
        profile.Follow = false;
        space.Db.SetJson(DmsFiling.Key, new List<DmsProfile> { profile });
        var dritt = await Import(space, host, "dritt.txt", "Zertifikat dritt");
        var vorher = D.Get(space.Db, neu.Id).Path!;
        DmsApi.Change(space, [dritt.Id], new DmsApi.DocBody(null, null, null, null, null, null, null, true, role.Id));
        var nachher = D.Get(space.Db, neu.Id).Path!;
        Assert.Equal(FileStore.Parent(vorher), FileStore.Parent(nachher));
        Assert.EndsWith("/Zertifikat 2026.txt", nachher);
        Assert.StartsWith("[Elster Zertifikat] ", Path.GetFileName(D.Get(space.Db, dritt.Id).Path!));

        // Rolle umbenannt: der alte Name verschwindet aus dem Dateinamen, der neue steht dort
        D.Update(space.Db, role.Id, "Steuerzertifikat", null, null, null, null, false);
        DmsImport.RolesRenamed(space, host, ["Elster Zertifikat"], null);
        Assert.StartsWith("[Steuerzertifikat] ", Path.GetFileName(D.Get(space.Db, dritt.Id).Path!));
        Assert.DoesNotContain("Elster", D.Get(space.Db, dritt.Id).Path!);
        Assert.Contains("Elster Zertifikat", DmsImport.Settings(space.Db).FormerRoles);
    }

    private static async Task<DmsDoc> Import(UserSpace space, DmsHost host, string name, string text, DmsImport.Info? info = null)
    {
        var r = await DmsImport.ImportAsync(space, new MemoryStream(Encoding.UTF8.GetBytes(text)), name, "text/plain", info ?? new DmsImport.Info("upload"), default);
        await DmsImport.ProcessQueueAsync(space, host, 100, default);
        return D.Get(space.Db, r.Id);
    }

    private static async Task<DmsImport.Result> Upload(UserSpace space, string name, string text) =>
        await DmsImport.ImportAsync(space, new MemoryStream(Encoding.UTF8.GetBytes(text)), name, "text/plain", new DmsImport.Info("upload"), default);

    [Fact]
    public async Task Gleicher_Inhalt_wie_im_Papierkorb_wird_neues_Dokument_und_ueberlebt_das_Leeren()
    {
        var (space, host) = NewSpace();
        var old = await Import(space, host, "brief.txt", "Ein Brief vom Amt");
        FileStore.Delete(space.Db, old.Path!);
        // Über eine Quelle: Die Datei kommt ins DMS, nicht nur in den Papierkorb
        FileStore.EnsureDir(space.Db, "Scanner");
        FileStore.Put(space.Db, "Scanner/brief.txt", Encoding.UTF8.GetBytes("Ein Brief vom Amt"), "text/plain");
        var s = DmsSources.Save(space, new DmsSource { Name = "Scanner", Folder = "Scanner" }, host);
        var (done, dup) = await DmsSources.RunAsync(space, host, s.Id, default);
        Assert.Equal((1, 0), (done, dup));
        await DmsImport.ProcessQueueAsync(space, host, 10, default);
        var now = D.Docs(space.Db, new D.Filter()).Items.Single();
        Assert.NotEqual(old.Id, now.Id);
        // Papierkorb leeren: Das alte Dokument ist sofort weg, das neue samt Inhalt bleibt
        FileStore.PurgeTrash(space.Db, null);
        DmsImport.ForgetGone(space.Db);
        Assert.Null(space.Db.Scalar("SELECT 1 FROM dms_docs WHERE id = $d", ("$d", old.Id)));
        Assert.Equal(now.Id, D.Docs(space.Db, new D.Filter()).Items.Single().Id);
        using var content = host.OpenRead(space, space.Db, now.FileId);
        Assert.Equal("Ein Brief vom Amt", new StreamReader(content).ReadToEnd());
    }

    [Fact]
    public async Task Wartendes_Dokument_laesst_sich_samt_Original_entfernen()
    {
        var (space, host) = NewSpace();
        var r = await Upload(space, "aus-versehen.txt", "Versehentlich hochgeladen");
        var blob = (string)space.Db.Scalar("SELECT original_blob FROM dms_docs WHERE id = $d", ("$d", r.Id))!;
        DmsImport.ForgetUnplaced(space.Db, r.Id);
        Assert.Empty(D.Docs(space.Db, new D.Filter(Queued: true)).Items);
        Assert.Equal(0, await DmsImport.ProcessQueueAsync(space, host, 10, default));
        Assert.DoesNotContain(space.Db.Blobs.List(), b => b.Id == blob);
    }

    [Fact]
    public async Task Quelle_zeigt_jeden_Fehler_und_laeuft_zu_Ende()
    {
        var (space, host) = NewSpace();
        FileStore.EnsureDir(space.Db, "Scanner");
        FileStore.Put(space.Db, "Scanner/a.txt", Encoding.UTF8.GetBytes("Inhalt"), "text/plain");
        // Ablageprofil mit Ziel Tresor, den es nicht mehr gibt
        var profile = new DmsProfile { Default = true, Name = "Weg", Target = "tresor" };
        space.Db.SetJson(DmsFiling.Key, new List<DmsProfile> { profile });
        var s = new DmsSource { Name = "Scanner", Folder = "Scanner", Profile = profile.Id };
        space.Db.SetJson(DmsSources.Key, new List<DmsSource> { s });
        Assert.Equal((0, 0), await DmsSources.RunAsync(space, host, s.Id, default));
        var after = DmsSources.Of(space.Db).Single();
        Assert.NotNull(after.LastRun);
        Assert.StartsWith("a.txt: ", after.Error);
        Assert.NotNull(FileStore.Get(space.Db, "Scanner/a.txt"));
    }

    [Fact]
    public void Unterordner_der_Quelle_werden_zu_Tag_Korrespondent_und_Dokumenttyp()
    {
        var (space, _) = NewSpace();
        var db = space.Db;
        D.Ensure(db);
        var huk = D.Create(db, D.Correspondent, "HUK", null, null, null, null, false);
        var s = new DmsSource
        {
            Folder = "Import", UseFolders = true, Tags = [],
            Folders = new() { ["Versicherungen"] = D.Tag, ["Versicherungen/HUK"] = D.Correspondent, ["Versicherungen/HUK/Policen"] = D.Doctype, ["Ablage"] = DmsSources.RoleNone },
        };
        var p = DmsSources.PresetsFor(db, s, "Import/Versicherungen/HUK/Policen/a.pdf", true);
        // Vorhandener Korrespondent wird verwendet, fehlende Einträge legt das DMS an
        Assert.Equal(huk.Id, p.Correspondent);
        var all = D.Entries(db);
        Assert.Equal("Policen", all.Single(e => e.Id == p.Doctype).Name);
        Assert.Equal(["Versicherungen"], p.Tags!.Select(t => all.Single(e => e.Id == t).Name));
        // Nicht genannte Ordner: Tag, Jahreszahl nichts; „nicht übernehmen“ zählt nicht
        var q = DmsSources.PresetsFor(db, s, "Import/Steuer/2022/b.pdf", true);
        Assert.Equal(["Steuer"], q.Tags!.Select(t => D.Entries(db).Single(e => e.Id == t).Name));
        Assert.Empty(DmsSources.PresetsFor(db, s, "Import/Ablage/c.pdf", true).Tags!);
        Assert.Empty(DmsSources.PresetsFor(db, s, "Import/d.pdf", true).Tags!);
        // Schalter aus (nicht freigegeben) oder Quelle ohne Ordnernamen: nur die Vorgaben der Quelle
        Assert.Null(DmsSources.PresetsFor(db, s, "Import/Versicherungen/HUK/e.pdf", false).Correspondent);
        Assert.Null(DmsSources.PresetsFor(db, new DmsSource { Folder = "Import" }, "Import/Versicherungen/HUK/e.pdf", true).Correspondent);
        var sub = DmsSources.Subfolders("Import", [new("Import/x.pdf", "x.pdf", 1, "e", default), new("Import/A/B/y.pdf", "y.pdf", 1, "e", default)]);
        Assert.Equal([("A", 0), ("A/B", 1)], sub);
    }

    [Fact]
    public async Task Jahr_oder_Monat_setzen_behaelt_den_Tag()
    {
        var (space, host) = NewSpace();
        var a = await Import(space, host, "a.txt", "Brief");
        var b = await Import(space, host, "b.txt", "Anderer Brief");
        D.Apply(space.Db, [a.Id], new D.Change(DocDate: "2026-11-09"));
        D.Apply(space.Db, [b.Id], new D.Change(DocDate: "2024-02-29"));
        D.Apply(space.Db, [a.Id, b.Id], new D.Change(DocPeriod: "2018"));
        Assert.Equal("2018-11-09", D.Get(space.Db, a.Id).DocDate);
        // 29.02. gibt es 2018 nicht: letzter Tag des Monats
        Assert.Equal("2018-02-28", D.Get(space.Db, b.Id).DocDate);
        D.Apply(space.Db, [a.Id], new D.Change(DocPeriod: "2017-03"));
        Assert.Equal("2017-03-09", D.Get(space.Db, a.Id).DocDate);
        Assert.Throws<ArgumentException>(() => D.Apply(space.Db, [a.Id], new D.Change(DocPeriod: "2017-13")));
        Assert.Throws<ArgumentException>(() => D.Apply(space.Db, [a.Id], new D.Change(DocPeriod: "18")));
    }

    [Fact]
    public async Task Gleiches_Datum_ordnet_der_Import()
    {
        var (space, host) = NewSpace();
        var a = await Import(space, host, "a.txt", "Erster");
        var b = await Import(space, host, "b.txt", "Zweiter");
        D.Apply(space.Db, [a.Id, b.Id], new D.Change(DocDate: "2026-11-09"));
        // b früher importiert als a, obwohl die Kennung größer ist
        space.Db.Exec("UPDATE dms_docs SET imported = 1000 WHERE id = $i", ("$i", b.Id));
        space.Db.Exec("UPDATE dms_docs SET imported = 2000 WHERE id = $i", ("$i", a.Id));
        Assert.Equal([a.Id, b.Id], D.Docs(space.Db, new D.Filter()).Items.Select(d => d.Id));
        Assert.Equal([a.Id, b.Id], D.Docs(space.Db, new D.Filter(Sort: "date", Desc: true)).Items.Select(d => d.Id));
        Assert.Equal([b.Id, a.Id], D.Docs(space.Db, new D.Filter(Sort: "date", Desc: false)).Items.Select(d => d.Id));
    }

    [Fact]
    public async Task Von_Hand_entfernte_Tags_kommen_in_der_Inbox_nicht_wieder()
    {
        var (space, host) = NewSpace();
        // Regel „irgendein Wort“: passt auf den Text, das Neu-Einordnen nach jeder Änderung würde den Tag wieder setzen
        var rule = D.Create(space.Db, D.Tag, "Rechnungen", null, null, D.Any, "Gebühr", false);
        var keep = D.Create(space.Db, D.Tag, "Gewerbe", null, null, D.None, null, false);
        var doc = await Import(space, host, "bescheid.txt", "Gebühr Bescheid");
        Assert.True(D.Get(space.Db, doc.Id).Inbox);
        Assert.Contains(D.Get(space.Db, doc.Id).Tags, x => x.Id == rule.Id);
        // Wie die App: alle Tags auf einmal, ohne den Regel-Tag
        DmsApi.Change(space, [doc.Id], new DmsApi.DocBody(null, null, null, null, [keep.Id], null, null, null));
        Assert.Equal([keep.Id], D.Get(space.Db, doc.Id).Tags.Select(x => x.Id));
        // Auch nach einer weiteren Änderung nicht
        DmsApi.Change(space, [doc.Id], new DmsApi.DocBody("Neuer Titel", null, null, null, null, null, null, null));
        Assert.Equal([keep.Id], D.Get(space.Db, doc.Id).Tags.Select(x => x.Id));
        // Wieder gesetzt: gilt wieder
        DmsApi.Change(space, [doc.Id], new DmsApi.DocBody(null, null, null, null, [keep.Id, rule.Id], null, null, null));
        Assert.Equal(2, D.Get(space.Db, doc.Id).Tags.Count);
    }

    [Fact]
    public async Task Suche_findet_auch_die_Dateiendung()
    {
        var (space, host) = NewSpace();
        var doc = await Import(space, host, "dimes_elster_2026.pfx", "Zertifikat");
        Assert.DoesNotContain("pfx", doc.Title);
        Assert.Equal([doc.Id], D.Docs(space.Db, new D.Filter(Query: "pfx")).Items.Select(d => d.Id));
        Assert.Single(D.Docs(space.Db, new D.Filter(Query: "*.PFX")).Items);
        Assert.Single(D.Docs(space.Db, new D.Filter(Query: "elster")).Items);
        // Platzhalter im Suchbegriff gelten wörtlich
        Assert.Empty(D.Docs(space.Db, new D.Filter(Query: "p%x")).Items);
    }

    [Fact]
    public async Task Quelle_loescht_leer_gewordene_Unterordner()
    {
        var (space, host) = NewSpace();
        var db = space.Db;
        foreach (var d in new[] { "Scanner/A/B", "Scanner/C", "Scanner/Leer" }) FileStore.EnsureDir(db, d);
        FileStore.Put(db, "Scanner/A/B/x.txt", Encoding.UTF8.GetBytes("Brief x"), "text/plain");
        FileStore.Put(db, "Scanner/A/y.txt", Encoding.UTF8.GetBytes("Brief y"), "text/plain");
        FileStore.Put(db, "Scanner/C/z.txt", Encoding.UTF8.GetBytes("Brief z"), "text/plain");
        // Wird nie übernommen: der Ordner bleibt
        FileStore.Put(db, "Scanner/C/.notiz", Encoding.UTF8.GetBytes("bleibt"), "text/plain");
        var s = DmsSources.Save(space, new DmsSource { Name = "Scanner", Folder = "Scanner", UseFolders = true }, host);
        var before = Features.InReleaseOff.ToList();
        try
        {
            Features.Set([]);
            Assert.Equal((3, 0), await DmsSources.RunAsync(space, host, s.Id, default));
        }
        finally { Features.Set(before); }
        Assert.Null(FileStore.Get(db, "Scanner/A/B"));
        Assert.Null(FileStore.Get(db, "Scanner/A"));
        Assert.NotNull(FileStore.Get(db, "Scanner/C"));
        // Schon vorher leer: nicht durch diesen Lauf geleert, bleibt; der Quellordner bleibt immer
        Assert.NotNull(FileStore.Get(db, "Scanner/Leer"));
        Assert.NotNull(FileStore.Get(db, "Scanner"));
    }

    [Fact]
    public async Task Quelle_auf_fehlendem_Ordner_nennt_den_Grund()
    {
        var (space, host) = NewSpace();
        Assert.Throws<ArgumentException>(() => DmsSources.Save(space, new DmsSource { Name = "x", Folder = "Mit mir geteilt/Anna" }, host));
        var s = new DmsSource { Name = "x", Folder = "Gibt es nicht" };
        space.Db.SetJson(DmsSources.Key, new List<DmsSource> { s });
        await DmsSources.RunAsync(space, host, s.Id, default);
        Assert.Equal("Den Ordner gibt es nicht mehr.", DmsSources.Of(space.Db).Single().Error);
    }

    [Fact]
    public async Task Altes_Ablageprofil_legt_nichts_im_Systemordner_ab()
    {
        var (space, host) = NewSpace();
        // [feature:dmsinternal]
        // Intern zählt der alte Zielordner nicht mehr: abgelegt wird unter .dms/<Id>, nie im Systemordner
        var profile = DmsFiling.Save(space, new DmsProfile { Default = true, Name = "Alt", Folder = "dmVAULT/x" }, host, host);
        var doc = await Import(space, host, "a.txt", "Inhalt");
        Assert.NotEqual(0, doc.FileId);
        Assert.StartsWith(DmsAreas.DirOf(profile.Id) + "/", doc.Path);
        // [feature:dmsinternal:else]
        // Assert.Throws<ArgumentException>(() => DmsFiling.Save(space, new DmsProfile { Name = "x", Folder = "dmVAULT" }, host, host));
        // var profile = new DmsProfile { Default = true, Name = "Alt", Folder = "dmVAULT/x" };
        // space.Db.SetJson(DmsFiling.Key, new List<DmsProfile> { profile });
        // var doc = await Import(space, host, "a.txt", "Inhalt");
        // Assert.Equal(0, doc.FileId);
        // Assert.NotNull(doc.Error);
        // [/feature:dmsinternal]
        Assert.Null(FileStore.Get(space.Db, "dmVAULT/x"));
    }

    [Theory]
    [InlineData("file\u202Egnp.txt", "filegnp.txt")]
    [InlineData("a\u0000b\u2066c.txt", "abc.txt")]
    public async Task Name_und_Titel_ohne_Steuer_und_Richtungszeichen(string name, string clean)
    {
        var (space, host) = NewSpace();
        var doc = await Import(space, host, name, "Inhalt " + clean);
        Assert.Equal(clean, doc.OriginalName);
        Assert.Equal(Path.GetFileNameWithoutExtension(clean), doc.Title);
        D.Apply(space.Db, [doc.Id], new D.Change(Title: "Neuer\u202E Titel"));
        Assert.Equal("Neuer Titel", D.Get(space.Db, doc.Id).Title);
    }

    [Fact]
    public async Task Rolle_im_Papierkorb_zaehlt_nicht_als_geltend()
    {
        var (space, host) = NewSpace();
        var role = D.Create(space.Db, D.Role, "Testament", null, null, null, null, false);
        var alt = await Import(space, host, "alt.txt", "Testament alt");
        var neu = await Import(space, host, "neu.txt", "Testament neu");
        D.Apply(space.Db, [alt.Id], new D.Change(Role: role.Id));
        D.Apply(space.Db, [neu.Id], new D.Change(Role: role.Id));
        Assert.NotNull(D.Get(space.Db, alt.Id).RoleReplaced);
        FileStore.Delete(space.Db, D.Get(space.Db, neu.Id).Path!, out var trash);
        Assert.Null(D.Get(space.Db, alt.Id).RoleReplaced);
        FileStore.Restore(space.Db, trash);
        Assert.NotNull(D.Get(space.Db, alt.Id).RoleReplaced);
        Assert.True(D.Get(space.Db, neu.Id).RoleCurrent);
    }

    [Fact]
    public async Task Hochgeladene_Mail_nutzt_Betreff_Datum_und_Absender()
    {
        var (space, host) = NewSpace();
        var eml = "From: Amt <amt@example.org>\r\nTo: a@example.org\r\nSubject: Ihr Bescheid\r\nDate: Tue, 03 Mar 2026 10:00:00 +0000\r\nContent-Type: text/plain\r\n\r\nGuten Tag\r\n";
        var doc = await Import(space, host, "testmail.eml", eml);
        Assert.Equal("Ihr Bescheid", doc.Title);
        Assert.Equal("2026-03-03", doc.DocDate);
        Assert.Equal("amt@example.org", doc.Sender);
    }

    [Fact]
    public async Task Tags_und_Rolle_lassen_sich_sortieren()
    {
        var (space, host) = NewSpace();
        var a = D.Create(space.Db, D.Tag, "Anton", null, null, D.None, null, false);
        var z = D.Create(space.Db, D.Tag, "Zeppelin", null, null, D.None, null, false);
        var erst = await Import(space, host, "erst.txt", "eins");
        var zweit = await Import(space, host, "zweit.txt", "zwei");
        var ohne = await Import(space, host, "ohne.txt", "drei");
        D.Apply(space.Db, [erst.Id], new D.Change(Tags: [z.Id]));
        D.Apply(space.Db, [zweit.Id], new D.Change(Tags: [a.Id, z.Id]));
        Assert.Equal([zweit.Id, erst.Id, ohne.Id], D.Docs(space.Db, new D.Filter(Sort: "tags")).Items.Select(d => d.Id));
        Assert.Equal([ohne.Id, erst.Id, zweit.Id], D.Docs(space.Db, new D.Filter(Sort: "tags", Desc: true)).Items.Select(d => d.Id));
        var role = D.Create(space.Db, D.Role, "Vertrag", null, null, null, null, false);
        D.Apply(space.Db, [ohne.Id], new D.Change(Role: role.Id));
        Assert.Equal(ohne.Id, D.Docs(space.Db, new D.Filter(Sort: "role")).Items[0].Id);
    }

    [Fact]
    public async Task Baum_zeigt_auf_der_ersten_Ebene_auch_leere_Eintraege()
    {
        var (space, host) = NewSpace();
        var leer = D.Create(space.Db, D.Correspondent, "Finanzamt", null, null, D.None, null, false);
        D.Create(space.Db, D.Doctype, "Bescheid", null, null, D.None, null, false);
        var genutzt = D.Create(space.Db, D.Correspondent, "Stadtwerke", null, null, D.None, null, false);
        var doc = await Import(space, host, "a.txt", "Inhalt");
        D.Apply(space.Db, [doc.Id], new D.Change(Correspondent: genutzt.Id));
        var tree = D.Tree(space, ["correspondent", "doctype"], _ => "");
        Assert.Equal(0, tree.Single(n => n.Key == leer.Id).Count);
        // Unter dem genutzten nur, was Dokumente hat
        Assert.Null(tree.Single(n => n.Key == genutzt.Id).Children.Single().Key);
    }

    [Fact]
    public async Task Eingaben_mit_zu_vielen_Tags_und_altem_Datum_werden_abgewiesen()
    {
        var (space, host) = NewSpace();
        var doc = await Import(space, host, "a.txt", "Inhalt");
        Assert.Throws<ArgumentException>(() => D.Docs(space.Db, new D.Filter(Tags: Enumerable.Range(0, 2000).Select(i => "t" + i).ToList())));
        Assert.Throws<ArgumentException>(() => D.Apply(space.Db, [doc.Id], new D.Change(DocDate: "0001-01-01")));
    }

    [Fact]
    public async Task Unlesbare_Datei_bekommt_verstaendlichen_Hinweis()
    {
        var (space, host) = NewSpace();
        var r = await DmsImport.ImportAsync(space, new MemoryStream(Encoding.UTF8.GetBytes("kein PDF")), "kaputt.pdf", "application/pdf", new DmsImport.Info("upload"), default);
        await DmsImport.ProcessQueueAsync(space, host, 10, default);
        var doc = D.Get(space.Db, r.Id);
        Assert.Equal("done", doc.State);
        Assert.Equal("Der Text dieser Datei ließ sich nicht lesen. Die Datei ist trotzdem abgelegt.", doc.Error);
    }

    [Fact]
    public async Task Nicht_mehr_vorhandenes_Original_wird_nicht_angeboten()
    {
        var (space, host) = NewSpace();
        var a = await Import(space, host, "a.txt", "Erstes Dokument");
        var b = await Import(space, host, "b.txt", "Zweites Dokument");
        var (lost, kept) = (space.Db.Blobs.Write("weg"u8.ToArray()).Id!, space.Db.Blobs.Write("da"u8.ToArray()).Id!);
        space.Db.Exec("UPDATE dms_docs SET original_blob = $b WHERE id = $d", ("$b", lost), ("$d", a.Id));
        space.Db.Exec("UPDATE dms_docs SET original_blob = $b WHERE id = $d", ("$b", kept), ("$d", b.Id));
        Assert.All(D.ByIds(space.Db, [a.Id, b.Id]), d => Assert.True(d.HasOriginal));

        space.Db.Blobs.Delete(lost);
        DmsImport.MarkLost(space.Db, [lost]);
        Assert.Equal([false, true], D.ByIds(space.Db, [a.Id, b.Id]).Select(d => d.HasOriginal));
        Assert.Equal([false, true], D.Docs(space.Db, new D.Filter()).Items.OrderBy(d => d.Id).Select(d => d.HasOriginal));
        // Der Verweis bleibt stehen; ist der Inhalt wieder da, gibt es auch das Original wieder
        Assert.Equal(lost, space.Db.Scalar("SELECT original_blob FROM dms_docs WHERE id = $d", ("$d", a.Id)));
        var gone = Assert.Throws<KeyNotFoundException>(() => DmsImport.OpenOriginal(space, host, a.Id, out _, out _));
        Assert.Equal("Das Original zu diesem Dokument ist nicht mehr vorhanden.", gone.Message);
        DmsImport.MarkLost(space.Db, []);
        Assert.True(D.Get(space.Db, a.Id).HasOriginal);
    }

    [Fact]
    public async Task Import_legt_nach_Ablageprofil_ab_und_erkennt_Datum_und_Titel()
    {
        var (space, host) = NewSpace();
        var fa = D.Create(space.Db, D.Correspondent, "21_Finanzamt", null, null, D.Any, "Finanzamt", false);
        var bescheid = D.Create(space.Db, D.Doctype, "Bescheid", null, null, D.Exact, "Bescheid für", false);
        var steuer = D.Create(space.Db, D.Tag, "steuer", null, "#7b9cde", D.Any, "Einkommensteuerbescheid Lohnsteuer", false);

        var doc = await Import(space, host, "scan_0042.txt", "Finanzamt Musterstadt\nEinkommensteuerbescheid Bescheid für 2025\nDatum: 14.03.2026\nBitte zahlen Sie");
        Assert.Equal("done", doc.State);
        Assert.Equal(fa.Id, doc.Correspondent);
        Assert.Equal(bescheid.Id, doc.Doctype);
        Assert.Equal([steuer.Id], doc.Tags.Select(t => t.Id));
        Assert.Equal("2026-03-14", doc.DocDate);
        // Scanner-Name: Titel aus der ersten aussagekräftigen Zeile
        Assert.Equal("Finanzamt Musterstadt", doc.Title);
        Assert.True(doc.Inbox);
        // In der Inbox flach im Inbox-Ordner, nach dem Bestätigen nach dem Ordnermuster
        Assert.Equal($"{Root(space)}/.INBOX/2026-03-14 Bescheid Finanzamt Musterstadt.txt", doc.Path);
        Assert.Equal([doc.Id], D.Apply(space.Db, [doc.Id], new D.Change(Confirm: true)));
        Assert.Equal($"{Root(space)}/21_Finanzamt/2026/2026-03-14 Bescheid Finanzamt Musterstadt.txt", DmsImport.Refile(space, host, doc.Id));
        doc = D.Get(space.Db, doc.Id);
        // Ohne Archivfassung ist die Datei das Original; der Ordner ist aus der Galerie genommen
        Assert.False(doc.HasOriginal);
        // [feature:dmsinternal]
        Assert.Contains(DmsAreas.Root, space.Settings.PhotoExcludes);
        // [feature:dmsinternal:else]
        // Assert.Contains("Dokumente", space.Settings.PhotoExcludes);
        // [/feature:dmsinternal]

        // Doppelt: gleicher Inhalt wird nicht neu angelegt
        var again = await DmsImport.ImportAsync(space, new MemoryStream(Encoding.UTF8.GetBytes("Finanzamt Musterstadt\nEinkommensteuerbescheid Bescheid für 2025\nDatum: 14.03.2026\nBitte zahlen Sie")),
            "x.txt", "text/plain", new DmsImport.Info("upload"), default);
        Assert.True(again.Duplicate);
        Assert.Equal(doc.Id, again.Id);

        // Volltext
        Assert.Single(D.Docs(space.Db, new D.Filter(Query: "einkommensteuer")).Items);
        Assert.Empty(D.Docs(space.Db, new D.Filter(Query: "urlaub")).Items);
    }

    // [feature:dmsinternal]
    [Fact]
    public async Task Wiederhergestelltes_Dokument_ohne_Profil_kommt_in_die_Ablage_des_Standardprofils()
    {
        var (space, host) = NewSpace();
        DmsAreas.Profiles ??= DmsInternal.Areas;
        var doc = await Import(space, host, "Strom.txt", "Jahresabrechnung vom 02.01.2026");
        FileStore.Delete(space.Db, doc.Path!, out var trash);
        // Das Profil gibt es inzwischen nicht mehr, ein anderes ist Standard
        var other = DmsFiling.Of(space).Single(p => p.Default);
        other.Id = "anderes"; other.Name = "Anderes";
        space.Db.SetJson(DmsFiling.Key, new List<DmsProfile> { other });

        var path = DmsInternal.Restored(space, FileStore.Restore(space.Db, trash));
        Assert.StartsWith(DmsAreas.DirOf("anderes") + "/", path);
        Assert.Equal(path, D.Get(space.Db, doc.Id).Path);
        Assert.Equal(doc.Title, D.Get(space.Db, doc.Id).Title);
    }

    [Fact]
    public async Task Datenexport_zeigt_Ablagebereich_unter_seinem_Namen()
    {
        var (space, host) = NewSpace();
        DmsAreas.Profiles ??= DmsInternal.Areas;
        var doc = await Import(space, host, "Strom.txt", "Jahresabrechnung vom 02.01.2026");
        var profile = DmsFiling.Of(space).Single(p => p.Default);
        var s = new DmOffice.Storage.PlainBackupSettings { Areas = [DmOffice.Storage.PlainBackup.Files] };
        var targets = DmOffice.Storage.PlainBackupAreas.Items(space, s, null).Select(i => i.Path).ToList();
        var tail = doc.Path![DmsAreas.DirOf(profile.Id).Length..];
        Assert.Contains(targets, t => t.EndsWith(DmsAreas.Prefix + profile.Name + tail, StringComparison.Ordinal));
        Assert.DoesNotContain(targets, t => t.Contains(DmsAreas.Root + "/", StringComparison.Ordinal));
    }
    // [/feature:dmsinternal]

    [Fact]
    public async Task Aendern_legt_neu_ab_und_von_Hand_verschobene_bleiben()
    {
        var (space, host) = NewSpace();
        var a = D.Create(space.Db, D.Correspondent, "Stadtwerke", null, null, D.None, null, false);
        var doc = await Import(space, host, "Abrechnung Strom.txt", "Jahresabrechnung vom 02.01.2026");
        Assert.Equal($"{Root(space)}/.INBOX/2026-01-02 Unbekannt Abrechnung Strom.txt", doc.Path);
        // Ändern in der Inbox: bleibt im Inbox-Ordner (nur der Name folgt)
        D.Apply(space.Db, [doc.Id], new D.Change(Title: "Abrechnung"));
        Assert.Equal($"{Root(space)}/.INBOX/2026-01-02 Unbekannt Abrechnung.txt", DmsImport.Refile(space, host, doc.Id));

        var changed = D.Apply(space.Db, [doc.Id], new D.Change(Correspondent: a.Id, Title: "Abrechnung Strom", Confirm: true));
        Assert.Equal([doc.Id], changed);
        DmsImport.Refile(space, host, doc.Id);
        Assert.Equal($"{Root(space)}/Stadtwerke/2026/2026-01-02 Unbekannt Abrechnung Strom.txt", D.Get(space.Db, doc.Id).Path);

        // Von Hand verschoben: DMS verschiebt nicht mehr, bis „nach Vorgabe ablegen“
        FileStore.EnsureDir(space.Db, "Privat");
        FileStore.MoveOrCopy(space.Db, D.Get(space.Db, doc.Id).Path!, "Privat/strom.txt", overwrite: false, copy: false);
        D.Apply(space.Db, [doc.Id], new D.Change(Title: "Strom 2025"));
        DmsImport.Refile(space, host, doc.Id);
        var now = D.Get(space.Db, doc.Id);
        Assert.Equal("Privat/strom.txt", now.Path);
        Assert.True(now.Manual);
        // Abweichung von der Vorgabe wird erkannt (dmsplace): wohin es gehört; nach dem Ablegen keine mehr
        Assert.Equal($"{Root(space)}/Stadtwerke/2026/2026-01-02 Unbekannt Strom 2025.txt", DmsImport.Misplaced(space, space.Db, now));
        DmsImport.Refile(space, host, doc.Id, force: true);
        Assert.Equal($"{Root(space)}/Stadtwerke/2026/2026-01-02 Unbekannt Strom 2025.txt", D.Get(space.Db, doc.Id).Path);
        Assert.Null(DmsImport.Misplaced(space, space.Db, D.Get(space.Db, doc.Id)));

        // Papierkorb: unsichtbar, nach endgültigem Löschen vergessen
        FileStore.Delete(space.Db, D.Get(space.Db, doc.Id).Path!);
        Assert.Empty(D.Docs(space.Db, new D.Filter()).Items);
        DmsImport.Cleanup(space, host, default);
        Assert.NotNull(space.Db.Scalar("SELECT 1 FROM dms_docs WHERE id = $d", ("$d", doc.Id)));
        FileStore.PurgeTrash(space.Db, null);
        DmsImport.Cleanup(space, host, default);
        Assert.Null(space.Db.Scalar("SELECT 1 FROM dms_docs WHERE id = $d", ("$d", doc.Id)));
    }

    /// <summary>Unvollständig reparierte Datenbank: Fehlt nur der Eintrag der Datei, bleiben Dokument und Original so lange wie die Dateiinhalte.</summary>
    [Fact]
    public async Task Nach_unvollstaendiger_Reparatur_wird_kein_Dokument_vergessen()
    {
        var (space, host) = NewSpace();
        var doc = await Import(space, host, "strom.txt", "Stadtwerke Rechnung");
        var original = space.Db.Blobs.Write(Encoding.UTF8.GetBytes("Original")).Id!;
        space.Db.Exec("UPDATE dms_docs SET original_blob = $b WHERE id = $d", ("$b", original), ("$d", doc.Id));
        space.Db.Exec("DELETE FROM files WHERE fileid = (SELECT fileid FROM dms_docs WHERE id = $d)", ("$d", doc.Id));
        FileStore.HoldBlobs(space.Db, Core.DbRescue.RepairHold);
        bool Known() => space.Db.Scalar("SELECT 1 FROM dms_docs WHERE id = $d", ("$d", doc.Id)) != null;

        DmsImport.Cleanup(space, host, default);
        Assert.Equal(0, DmsImport.ForgetGone(space.Db));
        Assert.True(Known());
        Assert.True(space.Db.Blobs.Exists(original));

        // Frist vorbei: wie üblich
        space.Db.Set("blobs_hold", DateTime.UtcNow.AddMinutes(-1).ToString("o"));
        DmsImport.Cleanup(space, host, default);
        Assert.False(Known());
    }

    [Fact]
    public async Task Inbox_reagiert_auf_neue_Eintraege_und_Zuordnungen()
    {
        var (space, host) = NewSpace();
        var a = await Import(space, host, "rechnung1.txt", "Suno Inc.\nRechnung vom 24.10.2026");
        var b = await Import(space, host, "rechnung2.txt", "Suno Inc.\nZahlungsbeleg vom 24.10.2026");
        // Vorschlag der KI für einen neuen Korrespondenten (sonst beim Import gesetzt)
        space.Db.Exec("UPDATE dms_docs SET ai_suggestion = 'Suno' WHERE id IN ($a, $b)", ("$a", a.Id), ("$b", b.Id));
        Assert.Empty(D.Reassess(space.Db));

        // Bei einem Dokument angelegt: das andere bekommt den Eintrag (automatisch), der Vorschlag ist erledigt
        var suno = D.Create(space.Db, D.Correspondent, "Suno", null, null, D.Auto, null, false);
        D.Apply(space.Db, [a.Id], new D.Change(Correspondent: suno.Id));
        Assert.Equal([a.Id, b.Id], D.Reassess(space.Db).Order());
        var now = D.Get(space.Db, b.Id);
        Assert.Equal(suno.Id, now.Correspondent);
        Assert.True(now.AutoCorrespondent);
        Assert.Null(now.AiSuggestion);
        // Von Hand gesetzt bleibt
        var other = D.Create(space.Db, D.Correspondent, "Anderer", null, null, D.Any, "Suno", false);
        D.Apply(space.Db, [b.Id], new D.Change(Correspondent: suno.Id));
        D.Reassess(space.Db);
        Assert.Equal(suno.Id, D.Get(space.Db, b.Id).Correspondent);
        Assert.NotEqual(other.Id, D.Get(space.Db, a.Id).Correspondent);
    }

    [Fact]
    public async Task Gelernte_Tags_fallen_weg_Betrag_wird_erkannt()
    {
        var before = Features.InReleaseOff.ToList();
        try
        {
            Features.Set([]);
            var (space, host) = NewSpace();
            var a = await Import(space, host, "beleg1.txt", "Beispiel GmbH\nNettobetrag 29,24 €\nzzgl. 19 % MwSt 5,56 €\nSumme brutto 34,80 €");
            var b = await Import(space, host, "beleg2.txt", "Beispiel GmbH\nRechnung");
            Assert.Equal(3480, D.Get(space.Db, a.Id).Amount);
            Assert.Null(D.Get(space.Db, b.Id).Amount);
            var tag = D.Create(space.Db, D.Tag, "Altes Thema", null, null, D.Auto, null, false);
            // Früher gelernt, jetzt nicht mehr gestützt: fällt weg; bei einem Vorschlag der KI bleibt er
            space.Db.Exec("INSERT INTO dms_doc_tags(doc, tag, auto) VALUES($a, $t, 1), ($b, $t, 1)", ("$a", a.Id), ("$b", b.Id), ("$t", tag.Id));
            space.Db.Exec("UPDATE dms_docs SET by_ai = 1 WHERE id = $b", ("$b", b.Id));
            // Ebenso ein gelernter Korrespondent und Dokumenttyp
            var corr = D.Create(space.Db, D.Correspondent, "Beispiel", null, null, D.Auto, null, false);
            var type = D.Create(space.Db, D.Doctype, "Beleg", null, null, D.Auto, null, false);
            space.Db.Exec("UPDATE dms_docs SET correspondent = $c, auto_correspondent = 1, doctype = $y, auto_doctype = 1 WHERE id = $a",
                ("$c", corr.Id), ("$y", type.Id), ("$a", a.Id));
            // Ohne Freischaltung (vor 2.1): bleibt wie bisher
            Features.Set([Features.DmsRelearn]);
            D.Reassess(space.Db);
            Assert.Single(D.Get(space.Db, a.Id).Tags);
            Assert.Equal(corr.Id, D.Get(space.Db, a.Id).Correspondent);
            Features.Set([]);
            D.Reassess(space.Db);
            var now = D.Get(space.Db, a.Id);
            Assert.Empty(now.Tags);
            Assert.Null(now.Correspondent);
            Assert.Null(now.Doctype);
            Assert.Single(D.Get(space.Db, b.Id).Tags);
            // Von Hand gesetzt bleibt
            D.Apply(space.Db, [a.Id], new D.Change(Correspondent: corr.Id));
            D.Reassess(space.Db);
            Assert.Equal(corr.Id, D.Get(space.Db, a.Id).Correspondent);
            // Von Hand geleert: die Erkennung trägt ihn nicht wieder ein
            D.Apply(space.Db, [a.Id], new D.Change(Amount: ""));
            D.Reassess(space.Db);
            Assert.Null(D.Get(space.Db, a.Id).Amount);
        }
        finally { Features.Set(before); }
    }

    [Fact]
    public async Task Abgewaehlter_Tag_faellt_auch_bei_KI_Vorschlag_weg()
    {
        var before = Features.InReleaseOff.ToList();
        try
        {
            Features.Set([]);
            var (space, host) = NewSpace();
            var a = await Import(space, host, "ki1.txt", "Beispiel GmbH\nRechnung Domain");
            var b = await Import(space, host, "ki2.txt", "Beispiel GmbH\nRechnung Zusatzdomain vom 01.02.2026");
            var tag = D.Create(space.Db, D.Tag, "Altes Projekt", null, null, D.Auto, null, false);
            var other = D.Create(space.Db, D.Tag, "Anderes", null, null, D.Auto, null, false);
            space.Db.Exec("INSERT INTO dms_doc_tags(doc, tag, auto) VALUES($a, $t, 1), ($b, $t, 1), ($b, $o, 1)", ("$a", a.Id), ("$b", b.Id), ("$t", tag.Id), ("$o", other.Id));
            space.Db.Exec("UPDATE dms_docs SET by_ai = 1 WHERE id IN ($a, $b)", ("$a", a.Id), ("$b", b.Id));
            // Vorschlag der KI bleibt zunächst
            D.Reassess(space.Db);
            Assert.Equal(2, D.Get(space.Db, b.Id).Tags.Count);
            // Bei a von Hand abgewählt: bei b fällt derselbe Tag weg, der andere Vorschlag der KI bleibt
            D.Apply(space.Db, [a.Id], new D.Change(RemoveTags: [tag.Id]));
            D.Reassess(space.Db);
            Assert.Equal([other.Id], D.Get(space.Db, b.Id).Tags.Select(x => x.Id));
        }
        finally { Features.Set(before); }
    }

    [Fact]
    public async Task Einzelnen_Tag_entfernen_bestaetigt_die_anderen_nicht()
    {
        var (space, host) = NewSpace();
        var a = await Import(space, host, "einzeln.txt", "Beispiel GmbH\nRechnung");
        var t1 = D.Create(space.Db, D.Tag, "Eins", null, null, D.Auto, null, false);
        var t2 = D.Create(space.Db, D.Tag, "Zwei", null, null, D.Auto, null, false);
        space.Db.Exec("INSERT INTO dms_doc_tags(doc, tag, auto) VALUES($a, $x, 1), ($a, $y, 1)", ("$a", a.Id), ("$x", t1.Id), ("$y", t2.Id));
        D.Apply(space.Db, [a.Id], new D.Change(RemoveTags: [t1.Id]));
        var left = Assert.Single(D.Get(space.Db, a.Id).Tags);
        Assert.Equal(t2.Id, left.Id);
        Assert.True(left.Auto);
        Assert.Null(space.Db.Scalar("SELECT label FROM dms_trained WHERE doc = $d AND entry = $e", ("$d", a.Id), ("$e", t2.Id)));
        // Mit der ganzen Liste gilt der enthaltene Tag als bestätigt
        D.Apply(space.Db, [a.Id], new D.Change(Tags: [t2.Id]));
        Assert.False(Assert.Single(D.Get(space.Db, a.Id).Tags).Auto);
    }

    [Fact]
    public void Betrag_aus_dem_Text()
    {
        Assert.Equal(3480, DmsAssign.FindAmount("Nettobetrag 29.24 €\nzzgl. 19 % MwSt 5.56 €\nSumme brutto 34.80 €"));
        Assert.Equal(123456, DmsAssign.FindAmount("Zwischensumme 1.000,00 €\nRechnungsbetrag: 1.234,56 EUR"));
        Assert.Equal(1999, DmsAssign.FindAmount("Gesamtbetrag\n19,99 €"));
        Assert.Equal(4200, DmsAssign.FindAmount("Summe 10,00\nSumme 42,00 €"));
        Assert.Equal(250000, DmsAssign.FindAmount("Total due: 2,500.00"));
        Assert.Null(DmsAssign.FindAmount("Bitte überweisen Sie 34,80 € bis zum 01.12."));
        Assert.Null(DmsAssign.FindAmount("Nettobetrag 29,24 €"));
    }

    [Fact]
    public void Nur_Dokumente_ins_DMS()
    {
        Assert.True(DmsImport.IsDocument("rechnung.pdf", "application/pdf"));
        Assert.True(DmsImport.IsDocument("brief.odt", null));
        Assert.True(DmsImport.IsDocument("scan.jpg", "image/jpeg"));
        Assert.False(DmsImport.IsDocument("lied.mp3", "audio/mpeg"));
        Assert.False(DmsImport.IsDocument("programm.exe", "application/octet-stream"));
    }

    [Fact]
    public void Betrag_aus_PDF_mit_MwSt_Zeile()
    {
        // Jede PDF-Zeile bleibt eine Zeile - sonst fiele die ganze Seite wegen „MwSt“ aus der Betragssuche
        var pdf = Samples.Pdf("Rechnung 2026-17", "Netto 100,00 EUR", "MwSt 19 % 19,00 EUR", "Gesamtbetrag: 119,00 EUR");
        var text = Search.TextExtract.Extract(pdf, "r.pdf", "application/pdf", ocr: false).Text;
        Assert.Contains("\nGesamtbetrag", text);
        Assert.Equal(11900, DmsAssign.FindAmount(text));
    }

    [Fact]
    public async Task Warteschlange_getrennt_von_der_Inbox()
    {
        var (space, host) = NewSpace();
        var r = await DmsImport.ImportAsync(space, new MemoryStream(Encoding.UTF8.GetBytes("Brief vom 01.02.2026")), "brief.txt", "text/plain", new DmsImport.Info("upload"), default);
        // Wartend: in der Warteschlange, nicht in der Inbox
        Assert.Equal(0, D.InboxCount(space.Db));
        Assert.Empty(D.Docs(space.Db, new D.Filter(Inbox: true)).Items);
        Assert.Single(D.Docs(space.Db, new D.Filter(Queued: true)).Items);
        await DmsImport.ProcessQueueAsync(space, host, 100, default);
        Assert.Equal(1, D.InboxCount(space.Db));
        Assert.Empty(D.Docs(space.Db, new D.Filter(Queued: true)).Items);
        Assert.Equal(r.Id, D.Docs(space.Db, new D.Filter(Inbox: true)).Items.Single().Id);
    }

    [Fact]
    public async Task Automatisch_lernt_aus_bestaetigten_Dokumenten()
    {
        var (space, host) = NewSpace();
        var bank = D.Create(space.Db, D.Correspondent, "22_Banken", null, null, D.Auto, null, false);
        var arzt = D.Create(space.Db, D.Correspondent, "10_Ärzte", null, null, D.Auto, null, false);
        var docs = new List<long>();
        for (var i = 0; i < 4; i++)
        {
            var d1 = await Import(space, host, $"k{i}.txt", $"Kontoauszug Girokonto Sparkasse Buchung Überweisung Saldo {i}");
            D.Apply(space.Db, [d1.Id], new D.Change(Correspondent: bank.Id, Confirm: true));
            var d2 = await Import(space, host, $"a{i}.txt", $"Praxis Dr. Muster Rezept Behandlung Diagnose Patient {i}");
            D.Apply(space.Db, [d2.Id], new D.Change(Correspondent: arzt.Id, Confirm: true));
            docs.Add(d1.Id);
        }
        var neu = await Import(space, host, "neu.txt", "Sparkasse Kontoauszug Girokonto Saldo neu");
        Assert.Equal(bank.Id, neu.Correspondent);
        Assert.True(neu.AutoCorrespondent);
        var neu2 = await Import(space, host, "neu2.txt", "Rezept von Praxis Dr. Muster für Patient");
        Assert.Equal(arzt.Id, neu2.Correspondent);
        Assert.Equal(0, D.Docs(space.Db, new D.Filter(Inbox: true)).Items.Count(d => docs.Contains(d.Id)));
    }

    /// <summary>Datei außerhalb des DMS geändert (etwa im Office-Editor): Text und Größe werden neu gelesen, die Angaben bleiben.</summary>
    [Fact]
    public async Task Geaenderter_Inhalt_wird_neu_gelesen_Angaben_bleiben()
    {
        var (space, host) = NewSpace();
        var werkstatt = D.Create(space.Db, D.Correspondent, "31_Kfz", null, null, D.None, null, false);
        var doc = await Import(space, host, "kalkulation.txt", "Preis alt");
        D.Apply(space.Db, [doc.Id], new D.Change(Correspondent: werkstatt.Id, Title: "Kalkulation"));
        var path = D.Get(space.Db, doc.Id).Path!;

        var inhalt = Encoding.UTF8.GetBytes("Preis neu Omnichannel");
        FileStore.Put(space.Db, path, inhalt, "text/plain");
        DmsImport.Cleanup(space, host, default);

        var now = D.Get(space.Db, doc.Id);
        Assert.Contains("Omnichannel", D.Text(space.Db, doc.Id));
        Assert.Equal(inhalt.Length, now.Size);
        Assert.Equal(werkstatt.Id, now.Correspondent);
        Assert.Equal("Kalkulation", now.Title);
    }

    /// <summary>Ziehen auf einen Eintrag im Baum ändert mehrere Dokumente zugleich und korrigiert das Gelernte.</summary>
    [Fact]
    public async Task Neu_zuordnen_mehrerer_Dokumente_lernt_um()
    {
        var (space, host) = NewSpace();
        var falsch = D.Create(space.Db, D.Correspondent, "05_reeg", null, null, D.Auto, null, false);
        var richtig = D.Create(space.Db, D.Correspondent, "31_Kfz", null, null, D.Auto, null, false);
        var rechnung = D.Create(space.Db, D.Doctype, "Rechnung", null, null, D.Auto, null, false);
        var tag = D.Create(space.Db, D.Tag, "auto", null, null, D.Auto, null, false);
        var ids = new List<long>();
        for (var i = 0; i < 3; i++)
        {
            var d = await Import(space, host, $"w{i}.txt", $"Werkstatt Inspektion Bremsen Reifenwechsel {i}");
            D.Apply(space.Db, [d.Id], new D.Change(Correspondent: falsch.Id, Confirm: true));
            ids.Add(d.Id);
        }
        long? Label(long doc, string entry) => space.Db.Scalar("SELECT label FROM dms_trained WHERE doc=$d AND entry=$e", ("$d", doc), ("$e", entry)) as long?;
        Assert.Equal(1L, Label(ids[0], falsch.Id));

        D.Apply(space.Db, ids, new D.Change(Correspondent: richtig.Id));
        D.Apply(space.Db, ids, new D.Change(Doctype: rechnung.Id));
        D.Apply(space.Db, ids, new D.Change(AddTags: [tag.Id]));

        foreach (var doc in D.ByIds(space.Db, ids))
        {
            Assert.Equal(richtig.Id, doc.Correspondent);
            Assert.False(doc.AutoCorrespondent);
            Assert.Equal(rechnung.Id, doc.Doctype);
            Assert.Contains(doc.Tags, t => t.Id == tag.Id && !t.Auto);
            Assert.Equal(-1L, Label(doc.Id, falsch.Id));
            Assert.Equal(1L, Label(doc.Id, richtig.Id));
            Assert.Equal(1L, Label(doc.Id, rechnung.Id));
            Assert.Equal(1L, Label(doc.Id, tag.Id));
        }
        // Das Umgelernte entscheidet beim nächsten Dokument (Gegenbeispiele bleiben beim bisherigen Eintrag)
        for (var i = 0; i < 3; i++)
        {
            var d = await Import(space, host, $"p{i}.txt", $"Kaufvertrag Grundstück Notar Urkunde {i}");
            D.Apply(space.Db, [d.Id], new D.Change(Correspondent: falsch.Id, Confirm: true));
        }
        var neu =await Import(space, host, "neu.txt", "Werkstatt Inspektion Bremsen Reifenwechsel neu");
        Assert.Equal(richtig.Id, neu.Correspondent);
    }

    [Fact]
    public void Muster_Platzhalter_und_verschachtelte_Eintraege()
    {
        var (space, _) = NewSpace();
        var p = new DmsProfile { Target = "external", Folder = "Archiv", Folders = "{correspondent_path}/{doc_year}/{doc_month_name}", Names = "{doc_date}_{tags}_{title}" };
        var f = DmsFiling.Example("de") with { Correspondent = ["20_Bürokratie", "21_Finanzamt"] };
        Assert.Equal("Archiv/20_Bürokratie/21_Finanzamt/2026/März/2026-03-14_steuer, 2025_Einkommensteuer 2025.pdf", DmsFiling.PathFor(p, f, ".pdf"));
        Assert.Equal(["foo"], DmsFiling.Unknown("{correspondent}/{foo}"));
        Assert.True(DmsFiling.SamePlace("A/b (2).pdf", "A/b.pdf"));
        Assert.False(DmsFiling.SamePlace("A/c.pdf", "A/b.pdf"));

        // Verschachtelt: Oberbegriff zeigt die Dokumente der Unterbegriffe
        var top = D.Create(space.Db, D.Correspondent, "20_Bürokratie", null, null, D.Auto, null, false);
        var sub = D.Create(space.Db, D.Correspondent, "21_Finanzamt", top.Id, null, D.Auto, null, false);
        Assert.Equal(["20_Bürokratie", "21_Finanzamt"], D.PathOf(D.Entries(space.Db), sub.Id));
        Assert.Throws<ArgumentException>(() => D.Update(space.Db, top.Id, null, sub.Id, null, null, null, null));
        Assert.Throws<ArgumentException>(() => D.Create(space.Db, D.Tag, "x", null, null, D.Sender, "a@b.de", false));
        Assert.Throws<ArgumentException>(() => D.Create(space.Db, D.Tag, "y", null, null, D.Regex, "([", false));
    }

    [Fact]
    public async Task Jahresordner_unter_Oberbegriff_zeigt_nur_eigene_Dokumente()
    {
        // Baum Korrespondent/Jahr: unter „Finanzamt“ stehen der Unterbegriff „EkSt“ (mit eigenem 2026) und die Jahre der Dokumente,
        // die direkt bei „Finanzamt“ liegen. Die Liste zum Jahresordner muss dieselbe Zahl zeigen wie der Baum.
        var (space, host) = NewSpace();
        var top = D.Create(space.Db, D.Correspondent, "Finanzamt", null, null, D.Auto, null, false);
        var sub = D.Create(space.Db, D.Correspondent, "EkSt", top.Id, null, D.Auto, null, false);
        foreach (var (name, c) in new[] { ("a", top.Id), ("b", sub.Id), ("c", sub.Id) })
        {
            var d = await Import(space, host, name + ".txt", "Schreiben " + name);
            D.Apply(space.Db, [d.Id], new D.Change(DocDate: "2026-03-01", Correspondent: c, Confirm: true));
        }
        var tree = D.Tree(space, ["correspondent", "doc_year"], _ => "");
        var fa = tree.Single(n => n.Key == top.Id);
        Assert.Equal(3, fa.Count);
        Assert.Equal(1, fa.Children.Single(n => n.Level == "doc_year" && n.Key == "2026").Count);
        Assert.Equal(2, fa.Children.Single(n => n.Key == sub.Id).Children.Single(n => n.Key == "2026").Count);
        // Liste: Finanzamt › 2026 nur eigene, Finanzamt allein samt Unterbegriff, Finanzamt › EkSt › 2026 nur EkSt
        Assert.Equal(1, D.Docs(space.Db, new D.Filter(Correspondent: top.Id, DocFrom: "2026-01-01", DocTo: "2026-12-31", Exact: [top.Id])).Total);
        Assert.Equal(3, D.Docs(space.Db, new D.Filter(Correspondent: top.Id)).Total);
        Assert.Equal(2, D.Docs(space.Db, new D.Filter(Correspondent: sub.Id, DocFrom: "2026-01-01", DocTo: "2026-12-31", Exact: [top.Id, sub.Id])).Total);
    }

    [Fact]
    public void Datum_aus_dem_Text()
    {
        var today = new DateOnly(2026, 10, 30);
        Assert.Equal(new DateOnly(2025, 3, 14), DmsAssign.FindDate("Rechnung Nr. 123 vom 14.03.2025", today));
        Assert.Equal(new DateOnly(2024, 12, 1), DmsAssign.FindDate("Datum 2024-12-01", today));
        Assert.Equal(new DateOnly(2026, 5, 7), DmsAssign.FindDate("Berlin, 7. Mai 2026", today));
        Assert.Equal(new DateOnly(2025, 6, 2), DmsAssign.FindDate("Kunde 99.99.2025, Datum 02.06.25", today));
        Assert.Null(DmsAssign.FindDate("Nichts drin 31.02.2025 1.1.1800", today));
        // Nicht aus der Zukunft, nicht Geburtstag oder Fälligkeit; mit Hinweis wie „Datum“ zuerst, gleiche Daten einmal
        Assert.Null(DmsAssign.FindDate("Termin am 12.11.2026", today));
        var all = DmsAssign.FindDates("Herr Muster, geb. 01.02.1980\nLeistungszeitraum 03.05.2026 bis 31.05.2026\nzahlbar bis 15.11.2026\n" +
            "Bescheid 03.05.2026\nDatum: 10.06.2026", today);
        Assert.Equal([new DateOnly(2026, 6, 10), new DateOnly(2026, 5, 3)], all.Select(c => c.Date));
        Assert.True(all[0].Labeled);
        Assert.Equal(2, all[1].Count);
        Assert.Contains("Leistungszeitraum", all[1].Context);
        // „Datum:“ vor „vom“; ein Bezug auf ein anderes Schreiben zählt nicht als Hinweis
        var letter = DmsAssign.FindDates("Ihr Schreiben vom 12.09.2026\nDatum: 20.10.2026\nLieferung am 03.10.2026", today);
        Assert.Equal([new DateOnly(2026, 10, 20), new DateOnly(2026, 10, 3), new DateOnly(2026, 9, 12)], letter.Select(c => c.Date));
        Assert.Equal("Rechnung Mai", DmsAssign.Title("Rechnung_Mai.pdf", "x"));
        Assert.Equal("Kündigung Ihres Vertrags", DmsAssign.Title("20260101_1200.pdf", "123\nKündigung Ihres Vertrags\nmehr"));
    }

    [Fact]
    public async Task Virtuelle_Baeume_nach_Angaben_und_Datum()
    {
        var (space, host) = NewSpace();
        var fa = D.Create(space.Db, D.Correspondent, "Finanzamt", null, null, D.Any, "Finanzamt", false);
        await Import(space, host, "a.txt", "Finanzamt Bescheid 01.02.2025");
        await Import(space, host, "b.txt", "Finanzamt Mahnung 01.02.2026");
        await Import(space, host, "c.txt", "Sonstiges 05.05.2026");
        var tree = D.Tree(space, ["correspondent", "doc_year"], _ => "");
        Assert.Equal(2, tree.Count);
        Assert.Equal(fa.Id, tree[0].Key);
        Assert.Equal(2, tree[0].Count);
        Assert.Equal(["2026", "2025"], tree[0].Children.Select(c => c.Key));
        Assert.Null(tree[1].Key);
        var byImport = D.Tree(space, ["import_year", "import_month"], _ => "");
        Assert.Equal(3, byImport.Single().Count);
        Assert.Throws<ArgumentException>(() => D.Tree(space, ["nix"], _ => ""));
    }

    [Fact]
    public async Task Quelle_uebernimmt_aus_eigenem_Ordner_und_leert_ihn()
    {
        var (space, host) = NewSpace();
        FileStore.EnsureDir(space.Db, "Scanner");
        FileStore.Put(space.Db, "Scanner/scan1.txt", Encoding.UTF8.GetBytes("Versicherung Police 01.01.2026"), "text/plain");
        var tag = D.Create(space.Db, D.Tag, "versicherung", null, null, D.None, null, false);
        Assert.Throws<ArgumentException>(() => DmsSources.Save(space, new DmsSource { Name = "x", Folder = "Dokumente" }, host));
        var s = DmsSources.Save(space, new DmsSource { Name = "Scanner", Folder = "Scanner", Tags = [tag.Id] }, host);
        var old = DmsSources.Settle;
        DmsSources.Settle = TimeSpan.Zero;
        try
        {
            var (done, _) = await DmsSources.RunAsync(space, host, s.Id, default);
            Assert.Equal(1, done);
        }
        finally { DmsSources.Settle = old; }
        Assert.Null(FileStore.Get(space.Db, "Scanner/scan1.txt"));
        await DmsImport.ProcessQueueAsync(space, host, 10, default);
        var doc = D.Docs(space.Db, new D.Filter()).Items.Single();
        Assert.Equal([new DmsDocTag(tag.Id, false)], doc.Tags);
        Assert.StartsWith(Root(space) + "/", doc.Path);
    }

    [Fact]
    public void Ki_Antwort_wird_auf_vorhandene_Eintraege_abgebildet()
    {
        var (space, _) = NewSpace();
        var c = D.Create(space.Db, D.Correspondent, "Finanzamt", null, null, D.Auto, null, false);
        var t = D.Create(space.Db, D.Tag, "steuer", null, null, D.Auto, null, false);
        var ai = new FakeAi("""Hier: {"correspondent": 1, "doctype": 99, "tags": [2, 1], "title": "Bescheid 2025", "date": "2026-03-14", "new_correspondent": null}""");
        var r = DmsAssign.AiAsync(space.Db, ai, "Text", "a.pdf", null, null, default).GetAwaiter().GetResult()!;
        Assert.Equal(c.Id, r.Correspondent);
        Assert.Null(r.Doctype);
        Assert.Equal([t.Id], r.Tags);
        Assert.Equal("2026-03-14", r.DocDate);
        Assert.Contains("Finanzamt", ai.Prompt);
        Assert.Null(DmsAssign.AiAsync(space.Db, new FakeAi("kein json"), "Text", "a.pdf", null, null, default).GetAwaiter().GetResult());
    }

    [Fact]
    public async Task KI_Pruefung_Vorschlaege_pruefen_einordnen_uebernehmen_verwerfen()
    {
        var (space, host) = NewSpace();
        var lizenz = D.Create(space.Db, D.Tag, "Zugang/Lizenz", null, "#7b9cde", D.None, null, false);
        var vers = D.Create(space.Db, D.Tag, "Versicherung", null, "#7b9cde", D.None, null, false);
        var buero = D.Create(space.Db, D.Correspondent, "20_Bürokratie", null, null, D.None, null, false);
        var a = await Import(space, host, "lizenz.txt", "Ihr Lizenzschlüssel lautet ABCD");
        var b = await Import(space, host, "police.txt", "Versicherungsschein Hausrat");
        var c = await Import(space, host, "hwk.txt", "Handwerkskammer Region Stuttgart Beitrag 2020");
        D.Apply(space.Db, [a.Id, b.Id, c.Id], new D.Change(Confirm: true));
        D.Apply(space.Db, [a.Id, b.Id], new D.Change(AddTags: [lizenz.Id]));

        // Prüfen: b passt nicht (besser: Versicherung = Nummer 1 in der alphabetischen Tag-Liste)
        var check = new FakeAi($$"""[{"doc": {{a.Id}}, "verdict": "fits", "confidence": 90, "reason": "Lizenz"}, {"doc": {{b.Id}}, "verdict": "wrong", "better": 1, "confidence": 85, "reason": "Versicherung"}]""");
        var run = DmsAiCheck.Start(space, check, DmsAiCheck.Check, D.Tag, lizenz.Id, DmsAiCheck.Existing);
        for (var i = 0; i < 100 && DmsAiCheck.Runs(space.Db).First(r => r.Id == run).State == "running"; i++) await Task.Delay(50);
        Assert.Contains("Ihr Lizenzschlüssel", check.Prompt);
        var open = DmsAiCheck.Open(space.Db, run);
        var wrong = Assert.Single(open);
        Assert.Equal((b.Id, DmsAiCheck.Wrong, vers.Id), (wrong.Doc, wrong.Verdict, wrong.ProposalEntry));
        DmsAiCheck.Apply(space, [wrong.Id], refile: false, _ => { });
        Assert.Equal([vers.Id], D.Get(space.Db, b.Id).Tags.Select(t => t.Id));

        // Einordnen mit neuen Werten: Korrespondent für c neu unter 20_Bürokratie (Nummer 1)
        var assign = new FakeAi($$"""[{"doc": {{c.Id}}, "entry": null, "new": "Handwerkskammer", "parent": 1, "confidence": 80, "reason": "Briefkopf"}]""");
        var run2 = DmsAiCheck.Start(space, assign, DmsAiCheck.Assign, D.Correspondent, null, DmsAiCheck.AllowNew);
        for (var i = 0; i < 100 && DmsAiCheck.Runs(space.Db).First(r => r.Id == run2).State == "running"; i++) await Task.Delay(50);
        var sugg = DmsAiCheck.Open(space.Db, run2).Single(s => s.Doc == c.Id);
        Assert.Equal(("Handwerkskammer", buero.Id), (sugg.ProposalNew, sugg.ProposalParent));
        // Noch nichts angelegt - erst beim Übernehmen
        Assert.DoesNotContain(D.Entries(space.Db, D.Correspondent), e => e.Name == "Handwerkskammer");
        var refiled = new List<long>();
        DmsAiCheck.Apply(space, [sugg.Id], refile: true, refiled.Add);
        var hwk = Assert.Single(D.Entries(space.Db, D.Correspondent), e => e.Name == "Handwerkskammer");
        Assert.Equal(buero.Id, hwk.Parent);
        Assert.Equal(hwk.Id, D.Get(space.Db, c.Id).Correspondent);
        Assert.Equal([c.Id], refiled);

        // Verworfenes kommt beim nächsten Lauf nicht wieder
        D.Apply(space.Db, [c.Id], new D.Change(Correspondent: ""));
        var run3 = DmsAiCheck.Start(space, assign, DmsAiCheck.Assign, D.Correspondent, null, DmsAiCheck.AllowNew);
        for (var i = 0; i < 100 && DmsAiCheck.Runs(space.Db).First(r => r.Id == run3).State == "running"; i++) await Task.Delay(50);
        var again = DmsAiCheck.Open(space.Db, run3).Single(s => s.Doc == c.Id);
        DmsAiCheck.Drop(space.Db, [again.Id]);
        var run4 = DmsAiCheck.Start(space, assign, DmsAiCheck.Assign, D.Correspondent, null, DmsAiCheck.AllowNew);
        for (var i = 0; i < 100 && DmsAiCheck.Runs(space.Db).First(r => r.Id == run4).State == "running"; i++) await Task.Delay(50);
        Assert.DoesNotContain(DmsAiCheck.Open(space.Db, run4), s => s.Doc == c.Id);
        // Nur vorhandene: „new“ wird ignoriert
        Assert.Empty(DmsAiCheck.Parse("kein json"));
    }

    [Fact]
    public void KI_Antwort_abgeschnitten_vollstaendige_Eintraege_bleiben()
    {
        // Antwort bricht mitten im dritten Eintrag ab (Längengrenze) - die ersten beiden zählen trotzdem, auch mit } und " im Grund
        var cut = """Hier: [{"doc": 1, "entry": 2, "confidence": 80, "reason": "Briefkopf {Firma} \"Muster\""}, {"doc": 2, "entry": null, "new": "Neu", "parent": 1, "confidence": 70, "reason": "x"}, {"doc": 3, "entry": 4, "conf""";
        var items = DmsAiCheck.Parse(cut);
        Assert.Equal([1L, 2L], items.Select(i => i.Doc));
        Assert.Equal("Neu", items[1].New);
        Assert.Equal([5L], DmsAiCheck.Parse("""[{"doc": 5, "entry": 1}, {"doc": 6, "entry": }]""").Select(i => i.Doc));
    }

    [Fact]
    public async Task KI_Einordnen_fragt_unbeantwortete_Dokumente_einzeln_nach()
    {
        var (space, host) = NewSpace();
        var amt = D.Create(space.Db, D.Correspondent, "Finanzamt", null, null, D.None, null, false);
        var docs = new List<DmsDoc>();
        for (var i = 0; i < 3; i++) docs.Add(await Import(space, host, $"d{i}.txt", $"Steuerbescheid {i}"));
        D.Apply(space.Db, docs.Select(d => d.Id), new D.Change(Confirm: true));
        // Erste Antwort (Paket) bricht nach dem ersten Dokument ab; die Einzelfragen danach antworten vollständig
        var ai = new ScriptedAi(prompt =>
        {
            var ids = docs.Where(d => prompt.Contains($"--- Dokument {d.Id}\n")).Select(d => d.Id).ToList();
            return ids.Count > 1
                ? $$"""[{"doc": {{ids[0]}}, "entry": 1, "confidence": 90, "reason": "a"}, {"doc": {{ids[1]}}, "entry": 1, "conf"""
                : $$"""[{"doc": {{ids[0]}}, "entry": 1, "confidence": 90, "reason": "b"}]""";
        });
        var run = DmsAiCheck.Start(space, ai, DmsAiCheck.Assign, D.Correspondent, null, DmsAiCheck.Existing);
        for (var i = 0; i < 100 && DmsAiCheck.Runs(space.Db).First(r => r.Id == run).State == "running"; i++) await Task.Delay(50);
        Assert.Equal("done", DmsAiCheck.Runs(space.Db).First(r => r.Id == run).State);
        Assert.Equal(docs.Select(d => d.Id).Order(), DmsAiCheck.Open(space.Db, run).Select(s => s.Doc).Order());
        Assert.All(DmsAiCheck.Open(space.Db, run), s => Assert.Equal(amt.Id, s.ProposalEntry));
        Assert.Equal(3, ai.Calls);
        Assert.All(ai.MaxTokens, n => Assert.Equal(DmsAiCheck.AnswerTokens, n));

        // Zweiter Lauf: kein passender Eintrag - die Zeile erscheint trotzdem (mit Grund) und ersetzt die offene aus dem ersten Lauf
        var none = new FakeAi($$"""[{"doc": {{docs[0].Id}}, "entry": null, "new": null, "confidence": 20, "reason": "nur ein Bild"}]""");
        D.Apply(space.Db, docs.Skip(1).Select(d => d.Id), new D.Change(Correspondent: amt.Id));
        var run2 = DmsAiCheck.Start(space, none, DmsAiCheck.Assign, D.Correspondent, null, DmsAiCheck.AllowNew);
        for (var i = 0; i < 100 && DmsAiCheck.Runs(space.Db).First(r => r.Id == run2).State == "running"; i++) await Task.Delay(50);
        var row = Assert.Single(DmsAiCheck.Open(space.Db), s => s.Doc == docs[0].Id);
        Assert.Equal((run2, (string?)null, (string?)null, "nur ein Bild"), (row.Run, row.ProposalEntry, row.ProposalNew, row.Reason));
        // Übernehmen ohne Wahl: Zeile erledigt, Dokument unverändert
        Assert.Empty(DmsAiCheck.Apply(space, [row.Id], refile: false, _ => { }));
        Assert.DoesNotContain(DmsAiCheck.Open(space.Db), s => s.Doc == docs[0].Id);
        Assert.Null(D.Get(space.Db, docs[0].Id).Correspondent);
    }

    private sealed class ScriptedAi(Func<string, string> answer) : IDmsAi
    {
        public int Calls;
        public readonly List<int> MaxTokens = [];
        public bool Allowed(UserSpace space) => true;
        public string? Service => "Test";
        public Task<string?> WriteAsync(string system, string prompt, CancellationToken ct, int maxTokens = 1024)
        {
            lock (MaxTokens) { Calls++; MaxTokens.Add(maxTokens); }
            return Task.FromResult<string?>(answer(prompt));
        }
    }

    [Fact]
    public async Task KI_Pruefung_nur_eigener_Lauf_abbrechbar()
    {
        var (anna, host) = NewSpace();
        var (bert, _) = NewSpace();
        DmsHost.Current = host;
        var tag = D.Create(anna.Db, D.Tag, "Rechnung", null, "#7b9cde", D.None, null, false);
        var a = await Import(anna, host, "r.txt", "Rechnung Nr. 1");
        D.Apply(anna.Db, [a.Id], new D.Change(Confirm: true, AddTags: [tag.Id]));
        var ai = new WaitingAi();
        var run = DmsAiCheck.Start(anna, ai, DmsAiCheck.Check, D.Tag, tag.Id, DmsAiCheck.Existing);
        await ai.Asked.Task.WaitAsync(TimeSpan.FromSeconds(10));
        // Nummern zählt jeder für sich: Bert hat dieselbe Nummer und bricht damit nichts von Anna ab
        DmsAiCheck.Cancel(bert, run);
        Assert.False(ai.Token.IsCancellationRequested);
        DmsAiCheck.Cancel(anna, run);
        Assert.True(ai.Token.IsCancellationRequested);
        for (var i = 0; i < 100 && DmsAiCheck.Runs(anna.Db).First(r => r.Id == run).State == "running"; i++) await Task.Delay(50);
        Assert.Equal("cancelled", DmsAiCheck.Runs(anna.Db).First(r => r.Id == run).State);
    }

    private sealed class WaitingAi : IDmsAi
    {
        public readonly TaskCompletionSource Asked = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public CancellationToken Token;
        public bool Allowed(UserSpace space) => true;
        public string? Service => "Test";
        public async Task<string?> WriteAsync(string system, string prompt, CancellationToken ct, int maxTokens = 1024)
        {
            Token = ct;
            Asked.TrySetResult();
            await Task.Delay(Timeout.Infinite, ct);
            return null;
        }
    }

    private sealed class FakeAi(string answer) : IDmsAi
    {
        public string Prompt = "";
        public bool Allowed(UserSpace space) => true;
        public string? Service => "Test";
        public Task<string?> WriteAsync(string system, string prompt, CancellationToken ct, int maxTokens = 1024) { Prompt = prompt; return Task.FromResult<string?>(answer); }
    }

    [Fact]
    public async Task Eigene_Felder_pruefen_Werte_suchen_und_sortieren()
    {
        var (space, host) = NewSpace();
        var steuer = DmsFields.Save(space.Db, null, new DmsFields.Input("Steuernummer", DmsFields.Text, null));
        var betrag = DmsFields.Save(space.Db, null, new DmsFields.Input("Vorauszahlung", DmsFields.Money, null));
        var bis = DmsFields.Save(space.Db, null, new DmsFields.Input("Kündbar bis", DmsFields.Date, null));
        Assert.Throws<ArgumentException>(() => DmsFields.Save(space.Db, null, new DmsFields.Input("steuernummer", DmsFields.Text, null)));
        Assert.Throws<ArgumentException>(() => DmsFields.Save(space.Db, steuer.Id, new DmsFields.Input("Steuernummer", DmsFields.Number, null)));

        var a = await Import(space, host, "bescheid.txt", "Einkommensteuerbescheid für 2025");
        var b = await Import(space, host, "vertrag.txt", "Mobilfunkvertrag");
        D.Apply(space.Db, [a.Id], new D.Change(Fields: new() { [steuer.Id] = " 123/456/78901 ", [betrag.Id] = "125000" }));
        D.Apply(space.Db, [b.Id], new D.Change(Fields: new() { [bis.Id] = "2027-03-31", [betrag.Id] = "9900" }));
        Assert.Equal("123/456/78901", D.Get(space.Db, a.Id).Fields![steuer.Id]);
        // Ungültig: Datum, Betrag, unbekanntes Feld
        Assert.Throws<ArgumentException>(() => D.Apply(space.Db, [b.Id], new D.Change(Fields: new() { [bis.Id] = "31.03.2027" })));
        Assert.Throws<ArgumentException>(() => D.Apply(space.Db, [b.Id], new D.Change(Fields: new() { [betrag.Id] = "neun" })));
        Assert.Throws<KeyNotFoundException>(() => D.Apply(space.Db, [b.Id], new D.Change(Fields: new() { ["fx"] = "1" })));
        // Leer entfernt, die übrigen bleiben
        D.Apply(space.Db, [a.Id], new D.Change(Fields: new() { [betrag.Id] = "" }));
        Assert.Equal([steuer.Id], D.Get(space.Db, a.Id).Fields!.Keys);

        // Suche findet den Wert, auch wenn er nicht im Text steht
        Assert.Equal([a.Id], D.Docs(space.Db, new D.Filter(Query: "456/78901")).Items.Select(d => d.Id));
        // Sortieren nach Betrag: ohne Wert ans Ende
        D.Apply(space.Db, [a.Id], new D.Change(Fields: new() { [betrag.Id] = "500" }));
        Assert.Equal([a.Id, b.Id], D.Docs(space.Db, new D.Filter(Sort: "f:" + betrag.Id, Desc: false)).Items.Select(d => d.Id));
        Assert.Equal([b.Id, a.Id], D.Docs(space.Db, new D.Filter(Sort: "f:" + betrag.Id, Desc: true)).Items.Select(d => d.Id));

        // Gelöschtes Feld: Wert fällt beim nächsten Ändern weg
        DmsFields.Delete(space.Db, steuer.Id);
        D.Apply(space.Db, [a.Id], new D.Change(Fields: new() { [betrag.Id] = "600" }));
        Assert.DoesNotContain(steuer.Id, D.Get(space.Db, a.Id).Fields!.Keys);
    }
    // [feature:dmsfieldsexport]
    // ---------------- Datenexport: eigene Felder (Schalter dmsfieldsexport) ----------------

    private static async Task<T> FieldsExport<T>(bool on, Func<Task<T>> run)
    {
        var before = Features.InReleaseOff.ToList();
        Features.Set(before.Where(x => x is not (Features.DmsFields or Features.DmsFieldsExport)).Concat(on ? [] : [Features.DmsFieldsExport]));
        try { return await run(); }
        finally { Features.Set(before); }
    }

    /// <summary>Die Datei im Ziel ohne die älteren Versionen unter .trash</summary>
    private static string Current(string target, string pattern) =>
        Directory.GetFiles(target, pattern, SearchOption.AllDirectories).Where(f => !f.Contains(Path.DirectorySeparatorChar + PlainBackup.Trash + Path.DirectorySeparatorChar) && Path.GetFileName(f) != "Lists.json").Single();

    private static PlainBackupSettings DmsSettings() => new() { Enabled = true, Target = PlainBackup.WebDav, Url = "https://ziel.example/", Areas = [PlainBackup.Dms] };

    /// <summary>DMS/Dokumente.csv und .json, wie sie in den Export geschrieben werden</summary>
    private static async Task<(string Csv, string Json)> Listed(UserSpace space)
    {
        string csv = "", json = "";
        foreach (var item in PlainBackupAreas.Items(space, DmsSettings(), null).Where(x => x.Write != null))
        {
            using var ms = new MemoryStream();
            await item.Write!(ms);
            var text = new UTF8Encoding(false).GetString(ms.ToArray()).TrimStart('\uFEFF');
            if (item.Path.EndsWith(".csv")) csv = text; else if (item.Path.EndsWith(".json") && !item.Path.EndsWith("/Lists.json")) json = text;
        }
        return (csv, json);
    }

    [Theory]
    [InlineData("1,5", "1.5")]
    [InlineData("1.5", "1.5")]
    [InlineData("1.234,5", "1234.5")]
    [InlineData("1,234.5", "1234.5")]
    [InlineData("-0,75", "-0.75")]
    [InlineData("12 000", "12000")]
    public void Zahlenfeld_liest_Komma_und_Punkt(string eingabe, string gespeichert) =>
        Assert.Equal(gespeichert, DmsFields.Normalize(new DmsFields.Field("x", "Menge", DmsFields.Number, [], 0), eingabe));

    [Fact]
    public async Task Datenexport_eigene_Felder_aller_Arten_in_CSV_und_JSON()
    {
        var (space, host) = NewSpace();
        var steuer = DmsFields.Save(space.Db, null, new DmsFields.Input("Steuernummer", DmsFields.Text, ["dt1"]));
        var anzahl = DmsFields.Save(space.Db, null, new DmsFields.Input("Menge", DmsFields.Number, null));
        var bis = DmsFields.Save(space.Db, null, new DmsFields.Input("Kündbar bis", DmsFields.Date, null));
        var betrag = DmsFields.Save(space.Db, null, new DmsFields.Input("Vorauszahlung", DmsFields.Money, null));
        var link = DmsFields.Save(space.Db, null, new DmsFields.Input("Quelle", DmsFields.Url, null));
        var a = await Import(space, host, "a.txt", "Erstes Dokument");
        var b = await Import(space, host, "b.txt", "Zweites Dokument");
        D.Apply(space.Db, [a.Id], new D.Change(Fields: new()
        {
            [steuer.Id] = "12;3 \"x\"\nzweite Zeile", [anzahl.Id] = "1.5", [bis.Id] = "2027-03-31", [betrag.Id] = "125000", [link.Id] = "example.org/a",
        }));
        D.Apply(space.Db, [b.Id], new D.Change(Fields: new() { [betrag.Id] = "-900", [steuer.Id] = "=1+1" }));
        var (csv, json) = await FieldsExport(true, () => Listed(space));

        // Spalten hinter den bestehenden, in der Reihenfolge der Felder; Überschrift = Feldname
        var lines = CsvRecords(csv);
        Assert.Equal("Pfad;Externer Ordner;Original;Titel;Dokumentdatum;Korrespondent;Dokumenttyp;Tags;Originalname;Importiert;Inbox;Typ;Rolle;Frühere Version;Ersetzt am;Steuernummer;Menge;Kündbar bis;Vorauszahlung;Quelle", lines[0]);
        var first = lines.First(l => l.Contains("a.txt"));
        Assert.EndsWith(";\"12;3 \"\"x\"\"\nzweite Zeile\";1,5;2027-03-31;1250,00;https://example.org/a", first);
        // Formelschutz wie bei den übrigen Spalten
        Assert.EndsWith(";'=1+1;;;-9,00;", lines.First(l => l.Contains("b.txt")));
        Console.WriteLine("BEISPIEL-CSV:\n" + lines[0] + "\n" + first.Replace("\n", "<NL>"));

        // JSON: nur gefüllte Felder, Werte wie gespeichert (Datum ISO, Betrag in Cent)
        using var doc = System.Text.Json.JsonDocument.Parse(json);
        var rows = doc.RootElement.EnumerateArray().ToList();
        var fa = rows.First(r => r.GetProperty("originalName").GetString() == "a.txt").GetProperty("fields").EnumerateArray().Select(f => (f.GetProperty("name").GetString(), f.GetProperty("type").GetString(), f.GetProperty("value").GetString())).ToList();
        Assert.Equal([("Steuernummer", "text", "12;3 \"x\"\nzweite Zeile"), ("Menge", "number", "1.5"), ("Kündbar bis", "date", "2027-03-31"), ("Vorauszahlung", "money", "1250.00"), ("Quelle", "url", "https://example.org/a")], fa);
        var fb = rows.First(r => r.GetProperty("originalName").GetString() == "b.txt").GetProperty("fields").EnumerateArray().Select(f => f.GetProperty("name").GetString()).ToList();
        Assert.Equal(["Steuernummer", "Vorauszahlung"], fb);
        Console.WriteLine("BEISPIEL-JSON: " + rows.First(r => r.GetProperty("originalName").GetString() == "a.txt").GetProperty("fields").ToString());
        // Dokument ohne Werte: kein Eintrag „fields“
        var c = await Import(space, host, "c.txt", "Drittes Dokument");
        var (_, json2) = await FieldsExport(true, () => Listed(space));
        using var doc2 = System.Text.Json.JsonDocument.Parse(json2);
        Assert.False(doc2.RootElement.EnumerateArray().First(r => r.GetProperty("originalName").GetString() == "c.txt").TryGetProperty("fields", out _));
    }

    /// <summary>CSV-Datensätze (Zeilenumbrüche in Anführungszeichen bleiben im Datensatz)</summary>
    private static List<string> CsvRecords(string csv)
    {
        var list = new List<string>();
        var sb = new StringBuilder();
        var quoted = false;
        for (var i = 0; i < csv.Length; i++)
        {
            var ch = csv[i];
            if (ch == '"') quoted = !quoted;
            if (!quoted && ch == '\r' && i + 1 < csv.Length && csv[i + 1] == '\n') { list.Add(sb.ToString()); sb.Clear(); i++; continue; }
            sb.Append(ch);
        }
        if (sb.Length > 0) list.Add(sb.ToString());
        return list;
    }

    [Fact]
    public async Task Datenexport_Feldname_wie_Spalte_oder_anderes_Feld_wird_eindeutig()
    {
        var (space, host) = NewSpace();
        DmsFields.Save(space.Db, null, new DmsFields.Input("Titel", DmsFields.Text, null));
        DmsFields.Save(space.Db, null, new DmsFields.Input("Titel (Feld)", DmsFields.Text, null));
        DmsFields.Save(space.Db, null, new DmsFields.Input("tags", DmsFields.Text, null));
        DmsFields.Save(space.Db, null, new DmsFields.Input("a;b", DmsFields.Text, null));
        await Import(space, host, "a.txt", "Text");
        var (csv, _) = await FieldsExport(true, () => Listed(space));
        Assert.StartsWith("Pfad;Externer Ordner;Original;Titel;Dokumentdatum;Korrespondent;Dokumenttyp;Tags;Originalname;Importiert;Inbox;Typ;Rolle;Frühere Version;Ersetzt am;Titel (Feld);Titel (Feld) (Feld);tags (Feld);\"a;b\"\r\n", csv.TrimStart('\uFEFF'));
        var heads = CsvRecords(csv)[0].Split(';').Length;
        Assert.Equal(15 + 4 + 1, heads); // „a;b“ steht in Anführungszeichen und wird hier mitgeteilt
    }

    [Fact]
    public async Task Datenexport_geloeschtes_Feld_entfaellt_Dokumenttyp_Bindung_verliert_nichts()
    {
        var (space, host) = NewSpace();
        var steuer = DmsFields.Save(space.Db, null, new DmsFields.Input("Steuernummer", DmsFields.Text, ["gibt-es-nicht"]));
        var alt = DmsFields.Save(space.Db, null, new DmsFields.Input("Altes Feld", DmsFields.Text, null));
        var a = await Import(space, host, "a.txt", "Text");
        D.Apply(space.Db, [a.Id], new D.Change(Fields: new() { [steuer.Id] = "123", [alt.Id] = "weg" }));
        DmsFields.Delete(space.Db, alt.Id);
        var (csv, json) = await FieldsExport(true, () => Listed(space));
        Assert.DoesNotContain("Altes Feld", csv);
        Assert.DoesNotContain("weg", csv + json);
        // Das Dokument hat den gebundenen Dokumenttyp nicht: der Wert wird trotzdem ausgegeben
        Assert.Contains("Steuernummer", csv);
        Assert.Contains(";123", csv);
        Assert.Contains("\"value\": \"123\"", json);
    }

    [Fact]
    public async Task Datenexport_Schalter_aus_ergibt_die_bisherige_Ausgabe()
    {
        var (space, host) = NewSpace();
        var steuer = DmsFields.Save(space.Db, null, new DmsFields.Input("Steuernummer", DmsFields.Text, null));
        var a = await Import(space, host, "a.txt", "Text");
        D.Apply(space.Db, [a.Id], new D.Change(Fields: new() { [steuer.Id] = "123" }));
        foreach (var (csv, json) in new[] { await FieldsExport(false, () => Listed(space)) })
        {
            Assert.Equal("Pfad;Externer Ordner;Original;Titel;Dokumentdatum;Korrespondent;Dokumenttyp;Tags;Originalname;Importiert;Inbox;Typ", CsvRecords(csv)[0]);
            Assert.DoesNotContain("123", csv + json);
            Assert.DoesNotContain("\"fields\"", json);
        }
        // Auch ohne dmsfields (nur der Export eingeschaltet)
        var before = Features.InReleaseOff.ToList();
        Features.Set(before.Where(x => x != Features.DmsFieldsExport).Concat([Features.DmsFields]));
        try
        {
            var (csv, json) = await Listed(space);
            Assert.DoesNotContain("Steuernummer", csv);
            Assert.DoesNotContain("\"fields\"", json);
        }
        finally { Features.Set(before); }
    }

    [Fact]
    public async Task Datenexport_erkennt_Aenderung_nur_eines_Feldwerts_Namens_oder_der_Reihenfolge()
    {
        var (space, host) = NewSpace();
        var f1 = DmsFields.Save(space.Db, null, new DmsFields.Input("Erstes", DmsFields.Text, null));
        var f2 = DmsFields.Save(space.Db, null, new DmsFields.Input("Zweites", DmsFields.Text, null));
        var a = await Import(space, host, "a.txt", "Text");
        D.Apply(space.Db, [a.Id], new D.Change(Fields: new() { [f1.Id] = "eins", [f2.Id] = "zwei" }));
        var target = Directory.CreateTempSubdirectory("dmplain-ziel").FullName;
        var tmp = Directory.CreateTempSubdirectory("dmplain-tmp").FullName;
        var now = new DateTime(2026, 10, 31, 2, 0, 0, DateTimeKind.Utc);
        var s = DmsSettings();
        try
        {
            async Task<string> Run()
            {
                var before = Features.InReleaseOff.ToList();
                Features.Set(before.Where(x => x is not (Features.DmsFields or Features.DmsFieldsExport)));
                try
                {
                    var r = await PlainBackup.RunAsync(space.Db, s, new FolderDriver(target), PlainBackupAreas.Items(space, s, null), tmp, () => "x", null, CancellationToken.None, () => now);
                    Assert.Null(r.Error);
                    now = now.AddDays(1);
                }
                finally { Features.Set(before); }
                return File.ReadAllText(Current(target, "*.csv")) + File.ReadAllText(Current(target, "*.json"));
            }
            var v1 = await Run();
            Assert.Contains("eins", v1);
            D.Apply(space.Db, [a.Id], new D.Change(Fields: new() { [f1.Id] = "EINS" }));
            var v2 = await Run();
            Assert.Contains("EINS", v2);
            Assert.DoesNotContain("eins", v2.Replace("EINS", ""));
            DmsFields.Save(space.Db, f2.Id, new DmsFields.Input("Zweites Feld", DmsFields.Text, null));
            var v3 = await Run();
            Assert.Contains("Zweites Feld", v3);
            DmsFields.Order(space.Db, [f2.Id, f1.Id]);
            var v4 = await Run();
            Assert.True(v4.IndexOf("Zweites Feld", StringComparison.Ordinal) < v4.IndexOf("Erstes", StringComparison.Ordinal));
            Assert.StartsWith("Pfad", CsvRecords(File.ReadAllText(Current(target, "*.csv")).TrimStart('\uFEFF'))[0]);
            Assert.Contains(";Zweites Feld;Erstes", File.ReadAllText(Current(target, "*.csv")));
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            foreach (var d in new[] { target, tmp }) try { Directory.Delete(d, true); } catch (IOException) { }
        }
    }
    [Fact]
    public async Task Datenexport_Rolle_und_fruehere_Version_in_CSV_und_JSON()
    {
        var (space, host) = NewSpace();
        var role = D.Create(space.Db, D.Role, "Testament", null, null, null, null, false);
        var alt = await Import(space, host, "alt.txt", "Altes Testament");
        var neu = await Import(space, host, "neu.txt", "Neues Testament");
        await Import(space, host, "ohne.txt", "Ohne Rolle");
        D.Apply(space.Db, [alt.Id], new D.Change(Role: role.Id));
        D.Apply(space.Db, [neu.Id], new D.Change(Role: role.Id));
        var (csv, json) = await FieldsExport(true, () => Listed(space));
        var lines = CsvRecords(csv);
        var cols = (string l) => l.Split(';');
        var head = cols(lines[0]);
        var iRole = Array.IndexOf(head, "Rolle");
        Assert.Equal(12, iRole);
        Assert.Equal("Frühere Version", head[iRole + 1]);
        Assert.Equal("Ersetzt am", head[iRole + 2]);
        var altRow = cols(lines.First(l => l.Contains("alt.txt")));
        Assert.Equal("Testament", altRow[iRole]);
        Assert.Equal("ja", altRow[iRole + 1]);
        Assert.Matches(@"^\d{4}-\d\d-\d\d \d\d:\d\d$", altRow[iRole + 2]);
        var neuRow = cols(lines.First(l => l.Contains("neu.txt")));
        Assert.Equal(["Testament", "", ""], neuRow[iRole..(iRole + 3)]);
        Assert.Equal(["", "", ""], cols(lines.First(l => l.Contains("ohne.txt")))[iRole..(iRole + 3)]);
        using var doc = System.Text.Json.JsonDocument.Parse(json);
        var rows = doc.RootElement.EnumerateArray().ToDictionary(r => r.GetProperty("originalName").GetString()!);
        Assert.Equal("Testament", rows["alt.txt"].GetProperty("role").GetString());
        Assert.True(rows["alt.txt"].GetProperty("earlierVersion").GetBoolean());
        Assert.True(rows["alt.txt"].TryGetProperty("roleReplaced", out _));
        Assert.Equal("Testament", rows["neu.txt"].GetProperty("role").GetString());
        Assert.False(rows["neu.txt"].TryGetProperty("earlierVersion", out _));
        Assert.False(rows["neu.txt"].TryGetProperty("roleReplaced", out _));
        Assert.False(rows["ohne.txt"].TryGetProperty("role", out _));
        // Schalter aus: weder Rolle noch frühere Version
        var (csv0, json0) = await FieldsExport(false, () => Listed(space));
        Assert.DoesNotContain("Testament", csv0 + json0);
        Assert.DoesNotContain("earlierVersion", json0);
        Console.WriteLine("BEISPIEL-ROLLE: " + lines[0] + "\n" + string.Join(";", altRow));
    }

    [Fact]
    public async Task Datenexport_englische_Ueberschriften_bei_englischem_Export()
    {
        var (space, host) = NewSpace();
        DmsFields.Save(space.Db, null, new DmsFields.Input("Steuernummer", DmsFields.Text, null));
        await Import(space, host, "a.txt", "Text");
        string csv = "", json = "";
        async Task Read(string lang, bool on)
        {
            var s = DmsSettings();
            s.Lang = lang;
            var before = Features.InReleaseOff.ToList();
            Features.Set(before.Where(x => x is not (Features.DmsFields or Features.DmsFieldsExport)).Concat(on ? [] : [Features.DmsFieldsExport]));
            try
            {
                foreach (var item in PlainBackupAreas.Items(space, s, null).Where(x => x.Write != null))
                {
                    using var ms = new MemoryStream();
                    await item.Write!(ms);
                    var text = new UTF8Encoding(false).GetString(ms.ToArray());
                    if (item.Path.EndsWith(".csv")) csv = text; else if (!item.Path.EndsWith("/Lists.json")) json = text;
                }
            }
            finally { Features.Set(before); }
        }
        await Read("en", true);
        var lines = CsvRecords(csv.TrimStart('\uFEFF'));
        Assert.Equal("Path;External folder;Original;Title;Document date;Correspondent;Document type;Tags;Original name;Imported;Inbox;Type;Role;Earlier version;Replaced on;Steuernummer", lines[0]);
        Assert.Contains(";yes;", lines[1]); // Inbox
        Assert.DoesNotContain(";ja;", lines[1]);
        Assert.Contains("\"originalName\"", json); // JSON-Schlüssel bleiben
        // Deutscher Export bleibt deutsch, mit „ja“
        await Read("de", true);
        Assert.Contains(";ja;", CsvRecords(csv)[1]);
        // Schalter aus: auch englisch wie bisher (deutsche Überschriften)
        await Read("en", false);
        Assert.StartsWith("Pfad;Externer Ordner;", csv.TrimStart('\uFEFF'));
        Assert.Contains(";ja;", CsvRecords(csv)[1]);
        // LIESMICH nennt Rolle und eigene Felder nur bei eingeschaltetem Schalter
        var before2 = Features.InReleaseOff.ToList();
        try
        {
            var st = DmsSettings(); st.Lang = "en";
            Features.Set(before2.Where(x => x is not (Features.DmsFields or Features.DmsFieldsExport)));
            Assert.Contains("including role and custom fields", PlainBackupReadMe.Text(space, st, DateTime.UtcNow));
            Features.Set(before2.Where(x => x is not (Features.DmsFields or Features.DmsFieldsExport)).Concat([Features.DmsFieldsExport]));
            Assert.DoesNotContain("custom fields", PlainBackupReadMe.Text(space, st, DateTime.UtcNow));
            st.Lang = "de";
            Features.Set(before2.Where(x => x is not (Features.DmsFields or Features.DmsFieldsExport)));
            Assert.Contains("Tags, Rolle, eigene Felder je Dokument", PlainBackupReadMe.Text(space, st, DateTime.UtcNow));
        }
        finally { Features.Set(before2); }
    }
    // [/feature:dmsfieldsexport]
}
