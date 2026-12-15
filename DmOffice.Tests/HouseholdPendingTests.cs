using DmOffice.Core;
using DmOffice.Household;
using DmOffice.Plugins;

namespace DmOffice.Tests;

/// <summary>Belege zum Prüfen (Kennung household): Mailtext lesen und die Liste der eingereihten Belege.</summary>
public class HouseholdPendingTests : IDisposable
{
    private readonly DirectoryInfo _dir = Directory.CreateTempSubdirectory("dmhhp");
    private readonly HouseholdStore _store;

    public HouseholdPendingTests()
    {
        var paths = new DataPaths(_dir.FullName);
        _store = new HouseholdStore(new ServerDataStore(paths, new Vault(paths, null)));
    }

    public void Dispose()
    {
        try { _dir.Delete(true); } catch { /* Testordner */ }
    }

    private HhHousehold Home()
    {
        var h = _store.Create("anna", "Test");
        _store.Invite(h, "anna", "ben");
        _store.Accept(h.Id, "ben");
        return _store.Get(h.Id)!;
    }

    [Fact]
    public void Praepariertes_Mail_HTML_rechnet_nicht_endlos()
    {
        var sw = System.Diagnostics.Stopwatch.StartNew();
        Assert.Null(ReceiptDocs.FromMailText(string.Concat(Enumerable.Repeat("<script <a ", 200_000)), null));
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(20), $"dauerte {sw.Elapsed}");
    }

    [Fact]
    public void HtmlText_macht_aus_Tabellenzeilen_Textzeilen()
    {
        var text = ReceiptDocs.HtmlText("<style>td{color:red}</style><table><tr><td>Milch</td><td>1,19&nbsp;A</td></tr><tr><td>Brot</td><td>2,49 A</td></tr></table><p>Danke</p>");
        var lines = text.Split('\n');
        Assert.Equal("Milch 1,19 A", lines[0]);
        Assert.Equal("Brot 2,49 A", lines[1]);
        Assert.Equal("Danke", lines[2]);
        Assert.DoesNotContain("color", text);
    }

    [Fact]
    public void TextLines_stellt_Betraege_rechtsbuendig_in_eine_Spalte()
    {
        var lines = ReceiptDocs.TextLines("Milch 1,19 A\nVollkornbrot geschnitten 2,49 A\nVielen Dank");
        Assert.Equal(3, lines.Count);
        Assert.Equal(lines[0].Words[^1].Right, lines[1].Words[^1].Right);
        Assert.Equal("1,19", lines[0].Words[^2].Text);
        // Zeile ohne Betrag bleibt links
        Assert.Equal(0, lines[2].Words[0].Left);
    }

    [Fact]
    public void FromMailText_liest_eBon_mit_Summe()
    {
        var html = "<p>REWE Markt GmbH</p><p>Datum: 14.11.2026</p><table>"
            + "<tr><td>Milch</td><td>1,19 A</td></tr>"
            + "<tr><td>Brot</td><td>2,49 A</td></tr>"
            + "<tr><td>SUMME EUR</td><td>3,68</td></tr></table>";
        var r = ReceiptDocs.FromMailText(html, null);
        Assert.NotNull(r);
        Assert.Equal(368, r!.Total);
        Assert.Equal("mail", r.Source);
    }

    [Fact]
    public void FromMailText_ohne_Betrag_ist_null()
    {
        Assert.Null(ReceiptDocs.FromMailText(null, "Hallo,\nanbei die Unterlagen.\nViele Grüße"));
    }

    [Fact]
    public void AddPending_reiht_dieselbe_Herkunft_nur_einmal_ein()
    {
        var h = Home();
        var a = _store.AddPending(h.Id, "anna", "Receipts/2026/a.jpg", 1, "a.jpg", "mail:x|0");
        Assert.NotNull(a);
        Assert.Equal(HouseholdStore.Queued, a!.State);
        Assert.Null(_store.AddPending(h.Id, "anna", "Receipts/2026/a.jpg", 1, "a.jpg", "mail:x|0"));
        // Andere Person: eigene Liste
        Assert.NotNull(_store.AddPending(h.Id, "ben", "Receipts/2026/a.jpg", 2, "a.jpg", "mail:x|0"));
        Assert.Single(_store.Pending(h.Id, "anna"));
    }

    [Fact]
    public void NextPending_liest_der_Reihe_nach_und_meldet_Ergebnis_oder_Fehler()
    {
        var h = Home();
        var a = _store.AddPending(h.Id, "anna", "a.jpg", null, "a.jpg", "upload:a")!;
        var b = _store.AddPending(h.Id, "anna", "b.jpg", null, "b.jpg", "upload:b")!;
        var first = _store.NextPending()!;
        Assert.Equal(a.Id, first.Id);
        Assert.Equal(HouseholdStore.Reading, _store.PendingItem(h.Id, "anna", a.Id).State);
        _store.PendingDone(a.Id, "{}", null);
        Assert.Equal(HouseholdStore.Ready, _store.PendingItem(h.Id, "anna", a.Id).State);
        Assert.Equal(b.Id, _store.NextPending()!.Id);
        _store.PendingDone(b.Id, null, "Der Beleg ließ sich nicht lesen.");
        var failed = _store.PendingItem(h.Id, "anna", b.Id);
        Assert.Equal(HouseholdStore.Failed, failed.State);
        Assert.Null(_store.NextPending());
        _store.RetryPending(h.Id, "anna", b.Id);
        Assert.Equal(HouseholdStore.Queued, _store.PendingItem(h.Id, "anna", b.Id).State);
    }

    [Fact]
    public void RequeuePending_reiht_halb_Gelesenes_nach_Neustart_neu_ein()
    {
        var h = Home();
        var a = _store.AddPending(h.Id, "anna", "a.jpg", null, "a.jpg", "upload:a")!;
        _store.NextPending();
        Assert.Equal(1, _store.RequeuePending());
        Assert.Equal(HouseholdStore.Queued, _store.PendingItem(h.Id, "anna", a.Id).State);
    }

    [Fact]
    public void Austritt_und_Entfernen_raeumen_die_Liste()
    {
        var h = Home();
        var a = _store.AddPending(h.Id, "anna", "a.jpg", null, "a.jpg", "upload:a")!;
        _store.AddPending(h.Id, "ben", "b.jpg", null, "b.jpg", "upload:b");
        _store.RemovePending(h.Id, "anna", a.Id);
        Assert.Empty(_store.Pending(h.Id, "anna"));
        Assert.Throws<KeyNotFoundException>(() => _store.PendingItem(h.Id, "anna", a.Id));
        _store.Remove(h.Id, "ben");
        Assert.Empty(_store.Pending(h.Id, "ben"));
    }
}
