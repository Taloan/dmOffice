using System.Data;
using System.Globalization;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Sdk;

namespace DmOffice.Household;

/// <summary>Ort im Haushalt (Baum: Haus, Raum, Möbelstück, Kiste).</summary>
public sealed record HhPlace(long Id, long? Parent, string Name);

/// <summary>
/// Gegenstand im Inventar: die Angaben, die für alle Stücke gleich sind. Die Stücke selbst sind Exemplare (<see cref="HhInventoryUnit"/>).
/// Sehen kann ihn, wer mindestens eines seiner Exemplare sehen darf.
/// </summary>
public sealed class HhInventoryItem
{
    public long Id { get; set; }
    public long Household { get; set; }
    public string Name { get; set; } = "";
    public string? Category { get; set; }
    public string Manufacturer { get; set; } = "";
    public string Model { get; set; } = "";
    public string Note { get; set; } = "";
    /// <summary>Notiz mit leichter Formatierung (bereinigtes HTML, leer = reiner Text in Note). Note ist immer ihr reiner Text für Suche
    /// und Programme ohne Formatierung. Null beim Speichern: unverändert, solange Note gleich bleibt, sonst entfällt die Formatierung.</summary>
    public string? NoteHtml { get; set; }
    /// <summary>Freie Eigenschaften (Name und Wert) in der Reihenfolge der Eingabe; sie gelten für alle Exemplare. Null beim Speichern: unverändert.</summary>
    public List<HhProperty>? Properties { get; set; }
    public string Author { get; set; } = "";
    public long Created { get; set; }
    public long Modified { get; set; }
}

/// <summary>
/// Exemplar eines Gegenstands. Preis, Wiederbeschaffungswert und Erlös in Cent je Stück.
/// Privat: nur der Eigentümer (ein Mitglied) sieht das Exemplar mit Fotos, Dokumenten, Verlauf und Buchungsverweis.
/// </summary>
public sealed class HhInventoryUnit
{
    public long Id { get; set; }
    public long Household { get; set; }
    public long Item { get; set; }
    public long? Place { get; set; }
    public HhParty Owner { get; set; } = HhParty.Home;
    public string Serial { get; set; } = "";
    public string? Bought { get; set; }
    public long? Price { get; set; }
    public string Merchant { get; set; } = "";
    public string? Warranty { get; set; }
    public long? Value { get; set; }
    /// <summary>new, good, used, defective oder leer.</summary>
    public string? Condition { get; set; }
    /// <summary>use, lent, repair, gone.</summary>
    public string Status { get; set; } = "use";
    /// <summary>Bei gone: sold, returned, gifted, discarded, lost, stolen, inherited.</summary>
    public string? Reason { get; set; }
    /// <summary>Tag des letzten Status-Wechsels (bei gone: Tag des Ausscheidens, darf fehlen).</summary>
    public string? StatusDate { get; set; }
    /// <summary>Erlös beim Ausscheiden.</summary>
    public long? Proceeds { get; set; }
    /// <summary>Zubehör: das Exemplar, zu dem dieses gehört.</summary>
    public long? Parent { get; set; }
    /// <summary>Buchung und Position, aus der das Exemplar übernommen wurde (setzt nur die Übernahme).</summary>
    public long? Entry { get; set; }
    public string? EntryRef { get; set; }
    public bool Private { get; set; }
    /// <summary>Notiz zu diesem Stück.</summary>
    public string Note { get; set; } = "";
    /// <summary>Notiz mit leichter Formatierung, wie beim Gegenstand.</summary>
    public string? NoteHtml { get; set; }
    /// <summary>Nur beim Speichern: Text zum Verlaufseintrag, der durch einen neuen Status entsteht.</summary>
    public string? EventText { get; set; }
    public string Author { get; set; } = "";
    public long Created { get; set; }
    public long Modified { get; set; }

    public bool VisibleTo(string user) => !Private || (Owner.Type == HhParty.Member && Owner.User == user);

    /// <summary>Vorlage für „Wieder anschaffen“: neues Exemplar mit Eigentümer, Privat und Ort - alles andere leer, das alte bleibt, wie es ist.</summary>
    public HhInventoryUnit Again() => new() { Owner = Owner, Private = Private, Place = Place };
}

/// <summary>Eigenschaft eines Gegenstands, z. B. „Brennweite“: „70–200 mm“.</summary>
public sealed record HhProperty(string Name, string Value);

/// <summary>
/// Foto oder Dokument zu einem Gegenstand (Unit null: gilt für alle Exemplare) oder zu einem Exemplar: Datei in „Meine Dateien“ von User
/// (File, Etag) oder Dokument aus dessen DMS (Dms, Tresor). Kind: photo, invoice, warranty, manual, repair, other.
/// </summary>
public sealed record HhInventoryLink(long Id, long Item, long? Unit, string Kind, string User, long? File, string? Etag, long? Dms, bool Tresor, string Name, string? Mime, long At);

/// <summary>Verlauf eines Exemplars: acquired, place (From/To = Ortsnamen), status (From/To = Status, Reason).</summary>
public sealed record HhEventData(string? From = null, string? To = null, string? Reason = null);
/// <summary>Date fehlt, wenn der Tag nicht bekannt ist. Text: freier Text zum Eintrag.</summary>
public sealed record HhInventoryEvent(long Id, long Item, long Unit, string Kind, string? Date, long At, string User, HhEventData Data, string Text);

/// <summary>
/// Filter der Liste. Place (0 = ohne Ort, sonst mit Unterorten), Owner (household, external oder m:&lt;Benutzer&gt;) und Status wirken auf
/// Exemplare. Status: leer = ohne ausgeschiedene, all, archive (Gegenstände ohne aktives Exemplar), sonst genau dieser.
/// </summary>
public sealed record HhInventoryFilter(string? Q = null, long? Place = null, string? Category = null, string? Owner = null, string? Status = null);

/// <summary>Zeile der Liste: Gegenstand mit den zum Filter passenden Exemplaren. Archived: kein (sichtbares) Exemplar ist mehr da.</summary>
public sealed record HhInventoryRow(HhInventoryItem Item, List<HhInventoryUnit> Units, bool Archived);

public sealed partial class HouseholdStore
{
    /// <summary>Mitgelieferte Kategorien, die ohne eigene Einstellung im Inventar angeboten werden.</summary>
    public static readonly string[] DefaultInventory = ["household", "electronics", "clothing", "home", "leisure", Other];
    /// <summary>Mitgelieferte Kategorien nur für das Inventar (Namen zum Abgleich mit eigenen Kategorien).</summary>
    private static readonly Dictionary<string, string> FormerNames = new()
        { ["furniture"] = "Möbel", ["appliances"] = "Haushaltsgeräte", ["tools"] = "Werkzeug", ["hobby"] = "Hobby", ["valuables"] = "Schmuck und Wertsachen" };
    /// <summary>Kennungen der mitgelieferten Kategorien, die nur das Inventar kennt.</summary>
    public static IEnumerable<string> InventoryOnlyDefaults => FormerNames.Keys;
    public static readonly string[] InventoryLinkKinds = ["photo", "invoice", "warranty", "manual", "repair", "other"];
    private static readonly string[] Conditions = ["new", "good", "used", "defective"];
    private static readonly string[] Statuses = ["use", "lent", "repair", "gone"];
    private static readonly string[] Reasons = ["sold", "returned", "gifted", "discarded", "lost", "stolen", "inherited"];
    private const string InventoryCategoryKey = "inventory-categories", InventoryAddedKey = "inventory-defaults";

