using System.Globalization;
using DmOffice.Chat;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Dms;
using DmOffice.Search;

namespace DmOffice.Household;

/// <summary>
/// /api/household (Kennung household, 2.2): Haushalte mit Mitgliedern, Buchungen mit Zahler und Empfänger, Bon übernehmen,
/// wiederkehrende Buchungen, Bankkonten der Mitglieder, Auswertung. Alle aktiven Mitglieder sehen und buchen alles im Haushalt.
/// Die Schnittstelle ist auch für die App gedacht (Stufe 2): JSON, Beträge in Cent, Datum yyyy-MM-dd.
/// </summary>
public static class HouseholdApi
{
    public record NameBody(string? Name);
    public record InviteBody(string User);
    public record SettingsBody(List<HhCategory>? Categories, Dictionary<string, string>? Merchants
        // [feature:hhitems]
        /// <summary>All: die Liste enthält auch die Kategorien nur für das Inventar (Seite „Kategorien“); sonst bleiben diese erhalten.</summary>
        , bool All = false
        // [/feature:hhitems]
        );
    public record FileBody(string Path);
    public record BankBody(long Money, string? Owner = null);
    public record CategorizeBody(string? Merchant, List<string> Names);

    internal const long MaxReceiptBytes = 25L * 1024 * 1024;
    private static readonly TimeSpan OcrTimeout = TimeSpan.FromSeconds(120);

    private static string Today => DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static object Person(UserStore users, string id) =>
        new { id, name = users.ById(id) is { } u ? (string.IsNullOrWhiteSpace(u.DisplayName) ? u.Login : u.DisplayName) : "?" };

    private static object View(HhHousehold h, string me, UserStore users, HouseholdStore store) => new
    {
        h.Id, h.Name, founder = h.Founder, isFounder = h.Founder == me,
        members = h.Members.Where(m => users.ById(m.User) != null).Select(m => new
        {
            id = m.User, name = users.ById(m.User) is { } u ? (string.IsNullOrWhiteSpace(u.DisplayName) ? u.Login : u.DisplayName) : "?",
            state = m.State, founder = m.User == h.Founder,
        }),
        balance = store.Balance(h.Id, Today),
    };

    public static void Map(WebApplication app)
    {
        var api = app.MapGroup("/api/household").RequireAuthorization();
        // [feature:hhfolder]
        // Ordner Household ist ein Systemordner des Haushalts: immer ausgeblendet unter Dateien (auch Suche und „Zuletzt verwendet“), in dmOffice Drive
        // und über WebDAV/Nextcloud – wie die Ablage des DMS. Haushalt, Inventar und App erreichen ihn weiter direkt; Datenexport und Sicherung enthalten ihn.
        FilesApi.HiddenFolders["household"] = space => Features.On(Features.Household) && Features.On(Features.HouseholdFolder) ? [HouseholdDir] : [];
        DavServer.AlsoHiddenFolders["household"] = FilesApi.HiddenFolders["household"];
        // [/feature:hhfolder]

        // Haushalte, in denen ich Mitglied bin, und offene Einladungen
        api.MapGet("", (HttpContext http, HouseholdStore store, UserStore users) =>
        {
            var me = http.Space().User.Id;
            // [feature:hhfolder]
            MoveOldReceipts(http.Space(), store);
            // [/feature:hhfolder]
            var all = store.Of(me);
            var mine = all.Where(h => h.Members.Any(m => m.User == me && m.State == HouseholdStore.Active)).ToList();
            foreach (var h in mine) store.BookDue(h, Today);
            return Results.Ok(new
            {
                households = mine.Select(h => View(store.Get(h.Id)!, me, users, store)),
                invites = all.Where(h => h.Members.Any(m => m.User == me && m.State == HouseholdStore.Invited))
                    .Select(h => new { h.Id, h.Name, by = h.Members.First(m => m.User == me).InvitedBy is { } b ? Person(users, b) : null }),
            });
        });
        api.MapPost("", (NameBody body, HttpContext http, HouseholdStore store, UserStore users) =>
        {
            var me = http.Space().User.Id;
            return Results.Ok(View(store.Create(me, body.Name), me, users, store));
        });
        api.MapPut("/{id:long}", (long id, NameBody body, HttpContext http, HouseholdStore store) =>
        {
            store.Rename(store.Require(id, http.Space().User.Id), body.Name);
            return Results.Ok();
        });
        api.MapDelete("/{id:long}", (long id, HttpContext http, HouseholdStore store) =>
        {
            var h = store.Require(id, http.Space().User.Id);
            if (h.Founder != http.Space().User.Id) throw new UnauthorizedAccessException("Nur wer den Haushalt gegründet hat, kann ihn auflösen.");
            store.Delete(id);
            return Results.Ok();
        });

        // Mitglieder
        api.MapPost("/{id:long}/invite", (long id, InviteBody body, HttpContext http, HouseholdStore store, UserStore users) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            if (users.ById(body.User) == null) throw new KeyNotFoundException("Benutzer gibt es nicht.");
            store.Invite(h, me, body.User);
            return Results.Ok();
        });
        api.MapPost("/{id:long}/accept", (long id, HttpContext http, HouseholdStore store) => { store.Accept(id, http.Space().User.Id); return Results.Ok(); });
        // Einladung ablehnen oder austreten
        api.MapPost("/{id:long}/leave", (long id, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            if (store.Get(id) is not { } h || !h.Members.Any(m => m.User == me)) throw new KeyNotFoundException("Haushalt nicht gefunden.");
            store.Remove(id, me);
            return Results.Ok();
        });
        api.MapDelete("/{id:long}/members/{user}", (long id, string user, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            if (h.Founder != me) throw new UnauthorizedAccessException("Nur wer den Haushalt gegründet hat, kann Mitglieder entfernen.");
            if (!h.Members.Any(m => m.User == user)) throw new KeyNotFoundException("Mitglied nicht gefunden.");
            store.Remove(id, user);
            return Results.Ok();
        });

