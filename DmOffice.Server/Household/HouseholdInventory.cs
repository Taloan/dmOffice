using System.Globalization;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Dms;
using Microsoft.AspNetCore.Http.Features;

namespace DmOffice.Household;

/// <summary>
/// /api/household/{id}/inventory (Kennung hhitems, docs/inventar-konzept.md Stufe 1): Gegenstände mit ihren Exemplaren, Orte, Kategorien,
/// Fotos und Dokumente, Übernahme aus Buchungen. Nur aktive Mitglieder; private Exemplare gibt es für andere nirgends.
/// Beträge in Cent, Datum yyyy-MM-dd.
/// </summary>
public static class HouseholdInventory
{
    public record PlaceBody(string? Name, long? Parent);
    public record NewCategoryBody(string? Name);
    public record LinkChange(string? Kind, long? Unit = null);
    /// <summary>Unit null: die Datei gilt für alle Exemplare.</summary>
    public record LinkBody(string? Kind, List<string>? Paths = null, long? Dms = null, bool Tresor = false, long? Unit = null);
    /// <summary>
    /// Angaben zum Gegenstand. Beim Anlegen sind Unit und Count die ersten Exemplare, beim Ändern wird ein mitgeschicktes Exemplar
    /// (mit Id) zusammen mit dem Gegenstand gespeichert. Properties null: unverändert.
    /// </summary>
    public record ItemBody(string? Name, string? Category = null, string? Manufacturer = null, string? Model = null, string? Note = null,
        List<HhProperty>? Properties = null, HhInventoryUnit? Unit = null, int Count = 1, string? NoteHtml = null)
    {
        internal HhInventoryItem ToItem(long id) => new()
        {
            Id = id, Name = Name ?? "", Category = string.IsNullOrEmpty(Category) ? null : Category, Manufacturer = Manufacturer ?? "",
            Model = Model ?? "", Note = Note ?? "", NoteHtml = NoteHtml, Properties = Properties,
        };
    }
    public record UnitsBody(HhInventoryUnit? Unit, int Count = 1);
    public record EventBody(string? Text);
    public record CategoryBody(List<long>? Items, string? Category);
    /// <summary>Item: vorhandener Gegenstand, der weitere Exemplare bekommt. Again: früheres Exemplar, das wieder angeschafft wird.</summary>
    public record TakeBody(long Entry, int Index, string? Ref, string? Name, long Amount, long? Item = null, long? Again = null);

    /// <summary>Hochgeladene Fotos und Dokumente: eigener Ordner in „Meine Dateien“, von der Galerie ausgenommen.</summary>
    public const string Folder = "Household/Inventory";

    internal static void Map(RouteGroupBuilder api)
    {
        var inv = api.MapGroup("/{id:long}/inventory");

        // Sprung aus dem DMS: Gegenstände, mit denen der Benutzer dieses eigene Dokument verknüpft hat (area=tresor: Dokument aus dem Tresor)
        api.MapGet("/inventory/dms/{doc:long}", (long doc, string? area, HttpContext http, HouseholdStore store) =>
            Results.Ok(store.ItemsOfDocument(http.Space().User.Id, doc, area == "tresor")
                .Select(x => new { household = x.Household.Id, householdName = x.Household.Name, item = x.Item.Id, name = x.Item.Name })));

        // Eine Zeile je Gegenstand mit den zum Filter passenden Exemplaren
        inv.MapGet("", (long id, string? q, long? place, string? category, string? owner, string? status, HttpContext http, HouseholdStore store, Spaces spaces) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            var rows = store.Inventory(h.Id, me, new HhInventoryFilter(q, place, category, owner, status));
            var links = store.AllInventoryLinks(h.Id);
            var counted = rows.SelectMany(r => r.Units).Where(u => u.Status != "gone").ToList();
            return Results.Ok(new
            {
                items = rows.Select(r =>
                {
                    var units = r.Units.Select(u => u.Id).ToHashSet();
                    return new
                    {
                        item = r.Item,
                        units = r.Units,
                        archived = r.Archived,
                        // Erstes Foto, das der Benutzer sehen darf: zuerst vom Gegenstand, sonst von einem gezeigten Exemplar
                        photo = links[r.Item.Id].Where(l => l.Kind == "photo" && (l.Unit == null || units.Contains(l.Unit.Value))).OrderBy(l => l.Unit != null)
                            .Select(l => Resolve(spaces, h, l, me) is { } f ? new { link = l.Id, etag = f.File.Etag } : null).FirstOrDefault(p => p != null),
                    };
                }),
                totals = new { count = counted.Count, price = counted.Sum(u => u.Price ?? 0), value = counted.Sum(u => u.Value ?? 0) },
            });
        });

