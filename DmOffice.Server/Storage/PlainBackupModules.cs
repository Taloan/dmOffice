using System.Globalization;
using System.Text;
using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice.Storage;

/// <summary>
/// Bereiche des Datenexports für die neueren Module (Kennung exportmore, docs/datensicherung-konzept.md „Bereiche und Formate“).
/// Für jeden Bereich gilt: höchstens das, was der Benutzer in der Oberfläche sieht, keine Zugangsdaten und Schlüssel.
/// Ein Bereich erscheint nur, wenn sein Modul eingeschaltet ist.
/// </summary>
public static partial class PlainBackupAreas
{
    /// <summary>Gibt es den Bereich für diesen Benutzer?</summary>
    private static bool MoreAvailable(string area, UserSpace space, IServiceProvider? services) => ModuleOn(area) && area switch
    {
        PlainBackup.Audio => DmOffice.Audio.AudioFolders.Enabled(space.User),
        _ => true,
    };

    /// <summary>Sind der Schalter und das Modul des Bereichs eingeschaltet?</summary>
    internal static bool ModuleOn(string area) => Features.On(Features.ExportMore) && area switch
    {
        // [feature:household]
        PlainBackup.Household => Features.On(Features.Household),
        // [/feature:household]
        PlainBackup.Audio => Features.On(Features.Audio),
        // [feature:headlines]
        PlainBackup.Headlines => Features.On(Features.Headlines),
        // [/feature:headlines]
        PlainBackup.Chat => Features.On(Features.ExportFull) && Features.On(Features.Chat), // [feature:exportfull]
        PlainBackup.Prefs => Features.On(Features.ExportFull), // [feature:exportfull]
        _ => false,
    };

    /// <param name="exported">Pfade im Ziel, die schon in diesem Lauf stehen (eigene Dateien werden dann nur genannt, nicht doppelt kopiert)</param>
    private static IEnumerable<PlainItem> MoreItems(UserSpace space, HashSet<string> on, PlainBackup.Names names,
        Dictionary<string, string> fileMap, HashSet<string> exported, bool en, IServiceProvider? services, List<PlainGap>? gaps)
    {
        var list = new List<PlainItem>();
        // Ein Fehler in einem Bereich bricht nur diesen ab; was von ihm schon am Ziel liegt, bleibt dort (folder)
        void Add(string area, string folder, Func<IEnumerable<PlainItem>> items)
        {
            if (!on.Contains(area)) return;
            try { list.AddRange(items().ToList()); }
            catch (Exception e) { Gap(gaps, services, area, folder, e); }
        }
        // [feature:household]
        Add(PlainBackup.Household, names.L.Household, () => HouseholdItems(space, names, fileMap, exported, en, services));
        // [/feature:household]
        Add(PlainBackup.Audio, names.L.Audio, () => AudioItems(space, names, services));
        // [feature:headlines]
        Add(PlainBackup.Headlines, names.L.Headlines, () => HeadlineItems(space, names, en));
        // [/feature:headlines]
        return list;
    }

    // ---------------- Gemeinsames ----------------

    private static PlainItem Text(string path, string content) =>
        new(path, null, 0, null, async o => await o.WriteAsync(Utf8.GetBytes(content)), Collection: true);

    /// <summary>Tabelle wie die anderen: UTF-8 mit BOM, Semikolon, keine Formeln.</summary>
    private static PlainItem Table(string path, string[] head, IEnumerable<string?[]> rows)
    {
        var sb = new StringBuilder("﻿");
        sb.Append(string.Join(';', head.Select(Cell))).Append("\r\n");
        foreach (var r in rows) sb.Append(string.Join(';', r.Select(Cell))).Append("\r\n");
        return Text(path, sb.ToString());
    }

    /// <summary>Wie <see cref="Csv"/>; eine Zahl mit Minus davor ist keine Formel und bleibt eine Zahl.</summary>
    private static string Cell(string? v) =>
        v is ['-', _, ..] && v[1..].All(c => char.IsAsciiDigit(c) || c is ',' or '.') && char.IsAsciiDigit(v[1]) ? v : Csv(v);

