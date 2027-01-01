using System.Globalization;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Search;

namespace DmOffice.Dms;

/// <summary>API vom DMS unter /api/dms (Web und App). Aus, wenn die Kennung „dms“ nicht freigeschaltet ist (Features).</summary>
public static class DmsApi
{
    /// <summary>Seitenbilder, Seitenzahl, Text im Rahmen: höchstens so viele PDFs zugleich (Poppler als eigener Prozess).</summary>
    private static readonly SemaphoreSlim PageGate = new(2);

    private static IResult TileResult(HttpContext http, DmsStore store, byte[] jpeg)
    {
        http.Response.Headers.CacheControl = store.Tresor ? "no-store" : "private, max-age=600";
        return Results.File(jpeg, "image/jpeg");
    }

    public record EntryBody(string? Kind, string? Name, string? Parent, string? Color, string? Match, string? MatchText, bool? CaseSensitive);
    public record DocBody(string? Title, string? DocDate, string? Correspondent, string? Doctype, List<string>? Tags, List<string>? AddTags,
        List<string>? RemoveTags, bool? Confirm, string? Role = null, string? Amount = null, string? DocPeriod = null,
        /// <summary>Kennung der Änderung (vom Web, je Aktion): eine Massenänderung lässt sich darüber als Ganzes zurücknehmen (dmshistory)</summary>
        string? ChangeId = null,
        /// <summary>Eigene Felder (dmsfields): Kennung → Wert, leer entfernt</summary>
        Dictionary<string, string?>? Fields = null);
    public record UndoBody(string Change);
    /// <summary>Zusammenführen (dmsmerge): Quellen gehen im Ziel auf; DryRun nur zählen</summary>
    public record MergeBody(string? Target, List<string>? Sources, bool? DryRun);
    public record FixedBody(bool Fixed);
    public record AiRunBody(string Kind, string Field, string? Entry, string? Mode);
    public record AiEditBody(string? Entry, string? NewName, string? Parent);
    public record AiApplyBody(List<long> Ids, bool Refile);
    public record BatchBody(List<long> Ids, DocBody Change);
    public record IdsBody(List<long> Ids);
    // [feature:dmsdownload]
    /// <param name="Original">Das Original statt der abgelegten Datei.</param>
    /// <param name="Outside">Dokument aus dem Tresor: Die Person hat den Ordner außerhalb des Tresors selbst gewählt.</param>
    public record SaveDocBody(string? Dir, bool Original = false, bool Outside = false);
    // [/feature:dmsdownload]
    /// <summary>Nach Vorgabe ablegen; Profile: dieses Ablageprofil gilt danach für die Dokumente (Ordner und Dateiname).</summary>
    public record RefileBody(List<long> Ids, string? Profile);
    public record RoleNameBody(string? At);
    public record ImportFilesBody(List<string> Paths, string? Profile, bool? Move);
    public record MoveAreaBody(List<long> Ids, string To, string? Profile);
    public record PauseBody(bool Paused);
    public record PaperlessBody(string? Mount, string? Folder, List<string>? Skip, double? Share, string? Profile);

