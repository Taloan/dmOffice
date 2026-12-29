using System.Globalization;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Dms;
using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Household;

/// <summary>
/// Belege zum Prüfen (docs/haushalt-luecken.md, E1–E7): Wege in den Haushalt außerhalb des Haushalts. Mail (Anhang, ganze Mail, Mailtext/eBon),
/// Dateien und Galerie (eigene und kopierte), DMS-Dokumente und Mailregeln reihen Belege ein; ein Hintergrundlauf liest sie nacheinander, gebucht wird
/// erst nach Prüfung im Haushalt. Die Datei liegt immer in „Meine Dateien“ dessen, der sie einreiht (Fremdes kommt als Kopie nach Receipts/&lt;Jahr&gt;).
/// </summary>
public static class HouseholdPending
{
    public record PathsBody(List<string> Paths);
    public record MailBody(string Account, string Folder, uint Uid, List<int>? Parts, bool? Text);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly TimeSpan ReadTimeout = TimeSpan.FromMinutes(4);
    private static int _running;
    private static int _requeued;

    public static void Map(RouteGroupBuilder api)
    {
        // Eigene Belege zum Prüfen mit dem, was schon gelesen ist
        api.MapGet("/{id:long}/pending", (long id, HttpContext http, HouseholdStore store, Spaces spaces, ILoggerFactory logs) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            var list = store.Pending(h.Id, me);
            if (list.Any(p => p.State is HouseholdStore.Queued or HouseholdStore.Reading)) Kick(store, spaces, logs);
            return Results.Ok(new { items = list.Select(Brief) });
        });
        // Gelesenen Beleg öffnen: Antwort wie beim Bon übernehmen (scan-file)
        api.MapGet("/{id:long}/pending/{pid:long}", (long id, long pid, HttpContext http, HouseholdStore store, UserStore users) =>
        {
            var space = http.Space();
            var h = store.Require(id, space.User.Id);
            var p = store.PendingItem(h.Id, space.User.Id, pid);
            if (p.State == HouseholdStore.Failed) return Results.BadRequest(new { error = p.Error ?? "Der Beleg ließ sich nicht lesen." });
            if (p.State != HouseholdStore.Ready || p.Result == null) return Results.BadRequest(new { error = "Der Beleg wird noch gelesen." });
            var f = FileOf(space.Db, p);
            if (f == null) return Results.NotFound(new { error = "Der Beleg ist nicht mehr vorhanden." });
            var scan = JsonSerializer.Deserialize<HouseholdApi.ScanResult>(p.Result, Json)!;
            FromDms(space, p, scan.Result);
            return Results.Ok(HouseholdApi.Answer(store, h, scan, space, f.Path, FileStore.Data(space.Db, f.Path) ?? [], users));
        });
        // Eigene Dateien einreihen (Dateien, Galerie, Mehrfachauswahl); Ordner und andere Dateiarten werden übersprungen
        api.MapPost("/{id:long}/pending", (long id, PathsBody body, HttpContext http, HouseholdStore store, Spaces spaces, ILoggerFactory logs) =>
        {
            var space = http.Space();
            var h = store.Require(id, space.User.Id);
            int added = 0, known = 0, skipped = 0;
            foreach (var raw in body.Paths.Distinct().Take(200))
            {
                var path = FileStore.Normalize(raw);
                var f = FileStore.Get(space.Db, path);
                if (f == null || f.IsDir || f.Size > HouseholdApi.MaxReceiptBytes || !Fits(FileStore.Data(space.Db, path))) { skipped++; continue; }
                if (store.AddPending(h.Id, space.User.Id, f.Path, f.FileId > 0 ? f.FileId : null, f.Name, "file:" + (f.FileId > 0 ? f.FileId : f.Path)) == null) known++;
                else added++;
            }
            if (added > 0) Kick(store, spaces, logs);
            return Results.Ok(new { added, known, skipped });
        });
        // Dateien hochladen (Kopie fremder Dateien: geteilte Ordner, Server-Mounts; Hochladen im Haushalt): landen in Receipts/<Jahr>
        api.MapPost("/{id:long}/pending/upload", async (long id, HttpRequest request, HttpContext http, HouseholdStore store, Spaces spaces, ILoggerFactory logs,
            CancellationToken ct) =>
        {
            var space = http.Space();
            var h = store.Require(id, space.User.Id);
            if (http.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
                limit.MaxRequestBodySize = 20 * HouseholdApi.MaxReceiptBytes;
            var form = await request.ReadFormAsync(ct);
            if (form.Files.Count == 0) return Results.BadRequest(new { error = "Keine Datei übergeben." });
            int added = 0, skipped = 0;
            var year = DateTime.Now.Year.ToString(CultureInfo.InvariantCulture);
            foreach (var file in form.Files.Take(50))
            {
                if (file.Length > HouseholdApi.MaxReceiptBytes) { skipped++; continue; }
                using var ms = new MemoryStream();
                await file.CopyToAsync(ms, ct);
                var data = ms.ToArray();
                if (!Fits(data)) { skipped++; continue; }
                var path = await HouseholdApi.StoreReceipt(store, space, year, file.FileName, file.ContentType, data, ct);
                var f = FileStore.Get(space.Db, path);
                store.AddPending(h.Id, space.User.Id, path, f?.FileId > 0 ? f.FileId : null, Path.GetFileName(path), "");
                added++;
            }
            if (added > 0) Kick(store, spaces, logs);
            return Results.Ok(new { added, known = 0, skipped });
        }).DisableAntiforgery();
        // DMS-Dokument (Datei in „Meine Dateien“): Betrag, Datum und Korrespondent des Dokuments gelten vor dem Gelesenen
        api.MapPost("/{id:long}/pending/dms/{doc:long}", (long id, long doc, HttpContext http, HouseholdStore store, Spaces spaces, ILoggerFactory logs) =>
        {
            var space = http.Space();
            var h = store.Require(id, space.User.Id);
            if (!Features.On(Features.Dms)) throw new KeyNotFoundException("Dokument nicht gefunden.");
            var d = Dms.Dms.Get(space.Db, doc);
            if (d.Mount != null || string.IsNullOrEmpty(d.Path) || FileStore.Get(space.Db, d.Path) is not { IsDir: false } f)
                return Results.BadRequest(new { error = "Nur Dokumente, deren Datei in „Meine Dateien“ liegt, lassen sich in den Haushalt übernehmen." });
            if (f.Size > HouseholdApi.MaxReceiptBytes || !Fits(FileStore.Data(space.Db, f.Path)))
                return Results.BadRequest(new { error = "Bitte ein Bild (JPG, PNG, HEIC) oder ein PDF wählen." });
            var p = store.AddPending(h.Id, space.User.Id, f.Path, f.FileId > 0 ? f.FileId : null, string.IsNullOrWhiteSpace(d.Title) ? f.Name : d.Title, "dms:" + d.Id);
            if (p != null) Kick(store, spaces, logs);
            return Results.Ok(new { added = p == null ? 0 : 1, known = p == null ? 1 : 0, skipped = 0 });
        });
        // Mail: Anhänge (alle oder einzelne) und/oder der Mailtext (eBon, Bestellbestätigung)
        api.MapPost("/{id:long}/pending/mail", async (long id, MailBody body, HttpContext http, HouseholdStore store, Spaces spaces, ImapPool pool, ILoggerFactory logs,
            CancellationToken ct) =>
        {
            var space = http.Space();
            var h = store.Require(id, space.User.Id);
            var account = space.Account(body.Account);
            if (MailApi.Junk(space, body.Account, body.Folder, body.Uid)) return MailApi.JunkLocked(); // [feature:junklock]
            var message = await MailApi.LoadOpen(space, account, body.Folder, body.Uid, pool, ct);
            var (added, known) = await FromMail(store, h.Id, space, body.Account, body.Folder, body.Uid, message, body.Parts, body.Text, "mail", ct);
            if (added > 0) Kick(store, spaces, logs);
            return Results.Ok(new { added, known, skipped = 0 });
        });
        api.MapPost("/{id:long}/pending/{pid:long}/retry", (long id, long pid, HttpContext http, HouseholdStore store, Spaces spaces, ILoggerFactory logs) =>
        {
            var me = http.Space().User.Id;
            var h = store.Require(id, me);
            store.RetryPending(h.Id, me, pid);
            Kick(store, spaces, logs);
            return Results.Ok();
        });
        // Aus der Liste nehmen (gebucht oder verworfen); file=true: die Kopie in Receipts/ mit entfernen, wenn keine Buchung sie nutzt
        api.MapDelete("/{id:long}/pending/{pid:long}", (long id, long pid, bool? file, HttpContext http, HouseholdStore store) =>
        {
            var space = http.Space();
            var h = store.Require(id, space.User.Id);
            HhPending p;
            try { p = store.PendingItem(h.Id, space.User.Id, pid); } catch (KeyNotFoundException) { return Results.Ok(); }
            store.RemovePending(h.Id, space.User.Id, pid);
            if (file == true && FileOf(space.Db, p) is { } f && HouseholdApi.InReceipts(f.Path) && !store.ReceiptUsed(space.User.Id, f.Path, f.FileId))
                FileStore.Delete(space.Db, f.Path);
            return Results.Ok();
        });

        // Mailregel „In den Haushalt“ (Wert: Kennung des Haushalts): Anhänge bzw. Mailtext einreihen, nie buchen
        var services = ((IEndpointRouteBuilder)api).ServiceProvider;
        Rules.Household = async (space, account, folder, uid, message, value, ct) =>
        {
            if (!Features.On(Features.Household) || !long.TryParse(value, out var hid)) return;
            var store = services.GetRequiredService<HouseholdStore>();
            var h = store.Get(hid);
            if (h == null || !h.Members.Any(m => m.User == space.User.Id && m.State == HouseholdStore.Active)) return;
            var (added, _) = await FromMail(store, h.Id, space, account, folder, uid, message, null, null, "rule", ct);
            if (added > 0) Kick(store, services.GetRequiredService<Spaces>(), services.GetRequiredService<ILoggerFactory>());
        };
    }

