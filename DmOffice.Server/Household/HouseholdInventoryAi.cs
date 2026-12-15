using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using DmOffice.Chat;
using DmOffice.Core;
using DmOffice.Dav;
using Microsoft.AspNetCore.Http.Features;

namespace DmOffice.Household;

/// <summary>
/// KI-Erkennung im Inventar (Kennung hhitemsai, docs/inventar-konzept.md Stufe 3): aus Fotos des Gegenstands, seines Typenschilds, der
/// Verpackung oder eines Kaufbelegs schlägt die KI Name, Kategorie, Hersteller, Modell, Seriennummer, Eigenschaften und Kaufangaben vor.
/// Gespeichert wird hier nichts: der Aufrufer zeigt die Vorschläge zum Prüfen und legt den Gegenstand selbst an. Nur mit KI im Haushalt
/// (hhaiadmin) und KI-Freigabe des Kontos, sonst 403.
/// </summary>
public static class HouseholdInventoryAi
{
    /// <summary>Höchstens so viele Fotos je Anfrage.</summary>
    public const int MaxPhotos = 4;

    /// <summary>
    /// Vorschlag der KI. Category: Kennung einer vorhandenen Inventar-Kategorie; passt keine, steht in NewCategory ein Name für eine neue.
    /// Serial, Price (Cent), Bought (yyyy-MM-dd) und Merchant gehören zum Exemplar. Leere Zeichenkette bzw. null: nicht erkannt.
    /// </summary>
    public record Suggestion(string Name, string? Category, string? NewCategory, string Manufacturer, string Model, string Serial,
        List<HhProperty> Properties, long? Price, string? Bought, string Merchant)
    {
        public bool Empty => Name.Length == 0 && Category == null && NewCategory == null && Manufacturer.Length == 0 && Model.Length == 0
            && Serial.Length == 0 && Properties.Count == 0 && Price == null && Bought == null && Merchant.Length == 0;
    }

    /// <summary>Links: Verknüpfungen (Fotos) der Akte; leer = die ersten Fotos des Gegenstands.</summary>
    public record LinksBody(List<long>? Links);

    /// <summary>Bezeichnungen der mitgelieferten Kategorien (die Oberfläche übersetzt sie, die KI braucht sie im Klartext).</summary>
    internal static readonly Dictionary<string, string> DefaultNames = new()
    {
        ["food"] = "Lebensmittel und Getränke", ["drugstore"] = "Drogerie und Gesundheit", ["household"] = "Haushalt", ["electronics"] = "Elektronik",
        ["clothing"] = "Kleidung und Schuhe", ["home"] = "Wohnen und Garten", ["leisure"] = "Freizeit", ["pet"] = "Haustier", ["other"] = "Sonstiges",
        ["furniture"] = "Möbel", ["appliances"] = "Haushaltsgeräte", ["tools"] = "Werkzeug", ["hobby"] = "Hobby", ["valuables"] = "Schmuck und Wertsachen",
    };