        // Einstellungen: Kategorien und Händler
        api.MapGet("/{id:long}/settings", (long id, HttpContext http, HouseholdStore store, ServerConfig config, UserStore users) =>
        {
            var h = store.Require(id, http.Space().User.Id);
            return Results.Ok(new
            {
                categories = store.Categories(h.Id)
                    // [feature:hhitems]
                    .Where(c => !c.InventoryOnly)
                    // [/feature:hhitems]
                    , merchants = store.Merchants(h.Id), builtinMerchants = HouseholdStore.BuiltinMerchants,
                defaults = HouseholdStore.DefaultCategories.Concat(HouseholdStore.DefaultIncome)
                    // [feature:hhitems]
                    .Concat(HouseholdStore.InventoryOnlyDefaults)
                    // [/feature:hhitems]
                    , ocr = Ocr.Available, ocrReason = Ocr.Current.Reason,
                // [feature:hhitems]
                inventoryOnly = store.Categories(h.Id).Where(c => c.InventoryOnly),
                // [/feature:hhitems]
                // [feature:hhaiadmin]
                ai = HouseholdAiAdmin.Allowed(config, users.ById(http.Space().User.Id)),
                // [feature:hhaiadmin:else]
                // ai = PukkiAi.Allowed(config, users.ById(http.Space().User.Id)),
                // [/feature:hhaiadmin]
            });
        });
        api.MapPut("/{id:long}/settings", (long id, SettingsBody body, HttpContext http, HouseholdStore store) =>
        {
            var h = store.Require(id, http.Space().User.Id);
            var cats = body.Categories;
            // [feature:hhitems]
            if (cats != null && !body.All) cats = [.. cats, .. store.Categories(h.Id).Where(c => c.InventoryOnly && cats.All(x => x.Id != c.Id))];
            // [/feature:hhitems]
            if (cats != null) store.SetCategories(h.Id, cats);
            if (body.Merchants != null) store.SetMerchants(h.Id, body.Merchants);
            return Results.Ok();
        });

