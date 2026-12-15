using System.Reflection;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Household;
using DmOffice.Plugins;

namespace DmOffice.Tests;

/// <summary>Inventar im Haushalt (Kennung hhitems): Gegenstände und Exemplare, Orte, Verlauf, Privates, Dateien, Übernahme aus Buchungen.</summary>
public class HouseholdInventoryTests : IDisposable
{
    private readonly DirectoryInfo _dir = Directory.CreateTempSubdirectory("dminv");
    private readonly HouseholdStore _store;

    public HouseholdInventoryTests()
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

    private static HhParty M(string user) => new(HhParty.Member, user);
    private HhInventoryItem Add(HhHousehold h, string name, string user = "anna", Action<HhInventoryUnit>? set = null, int count = 1, Action<HhInventoryItem>? item = null)
    {
        var i = new HhInventoryItem { Name = name };
        item?.Invoke(i);
        var u = new HhInventoryUnit();
        set?.Invoke(u);
        return _store.CreateInventoryItem(h, i, u, count, user);
    }
    private HhInventoryUnit Unit(HhHousehold h, HhInventoryItem i, string user = "anna") => _store.InventoryUnits(h.Id, i.Id, user)[0];
    private List<string> Names(HhHousehold h, string user, HhInventoryFilter? f = null) => _store.Inventory(h.Id, user, f ?? new()).Select(r => r.Item.Name).ToList();
    private UserDb Files(string user) => new(Path.Combine(_dir.FullName, user + ".db"), new byte[32], user);
    private static async Task Put(UserDb db, string path, string content) =>
        await FileStore.PutNewAsync(db, path, new MemoryStream(System.Text.Encoding.UTF8.GetBytes(content)), "image/png", default);

    [Fact]
    public void Anlegen_mit_Verlauf_Status_und_Filtern()
    {
        var h = Home();
        var room = _store.SavePlace(h.Id, 0, "Büro", null, "anna");
        var item = Add(h, "Kamera", set: u => { u.Bought = "2025-03-04"; u.Price = 89900; u.Value = 99900; u.Serial = "SN-77"; },
            item: i => i.Category = "electronics");
        var unit = Unit(h, item);
        Assert.Equal(("use", "anna"), (unit.Status, item.Author));
        var acquired = Assert.Single(_store.InventoryEvents(h.Id, item.Id, "ben"));
        Assert.Equal(("acquired", "2025-03-04", unit.Id), (acquired.Kind, acquired.Date, acquired.Unit));

        unit.Place = room.Id;
        unit.Status = "gone";
        Assert.Throws<ArgumentException>(() => _store.SaveUnit(h, unit, "ben"));            // ohne Grund
        unit.Reason = "sold";
        unit.StatusDate = "2026-02-01";
        unit.Proceeds = 40000;
        unit = _store.SaveUnit(h, unit, "ben");
        Assert.Equal(("2026-02-01", 40000L), (unit.StatusDate, unit.Proceeds!.Value));
        var events = _store.InventoryEvents(h.Id, item.Id, "anna");
        Assert.Equal(3, events.Count);
        Assert.Equal("Büro", events.Single(e => e.Kind == "place").Data.To);
        Assert.Equal("sold", events.Single(e => e.Kind == "status").Data.Reason);

        Assert.Empty(Names(h, "anna"));                                                      // Ausgeschiedene ausgeblendet
        Assert.Equal(["Kamera"], Names(h, "anna", new(Status: "gone")));
        Assert.Equal(["Kamera"], Names(h, "anna", new(Status: "archive")));
        Assert.True(Assert.Single(_store.Inventory(h.Id, "anna", new(Status: "all"))).Archived);
        Assert.Equal(["Kamera"], Names(h, "anna", new(Q: "sn-77", Status: "all", Category: "electronics", Owner: "household")));
        Assert.Empty(Names(h, "anna", new(Status: "all", Owner: "m:ben")));
        Assert.Throws<ArgumentException>(() => Add(h, " "));
        Assert.Throws<ArgumentException>(() => Add(h, "x", set: u => u.Price = -1));
        Assert.Throws<ArgumentException>(() => Add(h, "x", set: u => u.Bought = "morgen"));
        Assert.Throws<ArgumentException>(() => Add(h, "x", set: u => u.Owner = M("cleo")));
        Assert.Throws<ArgumentException>(() => Add(h, "x", count: 0));
        Assert.Throws<ArgumentException>(() => Add(h, "x", count: 201));
        Assert.Equal(["Kamera"], Names(h, "anna", new(Status: "all")));                       // nichts Halbes angelegt
    }