    /// <summary>Betrag mit zwei Nachkommastellen in der Schreibweise der Sprache.</summary>
    private static string Money(long? cents, bool en) =>
        cents is { } c ? (c / 100m).ToString("0.00", CultureInfo.GetCultureInfo(en ? "en-US" : "de-DE")) : "";

    private static string UserName(IServiceProvider? services, string? id)
    {
        if (id == null) return "";
        var u = (services?.GetService(typeof(UserStore)) as UserStore)?.ById(id);
        return u == null ? "?" : string.IsNullOrWhiteSpace(u.DisplayName) ? u.Login : u.DisplayName;
    }

    /// <summary>Ein Name als einzelner Ordner- oder Dateiname.</summary>
    private static string Part(string? name, string fallback)
    {
        var n = Name(name ?? "", fallback).Replace('/', '-').Replace('\\', '-');
        return DmOffice.Dms.DmsImport.SafeName(n.Length > 100 ? n[..100].Trim() : n);
    }

    private static string OneLine(string? s) => (s ?? "").Replace("\r", " ").Replace("\n", " ").Trim();

    // [feature:household]
    // ---------------- Haushalt ----------------

    private static readonly Dictionary<string, (string De, string En)> HouseholdCategories = new()
    {
        ["food"] = ("Lebensmittel und Getränke", "Food and drinks"), ["drugstore"] = ("Drogerie und Gesundheit", "Drugstore and health"),
        ["household"] = ("Haushalt", "Household"), ["electronics"] = ("Elektronik", "Electronics"), ["clothing"] = ("Kleidung und Schuhe", "Clothing and shoes"),
        ["home"] = ("Wohnen und Garten", "Home and garden"), ["leisure"] = ("Freizeit", "Leisure"), ["pet"] = ("Haustier", "Pets"), ["other"] = ("Sonstiges", "Other"),
        ["salary"] = ("Lohn und Gehalt", "Wages and salary"), ["benefits"] = ("Staatliche Leistungen", "Public benefits"), ["refund"] = ("Erstattungen", "Refunds"),
        ["income"] = ("Sonstige Einnahmen", "Other income"), ["furniture"] = ("Möbel", "Furniture"), ["appliances"] = ("Haushaltsgeräte", "Appliances"),
        ["tools"] = ("Werkzeug", "Tools"), ["hobby"] = ("Hobby", "Hobby"), ["valuables"] = ("Schmuck und Wertsachen", "Jewellery and valuables"),
    };