        // Buchungen
        api.MapGet("/{id:long}/entries", (long id, string? from, string? to, HttpContext http, HouseholdStore store) =>
        {
            var h = store.Require(id, http.Space().User.Id);
            store.BookDue(h, Today);
            return Results.Ok(store.Entries(h.Id, from, to));
        });
        api.MapGet("/{id:long}/entries/{eid:long}", (long id, long eid, HttpContext http, HouseholdStore store) =>
            Results.Ok(store.Entry(store.Require(id, http.Space().User.Id).Id, eid)));
        api.MapPost("/{id:long}/entries", (long id, HhEntry body, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            body.Id = 0;
            body.Recurring = null;
            if (body.Source is not ("hand" or "receipt")) body.Source = "hand";
            body.BankLink = null; body.BankTx = null; body.BankRef = null;
            CheckReceipt(http, body);
            return Results.Ok(store.Save(h, body, me));
        });
        api.MapPut("/{id:long}/entries/{eid:long}", (long id, long eid, HhEntry body, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            var old = store.Entry(h.Id, eid);
            body.Id = eid;
            // Herkunft bleibt; ein anderer Beleg nur aus eigenen Dateien
            if (body.ReceiptPath != old.ReceiptPath || body.ReceiptUser != old.ReceiptUser) CheckReceipt(http, body);
            else { body.ReceiptFile = old.ReceiptFile; body.ReceiptHash = old.ReceiptHash; }
            return Results.Ok(store.Save(h, body, me));
        });
        // Löschen; receipt=true legt den eigenen Beleg aus Receipts/ in den Papierkorb, wenn keine andere Buchung ihn nutzt
        api.MapDelete("/{id:long}/entries/{eid:long}", (long id, long eid, bool? receipt, HttpContext http, HouseholdStore store, Spaces spaces) =>
        {
            var space = http.Space();
            var h = store.Require(id, space.User.Id);
            var e = store.Entry(h.Id, eid);
            store.DeleteEntry(h.Id, eid);
            if (receipt == true && e.ReceiptUser == space.User.Id && e.ReceiptPath != null && ResolveReceipt(space.Db, e) is { } f && InReceipts(f.Path)
                && !store.ReceiptUsed(space.User.Id, f.Path, f.FileId))
                FileStore.Delete(space.Db, f.Path);
            return Results.Ok();
        });
        // Ähnliche Buchungen vor dem Speichern (gleicher Betrag, ±10 Tage, gleiche Richtung) und Buchungen mit demselben Beleg
        api.MapGet("/{id:long}/similar", (long id, long amount, string date, bool? income, string? party, long? except, string? hash, HttpContext http,
            HouseholdStore store, UserStore users) =>
        {
            var h = store.Require(id, http.Space().User.Id);
            var found = store.Similar(h.Id, amount, date, income == true, party, 10, except ?? 0).Where(x => x.Score >= 70).Take(5).ToList();
            var near = found.Select(x => Brief(x.Entry, users, x.Score));
            var same = string.IsNullOrEmpty(hash) ? [] : store.SameReceipt(h.Id, hash, null, null, except ?? 0).Select(x => Brief(x, users, 100));
            // [feature:hhdouble]
            // Gleicher Händler, gleiches Datum, gleicher Betrag: derselbe Bon, auch als anderes Foto oder als eBon
            if (Features.On(Features.HouseholdDouble))
                return Results.Ok(new { similar = near, sameReceipt = same,
                    sameBon = found.Where(x => HouseholdStore.SameBon(x.Entry, amount, date, income == true, party)).Select(x => x.Entry.Id) });
            // [/feature:hhdouble]
            return Results.Ok(new { similar = near, sameReceipt = same });
        });
        // Beleg ohne Texterkennung hochladen (landet in Receipts/<Jahr>); Antwort wie receipt der Bonübernahme, mit Buchungen, die denselben Beleg haben
        api.MapPost("/{id:long}/receipt", async (long id, string? date, HttpRequest request, HttpContext http, HouseholdStore store, UserStore users, CancellationToken ct) =>
        {
            var space = http.Space();
            var h = store.Require(id, space.User.Id);
            if (http.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
                limit.MaxRequestBodySize = MaxReceiptBytes + 1024 * 1024;
            var form = await request.ReadFormAsync(ct);
            var file = form.Files.FirstOrDefault();
            if (file == null) return Results.BadRequest(new { error = "Keine Datei übergeben." });
            if (file.Length > MaxReceiptBytes) return Results.BadRequest(new { error = "Die Datei ist größer als 25 MB." });
            using var ms = new MemoryStream();
            await file.CopyToAsync(ms, ct);
            var data = ms.ToArray();
            if (!IsPdf(data) && !IsImage(data)) return Results.BadRequest(new { error = "Bitte ein Bild (JPG, PNG, HEIC) oder ein PDF wählen." });
            var year = date is { Length: >= 4 } d && d[..4].All(char.IsAsciiDigit) ? d[..4] : DateTime.Now.Year.ToString(CultureInfo.InvariantCulture);
            var path = await StoreReceipt(store, space, year, file.FileName, file.ContentType, data, ct);
            return Results.Ok(ReceiptInfo(store, h, space, path, data, users));
        }).DisableAntiforgery();
        // Eigene Datei als Beleg: Angaben (Datei-ID, Prüfsumme, gleiche Belege) ohne Texterkennung
        api.MapPost("/{id:long}/receipt-file", (long id, FileBody body, HttpContext http, HouseholdStore store, UserStore users) =>
        {
            var space = http.Space();
            var h = store.Require(id, space.User.Id);
            var path = FileStore.Normalize(body.Path);
            var f = FileStore.Get(space.Db, path);
            if (f == null || f.IsDir) return Results.NotFound(new { error = "Datei nicht gefunden." });
            if (f.Size > MaxReceiptBytes) return Results.BadRequest(new { error = "Die Datei ist größer als 25 MB." });
            var data = FileStore.Data(space.Db, path) ?? [];
            if (!IsPdf(data) && !IsImage(data)) return Results.BadRequest(new { error = "Bitte ein Bild (JPG, PNG, HEIC) oder ein PDF wählen." });
            return Results.Ok(ReceiptInfo(store, h, space, path, data, users));
        });
        // Hochgeladenen Beleg wieder entfernen (Abbrechen): nur eigene Dateien in Receipts/, die keine Buchung nutzt; landet im Papierkorb
        api.MapDelete("/{id:long}/receipt-file", (long id, string path, HttpContext http, HouseholdStore store) =>
        {
            var space = http.Space();
            var h = store.Require(id, space.User.Id);
            path = FileStore.Normalize(path);
            var f = FileStore.Get(space.Db, path);
            if (f == null || f.IsDir) return Results.Ok();
            if (!InReceipts(path)) throw new ArgumentException("Nur Belege im Ordner Receipts lassen sich hier entfernen.");
            if (store.ReceiptUsed(space.User.Id, path, f.FileId)) throw new ArgumentException("Eine Buchung nutzt diesen Beleg.");
            FileStore.Delete(space.Db, path);
            return Results.Ok();
        });
        // Beleg der Buchung (liegt in „Meine Dateien“ dessen, der ihn erfasst hat)
        api.MapGet("/{id:long}/entries/{eid:long}/receipt", (long id, long eid, HttpContext http, HouseholdStore store, Spaces spaces, CancellationToken ct) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            var e = store.Entry(h.Id, eid);
            if (e.ReceiptUser == null || e.ReceiptPath == null) return Results.NotFound(new { error = "Die Buchung hat keinen Beleg." });
            UserSpace owner;
            try { owner = spaces.Get(e.ReceiptUser); } catch (KeyNotFoundException) { return Results.NotFound(new { error = "Der Beleg ist nicht mehr vorhanden." }); }
            var f = ReceiptFor(owner.Db, h, e, me);
            if (f == null) return Results.NotFound(new { error = "Der Beleg ist nicht mehr vorhanden." });
            return View(http, owner.Db, f, ct);
        });
        // Eigene Datei als Beleg ansehen (vor dem Speichern); HEIC als PNG, damit der Browser es zeigt
        api.MapGet("/{id:long}/receipt-file", (long id, string path, HttpContext http, HouseholdStore store, CancellationToken ct) =>
        {
            var space = http.Space();
            store.Require(id, space.User.Id);
            var f = FileStore.Get(space.Db, FileStore.Normalize(path));
            if (f == null || f.IsDir) return Results.NotFound(new { error = "Der Beleg ist nicht mehr vorhanden." });
            return View(http, space.Db, f, ct);
        });