    [Fact]
    public void Mehrere_Exemplare_eines_Gegenstands()
    {
        var h = Home();
        var living = _store.SavePlace(h.Id, 0, "Wohnzimmer", null, "anna");
        var kids = _store.SavePlace(h.Id, 0, "Kinderzimmer", null, "anna");
        var tv = Add(h, "Fernseher", set: u => { u.Price = 40000; u.Serial = "wird nicht mehrfach vergeben"; u.Place = living.Id; }, count: 3);
        var units = _store.InventoryUnits(h.Id, tv.Id, "anna");
        Assert.Equal(3, units.Count);
        Assert.All(units, u => Assert.Equal("", u.Serial));
        units[2].Place = kids.Id;
        _store.SaveUnit(h, units[2], "anna");

        var row = Assert.Single(_store.Inventory(h.Id, "anna", new()));
        Assert.Equal((3, false), (row.Units.Count, row.Archived));
        // Ort wirkt auf Exemplare
        Assert.Equal(units[2].Id, Assert.Single(Assert.Single(_store.Inventory(h.Id, "anna", new(Place: kids.Id))).Units).Id);

        _store.DeleteUnit(h.Id, units[0].Id, "ben");
        _store.DeleteUnit(h.Id, units[1].Id, "ben");
        Assert.Single(_store.InventoryUnits(h.Id, tv.Id, "anna"));
        _store.DeleteUnit(h.Id, units[2].Id, "ben");                                          // ohne Exemplar kein Gegenstand
        Assert.Throws<KeyNotFoundException>(() => _store.InventoryItem(h.Id, tv.Id, "anna"));
    }

    [Fact]
    public async Task Wieder_anschaffen_ist_ein_neues_Exemplar_das_alte_bleibt()
    {
        var h = Home();
        var anna = Files("anna");
        await Put(anna, "rechnung.png", "Rechnung 2022");
        var shelf = _store.SavePlace(h.Id, 0, "Regal", null, "anna");
        var lens = Add(h, "Objektiv 70-200", set: u =>
        {
            u.Serial = "A-1"; u.Bought = "2022-05-01"; u.Price = 150000; u.Merchant = "Fotoladen"; u.Warranty = "2024-05-01";
            u.Condition = "new"; u.Place = shelf.Id; u.Owner = M("anna");
        });
        var old = Unit(h, lens);
        _store.LinkFile(h.Id, lens.Id, old.Id, "invoice", "anna", anna, "rechnung.png");
        old.Status = "gone"; old.Reason = "sold"; old.StatusDate = "2024-06-01"; old.Proceeds = 90000;
        old = _store.SaveUnit(h, old, "anna");
        Assert.Equal(["Objektiv 70-200"], Names(h, "anna", new(Status: "archive")));

        var again = old.Again();
        Assert.Equal((old.Owner, old.Private, old.Place), (again.Owner, again.Private, again.Place));
        again.Serial = "B-2"; again.Bought = "2026-03-01"; again.Price = 120000;
        var added = Assert.Single(_store.AddUnits(h, lens.Id, again, 1, "anna"));

        var units = _store.InventoryUnits(h.Id, lens.Id, "anna");
        Assert.Equal(2, units.Count);
        var kept = units.Single(u => u.Id == old.Id);
        Assert.Equal(("A-1", "2022-05-01", 150000L, "Fotoladen", "gone", "2024-06-01", 90000L),
            (kept.Serial, kept.Bought, kept.Price!.Value, kept.Merchant, kept.Status, kept.StatusDate, kept.Proceeds!.Value));
        Assert.Equal(old.Modified, kept.Modified);
        Assert.Equal(("B-2", "use", (string?)null, (long?)null, ""), (added.Serial, added.Status, added.Warranty, added.Proceeds, added.Merchant));
        Assert.Equal(old.Id, Assert.Single(_store.InventoryLinks(h.Id, lens.Id, "anna")).Unit);
        var events = _store.InventoryEvents(h.Id, lens.Id, "anna");
        Assert.Equal(2, events.Count(e => e.Unit == old.Id));
        Assert.Equal("acquired", Assert.Single(events, e => e.Unit == added.Id).Kind);

        // Ein Eintrag, nicht mehr im Archiv; das ausgeschiedene Stück zählt nicht
        Assert.Equal(["Objektiv 70-200"], Names(h, "anna", new(Status: "all")));
        Assert.Empty(Names(h, "anna", new(Status: "archive")));
        Assert.Equal(added.Id, Assert.Single(Assert.Single(_store.Inventory(h.Id, "anna", new())).Units).Id);
    }