    /// <summary>
    /// Je Haushalt, in dem der Benutzer aktives Mitglied ist, ein Ordner: Buchungen, Positionen, wiederkehrende Buchungen, Belege und
    /// das Inventar mit seinen Fotos und Dokumenten - jeweils nur, was er dort auch sieht (private Exemplare anderer fehlen).
    /// </summary>
    private static IEnumerable<PlainItem> HouseholdItems(UserSpace space, PlainBackup.Names names, Dictionary<string, string> fileMap,
        HashSet<string> exported, bool en, IServiceProvider? services)
    {
        if (services?.GetService(typeof(DmOffice.Household.HouseholdStore)) is not DmOffice.Household.HouseholdStore store
            || services.GetService(typeof(Spaces)) is not Spaces spaces) yield break;
        var me = space.User.Id;
        string T(string de, string english) => en ? english : de;
        foreach (var h in store.Of(me).Where(h => h.Members.Any(m => m.User == me && m.State == DmOffice.Household.HouseholdStore.Active)).OrderBy(h => h.Id))
        {
            var dir = names.Take(PlainBackup.Join(names.L.Household, Part(h.Name, "Haushalt " + h.Id)));
            var categories = store.Categories(h.Id).GroupBy(c => c.Id).ToDictionary(g => g.Key, g => g.First().Name);
            string Category(string? id) => id == null ? ""
                : categories.GetValueOrDefault(id) ?? (HouseholdCategories.TryGetValue(id, out var d) ? T(d.De, d.En) : id);
            string Party(DmOffice.Household.HhParty p) => p.IsHousehold ? T("Haushalt", "Household") : p.IsExternal ? p.Name ?? "" : UserName(services, p.User);
            string Kind(string k) => k == "income" ? T("Einnahme", "Income") : k == "transfer" ? T("Zwischen Mitgliedern und Haushalt", "Between members and household") : T("Ausgabe", "Expense");
            string Payment(string? p) => p switch { "cash" => T("Bar", "Cash"), "card" => T("Karte", "Card"), "transfer" => T("Überweisung", "Bank transfer"), "other" => T("Andere", "Other"), _ => "" };

            var copies = new List<PlainItem>();
            // Pfad im Ziel zu einer sichtbaren Datei: die eigene unter „Dateien“, sonst eine Kopie im Ordner des Haushalts. check
            // prüft beim Übertragen noch einmal, dass der Benutzer genau diese Datei sehen darf.
            var placed = new Dictionary<(string User, string Path), string>();
            string Place(string owner, FileEntry f, Func<FileEntry?> check, params string[] sub)
            {
                if (owner == me && fileMap.GetValueOrDefault(f.Path) is { } mine && exported.Contains(mine)) return mine;
                if (placed.TryGetValue((owner, f.Path), out var known)) return known;
                var target = names.Take(PlainBackup.Join([dir, .. sub, f.Name]));
                var db = spaces.Get(owner).Db;
                var etag = f.Etag;
                copies.Add(new PlainItem(target, "hh:" + etag.Trim('"'), f.Size, () => check() is { } now && now.Etag == etag
                    ? FileStore.OpenRead(db, now.Path) : throw new IOException("Die Datei ist nicht mehr verfügbar."), null, Modified: f.Modified));
                return placed[(owner, f.Path)] = target;
            }
            // Im Ordner des Haushalts relativ, damit die Verweise in den Listen auch nach dem Kopieren des Ordners stimmen
            string Rel(string path) => path.StartsWith(dir + "/", StringComparison.Ordinal) ? path[(dir.Length + 1)..] : path;

            var entries = store.Entries(h.Id).AsEnumerable().Reverse().ToList();
            var receipts = new Dictionary<long, string>();
            foreach (var e in entries)
            {
                if (e.ReceiptUser is not { } owner || e.ReceiptPath == null) continue;
                var entry = e;
                try
                {
                    var db = spaces.Get(owner).Db;
                    FileEntry? Check() => DmOffice.Household.HouseholdApi.ReceiptFor(db, h, entry, me);
                    if (Check() is { } f)
                        receipts[e.Id] = Rel(Place(owner, f, Check, T("Belege", "Receipts"), e.Date.Length >= 4 ? e.Date[..4] : "-"));
                }
                catch (KeyNotFoundException) { /* Benutzer gibt es nicht mehr */ }
            }
            yield return Table(names.Take(PlainBackup.Join(dir, T("Buchungen.csv", "Entries.csv"))),
                [T("Nr", "No"), T("Datum", "Date"), T("Art", "Kind"), T("Betrag", "Amount"), T("Wirkung auf den Saldo", "Effect on balance"), T("Zahler", "Payer"),
                    T("Empfänger", "Payee"), T("Kategorie", "Category"), T("Zahlungsart", "Payment"), T("Notiz", "Note"), T("Erfasst von", "Entered by"), T("Beleg", "Receipt")],
                entries.Select(e => new string?[]
                {
                    e.Id.ToString(CultureInfo.InvariantCulture), e.Date, Kind(e.Kind), Money(e.Amount, en), Money(e.Effect, en), Party(e.Payer), Party(e.Payee),
                    Category(e.Category), Payment(e.Payment), e.Note, UserName(services, e.Author), receipts.GetValueOrDefault(e.Id),
                }));
            if (entries.Any(e => e.Items.Count > 0))
                yield return Table(names.Take(PlainBackup.Join(dir, T("Positionen.csv", "Items.csv"))),
                    [T("Buchung Nr", "Entry no"), T("Datum", "Date"), T("Bezeichnung", "Name"), T("Menge", "Quantity"), T("Einheit", "Unit"), T("Einzelpreis", "Unit price"),
                        T("Betrag", "Amount"), T("Steuersatz %", "Tax rate %"), T("Kategorie", "Category")],
                    entries.SelectMany(e => e.Items.Select(i => new string?[]
                    {
                        e.Id.ToString(CultureInfo.InvariantCulture), e.Date, i.Name, i.Qty?.ToString(CultureInfo.GetCultureInfo(en ? "en-US" : "de-DE")), i.Unit,
                        Money(i.Price, en), Money(i.Amount, en), i.Rate?.ToString(CultureInfo.InvariantCulture), Category(i.Category),
                    })));
            var recurring = store.Recurrings(h.Id);
            if (recurring.Count > 0)
            {
                string Every(DmOffice.Household.HhRecurring r) => r.Every + " " + r.Unit switch
                {
                    "day" => T("Tag(e)", "day(s)"), "week" => T("Woche(n)", "week(s)"), "year" => T("Jahr(e)", "year(s)"), _ => T("Monat(e)", "month(s)"),
                };
                yield return Table(names.Take(PlainBackup.Join(dir, T("Wiederkehrende Buchungen.csv", "Recurring entries.csv"))),
                    [T("Art", "Kind"), T("Betrag", "Amount"), T("Zahler", "Payer"), T("Empfänger", "Payee"), T("Kategorie", "Category"), T("Notiz", "Note"),
                        T("Alle", "Every"), T("Start", "Start"), T("Ende", "End"), T("Nächster Termin", "Next date")],
                    recurring.Select(r => new string?[]
                    {
                        Kind(r.Kind), Money(r.Amount, en), Party(r.Payer), Party(r.Payee), Category(r.Category), r.Note, Every(r), r.Start, r.End, r.Next,
                    }));
            }
            // [feature:hhitems]
            if (Features.On(Features.HouseholdItems))
                foreach (var item in InventoryExport(store, spaces, h, me, names, dir, en, services, Category, Party, Place, Rel))
                    yield return item;
            // [/feature:hhitems]
            foreach (var copy in copies) yield return copy;
        }
    }