        // Orte, Kategorien, die sichtbaren Exemplare als Auswahl („Zubehör zu“) und verwendete Eigenschaftsnamen
        inv.MapGet("/meta", (long id, HttpContext http, HouseholdStore store, ServerConfig config, UserStore users) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            return Results.Ok(new
            {
                places = store.Places(h.Id), categories = store.Categories(h.Id),
                // [feature:hhitemsai]
                // Vorschläge aus Fotos möglich (KI im Haushalt und für das Konto freigegeben)
                ai = Features.On(Features.HouseholdItemsAi) && HouseholdAiAdmin.Allowed(config, users.ById(me)),
                // [/feature:hhitemsai]
                units = store.Inventory(h.Id, me, new HhInventoryFilter(Status: "all"))
                    .SelectMany(r => r.Units.Select(u => new { u.Id, u.Item, r.Item.Name, u.Serial, u.Place, u.Parent, u.Status })),
                properties = store.PropertyNames(h.Id, me).Select(p => new { category = p.Category, name = p.Name }),
            });
        });
        // Vorhandene Gegenstände (auch aus dem Archiv), damit nichts doppelt erfasst wird
        inv.MapGet("/search", (long id, string? q, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            return Results.Ok(store.Suggest(store.Require(id, me).Id, me, q).Select(r => new { item = r.Item, units = r.Units, archived = r.Archived }));
        });
        inv.MapPost("/categories", (long id, NewCategoryBody body, HttpContext http, HouseholdStore store) =>
            Results.Ok(new { id = store.AddInventoryCategory(store.Require(id, http.Space().User.Id).Id, body.Name) }));

        inv.MapGet("/places", (long id, HttpContext http, HouseholdStore store) => Results.Ok(store.Places(store.Require(id, http.Space().User.Id).Id)));
        inv.MapPost("/places", (long id, PlaceBody body, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            return Results.Ok(store.SavePlace(store.Require(id, me).Id, 0, body.Name, body.Parent, me));
        });
        inv.MapPut("/places/{place:long}", (long id, long place, PlaceBody body, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            if (place <= 0) throw new KeyNotFoundException("Ort nicht gefunden.");
            return Results.Ok(store.SavePlace(h.Id, place, body.Name, body.Parent, me));
        });
        inv.MapDelete("/places/{place:long}", (long id, long place, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            store.DeletePlace(store.Require(id, me).Id, place, me);
            return Results.Ok();
        });

        // Gegenstand mit Exemplaren, Dateien und Verlauf
        inv.MapGet("/items/{item:long}", (long id, long item, HttpContext http, HouseholdStore store, Spaces spaces, UserStore users) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            return Results.Ok(new
            {
                item = store.InventoryItem(h.Id, item, me),
                units = store.InventoryUnits(h.Id, item, me),
                links = store.InventoryLinks(h.Id, item, me).Select(l => View(spaces, users, h, l, me)),
                events = store.InventoryEvents(h.Id, item, me)
                    .Select(e => new { e.Id, e.Unit, e.Kind, e.Date, e.At, user = Name(users, e.User), e.Data.From, e.Data.To, e.Data.Reason, e.Text }),
            });
        });
        inv.MapPost("/items", (long id, ItemBody body, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            var item = store.CreateInventoryItem(h, body.ToItem(0), body.Unit, body.Count, me);
            return Results.Ok(new { item, units = store.InventoryUnits(h.Id, item.Id, me) });
        });
        inv.MapPut("/items/{item:long}", (long id, long item, ItemBody body, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            var saved = store.SaveInventoryItem(h, body.ToItem(item), me, body.Unit);
            return Results.Ok(new { item = saved, units = store.InventoryUnits(h.Id, item, me) });
        });
        inv.MapPost("/items/category", (long id, CategoryBody body, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            store.SetItemCategory(store.Require(id, me).Id, body.Items ?? [], body.Category, me);
            return Results.Ok();
        });
        inv.MapDelete("/items/{item:long}", (long id, long item, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            store.DeleteInventoryItem(store.Require(id, me).Id, item, me);
            return Results.Ok();
        });

        // Exemplare: weitere anlegen (auch „Wieder anschaffen“), ändern, löschen
        inv.MapPost("/items/{item:long}/units", (long id, long item, UnitsBody body, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            return Results.Ok(store.AddUnits(h, item, body.Unit ?? new HhInventoryUnit(), body.Count, me));
        });
        inv.MapPut("/units/{unit:long}", (long id, long unit, HhInventoryUnit body, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            body.Id = unit;
            return Results.Ok(store.SaveUnit(h, body, me));
        });
        inv.MapDelete("/units/{unit:long}", (long id, long unit, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            store.DeleteUnit(store.Require(id, me).Id, unit, me);
            return Results.Ok();
        });

        inv.MapPut("/events/{entry:long}", (long id, long entry, EventBody body, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            store.SetEventText(store.Require(id, me).Id, entry, body.Text, me);
            return Results.Ok();
        });

        // Dateien aus der eigenen Ablage oder ein Dokument aus dem eigenen DMS verknüpfen
        inv.MapPost("/items/{item:long}/links", (long id, long item, LinkBody body, HttpContext http, HouseholdStore store) =>
        {
            var space = http.Space();
            var me = space.User.Id;
            var h = store.Require(id, me);
            store.CheckTarget(h.Id, item, body.Unit, me);
            if (body.Dms is { } doc)
            {
                if (!Features.On(Features.Dms)) return Results.NotFound();
                // Aus dem eigenen DMS; der Tresor muss dafür offen sein (sonst 423)
                DmsStore source = body.Tresor ? DmsStore.ForTresor(space.Db, Core.Tresor.Db(http)) : space.Db;
                var found = Dms.Dms.Get(source, doc);
                store.LinkDocument(h.Id, item, body.Unit, body.Kind, me, found.Id, body.Tresor, string.IsNullOrWhiteSpace(found.Title) ? found.OriginalName : found.Title);
                return Results.Ok();
            }
            if (body.Paths is not { Count: > 0 and <= 50 }) return Results.BadRequest(new { error = "Nichts ausgewählt." });
            foreach (var path in body.Paths) store.LinkFile(h.Id, item, body.Unit, body.Kind, me, space.Db, path);
            return Results.Ok();
        });
        inv.MapPost("/items/{item:long}/upload", async (long id, long item, HttpRequest request, HttpContext http, HouseholdStore store, CancellationToken ct) =>
        {
            var space = http.Space();
            var me = space.User.Id;
            var h = store.Require(id, me);
            store.InventoryItem(h.Id, item, me);
            if (http.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
                limit.MaxRequestBodySize = HouseholdApi.MaxReceiptBytes + 1024 * 1024;
            var form = await request.ReadFormAsync(ct);
            var file = form.Files.Count > 0 ? form.Files[0] : null;
            if (file == null) return Results.BadRequest(new { error = "Keine Datei." });
            if (file.Length > HouseholdApi.MaxReceiptBytes) return Results.BadRequest(new { error = "Die Datei ist größer als 25 MB." });
            using var ms = new MemoryStream();
            await file.CopyToAsync(ms, ct);
            var data = ms.ToArray();
            var kind = form["kind"].ToString();
            long? unit = long.TryParse(form["unit"], NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n : null;
            // Vor dem Ablegen prüfen, sonst bliebe die Datei ohne Verknüpfung liegen
            store.CheckTarget(h.Id, item, unit, me);
            var pdf = HouseholdApi.IsPdf(data);
            if (!pdf && !HouseholdApi.IsImage(data)) return Results.BadRequest(new { error = "Bitte ein Bild (JPG, PNG, HEIC) oder ein PDF wählen." });
            if (kind == "photo" && pdf) return Results.BadRequest(new { error = "Als Foto lassen sich nur Bilder verwenden." });
            var path = await Store(space, DateTime.Now.ToString("yyyy", CultureInfo.InvariantCulture), file.FileName, file.ContentType, data, ct);
            store.LinkFile(h.Id, item, unit, kind, me, space.Db, path);
            return Results.Ok();
        }).DisableAntiforgery();
        inv.MapPut("/items/{item:long}/links/{link:long}", (long id, long item, long link, LinkChange body, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            store.SetInventoryLink(store.Require(id, me).Id, item, link, body.Kind, body.Unit, me);
            return Results.Ok();
        });
        // Entfernt nur die Verknüpfung; die Datei bleibt, wo sie ist
        inv.MapDelete("/items/{item:long}/links/{link:long}", (long id, long item, long link, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            store.DeleteInventoryLink(store.Require(id, me).Id, item, link, me);
            return Results.Ok();
        });
        inv.MapGet("/items/{item:long}/links/{link:long}/content", (long id, long item, long link, HttpContext http, HouseholdStore store, Spaces spaces, CancellationToken ct) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            return Resolve(spaces, h, store.InventoryLink(h.Id, item, link, me), me) is { } r ? HouseholdApi.View(http, r.Db, r.File, ct)
                : Results.NotFound(new { error = "Die Datei ist nicht mehr verfügbar." });
        });
        inv.MapGet("/items/{item:long}/links/{link:long}/thumb", async (long id, long item, long link, int? size, string? v, HttpContext http, HouseholdStore store, Spaces spaces) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            return Resolve(spaces, h, store.InventoryLink(h.Id, item, link, me), me) is { } r ? await FilesApi.SendThumb(http, r.Db, r.File, size, v) : Results.NotFound();
        });

        HouseholdInventoryAi.Map(inv); // [feature:hhitemsai]

        // Übernahme aus einer Buchung
        inv.MapGet("/positions", (long id, long entry, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            // index: Stelle in der gespeicherten Buchung, falls der Dialog das Kennzeichen noch nicht kennt
            var lines = store.Entry(h.Id, entry).Items;
            return Results.Ok(store.TakenPositions(h.Id, entry, me)
                .Select(p => new { @ref = p.Ref, item = p.Item, index = lines.FindIndex(l => l.Ref == p.Ref) }));
        });
        inv.MapPost("/from-entry", (long id, TakeBody body, HttpContext http, HouseholdStore store, Spaces spaces) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            var e = store.Entry(h.Id, body.Entry);
            (string, FileEntry)? receipt = null;
            if (e.ReceiptUser is { } owner && e.ReceiptPath != null)
                try { if (HouseholdApi.ReceiptFor(spaces.Get(owner).Db, h, e, me) is { } f) receipt = (owner, f); }
                catch (KeyNotFoundException) { /* Benutzer gibt es nicht mehr */ }
            var r = store.TakeOver(h, body.Entry, body.Index, body.Ref, body.Name, body.Amount, me, receipt, body.Item, body.Again);
            return Results.Ok(new { item = r.Item, @ref = r.Ref, added = r.Added });
        });
    }

    private static string Name(UserStore users, string id) =>
        users.ById(id) is { } u ? (string.IsNullOrWhiteSpace(u.DisplayName) ? u.Login : u.DisplayName) : "?";

    internal static (UserDb Db, FileEntry File)? Resolve(Spaces spaces, HhHousehold h, HhInventoryLink l, string viewer)
    {
        if (l.File == null) return null;
        UserDb db;
        try { db = spaces.Get(l.User).Db; }
        catch (KeyNotFoundException) { return null; }
        return HouseholdStore.LinkedFile(h, l, db, viewer) is { } f ? (db, f) : null;
    }

    /// <summary>
    /// Verknüpfung, wie der Benutzer sie sieht. Dokumente aus dem DMS öffnet nur, wem sie gehören; den Titel eines Dokuments aus dem Tresor
    /// und den Namen einer nicht mehr verfügbaren Datei sehen andere nicht.
    /// </summary>
    private static object View(Spaces spaces, UserStore users, HhHousehold h, HhInventoryLink l, string viewer)
    {
        var mine = l.User == viewer;
        var file = Resolve(spaces, h, l, viewer);
        var available = l.Dms != null ? mine : file != null;
        var hide = !mine && (l.Dms != null ? l.Tresor : !available);
        return new
        {
            l.Id, l.Unit, l.Kind, user = Name(users, l.User), mine, name = hide ? "" : file?.File.Name ?? l.Name, dms = l.Dms != null ? (mine ? l.Dms : 0) : null,
            l.Tresor, available, image = file is { } f && HouseholdStore.IsPicture(f.File), etag = file?.File.Etag, l.At,
        };
    }

    internal static async Task<string> Store(UserSpace space, string year, string? fileName, string? mime, byte[] data, CancellationToken ct)
    {
        // Wie bei den Bons: nur beim ersten Anlegen des Ordners von der Galerie ausnehmen - danach entscheidet der Benutzer
        // [feature:hhfolder]
        // Mit hhfolder lässt die Galerie den Systemordner Household fest weg (FilesApi.GalleryExcludes), eine Foto-Ausnahme entfällt
        if (!Features.On(Features.HouseholdFolder))
        // [/feature:hhfolder]
        if (FileStore.Get(space.Db, Folder) == null && !space.Settings.PhotoExcludes.Any(x => x.Equals(Folder, StringComparison.OrdinalIgnoreCase)))
            space.UpdateSettings(s => s.PhotoExcludes = s.PhotoExcludes.Append(Folder).Distinct(StringComparer.OrdinalIgnoreCase)
                .OrderBy(p => p, StringComparer.OrdinalIgnoreCase).ToList());
        var dir = Folder + "/" + year;
        FileStore.EnsureDir(space.Db, dir);
        var ext = HouseholdApi.IsPdf(data) ? ".pdf" : DmOffice.Search.Ocr.IsHeif(data) ? ".heic" : data[0] == 0x89 ? ".png" : data[0] == 'R' ? ".webp" : ".jpg";
        var name = new string(Path.GetFileName(fileName ?? "").Where(c => !Path.GetInvalidFileNameChars().Contains(c) && c != '/' && c != '\\').ToArray()).Trim();
        if (name.Length == 0 || name.StartsWith('.')) name = "Inventar " + DateTime.Now.ToString("yyyy-MM-dd HH-mm", CultureInfo.InvariantCulture) + ext;
        if (name.Length > 120) name = name[^120..];
        return await FileStore.PutNewAsync(space.Db, dir + "/" + name, new MemoryStream(data), mime is { Length: > 0 } and not "application/octet-stream" ? mime : DavServer.Mime(name), ct);
    }
}