    [Fact]
    public async Task Private_Exemplare_sieht_nur_der_Eigentuemer()
    {
        var h = Home();
        var anna = Files("anna");
        await Put(anna, "ring.png", "Ring");
        var vault = _store.SavePlace(h.Id, 0, "Safe", null, "anna");
        var ring = Add(h, "Ring Gold", set: u => { u.Owner = M("anna"); u.Private = true; u.Price = 50000; u.Serial = "G-9"; },
            item: i => { i.Category = "valuables"; i.Properties = [new("Karat", "750er")]; });
        var mixed = Add(h, "Kopfhörer", set: u => u.Price = 100);
        var hidden = Assert.Single(_store.AddUnits(h, mixed.Id, new() { Owner = M("anna"), Private = true, Price = 900, Serial = "P-1", Place = vault.Id }, 1, "anna"));
        _store.LinkFile(h.Id, mixed.Id, hidden.Id, "invoice", "anna", anna, "ring.png");
        var box = Add(h, "Etui", set: u => u.Parent = Unit(h, ring).Id);

        Assert.Equal(["Etui", "Kopfhörer", "Ring Gold"], Names(h, "anna"));
        Assert.Equal(["Etui", "Kopfhörer"], Names(h, "ben", new(Status: "all")));
        foreach (var q in new[] { "Ring", "G-9", "750er", "P-1", "Safe" }) Assert.Empty(Names(h, "ben", new(Q: q, Status: "all")));
        Assert.Equal(["Ring Gold"], Names(h, "anna", new(Q: "750er")));
        Assert.Empty(_store.Suggest(h.Id, "ben", "Ring Gold"));
        Assert.Single(_store.Suggest(h.Id, "anna", "Ring Gold"));
        Assert.DoesNotContain(_store.PropertyNames(h.Id, "ben"), p => p.Name == "Karat");
        Assert.Contains(("valuables", "Karat"), _store.PropertyNames(h.Id, "anna"));

        // Gemischt: nur das offene Exemplar samt dessen Verlauf und Dateien
        Assert.Equal(100, Assert.Single(Assert.Single(_store.Inventory(h.Id, "ben", new(Q: "Kopf"))).Units).Price);
        Assert.Empty(_store.InventoryLinks(h.Id, mixed.Id, "ben"));
        Assert.DoesNotContain(_store.InventoryEvents(h.Id, mixed.Id, "ben"), e => e.Unit == hidden.Id);
        Assert.Single(_store.InventoryLinks(h.Id, mixed.Id, "anna"));
        Assert.Throws<KeyNotFoundException>(() => _store.InventoryUnit(h.Id, hidden.Id, "ben"));
        Assert.Throws<KeyNotFoundException>(() => _store.DeleteUnit(h.Id, hidden.Id, "ben"));
        Assert.Throws<KeyNotFoundException>(() => _store.LinkFile(h.Id, mixed.Id, hidden.Id, "photo", "ben", Files("ben"), "x.png"));
        var theirs = new HhInventoryUnit { Id = hidden.Id };
        Assert.Throws<KeyNotFoundException>(() => _store.SaveInventoryItem(h, new() { Id = mixed.Id, Name = "x" }, "ben", theirs));
        Assert.Equal("Kopfhörer", _store.InventoryItem(h.Id, mixed.Id, "ben").Name);          // beides oder nichts

        Assert.Throws<KeyNotFoundException>(() => _store.InventoryItem(h.Id, ring.Id, "ben"));
        Assert.Throws<KeyNotFoundException>(() => _store.InventoryEvents(h.Id, ring.Id, "ben"));
        Assert.Throws<KeyNotFoundException>(() => _store.AddUnits(h, ring.Id, new(), 1, "ben"));
        Assert.Throws<KeyNotFoundException>(() => _store.DeleteInventoryItem(h.Id, ring.Id, "ben"));
        Assert.Throws<KeyNotFoundException>(() => Add(h, "x", "ben", u => u.Parent = Unit(h, ring).Id));

        // Kein Verweis auf Verborgenes; Speichern durch andere nimmt ihn nicht weg
        var asBen = Unit(h, box, "ben");
        Assert.Null(asBen.Parent);
        asBen.Serial = "geändert";
        _store.SaveUnit(h, asBen, "ben");
        Assert.Equal(Unit(h, ring).Id, Unit(h, box).Parent);

        // Privat nur für eigene; fremde Einträge lassen sich nicht verstecken
        Assert.Throws<ArgumentException>(() => Add(h, "x", set: u => u.Private = true));
        Assert.Throws<ArgumentException>(() => Add(h, "x", set: u => { u.Owner = M("ben"); u.Private = true; }));
        var take = Unit(h, box, "ben");
        take.Owner = M("ben"); take.Private = true;
        Assert.Throws<UnauthorizedAccessException>(() => _store.SaveUnit(h, take, "ben"));

        // Löschen durch andere nimmt nur das Sichtbare mit
        _store.DeleteInventoryItem(h.Id, mixed.Id, "ben");
        Assert.DoesNotContain("Kopfhörer", Names(h, "ben", new(Status: "all")));
        Assert.Equal(hidden.Id, Assert.Single(_store.InventoryUnits(h.Id, mixed.Id, "anna")).Id);
        Assert.Single(_store.InventoryLinks(h.Id, mixed.Id, "anna"));
    }