    // [feature:hhitems]
    private delegate string PlaceFile(string owner, FileEntry f, Func<FileEntry?> check, params string[] sub);

    private static IEnumerable<PlainItem> InventoryExport(DmOffice.Household.HouseholdStore store, Spaces spaces, DmOffice.Household.HhHousehold h, string me,
        PlainBackup.Names names, string dir, bool en, IServiceProvider services, Func<string?, string> category,
        Func<DmOffice.Household.HhParty, string> party, PlaceFile place, Func<string, string> rel)
    {
        string T(string de, string english) => en ? english : de;
        // Nur, was der Benutzer sieht
        var rows = store.Inventory(h.Id, me, new DmOffice.Household.HhInventoryFilter(Status: "all"));
        if (rows.Count == 0) yield break;
        var places = store.Places(h.Id);
        var folder = PlainBackup.Join(dir, T("Inventar", "Inventory"));
        var byUnit = rows.SelectMany(r => r.Units.Select(u => (r.Item, Unit: u))).ToDictionary(x => x.Unit.Id, x => x);
        // Kennung eines Exemplars in allen drei Listen
        string Label(long? unit) => unit is { } id && byUnit.TryGetValue(id, out var x)
            ? x.Item.Name + " #" + id.ToString(CultureInfo.InvariantCulture) : "";
        string Status(string? s) => s switch { "lent" => T("Verliehen", "Lent out"), "repair" => T("In Reparatur", "Being repaired"), "gone" => T("Ausgeschieden", "Disposed of"), "use" => T("In Verwendung", "In use"), _ => "" };
        string Reason(string? r) => r switch
        {
            "sold" => T("Veräußert/weggegeben", "Sold/given away"), "returned" => T("Zurückgegeben", "Returned"), "gifted" => T("Verschenkt", "Given away"),
            "discarded" => T("Entsorgt", "Discarded"), "lost" => T("Verloren", "Lost"), "stolen" => T("Gestohlen", "Stolen"), "inherited" => T("Vererbt", "Inherited"), _ => "",
        };
        string Condition(string? c) => c switch { "new" => T("Neu", "New"), "good" => T("Gut", "Good"), "used" => T("Gebraucht", "Used"), "defective" => T("Defekt", "Defective"), _ => "" };
        yield return Table(names.Take(PlainBackup.Join(folder, T("Inventar.csv", "Inventory.csv"))),
            [T("Exemplar", "Piece"), T("Gegenstand", "Item"), T("Hersteller", "Manufacturer"), T("Modell", "Model"), T("Kategorie", "Category"), T("Ort", "Place"),
                T("Eigentümer", "Owner"), T("Privat", "Private"), T("Seriennummer", "Serial number"), T("Gekauft", "Bought"), T("Preis", "Price"), T("Händler", "Merchant"),
                T("Garantie bis", "Warranty until"), T("Wiederbeschaffungswert", "Replacement value"), T("Zustand", "Condition"), T("Status", "Status"), T("Seit", "Since"),
                T("Grund", "Reason"), T("Erlös", "Proceeds"), T("Zubehör zu", "Accessory of"), T("Buchung Nr", "Entry no"), T("Eigenschaften", "Properties"),
                T("Notiz zum Gegenstand", "Item note"), T("Notiz zum Exemplar", "Piece note")],
            rows.SelectMany(r => r.Units.Select(u => new string?[]
            {
                Label(u.Id), r.Item.Name, r.Item.Manufacturer, r.Item.Model, category(r.Item.Category), DmOffice.Household.HouseholdStore.PlacePath(places, u.Place),
                party(u.Owner), u.Private ? T("ja", "yes") : "", u.Serial, u.Bought, Money(u.Price, en), u.Merchant, u.Warranty, Money(u.Value, en), Condition(u.Condition),
                Status(u.Status), u.StatusDate, Reason(u.Reason), Money(u.Proceeds, en), Label(u.Parent), u.Entry?.ToString(CultureInfo.InvariantCulture),
                string.Join("; ", (r.Item.Properties ?? []).Select(p => p.Name + ": " + p.Value)), r.Item.Note, u.Note,
            })));
        var events = rows.SelectMany(r => store.InventoryEvents(h.Id, r.Item.Id, me)).ToList();
        if (events.Count > 0)
            yield return Table(names.Take(PlainBackup.Join(folder, T("Verlauf.csv", "History.csv"))),
                [T("Exemplar", "Piece"), T("Datum", "Date"), T("Ereignis", "Event"), T("Von", "From"), T("Nach", "To"), T("Grund", "Reason"), T("Text", "Text"), T("Erfasst von", "Entered by")],
                events.Select(e =>
                {
                    string? Value(string? v) => e.Kind == "status" ? Status(v) : v;
                    return new string?[]
                    {
                        Label(e.Unit), e.Date, e.Kind == "acquired" ? T("Angeschafft", "Acquired") : e.Kind == "place" ? T("Ort geändert", "Place changed") : e.Kind == "status" ? T("Status geändert", "Status changed") : e.Kind,
                        Value(e.Data.From), Value(e.Data.To), Reason(e.Data.Reason), e.Text, UserName(services, e.User),
                    };
                }));
        string LinkKind(string k) => k switch
        {
            "photo" => T("Foto", "Photo"), "invoice" => T("Rechnung", "Invoice"), "warranty" => T("Garantie", "Warranty"), "manual" => T("Anleitung", "Manual"),
            "repair" => T("Reparatur", "Repair"), _ => T("Sonstiges", "Other"),
        };
        var files = new List<string?[]>();
        foreach (var row in rows)
            foreach (var link in store.InventoryLinks(h.Id, row.Item.Id, me))
            {
                var l = link;
                var mine = l.User == me;
                FileEntry? Check() => DmOffice.Household.HouseholdInventory.Resolve(spaces, h, l, me)?.File;
                var file = Check();
                // Wie in der Oberfläche: Dokumente aus dem DMS öffnet nur, wem sie gehören; Namen aus dem Tresor anderer und nicht
                // mehr verfügbarer Dateien anderer bleiben verborgen
                var available = l.Dms != null ? mine : file != null;
                var hide = !mine && (l.Dms != null ? l.Tresor : !available);
                string? target = null;
                if (available && file != null)
                    try { target = rel(place(l.User, file, Check, T("Inventar", "Inventory"), Part(row.Item.Name, "#" + row.Item.Id))); }
                    catch (KeyNotFoundException) { }
                files.Add([row.Item.Name, Label(l.Unit), LinkKind(l.Kind), hide ? "" : file?.Name ?? l.Name, UserName(services, l.User), target]);
            }
        if (files.Count > 0)
            yield return Table(names.Take(PlainBackup.Join(folder, T("Fotos und Dokumente.csv", "Photos and documents.csv"))),
                [T("Gegenstand", "Item"), T("Exemplar", "Piece"), T("Art", "Kind"), T("Name", "Name"), T("Von", "From"), T("Datei", "File")], files);
    }

