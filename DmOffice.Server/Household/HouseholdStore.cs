using System.Data;
using System.Globalization;
using System.Text.Json;
using DmOffice.Plugins;
using DmOffice.Sdk;

namespace DmOffice.Household;

/// <summary>Beteiligter einer Buchung: ein Mitglied, der Haushalt gesamt oder ein Dritter (Händler, Vermieter, Arbeitgeber …).</summary>
public sealed record HhParty(string Type, string? User = null, string? Name = null)
{
    public const string Member = "member", Household = "household", External = "external";
    public static readonly HhParty Home = new(Household);
    public bool IsHousehold => Type == Household;
    public bool IsExternal => Type == External;
}

/// <summary>Position eines Bons (Beträge in Cent). Kind: item, deposit (Pfand), discount (Rabatt), diff (Differenz zur Bonsumme).</summary>
public sealed class HhItem
{
    public string Name { get; set; } = "";
    public string Kind { get; set; } = "item";
    public decimal? Qty { get; set; }
    public string? Unit { get; set; }
    public long? Price { get; set; }
    public long Amount { get; set; }
    public int? Rate { get; set; }
    public string? Category { get; set; }
    /// <summary>Herkunft der Kategorie: user, learned, merchant, ai.</summary>
    public string? CatFrom { get; set; }
    public bool Calc { get; set; }
    public bool Unsure { get; set; }
    // [feature:hhitems]
    /// <summary>Kennzeichen einer Position, die ins Inventar übernommen wurde; bleibt beim Speichern der Buchung.</summary>
    public string? Ref { get; set; }
    // [/feature:hhitems]
}

/// <summary>
/// Buchung im Haushalt. Kind: expense (Ausgabe an einen Dritten), income (Einnahme von einem Dritten), transfer (zwischen Mitgliedern und dem Haushalt).
/// Amount immer positiv; der Haushaltssaldo steigt, wenn der Haushalt Empfänger ist, und sinkt, wenn er Zahler ist.
/// </summary>
public sealed class HhEntry
{
    public long Id { get; set; }
    public long Household { get; set; }
    public string Kind { get; set; } = "expense";
    public string Date { get; set; } = "";
    public long Amount { get; set; }
    public HhParty Payer { get; set; } = HhParty.Home;
    public HhParty Payee { get; set; } = new(HhParty.External);
    public string? Category { get; set; }
    public string? Payment { get; set; }
    public string Note { get; set; } = "";
    public List<HhItem> Items { get; set; } = [];
    public string? ReceiptUser { get; set; }
    public string? ReceiptPath { get; set; }
    /// <summary>Datei-ID des Belegs in „Meine Dateien“ von ReceiptUser: bleibt beim Umbenennen und Verschieben gleich, der Pfad ist nur Rückfall.</summary>
    public long? ReceiptFile { get; set; }
    /// <summary>Prüfsumme (SHA-256, hex) des Belegs: erkennt denselben Bon ein zweites Mal.</summary>
    public string? ReceiptHash { get; set; }
    public string Source { get; set; } = "hand";
    public long? Recurring { get; set; }
    public long? BankLink { get; set; }
    public long? BankTx { get; set; }
    /// <summary>Merkmal des Bankumsatzes (Konto per IBAN, Tag, Betrag, Text): bleibt, wenn das Konto entfernt und neu hinzugefügt wird.</summary>
    public string? BankRef { get; set; }
    public string Author { get; set; } = "";
    public long Created { get; set; }
    public long Modified { get; set; }

    /// <summary>Wirkung auf den Haushaltssaldo (Cent).</summary>
    public long Effect => (Payee.IsHousehold ? Amount : 0) - (Payer.IsHousehold ? Amount : 0);
    /// <summary>Name des Dritten (Händler, Vermieter, Quelle).</summary>
    public string? Party => Kind == "income" ? Payer.Name : Payee.IsExternal ? Payee.Name : null;
}

/// <summary>Wiederkehrende Buchung: alle Every Unit (day, week, month, year) ab Start, bis End; Next = nächster Stichtag.</summary>
public sealed class HhRecurring
{
    public long Id { get; set; }
    public long Household { get; set; }
    public string Kind { get; set; } = "expense";
    public long Amount { get; set; }
    public HhParty Payer { get; set; } = HhParty.Home;
    public HhParty Payee { get; set; } = new(HhParty.External);
    public string? Category { get; set; }
    public string Note { get; set; } = "";
    public string Unit { get; set; } = "month";
    public int Every { get; set; } = 1;
    public string Start { get; set; } = "";
    public string? End { get; set; }
    public string? Next { get; set; }
    public string Author { get; set; } = "";
    /// <summary>Bankkonto im Haushalt: dann bucht nicht der Stichtag, sondern die Lastschrift (Merkmal wie <see cref="HhBankLink.AccountKey"/>).</summary>
    public long? BankLink { get; set; }
    public string? BankKey { get; set; }
    /// <summary>Gläubiger-ID bzw. Mandatsreferenz der Lastschrift; Match: Text in Name oder Verwendungszweck (sonst der Name des Empfängers).</summary>
    public string? Creditor { get; set; }
    public string? Mandate { get; set; }
    public string? Match { get; set; }
    /// <summary>Letzte gebuchte Lastschrift (Tag, Betrag in Cent) – weicht der Betrag ab, zeigt die Liste es an.</summary>
    public string? LastDate { get; set; }
    public long? LastAmount { get; set; }
}

/// <summary>Kategorie; Income = Einnahme-Kategorie (für Einnahmen angeboten, nicht für Ausgaben).</summary>
public sealed record HhCategory(string Id, string? Name, bool Income = false)
{
    // [feature:hhitems]
    /// <summary>Für Gegenstände im Inventar angeboten; beim Speichern ohne Angabe gilt die Vorgabe.</summary>
    public bool? Inventory { get; init; }
    /// <summary>Nur für das Inventar: bei Buchungen nicht angeboten.</summary>
    public bool InventoryOnly { get; init; }
    // [/feature:hhitems]
}
public sealed record HhMember(string User, string State, string? InvitedBy, long At);
/// <summary>
/// Beleg zum Prüfen: liegt in „Meine Dateien“ von User, wird im Hintergrund gelesen (State queued, reading, ready, error), Result ist der gelesene Bon (JSON).
/// Origin: Herkunft (mail:…, rule:…, dms:…), verhindert, dass derselbe Anhang zweimal kommt.
/// </summary>
public sealed record HhPending(long Id, long Household, string User, string Path, long? File, string Name, string State, string? Result, string? Error, string Origin, long At);
public sealed record HhHousehold(long Id, string Name, string Founder, long Created, List<HhMember> Members);
/// <summary>Bankkonto im Haushalt. Owner: „member“ (Konto des Mitglieds) oder „household“ (Haushaltskonto: Zahlungen gehen über den Haushalt).</summary>
public sealed record HhBankLink(long Id, long Household, string User, long Money, string Label, long Added, string Iban = "", string Owner = "member")
{
    /// <summary>Konto-Merkmal für BankRef: IBAN, sonst Benutzer und Geldkonto.</summary>
    public string AccountKey => Iban.Length > 0 ? Iban : $"u:{User}:{Money}";
}

/// <summary>
/// Haushaltskasse (Kennung household, docs/haushalt-konzept.md 1). Ein Haushalt ist eine Gruppe von Benutzern des Servers; seine Daten liegen
/// deshalb nicht in einer Benutzerdatenbank, sondern in einer serverweiten Datenbank &lt;Daten&gt;/plugins/household.db (eigener Schlüssel,
/// geht mit den Plugin-Datenbanken in die Sicherung). Belegdateien bleiben in „Meine Dateien“ dessen, der sie hochgeladen hat.
/// </summary>
public sealed partial class HouseholdStore(ServerDataStore data)
{
    public const string Key = "household";
    public const string Invited = "invited", Active = "active";

    public static readonly string[] DefaultCategories = ["food", "drugstore", "household", "electronics", "clothing", "home", "leisure", "pet", "other"];
    public const string Other = "other";
    /// <summary>Mitgelieferte Einnahme-Kategorien.</summary>
    public static readonly string[] DefaultIncome = ["salary", "benefits", "refund", "income"];