    public static void Map(WebApplication app)
    {
        DmsHost.Current = new DmsHost(app.Services.GetRequiredService<ServerConfig>());
        // Dokumente führen ihren Text selbst: die Inhaltssuche der Dateiablage liest sie nicht doppelt, findet sie aber über das DMS
        TextIndex.SkipFile = (space, path) => Features.On(Features.Dms) && Dms.IsDocPath(space.Db, path);
        TextIndex.ExtraFileHits = (space, query, under, limit) => Features.On(Features.Dms) ? Search(space, query, under, limit) : [];
        // Endgültig gelöscht heißt auch im DMS sofort weg; das stündliche Aufräumen bleibt als Netz
        FileStore.TrashPurged = db => DmsImport.ForgetGone(db);
        // Fixierte Dokumente: Die Sperre sitzt in der Dateiablage, damit sie für Web, App, WebDAV, Office und alle anderen Wege gilt
        FileStore.HasFixed = Dms.HasFixed;
        // Zielordner der Ablageprofile unter Dateien ausblenden (Schalter je Profil); nur gespeicherte Profile - kein Anlegen beim Ansehen
        FilesApi.DmsFileIds = space =>
        {
            if (!Features.On(Features.Dms) || !Features.On(Features.DmsMark)) return null;
            Dms.Ensure(space.Db);
            return space.Db.Query("SELECT fileid FROM dms_docs WHERE fileid IS NOT NULL", r => r.GetInt64(0)).ToHashSet();
        };
        // [feature:dmsinternal]
        // Geschützte Ablage (dmsinternal): Bereiche „[DMS] Profilname“; der alte Schalter zum Ausblenden entfällt dann
        Dav.DmsAreas.Profiles = DmsInternal.Areas;
        FilesApi.HiddenFolders["dms"] = space => Features.On(Features.Dms) && Features.On(Features.DmsHide) && !Dav.DmsAreas.On
        // [feature:dmsinternal:else]
        // FilesApi.HiddenFolders["dms"] = space => Features.On(Features.Dms) && Features.On(Features.DmsHide)
        // [/feature:dmsinternal]
            ? space.Db.GetJson<List<DmsProfile>>(DmsFiling.Key).Where(p => p.Target == "files" && p.HideInFiles && p.Folder.Length > 0)
                .Select(p => FileStore.Normalize(p.Folder)).ToList()
            : [];

        var api = app.MapGroup("/api/dms").RequireAuthorization();
        DmsHost Host() => DmsHost.Current!;
        // Bereich der Anfrage: area=tresor → Tresor (nur offen auf diesem Gerät, sonst 423), sonst der offene Bereich
        DmsStore Store(HttpContext http, string? area)
        {
            if (area != "tresor")
            {
                DmsStore fs = http.Space().Db;
                DmsInternal.Ensure(http.Space(), Host(), fs); // [feature:dmsinternal]
                return fs;
            }
            var store = DmsStore.ForTresor(http.Space().Db, Core.Tresor.Db(http));
            DmsInternal.Ensure(http.Space(), Host(), store); // [feature:dmsinternal]
            // Bei geschlossenem Tresor zusammengeführte Einträge (dmsmerge): jetzt nachholen
            if (Features.On(Features.DmsMerge))
                foreach (var d in DmsMerge.CatchUp(store))
                    try { DmsImport.Refile(http.Space(), Host(), d, false, store); } catch (Exception e) when (e is not OutOfMemoryException) { /* beim nächsten Ändern */ }
            return store;
        }
        // Dokumente, die bei geschlossenem Tresor abgelegt wurden, übernimmt der Tresor beim Öffnen
        var spaces = app.Services.GetRequiredService<Spaces>();
        DmsImport.SpaceOf = id => spaces.Get(id);
        Core.Tresor.Absorbers["dms"] = DmsImport.Absorb;

        // Stand: Texterkennung, PDF/A, KI, Posteingang
        // Abzeichen in der linken Leiste: Summe der Inboxen (Dateiablage, Tresor nur offen auf diesem Gerät, dazu was vor dem Tresor wartet); legt nichts an
        // Rolle im Dateinamen (Kennung dmsrolename): aus, vorn oder hinten - benennt alle Rollendokumente um; den Tresor beim nächsten Öffnen
        api.MapGet("/rolename", (HttpContext http) => Features.On(Features.DmsRoleName)
            ? Results.Ok(new { at = DmsImport.Settings(http.Space().Db).RoleInName }) : Results.NotFound());
        api.MapPut("/rolename", (RoleNameBody b, HttpContext http) =>
        {
            if (!Features.On(Features.DmsRoleName)) return Results.NotFound();
            if (b.At is not ("off" or "start" or "end")) return Results.BadRequest(new { error = "Unbekannte Einstellung." });
            var space = http.Space();
            var s = DmsImport.Settings(space.Db);
            s.RoleInName = b.At;
            var tresorOpen = Core.Tresor.IsOpen(http, touch: false) && Core.Tresor.DbOf(space.User.Id) is not null
            ;
            s.RoleSyncTresor = Core.Tresor.Exists(space.User.Id) && !tresorOpen;
            DmsImport.SaveSettings(space.Db, s);
            var n = DmsImport.SyncRoleTags(space, Host(), space.Db);
            if (tresorOpen && Core.Tresor.DbOf(space.User.Id) is { } tdb) n += DmsImport.SyncRoleTags(space, Host(), DmsStore.ForTresor(space.Db, tdb));
            return Results.Ok(new { at = s.RoleInName, renamed = n, tresorLater = s.RoleSyncTresor });
        });

        api.MapGet("/inbox-count", (HttpContext http) =>
        {
            var space = http.Space();
            // Rolle im Dateinamen: im Tresor nachholen, sobald er offen ist
            if (Features.On(Features.DmsRoleName) && DmsImport.Settings(space.Db) is { RoleSyncTresor: true } rs
                && Core.Tresor.IsOpen(http, touch: false) && Core.Tresor.DbOf(space.User.Id) is { } rtdb)
            {
                rs.RoleSyncTresor = false;
                DmsImport.SaveSettings(space.Db, rs);
                try { DmsImport.SyncRoleTags(space, Host(), DmsStore.ForTresor(space.Db, rtdb)); } catch (Exception e) when (e is not OutOfMemoryException) { rs.RoleSyncTresor = true; DmsImport.SaveSettings(space.Db, rs); }
            }
            static bool Used(DmsStore s) => s.Scalar("SELECT 1 FROM sqlite_master WHERE name = 'dms_docs'") != null;
            DmsStore files = space.Db;
            var n = Used(files) ? Dms.InboxCount(files) : 0;
            DmsInternal.Ensure(space, Host(), files); // [feature:dmsinternal]
            if (Core.Tresor.IsOpen(http, touch: false) && Core.Tresor.DbOf(space.User.Id) is { } tdb && DmsStore.ForTresor(space.Db, tdb) is var t)
            {
                // [feature:dmsinternal]
                DmsInternal.Ensure(space, Host(), t);
                // [/feature:dmsinternal]
                if (Used(t)) n += Dms.InboxCount(t);
            }
            // Vor dem geschlossenen Tresor Wartendes zählt mit (es landet nach dem Öffnen in der Tresor-Inbox)
            if (Core.Tresor.Exists(space.User.Id)) n += Core.Tresor.Pending(space.User.Id, "dms");
            return new { count = n };
        });

        // Wer eine Rolle gerade innehat (Hinweis „Ersetzt das bisherige Dokument …“ beim Zuordnen); im geschlossenen Tresor nur, dass es dort liegt
        api.MapGet("/roles/holder", (string role, HttpContext http) =>
        {
            var space = http.Space();
            if (!Dms.Roles(space.Db).TryGetValue(role, out var h)) return Results.Ok(new { holder = (object?)null });
            DmsStore? store = !h.Tresor ? space.Db
                : Core.Tresor.IsOpen(http, touch: false) && Core.Tresor.DbOf(space.User.Id) is { } tdb ? DmsStore.ForTresor(space.Db, tdb) : null;
            if (store == null) return Results.Ok(new { holder = (object?)new { id = h.Doc, tresor = true, title = (string?)null, docDate = (string?)null } });
            var d = Dms.ByIds(store, [h.Doc]).FirstOrDefault();
            // Im Papierkorb: wird nicht ersetzt, die Rolle ist gerade frei
            return Results.Ok(new { holder = d == null || d.Trashed ? null : (object?)new { id = d.Id, tresor = h.Tresor, title = d.Title, docDate = d.DocDate ?? d.Imported.ToString("yyyy-MM-dd") } });
        });

        // Alle Rollen mit ihrem Dokument (Spalte „Dokument“ der Rollenliste); im geschlossenen Tresor ohne Titel
        api.MapGet("/roles/holders", (HttpContext http) =>
        {
            var space = http.Space();
            var roles = Dms.Roles(space.Db);
            DmsStore? tresor = roles.Values.Any(h => h.Tresor) && Core.Tresor.IsOpen(http, touch: false) && Core.Tresor.DbOf(space.User.Id) is { } tdb
                ? DmsStore.ForTresor(space.Db, tdb) : null;
            var mine = Dms.ByIds(space.Db, roles.Values.Where(h => !h.Tresor).Select(h => h.Doc).ToList()).ToDictionary(d => d.Id);
            var vault = tresor == null ? new Dictionary<long, DmsDoc>() : Dms.ByIds(tresor, roles.Values.Where(h => h.Tresor).Select(h => h.Doc).ToList()).ToDictionary(d => d.Id);
            var list = new List<object>();
            foreach (var (role, h) in roles)
            {
                var d = (h.Tresor ? vault : mine).GetValueOrDefault(h.Doc);
                if (d is { Trashed: true }) continue;
                if (d == null && !(h.Tresor && tresor == null)) continue;
                list.Add(new { role, id = h.Doc, tresor = h.Tresor, title = d?.Title });
            }
            return list;
        });

        api.MapGet("/state", (HttpContext http) =>
        {
            var space = http.Space();
            Dms.Ensure(space.Db);
            var host = Host();
            var settings = DmsImport.Settings(space.Db);
            return new
            {
                paused = settings.Paused,
                ocr = host.OcrAvailable,
                ocrReason = Ocr.Current.Reason,
                pdfa = host.PdfAAvailable,
                aiAllowed = host.Allowed(space),
                aiService = host.Allowed(space) ? host.Service : null,
                ai = settings.Ai,
                inbox = Dms.InboxCount(space.Db),
                all = Dms.Docs(space.Db, new Dms.Filter(), 0, 1).Total,
                fixedCount = Dms.Docs(space.Db, new Dms.Filter(Fixed: true), 0, 1).Total,
                queued = Dms.QueuedCount(space.Db),
                // Tresor: eingerichtet, offen auf diesem Gerät, Posteingang darin, noch nicht übernommene Ablagen
                tresor = Core.Tresor.Exists(space.User.Id),
                tresorOpen = Core.Tresor.IsOpen(http, touch: false),
                tresorInbox = Core.Tresor.IsOpen(http, touch: false) && Core.Tresor.DbOf(space.User.Id) is { } tdb ? Dms.InboxCount(DmsStore.ForTresor(space.Db, tdb)) : 0,
                tresorQueued = Core.Tresor.IsOpen(http, touch: false) && Core.Tresor.DbOf(space.User.Id) is { } tdb2
                    ? Dms.QueuedCount(DmsStore.ForTresor(space.Db, tdb2)) : 0,
                tresorAll = Core.Tresor.IsOpen(http, touch: false) && Core.Tresor.DbOf(space.User.Id) is { } tdb3
                    ? Dms.Docs(DmsStore.ForTresor(space.Db, tdb3), new Dms.Filter(), 0, 1).Total : 0,
                tresorFixed = Core.Tresor.IsOpen(http, touch: false) && Core.Tresor.DbOf(space.User.Id) is { } tdb4
                    ? Dms.Docs(DmsStore.ForTresor(space.Db, tdb4), new Dms.Filter(Fixed: true), 0, 1).Total : 0,
                // Bei geschlossenem Tresor abgelegt (Ablageprofil mit Ziel Tresor): wartet, bis er geöffnet wird
                tresorWaiting = Core.Tresor.Exists(space.User.Id) ? Core.Tresor.Pending(space.User.Id, "dms") : 0,
                // [feature:dmsinternal]
                // Einmalige Umstellung auf die geschützte Ablage: Fortschritt und danach ein Hinweis
                internalProgress = DmsInternal.Progress(space.User.Id) is { } run ? new { done = run.Done, total = run.Total } : null,
                internalNotice = DmsInternal.Notice(space),
                // Geschützte Bereiche: interner Ordner → Name, wie ihn der Benutzer sieht („[DMS] Profilname“)
                internalAreas = Dav.DmsAreas.On ? Dav.DmsAreas.Of(space, "files").Select(a => new { dir = a.Dir, name = a.Name, tresor = false })
                    .Concat(Dav.DmsAreas.Of(space, "tresor").Select(a => new { dir = a.Dir, name = a.Name, tresor = true })).ToArray() : null,
                // [/feature:dmsinternal]
            };
        });
        // [feature:dmsinternal]
        api.MapPost("/internal/seen", (HttpContext http) => { DmsInternal.Seen(http.Space()); return Results.Ok(); });
        // [/feature:dmsinternal]

        api.MapPut("/settings", (DmsSettings body, HttpContext http) =>
        {
            // Anhalten gehört zur Warteschlange (eigener Aufruf), nicht zu den Einstellungen
            var before = DmsImport.Settings(http.Space().Db);
            body.Paused = before.Paused;
            // Rolle im Dateinamen hat einen eigenen Aufruf (benennt um)
            body.RoleInName = before.RoleInName;
            body.RoleSyncTresor = before.RoleSyncTresor;
            body.FormerRoles = before.FormerRoles;
            DmsImport.SaveSettings(http.Space().Db, body);
            return Results.Ok(body);
        });

        // Warteschlange anhalten bzw. fortsetzen
        api.MapPost("/queue/pause", (PauseBody b, HttpContext http) =>
        {
            var db = http.Space().Db;
            var s = DmsImport.Settings(db);
            s.Paused = b.Paused;
            DmsImport.SaveSettings(db, s);
            if (!b.Paused) DmsJob.Kick();
            return new { paused = s.Paused };
        });

        // ---------------- Listen ----------------

        api.MapGet("/lists", (HttpContext http) => Dms.EntriesWithCounts(http.Space().Db));

        // Eigene Felder (dmsfields): für das ganze DMS, Werte am Dokument
        api.MapGet("/fields", (HttpContext http) => Features.On(Features.DmsFields) ? Results.Ok(DmsFields.All(http.Space().Db)) : Results.NotFound());
        api.MapPost("/fields", (DmsFields.Input b, HttpContext http) => Features.On(Features.DmsFields) ? Results.Ok(DmsFields.Save(http.Space().Db, null, b)) : Results.NotFound());
        api.MapPut("/fields/{id}", (string id, DmsFields.Input b, HttpContext http) => Features.On(Features.DmsFields) ? Results.Ok(DmsFields.Save(http.Space().Db, id, b)) : Results.NotFound());
        api.MapDelete("/fields/{id}", (string id, HttpContext http) => { if (Features.On(Features.DmsFields)) DmsFields.Delete(http.Space().Db, id); return Results.NoContent(); });
        api.MapPut("/fields-order", (List<string> ids, HttpContext http) => { if (Features.On(Features.DmsFields)) DmsFields.Order(http.Space().Db, ids); return Results.NoContent(); });

        api.MapPost("/lists", (EntryBody b, HttpContext http) =>
        {
            var e = Dms.Create(http.Space().Db, b.Kind ?? "", b.Name, string.IsNullOrEmpty(b.Parent) ? null : b.Parent, b.Color, b.Match, b.MatchText, b.CaseSensitive ?? false);
            Reassess(http.Space());
            return e;
        });

        api.MapPut("/lists/{id}", (string id, EntryBody b, HttpContext http) =>
        {
            DmsEntry e;
            var old = Dms.Entries(http.Space().Db).FirstOrDefault(x => x.Id == id);
            try { e = Dms.Update(http.Space().Db, id, b.Name, b.Parent, b.Color, b.Match, b.MatchText, b.CaseSensitive); }
            // Name vergeben: mit dmsmerge bietet das Web „Zusammenführen“ an
            catch (DmsNameTakenException x) when (Features.On(Features.DmsMerge)) { return Results.Conflict(new { error = x.Message, existing = x.Existing }); }
            // [feature:dmsrolename]
            // Rolle umbenannt: „[alter Name]“ in den Dateinamen durch den neuen ersetzen
            if (Features.On(Features.DmsRoleName) && old is { Kind: Dms.Role } && old.Name != e.Name)
                try { DmsImport.RolesRenamed(http.Space(), Host(), [old.Name], Core.Tresor.IsOpen(http, touch: false) && Core.Tresor.DbOf(http.Space().User.Id) is { } rtdb2 ? DmsStore.ForTresor(http.Space().Db, rtdb2) : null); } catch (Exception x) when (x is not OutOfMemoryException) { /* beim nächsten Ändern */ }
            // [/feature:dmsrolename]
            Reassess(http.Space());
            return Results.Ok(e);
        });

        // Zusammenführen (dmsmerge): Dokumente, Gelerntes und Vorgaben der Quellen gehen auf das Ziel über, die Quellen werden gelöscht
        api.MapPost("/lists/merge", (MergeBody b, HttpContext http) =>
        {
            if (!Features.On(Features.DmsMerge)) return Results.NotFound();
            var space = http.Space();
            var plan = DmsMerge.Check(space.Db, b.Target, b.Sources);
            var sources = plan.Sources.Select(s => s.Id).ToList();
            var tresorExists = Core.Tresor.Exists(space.User.Id);
            var tdb = tresorExists && Core.Tresor.IsOpen(http, touch: false) ? Core.Tresor.DbOf(space.User.Id) : null;
            if (b.DryRun == true)
                return Results.Ok(new DmsMerge.Result(DmsMerge.Affected(space.Db, sources).Count,
                    tdb == null ? null : DmsMerge.Affected(DmsStore.ForTresor(space.Db, tdb), sources).Count, tresorExists && tdb == null, ""));
            var change = "merge-" + Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(8)).ToLowerInvariant();
            var (result, refile) = DmsMerge.Run(space.Db, tdb, tresorExists, plan, change);
            // [feature:dmsrolename]
            if (Features.On(Features.DmsRoleName) && plan.Target.Kind == Dms.Role)
                DmsImport.RolesRenamed(space, Host(), plan.Sources.Where(s => s.Name != plan.Target.Name).Select(s => s.Name), tdb == null ? null : DmsStore.ForTresor(space.Db, tdb));
            // [/feature:dmsrolename]
            foreach (var (store, docs) in refile)
                foreach (var d in docs)
                    try
                    {
                        DmsImport.Refile(space, Host(), d, false, store);
                        if (Features.On(Features.DmsRoleName)) DmsImport.SyncRoleTag(space, Host(), d, store);
                    }
                    catch (Exception e) when (e is not OutOfMemoryException) { /* beim nächsten Ändern */ }
            Reassess(space);
            return Results.Ok(result);
        });