    private const string InventorySchema = """
        CREATE TABLE hh_place (id INTEGER PRIMARY KEY AUTOINCREMENT, household INTEGER NOT NULL, parent INTEGER NULL, name TEXT NOT NULL);
        CREATE INDEX hh_place_h ON hh_place(household);
        CREATE TABLE hh_item (id INTEGER PRIMARY KEY AUTOINCREMENT, household INTEGER NOT NULL, name TEXT NOT NULL, category TEXT NULL,
            manufacturer TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
            props TEXT NOT NULL DEFAULT '[]', author TEXT NOT NULL,
            created INTEGER NOT NULL, modified INTEGER NOT NULL);
        CREATE INDEX hh_item_h ON hh_item(household);
        CREATE TABLE hh_unit (id INTEGER PRIMARY KEY AUTOINCREMENT, household INTEGER NOT NULL, item INTEGER NOT NULL, place INTEGER NULL,
            owner TEXT NOT NULL, serial TEXT NOT NULL DEFAULT '', bought TEXT NULL, price INTEGER NULL, merchant TEXT NOT NULL DEFAULT '',
            warranty TEXT NULL, replacement INTEGER NULL, cond TEXT NULL,
            status TEXT NOT NULL DEFAULT 'use' CHECK(status IN ('use','lent','repair','gone')), reason TEXT NULL, status_date TEXT NULL,
            proceeds INTEGER NULL, parent INTEGER NULL, entry INTEGER NULL, entry_ref TEXT NULL, private INTEGER NOT NULL DEFAULT 0,
            note TEXT NOT NULL DEFAULT '', author TEXT NOT NULL, created INTEGER NOT NULL, modified INTEGER NOT NULL);
        CREATE INDEX hh_unit_h ON hh_unit(household, item);
        CREATE INDEX hh_unit_entry ON hh_unit(household, entry) WHERE entry IS NOT NULL;
        CREATE TABLE hh_item_link (id INTEGER PRIMARY KEY AUTOINCREMENT, household INTEGER NOT NULL, item INTEGER NOT NULL, unit INTEGER NULL,
            kind TEXT NOT NULL, user TEXT NOT NULL, file INTEGER NULL, etag TEXT NULL, dms INTEGER NULL, tresor INTEGER NOT NULL DEFAULT 0,
            name TEXT NOT NULL, mime TEXT NULL, at INTEGER NOT NULL);
        CREATE INDEX hh_item_link_i ON hh_item_link(household, item);
        CREATE TABLE hh_item_event (id INTEGER PRIMARY KEY AUTOINCREMENT, household INTEGER NOT NULL, item INTEGER NOT NULL, unit INTEGER NOT NULL,
            kind TEXT NOT NULL, date TEXT NULL, at INTEGER NOT NULL, user TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}',
            text TEXT NOT NULL DEFAULT '');
        CREATE INDEX hh_item_event_i ON hh_item_event(household, item);
        """;

    private static readonly string[] InventoryTables = ["hh_item_event", "hh_item_link", "hh_unit", "hh_item", "hh_place"];

    private static string Today() => DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    // ---------------- Haushalt auflösen, Benutzer gelöscht ----------------

    private static void DeleteInventory(IServerData t, long household)
    {
        foreach (var table in InventoryTables) t.Execute($"DELETE FROM {table} WHERE household = $h", ("$h", household));
    }

    /// <summary>
    /// Benutzer vom Server gelöscht: seine privaten Exemplare fallen weg, die übrigen eigenen gehen an den Haushalt, Verknüpfungen auf
    /// seine Dateien und Dokumente entfallen. Beim bloßen Austritt bleibt alles liegen: private Exemplare sieht dann niemand, bis der
    /// Benutzer wieder Mitglied ist.
    /// </summary>
    private void ForgetInventory(string user)
    {
        Db.Transaction(t =>
        {
            var own = t.Query($"SELECT {UnitCols} FROM hh_unit", ReadUnit).Where(u => u.Owner.Type == HhParty.Member && u.Owner.User == user).ToList();
            foreach (var u in own)
            {
                if (u.Private) DropUnit(t, u.Household, u.Item, u.Id);
                else t.Execute("UPDATE hh_unit SET owner = $o WHERE id = $i", ("$o", JsonSerializer.Serialize(HhParty.Home, Json)), ("$i", u.Id));
            }
            return t.Execute("DELETE FROM hh_item_link WHERE user = $u", ("$u", user));
        });
    }

    // ---------------- Kategorien ----------------

    /// <summary>Vorgaben nur für das Inventar ergänzen, bis die Liste einmal gespeichert ist; eine gleichnamige eigene zählt dafür.</summary>
    private void AddInventoryDefaults(long h, List<HhCategory> list)
    {
        if (Setting<bool?>(h, InventoryAddedKey) == true) return;
        foreach (var (id, name) in FormerNames)
        {
            var at = list.FindIndex(c => c.Id == id || !c.Income && string.Equals(c.Name, name, StringComparison.OrdinalIgnoreCase));
            if (at < 0) list.Add(new HhCategory(id, null) { InventoryOnly = true });
            else if (list[at].Id != id) list[at] = list[at] with { Inventory = true };
        }
    }

    private readonly Lock _mergeCategories = new();

    /// <summary>
    /// Frühere eigene Liste des Inventars einmal in die Kategorien des Haushalts übernehmen; gleiche Kennung oder gleicher Name
    /// wird zusammengelegt, die Gegenstände ziehen mit.
    /// </summary>
    private void MergeInventoryCategories(long h)
    {
        if (Setting<List<HhCategory>>(h, InventoryCategoryKey) == null) return;
        lock (_mergeCategories)
        {
            if (Setting<List<HhCategory>>(h, InventoryCategoryKey) is not { } old) return;
            var list = StoredCategories(h, false);
            foreach (var c in old)
            {
                var name = c.Name ?? FormerNames.GetValueOrDefault(c.Id);
                var at = list.FindIndex(x => x.Id == c.Id);
                if (at < 0 && name != null) at = list.FindIndex(x => !x.Income && string.Equals(x.Name ?? FormerNames.GetValueOrDefault(x.Id), name, StringComparison.OrdinalIgnoreCase));
                if (at < 0)
                {
                    // Vorgaben behalten ihren übersetzbaren Namen
                    if (name != null) list.Add(new HhCategory(c.Id, c.Name) { Inventory = true, InventoryOnly = true });
                    continue;
                }
                list[at] = list[at] with { Inventory = true };
                if (list[at].Id != c.Id)
                    Db.Execute("UPDATE hh_item SET category = $n WHERE household = $h AND category = $o", ("$n", list[at].Id), ("$h", h), ("$o", c.Id));
            }
            SetCategories(h, list);
            Db.Execute("DELETE FROM hh_settings WHERE household = $h AND key = $k", ("$h", h), ("$k", InventoryCategoryKey));
        }
    }

    /// <summary>Neue Kategorie aus dem Inventar; eine vorhandene gleichen Namens wird auch im Inventar angeboten.</summary>
    public string AddInventoryCategory(long h, string? name)
    {
        var n = (name ?? "").Trim();
        if (n.Length == 0) throw new ArgumentException("Bitte jeder Kategorie einen Namen geben.");
        var list = Categories(h);
        if (list.Count >= 200) throw new ArgumentException("Zu viele Kategorien.");
        var at = list.FindIndex(x => !x.Income && string.Equals(x.Name, n, StringComparison.OrdinalIgnoreCase));
        var id = at < 0 ? "c" + Guid.NewGuid().ToString("N")[..8] : list[at].Id;
        if (at < 0) list.Add(new HhCategory(id, n) { Inventory = true, InventoryOnly = true });
        else list[at] = list[at] with { Inventory = true };
        SetCategories(h, list);
        return id;
    }

    /// <summary>Gegenstände einer entfernten Kategorie stehen ohne Kategorie da.</summary>
    private void ClearItemCategories(long h, List<HhCategory> kept)
    {
        foreach (var id in Db.Query("SELECT DISTINCT category FROM hh_item WHERE household = $h AND category IS NOT NULL", r => r.GetString(0), ("$h", h)))
            if (kept.All(c => c.Id != id)) Db.Execute("UPDATE hh_item SET category = NULL WHERE household = $h AND category = $c", ("$h", h), ("$c", id));
    }

    // ---------------- Orte ----------------

    public List<HhPlace> Places(long h) =>
        Db.Query("SELECT id, parent, name FROM hh_place WHERE household = $h ORDER BY name COLLATE NOCASE, id",
            r => new HhPlace(r.GetInt64(0), r.IsDBNull(1) ? null : r.GetInt64(1), r.GetString(2)), ("$h", h));

    private const int MaxPlaces = 2000, MaxDepth = 12;