    private static bool Fits(byte[]? data) => data != null && (HouseholdApi.IsPdf(data) || HouseholdApi.IsImage(data));

    private static FileEntry? FileOf(UserDb db, HhPending p) =>
        (p.File is long id && FileStore.ById(db, id) is { IsDir: false } byId ? byId : null) ?? (FileStore.Get(db, p.Path) is { IsDir: false } byPath ? byPath : null);

    private static object Brief(HhPending p)
    {
        ReceiptResult? r = null;
        if (p.Result != null) try { r = JsonSerializer.Deserialize<HouseholdApi.ScanResult>(p.Result, Json)?.Result; } catch (JsonException) { }
        return new
        {
            p.Id, p.Name, p.Path, p.State, p.Error, origin = p.Origin.Split(':')[0], at = DateTimeOffset.FromUnixTimeMilliseconds(p.At).UtcDateTime,
            merchant = r?.Merchant, date = r?.Date, total = r?.Total, kind = r?.Kind, items = r?.Items.Count ?? 0,
        };
    }

    /// <summary>DMS-Dokument: was dort von Hand oder geprüft steht (Betrag, Datum, Korrespondent), gilt vor dem Gelesenen.</summary>
    private static void FromDms(UserSpace space, HhPending p, ReceiptResult r)
    {
        if (!p.Origin.StartsWith("dms:", StringComparison.Ordinal) || !long.TryParse(p.Origin[4..], out var docId)) return;
        try
        {
            var d = Dms.Dms.Get(space.Db, docId);
            if (d.Amount is long a && a != 0) r.Total = Math.Abs(a);
            if (d.DocDate is { Length: 10 } date) r.Date = date;
            if (d.Correspondent is { } c && Dms.Dms.Entries(space.Db).FirstOrDefault(x => x.Id == c)?.Name is { Length: > 0 } name) r.Merchant = name;
        }
        catch (KeyNotFoundException) { }
    }