    /// <summary>Händler, deren Einkäufe ohne eigene Einstellung in eine Kategorie fallen.</summary>
    public static readonly Dictionary<string, string> BuiltinMerchants = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Lidl"] = "food", ["Aldi"] = "food", ["Aldi Süd"] = "food", ["Aldi Nord"] = "food", ["Netto"] = "food", ["Penny"] = "food", ["Rewe"] = "food",
        ["Edeka"] = "food", ["Kaufland"] = "food", ["Norma"] = "food", ["Globus"] = "food", ["Tegut"] = "food",
        ["dm"] = "drugstore", ["Rossmann"] = "drugstore", ["Müller"] = "drugstore",
        ["MediaMarkt"] = "electronics", ["Saturn"] = "electronics", ["Fressnapf"] = "pet",
        ["Ikea"] = "home", ["Obi"] = "home", ["Bauhaus"] = "home", ["Hornbach"] = "home", ["Toom"] = "home", ["Hagebau"] = "home",
    };

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private static readonly SchemaStep[] Schema =
    [
        new(1, """
            CREATE TABLE hh_household (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, founder TEXT NOT NULL, created INTEGER NOT NULL);
            CREATE TABLE hh_member (household INTEGER NOT NULL, user TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('invited','active')),
                invited_by TEXT NULL, at INTEGER NOT NULL, PRIMARY KEY(household, user));
            CREATE INDEX hh_member_user ON hh_member(user);
            CREATE TABLE hh_entry (id INTEGER PRIMARY KEY AUTOINCREMENT, household INTEGER NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('expense','income','transfer')),
                date TEXT NOT NULL, amount INTEGER NOT NULL, payer TEXT NOT NULL, payee TEXT NOT NULL, category TEXT NULL, payment TEXT NULL,
                note TEXT NOT NULL DEFAULT '', items TEXT NOT NULL DEFAULT '[]', receipt_user TEXT NULL, receipt_path TEXT NULL,
                source TEXT NOT NULL DEFAULT 'hand', recurring INTEGER NULL, bank_link INTEGER NULL, bank_tx INTEGER NULL,
                author TEXT NOT NULL, created INTEGER NOT NULL, modified INTEGER NOT NULL);
            CREATE INDEX hh_entry_date ON hh_entry(household, date);
            CREATE UNIQUE INDEX hh_entry_bank ON hh_entry(bank_link, bank_tx) WHERE bank_tx IS NOT NULL;
            CREATE TABLE hh_recurring (id INTEGER PRIMARY KEY AUTOINCREMENT, household INTEGER NOT NULL, data TEXT NOT NULL, next TEXT NULL);
            CREATE TABLE hh_settings (household INTEGER NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(household, key));
            CREATE TABLE hh_learn (household INTEGER NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(household, name));
            CREATE TABLE hh_bank (id INTEGER PRIMARY KEY AUTOINCREMENT, household INTEGER NOT NULL, user TEXT NOT NULL, money INTEGER NOT NULL,
                label TEXT NOT NULL DEFAULT '', added INTEGER NOT NULL, UNIQUE(household, user, money));
            """),
        // Beleg per Datei-ID und Prüfsumme, Bankumsatz per Merkmal (mehrere Buchungen je Umsatz möglich), IBAN und Besitzer des Kontos,
        // ausgeblendete Umsätze, Bons zum Prüfen
        new(2, """
            ALTER TABLE hh_entry ADD COLUMN receipt_file INTEGER NULL;
            ALTER TABLE hh_entry ADD COLUMN receipt_hash TEXT NULL;
            ALTER TABLE hh_entry ADD COLUMN bank_ref TEXT NULL;
            DROP INDEX hh_entry_bank;
            CREATE INDEX hh_entry_ref ON hh_entry(household, bank_ref) WHERE bank_ref IS NOT NULL;
            CREATE INDEX hh_entry_hash ON hh_entry(household, receipt_hash) WHERE receipt_hash IS NOT NULL;
            ALTER TABLE hh_bank ADD COLUMN iban TEXT NOT NULL DEFAULT '';
            ALTER TABLE hh_bank ADD COLUMN owner TEXT NOT NULL DEFAULT 'member';
            CREATE TABLE hh_txstate (household INTEGER NOT NULL, ref TEXT NOT NULL, state TEXT NOT NULL, user TEXT NOT NULL, at INTEGER NOT NULL,
                PRIMARY KEY(household, ref));
            CREATE TABLE hh_pending (id INTEGER PRIMARY KEY AUTOINCREMENT, household INTEGER NOT NULL, user TEXT NOT NULL, path TEXT NOT NULL,
                file INTEGER NULL, name TEXT NOT NULL, state TEXT NOT NULL, result TEXT NULL, error TEXT NULL, origin TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
            CREATE INDEX hh_pending_h ON hh_pending(household, state);
            """),
        new(3, InventorySchema), // [feature:hhitems]
        // Notizen im Inventar mit leichter Formatierung
        new(4, "ALTER TABLE hh_item ADD COLUMN note_html TEXT NOT NULL DEFAULT ''; ALTER TABLE hh_unit ADD COLUMN note_html TEXT NOT NULL DEFAULT '';"), // [feature:hhitems]
    ];

    private readonly Lazy<ServerData> _db = new(() =>
    {
        var db = data.Open(Key);
        db.Apply(Key, Schema);
        return db;
    }, LazyThreadSafetyMode.ExecutionAndPublication);

    private ServerData Db => _db.Value;

    private static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    // ---------------- Haushalte und Mitglieder ----------------

    public List<HhHousehold> Of(string user) =>
        Db.Query("SELECT h.id FROM hh_household h JOIN hh_member m ON m.household = h.id WHERE m.user = $u ORDER BY h.name COLLATE NOCASE", r => r.GetInt64(0), ("$u", user))
            .Select(id => Get(id)!).ToList();

    public HhHousehold? Get(long id)
    {
        var h = Db.Query("SELECT id, name, founder, created FROM hh_household WHERE id = $i", r => (r.GetInt64(0), r.GetString(1), r.GetString(2), r.GetInt64(3)), ("$i", id));
        if (h.Count == 0) return null;
        var members = Db.Query("SELECT user, state, invited_by, at FROM hh_member WHERE household = $i ORDER BY at",
            r => new HhMember(r.GetString(0), r.GetString(1), r.IsDBNull(2) ? null : r.GetString(2), r.GetInt64(3)), ("$i", id));
        var (i, name, founder, created) = h[0];
        return new HhHousehold(i, name, founder, created, members);
    }

    /// <summary>Haushalt, in dem der Benutzer aktives Mitglied ist; sonst Fehler.</summary>
    public HhHousehold Require(long id, string user)
    {
        var h = Get(id);
        if (h == null || !h.Members.Any(m => m.User == user && m.State == Active)) throw new KeyNotFoundException("Haushalt nicht gefunden.");
        return h;
    }

    private static string CleanName(string? name)
    {
        var n = (name ?? "").Trim();
        if (n.Length == 0) throw new ArgumentException("Bitte einen Namen angeben.");
        if (n.Length > 80) throw new ArgumentException("Der Name ist zu lang (höchstens 80 Zeichen).");
        return n;
    }

    public HhHousehold Create(string founder, string? name)
    {
        var n = CleanName(name);
        var id = Db.Transaction(t =>
        {
            t.Execute("INSERT INTO hh_household(name, founder, created) VALUES($n, $f, $c)", ("$n", n), ("$f", founder), ("$c", Now));
            var id = Convert.ToInt64(t.Scalar("SELECT last_insert_rowid()"));
            t.Execute("INSERT INTO hh_member(household, user, state, invited_by, at) VALUES($h, $u, 'active', NULL, $a)", ("$h", id), ("$u", founder), ("$a", Now));
            return id;
        });
        return Get(id)!;
    }

    public void Rename(HhHousehold h, string? name) => Db.Execute("UPDATE hh_household SET name = $n WHERE id = $i", ("$n", CleanName(name)), ("$i", h.Id));

    /// <summary>Haushalt auflösen: alle Buchungen und Einstellungen gehen verloren (Belegdateien bleiben in „Meine Dateien“).</summary>
    public void Delete(long id) => Db.Transaction(t =>
    {
        foreach (var table in new[] { "hh_entry", "hh_recurring", "hh_settings", "hh_learn", "hh_bank", "hh_txstate", "hh_pending", "hh_member" })
            t.Execute($"DELETE FROM {table} WHERE household = $h", ("$h", id));
        DeleteInventory(t, id); // [feature:hhitems]
        return t.Execute("DELETE FROM hh_household WHERE id = $h", ("$h", id));
    });

    public void Invite(HhHousehold h, string by, string user)
    {
        if (h.Members.Any(m => m.User == user)) throw new ArgumentException("Dieser Benutzer ist schon Mitglied oder eingeladen.");
        Db.Execute("INSERT INTO hh_member(household, user, state, invited_by, at) VALUES($h, $u, 'invited', $b, $a)", ("$h", h.Id), ("$u", user), ("$b", by), ("$a", Now));
    }

    public void Accept(long id, string user)
    {
        if (Db.Execute("UPDATE hh_member SET state = 'active', at = $a WHERE household = $h AND user = $u AND state = 'invited'", ("$h", id), ("$u", user), ("$a", Now)) == 0)
            throw new KeyNotFoundException("Einladung nicht gefunden.");
    }

    /// <summary>Einladung ablehnen, austreten oder (Gründer) ein Mitglied entfernen. Der Gründer selbst kann nur auflösen.</summary>
    public void Remove(long id, string user)
    {
        var h = Get(id) ?? throw new KeyNotFoundException("Haushalt nicht gefunden.");
        if (h.Founder == user) throw new ArgumentException("Wer den Haushalt gegründet hat, kann nicht austreten – nur den Haushalt auflösen.");
        Db.Transaction(t =>
        {
            t.Execute("DELETE FROM hh_bank WHERE household = $h AND user = $u", ("$h", id), ("$u", user));
            t.Execute("DELETE FROM hh_pending WHERE household = $h AND user = $u", ("$h", id), ("$u", user));
            return t.Execute("DELETE FROM hh_member WHERE household = $h AND user = $u", ("$h", id), ("$u", user));
        });
    }

    /// <summary>Benutzer gelöscht: aus allen Haushalten heraus; selbst gegründete Haushalte gehen an das am längsten aktive Mitglied, ohne Mitglieder werden sie aufgelöst.</summary>
    public void Forget(string user)
    {
        if (!File.Exists(Path.Combine(data.Folder, Key + ".db"))) return;
        ForgetInventory(user); // [feature:hhitems]
        foreach (var h in Of(user))
        {
            if (h.Founder != user) { Remove(h.Id, user); continue; }
            var next = h.Members.FirstOrDefault(m => m.User != user && m.State == Active);
            if (next == null) { Delete(h.Id); continue; }
            Db.Execute("UPDATE hh_household SET founder = $f WHERE id = $h", ("$f", next.User), ("$h", h.Id));
            Remove(h.Id, user);
        }
    }

    // ---------------- Einstellungen ----------------

    private T? Setting<T>(long h, string key) =>
        Db.Scalar("SELECT value FROM hh_settings WHERE household = $h AND key = $k", ("$h", h), ("$k", key)) is string s ? JsonSerializer.Deserialize<T>(s, Json) : default;

    private void SetSetting<T>(long h, string key, T value) =>
        Db.Execute("INSERT INTO hh_settings(household, key, value) VALUES($h, $k, $v) ON CONFLICT(household, key) DO UPDATE SET value = excluded.value",
            ("$h", h), ("$k", key), ("$v", JsonSerializer.Serialize(value, Json)));

    /// <summary>Kategorien des Haushalts; Name null = Vorgabe (die Oberfläche übersetzt sie).</summary>
    public List<HhCategory> Categories(long h)
    {
        // [feature:hhitems]
        MergeInventoryCategories(h);
        return StoredCategories(h, true);
    }

    private List<HhCategory> StoredCategories(long h, bool inventoryDefaults)
    {
        // [/feature:hhitems]
        var list = Setting<List<HhCategory>>(h, "categories") ?? DefaultCategories.Select(c => new HhCategory(c, null)).ToList();
        // Einnahme-Kategorien kamen später dazu: bis die Liste einmal gespeichert ist, ergänzen
        if (Setting<bool?>(h, "income-categories") != true)
            list.AddRange(DefaultIncome.Where(i => !list.Any(c => c.Id == i)).Select(i => new HhCategory(i, null, true)));
        // [feature:hhitems]
        if (inventoryDefaults) AddInventoryDefaults(h, list);
        list = list.Select(c => c with { Inventory = c.InventoryOnly || (c.Inventory ?? DefaultInventory.Contains(c.Id)) }).ToList();
        // [/feature:hhitems]
        return list.Select(c => DefaultIncome.Contains(c.Id) ? c with { Income = true } : c).ToList();
    }

    public void SetCategories(long h, List<HhCategory> list)
    {
        var clean = new List<HhCategory>();
        foreach (var c in list)
        {
            var id = string.IsNullOrWhiteSpace(c.Id) ? "c" + Guid.NewGuid().ToString("N")[..8] : c.Id.Trim();
            var name = c.Name?.Trim();
            if (name is { Length: > 60 }) throw new ArgumentException("Ein Kategoriename ist zu lang (höchstens 60 Zeichen).");
            if (name is { Length: 0 } && !DefaultCategories.Contains(id) && !DefaultIncome.Contains(id)
                // [feature:hhitems]
                && !FormerNames.ContainsKey(id)
                // [/feature:hhitems]
                ) throw new ArgumentException("Bitte jeder Kategorie einen Namen geben.");
            if (clean.Any(x => x.Id == id)) continue;
            clean.Add(new HhCategory(id, name is { Length: > 0 } ? name : null, DefaultIncome.Contains(id) || (c.Income && id != Other)));
            // [feature:hhitems]
            // „Sonstiges“ und die mitgelieferten Einnahme-Kategorien gelten immer für Buchungen
            var only = c.InventoryOnly && id != Other && !DefaultIncome.Contains(id);
            clean[^1] = clean[^1] with { Income = !only && clean[^1].Income, Inventory = only ? true : c.Inventory, InventoryOnly = only };
            // [/feature:hhitems]
        }
        // „Sonstiges“ nimmt die Differenz auf und bleibt
        if (!clean.Any(c => c.Id == Other)) clean.Add(new HhCategory(Other, null));
        SetSetting(h, "categories", clean);
        SetSetting(h, "income-categories", true);
        // [feature:hhitems]
        SetSetting(h, InventoryAddedKey, true);
        ClearItemCategories(h, clean);
        // [/feature:hhitems]
    }

    /// <summary>Eigene Händler-Kategorien (Name → Kategorie); die eingebauten gelten, wo nichts eingestellt ist.</summary>
    public Dictionary<string, string> Merchants(long h) => Setting<Dictionary<string, string>>(h, "merchants") ?? [];

    public void SetMerchants(long h, Dictionary<string, string> map) =>
        SetSetting(h, "merchants", map.Where(kv => kv.Key.Trim().Length > 0 && kv.Value.Length > 0).ToDictionary(kv => kv.Key.Trim(), kv => kv.Value));

    public string? MerchantCategory(long h, string? merchant)
    {
        if (string.IsNullOrWhiteSpace(merchant)) return null;
        var own = Merchants(h);
        var hit = own.FirstOrDefault(kv => string.Equals(kv.Key, merchant.Trim(), StringComparison.OrdinalIgnoreCase));
        if (hit.Key != null) return hit.Value;
        return BuiltinMerchants.TryGetValue(merchant.Trim(), out var c) ? c : null;
    }

    // ---------------- Gelernte Artikelnamen ----------------

    /// <summary>Artikelname zum Vergleichen: klein, ohne Mengenangaben am Ende und doppelte Leerzeichen.</summary>
    public static string LearnKey(string name)
    {
        var s = name.Trim().ToLowerInvariant();
        s = System.Text.RegularExpressions.Regex.Replace(s, @"\s+", " ");
        return s.Length > 120 ? s[..120] : s;
    }

    public void Learn(long h, string name, string category)
    {
        var key = LearnKey(name);
        if (key.Length < 2) return;
        Db.Execute("INSERT INTO hh_learn(household, name, category, at) VALUES($h, $n, $c, $a) ON CONFLICT(household, name) DO UPDATE SET category = excluded.category, at = excluded.at",
            ("$h", h), ("$n", key), ("$c", category), ("$a", Now));
    }

    public Dictionary<string, string> Learned(long h, IEnumerable<string> names)
    {
        var keys = names.Select(LearnKey).Distinct().ToList();
        var result = new Dictionary<string, string>();
        foreach (var chunk in keys.Chunk(200))
        {
            var args = chunk.Select((k, i) => ("$n" + i, (object?)k)).Append(("$h", h)).ToArray();
            var sql = "SELECT name, category FROM hh_learn WHERE household = $h AND name IN (" + string.Join(",", chunk.Select((_, i) => "$n" + i)) + ")";
            foreach (var (n, c) in Db.Query(sql, r => (r.GetString(0), r.GetString(1)), args)) result[n] = c;
        }
        return result;
    }

    /// <summary>
    /// Kategorien vorschlagen, wo noch keine steht: gelernte Artikelnamen, dann die Kategorie des Händlers. Was offen bleibt, bleibt ohne
    /// Kategorie („Unbekannt“) – die KI fragt die API getrennt, wenn sie angebunden ist.
    /// </summary>
    public void Suggest(long h, string? merchant, List<HhItem> items)
    {
        var learned = Learned(h, items.Select(i => i.Name));
        var byMerchant = MerchantCategory(h, merchant);
        HhItem? prev = null;
        foreach (var it in items)
        {
            if (it.Category == null)
            {
                if (it.Kind == "discount" && prev?.Category != null) { it.Category = prev.Category; it.CatFrom = prev.CatFrom; }
                else if (it.Kind == "diff") { it.Category = Other; it.CatFrom = "merchant"; }
                else if (learned.TryGetValue(LearnKey(it.Name), out var c)) { it.Category = c; it.CatFrom = "learned"; }
                else if (byMerchant != null && it.Kind != "deposit") { it.Category = byMerchant; it.CatFrom = "merchant"; }
            }
            if (it.Kind == "item") prev = it;
        }
    }

    // ---------------- Buchungen ----------------

    private const string EntryCols = "id, household, kind, date, amount, payer, payee, category, payment, note, items, receipt_user, receipt_path, source, recurring, bank_link, bank_tx, author, created, modified, receipt_file, receipt_hash, bank_ref";

    private static HhEntry ReadEntry(IDataRecord r) => new()
    {
        Id = r.GetInt64(0), Household = r.GetInt64(1), Kind = r.GetString(2), Date = r.GetString(3), Amount = r.GetInt64(4),
        Payer = JsonSerializer.Deserialize<HhParty>(r.GetString(5), Json)!, Payee = JsonSerializer.Deserialize<HhParty>(r.GetString(6), Json)!,
        Category = r.IsDBNull(7) ? null : r.GetString(7), Payment = r.IsDBNull(8) ? null : r.GetString(8), Note = r.GetString(9),
        Items = JsonSerializer.Deserialize<List<HhItem>>(r.GetString(10), Json) ?? [],
        ReceiptUser = r.IsDBNull(11) ? null : r.GetString(11), ReceiptPath = r.IsDBNull(12) ? null : r.GetString(12), Source = r.GetString(13),
        Recurring = r.IsDBNull(14) ? null : r.GetInt64(14), BankLink = r.IsDBNull(15) ? null : r.GetInt64(15), BankTx = r.IsDBNull(16) ? null : r.GetInt64(16),
        Author = r.GetString(17), Created = r.GetInt64(18), Modified = r.GetInt64(19),
        ReceiptFile = r.IsDBNull(20) ? null : r.GetInt64(20), ReceiptHash = r.IsDBNull(21) ? null : r.GetString(21), BankRef = r.IsDBNull(22) ? null : r.GetString(22),
    };

    public List<HhEntry> Entries(long h, string? from = null, string? to = null) =>
        Db.Query($"SELECT {EntryCols} FROM hh_entry WHERE household = $h AND ($f IS NULL OR date >= $f) AND ($t IS NULL OR date <= $t) ORDER BY date DESC, id DESC",
            ReadEntry, ("$h", h), ("$f", from), ("$t", to));

    public HhEntry Entry(long h, long id) =>
        Db.Query($"SELECT {EntryCols} FROM hh_entry WHERE household = $h AND id = $i", ReadEntry, ("$h", h), ("$i", id)).FirstOrDefault()
        ?? throw new KeyNotFoundException("Buchung nicht gefunden.");

    private static bool ValidDate(string? d) => DateOnly.TryParseExact(d, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);

    /// <summary>Prüfen und vereinheitlichen: Art aus Zahler und Empfänger, Mitglieder müssen zum Haushalt gehören.</summary>
    public static void Validate(HhHousehold h, HhEntry e)
    {
        if (!ValidDate(e.Date)) throw new ArgumentException("Bitte ein gültiges Datum angeben.");
        if (e.Amount <= 0) throw new ArgumentException("Der Betrag muss größer als 0 sein.");
        if (e.Amount > 100_000_000_00) throw new ArgumentException("Der Betrag ist zu groß.");
        e.Payer = CleanParty(h, e.Payer);
        e.Payee = CleanParty(h, e.Payee);
        if (e.Payer.IsExternal && e.Payee.IsExternal) throw new ArgumentException("Zahler und Empfänger können nicht beide Dritte sein.");
        e.Kind = e.Payee.IsExternal ? "expense" : e.Payer.IsExternal ? "income" : "transfer";
        e.Note = (e.Note ?? "").Trim();
        if (e.Note.Length > 2000) throw new ArgumentException("Die Notiz ist zu lang.");
        if (e.Payment is { } p && p is not ("cash" or "card" or "transfer" or "other")) e.Payment = null;
        e.Items ??= [];
        if (e.Items.Count > 500) throw new ArgumentException("Zu viele Positionen.");
        foreach (var it in e.Items)
        {
            it.Name = (it.Name ?? "").Trim();
            if (it.Name.Length > 200) it.Name = it.Name[..200];
            if (it.Kind is not ("item" or "deposit" or "discount" or "diff")) it.Kind = "item";
        }
    }

    private static HhParty CleanParty(HhHousehold h, HhParty? p)
    {
        p ??= HhParty.Home;
        return p.Type switch
        {
            HhParty.Household => HhParty.Home,
            HhParty.Member when p.User != null && h.Members.Any(m => m.User == p.User) => new HhParty(HhParty.Member, p.User),
            HhParty.Member => throw new ArgumentException("Dieses Mitglied gehört nicht zum Haushalt."),
            HhParty.External => new HhParty(HhParty.External, null, (p.Name ?? "").Trim() is { Length: > 0 } n ? (n.Length > 120 ? n[..120] : n) : null),
            _ => throw new ArgumentException("Unbekannter Zahler oder Empfänger."),
        };
    }

    public HhEntry Save(HhHousehold h, HhEntry e, string user)
    {
        Validate(h, e);
        e.Household = h.Id;
        KeepRefs(e.Id > 0 ? Entry(h.Id, e.Id).Items : [], e.Items); // [feature:hhitems]
        var now = Now;
        var args = new (string, object?)[]
        {
            ("$h", h.Id), ("$k", e.Kind), ("$d", e.Date), ("$a", e.Amount), ("$pr", JsonSerializer.Serialize(e.Payer, Json)), ("$pe", JsonSerializer.Serialize(e.Payee, Json)),
            ("$c", e.Category), ("$pm", e.Payment), ("$n", e.Note), ("$it", JsonSerializer.Serialize(e.Items, Json)), ("$ru", e.ReceiptUser), ("$rp", e.ReceiptPath),
            ("$s", e.Source), ("$rc", e.Recurring), ("$bl", e.BankLink), ("$bt", e.BankTx), ("$au", user), ("$now", now), ("$i", e.Id),
            ("$rf", e.ReceiptPath == null ? null : e.ReceiptFile), ("$rh", e.ReceiptPath == null ? null : e.ReceiptHash), ("$br", e.BankRef),
        };
        if (e.Id > 0)
        {
            Entry(h.Id, e.Id);
            Db.Execute("""
                UPDATE hh_entry SET kind=$k, date=$d, amount=$a, payer=$pr, payee=$pe, category=$c, payment=$pm, note=$n, items=$it,
                    receipt_user=$ru, receipt_path=$rp, receipt_file=$rf, receipt_hash=$rh, modified=$now WHERE id=$i AND household=$h
                """, args);
        }
        else
        {
            e.Id = Db.Transaction(t =>
            {
                t.Execute("""
                    INSERT INTO hh_entry(household, kind, date, amount, payer, payee, category, payment, note, items, receipt_user, receipt_path, source, recurring,
                        bank_link, bank_tx, author, created, modified, receipt_file, receipt_hash, bank_ref)
                    VALUES($h,$k,$d,$a,$pr,$pe,$c,$pm,$n,$it,$ru,$rp,$s,$rc,$bl,$bt,$au,$now,$now,$rf,$rh,$br)
                    """, args);
                return Convert.ToInt64(t.Scalar("SELECT last_insert_rowid()"));
            });
        }
        // Von Hand vergebene Kategorien merken
        foreach (var it in e.Items.Where(i => i.CatFrom == "user" && i.Category != null && i.Kind is "item"))
            Learn(h.Id, it.Name, it.Category!);
        return Entry(h.Id, e.Id);
    }

    /// <summary>Nutzt irgendeine Buchung (auch in einem anderen Haushalt) diesen Beleg des Benutzers (Pfad oder Datei-ID)?</summary>
    public bool ReceiptUsed(string user, string path, long fileId) =>
        Db.Scalar("SELECT 1 FROM hh_entry WHERE receipt_user = $u AND (receipt_path = $p OR receipt_file = $f) LIMIT 1",
            ("$u", user), ("$p", path), ("$f", fileId)) != null;

    // [feature:hhfolder]
    /// <summary>Verweisen Buchungen oder die Inbox auf Belege des Benutzers im Ordner <paramref name="dir"/>?</summary>
    public bool UsesReceiptsDir(string user, string dir) =>
        Db.Scalar("SELECT 1 FROM hh_entry WHERE receipt_user = $u AND receipt_path LIKE $l UNION ALL SELECT 1 FROM hh_pending WHERE user = $u AND path LIKE $l LIMIT 1",
            ("$u", user), ("$l", dir + "/%")) != null;

    /// <summary>Verweise auf verschobene Belege umschreiben (Buchungen und Inbox des Benutzers).</summary>
    public void MoveReceiptPaths(string user, string from, string to)
    {
        var n = from.Length + 2;
        Db.Execute("UPDATE hh_entry SET receipt_path = $t || substr(receipt_path, $n) WHERE receipt_user = $u AND receipt_path LIKE $l",
            ("$u", user), ("$t", to + "/"), ("$n", n), ("$l", from + "/%"));
        Db.Execute("UPDATE hh_pending SET path = $t || substr(path, $n) WHERE user = $u AND path LIKE $l",
            ("$u", user), ("$t", to + "/"), ("$n", n), ("$l", from + "/%"));
    }
    // [/feature:hhfolder]

    public void DeleteEntry(long h, long id) => Db.Execute("DELETE FROM hh_entry WHERE household = $h AND id = $i", ("$h", h), ("$i", id));

    /// <summary>Haushaltssaldo: Einzahlungen und Einnahmen des Haushalts minus seine Ausgaben (bis einschließlich <paramref name="until"/>).</summary>
    public long Balance(long h, string? until = null) => Entries(h, null, until).Sum(e => e.Effect);

    // ---------------- Wiederkehrende Buchungen ----------------

    public List<HhRecurring> Recurrings(long h) =>
        Db.Query("SELECT id, data FROM hh_recurring WHERE household = $h ORDER BY id", r =>
        {
            var x = JsonSerializer.Deserialize<HhRecurring>(r.GetString(1), Json)!;
            x.Id = r.GetInt64(0);
            return x;
        }, ("$h", h));

    public HhRecurring Recurring(long h, long id) => Recurrings(h).FirstOrDefault(r => r.Id == id) ?? throw new KeyNotFoundException("Wiederkehrende Buchung nicht gefunden.");

    /// <param name="apply">Geltung einer Änderung für schon gebuchte Buchungen der Serie: „future“ (nur künftige), „from“ (ab <paramref name="from"/>)
    /// oder „all“. Neu erzeugt werden nur Buchungen, die die Serie selbst angelegt hat und die seitdem niemand geändert hat; Buchungen zu einem
    /// Bankumsatz bleiben.</param>
    public HhRecurring SaveRecurring(HhHousehold h, HhRecurring r, string user, string apply = "future", string? from = null)
    {
        // Gleiche Regeln wie eine Buchung
        var probe = new HhEntry { Date = r.Start, Amount = r.Amount, Payer = r.Payer, Payee = r.Payee, Note = r.Note };
        Validate(h, probe);
        r.Kind = probe.Kind; r.Payer = probe.Payer; r.Payee = probe.Payee; r.Note = probe.Note;
        if (r.Unit is not ("day" or "week" or "month" or "year")) throw new ArgumentException("Unbekanntes Intervall.");
        if (r.Every is < 1 or > 366) throw new ArgumentException("Das Intervall muss zwischen 1 und 366 liegen.");
        if (r.End is { Length: 0 }) r.End = null;
        if (r.End != null && (!ValidDate(r.End) || string.CompareOrdinal(r.End, r.Start) < 0)) throw new ArgumentException("Das Ende liegt vor dem Start.");
        r.Household = h.Id;
        // An ein Bankkonto gebunden: Merkmal des Kontos merken (überlebt Entfernen und erneutes Hinzufügen)
        r.BankKey = r.BankLink is { } bl ? BankLink(h.Id, bl).AccountKey : null;
        r.Creditor = Clip(r.Creditor, 40);
        r.Mandate = Clip(r.Mandate, 40);
        r.Match = Clip(r.Match, 80);
        if (r.Id > 0)
        {
            var old = Recurring(h.Id, r.Id);
            r.Author = old.Author;
            r.LastDate = old.LastDate;
            r.LastAmount = old.LastAmount;
            var plan = old.Start != r.Start || old.Unit != r.Unit || old.Every != r.Every;
            // [feature:hhseries]
            if (apply is "all" or "from")
            {
                if (apply == "from" && (from == null || !ValidDate(from))) throw new ArgumentException("Ungültiges Datum.");
                var cut = apply == "all" ? null : from;
                // Unveränderte, von der Serie gebuchte Einträge ab dem Stichtag entfernen; BookDue bucht sie nach der neuen Vorlage nach
                Db.Execute("""
                    DELETE FROM hh_entry WHERE household = $h AND recurring = $r AND source = 'recurring' AND bank_tx IS NULL AND modified = created
                        AND ($c IS NULL OR date >= $c)
                    """, ("$h", h.Id), ("$r", r.Id), ("$c", cut));
                r.Next = FirstOnOrAfter(r, cut ?? r.Start);
            }
            else
            // [/feature:hhseries]
            // Neuer Zeitplan: erst nach der letzten schon gebuchten Buchung der Serie weiterzählen (sonst doppelt); sonst beim bisherigen Stichtag bleiben
            r.Next = !plan ? old.Next
                : Db.Scalar("SELECT MAX(date) FROM hh_entry WHERE household = $h AND recurring = $r", ("$h", h.Id), ("$r", r.Id)) is string last
                    ? FirstOnOrAfter(r, DateOnly.ParseExact(last, "yyyy-MM-dd", CultureInfo.InvariantCulture).AddDays(1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture))
                    : FirstDue(r);
            Db.Execute("UPDATE hh_recurring SET data = $d, next = $n WHERE id = $i AND household = $h",
                ("$d", JsonSerializer.Serialize(r, Json)), ("$n", r.Next), ("$i", r.Id), ("$h", h.Id));
        }
        else
        {
            r.Author = user;
            r.LastDate = null;
            r.LastAmount = null;
            r.Next = FirstDue(r);
            r.Id = Db.Transaction(t =>
            {
                t.Execute("INSERT INTO hh_recurring(household, data, next) VALUES($h, $d, $n)", ("$h", h.Id), ("$d", JsonSerializer.Serialize(r, Json)), ("$n", r.Next));
                return Convert.ToInt64(t.Scalar("SELECT last_insert_rowid()"));
            });
        }
        return Recurring(h.Id, r.Id);
    }

    private static string? Clip(string? s, int max) => s?.Trim() is { Length: > 0 } v ? (v.Length > max ? v[..max] : v) : null;

    public void DeleteRecurring(long h, long id) => Db.Execute("DELETE FROM hh_recurring WHERE household = $h AND id = $i", ("$h", h), ("$i", id));

    private static string? FirstDue(HhRecurring r) => r.End != null && string.CompareOrdinal(r.Start, r.End) > 0 ? null : r.Start;

    /// <summary>Erster Stichtag der Serie am oder nach <paramref name="date"/>; null, wenn er hinter dem Ende liegt.</summary>
    public static string? FirstOnOrAfter(HhRecurring r, string date)
    {
        var x = r.Start;
        for (var n = 0; string.CompareOrdinal(x, date) < 0 && n < 100_000; n++) x = Advance(r, x);
        return r.End != null && string.CompareOrdinal(x, r.End) > 0 ? null : x;
    }

    /// <summary>Stichtag nach <paramref name="date"/>; Monatsende bleibt erhalten (31. → 30./28.), gezählt ab dem Start.</summary>
    public static string Advance(HhRecurring r, string date)
    {
        var start = DateOnly.ParseExact(r.Start, "yyyy-MM-dd", CultureInfo.InvariantCulture);
        var d = DateOnly.ParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture);
        DateOnly next = r.Unit switch
        {
            "day" => d.AddDays(r.Every),
            "week" => d.AddDays(7 * r.Every),
            "year" => start.AddYears(((d.Year - start.Year) / r.Every + 1) * r.Every),
            _ => MonthStep(start, d, r.Every),
        };
        return next.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    }

    private static DateOnly MonthStep(DateOnly start, DateOnly current, int every)
    {
        int months = (current.Year - start.Year) * 12 + current.Month - start.Month;
        int n = (months / every + 1) * every;
        var first = new DateOnly(start.Year, start.Month, 1).AddMonths(n);
        return new DateOnly(first.Year, first.Month, Math.Min(start.Day, DateTime.DaysInMonth(first.Year, first.Month)));
    }

    /// <summary>
    /// Fällige wiederkehrende Buchungen bis heute buchen (beim Öffnen des Haushalts). Höchstens 400 je Aufruf, damit ein Tagesintervall
    /// mit altem Start nicht ausufert. Gibt die Zahl der neuen Buchungen zurück.
    /// </summary>
    public int BookDue(HhHousehold h, string today)
    {
        int count = 0;
        foreach (var r in Recurrings(h.Id))
        {
            // An ein Bankkonto gebunden: wartet auf die Lastschrift
            if (r.BankKey != null) continue;
            var next = r.Next;
            bool changed = false;
            while (next != null && string.CompareOrdinal(next, today) <= 0 && count < 400)
            {
                if (r.End != null && string.CompareOrdinal(next, r.End) > 0) { next = null; break; }
                var e = new HhEntry
                {
                    Date = next, Amount = r.Amount, Payer = r.Payer, Payee = r.Payee, Category = r.Category, Note = r.Note,
                    Source = "recurring", Recurring = r.Id,
                };
                // Mitglied inzwischen ausgetreten: Buchung geht auf den Haushalt
                if (e.Payer.Type == HhParty.Member && !h.Members.Any(m => m.User == e.Payer.User)) e.Payer = HhParty.Home;
                if (e.Payee.Type == HhParty.Member && !h.Members.Any(m => m.User == e.Payee.User)) e.Payee = HhParty.Home;
                if (e.Payer.IsHousehold && e.Payee.IsHousehold) { next = Advance(r, next); changed = true; continue; }
                // Im Zeitraum dieses Stichtags gibt es schon eine Buchung der Serie (z. B. von Hand geändert und beim Neuaufbau behalten): nicht doppelt buchen
                if (Db.Scalar("SELECT 1 FROM hh_entry WHERE household = $h AND recurring = $r AND date >= $d AND date < $n LIMIT 1",
                    ("$h", h.Id), ("$r", r.Id), ("$d", next), ("$n", Advance(r, next))) != null)
                { next = Advance(r, next); changed = true; continue; }
                Save(h, e, r.Author);
                count++;
                next = Advance(r, next);
                changed = true;
            }
            if (next != null && r.End != null && string.CompareOrdinal(next, r.End) > 0) { next = null; changed = true; }
            if (changed)
            {
                r.Next = next;
                Db.Execute("UPDATE hh_recurring SET data = $d, next = $n WHERE id = $i", ("$d", JsonSerializer.Serialize(r, Json)), ("$n", next), ("$i", r.Id));
            }
        }
        return count;
    }

    /// <summary>Wie weit vor dem Stichtag eine Lastschrift zählt (halbes Intervall, höchstens 15 Tage).</summary>
    private static int Window(HhRecurring r) => Math.Clamp((r.Unit switch { "day" => 1, "week" => 7, "year" => 365, _ => 30 }) * r.Every / 2, 0, 15);

    private static int Days(string a, string b) =>
        DateOnly.ParseExact(b, "yyyy-MM-dd", CultureInfo.InvariantCulture).DayNumber - DateOnly.ParseExact(a, "yyyy-MM-dd", CultureInfo.InvariantCulture).DayNumber;

    /// <summary>
    /// Wiederkehrende Buchung, die auf diesen Umsatz wartet: gleiches Konto, Richtung passt, Gläubiger-ID oder Mandat gleich (sicher, jeder Betrag)
    /// oder Suchtext bzw. Name im Umsatz (Betrag höchstens 25 % abweichend). Tag ab halbem Intervall vor dem fälligen Stichtag bis 40 Tage danach.
    /// </summary>
    public static (HhRecurring Recurring, int Score)? MatchRecurring(IEnumerable<HhRecurring> list, string accountKey, string date, long amountCents,
        string name, string purpose, string creditorId, string mandate)
    {
        (HhRecurring, int)? best = null;
        var text = (name + " " + purpose).ToLowerInvariant();
        foreach (var r in list)
        {
            if (r.BankKey != accountKey || r.Next == null) continue;
            if (r.Kind == "income" ? amountCents < 0 : r.Kind == "expense" && amountCents > 0) continue;
            if (r.LastDate != null && string.CompareOrdinal(date, r.LastDate) <= 0) continue;
            int gap = Days(r.Next, date);
            if (gap < -Window(r) || gap > 40) continue;
            bool creditor = r.Creditor != null && creditorId.Length > 0;
            if (creditor && !string.Equals(r.Creditor, creditorId, StringComparison.OrdinalIgnoreCase)) continue;
            bool strong = creditor || (r.Mandate != null && string.Equals(r.Mandate, mandate, StringComparison.OrdinalIgnoreCase));
            var party = (r.Kind == "income" ? r.Payer : r.Payee).Name;
            var word = r.Match ?? (r.Creditor == null && r.Mandate == null ? party : null);
            bool weak = word is { Length: > 2 } && text.Contains(word.ToLowerInvariant());
            if (!strong && !weak) continue;
            var abs = Math.Abs(amountCents);
            if (!strong && Math.Abs(abs - r.Amount) * 4 > r.Amount) continue;
            int score = (strong ? 95 : 75) - Math.Min(20, Math.Abs(gap)) / 2 - (abs == r.Amount ? 0 : 5);
            if (best == null || score > best.Value.Item2) best = (r, score);
        }
        return best;
    }

    /// <summary>
    /// Wiederkehrende Buchung aus der Lastschrift buchen: Betrag und Tag vom Umsatz, Rest aus der Vorlage. Der Stichtag rückt über alle Termine
    /// bis kurz nach der Lastschrift weiter; Tag und Betrag der Lastschrift bleiben für die Anzeige einer Abweichung.
    /// </summary>
    public HhEntry BookRecurring(HhHousehold h, long rid, string date, long amount, long link, long txid, string bankRef, string user)
    {
        var r = Recurring(h.Id, rid);
        var e = new HhEntry
        {
            Date = date, Amount = amount, Payer = r.Payer, Payee = r.Payee, Category = r.Category, Note = r.Note, Source = "recurring", Recurring = r.Id,
            BankLink = link, BankTx = txid, BankRef = bankRef,
        };
        if (e.Payer.Type == HhParty.Member && !h.Members.Any(m => m.User == e.Payer.User)) e.Payer = HhParty.Home;
        if (e.Payee.Type == HhParty.Member && !h.Members.Any(m => m.User == e.Payee.User)) e.Payee = HhParty.Home;
        var saved = Save(h, e, user);
        var next = r.Next;
        while (next != null && Days(next, date) >= -Window(r))
        {
            next = Advance(r, next);
            if (r.End != null && string.CompareOrdinal(next, r.End) > 0) next = null;
        }
        r.Next = next;
        r.LastDate = date;
        r.LastAmount = amount;
        Db.Execute("UPDATE hh_recurring SET data = $d, next = $n WHERE id = $i", ("$d", JsonSerializer.Serialize(r, Json)), ("$n", next), ("$i", r.Id));
        return saved;
    }

    // ---------------- Bankkonten ----------------

    public List<HhBankLink> BankLinks(long h) =>
        Db.Query("SELECT id, household, user, money, label, added, iban, owner FROM hh_bank WHERE household = $h ORDER BY id",
            r => new HhBankLink(r.GetInt64(0), r.GetInt64(1), r.GetString(2), r.GetInt64(3), r.GetString(4), r.GetInt64(5), r.GetString(6), r.GetString(7)), ("$h", h));

    public HhBankLink BankLink(long h, long id) => BankLinks(h).FirstOrDefault(b => b.Id == id) ?? throw new KeyNotFoundException("Bankkonto nicht gefunden.");

    /// <summary>
    /// Konto hinzufügen. Ein Gemeinschaftskonto (gleiche IBAN), das schon ein anderes Mitglied hinzugefügt hat, wird abgelehnt: sonst kämen alle Umsätze doppelt.
    /// </summary>
    public HhBankLink AddBank(long h, string user, long money, string label, string iban = "", string owner = "member")
    {
        iban = new string((iban ?? "").Where(char.IsAsciiLetterOrDigit).ToArray()).ToUpperInvariant();
        if (owner is not ("member" or "household")) owner = "member";
        var links = BankLinks(h);
        if (links.Any(b => b.User == user && b.Money == money)) throw new ArgumentException("Dieses Konto ist schon im Haushalt.");
        if (iban.Length > 0 && links.FirstOrDefault(b => b.Iban == iban) is { } same)
            throw new ArgumentException($"Ein Gemeinschaftskonto reicht einmal, sonst kämen alle Umsätze doppelt. Diese IBAN ist schon im Haushalt: „{same.Label}“");
        Db.Execute("INSERT INTO hh_bank(household, user, money, label, added, iban, owner) VALUES($h, $u, $m, $l, $a, $ib, $o)",
            ("$h", h), ("$u", user), ("$m", money), ("$l", label), ("$a", Now), ("$ib", iban), ("$o", owner));
        return BankLinks(h).Last(b => b.User == user && b.Money == money);
    }

    /// <summary>Gehört das Konto einem Mitglied oder dem Haushalt (Zahler/Empfänger beim Übernehmen)?</summary>
    public void SetBankOwner(long h, long id, string owner)
    {
        if (owner is not ("member" or "household")) throw new ArgumentException("Unbekannter Besitzer.");
        BankLink(h, id);
        Db.Execute("UPDATE hh_bank SET owner = $o WHERE household = $h AND id = $i", ("$o", owner), ("$h", h), ("$i", id));
    }

    /// <summary>IBAN nachtragen (Konten, die vor 2.2 hinzugefügt wurden).</summary>
    public void SetBankIban(long h, long id, string iban) =>
        Db.Execute("UPDATE hh_bank SET iban = $ib WHERE household = $h AND id = $i", ("$ib", iban), ("$h", h), ("$i", id));

    public void RemoveBank(long h, long id) => Db.Execute("DELETE FROM hh_bank WHERE household = $h AND id = $i", ("$h", h), ("$i", id));

    /// <summary>Alte Buchungen ohne Merkmal: übernommen über Konto und Umsatz (Umsatz-ID → Buchungen).</summary>
    public Dictionary<long, List<long>> TakenTx(long h, long link) =>
        Db.Query("SELECT bank_tx, id FROM hh_entry WHERE household = $h AND bank_link = $l AND bank_tx IS NOT NULL AND bank_ref IS NULL",
                r => (r.GetInt64(0), r.GetInt64(1)), ("$h", h), ("$l", link))
            .GroupBy(x => x.Item1).ToDictionary(g => g.Key, g => g.Select(x => x.Item2).ToList());

    /// <summary>Übernommene Umsätze per Merkmal (Merkmal → Buchungen).</summary>
    public Dictionary<string, List<long>> TakenRefs(long h) =>
        Db.Query("SELECT bank_ref, id FROM hh_entry WHERE household = $h AND bank_ref IS NOT NULL", r => (r.GetString(0), r.GetInt64(1)), ("$h", h))
            .GroupBy(x => x.Item1).ToDictionary(g => g.Key, g => g.Select(x => x.Item2).ToList());

    /// <summary>Buchungen zu einem Umsatz (per Merkmal oder alt per Konto und Umsatz).</summary>
    public List<HhEntry> EntriesOfTx(long h, string bankRef, long link, long tx) =>
        Db.Query($"SELECT {EntryCols} FROM hh_entry WHERE household = $h AND (bank_ref = $r OR (bank_ref IS NULL AND bank_link = $l AND bank_tx = $t)) ORDER BY id",
            ReadEntry, ("$h", h), ("$r", bankRef), ("$l", link), ("$t", tx));

    /// <summary>Buchung mit einem Umsatz verknüpfen oder lösen (bankRef null).</summary>
    public void SetBank(long h, long entry, long? link, long? tx, string? bankRef) =>
        Db.Execute("UPDATE hh_entry SET bank_link = $l, bank_tx = $t, bank_ref = $r, modified = $now WHERE household = $h AND id = $i",
            ("$l", bankRef == null ? null : link), ("$t", bankRef == null ? null : tx), ("$r", bankRef), ("$now", Now), ("$h", h), ("$i", entry));

    /// <summary>
    /// Zustand von Umsätzen im Haushalt (Merkmal → Zustand): „hidden“ (ausgeblendet) oder „counter:&lt;Buchung&gt;“ (Gegenbuchung einer Umbuchung zwischen zwei
    /// Konten des Haushalts, gezählt bei der Buchung).
    /// </summary>
    public Dictionary<string, string> TxStates(long h) =>
        Db.Query("SELECT ref, state FROM hh_txstate WHERE household = $h", r => (r.GetString(0), r.GetString(1)), ("$h", h)).ToDictionary(x => x.Item1, x => x.Item2);

    public void SetTxState(long h, IEnumerable<string> refs, string? state, string user) => Db.Transaction(t =>
    {
        foreach (var r in refs.Distinct())
            if (state != null)
                t.Execute("""
                    INSERT INTO hh_txstate(household, ref, state, user, at) VALUES($h, $r, $s, $u, $a)
                    ON CONFLICT(household, ref) DO UPDATE SET state = $s, user = $u, at = $a
                    """, ("$h", h), ("$r", r), ("$s", state), ("$u", user), ("$a", Now));
            else t.Execute("DELETE FROM hh_txstate WHERE household = $h AND ref = $r", ("$h", h), ("$r", r));
        return 0;
    });

    /// <summary>Gegenbuchungen einer Buchung wieder lösen (Buchung gelöscht oder vom Umsatz gelöst).</summary>
    public List<string> DropCounters(long h, long entry)
    {
        var refs = Db.Query("SELECT ref FROM hh_txstate WHERE household = $h AND state = $s", r => r.GetString(0), ("$h", h), ("$s", "counter:" + entry.ToString(CultureInfo.InvariantCulture)));
        SetTxState(h, refs, null, "");
        return refs;
    }

    /// <summary>
    /// Merkmal je Umsatz: Konto (IBAN), Buchungstag, Betrag und eine Prüfsumme über Name, Verwendungszweck und Ende-zu-Ende-Referenz.
    /// Gleiche Umsätze am selben Tag (zweimal derselbe Kaffee) bekommen „#2“, „#3“ in der Reihenfolge ihrer Kennung.
    /// </summary>
    public static Dictionary<long, string> Refs(string accountKey, IEnumerable<(long Id, string Date, long Cents, string Name, string Purpose, string EndToEnd)> txs)
    {
        var result = new Dictionary<long, string>();
        var seen = new Dictionary<string, int>();
        foreach (var t in txs.OrderBy(x => x.Id))
        {
            var text = (t.Name ?? "").Trim().ToLowerInvariant() + "|" + (t.Purpose ?? "").Trim().ToLowerInvariant() + "|" + (t.EndToEnd ?? "").Trim();
            var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(text)))[..16].ToLowerInvariant();
            var key = $"{accountKey}|{t.Date}|{t.Cents}|{hash}";
            var n = seen[key] = seen.GetValueOrDefault(key) + 1;
            result[t.Id] = n == 1 ? key : key + "#" + n.ToString(CultureInfo.InvariantCulture);
        }
        return result;
    }

    // ---------------- Doppelte Belege, ähnliche Buchungen ----------------

    /// <summary>Buchungen mit demselben Beleg (gleiche Prüfsumme oder dieselbe Datei), außer <paramref name="except"/>.</summary>
    public List<HhEntry> SameReceipt(long h, string? hash, string? user, long? file, long except = 0) =>
        hash == null && (user == null || file == null) ? []
        : Db.Query($"""
            SELECT {EntryCols} FROM hh_entry WHERE household = $h AND id <> $x
                AND ((receipt_hash IS NOT NULL AND receipt_hash = $rh) OR (receipt_user = $u AND receipt_file = $f))
            """, ReadEntry, ("$h", h), ("$x", except), ("$rh", hash), ("$u", user), ("$f", file));

    /// <summary>
    /// Ähnliche Buchungen: gleicher Betrag, höchstens <paramref name="days"/> Tage auseinander, gleiche Richtung (Einnahme oder nicht); gleicher Händler zählt mehr.
    /// Score wie in Finanzen: 85 − 3 je Tag, +10 bei gleichem Namen. Für die Warnung „schon gebucht“ und für Vorschläge zu einem Bankumsatz.
    /// </summary>
    public List<(HhEntry Entry, int Score)> Similar(long h, long amount, string date, bool income, string? party, int days = 10, long except = 0, bool withoutBank = false)
    {
        if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)) return [];
        var from = d.AddDays(-days).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var to = d.AddDays(days).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        return Rank(Entries(h, from, to), amount, date, income, party, days, except, withoutBank);
    }

    /// <summary>Wie <see cref="Similar"/>, aber über schon geladene Buchungen (Vorschläge für eine ganze Umsatzliste).</summary>
    public static List<(HhEntry Entry, int Score)> Rank(IEnumerable<HhEntry> entries, long amount, string date, bool income, string? party, int days = 10, long except = 0,
        bool withoutBank = false)
    {
        if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)) return [];
        var list = new List<(HhEntry, int)>();
        foreach (var e in entries)
        {
            if (e.Id == except || e.Amount != amount || (e.Kind == "income") != income) continue;
            if (withoutBank && (e.BankRef != null || e.BankTx != null)) continue;
            int gap = Math.Abs(DateOnly.ParseExact(e.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture).DayNumber - d.DayNumber);
            if (gap > days) continue;
            int score = 85 - 3 * gap + (party != null && e.Party != null && PartyLike(party, e.Party) ? 10 : 0);
            list.Add((e, Math.Clamp(score, 1, 100)));
        }
        return list.OrderByDescending(x => x.Item2).ThenByDescending(x => x.Item1.Date).ToList();
    }

    // [feature:hhdouble]
    /// <summary>
    /// Derselbe Bon noch einmal: gleicher Betrag, gleiches Datum, gleiche Richtung und gleicher Händler (wie <see cref="PartyLike"/>).
    /// Ohne Händler auf einer Seite kein Treffer - dann bleibt es bei „ähnlich“.
    /// </summary>
    public static bool SameBon(HhEntry e, long amount, string date, bool income, string? party) =>
        e.Amount == amount && e.Date == date && (e.Kind == "income") == income
        && !string.IsNullOrWhiteSpace(party) && !string.IsNullOrWhiteSpace(e.Party) && PartyLike(party, e.Party);
    // [/feature:hhdouble]

    private static readonly HashSet<string> LegalWords = ["gmbh", "mbh", "ag", "kg", "ohg", "gbr", "ug", "co", "ev", "ek", "und", "the", "ltd", "inc", "llc", "se"];

    /// <summary>Gleicher Händler: ein gemeinsames Wort aus mindestens drei Buchstaben (ohne Rechtsform, wie in Finanzen) oder der kurze Name als ganzes Wort (dm).</summary>
    public static bool PartyLike(string a, string b)
    {
        static HashSet<string> Words(string s) => s.ToLowerInvariant().Split(s.Where(c => !char.IsLetterOrDigit(c)).Distinct().ToArray(), StringSplitOptions.RemoveEmptyEntries)
            .Where(w => w.Length >= 3 && !LegalWords.Contains(w)).ToHashSet();
        if (string.IsNullOrWhiteSpace(a) || string.IsNullOrWhiteSpace(b)) return false;
        if (Words(a).Overlaps(Words(b))) return true;
        var (shortName, longName) = a.Trim().Length <= b.Trim().Length ? (a.Trim(), b) : (b.Trim(), a);
        return shortName.Length >= 2 && System.Text.RegularExpressions.Regex.IsMatch(longName,
            $@"(?<![\p{{L}}]){System.Text.RegularExpressions.Regex.Escape(shortName)}(?![\p{{L}}])", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
    }

    // ---------------- Belege zum Prüfen ----------------

    public const string Queued = "queued", Reading = "reading", Ready = "ready", Failed = "error";

    private const string PendingCols = "id, household, user, path, file, name, state, result, error, origin, at";

    private static HhPending ReadPending(IDataRecord r) => new(r.GetInt64(0), r.GetInt64(1), r.GetString(2), r.GetString(3), r.IsDBNull(4) ? null : r.GetInt64(4),
        r.GetString(5), r.GetString(6), r.IsDBNull(7) ? null : r.GetString(7), r.IsDBNull(8) ? null : r.GetString(8), r.GetString(9), r.GetInt64(10));

    /// <summary>Beleg einreihen; null, wenn dieselbe Herkunft schon in der Liste liegt.</summary>
    public HhPending? AddPending(long h, string user, string path, long? file, string name, string origin)
    {
        if (origin.Length > 0 && HasPending(h, user, origin)) return null;
        var id = Db.Transaction(t =>
        {
            t.Execute("INSERT INTO hh_pending(household, user, path, file, name, state, origin, at) VALUES($h, $u, $p, $f, $n, 'queued', $o, $a)",
                ("$h", h), ("$u", user), ("$p", path), ("$f", file), ("$n", name.Length > 200 ? name[..200] : name), ("$o", origin), ("$a", Now));
            return Convert.ToInt64(t.Scalar("SELECT last_insert_rowid()"));
        });
        return PendingItem(h, user, id);
    }

    public bool HasPending(long h, string user, string origin) =>
        Db.Scalar("SELECT id FROM hh_pending WHERE household = $h AND user = $u AND origin = $o", ("$h", h), ("$u", user), ("$o", origin)) != null;

    /// <summary>Schon gelesen eingereiht (Mailtext): gleich fertig.</summary>
    public void PendingReady(long id, string result) =>
        Db.Execute("UPDATE hh_pending SET state = 'ready', result = $r, error = NULL WHERE id = $i", ("$r", result), ("$i", id));

    /// <summary>Eigene Belege zum Prüfen, älteste zuerst.</summary>
    public List<HhPending> Pending(long h, string user) =>
        Db.Query($"SELECT {PendingCols} FROM hh_pending WHERE household = $h AND user = $u ORDER BY at, id", ReadPending, ("$h", h), ("$u", user));

    public HhPending PendingItem(long h, string user, long id) =>
        Db.Query($"SELECT {PendingCols} FROM hh_pending WHERE household = $h AND user = $u AND id = $i", ReadPending, ("$h", h), ("$u", user), ("$i", id)).FirstOrDefault()
        ?? throw new KeyNotFoundException("Der Beleg liegt nicht mehr in der Liste.");

    /// <summary>Nächster Beleg zum Lesen (steht danach auf reading), null: keiner.</summary>
    public HhPending? NextPending()
    {
        var next = Db.Transaction(t =>
        {
            var id = t.Scalar("SELECT id FROM hh_pending WHERE state = 'queued' ORDER BY at, id LIMIT 1");
            if (id == null) return 0L;
            t.Execute("UPDATE hh_pending SET state = 'reading' WHERE id = $i", ("$i", id));
            return Convert.ToInt64(id);
        });
        return next == 0 ? null : Db.Query($"SELECT {PendingCols} FROM hh_pending WHERE id = $i", ReadPending, ("$i", next)).FirstOrDefault();
    }

    public void PendingDone(long id, string? result, string? error) =>
        Db.Execute("UPDATE hh_pending SET state = $s, result = $r, error = $e WHERE id = $i AND state = 'reading'",
            ("$s", error == null ? Ready : Failed), ("$r", result), ("$e", error), ("$i", id));

    /// <summary>Nach einem Neustart: halb Gelesenes neu einreihen.</summary>
    public int RequeuePending() => Db.Execute("UPDATE hh_pending SET state = 'queued' WHERE state = 'reading'");

    /// <summary>Erneut lesen (nach einem Fehler, etwa ohne Texterkennung).</summary>
    public void RetryPending(long h, string user, long id) =>
        Db.Execute("UPDATE hh_pending SET state = 'queued', result = NULL, error = NULL WHERE household = $h AND user = $u AND id = $i", ("$h", h), ("$u", user), ("$i", id));

    public void RemovePending(long h, string user, long id) =>
        Db.Execute("DELETE FROM hh_pending WHERE household = $h AND user = $u AND id = $i", ("$h", h), ("$u", user), ("$i", id));
}
