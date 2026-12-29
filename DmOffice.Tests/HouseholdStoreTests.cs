using DmOffice.Dav;
using DmOffice.Core;
using DmOffice.Household;
using DmOffice.Plugins;

namespace DmOffice.Tests;

/// <summary>Haushaltskasse (Kennung household): Mitglieder, Haushaltssaldo mit Zahler und Empfänger, wiederkehrende Buchungen, Kategorien.</summary>
public class HouseholdStoreTests : IDisposable
{
    private readonly DirectoryInfo _dir = Directory.CreateTempSubdirectory("dmhh");
    private readonly HouseholdStore _store;

    public HouseholdStoreTests()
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
    private static HhParty Shop(string name) => new(HhParty.External, null, name);

    private HhEntry Book(HhHousehold h, long cents, HhParty payer, HhParty payee, string date = "2026-11-01") =>
        _store.Save(h, new HhEntry { Date = date, Amount = cents, Payer = payer, Payee = payee, Category = "food" }, "anna");

    [Fact]
    public void Haushaltssaldo_zaehlt_nur_was_der_Haushalt_zahlt_oder_bekommt()
    {
        var h = Home();
        Book(h, 50000, M("anna"), HhParty.Home);            // Einzahlung Anna
        Book(h, 30000, M("ben"), HhParty.Home);             // Einzahlung Ben
        Book(h, 12345, HhParty.Home, Shop("Lidl"));          // Einkauf aus der Haushaltskasse
        Book(h, 9999, M("anna"), Shop("Netto"));             // Anna zahlt selbst: erfasst, Saldo bleibt
        Book(h, 2000, M("anna"), M("ben"));                  // zwischen Mitgliedern: Saldo bleibt
        Book(h, 1500, Shop("Flohmarkt"), HhParty.Home);      // Einnahme des Haushalts
        Assert.Equal(50000 + 30000 - 12345 + 1500, _store.Balance(h.Id));

        var kinds = _store.Entries(h.Id).Select(e => e.Kind).ToList();
        Assert.Equal(3, kinds.Count(k => k == "transfer"));
        Assert.Equal(2, kinds.Count(k => k == "expense"));
        Assert.Single(kinds, "income");
    }

    [Fact]
    public void Auswertung_trennt_Haushalt_und_alle_erfassten_Ausgaben()
    {
        var h = Home();
        Book(h, 10000, HhParty.Home, Shop("Lidl"));
        Book(h, 4000, M("ben"), Shop("dm"));
        var onlyHome = System.Text.Json.JsonSerializer.SerializeToElement(HouseholdReport.Build(_store, h, null, null, false));
        var all = System.Text.Json.JsonSerializer.SerializeToElement(HouseholdReport.Build(_store, h, null, null, true));
        Assert.Equal(10000L, onlyHome.GetProperty("costs").GetInt64());
        Assert.Equal(14000L, all.GetProperty("costs").GetInt64());
        Assert.Equal(4000L, all.GetProperty("paidByMembers").GetInt64());
        Assert.Equal(-10000L, all.GetProperty("balance").GetInt64());
    }

    [Fact]
    public void Beide_Seiten_Dritte_und_fremde_Mitglieder_werden_abgelehnt()
    {
        var h = Home();
        Assert.Throws<ArgumentException>(() => Book(h, 100, Shop("A"), Shop("B")));
        Assert.Throws<ArgumentException>(() => Book(h, 100, M("cleo"), HhParty.Home));
        Assert.Throws<ArgumentException>(() => Book(h, 0, HhParty.Home, Shop("A")));
    }

    [Fact]
    public void Einladung_annehmen_austreten_Gruender_bleibt()
    {
        var h = _store.Create("anna", "WG");
        _store.Invite(h, "anna", "ben");
        Assert.Throws<KeyNotFoundException>(() => _store.Require(h.Id, "ben"));
        Assert.Single(_store.Of("ben"));
        _store.Accept(h.Id, "ben");
        Assert.Equal(h.Id, _store.Require(h.Id, "ben").Id);
        Assert.Throws<ArgumentException>(() => _store.Remove(h.Id, "anna"));
        _store.Remove(h.Id, "ben");
        Assert.Empty(_store.Of("ben"));
        // Gründer gelöscht: Haushalt geht an das nächste Mitglied
        _store.Invite(_store.Get(h.Id)!, "anna", "cleo");
        _store.Accept(h.Id, "cleo");
        _store.Forget("anna");
        Assert.Equal("cleo", _store.Get(h.Id)!.Founder);
    }