    public HhPlace SavePlace(long h, long id, string? name, long? parent, string user)
    {
        var n = (name ?? "").Trim();
        if (n.Length == 0) throw new ArgumentException("Bitte einen Namen angeben.");
        if (n.Length > 80) throw new ArgumentException("Der Name ist zu lang (höchstens 80 Zeichen).");
        var all = Places(h);
        if (id > 0 && all.All(p => p.Id != id)) throw new KeyNotFoundException("Ort nicht gefunden.");
        if (id == 0 && all.Count >= MaxPlaces) throw new ArgumentException("Zu viele Orte.");
        // Vom neuen Elternort zur Wurzel: der Ort selbst darf nicht darunter liegen
        int depth = 1;
        for (var p = parent; p != null; depth++)
        {
            var up = all.FirstOrDefault(x => x.Id == p) ?? throw new KeyNotFoundException("Ort nicht gefunden.");
            if (id > 0 && up.Id == id) throw new ArgumentException("Ein Ort kann nicht unter sich selbst liegen.");
            p = up.Parent;
        }
        if (depth + (id > 0 ? Height(all, id) : 0) > MaxDepth) throw new ArgumentException("Die Orte sind zu tief verschachtelt.");
        if (id > 0) Db.Execute("UPDATE hh_place SET name = $n, parent = $p WHERE id = $i AND household = $h", ("$n", n), ("$p", parent), ("$i", id), ("$h", h));
        else
            id = Db.Transaction(t =>
            {
                t.Execute("INSERT INTO hh_place(household, parent, name) VALUES($h, $p, $n)", ("$h", h), ("$p", parent), ("$n", n));
                return Convert.ToInt64(t.Scalar("SELECT last_insert_rowid()"));
            });
        return new HhPlace(id, parent, n);
    }

    private static int Height(List<HhPlace> all, long id) =>
        all.Where(p => p.Parent == id).Select(p => 1 + Height(all, p.Id)).DefaultIfEmpty(0).Max();

    /// <summary>Ort löschen: Unterorte und Gegenstände rücken eine Ebene nach oben (oberste Ebene: ohne Ort).</summary>
    public void DeletePlace(long h, long id, string user)
    {
        var place = Places(h).FirstOrDefault(p => p.Id == id) ?? throw new KeyNotFoundException("Ort nicht gefunden.");
        var to = PlacePath(Places(h), place.Parent);
        Db.Transaction(t =>
        {
            foreach (var (unit, item) in t.Query("SELECT id, item FROM hh_unit WHERE household = $h AND place = $p", r => (r.GetInt64(0), r.GetInt64(1)), ("$h", h), ("$p", id)))
                AddEvent(t, h, item, unit, "place", Today(), user, new HhEventData(place.Name, to));
            t.Execute("UPDATE hh_unit SET place = $n WHERE household = $h AND place = $p", ("$n", place.Parent), ("$h", h), ("$p", id));
            t.Execute("UPDATE hh_place SET parent = $n WHERE household = $h AND parent = $p", ("$n", place.Parent), ("$h", h), ("$p", id));
            return t.Execute("DELETE FROM hh_place WHERE household = $h AND id = $p", ("$h", h), ("$p", id));
        });
    }

    /// <summary>„Keller › Regal › Kiste 3“, ohne Ort null.</summary>
    public static string? PlacePath(IReadOnlyList<HhPlace> all, long? id)
    {
        var names = new List<string>();
        for (var p = id; p != null && names.Count <= MaxDepth;)
        {
            var x = all.FirstOrDefault(a => a.Id == p);
            if (x == null) break;
            names.Insert(0, x.Name);
            p = x.Parent;
        }
        return names.Count > 0 ? string.Join(" › ", names) : null;
    }

    // ---------------- Gegenstände und Exemplare ----------------

    private const string ItemCols = "id, household, name, category, manufacturer, model, note, author, created, modified, props, note_html";
    private const string UnitCols = "id, household, item, place, owner, serial, bought, price, merchant, warranty, replacement, cond, status, reason, status_date, proceeds, parent, entry, entry_ref, private, author, created, modified, note, note_html";

    private static HhInventoryItem ReadItem(IDataRecord r) => new()
    {
        Id = r.GetInt64(0), Household = r.GetInt64(1), Name = r.GetString(2), Category = r.IsDBNull(3) ? null : r.GetString(3),
        Manufacturer = r.GetString(4), Model = r.GetString(5), Note = r.GetString(6), Author = r.GetString(7), Created = r.GetInt64(8), Modified = r.GetInt64(9),
        Properties = JsonSerializer.Deserialize<List<HhProperty>>(r.GetString(10), Json) ?? [], NoteHtml = r.GetString(11),
    };

    private static HhInventoryUnit ReadUnit(IDataRecord r)
    {
        string? Str(int i) => r.IsDBNull(i) ? null : r.GetString(i);
        long? Num(int i) => r.IsDBNull(i) ? null : r.GetInt64(i);
        return new HhInventoryUnit
        {
            Id = r.GetInt64(0), Household = r.GetInt64(1), Item = r.GetInt64(2), Place = Num(3),
            Owner = JsonSerializer.Deserialize<HhParty>(r.GetString(4), Json)!, Serial = r.GetString(5), Bought = Str(6), Price = Num(7),
            Merchant = r.GetString(8), Warranty = Str(9), Value = Num(10), Condition = Str(11), Status = r.GetString(12), Reason = Str(13),
            StatusDate = Str(14), Proceeds = Num(15), Parent = Num(16), Entry = Num(17), EntryRef = Str(18), Private = r.GetInt64(19) != 0,
            Author = r.GetString(20), Created = r.GetInt64(21), Modified = r.GetInt64(22), Note = r.GetString(23), NoteHtml = r.GetString(24),
        };
    }

    /// <summary>
    /// Was der Benutzer sehen darf: seine sichtbaren Exemplare und die Gegenstände, von denen er mindestens eines sieht. Verweise auf
    /// Hauptstück und Buchung, die es für ihn nicht gibt, fehlen.
    /// </summary>
    private (List<HhInventoryItem> Items, List<HhInventoryUnit> Units) Visible(long h, string user)
    {
        var units = Db.Query($"SELECT {UnitCols} FROM hh_unit WHERE household = $h ORDER BY id", ReadUnit, ("$h", h)).Where(u => u.VisibleTo(user)).ToList();
        var ids = units.Select(u => u.Id).ToHashSet();
        var entries = Db.Query("SELECT id FROM hh_entry WHERE household = $h", r => r.GetInt64(0), ("$h", h)).ToHashSet();
        foreach (var u in units)
        {
            if (u.Parent is { } p && !ids.Contains(p)) u.Parent = null;
            if (u.Entry is { } e && !entries.Contains(e)) { u.Entry = null; u.EntryRef = null; }
        }
        var has = units.Select(u => u.Item).ToHashSet();
        var items = Db.Query($"SELECT {ItemCols} FROM hh_item WHERE household = $h ORDER BY name COLLATE NOCASE, id", ReadItem, ("$h", h))
            .Where(i => has.Contains(i.Id)).ToList();
        return (items, units);
    }

    private HhInventoryUnit StoredUnit(long id) => Db.Query($"SELECT {UnitCols} FROM hh_unit WHERE id = $i", ReadUnit, ("$i", id))[0];

    /// <summary>Gegenstand, den der Benutzer sehen darf; sonst Fehler.</summary>
    public HhInventoryItem InventoryItem(long h, long id, string user) =>
        Visible(h, user).Items.FirstOrDefault(i => i.Id == id) ?? throw new KeyNotFoundException("Gegenstand nicht gefunden.");

    /// <summary>Die Exemplare eines Gegenstands, die der Benutzer sieht.</summary>
    public List<HhInventoryUnit> InventoryUnits(long h, long item, string user)
    {
        var list = Visible(h, user).Units.Where(u => u.Item == item).ToList();
        return list.Count > 0 ? list : throw new KeyNotFoundException("Gegenstand nicht gefunden.");
    }

    public HhInventoryUnit InventoryUnit(long h, long unit, string user) =>
        Visible(h, user).Units.FirstOrDefault(u => u.Id == unit) ?? throw new KeyNotFoundException("Exemplar nicht gefunden.");