    /// <summary>
    /// Mail einreihen: Anhänge (Bilder, PDFs) als Kopie nach Receipts/&lt;Jahr der Mail&gt;; ohne passenden Anhang (oder ausdrücklich) den Mailtext,
    /// sofern er sich wie ein Bon oder eine Rechnung liest - dann als PDF der Mail. Dieselbe Mail kommt nicht zweimal.
    /// </summary>
    internal static async Task<(int Added, int Known)> FromMail(HouseholdStore store, long hid, UserSpace space, string acc, string folder, uint uid,
        MimeMessage m, List<int>? parts, bool? text, string kind, CancellationToken ct)
    {
        if (MailVirus.Of(space.Db, MailVirus.KeyOf(m, acc, folder, uid)) != null)
            throw new ArgumentException("Diese Mail enthält Schadsoftware und lässt sich nicht übernehmen.");
        var reference = MailToDms.RefOf(acc, m, folder, uid);
        var year = (m.Date == DateTimeOffset.MinValue ? DateTime.Now : m.Date.LocalDateTime).Year.ToString(CultureInfo.InvariantCulture);
        var all = MailCompose.Parts(m);
        var wanted = parts ?? Enumerable.Range(0, all.Count).Where(i => all[i].IsAttachment).ToList();
        int added = 0, known = 0;
        foreach (var i in wanted.Distinct())
        {
            if (i < 0 || i >= all.Count) continue;
            var origin = $"mail:{reference}|{i}"; // Regel und Hand teilen die Herkunft: dieselbe Mail kommt nur einmal
            if (store.HasPending(hid, space.User.Id, origin)) { known++; continue; }
            var part = all[i];
            var data = MailCompose.Decode(part);
            if (data.Length > HouseholdApi.MaxReceiptBytes || !Fits(data))
            {
                if (parts != null) throw new ArgumentException("Nur Bilder (JPG, PNG, HEIC) und PDFs lassen sich als Beleg übernehmen.");
                continue;
            }
            var path = await HouseholdApi.StoreReceipt(store, space, year, part.FileName ?? part.ContentType.Name, part.ContentType.MimeType, data, ct);
            var f = FileStore.Get(space.Db, path);
            if (store.AddPending(hid, space.User.Id, path, f?.FileId > 0 ? f.FileId : null, Path.GetFileName(path), origin) != null) added++;
        }
        if (text == true || (text == null && parts == null && added + known == 0))
        {
            var origin = $"mail:{reference}|text";
            if (store.HasPending(hid, space.User.Id, origin)) known++;
            else if (ReceiptDocs.FromMailText(m.HtmlBody, m.TextBody) is { } r)
            {
                using var ms = new MemoryStream();
                await m.WriteToAsync(ms, ct);
                var pdf = DmsMailPdf.Make(ms.ToArray(), MailHtml.ToText, ct);
                var subject = string.IsNullOrWhiteSpace(m.Subject) ? "Mail" : m.Subject;
                var path = await HouseholdApi.StoreReceipt(store, space, year, DmsImport.SafeName(subject) + ".pdf", "application/pdf", pdf, ct);
                var f = FileStore.Get(space.Db, path);
                if (store.AddPending(hid, space.User.Id, path, f?.FileId > 0 ? f.FileId : null, Path.GetFileName(path), origin) is { } p)
                {
                    store.PendingReady(p.Id, JsonSerializer.Serialize(new HouseholdApi.ScanResult(r, [], 1, 1), Json));
                    added++;
                }
            }
            else if (text == true) throw new ArgumentException("Im Text der Mail steht kein Betrag, der sich als Beleg lesen lässt.");
        }
        return (added, known);
    }