    // [/feature:hhitems]
    // [/feature:household]
    // ---------------- Audiothek ----------------

    /// <summary>Je Wiedergabeliste eine M3U-Datei (UTF-8): die sichtbaren Titel als „externer Ordner/Pfad“. Die Musik selbst liegt in
    /// den externen Ordnern und kommt nicht mit; die automatischen Listen entstehen aus dem Hörverlauf.</summary>
    private static IEnumerable<PlainItem> AudioItems(UserSpace space, PlainBackup.Names names, IServiceProvider? services)
    {
        if (services?.GetService(typeof(ServerConfig)) is not ServerConfig config) yield break;
        var lists = DmOffice.Audio.AudioPlaylists.List(space, config);
        if (lists.Count == 0) yield break;
        var tracks = DmOffice.Audio.AudioFolders.List(space, config).ToDictionary(t => t.Source + "/" + t.Path);
        var sources = DmOffice.Audio.AudioFolders.Of(space.Db).ToDictionary(s => s.Id, s => s.Mount);
        var mounts = ExternalFolders.MountsOf(space, config).GroupBy(m => m.Id).ToDictionary(g => g.Key, g => g.First().Name);
        foreach (var list in lists)
        {
            var sb = new StringBuilder("#EXTM3U\n");
            sb.Append("#PLAYLIST:").Append(OneLine(list.Name)).Append('\n');
            foreach (var id in DmOffice.Audio.AudioPlaylists.Get(space, config, list.Id).Tracks)
            {
                if (!tracks.TryGetValue(id, out var t)) continue;
                var title = t.Title ?? Path.GetFileNameWithoutExtension(t.Path);
                sb.Append("#EXTINF:").Append(t.Duration is { } d ? (long)Math.Round(d) : -1).Append(',')
                    .Append(OneLine(t.Artist == null ? title : t.Artist + " - " + title)).Append('\n');
                sb.Append(OneLine(PlainBackup.Join(mounts.GetValueOrDefault(sources.GetValueOrDefault(t.Source, ""), t.Source)) + "/" + t.Path)).Append('\n');
            }
            yield return Text(names.Take(PlainBackup.Join(names.L.Audio, Part(list.Name, list.Id) + ".m3u8")), sb.ToString());
        }
    }

