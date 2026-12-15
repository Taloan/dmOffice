using System.Globalization;
using DmOffice.Chat;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Pim;
using DmOffice.Sdk;

namespace DmOffice.Plugins;

// Kennung pimext (2.3): Kalender und Aufgaben für Plugins (K1-K7, docs Konzept „Projekte als Plugin“). Die Dienste prüfen die Rechte
// selbst: Ein Plugin kommt nie weiter als der Benutzer, für den es handelt. Der Kern (Projekte) nutzt dieselben Klassen ohne Schalter
// (Gated = false); Plugins bekommen sie über DI mit Schalter (Gated = true) - ist pimext aus, werfen sie.

/// <summary>Dienst, der für Plugins am Schalter pimext hängt.</summary>
public interface IGatedService { bool Gated { get; set; } }

/// <summary>Gemeinsame Prüfung: pimext für Plugins freigeschaltet?</summary>
internal static class PimGate
{
    public static void Check(bool gated)
    {
        if (gated && !Features.On(Features.PimExt)) throw new InvalidOperationException("Diese Schnittstelle ist in dieser Version nicht freigeschaltet.");
    }

    /// <summary>Für die Anmeldung als Schnittstelle der Plugins: mit Schalter.</summary>
    public static T Gated<T>(T service) where T : IGatedService { service.Gated = true; return service; }

    /// <summary>Gehört der Dienst eines Plugins zum Kern (dann ohne Schalter)?</summary>
    public static bool Core(object o) => o.GetType().Assembly == typeof(PimGate).Assembly;
}

/// <summary>
/// K3: verteilt Änderungen an Kalendern und Listen an die <see cref="IPimListener"/>. Jeder Empfänger bekommt ein Zeitbudget; wer
/// länger braucht, läuft im Hintergrund weiter, Fehler landen nur im Protokoll - CalDAV und Weboberfläche merken davon nichts.
/// Empfänger aus Plugins nur bei eingeschaltetem pimext, die des Kerns immer.
/// </summary>
public sealed class PimEventHub(IServiceProvider services, ILogger<PimEventHub> log)
{
    private static readonly AsyncLocal<string?> CurrentActor = new();
    private List<IPimListener>? _listeners;
    private readonly List<IPimListener> _extra = new();

    /// <summary>Wer in dieser Anfrage ändert (setzt die Middleware in Program.cs).</summary>
    public static string? Actor { get => CurrentActor.Value; set => CurrentActor.Value = value; }

    /// <summary>Wie lange auf einen Empfänger gewartet wird, bevor er im Hintergrund weiterläuft.</summary>
    internal TimeSpan Budget { get; set; } = TimeSpan.FromSeconds(2);

    /// <summary>Nur für Tests: Empfänger ohne DI anmelden.</summary>
    internal void Add(IPimListener l) { lock (_extra) _extra.Add(l); }
    internal void Remove(IPimListener l) { lock (_extra) _extra.Remove(l); }

    private List<IPimListener> Listeners()
    {
        _listeners ??= services.GetServices<IPimListener>().ToList();
        lock (_extra) return _listeners.Concat(_extra).ToList();
    }

    public void Raise(PimChange change)
    {
        List<IPimListener> all;
        try { all = Listeners(); }
        catch (Exception ex) { log.LogWarning(ex, "Empfänger für Kalenderänderungen nicht ladbar"); return; }
        foreach (var l in all)
        {
            if (change.Source != null && change.Source == l.Key) continue;
            if (!PimGate.Core(l) && !Features.On(Features.PimExt)) continue;
            var task = Task.Run(() => l.Changed(change));
            try
            {
                if (!task.Wait(Budget))
                {
                    log.LogWarning("Empfänger {Key} braucht für eine Kalenderänderung länger als {Budget} – läuft im Hintergrund weiter", l.Key, Budget);
                    _ = task.ContinueWith(t => log.LogWarning(t.Exception, "Empfänger {Key} ist an einer Kalenderänderung gescheitert", l.Key),
                        TaskContinuationOptions.OnlyOnFaulted);
                }
            }
            catch (AggregateException ex) { log.LogWarning(ex.InnerException ?? ex, "Empfänger {Key} ist an einer Kalenderänderung gescheitert", l.Key); }
        }
    }
}