    internal static void Map(RouteGroupBuilder inv)
    {
        // Neue Fotos (multipart, Feld file, wiederholbar) und/oder eigene Dateien aus „Meine Dateien“ (Feld path, wiederholbar).
        // Für den Dialog „Neuer Gegenstand“ und die App: Foto → Vorschläge → POST /items → POST /items/{item}/upload (kind=photo).
        inv.MapPost("/recognize", async (long id, HttpRequest request, HttpContext http, HouseholdStore store, ServerConfig config, UserStore users,
            ILoggerFactory logs, CancellationToken ct) =>
        {
            var space = http.Space();
            var me = space.User.Id;
            var h = store.Require(id, me);
            Gate(config, users, me);
            if (!request.HasFormContentType) return Results.BadRequest(new { error = "Bitte ein Foto schicken." });
            if (http.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
                limit.MaxRequestBodySize = MaxPhotos * HouseholdApi.MaxReceiptBytes + 1024 * 1024;
            var form = await request.ReadFormAsync(ct);
            var paths = form["path"].Where(p => !string.IsNullOrWhiteSpace(p)).Select(p => p!).ToList();
            if (form.Files.Count + paths.Count == 0) return Results.BadRequest(new { error = "Bitte ein Foto wählen." });
            if (form.Files.Count + paths.Count > MaxPhotos) return Results.BadRequest(new { error = $"Bitte höchstens {MaxPhotos} Fotos wählen." });
            var images = new List<byte[]>();
            foreach (var file in form.Files)
            {
                if (file.Length > HouseholdApi.MaxReceiptBytes) return Results.BadRequest(new { error = "Die Datei ist größer als 25 MB." });
                using var ms = new MemoryStream();
                await file.CopyToAsync(ms, ct);
                images.Add(ms.ToArray());
            }
            foreach (var path in paths)
            {
                var f = FileStore.Get(space.Db, path);
                if (f == null || f.IsDir) return Results.NotFound(new { error = "Die Datei wurde nicht gefunden." });
                if (f.Size > HouseholdApi.MaxReceiptBytes) return Results.BadRequest(new { error = "Die Datei ist größer als 25 MB." });
                images.Add(FileStore.Data(space.Db, path) ?? []);
            }
            return Results.Ok(await Recognize(config, store, h, images, logs.CreateLogger("Household"), ct));
        }).DisableAntiforgery();

        // Fotos, die schon mit der Akte verknüpft sind (eigene und die anderer Mitglieder, soweit der Benutzer sie öffnen kann)
        inv.MapPost("/items/{item:long}/recognize", async (long id, long item, LinksBody body, HttpContext http, HouseholdStore store, Spaces spaces,
            ServerConfig config, UserStore users, ILoggerFactory logs, CancellationToken ct) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            store.InventoryItem(h.Id, item, me);
            Gate(config, users, me);
            var links = store.InventoryLinks(h.Id, item, me);
            List<HhInventoryLink> chosen;
            if (body.Links is { Count: > 0 } wanted)
            {
                if (wanted.Count > MaxPhotos) return Results.BadRequest(new { error = $"Bitte höchstens {MaxPhotos} Fotos wählen." });
                chosen = wanted.Distinct().Select(l => links.FirstOrDefault(x => x.Id == l) ?? throw new KeyNotFoundException("Die Datei wurde nicht gefunden.")).ToList();
            }
            else chosen = links.Where(l => l.Kind == "photo").Take(MaxPhotos).ToList();
            if (chosen.Count == 0) return Results.BadRequest(new { error = "Der Gegenstand hat noch kein Foto." });
            var images = new List<byte[]>();
            foreach (var l in chosen)
            {
                if (HouseholdInventory.Resolve(spaces, h, l, me) is not { } r) return Results.NotFound(new { error = "Die Datei ist nicht mehr verfügbar." });
                if (!HouseholdStore.IsPicture(r.File)) return Results.BadRequest(new { error = "Vorschläge gibt es nur aus Fotos." });
                if (r.File.Size > HouseholdApi.MaxReceiptBytes) return Results.BadRequest(new { error = "Die Datei ist größer als 25 MB." });
                images.Add(FileStore.Data(r.Db, r.File.Path) ?? []);
            }
            return Results.Ok(await Recognize(config, store, h, images, logs.CreateLogger("Household"), ct));
        });
    }

    /// <summary>KI im Haushalt (Verwaltung) und KI-Freigabe des Kontos; sonst 403.</summary>
    private static void Gate(ServerConfig config, UserStore users, string me)
    {
        // [feature:hhaiadmin]
        if (!HouseholdAiAdmin.Enabled(config))
            throw new UnauthorizedAccessException("KI ist im Haushalt deaktiviert. Sie lässt sich in der Verwaltung unter Apps › Haushalt aktivieren.");
        // [/feature:hhaiadmin]
        if (!PukkiAi.Allowed(config, users.ById(me))) throw new UnauthorizedAccessException("KI ist für dieses Konto nicht freigegeben.");
    }

