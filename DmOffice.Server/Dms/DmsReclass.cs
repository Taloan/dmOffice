using DmOffice.Core;

namespace DmOffice.Dms;

/// <summary>
/// Neu einordnen (Version 2.3, Schalter dmsreclass): Dokumente ohne Eintrag in einer Liste („Unbekannt“ im Baum), mit einem Sammeleintrag
/// (etwa einem Korrespondenten „Unbekannt“) oder die markierten. Erst die Zuweisungen der Einträge (Regeln und Gelerntes, ohne KI) erneut
/// anwenden, dann für die übrigen KI-Vorschläge holen; die Vorschläge lassen sich nach Ziel gesammelt übernehmen oder verwerfen. Jede
/// Aktion schreibt Versionen unter einer gemeinsamen Kennung (dmshistory) - so lässt sie sich als Ganzes zurücknehmen.
/// Geändert wird nur, was im Feld leer ist oder den Sammeleintrag trägt: Eine Zuordnung von Hand bleibt, wie sie ist.
/// </summary>
public static class DmsReclass
{
    /// <summary>So viele Dokumente prüft „Zuweisungen erneut anwenden“ höchstens auf einmal.</summary>
    public const int MaxRuleDocs = 2000;

    public record RulesBody(string Field, string? Entry, List<long>? Ids);
    public record AiBody(string Field, string? Entry, List<long>? Ids, string? Mode);
    public record ApplyBody(List<long> Ids, bool Refile);
    public sealed record RulesResult(int Checked, int Changed, int Left, string? Change);

    private static void CheckField(string field)
    {
        if (field is not (Dms.Correspondent or Dms.Doctype or Dms.Tag)) throw new ArgumentException("Nur Korrespondent, Dokumenttyp oder Tags.");
    }

    /// <summary>Gehört das Dokument zu den neu einzuordnenden? Feld leer oder mit dem Sammeleintrag (Tags: ohne Tags oder mit dem Tag).</summary>
    internal static bool Open(DmsDoc d, string field, string? entry) => field switch
    {
        Dms.Correspondent => d.Correspondent == null || d.Correspondent == entry,
        Dms.Doctype => d.Doctype == null || d.Doctype == entry,
        _ => entry == null ? d.Tags.Count == 0 : d.Tags.Any(t => t.Id == entry),
    };

    /// <summary>Die Dokumente: die markierten (soweit offen im Sinne von <see cref="Open"/>), sonst alle ohne Eintrag bzw. mit dem Sammeleintrag.</summary>
    public static List<DmsDoc> Docs(DmsStore store, string field, string? entry, List<long>? ids, int max)
    {
        CheckField(field);
        if (entry != null && Dms.Entries(store.User, field).All(e => e.Id != entry)) throw new ArgumentException("Diesen Eintrag gibt es nicht.");
        var docs = ids is { Count: > 0 }
            ? Dms.ByIds(store, ids.Distinct().Take(max).ToList())
            : Dms.Docs(store, field switch
            {
                Dms.Correspondent => entry != null ? new Dms.Filter(Correspondent: entry, Exact: [entry]) : new Dms.Filter(NoCorrespondent: true),
                Dms.Doctype => entry != null ? new Dms.Filter(Doctype: entry, Exact: [entry]) : new Dms.Filter(NoDoctype: true),
                _ => entry != null ? new Dms.Filter(Tags: [entry], Exact: [entry]) : new Dms.Filter(NoTags: true),
            }, 0, max).Items;
        return docs.Where(d => d.State == "done" && !d.Trashed && Open(d, field, entry)).ToList();
    }