/// <summary>Kurzwege für die Stellen im Kern, die Kalender und Listen ändern (Weboberfläche, CalDAV, Pukki).</summary>
public static class PimEvents
{
    /// <summary>Ein Eintrag (uri) einer Sammlung des Besitzers <paramref name="owner"/> hat sich geändert.</summary>
    public static void Changed(UserSpace owner, long collection, string? uri = null, string? source = null) =>
        owner.Home?.Events?.Raise(new PimChange(owner.User.Id, collection, uri, false, PimEventHub.Actor, source));

    /// <summary>Die Sammlung ist gelöscht.</summary>
    public static void Deleted(UserSpace owner, long collection, string? source = null) =>
        owner.Home?.Events?.Raise(new PimChange(owner.User.Id, collection, null, true, PimEventHub.Actor, source));
}

/// <summary>K2: wer eine Liste beansprucht. Beanspruchen aus Plugins zählt nur bei eingeschaltetem pimext.</summary>
public sealed class ListClaims(IServiceProvider services)
{
    private List<IListClaimer>? _all;

    public IListClaimer? Claimer(string ownerId, long collection)
    {
        if (collection <= 0) return null;
        _all ??= services.GetServices<IListClaimer>().ToList();
        foreach (var c in _all)
        {
            if (!PimGate.Core(c) && !Features.On(Features.PimExt)) continue;
            try { if (c.Claims(ownerId, collection)) return c; }
            catch (Exception) { /* ein fehlerhaftes Plugin beansprucht nichts */ }
        }
        return null;
    }

    public string? Of(string ownerId, long collection) => Claimer(ownerId, collection)?.Key;
}

/// <summary>K1: Kalender und Aufgabenlisten.</summary>
public sealed class PluginPim(Spaces spaces, ShareStore shares, ListClaims claims) : IPim, IGatedService
{
    public bool Gated { get; set; }

    public IPimSession For(HttpContext http, string source)
    {
        PimGate.Check(Gated);
        return new PimSession(spaces.Get(PluginUser.Id(http)), spaces, shares, claims, Key(source));
    }

    public IPimSession For(string userId, string source)
    {
        PimGate.Check(Gated);
        return new PimSession(spaces.Get(userId), spaces, shares, claims, Key(source));
    }

    private static string Key(string source) =>
        System.Text.RegularExpressions.Regex.IsMatch(source ?? "", "^[a-z][a-z0-9]{1,30}$") ? source! : throw new ArgumentException("Ungültiger Plugin-Schlüssel.");
}

internal sealed class PimSession(UserSpace me, Spaces spaces, ShareStore shares, ListClaims claims, string source) : IPimSession
{
    /// <summary>Eine sichtbare Sammlung: Besitzer und Rechte.</summary>
    private sealed record Ref(UserSpace Owner, Collection Coll, PimCollection View);

    public string UserId => me.User.Id;
    public TimeZoneInfo Zone => me.Zone;

    private PimCollection View(long id, UserSpace owner, Collection c, bool own, bool canWrite, bool showOnly) =>
        new(id, owner.User.Id, c.Id, c.Name, c.Color, c.Description, c.Components.Split(',', StringSplitOptions.RemoveEmptyEntries), own,
            canWrite && !Subscriptions.IsSubscribed(owner.Db, c.Id), showOnly, c.SyncToken, claims.Of(owner.User.Id, c.Id));

    public IReadOnlyList<PimCollection> Collections()
    {
        var list = PimStore.Collections(me.Db, PimStore.Calendar).Where(c => !PimStore.IsReserved(c))
            .Select(c => View(c.Id, me, c, true, true, false)).ToList();
        foreach (var (s, owner, c) in SharedLists.For(shares, spaces, me.User.Id))
            if (c.Kind == PimStore.Calendar && !PimStore.IsReserved(c))
                list.Add(View(-(long)s.Id, owner, c, false, !s.ReadOnly.Contains(me.User.Id), s.IsShowOnly(me.User.Id)));
        return list;
    }

    private Ref? Find(long id)
    {
        if (id > 0)
            return PimStore.Find(me.Db, id) is { Kind: PimStore.Calendar } c && !PimStore.IsReserved(c) ? new Ref(me, c, View(id, me, c, true, true, false)) : null;
        if (id == 0 || id < int.MinValue) return null;
        var s = shares.ById((int)-id);
        if (s == null || s.Folder != null || !s.Members.Contains(me.User.Id)) return null;
        UserSpace owner;
        try { owner = spaces.Get(s.Owner); } catch (KeyNotFoundException) { return null; }
        return PimStore.Find(owner.Db, s.Collection) is { Kind: PimStore.Calendar } oc && !PimStore.IsReserved(oc)
            ? new Ref(owner, oc, View(id, owner, oc, false, !s.ReadOnly.Contains(me.User.Id), s.IsShowOnly(me.User.Id))) : null;
    }