    /// <summary>Inventar-Kategorien des Haushalts als (Kennung, Name).</summary>
    internal static List<(string Id, string Name)> InventoryCategories(HouseholdStore store, long h) =>
        store.Categories(h).Where(c => c.Inventory == true && !c.Income)
            .Select(c => (c.Id, string.IsNullOrWhiteSpace(c.Name) ? DefaultNames.GetValueOrDefault(c.Id, c.Id) : c.Name.Trim())).ToList();

    private static async Task<Suggestion> Recognize(ServerConfig config, HouseholdStore store, HhHousehold h, List<byte[]> images, ILogger log, CancellationToken ct)
    {
        // Verkleinert (1024 px reichen auch für ein Typenschild); gespeichert wird hier nichts
        var small = images.Select(i => Thumbs.FromBytes(i, 1024) ?? throw new ArgumentException("Das Foto ließ sich nicht lesen. Bitte ein Bild (JPG, PNG, HEIC) wählen."))
            .Select(b => (b, "image/webp")).ToList();
        var cats = InventoryCategories(store, h.Id);
        var answer = await PukkiAi.See(config, Prompt(cats), small, log, ct, 1024)
            ?? throw new InvalidOperationException("Die KI konnte das Foto gerade nicht auswerten. Bei einem eigenen KI-Dienst braucht es ein Modell, das Bilder versteht.");
        var s = Parse(answer, cats) ?? throw new InvalidOperationException("Die Antwort der KI ließ sich nicht lesen. Bitte noch einmal versuchen.");
        return s;
    }

    internal static string Prompt(List<(string Id, string Name)> cats) =>
        "Du bekommst ein oder mehrere Fotos eines Gegenstands aus einem Haushalt: den Gegenstand selbst, sein Typenschild, die Verpackung oder einen Kaufbeleg. "
        + "Gib die Angaben als JSON zurück, ohne weiteren Text, in dieser Form: {\"name\":\"\",\"category\":\"\",\"newCategory\":\"\",\"manufacturer\":\"\",\"model\":\"\","
        + "\"serial\":\"\",\"properties\":[{\"name\":\"\",\"value\":\"\"}],\"price\":\"\",\"bought\":\"\",\"merchant\":\"\"}. "
        + "name: kurze deutsche Bezeichnung der Art des Gegenstands (z. B. Waschmaschine, Akkuschrauber), ohne Hersteller und Modell. "
        + "category: Kennung aus der Liste unten, wenn eine passt; sonst leer lassen und in newCategory einen kurzen deutschen Namen für eine neue Kategorie vorschlagen. "
        + "manufacturer, model: wie auf Gerät, Typenschild oder Verpackung. serial: nur eine ausdrücklich als Seriennummer gekennzeichnete Nummer (S/N, Serial No., Ser.-Nr.), genau abgeschrieben. "
        + "properties: höchstens 8 technische Angaben, die auf den Fotos stehen (z. B. Leistung, Spannung, Fassungsvermögen, Maße, Farbe), Wert mit Einheit. "
        + "price (Betrag in Euro, z. B. 499,00), bought (Kaufdatum yyyy-MM-dd) und merchant (Händler) nur, wenn ein Kaufbeleg zu sehen ist. "
        + "Erfinde nichts; Unbekanntes als leere Zeichenkette.\n\nKategorien (Kennung: Name):\n"
        + string.Join("\n", cats.Select(c => c.Id + ": " + c.Name));