    public List<HhInventoryRow> Inventory(long h, string user, HhInventoryFilter f)
    {
        var places = Places(h);
        HashSet<long>? under = null;
        if (f.Place is > 0)
        {
            under = [f.Place.Value];
            while (places.Where(p => p.Parent is { } up && under.Contains(up) && !under.Contains(p.Id)).Select(p => p.Id).ToList() is { Count: > 0 } more)
                under.UnionWith(more);
        }
        var q = (f.Q ?? "").Trim();
        bool Has(params string?[] text) => string.Join("\n", text).Contains(q, StringComparison.CurrentCultureIgnoreCase);
        var (items, units) = Visible(h, user);
        var byItem = units.ToLookup(u => u.Item);
        // Texte aus dem Verlauf; gesucht wird nur in denen der sichtbaren Exemplare
        var texts = Db.Query("SELECT unit, text FROM hh_item_event WHERE household = $h AND text <> ''", r => (Unit: r.GetInt64(0), Text: r.GetString(1)), ("$h", h))
            .ToLookup(x => x.Unit, x => x.Text);
        var rows = new List<HhInventoryRow>();
        foreach (var i in items)
        {
            var archived = byItem[i.Id].All(u => u.Status == "gone");
            if (!string.IsNullOrEmpty(f.Category) && i.Category != f.Category) continue;
            if (f.Status == "archive" && !archived) continue;
            var found = q.Length == 0 || Has([i.Name, i.Manufacturer, i.Model, i.Note, .. i.Properties!.Select(p => p.Value)]);
            var list = byItem[i.Id].Where(u =>
                (f.Place == null || (f.Place == 0 ? u.Place == null : u.Place is { } p && under!.Contains(p))) &&
                (string.IsNullOrEmpty(f.Owner) || OwnerMatches(u.Owner, f.Owner)) &&
                (f.Status is "all" or "archive" || (string.IsNullOrEmpty(f.Status) ? u.Status != "gone" : u.Status == f.Status)) &&
                (found || Has([u.Serial, u.Merchant, u.Owner.Name, PlacePath(places, u.Place), u.Note, .. texts[u.Id]]))).ToList();
            if (list.Count > 0) rows.Add(new HhInventoryRow(i, list, archived));
        }
        return rows;
    }

    private static bool OwnerMatches(HhParty owner, string filter) => filter switch
    {
        "household" => owner.IsHousehold,
        "external" => owner.IsExternal,
        _ => filter.StartsWith("m:") && owner.Type == HhParty.Member && owner.User == filter[2..],
    };

    /// <summary>
    /// Vorhandene Gegenstände (auch aus dem Archiv), die zu Name, Hersteller oder Modell passen - damit nichts doppelt erfasst wird.
    /// Nur, was der Benutzer sehen darf.
    /// </summary>
    public List<HhInventoryRow> Suggest(long h, string user, string? q)
    {
        var words = (q ?? "").Split([' ', ',', '/', '(', ')'], StringSplitOptions.RemoveEmptyEntries).Where(w => w.Length > 2).ToList();
        if (words.Count == 0) return [];
        var (items, units) = Visible(h, user);
        var byItem = units.ToLookup(u => u.Item);
        // Treffer: ein Wort kommt vor; mehr Treffer zuerst
        return items.Select(i => (i, hits: words.Count(w => $"{i.Name} {i.Manufacturer} {i.Model}".Contains(w, StringComparison.CurrentCultureIgnoreCase))))
            .Where(x => x.hits > 0 && x.hits * 2 >= Math.Min(words.Count, 4)).OrderByDescending(x => x.hits).Take(8)
            .Select(x => new HhInventoryRow(x.i, byItem[x.i.Id].ToList(), byItem[x.i.Id].All(u => u.Status == "gone"))).ToList();
    }

    /// <summary>Namen der Eigenschaften, die an sichtbaren Gegenständen vorkommen, je Kategorie - als Vorschläge beim Eintippen.</summary>
    public List<(string? Category, string Name)> PropertyNames(long h, string user) =>
        Visible(h, user).Items.SelectMany(i => i.Properties!.Select(p => (i.Category, p.Name))).Distinct()
            .OrderBy(p => p.Name, StringComparer.CurrentCultureIgnoreCase).ToList();

    private const int MaxProperties = 500;

    /// <summary>Leere Zeilen fallen weg; die Reihenfolge bleibt.</summary>
    private static List<HhProperty> CleanProperties(List<HhProperty> list)
    {
        var clean = list.Where(p => p != null).Select(p => new HhProperty((p.Name ?? "").Trim(), (p.Value ?? "").Trim()))
            .Where(p => p.Name.Length > 0 || p.Value.Length > 0).ToList();
        if (clean.Any(p => p.Name.Length == 0)) throw new ArgumentException("Bitte jeder Eigenschaft einen Namen geben.");
        if (clean.Any(p => p.Name.Length > 80 || p.Value.Length > 500)) throw new ArgumentException("Eine Eigenschaft ist zu lang.");
        if (clean.Count > MaxProperties) throw new ArgumentException("Zu viele Eigenschaften.");
        return clean;
    }

    private static string? CleanDay(string? d)
    {
        if (string.IsNullOrWhiteSpace(d)) return null;
        return ValidDate(d) ? d : throw new ArgumentException("Bitte ein gültiges Datum angeben.");
    }

    private static long? CleanCents(long? v) => v switch
    {
        < 0 => throw new ArgumentException("Der Betrag darf nicht negativ sein."),
        > 100_000_000_00 => throw new ArgumentException("Der Betrag ist zu groß."),
        _ => v,
    };

    private const int MaxText = 20_000;

    /// <summary>Mehrzeiliger Text (Notiz, Verlauf).</summary>
    private static string CleanText(string? text, string tooLong)
    {
        var t = (text ?? "").Trim();
        return t.Length <= MaxText ? t : throw new ArgumentException(tooLong);
    }