    private Ref Need(long id) => Find(id) ?? throw new KeyNotFoundException("Kalender oder Liste nicht gefunden.");

    private Ref Writable(long id)
    {
        var r = Need(id);
        return r.View.CanWrite ? r : throw new UnauthorizedAccessException("Nur lesbar.");
    }

    private Ref Own(long id)
    {
        var r = Need(id);
        return r.View.Own ? r : throw new UnauthorizedAccessException("Das kann nur der Besitzer.");
    }

    public PimCollection? Collection(long id) => Find(id)?.View;

    public PimCollection CreateCollection(string name, string? color, string? description, string components = "VTODO")
    {
        var parts = (components ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (parts.Length == 0 || parts.Any(p => p is not ("VEVENT" or "VTODO"))) throw new ArgumentException("Erlaubt sind VEVENT und VTODO.");
        var n = name?.Trim() is { Length: > 0 } t ? t[..Math.Min(t.Length, 200)] : throw new ArgumentException("Der Name fehlt.");
        // Erst die Standardsammlungen: sonst wäre die neue die einzige und ließe sich nicht mehr löschen
        PimStore.EnsureDefaults(me.Db);
        var c = PimStore.CreateCollection(me.Db, PimStore.Calendar, Guid.NewGuid().ToString("N")[..12], n, color, string.Join(",", parts.Distinct()));
        if (description is { Length: > 0 }) PimStore.UpdateCollection(me.Db, c.Id, null, null, description);
        return Need(c.Id).View;
    }

    public void UpdateCollection(long id, string? name, string? color, string? description)
    {
        var r = Own(id);
        PimStore.UpdateCollection(me.Db, r.Coll.Id, name?.Trim() is { Length: > 0 } n ? n[..Math.Min(n.Length, 200)] : null, color, description);
        PimEvents.Changed(me, r.Coll.Id, null, source);
    }

    public void DeleteCollection(long id)
    {
        var r = Own(id);
        var db = me.Db;
        // Wie DELETE /api/pim/collections/{id}
        if (PimStore.Collections(db, r.Coll.Kind).Count <= 1) throw new ArgumentException("Die letzte Sammlung bleibt.");
        if (Graph.IsLinked(db, r.Coll.Id)) throw new ArgumentException("Mit Microsoft verbunden – in den Einstellungen des E-Mail-Kontos abschalten.");
        PimStore.DeleteCollection(db, r.Coll.Id);
        Subscriptions.Remove(db, r.Coll.Id);
        Lists.Remove(db, r.Coll.Id);
        CalendarKinds.Remove(db, r.Coll.Id);
        CalendarReminders.Remove(db, r.Coll.Id);
        shares.Forget(me.User.Id, r.Coll.Id);
        PimEvents.Deleted(me, r.Coll.Id, source);
    }

    private static PimItem Item(DavObject o) => new(o.Uri, o.Uid, o.Component, o.Etag, o.Data);

    public IReadOnlyList<PimItem> Items(long id, string? component = null)
    {
        var r = Need(id);
        return PimStore.Objects(r.Owner.Db, r.Coll.Id).Where(o => component == null || o.Component == component).Select(Item).ToList();
    }

    public PimItem? Item(long id, string uri) => Find(id) is { } r && PimStore.Object(r.Owner.Db, r.Coll.Id, uri) is { } o ? Item(o) : null;

    public string Put(long id, string uri, string data, string? ifMatch = null, string? ifNoneMatch = null)
    {
        var r = Writable(id);
        if (data == null || System.Text.Encoding.UTF8.GetByteCount(data) > DavServer.MaxPimObject) throw new ArgumentException("Eintrag zu groß.");
        string etag;
        try { etag = PimStore.Put(r.Owner.Db, r.Coll, uri, data, ifMatch, ifNoneMatch, me.Zone); }
        catch (PreconditionFailedException) { throw new InvalidOperationException("precondition"); }
        PimEvents.Changed(r.Owner, r.Coll.Id, uri, source);
        return etag;
    }

    public bool Delete(long id, string uri, string? ifMatch = null)
    {
        var r = Writable(id);
        bool done;
        try { done = PimStore.Delete(r.Owner.Db, r.Coll, uri, ifMatch); }
        catch (PreconditionFailedException) { throw new InvalidOperationException("precondition"); }
        if (done) PimEvents.Changed(r.Owner, r.Coll.Id, uri, source);
        return done;
    }

    public string NewUri() => PimStore.NewUri(".ics");
}

/// <summary>K5: Freigaben eigener Listen und Ordner.</summary>
public sealed class PluginSharing(Spaces spaces, ShareStore shares, FolderShareStore folders, UserStore users) : ISharing, IGatedService
{
    public bool Gated { get; set; }