    /// <summary>Antwort der KI lesen (auch mit Text oder ```json drumherum); null, wenn sie kaputt ist oder nichts enthält.</summary>
    internal static Suggestion? Parse(string answer, List<(string Id, string Name)> cats)
    {
        int a = answer.IndexOf('{'), b = answer.LastIndexOf('}');
        if (a < 0 || b <= a) return null;
        try
        {
            using var doc = JsonDocument.Parse(answer[a..(b + 1)], new JsonDocumentOptions { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip });
            var r = doc.RootElement;
            if (r.ValueKind != JsonValueKind.Object) return null;
            string S(JsonElement e, string name, int max)
            {
                if (!e.TryGetProperty(name, out var v)) return "";
                var t = v.ValueKind switch { JsonValueKind.String => v.GetString() ?? "", JsonValueKind.Number => v.GetRawText(), _ => "" };
                t = Regex.Replace(t, @"\s+", " ").Trim();
                // Platzhalter, die manche Modelle statt einer leeren Zeichenkette schreiben
                if (t is "-" or "–" or "?" || Regex.IsMatch(t, @"^(unbekannt|keine?|n/?a|null|none|unknown)$", RegexOptions.IgnoreCase)) return "";
                return t.Length > max ? t[..max].Trim() : t;
            }
            var props = new List<HhProperty>();
            if (r.TryGetProperty("properties", out var list) && list.ValueKind == JsonValueKind.Array)
                foreach (var p in list.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.Object))
                {
                    var (n, v) = (S(p, "name", 60), S(p, "value", 200));
                    if (n.Length > 0 && v.Length > 0 && !props.Any(x => x.Name.Equals(n, StringComparison.OrdinalIgnoreCase))) props.Add(new HhProperty(n, v));
                    if (props.Count == 12) break;
                }
            var (category, newCategory) = MatchCategory(cats, S(r, "category", 80), S(r, "newCategory", 60));
            var s = new Suggestion(S(r, "name", 200), category, newCategory, S(r, "manufacturer", 120), S(r, "model", 120), S(r, "serial", 120), props,
                Cents(S(r, "price", 40)), Day(S(r, "bought", 40)), S(r, "merchant", 120));
            return s.Empty ? null : s;
        }
        catch (JsonException) { return null; }
    }

    /// <summary>
    /// Kategorie zuordnen: Kennung oder Name einer vorhandenen Inventar-Kategorie (auch, wenn die KI ihn als neue vorschlägt); sonst der
    /// Vorschlag für eine neue Kategorie.
    /// </summary>
    internal static (string? Id, string? New) MatchCategory(List<(string Id, string Name)> cats, string category, string newCategory)
    {
        foreach (var c in new[] { category, newCategory }.Where(x => x.Length > 0))
        {
            var hit = cats.FirstOrDefault(x => x.Id.Equals(c, StringComparison.OrdinalIgnoreCase) || x.Name.Equals(c, StringComparison.CurrentCultureIgnoreCase));
            if (hit.Id != null) return (hit.Id, null);
        }
        // Eine unbekannte Kennung (Kleinbuchstaben ohne Leerzeichen) ist kein brauchbarer Name
        var name = newCategory.Length > 0 ? newCategory : Regex.IsMatch(category, @"^[a-z0-9_]+$") ? "" : category;
        return (null, name.Length > 0 ? char.ToUpper(name[0], CultureInfo.CurrentCulture) + name[1..] : null);
    }

    /// <summary>Betrag in Cent aus „499,00 €“, „1.299,00“, „1,299.00“ oder 499.5; null, wenn keiner da ist.</summary>
    internal static long? Cents(string text)
    {
        var m = Regex.Match(text, @"(\d{1,3}(?:[.,\s]\d{3})+|\d+)(?:[.,](\d{1,2}))?(?!\d)");
        if (!m.Success) return null;
        if (!long.TryParse(Regex.Replace(m.Groups[1].Value, @"\D", ""), NumberStyles.None, CultureInfo.InvariantCulture, out var euro) || euro > 100_000_000) return null;
        var cent = m.Groups[2].Success ? int.Parse(m.Groups[2].Value.PadRight(2, '0'), CultureInfo.InvariantCulture) : 0;
        var value = euro * 100 + cent;
        return value > 0 ? value : null;
    }

    /// <summary>Kaufdatum als yyyy-MM-dd aus yyyy-MM-dd oder dd.MM.yyyy; nur plausible Tage (ab 1950, nicht in der Zukunft).</summary>
    internal static string? Day(string text)
    {
        var formats = new[] { "yyyy-MM-dd", "yyyy-M-d", "dd.MM.yyyy", "d.M.yyyy", "dd.MM.yy", "d.M.yy" };
        if (!DateOnly.TryParseExact(text.Trim(), formats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)) return null;
        return d.Year < 1950 || d > DateOnly.FromDateTime(DateTime.Today.AddDays(1)) ? null : d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    }
}