    /// <summary>
    /// Notiz mit Formatierung: HTML bereinigt, Note wird dessen reiner Text (Links mit Ziel, wenn der Linktext anders lautet). Ohne
    /// HTML (Programme ohne Formatierung) bleibt die gespeicherte Formatierung, solange der Text gleich ist.
    /// </summary>
    internal static (string Note, string Html) CleanNote(string? note, string? html, string? storedNote, string? storedHtml)
    {
        if (html == null)
        {
            var plain = CleanText(note, "Die Notiz ist zu lang.");
            return (plain, plain == storedNote ? storedHtml ?? "" : "");
        }
        if (html.Length > MaxText * 5) throw new ArgumentException("Die Notiz ist zu lang.");
        var clean = DmOffice.Journal.JournalHtml.Clean(html);
        if (clean.Length == 0) return (CleanText(note, "Die Notiz ist zu lang."), "");
        var withTargets = System.Text.RegularExpressions.Regex.Replace(clean, @"<a\b[^>]*?href=""([^""]*)""[^>]*>(.*?)</a>", m =>
        {
            var href = System.Net.WebUtility.HtmlDecode(m.Groups[1].Value);
            var text = System.Net.WebUtility.HtmlDecode(System.Text.RegularExpressions.Regex.Replace(m.Groups[2].Value, "<[^>]+>", "")).Trim();
            var bare = System.Text.RegularExpressions.Regex.Replace(href, @"^(?:mailto:|https?://)", "").TrimEnd('/');
            return text.Length == 0 || text == href || text.TrimEnd('/') == bare || text == "www." + bare.Replace("www.", "")
                ? System.Net.WebUtility.HtmlEncode(text.Length == 0 ? href : text)
                : m.Groups[2].Value + " (" + System.Net.WebUtility.HtmlEncode(href) + ")";
        }, System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.Singleline);
        // Ein Absatz (div, p) direkt hinter Text beginnt eine neue Zeile; Plain trennt sonst nur hinter dem Absatz
        withTargets = System.Text.RegularExpressions.Regex.Replace(withTargets, @"(?<!</(?:div|p|h1|h2|h3|blockquote|ul|ol|li)>|<br\s*/?>)(?=<(?:div|p)\b)", "<br>",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        return (CleanText(DmOffice.Journal.JournalHtml.Plain(withTargets), "Die Notiz ist zu lang."), clean);
    }

    private void CleanItem(long h, HhInventoryItem i, HhInventoryItem? stored = null)
    {
        i.Household = h;
        i.Name = (i.Name ?? "").Trim();
        if (i.Name.Length == 0) throw new ArgumentException("Bitte einen Namen angeben.");
        if (i.Name.Length > 200) throw new ArgumentException("Der Name ist zu lang (höchstens 200 Zeichen).");
        i.Manufacturer = Clip(i.Manufacturer, 120) ?? "";
        i.Model = Clip(i.Model, 120) ?? "";
        (i.Note, i.NoteHtml) = CleanNote(i.Note, i.NoteHtml, stored?.Note, stored?.NoteHtml);
        if (i.Category != null && Categories(h).All(c => c.Id != i.Category)) i.Category = null;
        if (i.Properties != null) i.Properties = CleanProperties(i.Properties);
    }

    /// <summary>Exemplar prüfen und vervollständigen. old: der Stand, den der Benutzer sieht (null = neu). Ändert nichts an der Datenbank.</summary>
    private void CleanUnit(HhHousehold h, HhInventoryUnit u, HhInventoryUnit? old, string user, bool fromEntry)
    {
        // Gespeicherte Werte, auch Verweise, die der Benutzer nicht sieht
        var stored = old == null ? null : StoredUnit(old.Id);
        u.Id = old?.Id ?? 0;
        u.Household = h.Id;
        u.Serial = Clip(u.Serial, 120) ?? "";
        u.Merchant = Clip(u.Merchant, 120) ?? "";
        (u.Note, u.NoteHtml) = CleanNote(u.Note, u.NoteHtml, stored?.Note, stored?.NoteHtml);
        u.EventText = CleanText(u.EventText, "Der Text ist zu lang.");
        u.Bought = CleanDay(u.Bought);
        u.Warranty = CleanDay(u.Warranty);
        u.Price = CleanCents(u.Price);
        u.Value = CleanCents(u.Value);
        u.Proceeds = CleanCents(u.Proceeds);
        if (u.Condition != null && !Conditions.Contains(u.Condition)) u.Condition = null;
        if (string.IsNullOrEmpty(u.Status)) u.Status = "use";
        if (!Statuses.Contains(u.Status)) throw new ArgumentException("Unbekannter Status.");
        if (u.Status != "gone") { u.Reason = null; u.Proceeds = null; }
        else if (u.Reason == null || !Reasons.Contains(u.Reason)) throw new ArgumentException("Bitte einen Grund für das Ausscheiden angeben.");
        if (u.Place != null && Places(h.Id).All(p => p.Id != u.Place)) throw new KeyNotFoundException("Ort nicht gefunden.");

        // Eigentümer: ein unverändertes früheres Mitglied bleibt stehen
        var owner = u.Owner ?? HhParty.Home;
        u.Owner = old != null && owner.Type == HhParty.Member && old.Owner.Type == HhParty.Member && owner.User == old.Owner.User ? old.Owner : CleanParty(h, owner);
        if (u.Private)
        {
            if (!(u.Owner.Type == HhParty.Member && u.Owner.User == user)) throw new ArgumentException("Privat sind nur eigene Gegenstände.");
            // Fremde Einträge lassen sich nicht an sich ziehen und verstecken
            if (old is { Private: false } && old.Author != user && !(old.Owner.Type == HhParty.Member && old.Owner.User == user))
                throw new UnauthorizedAccessException("Privat aktivieren kann nur, wem der Gegenstand gehört oder wer ihn angelegt hat.");
        }

        if (u.Parent != null)
        {
            var visible = Visible(h.Id, user).Units;
            var seen = new HashSet<long>();
            for (var p = u.Parent; p != null && seen.Add(p.Value);)
            {
                var up = visible.FirstOrDefault(x => x.Id == p) ?? (p == u.Parent ? throw new KeyNotFoundException("Exemplar nicht gefunden.") : null);
                if (u.Id > 0 && p == u.Id) throw new ArgumentException("Ein Gegenstand kann nicht sein eigenes Zubehör sein.");
                p = up?.Parent;
            }
        }
        // Hauptstück, das der Speichernde nicht sieht (privat): bleibt
        else if (stored?.Parent is { } hidden && old!.Parent == null && Visible(h.Id, user).Units.All(x => x.Id != hidden)) u.Parent = hidden;

        if (!fromEntry) { u.Entry = stored?.Entry; u.EntryRef = stored?.EntryRef; }
        u.Item = stored?.Item ?? u.Item;
        u.Author = stored?.Author ?? user;
        var statusChanged = old == null ? u.Status != "use" : old.Status != u.Status || old.Reason != u.Reason;
        var statusDate = CleanDay(u.StatusDate);
        // Der Tag des Ausscheidens darf fehlen; ein Tag aus dem vorigen Status zählt dabei nicht
        if (u.Status == "gone") u.StatusDate = old != null && old.Status != "gone" && statusDate == old.StatusDate ? null : statusDate;
        // Sonst: ohne eigene Angabe zählt heute; ohne Wechsel bleibt der Tag (auf Wunsch geändert)
        else u.StatusDate = statusChanged ? (statusDate == null || statusDate == old?.StatusDate ? Today() : statusDate) : u.Status == "use" ? null : statusDate ?? old?.StatusDate;
    }

    private static (string, object?)[] UnitArgs(HhInventoryUnit u, long now) =>
    [
        ("$h", u.Household), ("$it", u.Item), ("$pl", u.Place), ("$o", JsonSerializer.Serialize(u.Owner, Json)), ("$se", u.Serial), ("$b", u.Bought), ("$pr", u.Price),
        ("$me", u.Merchant), ("$w", u.Warranty), ("$v", u.Value), ("$co", u.Condition), ("$st", u.Status), ("$re", u.Reason), ("$sd", u.StatusDate), ("$ps", u.Proceeds),
        ("$pa", u.Parent), ("$en", u.Entry), ("$er", u.EntryRef), ("$pv", u.Private ? 1 : 0), ("$au", u.Author), ("$now", now), ("$i", u.Id), ("$nt", u.Note), ("$nh", u.NoteHtml ?? ""),
    ];

    private static long InsertUnit(IServerData t, HhInventoryUnit u, List<HhPlace> places, string user)
    {
        t.Execute("""
            INSERT INTO hh_unit(household, item, place, owner, serial, bought, price, merchant, warranty, replacement, cond, status, reason, status_date, proceeds,
                parent, entry, entry_ref, private, author, created, modified, note, note_html)
            VALUES($h,$it,$pl,$o,$se,$b,$pr,$me,$w,$v,$co,$st,$re,$sd,$ps,$pa,$en,$er,$pv,$au,$now,$now,$nt,$nh)
            """, UnitArgs(u, Now));
        var id = Convert.ToInt64(t.Scalar("SELECT last_insert_rowid()"));
        AddEvent(t, u.Household, u.Item, id, "acquired", u.Bought, user, new HhEventData(To: PlacePath(places, u.Place)));
        if (u.Status != "use") AddEvent(t, u.Household, u.Item, id, "status", u.StatusDate, user, new HhEventData("use", u.Status, u.Reason), u.EventText);
        return id;
    }

    private static void UpdateUnit(IServerData t, HhInventoryUnit u, HhInventoryUnit old, List<HhPlace> places, string user)
    {
        t.Execute("""
            UPDATE hh_unit SET place=$pl, owner=$o, serial=$se, bought=$b, price=$pr, merchant=$me, warranty=$w, replacement=$v, cond=$co, status=$st,
                reason=$re, status_date=$sd, proceeds=$ps, parent=$pa, entry=$en, entry_ref=$er, private=$pv, note=$nt, note_html=$nh, modified=$now WHERE id=$i AND household=$h
            """, UnitArgs(u, Now));
        if (old.Bought != u.Bought)
            t.Execute("UPDATE hh_item_event SET date = $d WHERE household = $h AND unit = $i AND kind = 'acquired'", ("$d", u.Bought), ("$h", u.Household), ("$i", u.Id));
        if (old.Place != u.Place) AddEvent(t, u.Household, u.Item, u.Id, "place", Today(), user, new HhEventData(PlacePath(places, old.Place), PlacePath(places, u.Place)));
        if (old.Status != u.Status)
            AddEvent(t, u.Household, u.Item, u.Id, "status", u.Status == "use" ? Today() : u.StatusDate, user, new HhEventData(old.Status, u.Status, u.Reason), u.EventText);
        // Berichtigter Grund oder Tag: der vorhandene Eintrag ändert sich, sein Text bleibt
        else if (u.Status != "use" && (old.Reason != u.Reason || old.StatusDate != u.StatusDate))
            foreach (var (id, data) in t.Query("SELECT id, data FROM hh_item_event WHERE household = $h AND unit = $i AND kind = 'status' ORDER BY id DESC LIMIT 1",
                r => (r.GetInt64(0), r.GetString(1)), ("$h", u.Household), ("$i", u.Id)))
                t.Execute("UPDATE hh_item_event SET date = $d, data = $x WHERE id = $e", ("$d", u.StatusDate), ("$e", id),
                    ("$x", JsonSerializer.Serialize((JsonSerializer.Deserialize<HhEventData>(data, Json) ?? new()) with { Reason = u.Reason }, Json)));
    }

    private const int MaxUnits = 200;

    /// <summary>Neuer Gegenstand mit seinen ersten Exemplaren (count gleiche Stücke; eine Seriennummer gibt es nur bei einem).</summary>
    public HhInventoryItem CreateInventoryItem(HhHousehold h, HhInventoryItem item, HhInventoryUnit? unit, int count, string user)
    {
        CleanItem(h.Id, item);
        unit ??= new HhInventoryUnit();
        CheckCount(count, 0);
        CleanUnit(h, unit, null, user, fromEntry: false);
        var places = Places(h.Id);
        var id = Db.Transaction(t =>
        {
            t.Execute("INSERT INTO hh_item(household, name, category, manufacturer, model, note, note_html, props, author, created, modified) VALUES($h,$n,$c,$ma,$mo,$no,$nh,$pp,$au,$now,$now)",
                ("$h", h.Id), ("$n", item.Name), ("$c", item.Category), ("$ma", item.Manufacturer), ("$mo", item.Model), ("$no", item.Note), ("$nh", item.NoteHtml ?? ""),
                ("$pp", JsonSerializer.Serialize(item.Properties ?? [], Json)), ("$au", user), ("$now", Now));
            var added = Convert.ToInt64(t.Scalar("SELECT last_insert_rowid()"));
            unit.Item = added;
            if (count > 1) unit.Serial = "";
            for (var n = 0; n < count; n++) InsertUnit(t, unit, places, user);
            return added;
        });
        return InventoryItem(h.Id, id, user);
    }

    private static void CheckCount(int count, int present)
    {
        if (count < 1 || count + present > MaxUnits) throw new ArgumentException($"Ein Gegenstand hat 1 bis {MaxUnits} Exemplare.");
    }

    /// <summary>Weitere Exemplare eines Gegenstands anlegen (auch „Wieder anschaffen“: frühere Exemplare bleiben unverändert).</summary>
    public List<HhInventoryUnit> AddUnits(HhHousehold h, long item, HhInventoryUnit unit, int count, string user)
    {
        InventoryItem(h.Id, item, user);
        var present = Convert.ToInt32(Db.Scalar("SELECT COUNT(*) FROM hh_unit WHERE item = $i", ("$i", item)));
        CheckCount(count, present);
        unit.Item = item;
        CleanUnit(h, unit, null, user, fromEntry: false);
        if (count > 1) unit.Serial = "";
        var places = Places(h.Id);
        var ids = Db.Transaction(t => Enumerable.Range(0, count).Select(_ => InsertUnit(t, unit, places, user)).ToList());
        return InventoryUnits(h.Id, item, user).Where(u => ids.Contains(u.Id)).ToList();
    }

    /// <summary>Angaben zum Gegenstand ändern, auf Wunsch zusammen mit einem seiner Exemplare (beides oder nichts).</summary>
    public HhInventoryItem SaveInventoryItem(HhHousehold h, HhInventoryItem item, string user, HhInventoryUnit? unit = null)
    {
        var stored = InventoryItem(h.Id, item.Id, user);
        item.Properties ??= stored.Properties;
        CleanItem(h.Id, item, stored);
        HhInventoryUnit? old = null;
        if (unit != null)
        {
            old = InventoryUnit(h.Id, unit.Id, user);
            if (old.Item != item.Id) throw new KeyNotFoundException("Exemplar nicht gefunden.");
            CleanUnit(h, unit, old, user, fromEntry: false);
        }
        var places = Places(h.Id);
        Db.Transaction(t =>
        {
            t.Execute("UPDATE hh_item SET name=$n, category=$c, manufacturer=$ma, model=$mo, note=$no, note_html=$nh, props=$pp, modified=$now WHERE id=$i AND household=$h",
                ("$h", h.Id), ("$n", item.Name), ("$c", item.Category), ("$ma", item.Manufacturer), ("$mo", item.Model), ("$no", item.Note), ("$nh", item.NoteHtml ?? ""),
                ("$pp", JsonSerializer.Serialize(item.Properties, Json)), ("$now", Now), ("$i", item.Id));
            if (unit != null) UpdateUnit(t, unit, old!, places, user);
            return 0;
        });
        return InventoryItem(h.Id, item.Id, user);
    }

    /// <summary>Kategorie mehrerer Gegenstände setzen (null = ohne); alle müssen für den Benutzer sichtbar sein, sonst ändert sich nichts.</summary>
    public void SetItemCategory(long h, IReadOnlyList<long> items, string? category, string user)
    {
        if (string.IsNullOrEmpty(category)) category = null;
        else if (Categories(h).All(c => c.Id != category)) throw new KeyNotFoundException("Kategorie nicht gefunden.");
        var visible = Visible(h, user).Items.Select(i => i.Id).ToHashSet();
        if (!items.All(visible.Contains)) throw new KeyNotFoundException("Gegenstand nicht gefunden.");
        Db.Transaction(t =>
        {
            foreach (var id in items.Distinct())
                t.Execute("UPDATE hh_item SET category = $c, modified = $now WHERE id = $i AND household = $h", ("$c", category), ("$now", Now), ("$i", id), ("$h", h));
            return 0;
        });
    }

    public HhInventoryUnit SaveUnit(HhHousehold h, HhInventoryUnit unit, string user)
    {
        var old = InventoryUnit(h.Id, unit.Id, user);
        CleanUnit(h, unit, old, user, fromEntry: false);
        var places = Places(h.Id);
        Db.Transaction(t => { UpdateUnit(t, unit, old, places, user); return 0; });
        return InventoryUnit(h.Id, unit.Id, user);
    }

    private static void AddEvent(IServerData t, long h, long item, long unit, string kind, string? date, string user, HhEventData data, string? text = null) =>
        t.Execute("INSERT INTO hh_item_event(household, item, unit, kind, date, at, user, data, text) VALUES($h, $i, $n, $k, $d, $a, $u, $x, $t)",
            ("$h", h), ("$i", item), ("$n", unit), ("$k", kind), ("$d", date), ("$a", Now), ("$u", user), ("$x", JsonSerializer.Serialize(data, Json)), ("$t", text ?? ""));

    /// <summary>Freien Text eines Verlaufseintrags ändern; nur bei Exemplaren, die der Benutzer sieht.</summary>
    public void SetEventText(long h, long id, string? text, string user)
    {
        var unit = Db.Query("SELECT unit FROM hh_item_event WHERE household = $h AND id = $i", r => r.GetInt64(0), ("$h", h), ("$i", id));
        if (unit.Count == 0 || Visible(h, user).Units.All(u => u.Id != unit[0])) throw new KeyNotFoundException("Eintrag nicht gefunden.");
        Db.Execute("UPDATE hh_item_event SET text = $t WHERE household = $h AND id = $i", ("$t", CleanText(text, "Der Text ist zu lang.")), ("$h", h), ("$i", id));
    }

    /// <summary>
    /// Gegenstand löschen: alle Exemplare, die der Benutzer sieht. Private Exemplare anderer bleiben samt dem Gegenstand für ihre
    /// Eigentümer. Dateien bleiben in „Meine Dateien“, Zubehör bleibt als eigenes Exemplar.
    /// </summary>
    public void DeleteInventoryItem(long h, long id, string user)
    {
        var units = InventoryUnits(h, id, user);
        Db.Transaction(t => { foreach (var u in units) DropUnit(t, h, id, u.Id); return 0; });
    }

    public void DeleteUnit(long h, long unit, string user)
    {
        var u = InventoryUnit(h, unit, user);
        Db.Transaction(t => { DropUnit(t, h, u.Item, u.Id); return 0; });
    }

    /// <summary>Exemplar mit Verlauf und Verknüpfungen entfernen; ohne Exemplar entfällt auch der Gegenstand.</summary>
    private static void DropUnit(IServerData t, long h, long item, long unit)
    {
        var args = new (string, object?)[] { ("$h", h), ("$i", item), ("$u", unit) };
        t.Execute("DELETE FROM hh_item_event WHERE household = $h AND unit = $u", args);
        t.Execute("DELETE FROM hh_item_link WHERE household = $h AND unit = $u", args);
        t.Execute("UPDATE hh_unit SET parent = NULL WHERE household = $h AND parent = $u", args);
        t.Execute("DELETE FROM hh_unit WHERE household = $h AND id = $u", args);
        if (Convert.ToInt64(t.Scalar("SELECT COUNT(*) FROM hh_unit WHERE item = $i", ("$i", item))) > 0) return;
        t.Execute("DELETE FROM hh_item_link WHERE household = $h AND item = $i", args);
        t.Execute("DELETE FROM hh_item WHERE household = $h AND id = $i", args);
    }

    /// <summary>Verlauf der Exemplare, die der Benutzer sieht, neueste zuerst; ohne Tag steht das Anschaffen unten, alles andere oben.</summary>
    public List<HhInventoryEvent> InventoryEvents(long h, long item, string user)
    {
        var units = InventoryUnits(h, item, user).Select(u => u.Id).ToHashSet();
        return Db.Query("SELECT id, item, unit, kind, date, at, user, data, text FROM hh_item_event WHERE household = $h AND item = $i " +
            "ORDER BY COALESCE(date, CASE kind WHEN 'acquired' THEN '' ELSE '9999' END) DESC, id DESC",
            r => new HhInventoryEvent(r.GetInt64(0), r.GetInt64(1), r.GetInt64(2), r.GetString(3), r.IsDBNull(4) ? null : r.GetString(4), r.GetInt64(5), r.GetString(6),
                JsonSerializer.Deserialize<HhEventData>(r.GetString(7), Json) ?? new(), r.GetString(8)), ("$h", h), ("$i", item))
            .Where(e => units.Contains(e.Unit)).ToList();
    }

    // ---------------- Fotos und Dokumente ----------------

    private const string LinkCols = "id, item, unit, kind, user, file, etag, dms, tresor, name, mime, at";

    private static HhInventoryLink ReadLink(IDataRecord r) => new(r.GetInt64(0), r.GetInt64(1), r.IsDBNull(2) ? null : r.GetInt64(2), r.GetString(3), r.GetString(4),
        r.IsDBNull(5) ? null : r.GetInt64(5), r.IsDBNull(6) ? null : r.GetString(6), r.IsDBNull(7) ? null : r.GetInt64(7), r.GetInt64(8) != 0,
        r.GetString(9), r.IsDBNull(10) ? null : r.GetString(10), r.GetInt64(11));

    /// <summary>Dateien des Gegenstands und der Exemplare, die der Benutzer sieht.</summary>
    public List<HhInventoryLink> InventoryLinks(long h, long item, string user)
    {
        var units = InventoryUnits(h, item, user).Select(u => u.Id).ToHashSet();
        return Db.Query($"SELECT {LinkCols} FROM hh_item_link WHERE household = $h AND item = $i ORDER BY id", ReadLink, ("$h", h), ("$i", item))
            .Where(l => l.Unit == null || units.Contains(l.Unit.Value)).ToList();
    }

    /// <summary>Alle Verknüpfungen des Haushalts je Gegenstand (für die Vorschaubilder der Liste; die Sichtbarkeit prüft der Aufrufer).</summary>
    internal ILookup<long, HhInventoryLink> AllInventoryLinks(long h) =>
        Db.Query($"SELECT {LinkCols} FROM hh_item_link WHERE household = $h ORDER BY id", ReadLink, ("$h", h)).ToLookup(l => l.Item);

    /// <summary>
    /// Gegenstände, mit denen der Benutzer ein Dokument aus seinem DMS (bzw. seinem Tresor) verknüpft hat: nur Haushalte, in denen er aktives
    /// Mitglied ist, nur seine eigenen Verknüpfungen und nur Gegenstände und Exemplare, die er sieht. Für den Sprung aus dem DMS ins Inventar.
    /// </summary>
    public List<(HhHousehold Household, HhInventoryItem Item)> ItemsOfDocument(string user, long doc, bool tresor)
    {
        var result = new List<(HhHousehold, HhInventoryItem)>();
        foreach (var h in Of(user).Where(x => x.Members.Any(m => m.User == user && m.State == Active)))
        {
            var links = Db.Query("SELECT item, unit FROM hh_item_link WHERE household = $h AND user = $u AND dms = $d AND tresor = $t",
                r => (Item: r.GetInt64(0), Unit: r.IsDBNull(1) ? (long?)null : r.GetInt64(1)), ("$h", h.Id), ("$u", user), ("$d", doc), ("$t", tresor ? 1 : 0));
            if (links.Count == 0) continue;
            var (items, units) = Visible(h.Id, user);
            var unitIds = units.Select(u => u.Id).ToHashSet();
            foreach (var item in items.Where(i => links.Any(l => l.Item == i.Id && (l.Unit == null || unitIds.Contains(l.Unit.Value))))
                         .OrderBy(i => i.Name, StringComparer.CurrentCultureIgnoreCase))
                result.Add((h, item));
        }
        return result;
    }

    public HhInventoryLink InventoryLink(long h, long item, long link, string user) =>
        InventoryLinks(h, item, user).FirstOrDefault(l => l.Id == link) ?? throw new KeyNotFoundException("Datei nicht gefunden.");

    private const int MaxLinks = 200;

    /// <summary>Gegenstand sichtbar und, falls angegeben, das Exemplar sichtbar und von diesem Gegenstand.</summary>
    public void CheckTarget(long h, long item, long? unit, string user)
    {
        if (InventoryUnits(h, item, user) is var units && unit != null && units.All(u => u.Id != unit)) throw new KeyNotFoundException("Exemplar nicht gefunden.");
    }

    private HhInventoryLink AddLink(long h, long item, long? unit, string? kind, string user, long? file, string? etag, long? dms, bool tresor, string name, string? mime)
    {
        CheckTarget(h, item, unit, user);
        var links = InventoryLinks(h, item, user);
        var k = InventoryLinkKinds.Contains(kind) ? kind! : "other";
        var same = links.FirstOrDefault(l => l.Unit == unit && l.User == user && l.File == file && l.Dms == dms && l.Tresor == tresor && l.Etag == etag && l.Kind == k);
        if (same != null) return same;
        if (links.Count >= MaxLinks) throw new ArgumentException("Zu viele Dateien an diesem Gegenstand.");
        return Db.Transaction(t => InsertLink(t, h, item, unit, k, user, file, etag, dms, tresor, name, mime));
    }

    private static HhInventoryLink InsertLink(IServerData t, long h, long item, long? unit, string kind, string user, long? file, string? etag, long? dms, bool tresor,
        string name, string? mime)
    {
        var at = Now;
        t.Execute("INSERT INTO hh_item_link(household, item, unit, kind, user, file, etag, dms, tresor, name, mime, at) VALUES($h,$i,$n2,$k,$u,$f,$e,$d,$t,$n,$m,$a)",
            ("$h", h), ("$i", item), ("$n2", unit), ("$k", kind), ("$u", user), ("$f", file), ("$e", etag), ("$d", dms), ("$t", tresor ? 1 : 0), ("$n", name), ("$m", mime), ("$a", at));
        return new HhInventoryLink(Convert.ToInt64(t.Scalar("SELECT last_insert_rowid()")), item, unit, kind, user, file, etag, dms, tresor, name, mime, at);
    }

    /// <summary>
    /// Eigene Datei verknüpfen. <paramref name="own"/> ist die Datenbank von <paramref name="user"/>; der Pfad gilt nur darin - an Dateien
    /// anderer führt kein Weg (eine fileid vom Client nimmt der Server nicht an).
    /// </summary>
    public HhInventoryLink LinkFile(long h, long item, long? unit, string? kind, string user, UserDb own, string? path)
    {
        CheckTarget(h, item, unit, user);
        var f = FileStore.Get(own, FileStore.Normalize(path ?? ""));
        if (f == null || f.IsDir || f.FileId <= 0) throw new KeyNotFoundException("Datei nicht gefunden.");
        if (kind == "photo" && !IsPicture(f)) throw new ArgumentException("Als Foto lassen sich nur Bilder verwenden.");
        // Ohne Angabe: Bilder sind Fotos
        if (string.IsNullOrEmpty(kind)) kind = IsPicture(f) ? "photo" : "other";
        return AddLink(h, item, unit, kind, user, f.FileId, f.Etag, null, false, f.Name, f.Mime);
    }

    /// <summary>Eigenes Dokument aus dem DMS verknüpfen; dass es dem Benutzer gehört, prüft der Aufrufer (er liest es aus dessen DMS).</summary>
    public HhInventoryLink LinkDocument(long h, long item, long? unit, string? kind, string user, long doc, bool tresor, string title) =>
        AddLink(h, item, unit, kind == "photo" ? "other" : kind, user, null, null, doc, tresor, Clip(title, 200) ?? "", null);

    internal static bool IsPicture(FileEntry f) => Thumbs.KindOf(f.Name, f.Mime) == Thumbs.Kind.Image;

    /// <summary>Art und Zugehörigkeit (Gegenstand oder Exemplar) einer Verknüpfung ändern.</summary>
    public void SetInventoryLink(long h, long item, long link, string? kind, long? unit, string user)
    {
        var l = InventoryLink(h, item, link, user);
        CheckTarget(h, item, unit, user);
        if (!InventoryLinkKinds.Contains(kind)) throw new ArgumentException("Unbekannte Art.");
        if (kind == "photo" && (l.Dms != null || Thumbs.KindOf(l.Name, l.Mime) != Thumbs.Kind.Image)) throw new ArgumentException("Als Foto lassen sich nur Bilder verwenden.");
        Db.Execute("UPDATE hh_item_link SET kind = $k, unit = $u WHERE household = $h AND item = $i AND id = $l",
            ("$k", kind), ("$u", unit), ("$h", h), ("$i", item), ("$l", link));
    }

    public void DeleteInventoryLink(long h, long item, long link, string user)
    {
        InventoryLink(h, item, link, user);
        Db.Execute("DELETE FROM hh_item_link WHERE household = $h AND item = $i AND id = $l", ("$h", h), ("$i", item), ("$l", link));
    }

    /// <summary>
    /// Datei hinter einer Verknüpfung, so wie <paramref name="viewer"/> sie bekommt. Andere als der Besitzer nur, solange er aktives Mitglied
    /// ist und der Inhalt noch der verknüpfte ist. <paramref name="ownerDb"/> ist die Datenbank des Besitzers.
    /// </summary>
    internal static FileEntry? LinkedFile(HhHousehold h, HhInventoryLink l, UserDb ownerDb, string viewer)
    {
        if (l.File is not { } id || FileStore.ById(ownerDb, id) is not { IsDir: false } f) return null;
        if (viewer == l.User) return f;
        return h.Members.Any(m => m.User == l.User && m.State == Active) && f.Etag == l.Etag ? f : null;
    }

    // ---------------- Übernahme aus einer Buchung ----------------

    /// <summary>Beim erneuten Speichern einer Buchung: Kennzeichen übernommener Positionen behalten, auch wenn ein Client sie nicht mitschickt.</summary>
    private static void KeepRefs(List<HhItem> old, List<HhItem> items)
    {
        var free = old.Where(o => o.Ref != null).ToList();
        // Zuerst die mitgeschickten; ein unbekanntes oder doppeltes Kennzeichen fällt weg
        foreach (var it in items.Where(i => i.Ref != null))
            if (free.FirstOrDefault(o => o.Ref == it.Ref) is { } hit) free.Remove(hit);
            else it.Ref = null;
        foreach (var same in new Func<HhItem, HhItem, bool>[] { (o, i) => o.Name == i.Name && o.Amount == i.Amount, (o, i) => o.Name == i.Name })
            foreach (var it in items.Where(i => i.Ref == null))
                if (free.FirstOrDefault(o => same(o, it)) is { } hit) { it.Ref = hit.Ref; free.Remove(hit); }
    }

    /// <summary>Positionen der Buchung, die schon im Inventar stehen - nur Exemplare, die der Benutzer sieht.</summary>
    public List<(string Ref, long Item)> TakenPositions(long h, long entry, string user) =>
        Visible(h, user).Units.Where(u => u.Entry == entry && u.EntryRef != null).Select(u => (u.EntryRef!, u.Item)).Distinct().ToList();

    /// <summary>
    /// Position einer gespeicherten Buchung ins Inventar übernehmen: als neuer Gegenstand (<paramref name="item"/> null) oder als weitere
    /// Exemplare eines vorhandenen; mit <paramref name="again"/> (früheres Exemplar) gelten dessen Eigentümer, Privat und Ort. Vorhandene
    /// Exemplare werden nie geändert. Ganze Stückzahlen ergeben je Stück ein Exemplar, der Betrag verteilt sich darauf.
    /// <paramref name="receipt"/> (der Beleg, den der Benutzer sehen darf) hängt als Rechnung daran. Steht die Position schon im Inventar,
    /// kommt dieser Gegenstand zurück.
    /// </summary>
    public (long Item, string Ref, bool Added) TakeOver(HhHousehold h, long entry, int index, string? posRef, string? name, long amount, string user,
        (string User, FileEntry File)? receipt, long? item = null, long? again = null)
    {
        var e = Entry(h.Id, entry);
        bool Same(HhItem p) => p.Name == (name ?? "").Trim() && p.Amount == amount;
        var at = posRef != null ? e.Items.FindIndex(p => p.Ref == posRef) : -1;
        if (at < 0) at = index >= 0 && index < e.Items.Count && Same(e.Items[index]) ? index : e.Items.FindIndex(Same);
        if (at < 0) throw new ArgumentException("Diese Position steht so nicht in der gespeicherten Buchung. Sie lässt sich nach dem Speichern der Buchung übernehmen.");
        var pos = e.Items[at];
        if (e.Kind != "expense" || pos.Kind != "item" || pos.Amount < 0 || pos.Name.Length == 0)
            throw new ArgumentException("Diese Position lässt sich nicht ins Inventar übernehmen.");
        if (pos.Ref is { } known && TakenPositions(h.Id, entry, user).FirstOrDefault(x => x.Ref == known) is { Item: > 0 } taken)
            return (taken.Item, known, false);
        // Stückzahl nur bei ganzen Stück (nicht bei Gewicht oder Volumen)
        var pieces = pos.Qty is { } qty && qty >= 2 && qty <= MaxUnits && qty == Math.Truncate(qty)
            && (pos.Unit?.Trim().TrimEnd('.').ToLowerInvariant() is null or "" or "x" or "st" or "stk" or "stück") ? (int)qty : 1;

        var unit = new HhInventoryUnit();
        HhInventoryItem? fresh = null;
        if (item is { } id)
        {
            var units = InventoryUnits(h.Id, id, user);
            CheckCount(pieces, Convert.ToInt32(Db.Scalar("SELECT COUNT(*) FROM hh_unit WHERE item = $i", ("$i", id))));
            if (again is { } former)
            {
                unit = (units.FirstOrDefault(u => u.Id == former) ?? throw new KeyNotFoundException("Exemplar nicht gefunden.")).Again();
                // Früheres Mitglied als Eigentümer: das neue Stück gehört dem Haushalt
                if (unit.Owner.Type == HhParty.Member && h.Members.All(m => m.User != unit.Owner.User || m.State != Active)) unit.Owner = HhParty.Home;
            }
            unit.Item = id;
        }
        else
        {
            fresh = new HhInventoryItem { Name = pos.Name, Category = Categories(h.Id).Any(c => c.Id == pos.Category && c.Inventory == true) ? pos.Category : null };
            CleanItem(h.Id, fresh);
        }
        if (pos.Ref == null)
        {
            pos.Ref = Guid.NewGuid().ToString("N")[..12];
            Db.Execute("UPDATE hh_entry SET items = $it WHERE id = $i AND household = $h", ("$it", JsonSerializer.Serialize(e.Items, Json)), ("$i", entry), ("$h", h.Id));
        }
        unit.Bought = e.Date;
        unit.Merchant = e.Party ?? "";
        unit.Entry = entry;
        unit.EntryRef = pos.Ref;
        CleanUnit(h, unit, null, user, fromEntry: true);
        var places = Places(h.Id);
        var target = Db.Transaction(t =>
        {
            var into = unit.Item;
            if (fresh != null)
            {
                t.Execute("INSERT INTO hh_item(household, name, category, author, created, modified) VALUES($h,$n,$c,$au,$now,$now)",
                    ("$h", h.Id), ("$n", fresh.Name), ("$c", fresh.Category), ("$au", user), ("$now", Now));
                into = unit.Item = Convert.ToInt64(t.Scalar("SELECT last_insert_rowid()"));
            }
            for (var n = 0; n < pieces; n++)
            {
                // Rest der Division auf die ersten Stücke
                unit.Price = pos.Amount / pieces + (n < pos.Amount % pieces ? 1 : 0);
                var added = InsertUnit(t, unit, places, user);
                if (receipt is { } r) InsertLink(t, h.Id, into, added, "invoice", r.User, r.File.FileId, r.File.Etag, null, false, r.File.Name, r.File.Mime);
            }
            return into;
        });
        return (target, pos.Ref, true);
    }
}