    public ISharingSession For(HttpContext http) { PimGate.Check(Gated); return new Session(spaces.Get(PluginUser.Id(http)), shares, folders, users); }

    public ISharingSession For(string userId) { PimGate.Check(Gated); return new Session(spaces.Get(userId), shares, folders, users); }

    private sealed class Session(UserSpace me, ShareStore shares, FolderShareStore folders, UserStore users) : ISharingSession
    {
        private Collection OwnList(long id) =>
            id > 0 && PimStore.Find(me.Db, id) is { Kind: PimStore.Calendar } c && !PimStore.IsReserved(c) ? c : throw new KeyNotFoundException("Kalender oder Liste nicht gefunden.");

        private (List<string> Members, List<string> ReadOnly) Clean(IEnumerable<string> members, IEnumerable<string>? readOnly)
        {
            var m = (members ?? []).Where(x => x != me.User.Id && users.ById(x) != null).Distinct().ToList();
            return (m, (readOnly ?? []).Where(m.Contains).Distinct().ToList());
        }

        public IReadOnlyList<ShareMember> ListMembers(long collection)
        {
            var c = OwnList(collection);
            return shares.Of(me.User.Id, c.Id) is { } s ? s.Members.Select(x => new ShareMember(x, s.LevelOf(x))).ToList() : [];
        }

        public void ShareList(long collection, IEnumerable<string> members, IEnumerable<string>? readOnly = null)
        {
            var c = OwnList(collection);
            var (m, ro) = Clean(members, readOnly);
            shares.Set(me.User.Id, c.Id, m, ro);
        }

        private FileEntry OwnFolder(string path)
        {
            var p = FileStore.Normalize(path ?? "");
            if (p.Length == 0 || FileStore.InRoot(p, FileStore.ReservedRoot) || FileStore.InRoot(p, FileStore.SystemVault) || FileStore.InRoot(p, me.Settings.Notizi.Root))
                throw new KeyNotFoundException("Ordner nicht gefunden.");
            var f = FileStore.Get(me.Db, p);
            return f is { IsDir: true } && SharedFiles.Shareable(me.Db, f) ? f : throw new KeyNotFoundException("Ordner nicht gefunden.");
        }

        public IReadOnlyList<ShareMember> FolderMembers(string path)
        {
            var f = OwnFolder(path);
            return folders.Of(me.User.Id, f.FileId) is { } s ? s.Members.Select(x => new ShareMember(x, s.LevelOf(x))).ToList() : [];
        }

        public void ShareFolder(string path, IEnumerable<string> members, IEnumerable<string>? readOnly = null)
        {
            var f = OwnFolder(path);
            var (m, ro) = Clean(members, readOnly);
            folders.Set(me.User.Id, f.FileId, m, ro);
        }
    }
}

/// <summary>K6: Meldungen über Pukki.</summary>
public sealed class PukkiNotify(ChatStore chat, UserStore users, Spaces spaces, ShareStore shares) : IUserNotify, IGatedService
{
    public bool Gated { get; set; }

    public string Language(string userId)
    {
        PimGate.Check(Gated);
        try { return Pukki.WantsEnglish(spaces.Get(userId)) ? "en" : "de"; }
        catch (KeyNotFoundException) { return "de"; }
    }

    /// <summary>Sieht der Benutzer die Sammlung (Besitzer oder Mitglied der Freigabe)?</summary>
    private bool Sees(string userId, PimItemRef r) =>
        r.OwnerId == userId || shares.Of(r.OwnerId, r.Collection) is { } s && s.Members.Contains(userId);