    /// <summary>
    /// Zuweisungen erneut anwenden (Regeln und Gelerntes wie beim Import, ohne KI). Ein Ergebnis gleich dem Sammeleintrag zählt nicht.
    /// Tags kommen hinzu; mit einem Sammel-Tag fällt dieser weg, sobald ein anderer Tag passt.
    /// </summary>
    public static RulesResult ApplyRules(UserSpace space, DmsStore store, string field, string? entry, List<long>? ids)
    {
        var docs = Docs(store, field, entry, ids, MaxRuleDocs);
        var change = "reclass-" + Guid.NewGuid().ToString("N")[..12];
        var changed = 0;
        foreach (var d in docs)
        {
            var r = DmsAssign.Decide(store, Dms.Text(store, d.Id) ?? "", d.OriginalName, d.Sender, null);
            DmsApi.DocBody? body = null;
            switch (field)
            {
                case Dms.Correspondent when r.Correspondent is { } c && c != entry && c != d.Correspondent:
                    body = new(null, null, c, null, null, null, null, null);
                    break;
                case Dms.Doctype when r.Doctype is { } t && t != entry && t != d.Doctype:
                    body = new(null, null, null, t, null, null, null, null);
                    break;
                case Dms.Tag:
                    var add = r.Tags.Where(x => x != entry && d.Tags.All(t => t.Id != x)).ToList();
                    if (add.Count > 0) body = new(null, null, null, null, null, add, entry != null ? [entry] : null, null);
                    break;
            }
            if (body == null) continue;
            DmsApi.Change(space, [d.Id], body with { ChangeId = change }, store);
            changed++;
        }
        return new RulesResult(docs.Count, changed, docs.Count - changed, changed > 0 && Features.On(Features.DmsHistory) ? change : null);
    }

    /// <summary>
    /// KI-Vorschläge übernehmen (eine Gruppe): wie „Übernehmen“ der Vorschlagsliste, die entstehenden Versionen tragen aber eine gemeinsame
    /// Kennung - so lässt sich die Gruppe als Ganzes zurücknehmen. Bei einem Lauf mit Sammel-Tag fällt dieser am Dokument weg.
    /// </summary>
    public static (int Changed, string? Change) Apply(UserSpace space, List<long> ids, bool refile)
    {
        var db = space.Db;
        DmsAiCheck.Ensure(db);
        db.Exec(DmsHistory.Schema);
        var change = "reclass-" + Guid.NewGuid().ToString("N")[..12];
        var from = Convert.ToInt64(db.Scalar("SELECT COALESCE(MAX(id), 0) FROM dms_history"));
        // Sammel-Tags der Läufe (nur Neu-einordnen-Läufe mit Tag-Eintrag), je Vorschlag
        var collect = new Dictionary<long, string>();
        foreach (var id in ids.Distinct())
            foreach (var (doc, tag) in db.Query("SELECT s.doc, r.entry FROM dms_ai_sugg s JOIN dms_ai_runs r ON r.id = s.run WHERE s.id = $i AND s.state = 'open' " +
                "AND r.kind = 'reclass' AND r.field = 'tag' AND r.entry IS NOT NULL AND (s.entry IS NOT NULL OR s.new_name IS NOT NULL)",
                x => (x.GetInt64(0), x.GetString(1)), ("$i", id)))
                collect[doc] = tag;
        var changed = DmsAiCheck.Apply(space, ids, refile, d => DmsImport.Refile(space, DmsHost.Current!, d, force: true));
        foreach (var (doc, tag) in collect)
            if (changed.Contains(doc)) DmsApi.Change(space, [doc], new DmsApi.DocBody(null, null, null, null, null, null, [tag], null));
        if (Features.On(Features.DmsHistory) && changed.Count > 0)
        {
            db.Exec($"UPDATE dms_history SET change = $c WHERE id > $f AND change IS NULL AND doc IN ({string.Join(",", changed)})", ("$c", change), ("$f", from));
            Squash(db, change);
        }
        return (changed.Count, changed.Count > 0 && Features.On(Features.DmsHistory) ? change : null);
    }