    // [feature:headlines]
    // ---------------- Schlagzeilen ----------------

    /// <summary>Die abonnierten Quellen als OPML (in Feed-Programme importierbar). Anmeldedaten in einer Adresse bleiben weg.</summary>
    private static IEnumerable<PlainItem> HeadlineItems(UserSpace space, PlainBackup.Names names, bool en)
    {
        var sources = DmOffice.Headlines.HeadlinesApi.Of(space.Db).Sources;
        if (sources.Count == 0) yield break;
        static string Clean(string url) =>
            Uri.TryCreate(url, UriKind.Absolute, out var u) && u.UserInfo.Length > 0 ? new UriBuilder(u) { UserName = "", Password = "" }.Uri.AbsoluteUri : url;
        var title = en ? "Headlines" : "Schlagzeilen";
        var opml = new System.Xml.Linq.XElement("opml", new System.Xml.Linq.XAttribute("version", "2.0"),
            new System.Xml.Linq.XElement("head", new System.Xml.Linq.XElement("title", title)),
            new System.Xml.Linq.XElement("body", sources.Select(s =>
            {
                var name = XmlText(s.Name.Length > 0 ? s.Name : Clean(s.Url));
                return new System.Xml.Linq.XElement("outline", new System.Xml.Linq.XAttribute("type", "rss"),
                    new System.Xml.Linq.XAttribute("text", name), new System.Xml.Linq.XAttribute("title", name),
                    new System.Xml.Linq.XAttribute("xmlUrl", XmlText(Clean(s.Url))));
            })));
        yield return Text(names.Take(PlainBackup.Join(names.L.Headlines, (en ? "Subscriptions" : "Abos") + ".opml")),
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" + opml + "\n");
    }

    private static string XmlText(string s) => new(s.Where(System.Xml.XmlConvert.IsXmlChar).ToArray());

    // [/feature:headlines]
}