    [Fact]
    public void Eigenschaften_am_Gegenstand()
    {
        var h = Home();
        var lens = Add(h, "Objektiv", count: 2, item: i =>
        {
            i.Category = "electronics";
            i.Properties = [new(" Brennweite ", " 70–200 mm "), new("", ""), new("Blende", "f/2.8"), new("Filter", "")];
        });
        Assert.Equal([new("Brennweite", "70–200 mm"), new("Blende", "f/2.8"), new("Filter", "")], lens.Properties!);
        Assert.Equal(["Objektiv"], Names(h, "ben", new(Q: "70–200")));
        Assert.Equal(2, Assert.Single(_store.Inventory(h.Id, "ben", new(Q: "f/2.8"))).Units.Count);
        Assert.Contains(("electronics", "Blende"), _store.PropertyNames(h.Id, "ben"));

        // Ohne Angabe unverändert, leere Liste entfernt
        Assert.Equal(3, _store.SaveInventoryItem(h, new() { Id = lens.Id, Name = "Objektiv" }, "ben").Properties!.Count);
        Assert.Empty(_store.SaveInventoryItem(h, new() { Id = lens.Id, Name = "Objektiv", Properties = [] }, "ben").Properties!);
        Assert.Throws<ArgumentException>(() => Add(h, "x", item: i => i.Properties = [new("", "ohne Namen")]));
    }

    [Fact]
    public void Notizen_mit_Formatierung()
    {
        var h = Home();
        var pc = Add(h, "Notebook", item: i => { i.Note = "egal"; i.NoteHtml = "<p><b>Rechnung</b> bei <a href=\"https://example.org/r?a=1&amp;b=2\">Händler</a><script>x()</script></p><p>https://example.org</p>"; });
        Assert.DoesNotContain("script", pc.NoteHtml);
        Assert.Contains("<b>Rechnung</b>", pc.NoteHtml);
        Assert.Equal("Rechnung bei Händler (https://example.org/r?a=1&b=2)\nhttps://example.org", pc.Note);
        Assert.Equal(["Notebook"], Names(h, "ben", new(Q: "Händler")));

        // Programm ohne Formatierung: gleicher Text behält sie, geänderter Text ersetzt sie
        var same = _store.SaveInventoryItem(h, new() { Id = pc.Id, Name = "Notebook", Note = pc.Note }, "ben");
        Assert.Equal(pc.NoteHtml, same.NoteHtml);
        var plain = _store.SaveInventoryItem(h, new() { Id = pc.Id, Name = "Notebook", Note = "neu" }, "ben");
        Assert.Equal(("neu", ""), (plain.Note, plain.NoteHtml));
        // Leerer Editor: kein HTML, Text wie geschickt
        var empty = _store.SaveInventoryItem(h, new() { Id = pc.Id, Name = "Notebook", Note = "", NoteHtml = "<p><br></p>" }, "ben");
        Assert.Equal(("", ""), (empty.Note, empty.NoteHtml));
        // Zeilen aus dem Editor: Text, dann Absätze (Enter am Ende einer Zeile ohne Absatz)
        var lines = _store.SaveInventoryItem(h, new() { Id = pc.Id, Name = "Notebook", Note = "", NoteHtml = "eins<br>zwei<div>drei</div><div>vier</div>" }, "ben");
        Assert.Equal("eins\nzwei\ndrei\nvier", lines.Note);

        var u = Unit(h, pc);
        u.Note = "x";
        u.NoteHtml = "<ul><li>Netzteil</li><li><i>Tasche</i></li></ul>";
        var saved = _store.SaveUnit(h, u, "anna");
        Assert.Equal("• Netzteil\n• Tasche", saved.Note);
        Assert.Equal(u.NoteHtml, saved.NoteHtml);
        saved.NoteHtml = null;
        Assert.Equal(u.NoteHtml, _store.SaveUnit(h, saved, "anna").NoteHtml);
    }