    [Fact]
    public void Wiederkehrende_Buchung_bucht_bis_heute_und_haelt_das_Monatsende()
    {
        var h = Home();
        var r = _store.SaveRecurring(h, new HhRecurring
        {
            Amount = 80000, Payer = HhParty.Home, Payee = Shop("Vermieter"), Category = "home", Unit = "month", Every = 1, Start = "2026-01-31", End = "2026-05-15",
        }, "anna");
        Assert.Equal("2026-01-31", r.Next);
        Assert.Equal(4, _store.BookDue(h, "2026-11-21"));
        Assert.Equal(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"], _store.Entries(h.Id).Select(e => e.Date).OrderBy(d => d).ToArray());
        Assert.Null(_store.Recurring(h.Id, r.Id).Next);
        Assert.Equal(0, _store.BookDue(h, "2026-11-21"));
        Assert.Equal(-320000, _store.Balance(h.Id));
    }

    [Fact]
    public void Serie_mit_frueherem_Start_bucht_nicht_doppelt()
    {
        var h = Home();
        var r = _store.SaveRecurring(h, new HhRecurring { Amount = 97000, Payer = M("ben"), Payee = HhParty.Home, Unit = "month", Every = 1, Start = "2026-12-06" }, "ben");
        Assert.Equal(1, _store.BookDue(h, "2026-12-06"));
        r.Start = "2026-12-01";
        Assert.Equal("2027-01-01", _store.SaveRecurring(h, r, "ben").Next);
        Assert.Equal(0, _store.BookDue(h, "2026-12-06"));
        Assert.Equal(["2026-12-06"], _store.Entries(h.Id).Select(e => e.Date).ToArray());
    }

    // [feature:hhseries]
    [Fact]
    public void Serie_aendern_fuer_alle_baut_gebuchte_neu_und_behaelt_geaenderte()
    {
        var h = Home();
        var r = _store.SaveRecurring(h, new HhRecurring { Amount = 97000, Payer = M("ben"), Payee = HhParty.Home, Unit = "month", Every = 1, Start = "2026-09-06" }, "ben");
        Assert.Equal(4, _store.BookDue(h, "2026-12-06"));
        // Oktober von Hand geändert: bleibt als Ausnahme
        var oct = _store.Entries(h.Id).Single(e => e.Date == "2026-10-06");
        Thread.Sleep(5);
        oct.Amount = 50000; _store.Save(h, oct, "ben");
        r.Start = "2026-09-01"; r.Amount = 100000;
        _store.SaveRecurring(h, r, "ben", "all");
        Assert.Equal(3, _store.BookDue(h, "2026-12-06"));
        var rows = _store.Entries(h.Id).OrderBy(e => e.Date).Select(e => (e.Date, e.Amount)).ToArray();
        Assert.Equal([("2026-09-01", 100000L), ("2026-10-06", 50000L), ("2026-11-01", 100000L), ("2026-12-01", 100000L)], rows);
        // Der Stichtag 01.10. wird nicht gebucht: die geänderte Buchung vom 06.10. steht für den Oktober
    }

    [Fact]
    public void Serie_aendern_ab_Datum_laesst_fruehere_stehen()
    {
        var h = Home();
        var r = _store.SaveRecurring(h, new HhRecurring { Amount = 97000, Payer = M("ben"), Payee = HhParty.Home, Unit = "month", Every = 1, Start = "2026-09-01" }, "ben");
        Assert.Equal(4, _store.BookDue(h, "2026-12-06"));
        r.Amount = 100000;
        _store.SaveRecurring(h, r, "ben", "from", "2026-11-01");
        Assert.Equal(2, _store.BookDue(h, "2026-12-06"));
        Assert.Equal([97000L, 97000L, 100000L, 100000L], _store.Entries(h.Id).OrderBy(e => e.Date).Select(e => e.Amount).ToArray());
        Assert.Throws<ArgumentException>(() => _store.SaveRecurring(h, r, "ben", "from", "kein Datum"));
    }
    // [/feature:hhseries]

    [Fact]
    public void Wiederkehrende_Einzahlung_eines_Mitglieds_und_Wochenschritt()
    {
        var h = Home();
        _store.SaveRecurring(h, new HhRecurring { Amount = 5000, Payer = M("ben"), Payee = HhParty.Home, Unit = "week", Every = 2, Start = "2026-11-01" }, "ben");
        Assert.Equal(2, _store.BookDue(h, "2026-11-21"));
        Assert.Equal(10000, _store.Balance(h.Id));
        Assert.Equal("2026-11-29", HouseholdStore.Advance(new HhRecurring { Unit = "week", Every = 2, Start = "2026-11-01" }, "2026-11-15"));
        Assert.Equal("2028-02-29", HouseholdStore.Advance(new HhRecurring { Unit = "year", Every = 2, Start = "2024-02-29" }, "2026-02-28"));
    }

    [Fact]
    public void Kategorie_gelernt_vor_Haendler_Rabatt_erbt_Pfand_ohne_Haendler()
    {
        var h = Home();
        var e = new HhEntry
        {
            Date = "2026-11-02", Amount = 500, Payer = HhParty.Home, Payee = Shop("Lidl"),
            Items = [new HhItem { Name = "Grillkohle 3kg", Amount = 500, Category = "leisure", CatFrom = "user" }],
        };
        _store.Save(h, e, "anna");
        var items = new List<HhItem>
        {
            new() { Name = "GRILLKOHLE  3kg", Amount = 499 },
            new() { Name = "Rabatt", Kind = "discount", Amount = -50 },
            new() { Name = "Milch 1,5%", Amount = 109 },
            new() { Name = "Pfand", Kind = "deposit", Amount = 25 },
            new() { Name = "Differenz", Kind = "diff", Amount = 3 },
        };
        _store.Suggest(h.Id, "Lidl", items);
        Assert.Equal(("leisure", "learned"), (items[0].Category, items[0].CatFrom));
        Assert.Equal("leisure", items[1].Category);
        Assert.Equal(("food", "merchant"), (items[2].Category, items[2].CatFrom));
        Assert.Null(items[3].Category);
        Assert.Equal("other", items[4].Category);
        // Ohne Händler und ohne Gelerntes: Unbekannt
        var unknown = new List<HhItem> { new() { Name = "Schraube", Amount = 10 } };
        _store.Suggest(h.Id, "Eisenwaren Meier", unknown);
        Assert.Null(unknown[0].Category);
    }

    [Fact]
    public void Kategorien_Sonstiges_bleibt_immer()
    {
        var h = Home();
        _store.SetCategories(h.Id, [new HhCategory("food", null), new HhCategory("", "Hobby")]);
        var cats = _store.Categories(h.Id);
        Assert.Equal(3, cats.Count);
        Assert.Contains(cats, c => c.Id == "other");
        Assert.Contains(cats, c => c.Name == "Hobby" && c.Id.StartsWith('c'));
    }

    [Fact]
    public void Gemeinschaftskonto_mit_gleicher_IBAN_nur_einmal()
    {
        var h = Home();
        _store.AddBank(h.Id, "anna", 1, "Giro", "DE02 1203 0000 0000 2020 51", "household");
        var ex = Assert.Throws<ArgumentException>(() => _store.AddBank(h.Id, "ben", 7, "Gemeinsam", "de02120300000000202051"));
        Assert.Contains("IBAN", ex.Message);
        Assert.Throws<ArgumentException>(() => _store.AddBank(h.Id, "anna", 1, "Giro"));
        var b = _store.AddBank(h.Id, "ben", 8, "Bar");
        Assert.Equal("u:ben:8", b.AccountKey);
        Assert.Equal("household", _store.BankLinks(h.Id)[0].Owner);
    }

    [Fact]
    public void Merkmal_bleibt_stabil_und_zaehlt_gleiche_Umsaetze_hoch()
    {
        var a = HouseholdStore.Refs("DE02", [(5, "2026-11-02", -350, "Cafe", "Kaffee", ""), (9, "2026-11-02", -350, "Cafe", "Kaffee", ""), (7, "2026-11-03", -350, "Cafe", "Kaffee", "")]);
        var b = HouseholdStore.Refs("DE02", [(19, "2026-11-02", -350, "Cafe", "Kaffee", ""), (15, "2026-11-02", -350, "CAFE ", "Kaffee", "")]);
        Assert.Equal(a[5], b[15]);
        Assert.Equal(a[9], b[19]);
        Assert.EndsWith("#2", a[9]);
        Assert.DoesNotContain("#", a[7]);
    }

    [Fact]
    public void Verknuepfung_per_Merkmal_ueberlebt_neues_Konto()
    {
        var h = Home();
        var link = _store.AddBank(h.Id, "anna", 1, "Giro", "DE02120300000000202051");
        var e = Book(h, 1000, HhParty.Home, Shop("Lidl"));
        var r = HouseholdStore.Refs(link.AccountKey, [(3, "2026-11-01", -1000, "Lidl", "", "")])[3];
        _store.SetBank(h.Id, e.Id, link.Id, 3, r);
        _store.RemoveBank(h.Id, link.Id);
        var again = _store.AddBank(h.Id, "anna", 1, "Giro", "DE02120300000000202051");
        var r2 = HouseholdStore.Refs(again.AccountKey, [(44, "2026-11-01", -1000, "Lidl", "", "")])[44];
        Assert.Equal([e.Id], _store.TakenRefs(h.Id)[r2]);
        Assert.Single(_store.EntriesOfTx(h.Id, r2, again.Id, 44));
        _store.SetBank(h.Id, e.Id, null, null, null);
        Assert.Empty(_store.TakenRefs(h.Id));
        Assert.Null(_store.Entry(h.Id, e.Id).BankTx);
    }

    [Fact]
    public void Ausblenden_und_Gegenbuchung()
    {
        var h = Home();
        _store.SetTxState(h.Id, ["a|1", "a|2"], "hidden", "anna");
        _store.SetTxState(h.Id, ["a|3"], "counter:12", "anna");
        Assert.Equal(3, _store.TxStates(h.Id).Count);
        _store.SetTxState(h.Id, ["a|2"], null, "anna");
        Assert.Equal(["a|3"], _store.DropCounters(h.Id, 12));
        Assert.Equal(["a|1"], _store.TxStates(h.Id).Keys);
    }

    [Fact]
    public void Aehnliche_Buchung_und_gleicher_Beleg()
    {
        var h = Home();
        var e = _store.Save(h, new HhEntry { Date = "2026-11-03", Amount = 2599, Payer = HhParty.Home, Payee = Shop("REWE Markt"), Category = "food",
            ReceiptUser = "anna", ReceiptPath = "Receipts/2026/a.jpg", ReceiptFile = 42, ReceiptHash = "abc" }, "anna");
        Book(h, 2599, HhParty.Home, Shop("Aral"), "2026-11-20");
        var sim = _store.Similar(h.Id, 2599, "2026-11-01", false, "Rewe");
        Assert.Single(sim);
        Assert.Equal(e.Id, sim[0].Entry.Id);
        Assert.True(sim[0].Score >= 85);
        Assert.Empty(_store.Similar(h.Id, 2599, "2026-11-01", true, "Rewe"));
        Assert.Single(_store.SameReceipt(h.Id, "abc", null, null));
        Assert.Single(_store.SameReceipt(h.Id, null, "anna", 42));
        Assert.Empty(_store.SameReceipt(h.Id, "abc", null, null, e.Id));
        Assert.True(_store.ReceiptUsed("anna", "Receipts/2026/a.jpg", 0));
        Assert.False(_store.ReceiptUsed("ben", "Receipts/2026/a.jpg", 0));
    }

    // [feature:hhdouble]
    [Fact]
    public void Derselbe_Bon_gleicher_Haendler_Datum_und_Betrag()
    {
        var h = Home();
        var e = _store.Save(h, new HhEntry { Date = "2026-11-03", Amount = 2599, Payer = HhParty.Home, Payee = Shop("REWE Markt GmbH"), Category = "food" }, "anna");
        Assert.True(HouseholdStore.SameBon(e, 2599, "2026-11-03", false, "Rewe"));         // anderes Foto oder eBon desselben Einkaufs
        Assert.False(HouseholdStore.SameBon(e, 2599, "2026-11-04", false, "Rewe"));        // anderer Tag: nur ähnlich
        Assert.False(HouseholdStore.SameBon(e, 2598, "2026-11-03", false, "Rewe"));        // anderer Betrag
        Assert.False(HouseholdStore.SameBon(e, 2599, "2026-11-03", false, "Aldi"));        // anderer Händler
        Assert.False(HouseholdStore.SameBon(e, 2599, "2026-11-03", false, null));          // ohne Händler kein „derselbe Bon“
        Assert.False(HouseholdStore.SameBon(e, 2599, "2026-11-03", true, "Rewe"));         // Einnahme statt Ausgabe
        // Ähnlich bleibt der Einkauf am Folgetag; derselbe Bon nur am selben Tag
        var sim = _store.Similar(h.Id, 2599, "2026-11-03", false, "Rewe");
        Assert.Single(sim, x => HouseholdStore.SameBon(x.Entry, 2599, "2026-11-03", false, "Rewe"));
        Assert.DoesNotContain(_store.Similar(h.Id, 2599, "2026-11-04", false, "Rewe"), x => HouseholdStore.SameBon(x.Entry, 2599, "2026-11-04", false, "Rewe"));
    }
    // [/feature:hhdouble]

    [Fact]
    public void Wiederkehrende_Buchung_mit_Bankkonto_wartet_auf_die_Lastschrift()
    {
        var h = Home();
        var link = _store.AddBank(h.Id, "anna", 1, "Giro", "DE02 1203 0000 0000 2020 51", "household");
        var r = _store.SaveRecurring(h, new HhRecurring
        {
            Amount = 4500, Payer = HhParty.Home, Payee = Shop("Stadtwerke"), Category = "home", Note = "Strom", Unit = "month", Every = 1, Start = "2026-09-15",
            BankLink = link.Id, Creditor = " DE98ZZZ09999999999 ",
        }, "anna");
        Assert.Equal((link.AccountKey, "DE98ZZZ09999999999"), (r.BankKey, r.Creditor));
        // Der Stichtag bucht nicht
        Assert.Equal(0, _store.BookDue(h, "2026-11-21"));
        Assert.Empty(_store.Entries(h.Id));

        var list = _store.Recurrings(h.Id);
        // Gläubiger-ID gleich: sicher, auch mit anderem Betrag
        var m = HouseholdStore.MatchRecurring(list, link.AccountKey, "2026-09-16", -4980, "STADTWERKE MUSTER", "Abschlag 09", "DE98ZZZ09999999999", "M-1");
        Assert.Equal(r.Id, m?.Recurring.Id);
        // Andere Gläubiger-ID, Zahlungseingang, zu früh: kein Treffer
        Assert.Null(HouseholdStore.MatchRecurring(list, link.AccountKey, "2026-09-16", -4500, "Stadtwerke", "", "DE11ZZZ00000000001", ""));
        Assert.Null(HouseholdStore.MatchRecurring(list, link.AccountKey, "2026-09-16", 4500, "Stadtwerke", "", "DE98ZZZ09999999999", ""));
        Assert.Null(HouseholdStore.MatchRecurring(list, link.AccountKey, "2026-08-01", -4500, "Stadtwerke", "", "DE98ZZZ09999999999", ""));
        Assert.Null(HouseholdStore.MatchRecurring(list, "u:ben:9", "2026-09-16", -4500, "Stadtwerke", "", "DE98ZZZ09999999999", ""));

        var e = _store.BookRecurring(h, r.Id, "2026-09-16", 4980, link.Id, 77, link.AccountKey + "|x", "anna");
        Assert.Equal((4980L, "recurring", r.Id, "home"), (e.Amount, e.Source, e.Recurring!.Value, e.Category));
        var after = _store.Recurring(h.Id, r.Id);
        Assert.Equal(("2026-10-15", "2026-09-16", 4980L), (after.Next, after.LastDate, after.LastAmount!.Value));
        // Dieselbe Lastschrift nicht noch einmal
        Assert.Null(HouseholdStore.MatchRecurring(_store.Recurrings(h.Id), link.AccountKey, "2026-09-16", -4980, "Stadtwerke", "", "DE98ZZZ09999999999", ""));
        // Ändern behält die letzte Lastschrift
        after.Amount = 4980;
        Assert.Equal("2026-09-16", _store.SaveRecurring(h, after, "anna").LastDate);
    }

    [Fact]
    public void Wiederkehrende_Lastschrift_per_Name_nur_mit_passendem_Betrag()
    {
        var h = Home();
        var link = _store.AddBank(h.Id, "anna", 1, "Giro", "", "member");
        _store.SaveRecurring(h, new HhRecurring
        {
            Amount = 1299, Payer = M("anna"), Payee = Shop("Streamingdienst"), Unit = "month", Every = 1, Start = "2026-11-03", BankLink = link.Id,
        }, "anna");
        var list = _store.Recurrings(h.Id);
        Assert.NotNull(HouseholdStore.MatchRecurring(list, link.AccountKey, "2026-11-04", -1299, "STREAMINGDIENST EU", "Abo", "", ""));
        Assert.NotNull(HouseholdStore.MatchRecurring(list, link.AccountKey, "2026-11-04", -1499, "Streamingdienst", "", "", ""));
        Assert.Null(HouseholdStore.MatchRecurring(list, link.AccountKey, "2026-11-04", -2599, "Streamingdienst", "", "", ""));
        Assert.Null(HouseholdStore.MatchRecurring(list, link.AccountKey, "2026-11-04", -1299, "Anderer Laden", "", "", ""));
    }

    [Fact]
    public void Einnahme_Kategorien_kommen_dazu_und_bleiben_geloescht()
    {
        var h = Home();
        var cats = _store.Categories(h.Id);
        Assert.Contains(cats, c => c.Id == "salary" && c.Income);
        Assert.Contains(cats, c => c.Id == "food" && !c.Income);
        _store.SetCategories(h.Id, [new HhCategory("food", null), new HhCategory("", "Flohmarkt", true), new HhCategory("salary", null)]);
        cats = _store.Categories(h.Id);
        Assert.DoesNotContain(cats, c => c.Id == "refund");
        Assert.Contains(cats, c => c.Name == "Flohmarkt" && c.Income);
        Assert.Contains(cats, c => c.Id == "salary" && c.Income);
    }

    [Fact]
    public void Beleg_sehen_andere_Mitglieder_nur_unveraendert_und_solange_der_Erfasser_dabei_ist()
    {
        var db = new UserDb(Path.Combine(Directory.CreateTempSubdirectory("hhbeleg").FullName, "u.db"), new byte[32], "t");
        FileStore.EnsureDir(db, "Receipts");
        FileStore.Put(db, "Receipts/bon.png", [1, 2, 3], "image/png");
        var f = FileStore.Get(db, "Receipts/bon.png")!;
        var e = new HhEntry { ReceiptUser = "anna", ReceiptPath = f.Path, ReceiptFile = f.FileId > 0 ? f.FileId : null, ReceiptHash = HouseholdApi.Hash([1, 2, 3]) };
        HhHousehold Home(string annaState) => new(1, "Zuhause", "anna", 0, [new("anna", annaState, null, 0), new("ben", HouseholdStore.Active, "anna", 0)]);

        Assert.NotNull(HouseholdApi.ReceiptFor(db, Home(HouseholdStore.Active), e, "ben"));
        // Inhalt ersetzt: nur noch für Anna
        FileStore.Put(db, "Receipts/bon.png", [9, 9, 9], "image/png");
        Assert.Null(HouseholdApi.ReceiptFor(db, Home(HouseholdStore.Active), e, "ben"));
        Assert.NotNull(HouseholdApi.ReceiptFor(db, Home(HouseholdStore.Active), e, "anna"));
        // Wieder der erfasste Inhalt; Anna nicht mehr im Haushalt
        FileStore.Put(db, "Receipts/bon.png", [1, 2, 3], "image/png");
        Assert.NotNull(HouseholdApi.ReceiptFor(db, Home(HouseholdStore.Active), e, "ben"));
        Assert.Null(HouseholdApi.ReceiptFor(db, Home(HouseholdStore.Invited), e, "ben"));
        Assert.Null(HouseholdApi.ReceiptFor(db, new HhHousehold(1, "Zuhause", "anna", 0, [new("ben", HouseholdStore.Active, null, 0)]), e, "ben"));
        // Ohne Kennzeichen (ältere Buchung): nur am gespeicherten Ort
        var old = new HhEntry { ReceiptUser = "anna", ReceiptPath = "Receipts/bon.png", ReceiptFile = e.ReceiptFile };
        Assert.NotNull(HouseholdApi.ReceiptFor(db, Home(HouseholdStore.Active), old, "ben"));
        FileStore.EnsureDir(db, "Privat");
        Assert.True(FileStore.MoveOrCopy(db, "Receipts/bon.png", "Privat/bon.png", false, false));
        Assert.Null(HouseholdApi.ReceiptFor(db, Home(HouseholdStore.Active), old, "ben"));
        Assert.NotNull(HouseholdApi.ReceiptFor(db, Home(HouseholdStore.Active), old, "anna"));
    }

    [Theory]
    [InlineData("application/pdf", "application/pdf")]
    [InlineData("IMAGE/PNG", "image/png")]
    [InlineData("image/jpeg", "image/jpeg")]
    [InlineData("text/html", null)]
    [InlineData("image/svg+xml", null)]
    [InlineData(null, null)]
    public void Beleg_im_Browser_nur_als_PDF_oder_Bild(string? mime, string? expected) => Assert.Equal(expected, HouseholdApi.ViewMime(mime));
}