    public void Notify(string userId, string text, IReadOnlyList<PimItemRef>? refs = null)
    {
        PimGate.Check(Gated);
        if (users.ById(userId) == null || string.IsNullOrWhiteSpace(text)) return;
        bool en = Language(userId) == "en";
        Pukki.Ensure(chat, userId, en);
        var room = chat.DirectRoom(userId, Pukki.Id) ?? chat.OpenDirect(userId, Pukki.Id);
        var list = (refs ?? []).Where(r => Sees(userId, r)).Take(10)
            .Select(r => new ChatRef(r.Task ? ChatRef.TypeTask : ChatRef.TypeEvent, r.OwnerId, r.Title, Mode: ChatRef.Show, Collection: r.Collection, Item: r.Uri)).ToList();
        chat.Post(Pukki.Id, room, text[..Math.Min(text.Length, 4000)], refs: list);
    }
}

/// <summary>K7: Abwesenheit (ganztägig belegte Tage).</summary>
public sealed class PluginAbsence(Spaces spaces) : IAbsence, IGatedService
{
    public bool Gated { get; set; }

    /// <summary>Eigene Kalender, die für Abwesenheit zählen: Termine, nicht reserviert, normal, nicht abonniert, nicht verknüpft.</summary>
    private static List<Collection> Calendars(UserSpace space) =>
        PimStore.Collections(space.Db, PimStore.Calendar)
            .Where(c => c.Components.Contains("VEVENT") && !PimStore.IsReserved(c) && CalendarKinds.Of(space.Db, c.Id) == CalendarKinds.Normal
                && !Subscriptions.IsSubscribed(space.Db, c.Id) && !Graph.IsLinked(space.Db, c.Id))
            .ToList();

    private static DateOnly Date(string? s) =>
        DateOnly.TryParseExact((s ?? "").Length >= 10 ? s![..10] : "", "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : DateOnly.MinValue;

    public IReadOnlyList<DateSpan> Spans(string userId, DateOnly from, DateOnly to)
    {
        PimGate.Check(Gated);
        UserSpace space;
        try { space = spaces.Get(userId); } catch (KeyNotFoundException) { return []; }
        var cals = Calendars(space).Select(c => c.Id).ToList();
        if (cals.Count == 0) return [];
        var spans = CalendarModel.Events(space, from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc), to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc), cals)
            .Where(e => e.AllDay && e.Busy)
            .Select(e => (S: Date(e.Start), E: Date(e.End)))
            .Where(x => x.S != DateOnly.MinValue && x.E > x.S)
            .OrderBy(x => x.S).ToList();
        // Überlappende zusammenfassen
        var merged = new List<(DateOnly S, DateOnly E)>();
        foreach (var x in spans)
            if (merged.Count > 0 && x.S <= merged[^1].E) merged[^1] = (merged[^1].S, x.E > merged[^1].E ? x.E : merged[^1].E);
            else merged.Add(x);
        return merged.Select(x => new DateSpan(x.S, x.E)).ToList();
    }

    public PimItemRef Add(HttpContext http, DateOnly from, DateOnly to, string title)
    {
        PimGate.Check(Gated);
        var space = spaces.Get(PluginUser.Id(http));
        if (to <= from) to = from.AddDays(1);
        if (to.DayNumber - from.DayNumber > 366) throw new ArgumentException("Höchstens ein Jahr.");
        var name = title?.Trim() is { Length: > 0 } t ? t[..Math.Min(t.Length, 200)] : throw new ArgumentException("Der Titel fehlt.");
        PimStore.EnsureDefaults(space.Db);
        var cal = Calendars(space).FirstOrDefault() ?? throw new KeyNotFoundException("Kein eigener Kalender, in den sich die Abwesenheit eintragen lässt.");
        var vcal = CalendarModel.NewCalendar();
        var e = new Component("VEVENT");
        var uid = Guid.NewGuid().ToString("D").ToUpperInvariant();
        e.Set("UID", uid);
        e.Set("DTSTAMP", Ics.Stamp());
        e.Set("CREATED", Ics.Stamp());
        e.Set("LAST-MODIFIED", Ics.Stamp());
        e.Set("SUMMARY", Ics.Escape(name));
        e.Set("DTSTART", from.ToString("yyyyMMdd", CultureInfo.InvariantCulture)).With("VALUE", "DATE");
        e.Set("DTEND", to.ToString("yyyyMMdd", CultureInfo.InvariantCulture)).With("VALUE", "DATE");
        e.Set("TRANSP", "OPAQUE");
        vcal.Children.Add(e);
        var uri = uid + ".ics";
        PimStore.Put(space.Db, cal, uri, vcal.ToString(), ifNoneMatch: "*", zone: space.Zone);
        PimEvents.Changed(space, cal.Id, uri);
        return new PimItemRef(space.User.Id, cal.Id, uri, name, Task: false);
    }
}