    [Fact]
    public void Orte_als_Baum_Loeschen_rueckt_nach_oben()
    {
        var h = Home();
        var cellar = _store.SavePlace(h.Id, 0, "Keller", null, "anna");
        var shelf = _store.SavePlace(h.Id, 0, "Regal", cellar.Id, "ben");
        var crate = _store.SavePlace(h.Id, 0, "Kiste", shelf.Id, "ben");
        var drill = Add(h, "Bohrer", set: u => u.Place = shelf.Id);
        Add(h, "Karton", set: u => u.Place = crate.Id);
        Add(h, "Lose");
        Assert.Equal("Keller › Regal › Kiste", HouseholdStore.PlacePath(_store.Places(h.Id), crate.Id));
        Assert.Equal(["Bohrer", "Karton"], Names(h, "anna", new(Place: cellar.Id)));
        Assert.Equal(["Lose"], Names(h, "anna", new(Place: 0)));
        Assert.Throws<ArgumentException>(() => _store.SavePlace(h.Id, cellar.Id, "Keller", crate.Id, "anna"));
        Assert.Throws<ArgumentException>(() => _store.SavePlace(h.Id, cellar.Id, "Keller", cellar.Id, "anna"));
        var other = _store.Create("cleo", "Anderer");
        Assert.Throws<KeyNotFoundException>(() => _store.SavePlace(other.Id, 0, "x", cellar.Id, "cleo"));
        Assert.Throws<KeyNotFoundException>(() => _store.DeletePlace(other.Id, cellar.Id, "cleo"));
        Assert.Throws<KeyNotFoundException>(() => Add(other, "x", "cleo", u => u.Place = cellar.Id));

        _store.DeletePlace(h.Id, shelf.Id, "ben");
        Assert.Equal(cellar.Id, Unit(h, drill).Place);
        Assert.Equal(cellar.Id, _store.Places(h.Id).Single(p => p.Id == crate.Id).Parent);
        var moved = _store.InventoryEvents(h.Id, drill.Id, "anna").Single(e => e.Kind == "place");
        Assert.Equal(("Regal", "Keller"), (moved.Data.From, moved.Data.To));
        _store.DeletePlace(h.Id, cellar.Id, "ben");
        Assert.Null(Unit(h, drill).Place);
    }

    [Fact]
    public void Uebernahme_aus_Buchung_bleibt_beim_erneuten_Speichern_erkannt()
    {
        var h = Home();
        var entry = _store.Save(h, new HhEntry
        {
            Date = "2026-10-05", Amount = 25998, Payer = HhParty.Home, Payee = new(HhParty.External, null, "Elektromarkt"),
            Items =
            [
                new HhItem { Name = "Kopfhörer", Qty = 2, Unit = "Stk", Amount = 19999, Category = "electronics" },
                new HhItem { Name = "Kabel", Amount = 5999 },
                new HhItem { Name = "Pfand", Kind = "deposit", Amount = 0 },
            ],
        }, "anna");

        var first = _store.TakeOver(h, entry.Id, 0, null, "Kopfhörer", 19999, "ben", null);
        Assert.True(first.Added);
        var item = _store.InventoryItem(h.Id, first.Item, "ben");
        Assert.Equal(("Kopfhörer", "electronics"), (item.Name, item.Category));
        var units = _store.InventoryUnits(h.Id, first.Item, "ben");
        Assert.Equal([10000L, 9999L], units.Select(u => u.Price!.Value));
        Assert.All(units, u => Assert.Equal(("2026-10-05", "Elektromarkt", entry.Id, first.Ref), (u.Bought, u.Merchant, u.Entry!.Value, u.EntryRef)));
        Assert.False(_store.TakeOver(h, entry.Id, 0, first.Ref, "Kopfhörer", 19999, "anna", null).Added);
        Assert.Throws<ArgumentException>(() => _store.TakeOver(h, entry.Id, 0, null, "gibt es nicht", 1, "anna", null));
        Assert.Throws<ArgumentException>(() => _store.TakeOver(h, entry.Id, 2, null, "Pfand", 0, "anna", null));

        // Neu speichern, andere Reihenfolge, umbenannt, einmal ohne Kennzeichen
        var e = _store.Entry(h.Id, entry.Id);
        e.Items.Reverse();
        e.Items.Single(p => p.Ref != null).Name = "Kopfhörer schwarz";
        _store.Save(h, e, "anna");
        Assert.Equal(first.Ref, _store.Entry(h.Id, entry.Id).Items.Single(p => p.Name == "Kopfhörer schwarz").Ref);
        e = _store.Entry(h.Id, entry.Id);
        foreach (var p in e.Items) p.Ref = null;
        _store.Save(h, e, "anna");
        Assert.Equal(first.Ref, _store.Entry(h.Id, entry.Id).Items.Single(p => p.Ref != null).Ref);
        Assert.Equal((first.Ref, item.Id), Assert.Single(_store.TakenPositions(h.Id, entry.Id, "anna")));

        // Der Verweis lässt sich nicht von außen setzen oder entfernen
        var unit = units[0];
        unit.Entry = null; unit.EntryRef = "x";
        Assert.Equal(first.Ref, _store.SaveUnit(h, unit, "anna").EntryRef);

        // Privat gestellt: für andere gibt es den Buchungsverweis nicht
        foreach (var own in _store.InventoryUnits(h.Id, item.Id, "ben"))
        {
            own.Owner = M("ben"); own.Private = true;
            _store.SaveUnit(h, own, "ben");
        }
        Assert.Empty(_store.TakenPositions(h.Id, entry.Id, "anna"));
        Assert.Single(_store.TakenPositions(h.Id, entry.Id, "ben"));

        _store.DeleteEntry(h.Id, entry.Id);
        Assert.Null(Unit(h, item, "ben").Entry);
    }