        // Bon übernehmen: Bild oder PDF hochladen (landet in Meine Dateien unter Receipts/<Jahr>) …
        api.MapPost("/{id:long}/scan", async (long id, HttpRequest request, HttpContext http, HouseholdStore store, UserStore users, CancellationToken ct) =>
        {
            var space = http.Space();
            var h = store.Require(id, space.User.Id);
            if (http.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
                limit.MaxRequestBodySize = MaxReceiptBytes + 1024 * 1024;
            var form = await request.ReadFormAsync(ct);
            var file = form.Files.FirstOrDefault();
            if (file == null) return Results.BadRequest(new { error = "Keine Datei übergeben." });
            if (file.Length > MaxReceiptBytes) return Results.BadRequest(new { error = "Die Datei ist größer als 25 MB." });
            using var ms = new MemoryStream();
            await file.CopyToAsync(ms, ct);
            var data = ms.ToArray();
            if (!IsPdf(data) && !IsImage(data)) return Results.BadRequest(new { error = "Bitte ein Bild (JPG, PNG, HEIC) oder ein PDF wählen." });
            ScanResult scan;
            try { scan = ScanGated(data, ct); }
            catch (Exception e) when (e is InvalidOperationException or TimeoutException or NotSupportedException) { return Results.BadRequest(new { error = e.Message }); }
            // Ablegen erst nach dem Lesen: das Jahr kommt vom Bon
            var year = scan.Result.Date is { Length: >= 4 } d ? d[..4] : DateTime.Now.Year.ToString(CultureInfo.InvariantCulture);
            var path = await StoreReceipt(store, space, year, file.FileName, file.ContentType, data, ct);
            return Results.Ok(Answer(store, h, scan, space, path, data, users));
        }).DisableAntiforgery();
        // … oder aus Meine Dateien wählen (bleibt, wo es ist)
        api.MapPost("/{id:long}/scan-file", (long id, FileBody body, HttpContext http, HouseholdStore store, UserStore users, CancellationToken ct) =>
        {
            var space = http.Space();
            var h = store.Require(id, space.User.Id);
            var path = FileStore.Normalize(body.Path);
            var f = FileStore.Get(space.Db, path);
            if (f == null || f.IsDir) return Results.NotFound(new { error = "Datei nicht gefunden." });
            if (f.Size > MaxReceiptBytes) return Results.BadRequest(new { error = "Die Datei ist größer als 25 MB." });
            var data = FileStore.Data(space.Db, path) ?? [];
            if (!IsPdf(data) && !IsImage(data)) return Results.BadRequest(new { error = "Bitte ein Bild (JPG, PNG, HEIC) oder ein PDF wählen." });
            try { return Results.Ok(Answer(store, h, ScanGated(data, ct), space, path, data, users)); }
            catch (Exception e) when (e is InvalidOperationException or TimeoutException or NotSupportedException) { return Results.BadRequest(new { error = e.Message }); }
        });
        // Kategorien von der KI vorschlagen lassen (nur, wenn sie für das Konto freigegeben ist)
        api.MapPost("/{id:long}/categorize", async (long id, CategorizeBody body, HttpContext http, HouseholdStore store, ServerConfig config, UserStore users,
            ILoggerFactory logs, CancellationToken ct) =>
        {
            var h = store.Require(id, http.Space().User.Id);
            // [feature:hhaiadmin]
            if (!HouseholdAiAdmin.Enabled(config)) return Results.BadRequest(new { error = "KI ist im Haushalt deaktiviert." });
            // [/feature:hhaiadmin]
            if (!PukkiAi.Allowed(config, users.ById(http.Space().User.Id))) return Results.BadRequest(new { error = "KI ist für dieses Konto nicht freigegeben." });
            var cats = store.Categories(h.Id)
                // [feature:hhitems]
                .Where(c => !c.InventoryOnly)
                // [/feature:hhitems]
                .Select(c => c.Id).ToList();
            var names = body.Names.Take(80).ToList();
            var prompt = "Händler: " + (body.Merchant ?? "unbekannt") + "\nKategorien: " + string.Join(", ", cats) + "\nArtikel (eine Zeile je Artikel, wie auf dem Bon):\n"
                + string.Join("\n", names.Select((n, i) => i + ": " + n));
            var answer = await PukkiAi.Write(config,
                "Du ordnest Artikel eines Kassenbons Kategorien zu. Antworte nur mit Zeilen der Form <Nummer>: <Kategorie-Kennung> aus der Liste. "
                + "Wenn du dir nicht sicher bist, lass die Zeile weg.", prompt, logs.CreateLogger("Household"), ct, 800, false);
            var result = new Dictionary<int, string>();
            foreach (var line in (answer ?? "").Split('\n'))
            {
                var m = System.Text.RegularExpressions.Regex.Match(line, @"^\s*(\d+)\s*:\s*([a-z0-9]+)");
                if (m.Success && int.TryParse(m.Groups[1].Value, out var i) && i < names.Count && cats.Contains(m.Groups[2].Value)) result[i] = m.Groups[2].Value;
            }
            return Results.Ok(result);
        });

        // Wiederkehrende Buchungen
        api.MapGet("/{id:long}/recurring", (long id, HttpContext http, HouseholdStore store) =>
            Results.Ok(store.Recurrings(store.Require(id, http.Space().User.Id).Id)));
        api.MapPost("/{id:long}/recurring", (long id, HhRecurring body, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            body.Id = 0;
            var r = store.SaveRecurring(h, body, me);
            store.BookDue(h, Today);
            return Results.Ok(store.Recurring(h.Id, r.Id));
        });
        api.MapPut("/{id:long}/recurring/{rid:long}", (long id, long rid, HhRecurring body, string? apply, string? from, HttpContext http, HouseholdStore store) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            body.Id = rid;
            // [feature:hhseries]
            // Geltung für schon gebuchte Buchungen: nur künftige (Vorgabe), ab einem Datum oder alle
            if (!Features.On(Features.HhSeries) || apply is not ("from" or "all")) apply = "future";
            store.SaveRecurring(h, body, me, apply, from);
            // [feature:hhseries:else]
            // store.SaveRecurring(h, body, me);
            // [/feature:hhseries]
            store.BookDue(h, Today);
            return Results.Ok(store.Recurring(h.Id, rid));
        });
        api.MapDelete("/{id:long}/recurring/{rid:long}", (long id, long rid, HttpContext http, HouseholdStore store) =>
        {
            store.DeleteRecurring(store.Require(id, http.Space().User.Id).Id, rid);
            return Results.Ok();
        });