        // Für die Rückfrage vor dem Löschen: wie viele Dokumente den Eintrag selbst tragen
        api.MapGet("/lists/{id}/usage", (string id, HttpContext http) => new { docs = Dms.DocsWith(http.Space().Db, id) });

        api.MapDelete("/lists/{id}", (string id, HttpContext http) =>
        {
            var space = http.Space();
            DmsImport.Each(Dms.Delete(space.Db, id), d => DmsImport.Refile(space, Host(), d));
            return Results.NoContent();
        });

        api.MapPost("/lists/suggestion", (string? lang, HttpContext http) => new { created = Dms.CreateSuggestion(http.Space().Db, lang) });

        // ---------------- Dokumente ----------------

        api.MapGet("/docs", (HttpContext http, string? q, string? correspondent, string? doctype, string? tags, string? docFrom, string? docTo,
            string? importedFrom, string? importedTo, bool? inbox, string? profile, string? mime, bool? noCorrespondent, bool? noDoctype, bool? noTags,
            bool? paperlessDiffers, bool? queued, string? sort, bool? desc, string? area, int? offset, int? limit, string? role, bool? noRole, bool? @fixed, bool? misplaced, string? exact) =>
        {
            var space = http.Space();
            var store = Store(http, area);
            long? Day(string? d, bool end) => d != null && DateOnly.TryParseExact(d, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var x)
                ? new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(x.ToDateTime(end ? new TimeOnly(23, 59, 59) : TimeOnly.MinValue), space.Zone)).ToUnixTimeSeconds() : null;
            var filter = new Dms.Filter(q, correspondent, doctype, tags?.Split(',', StringSplitOptions.RemoveEmptyEntries).ToList(), docFrom, docTo,
                Day(importedFrom, false), Day(importedTo, true), inbox, profile, mime, noCorrespondent, noDoctype, noTags, paperlessDiffers, queued, sort, desc ?? false, role, noRole, @fixed, exact?.Split(',', StringSplitOptions.RemoveEmptyEntries).ToList());
            // Nur die, deren Ablage nicht zur Vorgabe passt (dmsplace): erst alle passenden holen, dann prüfen und blättern
            if (misplaced == true && Features.On(Features.DmsPlace))
            {
                var wrong = Dms.Docs(store, filter with { Inbox = false }, 0, 5000).Items.Where(d => DmsImport.Misplaced(space, store, d) != null).ToList();
                return new { items = wrong.Skip(Math.Max(0, offset ?? 0)).Take(Math.Clamp(limit ?? 100, 1, 500)).ToList(), total = wrong.Count };
            }
            var (items, total) = Dms.Docs(store, filter, Math.Max(0, offset ?? 0), Math.Clamp(limit ?? 100, 1, 500));
            return new { items, total };
        });

        api.MapGet("/docs/{id:long}", (long id, string? area, HttpContext http) => Dms.Get(Store(http, area), id));

        // KI-Prüfung (dmsaicheck): Läufe starten und abbrechen, Vorschläge ansehen, ändern, übernehmen (auf Wunsch mit Ablegen), verwerfen
        api.MapPost("/ai/runs", (AiRunBody b, HttpContext http) =>
        {
            if (!Features.On(Features.DmsAiCheck)) return Results.NotFound();
            return Results.Ok(new { id = DmsAiCheck.Start(http.Space(), Host(), b.Kind, b.Field, b.Entry, b.Mode ?? DmsAiCheck.Existing) });
        });
        api.MapGet("/ai/runs", (HttpContext http) => Features.On(Features.DmsAiCheck) ? Results.Ok(DmsAiCheck.Runs(http.Space().Db)) : Results.NotFound());
        api.MapPost("/ai/runs/{id:long}/cancel", (long id, HttpContext http) => { DmsAiCheck.Cancel(http.Space(), id); return Results.NoContent(); });
        api.MapGet("/ai/suggestions", (long? run, HttpContext http) =>
        {
            if (!Features.On(Features.DmsAiCheck)) return Results.NotFound();
            var db = http.Space().Db;
            var list = DmsAiCheck.Open(db, run);
            var docs = Dms.ByIds(db, list.Select(s => s.Doc).Distinct().ToList()).ToDictionary(d => d.Id);
            return Results.Ok(list.Where(s => docs.ContainsKey(s.Doc)).Select(s => new { suggestion = s, doc = docs[s.Doc] }));
        });
        api.MapPut("/ai/suggestions/{id:long}", (long id, AiEditBody b, HttpContext http) => { DmsAiCheck.Edit(http.Space().Db, id, b.Entry, b.NewName, b.Parent); return Results.NoContent(); });
        api.MapPost("/ai/suggestions/apply", (AiApplyBody b, HttpContext http) =>
        {
            var space = http.Space();
            var changed = DmsAiCheck.Apply(space, b.Ids, b.Refile, d => DmsImport.Refile(space, Host(), d, force: true));
            return Results.Ok(new { changed = changed.Count });
        });
        DmsReclass.Map(api, Store); // [feature:dmsreclass]
        api.MapPost("/ai/suggestions/drop", (IdsBody b, HttpContext http) => Results.Ok(new { dropped = DmsAiCheck.Drop(http.Space().Db, b.Ids) }));

        // Ablage passt nicht zur Vorgabe (dmsplace): je Dokument der Pfad, wohin es gehört - für die gezeigten (ids) oder alle Bestätigten
        api.MapGet("/docs/misplaced", (string? ids, string? area, HttpContext http) =>
        {
            if (!Features.On(Features.DmsPlace)) return Results.NotFound();
            var space = http.Space();
            var store = Store(http, area);
            var docs = ids != null
                ? Dms.ByIds(store, ids.Split(',').Select(x => long.TryParse(x, out var n) ? n : 0).Where(n => n > 0).Take(500).ToList())
                : Dms.Docs(store, new Dms.Filter(Inbox: false), 0, 5000).Items;
            var result = new Dictionary<long, string>();
            foreach (var d in docs)
                if (DmsImport.Misplaced(space, store, d) is { } wanted) result[d.Id] = wanted;
            return Results.Ok(result);
        });

        // Plausible Daten aus dem Text zur Auswahl (nicht nach dem Importtag)
        api.MapGet("/docs/{id:long}/dates", (long id, string? area, HttpContext http) =>
        {
            var store = Store(http, area);
            var doc = Dms.Get(store, id);
            var imported = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(doc.Imported, DateTimeKind.Utc), http.Space().Zone));
            return DmsAssign.FindDates(Dms.Text(store, id) ?? "", imported).Take(20)
                .Select(c => new { date = c.Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), count = c.Count, context = c.Context, labeled = c.Labeled });
        });

        api.MapGet("/docs/{id:long}/text", (long id, string? area, HttpContext http) => new { text = Dms.Text(Store(http, area), id) ?? "" });

        api.MapPut("/docs/{id:long}", (long id, string? area, DocBody b, HttpContext http) =>
        {
            var store = Store(http, area);
            Change(http.Space(), [id], b, store);
            return Dms.Get(store, id);
        });

        // Versionen der Angaben (dmshistory): auflisten, eine wiederherstellen, eine Massenänderung zurücknehmen
        api.MapGet("/docs/{id:long}/history", (long id, string? area, HttpContext http) =>
        {
            if (!Features.On(Features.DmsHistory)) return Results.NotFound();
            return Results.Ok(DmsHistory.List(Store(http, area), id));
        });
        api.MapPost("/docs/{id:long}/history/{version:long}/restore", (long id, long version, string? area, HttpContext http) =>
        {
            if (!Features.On(Features.DmsHistory)) return Results.NotFound();
            var store = Store(http, area);
            if (DmsHistory.Get(store, id, version) is not { } v) return Results.NotFound(new { error = "Version nicht gefunden." });
            // Zusammengeführte Einträge, auf die die Version verweist, entstehen wieder (dmsmerge)
            if (Features.On(Features.DmsMerge)) DmsMerge.Revive(http.Space().Db, v.Before);
            Change(http.Space(), [id], ToBody(v.Before), store);
            return Results.Ok(Dms.Get(store, id));
        });
        api.MapPost("/history/undo", (UndoBody b, string? area, HttpContext http) =>
        {
            if (!Features.On(Features.DmsHistory)) return Results.NotFound();
            var store = Store(http, area);
            int restored = 0, skipped = 0;
            foreach (var (doc, before, after) in DmsHistory.OfChange(store, b.Change))
            {
                // Seitdem noch einmal geändert: diesen Stand nicht überschreiben
                var now = Dms.ByIds(store, [doc]).FirstOrDefault();
                if (now == null || !DmsHistory.Same(DmsHistory.Of(now), after)) { skipped++; continue; }
                if (Features.On(Features.DmsMerge)) DmsMerge.Revive(http.Space().Db, before);
                Change(http.Space(), [doc], ToBody(before), store);
                restored++;
            }
            return Results.Ok(new { restored, skipped });
        });

        api.MapPost("/docs/batch", (BatchBody b, string? area, HttpContext http) =>
        {
            var store = Store(http, area);
            Change(http.Space(), b.Ids, b.Change, store);
            return Results.Ok(Dms.ByIds(store, b.Ids));
        });

        // Vorschlag der KI für einen neuen Korrespondenten übernehmen
        api.MapPost("/docs/{id:long}/adopt-correspondent", (long id, HttpContext http) =>
        {
            var space = http.Space();
            var doc = Dms.Get(space.Db, id);
            if (doc.AiSuggestion is not { Length: > 0 } name) throw new ArgumentException("Kein Vorschlag vorhanden.");
            var existing = Dms.FindByName(Dms.Entries(space.Db, Dms.Correspondent), Dms.Correspondent, name)
                ?? Dms.Create(space.Db, Dms.Correspondent, name, null, null, Dms.Auto, null, false);
            space.Db.Exec("UPDATE dms_docs SET ai_suggestion = NULL WHERE id = $d", ("$d", id));
            // Zuordnen; Change ordnet danach die übrigen Dokumente neu ein (dieselbe Empfehlung an anderen Dokumenten)
            Change(space, [id], new DocBody(null, null, existing.Id, null, null, null, null, null));
            return Dms.Get(space.Db, id);
        });

        // Nach Vorgabe ablegen (auch „von Hand abgelegte“); nur Bestätigte - Unbestätigte legt „Bestätigen“ nach dem Ordnermuster ab
        api.MapPost("/docs/refile", (RefileBody b, string? area, HttpContext http) =>
        {
            var space = http.Space();
            var store = Store(http, area);
            // Gewähltes Ablageprofil (dmsrework): nur eines, das zum Ort des Dokuments passt - Tresor, Dateiablage oder derselbe externe Ordner
            var profile = Features.On(Features.DmsRework) && !string.IsNullOrEmpty(b.Profile)
                ? DmsFiling.Find(space, b.Profile) ?? throw new ArgumentException("Dieses Ablageprofil gibt es nicht.") : null;
            var docs = Dms.ByIds(store, b.Ids).Where(d => !d.Inbox).ToDictionary(d => d.Id);
            DmsImport.Each(docs.Keys, id =>
            {
                var d = docs[id];
                if (profile != null)
                {
                    var fits = store.Tresor ? profile.Target == "tresor" : d.Mount != null ? profile.Target == "external" && profile.Mount == d.Mount : profile.Target == "files";
                    if (!fits) throw new ArgumentException($"Das Ablageprofil „{profile.Name}“ passt nicht zum Ort von „{d.Title}“.");
                    store.Exec("UPDATE dms_docs SET profile = $p WHERE id = $d", ("$p", profile.Id), ("$d", d.Id));
                }
                try { DmsImport.Refile(space, Host(), d.Id, force: true, store); }
                // Darf es nicht dorthin (Notfallsitzung): Auch das Profil bleibt, sonst käme es beim nächsten Ändern doch an diesen Ort
                catch (UnauthorizedAccessException) when (profile != null) { store.Exec("UPDATE dms_docs SET profile = $p WHERE id = $d", ("$p", d.Profile), ("$d", d.Id)); throw; }
            });
            return Results.Ok(Dms.ByIds(store, b.Ids));
        });

        // Zurück in die Inbox (dmsrework): unbestätigt, die Datei in den Inbox-Ordner - zum Überarbeiten
        api.MapPost("/docs/to-inbox", (IdsBody b, string? area, HttpContext http) =>
        {
            if (!Features.On(Features.DmsRework)) return Results.NotFound();
            var space = http.Space();
            var store = Store(http, area);
            var ids = Dms.Apply(store, b.Ids, new Dms.Change(Confirm: false));
            DmsImport.Each(ids, id => DmsImport.Refile(space, Host(), id, force: true, store));
            return Results.Ok(Dms.ByIds(store, b.Ids));
        });

        // Zwischen offenem Bereich und Tresor verschieben (Tresor offen auf diesem Gerät): Angaben, Text und Original kommen mit
        api.MapPost("/docs/move-area", async (MoveAreaBody b, HttpContext http, CancellationToken ct) =>
        {
            var space = http.Space();
            var tresor = DmsStore.ForTresor(space.Db, Core.Tresor.Db(http));
            var (from, to) = b.To == "tresor" ? ((DmsStore)space.Db, tresor) : (tresor, (DmsStore)space.Db);
            int moved = 0, notPlaced = 0, already = 0, merged = 0;
            var failed = new List<object>();
            foreach (var id in b.Ids)
            {
                // Ein Dokument mit Fehler hält die übrigen nicht auf; es bleibt, wo es war. Scheitert erst das Löschen dort, liegt es in beiden
                // Bereichen (both), und der nächste Versuch führt es zusammen
                try
                {
                    switch (await DmsImport.MoveAreaAsync(space, Host(), from, to, id, b.Profile, ct))
                    {
                        case DmsImport.Moved.Done: moved++; break;
                        case DmsImport.Moved.NotPlaced: notPlaced++; break;
                        case DmsImport.Moved.Merged: merged++; break;
                        default: already++; break;
                    }
                }
                catch (Exception e) when (e is IOException or KeyNotFoundException or InvalidOperationException or UnauthorizedAccessException
                    or System.Security.Cryptography.CryptographicException or HttpRequestException or Microsoft.Data.Sqlite.SqliteException
                    or QuotaExceededException or DavConflictException or DavForbiddenException)
                {
                    var title = Dms.ByIds(from, [id]).FirstOrDefault()?.Title ?? "#" + id;
                    SystemLog.Add(Microsoft.Extensions.Logging.LogLevel.Warning, "DMS", $"Verschieben {(b.To == "tresor" ? "in den Tresor" : "aus dem Tresor")}, Dokument {id}: {e.GetType().Name}: {e.Message}");
                    failed.Add(new { id, title, error = e is IOException && (e.Message.Contains('/') || e.Message.Contains('\\')) || e is Microsoft.Data.Sqlite.SqliteException ? "Speicher- oder Verbindungsfehler." : e.Message, both = e is DmsStillThereException });
                }
            }
            // Was nicht verschoben wurde, mit Grund - sonst stand da nur „0 Dokumente verschoben“
            return new { moved, notPlaced, already, merged, failed };
        });

        // Löschen: Datei in den Papierkorb (dort bleibt das Dokument samt Angaben wiederherstellbar)
        api.MapPost("/docs/delete", async (IdsBody b, string? area, HttpContext http, CancellationToken ct) =>
        {
            var space = http.Space();
            var store = Store(http, area);
            // Vor dem ersten Löschen prüfen: Sonst wäre von einer Auswahl nur ein Teil gelöscht
            if (Dms.ByIds(store, b.Ids).Any(d => d.Fixed)) throw new DavForbiddenException("Fixierte Dokumente lassen sich nicht löschen. Bitte zuerst die Fixierung aufheben.");
            // Für „Rückgängig“ (Kennung undoall): die Einträge im Papierkorb der Dateiablage
            var trash = new List<long>();
            foreach (var d in Dms.ByIds(store, b.Ids))
            {
                // Noch nicht abgelegt (wartend oder mit Fehler): es gibt nur Original und Eintrag
                if (d.FileId == 0 && d.Mount == null) { DmsImport.ForgetUnplaced(store, d.Id); continue; }
                var path = !store.Tresor && d.Mount == null && d.FileId != 0 ? FileStore.ById(space.Db, d.FileId)?.Path : null;
                // Im Tresor und im externen Ordner gibt es keinen Papierkorb: Angaben gleich mit weg
                if (await DmsImport.RemoveFileAsync(space, Host(), store, d, purge: false, ct))
                    DmsImport.Forget(store, d.Id, store.Scalar("SELECT original_blob FROM dms_docs WHERE id = $d", ("$d", d.Id)) as string);
                else if (path != null && FileStore.TrashIdOf(space.Db, path) is long id) trash.Add(id);
            }
            return Features.On(Features.UndoAll) ? Results.Ok(new { trash }) : Results.NoContent();
        });

        // Fixieren oder die Fixierung bewusst aufheben
        api.MapPost("/docs/{id:long}/fixed", (long id, string? area, FixedBody b, HttpContext http) =>
        {
            var store = Store(http, area);
            Dms.SetFixed(store, id, b.Fixed);
            return Dms.Get(store, id);
        });

        // Erneut verarbeiten (nach einem Fehler)
        api.MapPost("/docs/{id:long}/retry", (long id, string? area, HttpContext http) =>
        {
            var db = Store(http, area);
            if (!DmsImport.Retry(db, id))
                throw new ArgumentException("Dieses Dokument lässt sich nicht erneut verarbeiten.");
            DmsJob.Kick();
            return Results.NoContent();
        });

        api.MapGet("/docs/{id:long}/original", (long id, string? area, HttpContext http) =>
        {
            var s = DmsImport.OpenOriginal(http.Space(), Host(), id, out var name, out var mime, Store(http, area));
            return Results.File(s, mime ?? "application/octet-stream", name, enableRangeProcessing: true);
        });

        // [feature:dmsdownload]
        // Herunterladen nach der Einstellung für Mail-Anhänge (Kennung dmsdownload): ein Dokument oder sein Original in einen Ordner der eigenen
        // Ablage, bei gleichem Namen mit Nummer. Aus dem Tresor nach außerhalb nur, wenn die Person den Ordner dafür gewählt hat
        api.MapPost("/docs/{id:long}/save", async (long id, SaveDocBody b, string? area, HttpContext http, CancellationToken ct) =>
        {
            if (!Features.On(Features.DmsDownload)) return Results.NotFound();
            if (area == "tresor" && !b.Outside && !TresorPaths.Is(b.Dir))
                return Results.Json(new { error = "Dokumente aus dem Tresor lassen sich nur nach Auswahl des Ordners außerhalb des Tresors speichern.", code = "sealed_target" }, statusCode: 403);
            var store = Store(http, area);
            var doc = Dms.Get(store, id);
            var name = DownloadName(doc);
            Stream data;
            try
            {
                if (b.Original)
                {
                    data = DmsImport.OpenOriginal(http.Space(), Host(), id, out var original, out _, store);
                    name = Path.GetFileName(original.Replace('\\', '/'));
                }
                else data = new MemoryStream(await ReadDocAsync(http, store, doc, ct));
            }
            catch (Exception e) when (e is IOException or InvalidOperationException or UnauthorizedAccessException or HttpRequestException)
            { return Results.Json(new { error = "Die Datei lässt sich gerade nicht lesen." }, statusCode: 503); }
            await using (data)
            {
                name = Fitting(name);
                var (path, dir) = await FilesApi.SaveNewAsync(http, b.Dir, name, data, DavServer.Mime(name), elsewhere: true, ct);
                return Results.Ok(new { path, dir });
            }
        });
        // [/feature:dmsdownload]

        // Herunterladen unter dem Titel des Dokuments, mehrere als ZIP - auch aus dem Tresor, solange er offen ist
        api.MapPost("/docs/download", async (HttpContext http, CancellationToken ct) =>
        {
            var form = await http.Request.ReadFormAsync(ct);
            var store = Store(http, form["area"].ToString() == "tresor" ? "tresor" : null);
            var ids = form["ids"].Select(x => long.TryParse(x, out var v) ? v : 0).Where(v => v > 0).Distinct().Take(MaxDownload).ToList();
            if (ids.Count == 0) return Results.BadRequest(new { error = "Nichts ausgewählt." });
            Task<byte[]> Read(DmsDoc d) => ReadDocAsync(http, store, d, ct);
            var docs = ids.Select(id => Dms.Get(store, id)).ToList();
            if (docs.Count == 1)
            {
                try { return Results.File(await Read(docs[0]), "application/octet-stream", DownloadName(docs[0])); }
                catch (Exception e) when (e is IOException or InvalidOperationException or UnauthorizedAccessException or HttpRequestException)
                { return Results.Json(new { error = "Die Datei lässt sich gerade nicht lesen." }, statusCode: 503); }
            }
            http.Response.ContentType = "application/zip";
            http.Response.Headers.ContentDisposition = new Microsoft.Net.Http.Headers.ContentDispositionHeaderValue("attachment") { FileNameStar = "Dokumente.zip" }.ToString();
            http.Response.Headers["X-Content-Type-Options"] = "nosniff";
            // ZipArchive schreibt synchron; die Antwort kommt trotzdem stückweise beim Browser an
            if (http.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpBodyControlFeature>() is { } body) body.AllowSynchronousIO = true;
            await http.Response.StartAsync(ct);
            await using var buffered = new BufferedStream(http.Response.Body, 256 * 1024);
            using (var zip = new System.IO.Compression.ZipArchive(buffered, System.IO.Compression.ZipArchiveMode.Create, leaveOpen: true))
            {
                var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var missing = new List<string>();
                foreach (var d in docs)
                {
                    var name = DownloadName(d);
                    var stem = Path.GetFileNameWithoutExtension(name);
                    var ext = Path.GetExtension(name);
                    for (var n = 2; !names.Add(name); n++) name = $"{stem} ({n}){ext}";
                    try
                    {
                        var data = await Read(d);
                        await using var entry = zip.CreateEntry(name, System.IO.Compression.CompressionLevel.Fastest).Open();
                        await entry.WriteAsync(data, ct);
                    }
                    catch (Exception e) when (e is IOException or InvalidOperationException or UnauthorizedAccessException or HttpRequestException or KeyNotFoundException) { missing.Add(name); }
                }
                if (missing.Count > 0)
                {
                    await using var note = zip.CreateEntry("Nicht enthalten.txt").Open();
                    await note.WriteAsync(System.Text.Encoding.UTF8.GetBytes("Diese Dokumente ließen sich nicht lesen:\r\n" + string.Join("\r\n", missing)), ct);
                }
            }
            await buffered.FlushAsync(ct);
            return Results.Empty;
        }).DisableAntiforgery();

        // Inhalt der abgelegten Datei zum Ansehen (nötig für Dokumente im externen Ordner; geht für alle)
        api.MapGet("/docs/{id:long}/content", async (long id, string? area, HttpContext http, CancellationToken ct) =>
        {
            var store = Store(http, area);
            var doc = Dms.Get(store, id);
            if (!DmsImport.IsPlaced(doc)) return Results.NotFound();
            var name = Path.GetFileName(doc.Path ?? doc.OriginalName);
            byte[] data;
            try { data = await DmsImport.ReadFileAsync(http.Space(), Host(), store, doc, ct); }
            catch (Exception e) when (e is IOException or InvalidOperationException or UnauthorizedAccessException or HttpRequestException)
            {
                if (doc.Mount == null) return Results.Json(new { error = "Die Datei lässt sich gerade nicht lesen." }, statusCode: 503);
                // Ordner erreichbar, nur die Datei fehlt: das sagen
                bool missing;
                try { missing = await Host().StatAsync(http.Space(), doc.Mount, doc.Path!, ct) == null; }
                catch (Exception s) when (s is IOException or InvalidOperationException or UnauthorizedAccessException or HttpRequestException or KeyNotFoundException) { missing = false; }
                return missing ? Results.Json(new { error = "Diese Datei liegt nicht mehr im externen Ordner." }, statusCode: 404)
                    : Results.Json(new { error = "Der externe Ordner ist gerade nicht erreichbar." }, statusCode: 503);
            }
            if (store.Tresor)
            {
                // Wie die Dateien des Tresors: nicht im Browser zwischenspeichern; Seitenbilder einer PDF von hier nur im Arbeitsspeicher
                http.Response.Headers.CacheControl = "no-store";
                Dav.PdfPages.MarkSealed(http);
            }
            // Typ kann aus einem Mail-Anhang stammen: gezeigt nur, was sicher ist
            var (mime, download) = Dav.FilesApi.Shown(http, doc.Mime, name, inline: true);
            return Results.File(data, mime, download, enableRangeProcessing: true);
        });

        // Vorschau einer PDF als Seitenbilder (vom Server gerendert): der PDF-Betrachter des Browsers lässt sich im Rahmen nicht überall
        // einbetten (Vivaldi blockiert ihn unter der CSP der Seite), Bilder gehen überall
        api.MapGet("/docs/{id:long}/pages", async (long id, string? area, HttpContext http, CancellationToken ct) =>
        {
            var store = Store(http, area);
            var doc = Dms.Get(store, id);
            if (!DmsImport.IsPlaced(doc)) return Results.NotFound();
            await PageGate.WaitAsync(ct);
            try
            {
                var data = await DmsImport.ReadFileAsync(http.Space(), Host(), store, doc, ct);
                return Results.Ok(new { count = await Task.Run(() => Host().PdfPageCount(data, store.Tresor), ct) });
            }
            finally { PageGate.Release(); }
        });
        api.MapGet("/docs/{id:long}/page/{n:int}", async (long id, int n, int? width, string? area, bool? tile, HttpContext http, CancellationToken ct) =>
        {
            var store = Store(http, area);
            var doc = Dms.Get(store, id);
            if (!DmsImport.IsPlaced(doc)) return Results.NotFound();
            // Kachel (Liste, Inbox): einmal gerechnet und im Bereich gespeichert (Tresor: in der Tresor-Datenbank) - sonst las jedes
            // Öffnen der Inbox jede PDF ganz (auch aus dem externen Ordner) und rechnete sie neu; 419 Kacheln hielten den Server an
            var tileWidth = (width ?? 360) <= 360 ? 360 : 720;
            var stamp = $"{doc.Mount}|{doc.Path}|{doc.FileId}|{doc.Size}";
            if (tile == true && n == 0)
            {
                var hit = store.Query("SELECT data FROM dms_tiles WHERE doc = $d AND width = $w AND stamp = $s", r => (byte[])r.GetValue(0),
                    ("$d", id), ("$w", tileWidth), ("$s", stamp)).FirstOrDefault();
                if (hit != null) return hit.Length == 0 ? Results.NotFound() : TileResult(http, store, hit);
            }
            // Wenige zugleich und nicht auf den Arbeits-Threads des Servers rechnen - die übrigen Anfragen warten nicht mit
            byte[]? jpeg;
            await PageGate.WaitAsync(ct);
            try
            {
                var data = await DmsImport.ReadFileAsync(http.Space(), Host(), store, doc, ct);
                var w = tile == true && n == 0 ? tileWidth : Math.Clamp(width ?? 1000, 200, 2000);
                jpeg = await Task.Run(() => Host().PdfPage(data, Math.Max(0, n), w, store.Tresor), ct);
            }
            finally { PageGate.Release(); }
            if (tile == true && n == 0)
                store.Exec("INSERT INTO dms_tiles(doc, width, stamp, data) VALUES($d, $w, $s, $x) ON CONFLICT(doc, width) DO UPDATE SET stamp = $s, data = $x",
                    ("$d", id), ("$w", tileWidth), ("$s", stamp), ("$x", jpeg ?? []));
            if (jpeg == null) return Results.NotFound();
            // Kurz im Browser zwischenspeichern (privat); im Tresor nicht
            http.Response.Headers.CacheControl = store.Tresor ? "no-store" : "private, max-age=600";
            return Results.File(jpeg, "image/jpeg");
        });

        // Text in einem Rahmen auf einer Seite (Feld aus dem Dokument übernehmen): Textschicht der PDF, sonst Texterkennung des Ausschnitts
        api.MapPost("/docs/{id:long}/region", async (long id, DmsRegion.Area body, string? area, HttpContext http, CancellationToken ct) =>
        {
            var store = Store(http, area);
            var doc = Dms.Get(store, id);
            if (!DmsImport.IsPlaced(doc)) return Results.NotFound();
            var data = await DmsImport.ReadFileAsync(http.Space(), Host(), store, doc, ct);
            await PageGate.WaitAsync(ct);
            try { return Results.Ok(await Task.Run(() => DmsRegion.TextIn(data, body, Host(), ct, store.Tresor), ct)); }
            finally { PageGate.Release(); }
        });

        // Angaben zu einer Datei der Ablage (Details in Dateien)
        api.MapGet("/of", (long fileId, HttpContext http) => Dms.OfFile(http.Space().Db, fileId) is { } d ? Results.Ok(d) : Results.NoContent());

        // ---------------- Import ----------------

        api.MapPost("/upload", async (string? profile, string? area, HttpRequest request, HttpContext http, CancellationToken ct) =>
        {
            var space = http.Space();
            // Hochladen in der Ansicht „Tresor“: ohne Angabe das (Standard-)Ablageprofil mit Ziel Tresor
            if (profile == null && area == "tresor")
                profile = (DmsFiling.Of(space).Where(p => p.Target == "tresor").OrderByDescending(p => p.Default).FirstOrDefault()
                    ?? throw new ArgumentException("Es gibt kein Ablageprofil mit Ziel Tresor.")).Id;
            var results = new List<object>();
            await foreach (var file in MultipartUpload.Files(request, ct, space.Db))
            {
                if (!DmsImport.IsDocument(file.FileName, file.ContentType)) { results.Add(new { name = file.FileName, rejected = true }); continue; }
                var r = await DmsImport.ImportAsync(space, file.Body, file.FileName, file.ContentType, new DmsImport.Info("upload", Profile: profile), ct);
                results.Add(new { name = file.FileName, id = r.Id, duplicate = r.Duplicate, dropped = r.Dropped });
            }
            return Results.Ok(new { files = results });
        }).DisableAntiforgery();

        // Welche dieser Dateien sind schon Dokumente? (Menü „Ins DMS aufnehmen“ nur für die übrigen)
        api.MapPost("/doc-paths", (ImportFilesBody b, HttpContext http) =>
        {
            var db = http.Space().Db;
            Dms.Ensure(db);
            var docs = new List<object>();
            foreach (var p in b.Paths.Take(1000).Select(FileStore.Normalize))
                if (db.Scalar("SELECT d.id FROM dms_docs d JOIN files f ON f.fileid = d.fileid WHERE f.path = $p", ("$p", p)) is { } id) docs.Add(new { path = p, id = Convert.ToInt64(id) });
            return Results.Ok(new { docs });
        });

        // „Ins DMS aufnehmen“ aus der Dateiablage: Inhalt übernehmen, Datei danach in den Papierkorb (move, Vorgabe)
        api.MapPost("/import-files", async (ImportFilesBody b, HttpContext http, CancellationToken ct) =>
        {
            var space = http.Space();
            var results = new List<object>();
            foreach (var raw in b.Paths)
            {
                var path = FileStore.Normalize(raw);
                var f = FileStore.Get(space.Db, path);
                // Nur eigene Dateien; was nicht geht, zählt die Antwort mit, statt es wegzulassen
                if (f == null || f.IsDir || Host().Protected(space, path)) { results.Add(new { name = Path.GetFileName(path), skipped = true }); continue; }
                if (Dms.IsDocPath(space.Db, path)) { results.Add(new { name = f.Name, duplicate = true }); continue; }
                if (!DmsImport.IsDocument(f.Name, f.Mime)) { results.Add(new { name = f.Name, rejected = true }); continue; }
                DmsImport.Result r;
                await using (var s = FileStore.OpenRead(space.Db, path))
                    r = await DmsImport.ImportAsync(space, s, f.Name, f.Mime, new DmsImport.Info("files", path, Profile: b.Profile, FileDate: f.Modified, Freed: b.Move != false ? f.Size : 0), ct);
                if (b.Move != false) FileStore.Delete(space.Db, path);
                results.Add(new { name = f.Name, id = r.Id, duplicate = r.Duplicate });
            }
            return Results.Ok(new { files = results });
        });

        // ---------------- Ablageprofile ----------------

        api.MapGet("/profiles", (string? lang, HttpContext http) =>
        {
            DmsFiling.FirstLanguageOverride = lang;
            try { return DmsFiling.Of(http.Space()); } finally { DmsFiling.FirstLanguageOverride = null; }
        });
        api.MapPost("/profiles", (DmsProfile p, HttpContext http) => { p.Id = Guid.NewGuid().ToString("N")[..12]; return DmsFiling.Save(http.Space(), p, Host(), Host()); });
        api.MapPut("/profiles/{id}", (string id, DmsProfile p, HttpContext http) =>
        {
            if (DmsFiling.Find(http.Space(), id) == null) throw new KeyNotFoundException("Ablageprofil nicht gefunden.");
            p.Id = id;
            return DmsFiling.Save(http.Space(), p, Host(), Host());
        });
        api.MapDelete("/profiles/{id}", (string id, HttpContext http) => { DmsFiling.Delete(http.Space(), id); return Results.NoContent(); });

        // Vorschau eines Musters mit einem Beispiel
        api.MapPost("/profiles/preview", (DmsProfile p, string? lang, HttpContext http) =>
        {
            foreach (var pattern in new[] { p.Folders ?? "", p.Names ?? "" })
                if (DmsFiling.Unknown(pattern) is { Count: > 0 } bad) return Results.Ok(new { error = "Unbekannter Platzhalter: {" + string.Join("}, {", bad) + "}" });
            p.Folders ??= "";
            p.Names ??= "";
            p.Unknown = string.IsNullOrWhiteSpace(p.Unknown) ? "Unbekannt" : p.Unknown;
            var example = DmsFiling.Example(lang ?? p.Language);
            // [feature:dmsinternal]
            // Geschützte Ablage (dmsinternal): so, wie der Benutzer den Bereich sieht
            if (string.IsNullOrEmpty(p.Id)) p.Id = "new";
            string Shown(string path) => DmsFiling.Internal(p) && path.StartsWith(DmsFiling.RootOf(p), StringComparison.Ordinal)
                ? Dav.DmsAreas.Prefix + (p.Name ?? "").Trim() + path[DmsFiling.RootOf(p).Length..] : path;
            return Results.Ok(new { path = Shown(DmsFiling.PathFor(p, example, ".pdf")), inbox = Shown(DmsFiling.PathFor(p, example, ".pdf", inbox: true)) });
            // [feature:dmsinternal:else]
            // return Results.Ok(new { path = DmsFiling.PathFor(p, example, ".pdf"), inbox = DmsFiling.PathFor(p, example, ".pdf", inbox: true) });
            // [/feature:dmsinternal]
        });

        // Alle Dokumente eines Profils nach Vorgabe neu ablegen
        api.MapPost("/profiles/{id}/refile", (string id, HttpContext http) =>
        {
            var space = http.Space();
            var ids = space.Db.Query("SELECT id FROM dms_docs WHERE profile = $p AND state = 'done'", r => r.GetInt64(0), ("$p", id));
            var moved = 0;
            DmsImport.Each(ids, d => { if (DmsImport.Refile(space, Host(), d, force: true) != null) moved++; });
            return new { count = moved };
        });

        // ---------------- Quellen ----------------

        // Busy: wird gerade geprüft oder wartet darauf (nicht gespeichert)
        api.MapGet("/sources", (HttpContext http) =>
        {
            var space = http.Space();
            return DmsSources.Of(space.Db).Select(x =>
            {
                var o = System.Text.Json.JsonSerializer.SerializeToNode(x, System.Text.Json.JsonSerializerOptions.Web)!.AsObject();
                o["busy"] = DmsJob.Busy(space.User.Id, x.Id);
                return o;
            }).ToList();
        });
        api.MapGet("/mounts", (HttpContext http) => Host().Mounts(http.Space()).Select(m => new { id = m.Id, name = m.Name,
            readOnly = Host().MountInfo(http.Space(), m.Id)?.ReadOnly ?? true }));
        api.MapPost("/sources", (DmsSource s, HttpContext http) =>
        {
            s.Id = Guid.NewGuid().ToString("N")[..12];
            var saved = DmsSources.Save(http.Space(), s, Host());
            DmsJob.Request(http.Space().User.Id, saved.Id);
            return saved;
        });
        api.MapPut("/sources/{id}", (string id, DmsSource s, HttpContext http) =>
        {
            if (DmsSources.Of(http.Space().Db).All(x => x.Id != id)) throw new KeyNotFoundException("Quelle nicht gefunden.");
            s.Id = id;
            return DmsSources.Save(http.Space(), s, Host());
        });
        // Unterordner eines (künftigen) Quellordners - für die Zuordnung der Ordnernamen
        api.MapGet("/sources/subfolders", async (string? mount, string? folder, HttpContext http, CancellationToken ct) =>
        {
            if (!Features.On(Features.DmsFolders)) return Results.NotFound();
            var space = http.Space();
            var m = string.IsNullOrEmpty(mount) ? null : mount;
            var f = m == null ? FileStore.Normalize(folder ?? "") : Storage.StoragePath.Clean(folder);
            if (m == null && FileStore.Get(space.Db, f) is not { IsDir: true }) throw new KeyNotFoundException("Diesen Ordner gibt es in deiner Ablage nicht.");
            if (m != null && Host().Mounts(space).All(x => x.Id != m)) throw new KeyNotFoundException("Diesen externen Ordner gibt es nicht.");
            var (files, _) = await Host().ListAsync(space, m, f, ct);
            return Results.Ok(DmsSources.Subfolders(f, files).Select(x => new { path = x.Path, files = x.Files, role = DmsSources.DefaultRole(x.Path.Split('/')[^1]) }));
        });
        api.MapDelete("/sources/{id}", (string id, HttpContext http) => { DmsSources.Delete(http.Space().Db, id); return Results.NoContent(); });
        api.MapPost("/sources/{id}/run", (string id, HttpContext http) => { DmsJob.Request(http.Space().User.Id, id); return Results.NoContent(); });

        // ---------------- Übernahme aus paperless-ngx ----------------

        api.MapPost("/paperless/read", async (PaperlessBody b, HttpContext http, CancellationToken ct) =>
        {
            var export = await DmsPaperless.ReadAsync(http.Space(), Host(), Mount(b), b.Folder ?? "", ct);
            return new
            {
                documents = export.Docs.Count, withFile = export.Docs.Count(d => d.Original != null), withArchive = export.Docs.Count(d => d.Archive != null),
                missing = export.Missing, entries = export.Entries,
            };
        });

        api.MapPost("/paperless/lists", async (PaperlessBody b, HttpContext http, CancellationToken ct) =>
        {
            var space = http.Space();
            var export = await DmsPaperless.ReadAsync(space, Host(), Mount(b), b.Folder ?? "", ct);
            return new { mapped = DmsPaperless.ApplyLists(space, export, (b.Skip ?? []).ToHashSet()).Count };
        });

        api.MapPost("/paperless/trial", async (PaperlessBody b, HttpContext http, CancellationToken ct) =>
        {
            var space = http.Space();
            var export = await DmsPaperless.ReadAsync(space, Host(), Mount(b), b.Folder ?? "", ct);
            return DmsPaperless.RunTrial(space, export, b.Share ?? 0.7);
        });

        api.MapPost("/paperless/import", (PaperlessBody b, HttpContext http) =>
        {
            var space = http.Space();
            if (!DmsPaperless.Start(space, Host(), Mount(b), b.Folder ?? "", b.Profile, app.Lifetime.ApplicationStopping))
                throw new InvalidOperationException("Die Übernahme läuft schon.");
            return Results.NoContent();
        });

        api.MapGet("/paperless/status", (HttpContext http) =>
        {
            var db = http.Space().Db;
            Dms.Ensure(db);
            return new
            {
                progress = DmsPaperless.StatusOf(http.Space().User.Id),
                differing = Convert.ToInt32(db.Scalar($"SELECT COUNT(*) FROM dms_docs d WHERE {Dms.PlDiffers} AND d.inbox = 1") ?? 0),
                same = DmsPaperless.SameIds(db).Count,
                compared = Convert.ToInt32(db.Scalar("SELECT COUNT(*) FROM dms_docs WHERE pl = 1") ?? 0),
            };
        });

        // Gleiche bestätigen (lernt mit)
        api.MapPost("/paperless/confirm-same", (HttpContext http) =>
        {
            var space = http.Space();
            var ids = DmsPaperless.SameIds(space.Db);
            Change(space, ids, new DocBody(null, null, null, null, null, null, null, true));
            return new { count = ids.Count };
        });

        // Für die gewählten Dokumente die Angaben aus paperless übernehmen (als bestätigt)
        api.MapPost("/paperless/take", (IdsBody b, HttpContext http) =>
        {
            var space = http.Space();
            foreach (var d in Dms.ByIds(space.Db, b.Ids))
                foreach (var id in Dms.Apply(space.Db, [d.Id], DmsPaperless.TakePaperless(d))) DmsImport.Refile(space, Host(), id);
            return Results.Ok(Dms.ByIds(space.Db, b.Ids));
        });

        api.MapPost("/paperless/discard", (HttpContext http) => new { count = DmsPaperless.Discard(http.Space().Db) });

        // ---------------- Mailordner als Quelle ----------------

        api.MapGet("/mail-sources", (HttpContext http) => DmsMailSources.Of(http.Space().Db));
        api.MapGet("/mail-accounts", (HttpContext http) =>
        {
            if (DmsHost.Mail is not { } mail) return [];
            var space = http.Space();
            return mail.Accounts(space).Select(a => new { id = a.Id, name = a.Name, folders = mail.Folders(space, a.Id).Select(f => new { path = f.Path, name = f.Name }) }).ToList<object>();
        });
        api.MapPost("/mail-sources", (DmsMailSource s, HttpContext http) =>
        {
            if (DmsHost.Mail is not { } mail) throw new InvalidOperationException("Ohne Mail gibt es keine Mailordner als Quelle.");
            s.Id = Guid.NewGuid().ToString("N")[..12];
            var saved = DmsMailSources.Save(http.Space(), s, mail);
            DmsJob.Request(http.Space().User.Id, saved.Id);
            return saved;
        });
        api.MapPut("/mail-sources/{id}", (string id, DmsMailSource s, HttpContext http) =>
        {
            if (DmsHost.Mail is not { } mail) throw new InvalidOperationException("Ohne Mail gibt es keine Mailordner als Quelle.");
            if (DmsMailSources.Of(http.Space().Db).All(x => x.Id != id)) throw new KeyNotFoundException("Quelle nicht gefunden.");
            s.Id = id;
            return DmsMailSources.Save(http.Space(), s, mail);
        });
        api.MapDelete("/mail-sources/{id}", (string id, HttpContext http) => { DmsMailSources.Delete(http.Space().Db, id); return Results.NoContent(); });
        api.MapPost("/mail-sources/{id}/run", (string id, HttpContext http) => { DmsJob.Request(http.Space().User.Id, id); return Results.NoContent(); });

        // Dokumente zu einer Herkunft (etwa „Konto|Message-ID“ einer Mail): „schon im DMS abgelegt“
        api.MapGet("/by-ref", (string @ref, HttpContext http) => Dms.ByRef(http.Space().Db, @ref));

        // ---------------- Virtuelle Bäume ----------------

        api.MapGet("/tree", (string levels, string? area, HttpContext http) =>
        {
            var space = http.Space();
            var profiles = DmsFiling.Of(space).ToDictionary(p => p.Id, p => p.Name);
            return Dms.Tree(space, levels.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries), id => profiles.GetValueOrDefault(id) ?? "",
                Store(http, area));
        });
    }

    private const int MaxDownload = 500;

    // [feature:dmsdownload]
    /// <summary>Die Ablage nimmt Namen bis 255 Byte: kürzen, mit Platz für „ (2)“; Schriften mit mehreren Byte je Zeichen kommen sonst darüber.</summary>
    internal static string Fitting(string name)
    {
        const int max = 240;
        if (System.Text.Encoding.UTF8.GetByteCount(name) <= max) return name;
        var ext = Path.GetExtension(name);
        if (System.Text.Encoding.UTF8.GetByteCount(ext) > 40) ext = "";
        var left = max - System.Text.Encoding.UTF8.GetByteCount(ext);
        var stem = new System.Text.StringBuilder();
        foreach (var rune in Path.GetFileNameWithoutExtension(name).EnumerateRunes())
            if ((left -= rune.Utf8SequenceLength) < 0) break;
            else stem.Append(rune.ToString());
        return stem.ToString().TrimEnd() + ext;
    }
    // [/feature:dmsdownload]

    /// <summary>Inhalt zum Herunterladen: die abgelegte Datei, vor dem Ablegen das Original.</summary>
    private static async Task<byte[]> ReadDocAsync(HttpContext http, DmsStore store, DmsDoc d, CancellationToken ct)
    {
        if (DmsImport.IsPlaced(d)) return await DmsImport.ReadFileAsync(http.Space(), DmsHost.Current!, store, d, ct);
        using var original = DmsImport.OpenOriginal(http.Space(), DmsHost.Current!, d.Id, out _, out _, store);
        using var copy = new MemoryStream();
        await original.CopyToAsync(copy, ct);
        return copy.ToArray();
    }

    /// <summary>Dateiname zum Herunterladen: Titel des Dokuments mit der Endung der Datei.</summary>
    private static string DownloadName(DmsDoc d)
    {
        var file = Path.GetFileName(d.Path ?? d.OriginalName);
        var clean = new string((d.Title ?? "").Where(c => !char.IsControl(c) && !Path.GetInvalidFileNameChars().Contains(c) && c != '/' && c != '\\').ToArray()).Trim().Trim('.');
        if (clean.Length == 0) return file;
        if (clean.Length > 120) clean = clean[..120].TrimEnd();
        return clean + Path.GetExtension(file);
    }

    private static string? Mount(PaperlessBody b) => string.IsNullOrEmpty(b.Mount) ? null : b.Mount;

    /// <summary>Angaben ändern und - wo das Profil es will - neu ablegen.</summary>
    /// <summary>Nach einer Änderung an den Listen: offene Inbox-Dokumente neu einordnen und ablegen (offener Bereich; der Tresor beim nächsten Ändern dort).</summary>
    private static void Reassess(UserSpace space)
    {
        DmsImport.Each(Dms.Reassess(space.Db), id => DmsImport.Refile(space, DmsHost.Current!, id, false, space.Db));
    }

    /// <summary>Ein gespeicherter Stand als Änderung: alle Angaben auf diesen Stand</summary>
    private static DocBody ToBody(DmsHistory.Meta m)
    {
        var c = DmsHistory.ToChange(m);
        return new DocBody(c.Title, c.DocDate, c.Correspondent, c.Doctype, c.Tags, null, null, null, Amount: c.Amount);
    }

    internal static void Change(UserSpace space, IEnumerable<long> ids, DocBody b, DmsStore? store = null)
    {
        store ??= space.Db;
        store.ReplacedHolders.Clear();
        // Versionen der Angaben: Stand davor merken, nach dem Ändern je geändertem Dokument eine Version
        var history = Features.On(Features.DmsHistory) ? DmsHistory.Snapshot(store, ids.Distinct().ToList()) : null;
        var changed = Dms.Apply(store, ids, new Dms.Change(b.Title, b.DocDate, b.Correspondent, b.Doctype, b.Tags, b.AddTags, b.RemoveTags, b.Confirm == false && !Features.On(Features.DmsRework) ? null : b.Confirm, b.Role, b.Amount,
            Features.On(Features.DmsYear) ? b.DocPeriod : null, Features.On(Features.DmsFields) ? b.Fields : null));
        if (history != null) DmsHistory.Record(store, history, b.ChangeId is { Length: > 0 and <= 64 } cid ? cid : null);
        // Die übrigen offenen Dokumente der Inbox reagieren auf die Zuordnung (Gelerntes, neue Einträge)
        foreach (var id in Dms.Reassess(store)) if (!changed.Contains(id)) changed.Add(id);
        // Abgelöste Rolleninhaber: im selben Bereich mit ablegen, im anderen nur, wenn er erreichbar ist (Tresor offen)
        foreach (var (tresor, doc, roleName) in store.ReplacedHolders.ToList())
        {
            var other = tresor == store.Tresor ? store : !tresor ? space.Db : Core.Tresor.DbOf(space.User.Id) is { } tdb ? DmsStore.ForTresor(space.Db, tdb) : null;
            if (other == null) continue;
            // Nach Vorgabe neu ablegen (falls das Profil der Angabe folgt); sonst - oder von Hand abgelegt - nur „[Rolle]“ aus dem Namen nehmen,
            // damit nie zwei Dateien die Rolle tragen
            try
            {
                DmsImport.Refile(space, DmsHost.Current!, doc, false, other);
                DmsImport.SyncRoleTag(space, DmsHost.Current!, doc, other);
            }
            catch (Exception e) when (e is not OutOfMemoryException) { /* beim nächsten Ändern */ }
            changed.Remove(doc);
        }
        DmsImport.Each(changed, id =>
        {
            DmsImport.Refile(space, DmsHost.Current!, id, false, store);
            // Rolle im Namen auch, wenn das Profil der Angabe nicht folgt (nur umbenennen)
            if (Features.On(Features.DmsRoleName)) try { DmsImport.SyncRoleTag(space, DmsHost.Current!, id, store); } catch (Exception e) when (e is not OutOfMemoryException) { /* beim nächsten Ändern */ }
            // Externer Ordner: Angaben im Hintergrund neu in die PDF schreiben, wenn das Profil es will
            if (!store.Tresor && Dms.Get(store, id) is { Mount: not null, PdfA: true } d && DmsFiling.Find(space, d.Profile) is { WriteMeta: true })
            {
                store.Exec("UPDATE dms_docs SET meta_dirty = 1 WHERE id = $d", ("$d", id));
                DmsJob.Kick();
            }
        });
    }

    /// <summary>Treffer im DMS als Treffer der Inhaltssuche der Dateiablage.</summary>
    private static List<FileHit> Search(UserSpace space, string query, string under, int limit)
    {
        var db = space.Db;
        if (db.Scalar("SELECT 1 FROM sqlite_master WHERE name = 'dms_fts'") == null) return [];
        var match = TextIndex.FtsQuery(query);
        if (match.Length == 0) return [];
        return db.Query($@"SELECT f.path, d.title, f.size, f.mime, f.modified, t.method,
                    snippet(dms_fts, 1, '{TextIndex.MarkStart}', '{TextIndex.MarkEnd}', '…', 14)
                FROM dms_fts JOIN dms_docs d ON d.id = dms_fts.rowid JOIN files f ON f.fileid = d.fileid LEFT JOIN dms_text t ON t.doc = d.id
                WHERE dms_fts MATCH $q AND ($u = '' OR substr(f.path, 1, length($u) + 1) = $u || '/')
                ORDER BY bm25(dms_fts, 4.0, 1.0) LIMIT $l",
            r => new FileHit(r.GetString(0), Path.GetFileName(r.GetString(0)), r.GetInt64(2), r.IsDBNull(3) ? null : r.GetString(3),
                DateTime.Parse(r.GetString(4), null, DateTimeStyles.RoundtripKind), r.IsDBNull(5) ? "text" : r.GetString(5), r.GetString(6)),
            ("$q", match), ("$u", under), ("$l", limit));
    }
}