    [Fact]
    public async Task Uebernahme_in_vorhandenen_Gegenstand()
    {
        var h = Home();
        var anna = Files("anna");
        await Put(anna, "bon.png", "Bon");
        var bon = FileStore.Get(anna, "bon.png")!;
        var camera = Add(h, "Kamera", set: u => { u.Serial = "ALT"; u.Owner = M("ben"); });
        var former = Unit(h, camera);
        former.Status = "gone"; former.Reason = "sold";
        former = _store.SaveUnit(h, former, "anna");
        var entry = _store.Save(h, new HhEntry
        {
            Date = "2026-11-01", Amount = 50000, Payer = HhParty.Home, Payee = new(HhParty.External, null, "Laden"),
            Items = [new HhItem { Name = "Kamera Neu", Amount = 45000 }, new HhItem { Name = "Akku", Qty = 1.5m, Unit = "kg", Amount = 5000 }],
        }, "anna");

        var again = _store.TakeOver(h, entry.Id, 0, null, "Kamera Neu", 45000, "anna", ("anna", bon), camera.Id, former.Id);
        Assert.Equal(camera.Id, again.Item);
        var units = _store.InventoryUnits(h.Id, camera.Id, "anna");
        Assert.Equal(2, units.Count);
        Assert.Equal(("ALT", "gone", former.Modified), (units[0].Serial, units[0].Status, units[0].Modified));
        Assert.Equal(("", "use", 45000L, "ben"), (units[1].Serial, units[1].Status, units[1].Price!.Value, units[1].Owner.User));
        Assert.Equal(units[1].Id, Assert.Single(_store.InventoryLinks(h.Id, camera.Id, "anna")).Unit);
        Assert.Equal("Kamera", _store.InventoryItem(h.Id, camera.Id, "anna").Name);

        // Kilo ist keine Stückzahl
        var other = _store.TakeOver(h, entry.Id, 1, null, "Akku", 5000, "anna", null, camera.Id);
        Assert.Equal(3, _store.InventoryUnits(h.Id, other.Item, "anna").Count);
        Assert.Throws<KeyNotFoundException>(() => _store.TakeOver(_store.Create("cleo", "x"), entry.Id, 0, null, "Kamera Neu", 45000, "cleo", null, camera.Id));
    }

    [Fact]
    public async Task Dateien_nur_aus_der_eigenen_Ablage_und_nur_unveraendert_fuer_andere()
    {
        var h = Home();
        var anna = Files("anna");
        var ben = Files("ben");
        await Put(anna, "foto.png", "annas Foto");
        await Put(anna, "geheim.png", "nur für Anna");
        await Put(ben, "ben.png", "bens Foto");
        var item = Add(h, "Rad");
        var other = Add(h, "Roller");

        // Ben kommt über keinen Pfad an Annas Dateien
        Assert.Throws<KeyNotFoundException>(() => _store.LinkFile(h.Id, item.Id, null, "photo", "ben", ben, "geheim.png"));
        Assert.Throws<ArgumentException>(() => _store.LinkFile(h.Id, item.Id, null, "photo", "ben", ben, "../anna/geheim.png"));
        Assert.Throws<KeyNotFoundException>(() => _store.LinkFile(h.Id, item.Id, Unit(h, other).Id, "photo", "anna", anna, "foto.png"));
        var link = _store.LinkFile(h.Id, item.Id, null, "photo", "anna", anna, "foto.png");
        Assert.Equal(link.Id, _store.LinkFile(h.Id, item.Id, null, "photo", "anna", anna, "foto.png").Id);

        Assert.NotNull(HouseholdStore.LinkedFile(h, link, anna, "ben"));
        // Datei geändert: andere sehen sie nicht mehr, die Besitzerin schon
        FileStore.Delete(anna, "foto.png");
        await Put(anna, "foto.png", "etwas ganz anderes");
        Assert.Null(HouseholdStore.LinkedFile(h, link, anna, "ben"));

        var second = _store.LinkFile(h.Id, item.Id, Unit(h, item).Id, "manual", "anna", anna, "geheim.png");
        Assert.NotNull(HouseholdStore.LinkedFile(h, second, anna, "ben"));
        var bens = _store.LinkFile(h.Id, item.Id, null, "photo", "ben", ben, "ben.png");
        _store.Remove(h.Id, "ben");
        Assert.Null(HouseholdStore.LinkedFile(_store.Get(h.Id)!, bens, ben, "anna"));        // ausgetreten

        var tresor = _store.LinkDocument(h.Id, item.Id, null, "invoice", "anna", 5, true, "Rechnung");
        Assert.Null(HouseholdStore.LinkedFile(h, tresor, anna, "ben"));
    }

