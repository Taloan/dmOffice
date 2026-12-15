using System.Text;
using DmOffice.Core;
using DmOffice.Dms;
using D = DmOffice.Dms.Dms;

namespace DmOffice.Tests;

/// <summary>Neu einordnen (dmsreclass): Regeln erneut anwenden auf „Unbekannt“ bzw. einen Sammeleintrag, Zuordnungen von Hand bleiben, eine Kennung je Aktion.</summary>
public class DmsReclassTests
{
    private static (UserSpace Space, DmsHost Host) NewSpace()
    {
        var dir = Directory.CreateTempSubdirectory("dmreclass");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        var host = new DmsHost(new ServerConfig(new DataPaths(Path.Combine(dir.FullName, "data"))));
        DmsHost.Current = host;
        return (new UserSpace(new UserRecord { Login = "t", Id = "u" + Guid.NewGuid().ToString("N")[..6] }, db), host);
    }

    private static async Task<DmsDoc> Import(UserSpace space, DmsHost host, string name, string text)
    {
        var r = await DmsImport.ImportAsync(space, new MemoryStream(Encoding.UTF8.GetBytes(text)), name, "text/plain", new DmsImport.Info("upload"), default);
        await DmsImport.ProcessQueueAsync(space, host, 100, default);
        return D.Get(space.Db, r.Id);
    }

    [Fact]
    public async Task Regeln_erneut_anwenden_setzt_nur_leere_Felder_und_Sammeleintraege()
    {
        var (space, host) = NewSpace();
        var a = await Import(space, host, "a.txt", "Stadtwerke Rechnung Strom");
        var b = await Import(space, host, "b.txt", "Stadtwerke Abschlag");
        var c = await Import(space, host, "c.txt", "Stadtwerke Brief");
        var d = await Import(space, host, "d.txt", "Stadtwerke Mahnung");
        var none = await Import(space, host, "e.txt", "Ganz anderer Inhalt");
        // Bestätigt (aus der Inbox, sonst ordnet jede Änderung die übrigen neu ein); Regel erst danach: a, b und none ohne Korrespondent,
        // c von Hand bei der Bank, d beim Sammeleintrag „Unbekannt“
        DmsApi.Change(space, [a.Id, b.Id, c.Id, d.Id, none.Id], new DmsApi.DocBody(null, null, null, null, null, null, null, true));
        var sw = D.Create(space.Db, D.Correspondent, "Stadtwerke", null, null, D.Any, "Stadtwerke", false);
        var bank = D.Create(space.Db, D.Correspondent, "Bank", null, null, D.None, null, false);
        var unknown = D.Create(space.Db, D.Correspondent, "Unbekannt", null, null, D.None, null, false);
        DmsApi.Change(space, [c.Id], new DmsApi.DocBody(null, null, bank.Id, null, null, null, null, null));
        DmsApi.Change(space, [d.Id], new DmsApi.DocBody(null, null, unknown.Id, null, null, null, null, null));

        var r = DmsReclass.ApplyRules(space, space.Db, D.Correspondent, null, null);
        Assert.Equal(3, r.Checked);
        Assert.Equal(2, r.Changed);
        Assert.Equal(1, r.Left);
        Assert.Equal(sw.Id, D.Get(space.Db, a.Id).Correspondent);
        Assert.Equal(sw.Id, D.Get(space.Db, b.Id).Correspondent);
        Assert.Equal(bank.Id, D.Get(space.Db, c.Id).Correspondent);
        Assert.Equal(unknown.Id, D.Get(space.Db, d.Id).Correspondent);
        Assert.Null(D.Get(space.Db, none.Id).Correspondent);

        // Eine Kennung für die ganze Aktion: beide Versionen mit dem Stand davor
        var versions = DmsHistory.OfChange(space.Db, r.Change!);
        Assert.Equal([a.Id, b.Id], versions.Select(v => v.Doc).Order());
        Assert.All(versions, v => Assert.Null(v.Before.Correspondent));

        // Sammeleintrag: nur die Dokumente mit „Unbekannt“
        var u = DmsReclass.ApplyRules(space, space.Db, D.Correspondent, unknown.Id, null);
        Assert.Equal(1, u.Checked);
        Assert.Equal(sw.Id, D.Get(space.Db, d.Id).Correspondent);

        // Markierte: von Hand Zugeordnete zählen nicht
        var m = DmsReclass.ApplyRules(space, space.Db, D.Correspondent, null, [c.Id, none.Id]);
        Assert.Equal(1, m.Checked);
        Assert.Equal(0, m.Changed);
        Assert.Null(m.Change);
    }

    [Fact]
    public async Task Sammel_Tag_faellt_weg_sobald_ein_Tag_passt()
    {
        var (space, host) = NewSpace();
        var collect = D.Create(space.Db, D.Tag, "Unsortiert", null, null, D.None, null, false);
        var doc = await Import(space, host, "s.txt", "Zählerstand Strom");
        var other = await Import(space, host, "t.txt", "Nichts Passendes");
        DmsApi.Change(space, [doc.Id, other.Id], new DmsApi.DocBody(null, null, null, null, null, [collect.Id], null, true));
        var strom = D.Create(space.Db, D.Tag, "Strom", null, null, D.Any, "Strom", false);

        var r = DmsReclass.ApplyRules(space, space.Db, D.Tag, collect.Id, null);
        Assert.Equal(2, r.Checked);
        Assert.Equal(1, r.Changed);
        Assert.Equal([strom.Id], D.Get(space.Db, doc.Id).Tags.Select(t => t.Id));
        Assert.Equal([collect.Id], D.Get(space.Db, other.Id).Tags.Select(t => t.Id));
    }

    [Fact]
    public void Mehrere_Versionen_eines_Dokuments_unter_einer_Kennung_werden_eine()
    {
        var (space, _) = NewSpace();
        var db = space.Db;
        db.Exec(DmsHistory.Schema);
        db.Exec("INSERT INTO dms_history(doc, at, before, after, change) VALUES(7, 1, 'b1', 'a1', 'x'), (7, 2, 'a1', 'a2', 'x'), (8, 3, 'c1', 'c2', 'x')");
        DmsReclass.Squash(db, "x");
        var rows = db.Query("SELECT doc, before, after FROM dms_history WHERE change = 'x' ORDER BY id", r => (r.GetInt64(0), r.GetString(1), r.GetString(2)));
        Assert.Equal([(7L, "b1", "a2"), (8L, "c1", "c2")], rows);
    }
}
