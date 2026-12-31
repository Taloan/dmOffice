// [feature:exportfull]
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Pim;
using DmOffice.Storage;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>Datenexport vollständig (Kennung exportfull): Angaben zu Dateien und Fotos, Sammlungen, Notizordner, Chat und Einstellungen mit Inhalt.</summary>
[Collection("server")] // Schalter gelten prozessweit
public class PlainBackupFullTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public PlainBackupFullTests(ChatFixture fx) => _fx = fx;

    private static readonly string[] Switches =
        [Features.ExportMore, Features.ExportFull, Features.Tasks, Features.Gallery, Features.Notes, Features.Dms];

    private static async Task With(Func<Task> run)
    {
        var before = Features.InReleaseOff.ToList();
        Features.Set(before.Where(x => !Switches.Contains(x)));
        try { await run(); }
        finally { Features.Set(before); }
    }

    private IServiceProvider Services => _fx.Factory.Services;

    private async Task<Dictionary<string, string>> Export(string who, params string[] areas)
    {
        var space = _fx.Space(who);
        var target = Directory.CreateTempSubdirectory("dmplain-voll").FullName;
        var tmp = Directory.CreateTempSubdirectory("dmplain-voll-tmp").FullName;
        try
        {
            var s = new PlainBackupSettings { Enabled = true, Target = PlainBackup.WebDav, Url = "https://" + Guid.NewGuid().ToString("N") + ".example/", Areas = [.. areas] };
            var now = new DateTime(2026, 12, 21, 2, 0, 0, DateTimeKind.Utc);
            var result = await PlainBackup.RunAsync(space.Db, s, new FolderDriver(target), PlainBackupAreas.Items(space, s, Services), tmp,
                () => PlainBackupReadMe.Text(space, s, now, Services), null, CancellationToken.None, () => now);
            Assert.Null(result.Error);
            return Directory.GetFiles(target, "*", SearchOption.AllDirectories)
                .ToDictionary(f => Path.GetRelativePath(target, f).Replace('\\', '/'), f => File.ReadAllText(f));
        }
        finally
        {
            foreach (var d in new[] { target, tmp }) try { Directory.Delete(d, true); } catch (IOException) { }
        }
    }

    [Fact]
    public Task Dateien_mit_Tags_Kategorien_und_Favoriten() => With(async () =>
    {
        var db = _fx.Space("anna").Db;
        var path = await FileStore.PutNewAsync(db, "strand.jpg", new MemoryStream([1, 2, 3]), "image/jpeg", default);
        var f = FileStore.Get(db, path)!;
        FileCategories.Ensure(db);
        var cat = FileCategories.Create(db, "Reisen", null, "#336699");
        db.Exec("INSERT INTO file_tags(fileid, tag) VALUES($f, 'sommer')", ("$f", f.FileId));
        db.Exec("INSERT INTO file_cat_items(fileid, cat, auto, added) VALUES($f, $c, 0, 1)", ("$f", f.FileId), ("$c", cat.Id));
        FileStore.Favorite(db, f.FileId, true);

        var files = await Export("anna", PlainBackup.Files);
        var meta = JsonDocument.Parse(files["Metadata/Files.json"]).RootElement;
        Assert.Equal("Dateien/strand.jpg", meta.GetProperty("favorites")[0].GetString());
        Assert.Equal("sommer", meta.GetProperty("tags")[0].GetProperty("tags")[0].GetString());
        Assert.Equal("Reisen", meta.GetProperty("categories")[0].GetProperty("name").GetString());
        Assert.Equal("Dateien/strand.jpg", meta.GetProperty("categoryAssignments")[0].GetProperty("path").GetString());
    });


    [Fact]
    public Task Fotos_mit_Sternen_Favorit_und_Bearbeitung() => With(async () =>
    {
        var db = _fx.Space("anna").Db;
        var path = await FileStore.PutNewAsync(db, "berg.jpg", new MemoryStream([1, 2, 3]), "image/jpeg", default);
        var f = FileStore.Get(db, path)!;
        DmOffice.Gallery.PhotoMarks.Ensure(db);
        db.Exec("INSERT OR REPLACE INTO photo_marks(key, rating, title, keywords, pick, label) VALUES($k, 4, 'Gipfel', 'berg, schnee', 1, 'Red')", ("$k", "f:" + f.FileId));
        PhotoEdits.Ensure(db);
        db.Exec("INSERT OR REPLACE INTO photo_edits(key, edit, modified) VALUES($k, '{\"rotate\":90}', 1)", ("$k", "f:" + f.FileId));
        FileStore.Favorite(db, f.FileId, true);

        var files = await Export("anna", PlainBackup.Gallery, PlainBackup.Files);
        var photo = JsonDocument.Parse(files["Galerie/Photos.json"]).RootElement.EnumerateArray().First(p => p.GetProperty("path").GetString() == "Dateien/berg.jpg");
        Assert.Equal(4, photo.GetProperty("rating").GetInt32());
        Assert.Equal("Gipfel", photo.GetProperty("title").GetString());
        Assert.Equal("Red", photo.GetProperty("label").GetString());
        Assert.True(photo.GetProperty("favorite").GetBoolean());
        Assert.Equal(90, photo.GetProperty("edit").GetProperty("rotate").GetInt32());
    });

    [Fact]
    public Task Kalender_mit_gewaehlter_Art_und_Erinnerungen() => With(async () =>
    {
        // Die Art steht als einfacher Text in der Datenbank, nicht als JSON; sie darf den Bereich nicht vom Export ausschließen
        var db = _fx.Space("ben").Db;
        foreach (var (uri, name, kind) in new[] { ("art-normal", "Arbeit", CalendarKinds.Normal), ("art-meal", "Essen", CalendarKinds.Meal) })
        {
            var c = PimStore.CreateCollection(db, PimStore.Calendar, uri, name, "#00aa55", "VEVENT");
            CalendarKinds.Set(db, c.Id, kind);
            db.Set("pim.calremind." + c.Id, "[15]");
            PimStore.Put(db, c, uri + ".ics", "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:test\r\nBEGIN:VEVENT\r\nUID:" + uri + "\r\nDTSTAMP:20261221T080000Z\r\nDTSTART:20261222T080000Z\r\nDTEND:20261222T090000Z\r\nSUMMARY:Termin\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
        }

        var files = await Export("ben", PlainBackup.Calendar);
        var list = JsonDocument.Parse(files["Kalender/Calendars.json"]).RootElement.EnumerateArray().ToDictionary(l => l.GetProperty("name").GetString()!);
        Assert.Equal("normal", list["Arbeit"].GetProperty("kind").GetString());
        Assert.Equal("meal", list["Essen"].GetProperty("kind").GetString());
        Assert.Equal(15, list["Essen"].GetProperty("reminders")[0].GetInt32());
        Assert.Contains(files, f => f.Key.EndsWith(".ics", StringComparison.Ordinal) && f.Value.Contains("SUMMARY:Termin"));
    });

    [Fact]
    public Task Aufgabenlisten_mit_Farbe_Art_und_Board() => With(async () =>
    {
        var db = _fx.Space("ben").Db;
        var c = PimStore.CreateCollection(db, PimStore.Calendar, "einkauf-voll", "Einkauf", "#00aa55", "VTODO");
        db.Set("pim.list." + c.Id, "{\"type\":\"shop\"}");
        db.Set("pim.board." + c.Id, "{\"columns\":[{\"name\":\"Offen\"}]}");

        var files = await Export("ben", PlainBackup.Tasks);
        var list = JsonDocument.Parse(files["Aufgaben/Lists.json"]).RootElement.EnumerateArray().First(l => l.GetProperty("name").GetString() == "Einkauf");
        Assert.Equal("#00aa55", list.GetProperty("color").GetString());
        Assert.Equal("shop", list.GetProperty("list").GetProperty("type").GetString());
        Assert.Equal("Offen", list.GetProperty("board").GetProperty("columns")[0].GetProperty("name").GetString());
        await Task.CompletedTask;
    });

    [Fact]
    public Task Notizordner_auch_leer_und_Farbe_der_Notiz() => With(async () =>
    {
        var notes = DmOffice.Notes.NotesDb.Of(_fx.Space("cleo"));
        notes.CreateFolder("Rezepte-leer", null);
        var folder = notes.CreateFolder("Garten", null);
        var id = notes.CreateNote(folder);
        notes.SaveNote(id, "<p>Tomaten</p>", "Tomaten");

        var files = await Export("cleo", PlainBackup.Notes);
        Assert.Contains("Rezepte-leer", files["Notizen/Folders.json"]);
        Assert.Contains(files, f => f.Key.StartsWith("Notizen/Garten/") && f.Value.Contains("color: #"));
        await Task.CompletedTask;
    });

    [Fact]
    public Task Chat_Verlauf_je_Unterhaltung_nur_eigene() => With(async () =>
    {
        var chat = Services.GetRequiredService<DmOffice.Chat.ChatStore>();
        var room = chat.OpenDirect(_fx.Id("anna"), _fx.Id("dora"));
        chat.Post(_fx.Id("anna"), room, "Hallo Dora, Kaffee?");

        var anna = await Export("anna", PlainBackup.Chat);
        Assert.Contains(anna, f => f.Key.StartsWith("Chat/") && f.Value.Contains("Hallo Dora, Kaffee?"));
        var dora = await Export("dora", PlainBackup.Chat);
        Assert.Contains(dora, f => f.Key.StartsWith("Chat/") && f.Value.Contains("Hallo Dora, Kaffee?"));
        Assert.DoesNotContain((await Export("ben", PlainBackup.Chat)).Values, v => v.Contains("Kaffee"));
    });

    [Fact]
    public Task Chat_mit_Pukki_heisst_Pukki() => With(async () =>
    {
        var chat = Services.GetRequiredService<DmOffice.Chat.ChatStore>();
        var room = chat.OpenDirect(DmOffice.Chat.Pukki.Id, _fx.Id("dora"));
        chat.Post(DmOffice.Chat.Pukki.Id, room, "Der Timer ist abgelaufen.");

        var text = (await Export("dora", PlainBackup.Chat))["Chat/Pukki.md"];
        Assert.Contains("title: \"Pukki\"", text);
        Assert.Contains("**Pukki** (", text);
        Assert.DoesNotContain("\"?\"", text);
    });

    [Fact]
    public Task Signaturen_und_Textbausteine() => With(async () =>
    {
        var db = _fx.Space("dora").Db;
        db.Set("mail.signatures", "[{\"id\":\"s1\",\"name\":\"Privat\",\"html\":\"<p>Gruß Dora</p>\",\"accounts\":[]}]");
        db.Set("mail.snippets", "[{\"id\":\"b1\",\"name\":\"Danke\",\"html\":\"<p>Vielen Dank</p>\"}]");

        var files = await Export("dora", PlainBackup.Prefs);
        Assert.Contains("Privat", files["Settings/MailSignatures.json"]);
        Assert.Contains("Danke", files["Settings/MailSnippets.json"]);
        await Task.CompletedTask;
    });

    [Fact]
    public Task Ohne_Schalter_keine_neuen_Bereiche_und_ReadMe_nennt_sie() => With(async () =>
    {
        var space = _fx.Space("anna");
        Assert.Contains(PlainBackup.Chat, PlainBackupAreas.Available(space, Services));
        var s = new PlainBackupSettings { Areas = [PlainBackup.Chat, PlainBackup.Prefs, PlainBackup.Files] };
        var text = PlainBackupReadMe.Text(space, s, DateTime.UtcNow, Services);
        Assert.Contains("Chat/*.md", text);
        Assert.Contains("Metadata/Files.json", text);
        Assert.DoesNotContain("dmOffice, Chat, Passwörter", text);

        Features.Set(Features.InReleaseOff.Append(Features.ExportFull));
        Assert.DoesNotContain(PlainBackup.Chat, PlainBackupAreas.Available(space, Services));
        Assert.DoesNotContain(PlainBackup.Prefs, PlainBackupAreas.Available(space, Services));
        await Task.CompletedTask;
    });
}
// [/feature:exportfull]