    [Fact]
    public async Task Austritt_Benutzer_geloescht_und_Haushalt_aufgeloest()
    {
        var h = Home();
        var ben = Files("ben");
        await Put(ben, "ben.png", "bens Foto");
        var secret = Add(h, "Geschenk", "ben", u => { u.Owner = M("ben"); u.Private = true; });
        var bike = Add(h, "Rad", "ben", u => u.Owner = M("ben"));
        _store.LinkFile(h.Id, bike.Id, null, "photo", "ben", ben, "ben.png");

        _store.Remove(h.Id, "ben");
        h = _store.Get(h.Id)!;
        Assert.Equal(["Rad"], Names(h, "anna", new(Status: "all")));
        var edit = Unit(h, bike);
        edit.Serial = "steht im Keller";
        Assert.Equal("ben", _store.SaveUnit(h, edit, "anna").Owner.User);                     // früheres Mitglied bleibt
        _store.Invite(h, "anna", "ben"); _store.Accept(h.Id, "ben");
        Assert.Equal(secret.Id, _store.InventoryItem(h.Id, secret.Id, "ben").Id);             // wieder da

        _store.Forget("ben");
        Assert.Equal(["Rad"], Names(h, "ben", new(Status: "all")));
        Assert.True(Unit(h, bike).Owner.IsHousehold);
        Assert.Empty(_store.InventoryLinks(h.Id, bike.Id, "anna"));

        _store.SavePlace(h.Id, 0, "Keller", null, "anna");
        _store.Delete(h.Id);
        Assert.Empty(_store.Places(h.Id));
        Assert.Empty(_store.Inventory(h.Id, "anna", new(Status: "all")));
        Assert.Empty(_store.AllInventoryLinks(h.Id));
    }

    [Fact]
    public void Zurueckgegeben_ohne_Datum_mit_Notiz_und_Verlaufstext()
    {
        var h = Home();
        var long4000 = new string('x', 4000) + "\nzweite Zeile";
        var item = Add(h, "Objektiv", set: u => u.Note = "Kratzer am Deckel\nunten");
        var unit = Unit(h, item);
        Assert.Equal("Kratzer am Deckel\nunten", unit.Note);
        var acquired = Assert.Single(_store.InventoryEvents(h.Id, item.Id, "anna"));
        Assert.Equal(((string?)null, ""), (acquired.Date, acquired.Text));                       // ohne Kaufdatum

        unit.Status = "gone"; unit.Reason = "returned"; unit.EventText = "Fokus saß nicht:\nzurück zum Händler";
        unit = _store.SaveUnit(h, unit, "anna");
        Assert.Null(unit.StatusDate);
        Assert.Null(unit.Proceeds);
        var gone = _store.InventoryEvents(h.Id, item.Id, "anna")[0];                             // ohne Tag steht oben
        Assert.Equal(("status", (string?)null, "Fokus saß nicht:\nzurück zum Händler"), (gone.Kind, gone.Date, gone.Text));

        // Grund und Tag berichtigt: derselbe Eintrag, Text bleibt
        unit.Reason = "sold"; unit.StatusDate = "2024-02-03";
        unit = _store.SaveUnit(h, unit, "anna");
        var events = _store.InventoryEvents(h.Id, item.Id, "anna");
        Assert.Equal(2, events.Count);
        var fixedOne = events.Single(e => e.Kind == "status");
        Assert.Equal((gone.Id, "2024-02-03", "sold", gone.Text), (fixedOne.Id, fixedOne.Date, fixedOne.Data.Reason, fixedOne.Text));

        _store.SetEventText(h.Id, acquired.Id, long4000, "ben");
        Assert.Equal(long4000, _store.InventoryEvents(h.Id, item.Id, "anna").Single(e => e.Id == acquired.Id).Text);
        Assert.Throws<ArgumentException>(() => _store.SetEventText(h.Id, acquired.Id, new string('x', 20_001), "ben"));
        Assert.Equal(["Objektiv"], Names(h, "ben", new(Q: "zurück zum", Status: "all")));
        Assert.Equal(["Objektiv"], Names(h, "ben", new(Q: "zweite zeile", Status: "all")));
        Assert.Equal(["Objektiv"], Names(h, "ben", new(Q: "kratzer", Status: "all")));

        // Ausgeschieden ohne Datum schon beim Anlegen; Händler ist freier Text
        var old = Add(h, "Alt", set: u => { u.Status = "gone"; u.Reason = "returned"; u.Merchant = "Flohmarkt am See"; u.EventText = "defekt"; });
        Assert.Null(Unit(h, old).StatusDate);
        Assert.All(_store.InventoryEvents(h.Id, old.Id, "anna"), e => Assert.Null(e.Date));

        // Privat: weder Text noch Notiz verraten etwas, und der Eintrag lässt sich nicht ändern
        var secret = Add(h, "Geheim", set: u => { u.Owner = M("anna"); u.Private = true; u.Note = "nur-meins"; });
        var mine = Assert.Single(_store.InventoryEvents(h.Id, secret.Id, "anna"));
        _store.SetEventText(h.Id, mine.Id, "verschwiegen", "anna");
        Assert.Equal(["Geheim"], Names(h, "anna", new(Q: "verschwiegen")));
        Assert.Empty(Names(h, "ben", new(Q: "verschwiegen", Status: "all")));
        Assert.Empty(Names(h, "ben", new(Q: "nur-meins", Status: "all")));
        Assert.Throws<KeyNotFoundException>(() => _store.SetEventText(h.Id, mine.Id, "x", "ben"));
        Assert.Equal("verschwiegen", Assert.Single(_store.InventoryEvents(h.Id, secret.Id, "anna")).Text);
    }