    /// <summary>
    /// Mehrere Versionen eines Dokuments unter einer Kennung (Übernehmen, danach Sammel-Tag entfernen) zu einer zusammenfassen: erster
    /// Stand vorher, letzter Stand nachher - so nimmt „Rückgängig“ alles auf einmal zurück.
    /// </summary>
    internal static void Squash(UserDb db, string change)
    {
        var rows = db.Query("SELECT id, doc, after FROM dms_history WHERE change = $c ORDER BY id", r => (Id: r.GetInt64(0), Doc: r.GetInt64(1), After: r.GetString(2)), ("$c", change));
        foreach (var g in rows.GroupBy(r => r.Doc).Where(g => g.Count() > 1))
        {
            var list = g.ToList();
            db.Exec("UPDATE dms_history SET after = $a WHERE id = $i", ("$a", list[^1].After), ("$i", list[0].Id));
            db.Exec($"DELETE FROM dms_history WHERE id IN ({string.Join(",", list.Skip(1).Select(x => x.Id))})");
        }
    }

    public static void Map(RouteGroupBuilder api, Func<HttpContext, string?, DmsStore> store)
    {
        api.MapPost("/reclass/rules", (RulesBody b, string? area, HttpContext http) =>
            Features.On(Features.DmsReclass) ? Results.Ok(ApplyRules(http.Space(), store(http, area), b.Field, b.Entry, b.Ids)) : Results.NotFound());
        api.MapPost("/reclass/ai", (AiBody b, HttpContext http) =>
        {
            if (!Features.On(Features.DmsReclass) || !Features.On(Features.DmsAiCheck)) return Results.NotFound();
            return Results.Ok(new { id = DmsAiCheck.StartReclass(http.Space(), DmsHost.Current!, b.Field, b.Entry, b.Ids, b.Mode ?? DmsAiCheck.Existing) });
        });
        api.MapPost("/reclass/apply", (ApplyBody b, HttpContext http) =>
        {
            if (!Features.On(Features.DmsReclass)) return Results.NotFound();
            var (changed, change) = Apply(http.Space(), b.Ids, b.Refile);
            return Results.Ok(new { changed, change });
        });
    }
}

public static partial class DmsAiCheck
{
    /// <summary>Lauf „Neu einordnen“: wie „Ohne Zuordnung mit KI einordnen“, für die Dokumente aus <see cref="DmsReclass.Docs"/>; den Sammeleintrag bietet die KI nicht an.</summary>
    public static long StartReclass(UserSpace space, IDmsAi ai, string field, string? entry, List<long>? ids, string mode)
    {
        var db = space.Db;
        Ensure(db);
        if (!ai.Allowed(space)) throw new ArgumentException("Die KI ist nicht eingerichtet oder für dich nicht freigegeben.");
        if (Runs(db).Any(r => r.State == "running")) throw new ArgumentException("Es läuft schon eine KI-Prüfung. Bitte warten oder abbrechen.");
        var docs = DmsReclass.Docs(db, field, entry, ids, MaxDocs);
        if (docs.Count == 0) throw new ArgumentException("Keine Dokumente zum Einordnen.");
        var allowNew = mode == AllowNew;
        db.Exec("INSERT INTO dms_ai_runs(kind, field, entry, mode, state, total, created) VALUES('reclass', $f, $e, $m, 'running', $t, $c)",
            ("$f", field), ("$e", entry), ("$m", allowNew ? AllowNew : Existing), ("$t", docs.Count), ("$c", Now));
        var id = Convert.ToInt64(db.Scalar("SELECT last_insert_rowid()"));
        var cts = new CancellationTokenSource();
        var key = (space.User.Id, id);
        Running[key] = cts;
        _ = Task.Run(async () =>
        {
            try { await ProcessAsync(space, ai, id, Assign, field, entry, allowNew, docs, cts.Token); db.Exec("UPDATE dms_ai_runs SET state = 'done' WHERE id = $i AND state = 'running'", ("$i", id)); }
            catch (OperationCanceledException) { db.Exec("UPDATE dms_ai_runs SET state = 'cancelled' WHERE id = $i", ("$i", id)); }
            catch (Exception e) { db.Exec("UPDATE dms_ai_runs SET state = 'failed', error = $e WHERE id = $i", ("$e", e.Message), ("$i", id)); }
            finally { Running.TryRemove(key, out _); }
        });
        return id;
    }
}