    /// <summary>Hintergrundlauf: liest eingereihte Belege nacheinander (einer zur Zeit, Texterkennung ist teuer).</summary>
    public static void Kick(HouseholdStore store, Spaces spaces, ILoggerFactory logs)
    {
        if (Interlocked.CompareExchange(ref _running, 1, 0) != 0) return;
        var log = logs.CreateLogger("Household");
        _ = Task.Run(() =>
        {
            try
            {
                // Nach einem Neustart: was beim Beenden gerade gelesen wurde, noch einmal
                if (Interlocked.Exchange(ref _requeued, 1) == 0) store.RequeuePending();
                while (store.NextPending() is { } p) Read(store, spaces, p, log);
            }
            catch (Exception e) { log.LogWarning(e, "Belege zum Prüfen: Lesen abgebrochen"); }
            finally { Volatile.Write(ref _running, 0); }
        });
    }

    private static void Read(HouseholdStore store, Spaces spaces, HhPending p, ILogger log)
    {
        UserSpace space;
        try { space = spaces.Get(p.User); }
        catch (KeyNotFoundException) { store.PendingDone(p.Id, null, "Das Konto gibt es nicht mehr."); return; }
        var f = FileOf(space.Db, p);
        if (f == null) { store.PendingDone(p.Id, null, "Die Datei ist nicht mehr vorhanden."); return; }
        if (f.Size > HouseholdApi.MaxReceiptBytes) { store.PendingDone(p.Id, null, "Die Datei ist größer als 25 MB."); return; }
        var data = FileStore.Data(space.Db, f.Path) ?? [];
        using var cts = new CancellationTokenSource(ReadTimeout);
        try
        {
            var scan = HouseholdApi.Scan(data, cts.Token);
            store.PendingDone(p.Id, JsonSerializer.Serialize(scan, Json), null);
        }
        catch (Exception e) when (e is InvalidOperationException or TimeoutException or NotSupportedException or OperationCanceledException)
        {
            store.PendingDone(p.Id, null, e is OperationCanceledException ? "Das Lesen hat zu lange gedauert." : e.Message);
        }
        catch (Exception e)
        {
            log.LogWarning(e, "Beleg {Id} ließ sich nicht lesen", p.Id);
            store.PendingDone(p.Id, null, "Der Beleg ließ sich nicht lesen.");
        }
    }
}