    [Fact]
    public void Zubehoer_und_Kategorien()
    {
        var h = Home();
        var camera = Add(h, "Kamera");
        var lens = Add(h, "Objektiv", set: u => u.Parent = Unit(h, camera).Id);
        var body = Unit(h, camera);
        body.Parent = Unit(h, lens).Id;
        Assert.Throws<ArgumentException>(() => _store.SaveUnit(h, body, "anna"));
        _store.DeleteInventoryItem(h.Id, camera.Id, "ben");
        Assert.Null(Unit(h, lens).Parent);


        var garden = _store.AddInventoryCategory(h.Id, "Garten");
        Assert.True(_store.Categories(h.Id).Single(c => c.Id == garden) is { Inventory: true, InventoryOnly: true });
        Assert.Equal(garden, _store.AddInventoryCategory(h.Id, "garten"));
        lens.Category = garden;
        _store.SaveInventoryItem(h, lens, "anna");
        // Ohne Haken behält der Gegenstand seine Kategorie, beim Löschen der Kategorie steht er ohne da
        _store.SetCategories(h.Id, _store.Categories(h.Id).Select(c => c.Id == garden ? c with { InventoryOnly = false, Inventory = false } : c).ToList());
        Assert.Equal(garden, _store.InventoryItem(h.Id, lens.Id, "anna").Category);
        _store.SetCategories(h.Id, _store.Categories(h.Id).Where(c => c.Id != garden).ToList());
        Assert.Null(_store.InventoryItem(h.Id, lens.Id, "anna").Category);
        Assert.Throws<ArgumentException>(() => _store.AddInventoryCategory(h.Id, " "));
    }

    [Fact]
    public void Kategorien_Vorgaben_und_Sonstiges()
    {
        var h = Home();
        var cats = _store.Categories(h.Id);
        Assert.True(cats.Single(c => c.Id == "electronics").Inventory);
        Assert.False(cats.Single(c => c.Id == "food").Inventory);
        _store.SetCategories(h.Id, cats.Select(c => c with { InventoryOnly = true }).ToList());
        cats = _store.Categories(h.Id);
        // „Sonstiges“ und Einnahmen bleiben Buchungskategorien
        Assert.False(cats.Single(c => c.Id == "other").InventoryOnly);
        Assert.False(cats.Single(c => c.Id == "salary").InventoryOnly);
    }

    [Fact]
    public void Fruehere_Inventar_Kategorien_werden_uebernommen()
    {
        var h = Home();
        var photo = _store.AddInventoryCategory(h.Id, "Alt");
        var item = Add(h, "Kamera", item: i => i.Category = photo);
        var set = typeof(HouseholdStore).GetMethod("SetSetting", BindingFlags.NonPublic | BindingFlags.Instance)!.MakeGenericMethod(typeof(List<HhCategory>));
        set.Invoke(_store, [h.Id, "categories", new List<HhCategory> { new("food", null), new("c-haus", "Fotografie"), new("other", null) }]);
        set.Invoke(_store, [h.Id, "inventory-categories",
            new List<HhCategory> { new("furniture", null), new("clothing", null), new(photo, "Fotografie"), new("c-neu", "Garten") }]);

        var cats = _store.Categories(h.Id);
        Assert.Equal("c-haus", _store.InventoryItem(h.Id, item.Id, "anna").Category);
        Assert.True(cats.Single(c => c.Id == "c-haus") is { Inventory: true, InventoryOnly: false });
        Assert.True(cats.Single(c => c.Name == "Garten").InventoryOnly);
        Assert.True(cats.Single(c => c.Id == "furniture").InventoryOnly);
        Assert.Equal(cats.Count, _store.Categories(h.Id).Count);
    }
}