        // Auswertung
        api.MapGet("/{id:long}/report", (long id, string? from, string? to, string? scope, HttpContext http, HouseholdStore store) =>
        {
            var h = store.Require(id, http.Space().User.Id);
            store.BookDue(h, Today);
            return Results.Ok(HouseholdReport.Build(store, h, from, to, scope == "all"));
        });

        // Bankkonten der Mitglieder (Umsätze aus Finanzen, Abruf per FinTS dort)
        // Belege zum Prüfen: aus Mail, Dateien, DMS und Mailregeln
        HouseholdPending.Map(api);
        HouseholdInventory.Map(api); // [feature:hhitems]
        HouseholdAiAdmin.Map(app); // [feature:hhaiadmin]
    }

    /// <summary>Ein Beleg aus fremden Dateien geht nicht: nur eigene Dateien oder der unveränderte Beleg der Buchung. Merkt Datei-ID und Prüfsumme.</summary>
    internal static void CheckReceipt(HttpContext http, HhEntry e)
    {
        if (e.ReceiptPath == null) { e.ReceiptUser = null; e.ReceiptFile = null; e.ReceiptHash = null; return; }
        var space = http.Space();
        e.ReceiptUser = space.User.Id;
        e.ReceiptPath = FileStore.Normalize(e.ReceiptPath);
        if (FileStore.Get(space.Db, e.ReceiptPath) is not { IsDir: false } f) throw new ArgumentException("Der Beleg wurde in „Meine Dateien“ nicht gefunden.");
        // Wie beim Hochladen: nur Bilder und PDF bis 25 MB
        if (f.Size > MaxReceiptBytes) throw new ArgumentException("Die Datei ist größer als 25 MB.");
        var data = FileStore.Data(space.Db, f.Path) ?? [];
        if (!IsPdf(data) && !IsImage(data)) throw new ArgumentException("Bitte ein Bild (JPG, PNG, HEIC) oder ein PDF wählen.");
        e.ReceiptFile = f.FileId > 0 ? f.FileId : null;
        e.ReceiptHash = Hash(data);
    }

    internal static string Hash(byte[] data) => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(data)).ToLowerInvariant();

    /// <summary>Beleg einer Buchung: zuerst per Datei-ID (überlebt Umbenennen und Verschieben), sonst per Pfad.</summary>
    internal static FileEntry? ResolveReceipt(UserDb db, HhEntry e)
    {
        if (e.ReceiptFile is long id && FileStore.ById(db, id) is { IsDir: false } byId) return byId;
        return e.ReceiptPath != null && FileStore.Get(db, e.ReceiptPath) is { IsDir: false } byPath ? byPath : null;
    }

    /// <summary>Beleg einer Buchung für ein Mitglied: wer ihn erfasst hat, sieht seine Datei; die anderen sehen ihn, solange der Erfasser zum Haushalt
    /// gehört und die Datei noch der beim Speichern erfasste Beleg ist (gleicher Inhalt; ohne Kennzeichen: am gespeicherten Ort).</summary>
    internal static FileEntry? ReceiptFor(UserDb ownerDb, HhHousehold h, HhEntry e, string viewer)
    {
        if (ResolveReceipt(ownerDb, e) is not { } f) return null;
        if (viewer == e.ReceiptUser) return f;
        if (!h.Members.Any(m => m.User == e.ReceiptUser && m.State == HouseholdStore.Active)) return null;
        if (e.ReceiptHash == null) return string.Equals(f.Path, e.ReceiptPath, StringComparison.OrdinalIgnoreCase) ? f : null;
        return f.Size <= MaxReceiptBytes && FileStore.Data(ownerDb, f.Path) is { } data && Hash(data) == e.ReceiptHash ? f : null;
    }

    internal static bool InReceipts(string path) => path.StartsWith(ReceiptsDir + "/", StringComparison.OrdinalIgnoreCase)
        // [feature:hhfolder]
        || path.StartsWith(OldReceiptsDir + "/", StringComparison.OrdinalIgnoreCase)
        // [/feature:hhfolder]
        ;

    // [feature:hhfolder]
    /// <summary>Gemeinsamer Ordner des Haushalts in „Meine Dateien“ (Belege, Inventar).</summary>
    public const string HouseholdDir = "Household";
    /// <summary>Früherer Ordner für Bons an der Wurzel von „Meine Dateien“; wird nach Household/Receipts verschoben.</summary>
    public const string OldReceiptsDir = "Receipts";
    /// <summary>Fester Ordner für Bons in „Meine Dateien“ (Unterordner je Jahr).</summary>
    public static string ReceiptsDir => Features.On(Features.HouseholdFolder) ? HouseholdDir + "/Receipts" : OldReceiptsDir;
    // [feature:hhfolder:else]
    // /// <summary>Fester Ordner für Bons in „Meine Dateien“ (Unterordner je Jahr).</summary>
    // public const string ReceiptsDir = "Receipts";
    // [/feature:hhfolder]

    // [feature:hhfolder]
    /// <summary>
    /// Belege aus dem früheren Ordner Receipts nach Household/Receipts verschieben, wenn der Haushalt sie dort abgelegt hat (Buchungen oder Inbox
    /// verweisen darauf) und der neue Ordner noch fehlt. Die Verweise ziehen mit; Datei-IDs bleiben beim Verschieben gleich. Die Galerie lässt den Ordner
    /// Household ohnehin weg, frühere Foto-Ausnahmen dafür entfallen.
    /// </summary>
    internal static void MoveOldReceipts(UserSpace space, HouseholdStore store)
    {
        if (!Features.On(Features.HouseholdFolder)) return;
        DropPhotoExcludes(space);
        var db = space.Db;
        if (FileStore.Get(db, OldReceiptsDir) is not { IsDir: true } || FileStore.Get(db, ReceiptsDir) != null) return;
        if (!store.UsesReceiptsDir(space.User.Id, OldReceiptsDir)) return;
        try
        {
            FileStore.EnsureDir(db, HouseholdDir);
            FileStore.MoveOrCopy(db, OldReceiptsDir, ReceiptsDir, false, false);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Haushalt: Belege von {OldReceiptsDir} nach {ReceiptsDir} verschieben fehlgeschlagen: {ex.Message}");
            return;
        }
        store.MoveReceiptPaths(space.User.Id, OldReceiptsDir, ReceiptsDir);
        if (space.Settings.PhotoExcludes.Any(x => x.Equals(OldReceiptsDir, StringComparison.OrdinalIgnoreCase)))
            space.UpdateSettings(s => s.PhotoExcludes = s.PhotoExcludes.Where(x => !x.Equals(OldReceiptsDir, StringComparison.OrdinalIgnoreCase)).ToList());
    }

    /// <summary>Foto-Ausnahmen für den Ordner Household und darunter entfernen: Die Galerie nimmt den Systemordner fest aus (FilesApi.GalleryExcludes).</summary>
    internal static void DropPhotoExcludes(UserSpace space)
    {
        bool Own(string x) => FileKinds.UnderAny([HouseholdDir], FileStore.Normalize(x));
        if (space.Settings.PhotoExcludes.Any(Own)) space.UpdateSettings(s => s.PhotoExcludes = s.PhotoExcludes.Where(x => !Own(x)).ToList());
    }
    // [/feature:hhfolder]

    /// <summary>
    /// Beleg in Receipts/&lt;Jahr&gt; ablegen. Bons gehören nicht in die Galerie: Mit hhfolder lässt sie den Ordner Household fest weg, sonst kommt der Ordner
    /// beim ersten Anlegen in die Foto-Ausnahmen (wer ihn dort wieder herausnimmt, bleibt dabei).
    /// </summary>
    internal static async Task<string> StoreReceipt(HouseholdStore store, UserSpace space, string year, string? fileName, string? mime, byte[] data, CancellationToken ct)
    {
        // [feature:hhfolder]
        MoveOldReceipts(space, store);
        if (!Features.On(Features.HouseholdFolder))
        // [/feature:hhfolder]
        if (FileStore.Get(space.Db, ReceiptsDir) == null && !space.Settings.PhotoExcludes.Any(x => x.Equals(ReceiptsDir, StringComparison.OrdinalIgnoreCase)))
            space.UpdateSettings(s => s.PhotoExcludes = s.PhotoExcludes.Append(ReceiptsDir).Distinct(StringComparer.OrdinalIgnoreCase)
                .OrderBy(p => p, StringComparer.OrdinalIgnoreCase).ToList());
        // Pfade in Meine Dateien ohne führenden Schrägstrich (FileStore.Normalize)
        var dir = ReceiptsDir + "/" + year;
        FileStore.EnsureDir(space.Db, dir);
        var name = SafeName(fileName, IsPdf(data) ? ".pdf" : Ocr.IsHeif(data) ? ".heic" : ".jpg");
        return await FileStore.PutNewAsync(space.Db, dir + "/" + name, new MemoryStream(data), mime, ct);
    }

    private static object Brief(HhEntry e, UserStore users, int score) => new
    {
        e.Id, e.Date, e.Amount, e.Kind, party = e.Party, e.Payer, e.Payee, e.Category, e.Source, hasReceipt = e.ReceiptPath != null,
        bank = e.BankRef != null || e.BankTx != null, items = e.Items.Count, author = Person(users, e.Author), score,
    };

    /// <summary>Angaben zu einem Beleg in „Meine Dateien“ für den Dialog: Pfad, Datei-ID, Prüfsumme und Buchungen mit demselben Beleg.</summary>
    internal static object ReceiptInfo(HouseholdStore store, HhHousehold h, UserSpace space, string path, byte[] data, UserStore users)
    {
        var f = FileStore.Get(space.Db, path);
        var hash = Hash(data);
        return new
        {
            user = space.User.Id, path, file = f?.FileId, hash,
            duplicates = store.SameReceipt(h.Id, hash, space.User.Id, f?.FileId).Select(x => Brief(x, users, 100)),
        };
    }

    /// <summary>Beleg ausliefern; HEIC/HEIF als PNG (Browser zeigen es nicht an).</summary>
    internal static IResult View(HttpContext http, UserDb db, FileEntry f, CancellationToken ct)
    {
        var heic = f.Mime is "image/heic" or "image/heif" || f.Path.EndsWith(".heic", StringComparison.OrdinalIgnoreCase) || f.Path.EndsWith(".heif", StringComparison.OrdinalIgnoreCase);
        if (heic && f.Size <= MaxReceiptBytes && FileStore.Data(db, f.Path) is { } data && Ocr.IsHeif(data))
        {
            try { return Results.Bytes(Ocr.HeifToPng(data, OcrTimeout, ct), "image/png"); }
            catch (Exception e) when (e is NotSupportedException or InvalidOperationException or TimeoutException) { return Results.BadRequest(new { error = e.Message }); }
        }
        // Im Browser angezeigt werden nur PDF und Bilder; alles andere (etwa ein älterer Beleg) kommt als Download
        var mime = ViewMime(f.Mime);
        // Mit Dateinamen: in einem neuen Tab oder beim Speichern aus dem Browser heißt der Beleg wie die Datei
        if (mime != null) Dav.FilesApi.InlineName(http, Path.GetFileName(f.Path));
        return mime != null ? Results.Stream(FileStore.OpenRead(db, f.Path), mime)
            : Results.Stream(FileStore.OpenRead(db, f.Path), "application/octet-stream", Path.GetFileName(f.Path));
    }

    /// <summary>Typ, mit dem ein Beleg im Browser angezeigt wird; null: nur als Download.</summary>
    internal static string? ViewMime(string? mime) =>
        mime?.ToLowerInvariant() is "application/pdf" or "image/jpeg" or "image/png" or "image/webp" or "image/gif" ? mime.ToLowerInvariant() : null;

    internal static bool IsPdf(byte[] d) => d.Length > 4 && d[0] == '%' && d[1] == 'P' && d[2] == 'D' && d[3] == 'F';

    internal static bool IsImage(byte[] d) => d.Length > 4 && (d[0] == 0xFF && d[1] == 0xD8 || d[0] == 0x89 && d[1] == 'P' || d[0] == 'R' && d[1] == 'I' || Ocr.IsHeif(d));

    private static string SafeName(string? name, string ext)
    {
        var n = Path.GetFileName(name ?? "");
        n = new string(n.Where(c => !Path.GetInvalidFileNameChars().Contains(c) && c != '/' && c != '\\').ToArray()).Trim();
        if (n.Length == 0 || n.StartsWith('.')) n = "Bon " + DateTime.Now.ToString("yyyy-MM-dd HH-mm", CultureInfo.InvariantCulture) + ext;
        return n.Length > 120 ? n[^120..] : n;
    }

    /// <summary>Gelesener Bon; Pages/PagesTotal: gelesene und vorhandene PDF-Seiten (mehr als <see cref="MaxPages"/> werden nicht gelesen).</summary>
    public sealed record ScanResult(ReceiptResult Result, Dictionary<int, string> Crops, int Pages = 1, int PagesTotal = 1);

    public const int MaxPages = 4;

    private static int PdfPageCount(byte[] data)
    {
        try
        {
            using var doc = UglyToad.PdfPig.PdfDocument.Open(data, DmOffice.Search.PdfGuard.Options());
            return doc.NumberOfPages;
        }
        catch { return 0; }
    }

    /// <summary>Lesen auf Zuruf (Bon übernehmen): höchstens zwei zugleich, die Texterkennung ist teuer. Der Hintergrundlauf liest ohnehin nacheinander.</summary>
    private static readonly SemaphoreSlim ScanSlots = new(2);
    private static readonly TimeSpan ScanWait = TimeSpan.FromSeconds(30);

    internal static ScanResult ScanGated(byte[] data, CancellationToken ct)
    {
        if (!ScanSlots.Wait(ScanWait, ct)) throw new TimeoutException("Gerade werden andere Belege gelesen. Bitte gleich noch einmal versuchen.");
        try { return Scan(data, ct); }
        finally { ScanSlots.Release(); }
    }

    /// <summary>
    /// Beleg lesen. PDF: zuerst E-Rechnung (ZUGFeRD/XRechnung), dann die Textebene; nur ohne brauchbaren Text die Texterkennung.
    /// Rechnungen (Briefform) ergeben Betrag, Datum und Absender ohne Positionen.
    /// </summary>
    public static ScanResult Scan(byte[] data, CancellationToken ct, IEnumerable<string>? merchants = null)
    {
        if (IsPdf(data))
        {
            var text = ReceiptDocs.PdfLines(data, MaxPages, out var read, out var all);
            if (ReceiptDocs.Usable(text))
            {
                var r = ReceiptParser.Parse(text, merchants);
                r.Source = "text";
                if (ReceiptDocs.IsInvoice(text, r)) r = ReceiptDocs.Invoice(text, "text", merchants);
                return new ScanResult(r, [], read, Math.Max(read, all));
            }
        }
        return ScanImage(data, ct);
    }

    /// <summary>Bon per Texterkennung lesen: Bild aufbereiten (je PDF-Seite), Zeilen deuten; Ausschnitte für unsichere und berechnete Positionen.</summary>
    private static ScanResult ScanImage(byte[] data, CancellationToken ct)
    {
        if (!Ocr.Available) throw new InvalidOperationException(Ocr.Current.Reason ?? "Keine Texterkennung.");
        bool pdf = IsPdf(data);
        if (!pdf && Ocr.IsHeif(data)) data = Ocr.HeifToPng(data, OcrTimeout, ct);
        var pages = pdf ? Ocr.PdfPages(data, MaxPages, OcrTimeout, ct) : [data];
        int total = pdf ? Math.Max(PdfPageCount(data), pages.Count) : 1;
        var prepared = new List<(ReceiptImage.Gray Img, int Offset)>();
        var lines = new List<ReceiptLine>();
        int offset = 0;
        foreach (var page in pages)
        {
            var g = ReceiptImage.Prepare(page) ?? throw new InvalidOperationException("Das Bild lässt sich nicht lesen.");
            var tsv = Ocr.ImageTsv(ReceiptImage.Png(g), ".png", OcrTimeout, ct, "6");
            foreach (var l in ReceiptParser.FromTsv(tsv)) lines.Add(l with { Top = l.Top + offset });
            prepared.Add((g, offset));
            offset += g.Height;
        }
        var result = ReceiptParser.Parse(lines);
        if (ReceiptDocs.IsInvoice(lines, result)) return new ScanResult(ReceiptDocs.Invoice(lines, "ocr"), [], pages.Count, total);
        var crops = new Dictionary<int, string>();
        for (int i = 0; i < result.Items.Count && crops.Count < 80; i++)
        {
            var it = result.Items[i];
            if (!(it.Unsure || it.Calc) || it.Top == null || it.Height == null) continue;
            var (img, off) = prepared.Last(p => p.Offset <= it.Top.Value);
            crops[i] = "data:image/jpeg;base64," + Convert.ToBase64String(ReceiptImage.Crop(img, it.Top.Value - off, it.Height.Value));
        }
        return new ScanResult(result, crops, pages.Count, total);
    }

    internal static object Answer(HouseholdStore store, HhHousehold h, ScanResult scan, UserSpace space, string path, byte[] data, UserStore users)
    {
        var r = scan.Result;
        var items = r.Items.Select(i => new HhItem
        {
            Name = i.Name, Kind = i.Kind, Qty = i.Qty, Unit = i.Unit, Price = i.Price, Amount = i.Amount ?? 0, Rate = i.Rate, Calc = i.Calc, Unsure = i.Unsure,
        }).ToList();
        store.Suggest(h.Id, r.Merchant, items);
        return new
        {
            merchant = r.Merchant, date = r.Date, total = r.Total, payment = r.Payment, sumFound = r.SumFound, rates = r.Rates,
            kind = r.Kind, source = r.Source, number = r.Number, credit = r.Credit,
            pages = scan.Pages, pagesTotal = scan.PagesTotal,
            items = items.Select((it, i) => new
            {
                it.Name, it.Kind, it.Qty, it.Unit, it.Price, amount = r.Items[i].Amount, it.Rate, it.Category, it.CatFrom, it.Calc, it.Unsure,
                tax = r.Items[i].Tax, crop = scan.Crops.GetValueOrDefault(i),
            }),
            receipt = ReceiptInfo(store, h, space, path, data, users),
        };
    }
}
