using System.Globalization;
using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice.Pim;

public sealed record EventDto(string Id, long Calendar, string Uri, string Etag, string? Uid, string Title, string? Location,
    string? Description, string Start, string End, bool AllDay, bool Recurring, string? RRule, string? RecurrenceId,
    string? Status, int? Reminder, bool Busy, List<string> Categories, string? Url, bool CanWrite = true,
    List<AttendeeDto>? Attendees = null, string? Organizer = null,
    /// <summary>Essensplan: sync_id der Rezeptnotiz (X-DM-RECIPE)</summary>
    string? Recipe = null,
    /// <summary>Alle relativen VALARMs (intern, für CalendarReminders)</summary>
    [property: System.Text.Json.Serialization.JsonIgnore] List<RemindRule>? Alarms = null,
    /// <summary>X-DM-NOREMIND: ausdrücklich keine Erinnerung (intern, für CalendarReminders)</summary>
    [property: System.Text.Json.Serialization.JsonIgnore] bool NoRemind = false,
    /// <summary>calremind: eigene Erinnerungen; null = Standard des Kalenders gilt (nur gefüllt, wenn eine Kennung an ist)</summary>
    List<RemindRule>? Reminders = null,
    /// <summary>calremshared: eigene Erinnerungen des Benutzers in einem geteilten, für ihn nur lesbaren Kalender; null = keine eigenen</summary>
    List<RemindRule>? MyReminders = null);

/// <summary>Teilnehmer eines Termins mit seiner Antwort (PARTSTAT): NEEDS-ACTION, ACCEPTED, TENTATIVE, DECLINED.</summary>
public sealed record AttendeeDto(string Email, string? Name, string Status);

public sealed class AttendeeInput
{
    public string Email { get; set; } = "";
    public string? Name { get; set; }
}

public sealed class EventInput
{
    public long Calendar { get; set; }
    /// <summary>Leer: neuer Termin.</summary>
    public string? Uri { get; set; }
    public string Title { get; set; } = "";
    public string? Location { get; set; }
    public string? Description { get; set; }
    /// <summary>ISO, UTC - bei ganztaegig nur das Datum (yyyy-MM-dd).</summary>
    public string Start { get; set; } = "";
    /// <summary>Bei ganztaegig: der Tag nach dem letzten Tag (wie in iCalendar).</summary>
    public string End { get; set; } = "";
    public bool AllDay { get; set; }
    /// <summary>RRULE ohne "RRULE:", z. B. FREQ=WEEKLY;BYDAY=MO. Null: bleibt; "": keine Serie.</summary>
    public string? RRule { get; set; }
    /// <summary>Die Wiederholung wurde ausdrücklich entfernt. Nötig an einem einzeln geänderten Vorkommen: Dessen Komponente hat keine
    /// eigene Regel, ein leeres RRule allein lässt die Serie dort bestehen.</summary>
    public bool DropRule { get; set; }
    /// <summary>RRule ist null und der Benutzer hat die bisherige Regel vor sich („Eigene Regel (bleibt)“): Passt sie nicht zum neuen
    /// Tag, wird nicht gespeichert, statt sie still umzuschreiben.</summary>
    public bool KeepRule { get; set; }
    public int? Reminder { get; set; }
    /// <summary>calremind: alle Erinnerungen (ersetzt Reminder); null = nicht geschickt. Aufgaben-Regeln (List) merkt PimApi.</summary>
    public List<RemindRule>? Reminders { get; set; }
    /// <summary>calremdefault: eigene Erinnerungen entfernen, der Standard des Kalenders gilt.</summary>
    public bool RemindDefault { get; set; }
    public bool Busy { get; set; } = true;
    public List<string>? Categories { get; set; }
    /// <summary>Essensplan: sync_id der Rezeptnotiz. Null: bleibt; "": kein Rezept.</summary>
    public string? Recipe { get; set; }
    /// <summary>series | instance - bei Serien: alle oder nur dieses Vorkommen.</summary>
    public string Scope { get; set; } = "series";
    /// <summary>Beginn des Vorkommens, das bearbeitet wurde (RECURRENCE-ID), ISO UTC. Fehlt er bei einer Serie, gilt das Vorkommen,
    /// das Start am nächsten liegt.</summary>
    public string? Instance { get; set; }
    /// <summary>Anderer Kalender: verschieben.</summary>
    public long? MoveTo { get; set; }
    /// <summary>ETag des geladenen Stands (aus dem GET). Gesetzt: nur speichern, wenn er noch gilt; sonst 409.</summary>
    public string? Etag { get; set; }
    /// <summary>Teilnehmer; null: unveraendert lassen, leer: keine.</summary>
    public List<AttendeeInput>? Attendees { get; set; }
    /// <summary>Mailkonto, das als Organisator einlaedt (null: das erste).</summary>
    public string? Account { get; set; }
    /// <summary>Einladungen bzw. Aenderungen an die Teilnehmer schicken.</summary>
    public bool Notify { get; set; } = true;

    internal EventInput Copy() => (EventInput)MemberwiseClone();
}

public sealed record TaskDto(string Id, long List, string Uri, string Etag, string? Uid, string Title, string? Description,
    string? Due, bool DueAllDay, string? Start, bool Completed, string? CompletedAt, int Priority, int Percent,
    string? Status, List<string> Categories, string? Parent, string Created,
    // Einkaufs- und Checklisten (Lists.cs): Artikel ohne Menge, Menge, Einheit, Abteilung
    string? Item = null, string? Qty = null, string? Unit = null, string? Section = null,
    // Zugewiesen an (Version 2): Benutzer-Id, X-DM-ASSIGNEE - nur jemand, mit dem die Liste geteilt ist
    string? Assignee = null
    );

public sealed class TaskInput
{
    public long List { get; set; }
    public string? Uri { get; set; }
    public string Title { get; set; } = "";
    public string? Description { get; set; }
    public string? Due { get; set; }
    public bool DueAllDay { get; set; } = true;
    public int Priority { get; set; }
    public bool Completed { get; set; }
    public int? Percent { get; set; }
    public List<string>? Categories { get; set; }
    public long? MoveTo { get; set; }
    /// <summary>ETag des geladenen Stands (aus dem GET). Gesetzt: nur speichern, wenn er noch gilt; sonst 409.</summary>
    public string? Etag { get; set; }
    /// <summary>Zugewiesen an (Version 2): Benutzer-Id; leer = niemand; null = unveraendert lassen.</summary>
    public string? Assignee { get; set; }
    /// <summary>Einkaufs-/Checkliste: Artikel, Menge, Einheit, Abteilung. Null: unveraendert lassen.</summary>
    public string? Item { get; set; }
    public string? Qty { get; set; }
    public string? Unit { get; set; }
    public string? Section { get; set; }
}

/// <summary>Termine und Aufgaben fuer die Weboberflaeche: lesen (Serien aufgeloest) und schreiben.</summary>
public static class CalendarModel
{
    private const string Prodid = "-//dmOffice//DE";

    // ---------------- Termine lesen ----------------

    public static List<EventDto> Events(UserSpace space, DateTime from, DateTime to, IEnumerable<long> calendars) => Events(space, from, to, calendars, null);

    /// <param name="budget">Gemeinsames Budget mehrerer Aufrufe einer Anfrage; ohne: eigenes Budget.</param>
    internal static List<EventDto> Events(UserSpace space, DateTime from, DateTime to, IEnumerable<long> calendars, SeriesBudget? budget)
    {
        var zone = space.Zone;
        var result = new List<EventDto>();
        budget ??= new SeriesBudget(SeriesLimit.PerRequest);
        foreach (var obj in PimStore.InRange(space.Db, calendars, "VEVENT", from, to))
        {
            Component cal;
            try { cal = Ics.Parse(obj.Data).First(r => r.Name == "VCALENDAR"); }
            catch { continue; }
            ObjectEvents(obj, cal, zone, from, to, result, budget);
        }
        return result.OrderBy(e => e.Start).ToList();
    }

    /// <summary>
    /// Terminsuche ohne Zeitgrenze: Alle Wörter müssen in Titel, Ort, Beschreibung, Kategorien, Teilnehmern oder Organisator
    /// stehen. Je Termin ein Treffer; bei einer Serie das nächste Vorkommen ab jetzt, sonst das letzte.
    /// </summary>
    public static List<EventDto> Search(UserSpace space, IEnumerable<long> calendars, string query, DateTime now, int limit = 200)
    {
        var words = query.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (words.Length == 0) return new();
        var zone = space.Zone;
        var hits = new List<EventDto>();
        var budget = new SeriesBudget(SeriesLimit.PerRequest);
        foreach (var obj in PimStore.InRange(space.Db, calendars, "VEVENT", null, null))
        {
            // Schneller Vorfilter auf dem Rohtext (Zeilen entfaltet), genau geprüft wird an den Feldern
            var raw = obj.Data.Replace("\r\n ", "").Replace("\n ", "").Replace("\r\n\t", "").Replace("\n\t", "");
            if (!words.All(w => raw.Contains(w, StringComparison.OrdinalIgnoreCase))) continue;
            Component cal;
            try { cal = Ics.Parse(obj.Data).First(r => r.Name == "VCALENDAR"); }
            catch { continue; }
            var events = cal.Of("VEVENT").ToList();
            if (!events.Any(e => Matches(e, words))) continue;
            var master = events.FirstOrDefault(e => e.Get("RECURRENCE-ID") == null) ?? events.FirstOrDefault();
            if (master == null) continue;
            if (master.Get("RRULE") == null && master.Get("RDATE") == null)
            {
                foreach (var e in events)
                    if (Matches(e, words) && Dto(obj, e, zone, null, OwnPlace(events, e, zone), false) is { } d) hits.Add(d);
                continue;
            }
            var next = new List<EventDto>();
            ObjectEvents(obj, cal, zone, now, now.AddYears(5), next, budget);
            var hit = next.Where(e => ParseIso(e.End, out _) > now).OrderBy(e => e.Start).FirstOrDefault();
            if (hit == null)
            {
                var past = new List<EventDto>();
                ObjectEvents(obj, cal, zone, now.AddYears(-5), now, past, budget);
                hit = past.OrderBy(e => e.Start).LastOrDefault();
            }
            hit ??= Dto(obj, master, zone, null, StartPlace(events, master, zone), true);
            if (hit != null) hits.Add(hit);
        }
        // Kommende zuerst (aufsteigend), dann Vergangene (neueste zuerst)
        var upcoming = hits.Where(e => ParseIso(e.End, out _) > now).OrderBy(e => e.Start, StringComparer.Ordinal);
        var earlier = hits.Where(e => ParseIso(e.End, out _) <= now).OrderByDescending(e => e.Start, StringComparer.Ordinal);
        return upcoming.Concat(earlier).Take(limit).ToList();
    }

    private static bool Matches(Component e, string[] words)
    {
        var text = string.Join("\n", new[] { e.Text("SUMMARY"), e.Text("LOCATION"), e.Text("DESCRIPTION"),
                string.Join(",", e.All("CATEGORIES").Select(p => Ics.Unescape(p.Value))) }
            .Concat(e.All("ATTENDEE").Concat(e.All("ORGANIZER")).SelectMany(a => new[] { a.Param("CN"), Mail.Invites.Mailto(a) }))
            .Where(x => !string.IsNullOrEmpty(x)));
        return words.All(w => text.Contains(w, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>Der Termin eines Objekts (Hauptkomponente, ohne Vorkommen) - für die Erinnerungen, die an ihm gelten.</summary>
    public static EventDto? MasterOf(DavObject obj, TimeZoneInfo zone)
    {
        Component cal;
        try { cal = Ics.Parse(obj.Data).First(r => r.Name == "VCALENDAR"); }
        catch { return null; }
        var events = cal.Of("VEVENT").ToList();
        var master = events.FirstOrDefault(e => e.Get("RECURRENCE-ID") == null) ?? events.FirstOrDefault();
        return master == null ? null : Dto(obj, master, zone, null, null, master.Get("RRULE") != null || master.Get("RDATE") != null);
    }

    /// <summary>Vorkommen eines gespeicherten Termins im Zeitraum (Serien ausgerechnet).</summary>
    private static void ObjectEvents(DavObject obj, Component cal, TimeZoneInfo zone, DateTime from, DateTime to, List<EventDto> result, SeriesBudget budget)
    {
        {
            var events = cal.Of("VEVENT").ToList();
            var master = events.FirstOrDefault(e => e.Get("RECURRENCE-ID") == null) ?? events.FirstOrDefault();
            if (master == null) return;

            if (master.Get("RRULE") == null && master.Get("RDATE") == null)
            {
                foreach (var e in events)
                    if (Dto(obj, e, zone, null, OwnPlace(events, e, zone), false) is { } d && Overlaps(d, from, to)) result.Add(d);
                return;
            }

            // Serie: Vorkommen mit Ical.Net ausrechnen (begrenzt), Felder aus dem eigenen Leser
            try
            {
                var ical = Ical.Net.Calendar.Load(obj.Data);
                var occurrences = SeriesLimit.Occurrences(ical, from.AddDays(-1), to.AddDays(1), budget)
                    ?? throw new InvalidOperationException("Serie nicht ausrechenbar");
                foreach (var occ in occurrences)
                {
                    if (occ.Source is not Ical.Net.CalendarComponents.CalendarEvent src) continue;
                    var start = occ.Period.StartTime;
                    var end = occ.Period.EffectiveEndTime ?? start.Add(src.EffectiveDuration);
                    var sourceComp = src.RecurrenceId != null
                        ? events.FirstOrDefault(e => Ics.Time(e.Get("RECURRENCE-ID"), zone, out _) is DateTime rid && Math.Abs((rid - Instant(src.RecurrenceId, zone)).TotalSeconds) < 1) ?? master
                        : master;
                    bool allDay = !start.HasTime;
                    DateTime s = Instant(start, zone);
                    DateTime en = Instant(end, zone);
                    // RECURRENCE-ID: das Vorkommen, wie es nach der Regel laege - in der Zeitform der Serie, nicht der des Vorkommens
                    var rid2 = src.RecurrenceId != null ? (Instant(src.RecurrenceId, zone), !src.RecurrenceId.HasTime) : (s, allDay);
                    if (Dto(obj, sourceComp, zone, (s, en, allDay), rid2, true, master) is { } d && Overlaps(d, from, to)) result.Add(d);
                }
            }
            catch
            {
                // Ein fehlerhafter Termin darf die uebrigen nicht mitnehmen.
                try { if (Dto(obj, master, zone, null, StartPlace(events, master, zone), true) is { } d) result.Add(d); }
                catch (Exception e) when (e is FormatException or OverflowException or ArgumentException or InvalidOperationException) { }
            }
        }
    }

    /// <summary>Eine Zeit von Ical.Net als Zeitpunkt wie <see cref="Ics.Time"/>: ganztägig Mitternacht UTC, schwebende Zeit (ohne Zone) in der des Benutzers.</summary>
    private static DateTime Instant(Ical.Net.DataTypes.CalDateTime t, TimeZoneInfo zone) =>
        !t.HasTime ? DateTime.SpecifyKind(t.Value.Date, DateTimeKind.Utc) : t.TzId == null ? Ics.ToUtc(t.Value, zone) : t.AsUtc;

    /// <summary>
    /// Mehrere Termine in einem Objekt ohne Wiederholung (Einladung zu einzelnen Terminen einer fremden Serie): Der Platz in der Serie
    /// unterscheidet sie, damit Ändern und Löschen den richtigen treffen.
    /// </summary>
    private static (DateTime At, bool DateOnly)? OwnPlace(List<Component> events, Component e, TimeZoneInfo zone) =>
        events.Count > 1 && Ics.Time(e.Get("RECURRENCE-ID"), zone, out var allDay) is DateTime at ? (at, allDay) : null;

    /// <summary>
    /// Der Platz der Serie selbst, wenn sich ihre Vorkommen nicht ausrechnen lassen: ihr Beginn, damit „Nur diesen“ nicht die ganze Serie
    /// trifft. Null, wenn dieses Vorkommen abgesagt oder einzeln geändert ist - dann steht der Eintrag für kein bestimmtes.
    /// </summary>
    private static (DateTime At, bool DateOnly)? StartPlace(List<Component> events, Component master, TimeZoneInfo zone)
    {
        if (Ics.Time(master.Get("DTSTART"), zone, out var allDay) is not DateTime at) return null;
        var gone = master.All("EXDATE").SelectMany(p => p.Value.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(v =>
        {
            var one = new Prop(p.Name, v);
            one.Params.AddRange(p.Params);
            return one;
        })).Concat(events.Select(e => e.Get("RECURRENCE-ID")).OfType<Prop>());
        return gone.Any(p => Ics.Time(p, zone, out _) == at) ? null : (at, allDay);
    }

    /// <summary>Ganztaegiges als Mitternacht UTC - einen Tag Spielraum, die Oberflaeche schneidet selbst.</summary>
    private static bool Overlaps(EventDto e, DateTime from, DateTime to) =>
        ParseIso(e.Start, out _) < (e.AllDay ? to.AddDays(1) : to) && ParseIso(e.End, out _) > (e.AllDay ? from.AddDays(-1) : from);

    private static string Iso(DateTime t, bool dateOnly) =>
        dateOnly ? t.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : t.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);

    /// <param name="series">Hauptkomponente, wenn e ein Vorkommen einer Serie ist: Von ihr kommt die Regel, ein einzeln geändertes hat keine.</param>
    private static EventDto? Dto(DavObject obj, Component e, TimeZoneInfo zone, (DateTime S, DateTime E, bool AllDay)? occ, (DateTime At, bool DateOnly)? rid, bool recurring,
        Component? series = null)
    {
        DateTime start, end;
        bool allDay;
        if (occ is { } o) (start, end, allDay) = o;
        else
        {
            if (Ics.Time(e.Get("DTSTART"), zone, out allDay) is not DateTime s) return null;
            start = s;
            var en = Ics.Time(e.Get("DTEND"), zone, out _);
            if (en == null && e.Text("DURATION") is { } dur && PimStore.TryDuration(dur, out var d)) en = start + d;
            end = en ?? (allDay ? start.AddDays(1) : start.AddHours(1));
        }

        int? reminder = ReminderAlarm(e, out var before) != null ? (int)-before.TotalMinutes : null;

        var ridText = rid is { } r ? Iso(r.At, r.DateOnly) : null;
        return new EventDto(
            Id: obj.Collection + "/" + obj.Uri + (ridText != null ? "/" + ridText : ""),
            Calendar: obj.Collection, Uri: obj.Uri, Etag: obj.Etag, Uid: e.Text("UID"),
            Title: e.Text("SUMMARY") ?? "", Location: e.Text("LOCATION"), Description: e.Text("DESCRIPTION"),
            Start: Iso(start, allDay), End: Iso(end, allDay), AllDay: allDay, Recurring: recurring,
            RRule: (series ?? e).Get("RRULE")?.Value, RecurrenceId: ridText, Status: e.Text("STATUS"), Reminder: reminder,
            Busy: !string.Equals(e.Text("TRANSP"), "TRANSPARENT", StringComparison.OrdinalIgnoreCase),
            Categories: e.All("CATEGORIES").SelectMany(p => p.Value.Split(',')).Select(Ics.Unescape).Where(x => x.Length > 0).ToList(),
            Url: e.Text("URL"),
            Attendees: e.All("ATTENDEE").Select(a => new AttendeeDto(Mail.Invites.Mailto(a) ?? "", a.Param("CN"), (a.Param("PARTSTAT") ?? "NEEDS-ACTION").ToUpperInvariant()))
                .Where(a => a.Email.Length > 0).ToList() is { Count: > 0 } att ? att : null,
            Organizer: Mail.Invites.Mailto(e.Get("ORGANIZER")), Recipe: e.Text("X-DM-RECIPE"),
            Alarms: CalendarReminders.Alarms(e, allDay), NoRemind: CalendarReminders.NoRemind(e));
    }

    /// <summary>
    /// Teilnehmer setzen: bekannte behalten ihre Antwort, neue bekommen NEEDS-ACTION und RSVP. Mit Teilnehmern steht der
    /// Organisator (eigenes Mailkonto) im Termin; ohne Teilnehmer faellt ein eigener Organisator wieder weg.
    /// </summary>
    public static void ApplyAttendees(Component e, List<AttendeeInput> list, MailAccount? organizer, ICollection<string> mine)
    {
        var known = e.All("ATTENDEE").Where(a => Mail.Invites.Mailto(a) != null)
            .GroupBy(a => Mail.Invites.Mailto(a)!.ToLowerInvariant()).ToDictionary(g => g.Key, g => g.First());
        e.Remove("ATTENDEE");
        var seen = new HashSet<string>();
        foreach (var a in list)
        {
            var email = (a.Email ?? "").Trim();
            if (email.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase)) email = email[7..];
            if (!MimeKit.MailboxAddress.TryParse(email, out _) || !email.Contains('@') || !seen.Add(email.ToLowerInvariant())) continue;
            var p = new Prop("ATTENDEE", "mailto:" + email);
            var name = string.IsNullOrWhiteSpace(a.Name) ? known.GetValueOrDefault(email.ToLowerInvariant())?.Param("CN") : a.Name.Trim();
            if (!string.IsNullOrEmpty(name)) p.With("CN", name);
            p.With("ROLE", "REQ-PARTICIPANT");
            var status = known.GetValueOrDefault(email.ToLowerInvariant())?.Param("PARTSTAT") ?? "NEEDS-ACTION";
            p.With("PARTSTAT", status);
            if (status.Equals("NEEDS-ACTION", StringComparison.OrdinalIgnoreCase)) p.With("RSVP", "TRUE");
            e.Props.Add(p);
        }
        var org = Mail.Invites.Mailto(e.Get("ORGANIZER"));
        if (seen.Count == 0)
        {
            if (org == null || mine.Contains(org.ToLowerInvariant())) e.Remove("ORGANIZER");
            return;
        }
        if (org == null && organizer != null)
        {
            var o = new Prop("ORGANIZER", "mailto:" + organizer.Email);
            if (!string.IsNullOrEmpty(organizer.DisplayName)) o.With("CN", organizer.DisplayName);
            e.Props.Add(o);
        }
    }

    // ---------------- Termine schreiben ----------------

    private static void Writable(UserDb db, long collection)
    {
        if (Subscriptions.IsSubscribed(db, collection)) throw new InvalidOperationException("Abonnierter Kalender – nur lesbar.");
    }

    /// <summary>Hoechstlaenge von Titel und Ort - sehr lange Titel machten die Wochenansicht sekundenlang langsam.</summary>
    public const int MaxTitle = 1000;

    private static void CheckLength(string? title, string? location = null)
    {
        if (title?.Length > MaxTitle) throw new ArgumentException($"Der Titel ist zu lang (höchstens {MaxTitle} Zeichen).");
        if (location?.Length > MaxTitle) throw new ArgumentException($"Der Ort ist zu lang (höchstens {MaxTitle} Zeichen).");
    }

    public static string SaveEvent(UserSpace space, EventInput input)
    {
        CheckLength(input.Title, input.Location);
        Writable(space.Db, input.Calendar);
        if (input.MoveTo is long mt) Writable(space.Db, mt);
        var db = space.Db;
        var zone = space.Zone;
        var coll = PimStore.Find(db, input.Calendar) ?? throw new KeyNotFoundException("Kalender nicht gefunden.");
        var hasDefault = Features.On(Features.CalRemDefault) && CalendarReminders.DefaultOf(db, input.MoveTo ?? input.Calendar) != null;
        Component vcal;
        Component target;
        // Mehrere Termine ohne Wiederholung in einem Objekt: In einen anderen Kalender geht nur der gemeinte, dieser Rest bleibt
        Component? rest = null;
        // Einzeln geändertes Vorkommen, an dem eine Änderung der ganzen Serie vorgenommen wurde
        Component? over = null;
        List<Component> apart = [];
        string uri;
        string? etag = null;

        if (string.IsNullOrEmpty(input.Uri))
        {
            uri = PimStore.NewUri(".ics");
            vcal = NewCalendar();
            target = new Component("VEVENT");
            target.Set("UID", Guid.NewGuid().ToString("D"));
            target.Set("CREATED", Ics.Stamp());
            target.Set("SEQUENCE", "0");
            vcal.Children.Add(target);
            Fill(target, input, zone, hasDefault);
        }
        else
        {
            uri = input.Uri;
            var obj = PimStore.Object(db, coll.Id, uri) ?? throw new KeyNotFoundException("Termin nicht gefunden.");
            // Stand aus der Oberflaeche pruefen - sonst ueberschriebe sie Aenderungen vom Handy
            if (!string.IsNullOrEmpty(input.Etag) && input.Etag != obj.Etag) throw new PreconditionFailedException();
            // „Nur diesen“ in einen anderen Kalender: Die Serie bleibt, wo sie ist
            if (input.MoveTo is long apartTo && apartTo != coll.Id && OneOfSeries(obj.Data, input)) return MoveOccurrence(space, input, space, apartTo);
            etag = obj.Etag;
            vcal = Ics.Parse(obj.Data).First(r => r.Name == "VCALENDAR");
            var master = vcal.Of("VEVENT").FirstOrDefault(e => e.Get("RECURRENCE-ID") == null) ?? vcal.Of("VEVENT").First();
            bool recurring = master.Get("RRULE") != null || master.Get("RDATE") != null;
            // Unverändert mitgeschickte Regel: Sie wandert wie die nicht mitgeschickte mit, wenn sich der Tag ändert
            if (recurring && input.RRule is { Length: > 0 } sent && string.Equals(Bare(sent), master.Get("RRULE")?.Value, StringComparison.OrdinalIgnoreCase)) input.RRule = null;
            // Serie ohne Angabe des Vorkommens (App, andere Programme): Start gehört zu irgendeinem Vorkommen und ist nicht der neue
            // Beginn der Serie. Ausdrücklich zum Einzeltermin gemacht, gilt Start, wie er ist.
            var instance = !recurring ? null : !string.IsNullOrEmpty(input.Instance) ? input.Instance
                : input.RRule == "" && input.Scope != "instance" ? null : NearestInstance(obj, vcal, master, input, zone);

            if (recurring && input.Scope == "instance" && instance != null)
            {
                // Nur dieses Vorkommen: eigene Komponente mit RECURRENCE-ID
                target = FillOccurrence(vcal, master, instance, input, zone, hasDefault);
            }
            else if (recurring && instance != null)
            {
                // Ganze Serie, aber an einem Vorkommen bearbeitet: nur den Unterschied auf die Serie anwenden
                over = Override(vcal, master, instance, zone);
                var series = SeriesInput(input, obj, master, over, instance, zone, hasDefault, out var sameTimes, out var place);
                if (over != null)
                {
                    // Das bearbeitete Vorkommen bekommt die Änderung ebenfalls, seine übrigen Abweichungen bleiben
                    var own = input.Copy();
                    own.RRule = null;
                    Fill(over, own, zone, hasDefault);
                    over.Remove("RRULE");
                }
                target = master;
                var oldTimes = master.Props.Where(p => p.Name is "DTSTART" or "DTEND" or "DURATION").Select(p => CopyProp(p)!).ToList();
                Fill(target, series, zone, hasDefault);
                var oldStart = oldTimes.FirstOrDefault(p => p.Name == "DTSTART");
                var oldRule = master.Get("RRULE")?.Value;
                if (sameTimes)
                {
                    // Zeiten unverändert: auch in ihrer Form (Zone, UTC) - sonst verschöben sich Vorkommen über die Sommerzeit hinweg
                    master.Props.RemoveAll(p => p.Name is "DTSTART" or "DTEND" or "DURATION");
                    master.Props.AddRange(oldTimes);
                }
                else KeepForm(master, oldStart, series, zone);
                ShiftSeries(vcal, master, oldStart, oldRule, series.RRule, input.KeepRule, instance, place, over != null, zone);
            }
            else
            {
                // Mehrere Termine ohne Wiederholung in einem Objekt: den gemeinten, nicht immer den ersten
                target = recurring ? master : Meant(vcal, master, input, zone);
                Fill(target, input, zone, hasDefault);
                if (!recurring && input.MoveTo is long away && away != coll.Id) (vcal, rest) = Part(vcal, target);
            }
            // Wiederholung entfernt: Einzeln geänderte Vorkommen sind keine Ausnahmen mehr, sondern eigene Termine
            if (recurring && !Repeats(master)) apart = Detach(vcal, master);
            // Einladung eines anderen: SEQUENCE zaehlt nur der Organisator hoch (RFC 5546) - sonst hielte die eigene Kopie
            // seine naechste Aenderung fuer veraltet
            var invited = Invited(space, master);
            Touch(master, !invited);
            if (target != master) Touch(target, !invited);
            if (over != null) Touch(over, !invited);
        }

        if (input.Attendees != null)
        {
            var (organizer, mine) = Host(space, input);
            // An einem einzeln geänderten Vorkommen: dessen eigene Teilnehmer gelten nur dann für die Serie, wenn sie geändert wurden
            if (over == null || !SameAttendees(over, input.Attendees, mine)) ApplyAttendees(target, input.Attendees, organizer, mine);
            if (over != null) ApplyAttendees(over, input.Attendees, organizer, mine);
        }

        NeedZone(vcal, input, zone);

        var data = vcal.ToString();
        foreach (var single in apart)
        {
            // Vor der Serie gespeichert: Scheitert etwas, fehlt nichts
            var into = input.MoveTo is long other ? PimStore.Find(db, other) ?? throw new KeyNotFoundException("Kalender nicht gefunden.") : coll;
            var name = PimStore.NewUri(".ics");
            PimStore.Put(db, into, name, single.ToString(), zone: zone);
            DmOffice.Plugins.PimEvents.Changed(space, into.Id, name); // [feature:pimext]
        }
        if (input.MoveTo is long move && move != coll.Id)
        {
            var dest = PimStore.Find(db, move) ?? throw new KeyNotFoundException("Kalender nicht gefunden.");
            var there = PutMoved(db, dest, uri, data, zone);
            Remove(db, coll, uri, rest, zone);
            DmOffice.Plugins.PimEvents.Changed(space, coll.Id, uri); // [feature:pimext]
            DmOffice.Plugins.PimEvents.Changed(space, dest.Id, there); // [feature:pimext]
            return dest.Id + "/" + there;
        }
        PimStore.Put(db, coll, uri, data, ifMatch: etag, zone: zone);
        DmOffice.Plugins.PimEvents.Changed(space, coll.Id, uri); // [feature:pimext]
        return coll.Id + "/" + uri;
    }

    /// <summary>Wer mit diesem Termin einlädt, und unter welchen Adressen der Benutzer selbst teilnimmt.</summary>
    private static (MailAccount Organizer, HashSet<string> Mine) Host(UserSpace space, EventInput input)
    {
        var accounts = space.Settings.MailAccounts;
        // Ohne Mailkonto (Version 2): Organisator mit der internen Adresse - Einladungen an Benutzer dieses dmOffice gehen trotzdem
        var organizer = accounts.FirstOrDefault(a => a.Id == input.Account) ?? space.Settings.ActiveMailAccounts().FirstOrDefault()
            ?? new MailAccount { Email = InternalInvites.InternalAddress(space.User), DisplayName = space.User.DisplayName };
        return (organizer, accounts.Select(a => a.Email.ToLowerInvariant()).Append(InternalInvites.InternalAddress(space.User)).ToHashSet());
    }

    private static void NeedZone(Component vcal, EventInput input, TimeZoneInfo zone)
    {
        if (!input.AllDay && !vcal.Of("VTIMEZONE").Any(t => t.Text("TZID") == zone.Id) && zone != TimeZoneInfo.Utc)
            vcal.Children.Insert(0, Ics.Timezone(zone));
    }

    /// <summary>Meint die Eingabe nur ein Vorkommen der gespeicherten Serie?</summary>
    internal static bool OneOfSeries(string data, EventInput input)
    {
        if (input.Scope != "instance") return false;
        var vcal = Ics.Parse(data).First(r => r.Name == "VCALENDAR");
        return Repeats(vcal.Of("VEVENT").FirstOrDefault(e => e.Get("RECURRENCE-ID") == null) ?? vcal.Of("VEVENT").First());
    }

    /// <summary>
    /// Nur ein Vorkommen in einen anderen Kalender legen, auch in einer anderen Datenbank: Dort entsteht ein Einzeltermin mit eigener
    /// Kennung, in der Serie ist das Vorkommen ausgenommen (EXDATE). Alles Übrige der Serie bleibt im bisherigen Kalender.
    /// input.Instance nennt danach das Vorkommen, auch wenn die Anfrage es nicht genannt hat. Ergebnis: Kalender/Name des Einzeltermins.
    /// </summary>
    internal static string MoveOccurrence(UserSpace space, EventInput input, UserSpace into, long calendar)
    {
        CheckLength(input.Title, input.Location);
        Writable(space.Db, input.Calendar);
        Writable(into.Db, calendar);
        var zone = space.Zone;
        var coll = PimStore.Find(space.Db, input.Calendar) ?? throw new KeyNotFoundException("Kalender nicht gefunden.");
        var dest = PimStore.Find(into.Db, calendar) ?? throw new KeyNotFoundException("Kalender nicht gefunden.");
        var uri = input.Uri!;
        var obj = PimStore.Object(space.Db, coll.Id, uri) ?? throw new KeyNotFoundException("Termin nicht gefunden.");
        if (!string.IsNullOrEmpty(input.Etag) && input.Etag != obj.Etag) throw new PreconditionFailedException();
        var vcal = Ics.Parse(obj.Data).First(r => r.Name == "VCALENDAR");
        var master = vcal.Of("VEVENT").FirstOrDefault(e => e.Get("RECURRENCE-ID") == null) ?? vcal.Of("VEVENT").First();
        if (string.IsNullOrEmpty(input.Instance)) input.Instance = NearestInstance(obj, vcal, master, input, zone);

        var hasDefault = Features.On(Features.CalRemDefault) && CalendarReminders.DefaultOf(into.Db, dest.Id) != null;
        var one = FillOccurrence(vcal, master, input.Instance, input, zone, hasDefault);
        vcal.Children.Remove(one);
        one.Remove("RECURRENCE-ID");
        one.Set("UID", Guid.NewGuid().ToString("D"));
        one.Set("SEQUENCE", "0");
        Touch(one, false);
        if (input.Attendees != null)
        {
            var (organizer, mine) = Host(space, input);
            ApplyAttendees(one, input.Attendees, organizer, mine);
        }
        var single = NewCalendar();
        foreach (var tz in vcal.Of("VTIMEZONE")) single.Children.Add(Clone(tz));
        single.Children.Add(one);
        NeedZone(single, input, zone);
        Except(vcal, master, input.Instance, zone);
        Touch(master, !Invited(space, master));

        // Zuerst der Einzeltermin, dann die Serie: Scheitert etwas, fehlt nichts. Hat sich die Serie inzwischen geändert, geht er wieder weg
        var name = PimStore.NewUri(".ics");
        PimStore.Put(into.Db, dest, name, single.ToString(), ifNoneMatch: "*", zone: into.Zone);
        try { PimStore.Put(space.Db, coll, uri, vcal.ToString(), ifMatch: obj.Etag, zone: zone); }
        catch { PimStore.Delete(into.Db, dest, name); throw; }
        DmOffice.Plugins.PimEvents.Changed(space, coll.Id, uri); // [feature:pimext]
        DmOffice.Plugins.PimEvents.Changed(into, dest.Id, name); // [feature:pimext]
        return dest.Id + "/" + name;
    }

    /// <summary>Ein Vorkommen aus der Serie ausnehmen: EXDATE, ein etwaiges eigenes Vorkommen geht mit.</summary>
    private static void Except(Component vcal, Component master, string instance, TimeZoneInfo zone)
    {
        var when = ParseIso(instance, out var allDay);
        master.Props.Add(TimeProp("EXDATE", master.Get("DTSTART"), when, allDay, zone));
        vcal.Children.RemoveAll(e => e.Name == "VEVENT" && e.Get("RECURRENCE-ID") is { } p && Ics.Time(p, zone, out _) == when);
    }

    /// <summary>Einen Termin aus dem Kalender nehmen; was sonst noch in seinem Objekt steht (rest), bleibt.</summary>
    internal static void Remove(UserDb db, Collection coll, string uri, Component? rest, TimeZoneInfo zone)
    {
        if (rest == null) PimStore.Delete(db, coll, uri);
        else PimStore.Put(db, coll, uri, rest.ToString(), zone: zone);
    }

    /// <summary>
    /// Einen verschobenen Termin in den Zielkalender schreiben. Dort kann schon ein Objekt mit derselben Kennung liegen (Termine, die
    /// vorher aus demselben Objekt kamen): Dann kommt er dazu, statt es zu ersetzen. Ergebnis: Name des Objekts im Zielkalender.
    /// </summary>
    internal static string PutMoved(UserDb db, Collection dest, string uri, string data, TimeZoneInfo zone)
    {
        var moved = Ics.Parse(data).First(r => r.Name == "VCALENDAR");
        var events = moved.Of("VEVENT").ToList();
        var there = events[0].Text("UID") is { Length: > 0 } uid ? PimStore.ByUid(db, dest.Id, uid) : null;
        if (there == null)
        {
            // Der Name gehört im Zielkalender einem anderen Termin
            if (PimStore.Object(db, dest.Id, uri) != null) uri = PimStore.NewUri(".ics");
            PimStore.Put(db, dest, uri, data, ifNoneMatch: "*", zone: zone);
            return uri;
        }

        var into = Ics.Parse(there.Data).First(r => r.Name == "VCALENDAR");
        var present = into.Of("VEVENT").ToList();
        static bool IsSeries(List<Component> all) => all.Any(e => e.Get("RECURRENCE-ID") == null && Repeats(e));
        // Dieselbe Serie liegt schon dort: Die verschobene gilt
        if (IsSeries(events) && IsSeries(present))
        {
            // Unter dem Namen, den sie dort hat: Dieselbe Kennung gibt es in einem Kalender nur einmal
            PimStore.Put(db, dest, there.Uri, data, ifMatch: there.Etag, zone: zone);
            return there.Uri;
        }
        if (events.Concat(present).Any(Repeats))
        {
            // Eine Serie und ein einzelner Termin passen nicht in ein Objekt: Der verschobene bekommt eine eigene Kennung
            var own = Guid.NewGuid().ToString("D");
            foreach (var e in events) e.Set("UID", own);
            if (events.Count == 1) events[0].Remove("RECURRENCE-ID");
            uri = PimStore.NewUri(".ics");
            PimStore.Put(db, dest, uri, moved.ToString(), ifNoneMatch: "*", zone: zone);
            return uri;
        }

        foreach (var e in events)
        {
            // Derselbe Termin liegt schon dort: Der verschobene gilt
            var place = Ics.Time(e.Get("RECURRENCE-ID"), zone, out _);
            into.Children.RemoveAll(c => c.Name == "VEVENT" && Ics.Time(c.Get("RECURRENCE-ID"), zone, out _) == place);
            into.Children.Add(e);
        }
        foreach (var tz in moved.Of("VTIMEZONE").Where(t => !into.Of("VTIMEZONE").Any(x => x.Text("TZID") == t.Text("TZID"))).ToList()) into.Children.Insert(0, tz);
        PimStore.Put(db, dest, there.Uri, into.ToString(), ifMatch: there.Etag, zone: zone);
        return there.Uri;
    }

    /// <summary>Mehrere Termine ohne Wiederholung in einem Objekt trennen: vcal behält nur den gemeinten, Rest sind die übrigen (null: keine).</summary>
    private static (Component One, Component? Others) Part(Component vcal, Component target)
    {
        if (vcal.Of("VEVENT").Count() < 2) return (vcal, null);
        var rest = Clone(vcal);
        rest.Children.RemoveAt(vcal.Children.IndexOf(target));
        vcal.Children.RemoveAll(c => c.Name == "VEVENT" && c != target);
        return (vcal, rest);
    }

    /// <summary>Der gespeicherte Termin für einen Kalender in einer anderen Datenbank, dazu was im bisherigen bleibt. input: wie er gespeichert wurde.</summary>
    internal static (string Data, Component? Others) PartFor(string data, EventInput input, TimeZoneInfo zone)
    {
        var vcal = Ics.Parse(data).First(r => r.Name == "VCALENDAR");
        var master = vcal.Of("VEVENT").FirstOrDefault(e => e.Get("RECURRENCE-ID") == null) ?? vcal.Of("VEVENT").First();
        if (Repeats(master) || vcal.Of("VEVENT").Count() < 2) return (data, null);
        var (one, rest) = Part(vcal, Meant(vcal, master, input, zone));
        return (one.ToString(), rest);
    }

    /// <summary>Haupttermin ohne Wiederholung, neben dem weitere Termine (RECURRENCE-ID) im selben Objekt stehen; sonst null.</summary>
    internal static Component? MasterBeside(Component vcal) =>
        vcal.Of("VEVENT").FirstOrDefault(e => e.Get("RECURRENCE-ID") == null) is { } master && !Repeats(master) && vcal.Of("VEVENT").Count() > 1 ? master : null;

    public static void DeleteEvent(UserSpace space, long calendar, string uri, string? instance)
    {
        Writable(space.Db, calendar);
        var db = space.Db;
        var coll = PimStore.Find(db, calendar) ?? throw new KeyNotFoundException();
        if (instance == null)
        {
            // Haupttermin ohne Wiederholung: Die weiteren Termine im selben Objekt sind eigene und bleiben
            Component? rest = null;
            if (PimStore.Object(db, coll.Id, uri) is { } whole)
                try { if (Ics.Parse(whole.Data).First(r => r.Name == "VCALENDAR") is var all && MasterBeside(all) is { } one) rest = Part(all, one).Others; }
                catch (Exception) { /* nicht lesbar: ganz entfernen */ }
            Remove(db, coll, uri, rest, space.Zone);
            DmOffice.Plugins.PimEvents.Changed(space, coll.Id, uri); // [feature:pimext]
            return;
        }
        // Ein Vorkommen: EXDATE an der Serie, ein etwaiges eigenes Vorkommen entfernen
        var obj = PimStore.Object(db, coll.Id, uri) ?? throw new KeyNotFoundException();
        var vcal = Ics.Parse(obj.Data).First(r => r.Name == "VCALENDAR");
        var when = ParseIso(instance, out _);
        var master = vcal.Of("VEVENT").FirstOrDefault(e => e.Get("RECURRENCE-ID") == null);
        if (master == null || !Repeats(master))
        {
            // Mehrere Termine ohne Wiederholung in einem Objekt: nur den gemeinten entfernen
            if (vcal.Children.RemoveAll(e => e.Name == "VEVENT" && Ics.Time(e.Get("RECURRENCE-ID"), space.Zone, out _) == when) == 0) throw new KeyNotFoundException("Termin nicht gefunden.");
            if (vcal.Of("VEVENT").Any()) PimStore.Put(db, coll, uri, vcal.ToString(), ifMatch: obj.Etag, zone: space.Zone);
            else PimStore.Delete(db, coll, uri);
            DmOffice.Plugins.PimEvents.Changed(space, coll.Id, uri); // [feature:pimext]
            return;
        }
        Except(vcal, master, instance, space.Zone);
        Touch(master, !Invited(space, master));
        PimStore.Put(db, coll, uri, vcal.ToString(), ifMatch: obj.Etag, zone: space.Zone);
        DmOffice.Plugins.PimEvents.Changed(space, coll.Id, uri); // [feature:pimext]
    }

    /// <summary>Das einzeln geänderte Vorkommen (eigene Komponente) an diesem Platz der Serie.</summary>
    private static Component? Override(Component vcal, Component master, string instance, TimeZoneInfo zone)
    {
        var rid = ParseIso(instance, out var dateOnly);
        var value = TimeProp("RECURRENCE-ID", master.Get("DTSTART"), rid, dateOnly, zone).Value;
        return vcal.Of("VEVENT").FirstOrDefault(e => e.Get("RECURRENCE-ID") is { } p && (p.Value == value || Ics.Time(p, zone, out _) == rid));
    }

    /// <summary>
    /// Das einzeln geänderte Vorkommen, das jetzt zu dieser Zeit im Kalender steht. Liegt zur selben Zeit auch ein gewöhnliches
    /// Vorkommen, entscheidet der Titel.
    /// </summary>
    private static Component? ShownOverride(Component vcal, Component master, EventInput input, TimeZoneInfo zone)
    {
        var start = ParseIso(input.Start, out _);
        return vcal.Of("VEVENT").FirstOrDefault(e => e != master && e.Get("RECURRENCE-ID") != null
            && Ics.Time(e.Get("DTSTART"), zone, out var allDay) == start && allDay == input.AllDay
            && (Same(input.Title, e.Text("SUMMARY")) || !Same(input.Title, master.Text("SUMMARY"))));
    }

    private static bool Same(string? a, string? b) => (a ?? "").ReplaceLineEndings("\n") == (b ?? "").ReplaceLineEndings("\n");

    private static bool SameAttendees(Component e, List<AttendeeInput> list, ICollection<string> mine)
    {
        HashSet<string> Others(IEnumerable<string?> all) => all.Select(a => (a ?? "").Trim().ToLowerInvariant())
            .Select(a => a.StartsWith("mailto:") ? a[7..] : a).Where(a => a.Length > 0 && !mine.Contains(a)).ToHashSet();
        return Others(list.Select(a => a.Email)).SetEquals(Others(e.All("ATTENDEE").Select(a => Mail.Invites.Mailto(a))));
    }

    /// <summary>So weit um die angegebene Zeit wird nach dem gemeinten Vorkommen gesucht, in Tagen; der Reihe nach.</summary>
    private static readonly double[] InstanceWindows = [0.1, 1, 8, 32, 370, 1830];

    /// <summary>
    /// Welches Vorkommen der Serie gemeint ist, wenn die Anfrage es nicht nennt: das zur angegebenen Zeit, sonst das nächstgelegene.
    /// Lässt es sich nicht feststellen, wird nichts gespeichert - sonst verlöre die Serie ihren Beginn.
    /// </summary>
    private static string NearestInstance(DavObject obj, Component vcal, Component master, EventInput input, TimeZoneInfo zone)
    {
        // Der Titel des einzeln geänderten Vorkommens sagt eindeutig, dass es gemeint ist; sonst geht ein gewöhnliches zu derselben Zeit vor
        var over = ShownOverride(vcal, master, input, zone);
        var shown = over != null && Ics.Time(over.Get("RECURRENCE-ID"), zone, out var ridAllDay) is DateTime rid ? Iso(rid, ridAllDay) : null;
        if (shown != null && !Same(over!.Text("SUMMARY"), master.Text("SUMMARY")) && Same(input.Title, over.Text("SUMMARY"))) return shown;

        var start = ParseIso(input.Start, out _);
        DateTime Day(DateTime t, bool allDay) => allDay ? t.Date : Wall(t, zone).Date;
        // Wechsel zwischen ganztägig und Uhrzeit: nach Tagen vergleichen
        double Far(DateTime t, bool allDay) => Math.Abs((allDay == input.AllDay ? t - start : Day(t, allDay) - Day(start, input.AllDay)).TotalDays);

        // Der Beginn der Serie selbst zählt immer, auch wenn die Regel ihn nicht trifft
        if (Ics.Time(master.Get("DTSTART"), zone, out var masterAllDay) is not DateTime first) throw new ArgumentException(UnknownInstance);
        var (best, bestAllDay, far) = (first, masterAllDay, Far(first, masterAllDay));
        foreach (var days in InstanceWindows)
        {
            if (far == 0) break;
            HashSet<Ical.Net.DataTypes.Occurrence>? found;
            try
            {
                // Occurrences verändert die geladene Serie: je Zeitraum neu laden
                found = Ical.Net.Calendar.Load(obj.Data) is { } ical ? SeriesLimit.Occurrences(ical, start.AddDays(-days), start.AddDays(days)) : null;
            }
            catch (Exception) { found = null; }
            // Lässt sich die Serie nicht ausrechnen, zeigt die Oberfläche nur ihren ersten Termin: Der ist dann gemeint
            if (found == null) return shown ?? Iso(first, masterAllDay);
            foreach (var occ in found)
            {
                if (occ.Source is not Ical.Net.CalendarComponents.CalendarEvent { RecurrenceId: null }) continue;
                var at = occ.Period.StartTime;
                bool allDay = !at.HasTime;
                var t = Instant(at, zone);
                if (Far(t, allDay) is var f && f < far) (best, bestAllDay, far) = (t, allDay, f);
            }
            if (far <= days) break;
        }
        if (shown != null && far > 0) return shown;
        if (far > InstanceWindows[^1]) throw new ArgumentException(UnknownInstance);
        return Iso(best, bestAllDay);
    }

    private const string UnknownInstance = "Der Termin der Serie lässt sich nicht zuordnen. Die Serie bleibt unverändert.";

    /// <summary>
    /// Eine Änderung, die an einem Vorkommen vorgenommen wurde, als Eingabe für die ganze Serie: Beginn und Dauer um denselben
    /// Unterschied verändert, gerechnet in der Ortszeit der Serie. An einem einzeln geänderten Vorkommen (over) gelten nur die
    /// Felder, die sich gegenüber ihm geändert haben - seine übrigen Abweichungen gehen nicht auf die Serie über.
    /// </summary>
    /// <param name="place">Der neue Platz des Vorkommens in der Serie (UTC; ganztägig Mitternacht).</param>
    private static EventInput SeriesInput(EventInput input, DavObject obj, Component master, Component? over, string instance, TimeZoneInfo zone,
        bool hasDefault, out bool sameTimes, out DateTime place)
    {
        var series = input.Copy();
        var of = Dto(obj, master, zone, null, null, true) ?? throw new ArgumentException(UnknownInstance);
        var shown = over == null ? of : Dto(obj, over, zone, null, null, true) ?? of;

        // ---- Zeiten ----
        DateTime start = ParseIso(input.Start, out _), end = ParseIso(input.End, out _);
        if (end <= start) end = input.AllDay ? start.AddDays(1) : start.AddMinutes(30);
        DateTime ofStart = ParseIso(of.Start, out _), ofEnd = ParseIso(of.End, out _);
        DateTime shownStart = ParseIso(shown.Start, out _), shownEnd = ParseIso(shown.End, out _);
        // Wo das Vorkommen vor der Änderung lag
        var from = over == null ? ParseIso(instance, out _) : shownStart;

        bool sameKind = input.AllDay == shown.AllDay;
        // Wechsel zwischen ganztägig und Uhrzeit: Es gelten die Tage, wie der Benutzer sie sieht
        var tz = of.AllDay || !sameKind ? zone : SeriesZone(master.Get("DTSTART")!, zone);
        DateTime Local(DateTime t, bool allDay) => allDay ? t : Wall(t, tz);
        var length = Local(end, input.AllDay) - Local(start, input.AllDay);
        bool sameLength = sameKind && (end - start == shownEnd - shownStart || length == Local(shownEnd, shown.AllDay) - Local(shownStart, shown.AllDay));
        sameTimes = sameLength && start == from;
        // Ganztägig oder mit Uhrzeit: nur wenn das geändert wurde, sonst wie die Serie
        series.AllDay = sameKind ? of.AllDay : input.AllDay;
        var ofLength = Local(ofEnd, of.AllDay) - Local(ofStart, of.AllDay);
        if (sameLength || (sameKind && of.AllDay != input.AllDay)) length = ofLength;
        DateTime a = Local(start, input.AllDay), b = Local(from, shown.AllDay), m = Local(ofStart, of.AllDay);
        // Der Platz in der Serie wandert um denselben Unterschied wie das Vorkommen
        var was = ParseIso(instance, out var wasAllDay);
        var p = of.AllDay ? (wasAllDay ? was : Wall(was, zone)).Date : wasAllDay ? was.Date + m.TimeOfDay : Local(was, false);
        place = series.AllDay ? DateTime.SpecifyKind(p.Date + (a.Date - b.Date), DateTimeKind.Utc)
            : Ics.ToUtc(DateTime.SpecifyKind(sameKind ? p + (a - b) : p.Date + (a.Date - b.Date) + a.TimeOfDay, DateTimeKind.Unspecified), tz);
        if (sameTimes) (series.Start, series.End) = (of.Start, of.End);
        else if (series.AllDay)
        {
            var day = m.Date + (a.Date - b.Date);
            (series.Start, series.End) = (Iso(day, true), Iso(day + length, true));
        }
        else
        {
            var at = sameKind ? m + (a - b) : m.Date + (a.Date - b.Date) + a.TimeOfDay;
            (series.Start, series.End) = (Iso(Ics.ToUtc(at, tz), false), Iso(Ics.ToUtc(at + length, tz), false));
        }
        if (over == null) return series;

        // ---- Felder ----
        // Das Vorkommen hat keine eigene Regel: ein leerer Wert von dort beendet die Serie nur, wenn es ausdrücklich so gewählt wurde
        if (input.RRule == "" && !input.DropRule) series.RRule = null;
        if (Same(input.Title, shown.Title)) series.Title = of.Title;
        if (Same(input.Location, shown.Location)) series.Location = of.Location;
        if (Same(input.Description, shown.Description)) series.Description = of.Description;
        if (input.Busy == shown.Busy) series.Busy = of.Busy;
        if (input.Categories != null && input.Categories.SequenceEqual(shown.Categories)) series.Categories = null;
        if (input.Recipe != null && Same(input.Recipe, shown.Recipe)) series.Recipe = null;
        var alarms = Keys(shown.Alarms);
        if (input.RemindDefault ? alarms.Count == 0 && !shown.NoRemind
            : input.Reminders != null && Keys(CalendarReminders.Clean(input.Reminders).Where(r => CalendarReminders.Writable(r, input.AllDay))).SetEquals(alarms)
                && (alarms.Count > 0 || shown.NoRemind || !hasDefault))
        {
            (series.Reminders, series.RemindDefault, series.Reminder) = (null, false, of.Reminder);
        }
        else if (input.Reminder == shown.Reminder) series.Reminder = of.Reminder;
        return series;

        static HashSet<(int, bool)> Keys(IEnumerable<RemindRule>? rules) => (rules ?? []).Select(r => (r.Minutes, r.At)).ToHashSet();
    }

    /// <summary>Die Eingabe auf ein einzelnes Vorkommen anwenden: seine eigene Komponente (RECURRENCE-ID), vorhanden oder neu, ohne Regel.</summary>
    private static Component FillOccurrence(Component vcal, Component master, string instance, EventInput input, TimeZoneInfo zone, bool hasDefault)
    {
        var rid = ParseIso(instance, out var ridAllDay);
        var target = Override(vcal, master, instance, zone)
                     ?? NewOverride(vcal, master, TimeProp("RECURRENCE-ID", master.Get("DTSTART"), rid, ridAllDay, zone));
        input.RRule = null;
        Fill(target, input, zone, hasDefault);
        target.Remove("RRULE");
        return target;
    }

    private static Component NewOverride(Component vcal, Component master, Prop rid)
    {
        var o = new Component("VEVENT");
        foreach (var p in master.Props.Where(p => p.Name is not ("RRULE" or "EXDATE" or "RDATE" or "DTSTART" or "DTEND" or "DURATION")))
        {
            var copy = new Prop(p.Name, p.Value);
            copy.Params.AddRange(p.Params);
            o.Props.Add(copy);
        }
        o.Props.Add(rid);
        // Kopien - sonst aenderte die Erinnerung des Vorkommens auch die der Serie
        foreach (var alarm in master.Of("VALARM")) o.Children.Add(Clone(alarm));
        vcal.Children.Add(o);
        return o;
    }

    private static void Fill(Component e, EventInput input, TimeZoneInfo zone, bool hasDefault = false)
    {
        e.SetText("SUMMARY", input.Title);
        e.SetText("LOCATION", input.Location);
        e.SetText("DESCRIPTION", input.Description);

        var start = ParseIso(input.Start, out var sd);
        var end = ParseIso(input.End, out _);
        if (end <= start) end = input.AllDay ? start.AddDays(1) : start.AddMinutes(30);
        e.Remove("DURATION");
        if (input.AllDay)
        {
            e.Set("DTSTART", Ics.Date(start)).With("VALUE", "DATE");
            e.Set("DTEND", Ics.Date(end)).With("VALUE", "DATE");
        }
        else if (zone == TimeZoneInfo.Utc)
        {
            e.Set("DTSTART", Ics.Utc(start));
            e.Set("DTEND", Ics.Utc(end));
        }
        else
        {
            // Das zweite Auftreten der doppelten Stunde lässt sich als Ortszeit nicht schreiben: einzelne Termine dann in UTC, sonst verlören sie ihre Dauer
            void Time(string name, DateTime at)
            {
                var wall = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(at, DateTimeKind.Utc), zone);
                if (input.RRule == null && e.Get("RRULE") == null && Ics.ToUtc(wall, zone) != at) e.Set(name, Ics.Utc(at));
                else e.Set(name, Ics.Local(at, zone)).With("TZID", zone.Id);
            }
            Time("DTSTART", start);
            Time("DTEND", end);
        }

        if (input.RRule != null)
        {
            if (input.RRule.Length == 0) { e.Remove("RRULE"); e.Remove("RDATE"); e.Remove("EXDATE"); }
            else e.Set("RRULE", Bare(input.RRule));
        }

        if (input.Recipe != null)
        {
            e.Remove("X-DM-RECIPE");
            if (input.Recipe.Length > 0) e.Set("X-DM-RECIPE", Ics.Escape(input.Recipe));
        }

        if (input.Busy) e.Remove("TRANSP"); else e.Set("TRANSP", "TRANSPARENT");
        if (input.Categories != null)
        {
            e.Remove("CATEGORIES");
            if (input.Categories.Count > 0) e.Set("CATEGORIES", string.Join(",", input.Categories.Select(Ics.Escape)));
        }

        // calremind: alle relativen Alarme aus der Liste (Aufgaben-Regeln stehen nicht im Termin)
        if (Features.On(Features.CalRemind) && (input.Reminders != null || input.RemindDefault))
        {
            var rules = input.RemindDefault ? [] : CalendarReminders.Clean(input.Reminders).Where(r => CalendarReminders.Writable(r, input.AllDay)).ToList();
            CalendarReminders.WriteAlarms(e, rules, input.AllDay, input.Title);
            // Ausdrücklich keine: nur nötig, wenn sonst der Standard des Kalenders gälte
            CalendarReminders.SetNoRemind(e, !input.RemindDefault && rules.Count == 0 && input.Reminders != null
                && hasDefault);
            return;
        }
        // Nur den Alarm aendern, den Dto als Erinnerung zeigt - weitere (vom Handy) bleiben
        var existing = ReminderAlarm(e, out var current);
        if (input.Reminder is int min && min >= 0)
        {
            var trigger = min == 0 ? "-PT0M" : "-" + System.Xml.XmlConvert.ToString(TimeSpan.FromMinutes(min));
            if (existing == null)
            {
                var alarm = new Component("VALARM");
                alarm.Set("ACTION", "DISPLAY");
                alarm.Set("DESCRIPTION", Ics.Escape(input.Title.Length > 0 ? input.Title : "Erinnerung"));
                alarm.Set("TRIGGER", trigger);
                e.Children.Add(alarm);
            }
            else if (current != TimeSpan.FromMinutes(-min))
            {
                existing.Set("TRIGGER", trigger);
                existing.Remove("ACKNOWLEDGED");
            }
        }
        else if (existing != null) e.Children.Remove(existing);
    }

    /// <summary>Der Alarm, der als Erinnerung gilt: der erste mit relativer Zeit davor.</summary>
    private static Component? ReminderAlarm(Component e, out TimeSpan before)
    {
        foreach (var alarm in e.Of("VALARM"))
            if (alarm.Text("TRIGGER") is { } trig && PimStore.TryDuration(trig, out var t) && t <= TimeSpan.Zero)
            {
                before = t;
                return alarm;
            }
        before = TimeSpan.Zero;
        return null;
    }

    private static Prop? CopyProp(Prop? p)
    {
        if (p == null) return null;
        var copy = new Prop(p.Name, p.Value);
        copy.Params.AddRange(p.Params);
        return copy;
    }

    private static Component Clone(Component c)
    {
        var copy = new Component(c.Name);
        foreach (var p in c.Props) copy.Props.Add(CopyProp(p)!);
        foreach (var child in c.Children) copy.Children.Add(Clone(child));
        return copy;
    }

    /// <summary>Beginn und Ende in der Zeitform schreiben, die die Serie hatte (Zone, UTC, schwebend) - in der Zone des Benutzers
    /// verschöben sich Vorkommen nach der Zeitumstellung. Beim Wechsel zwischen ganztägig und Uhrzeit oder unbekannter Zone gilt die des Benutzers.</summary>
    private static void KeepForm(Component master, Prop? oldStart, EventInput series, TimeZoneInfo zone)
    {
        if (series.AllDay || oldStart == null || Ics.Time(oldStart, zone, out var wasAllDay) == null || wasAllDay) return;
        if (oldStart.Param("TZID") is { } id && Ics.Zone(id) == null) return;
        foreach (var name in new[] { "DTSTART", "DTEND" })
            if (Ics.Time(master.Get(name), zone, out _) is DateTime at)
                master.Props[master.Props.IndexOf(master.Get(name)!)] = TimeProp(name, oldStart, at, false, zone);
    }

    /// <summary>
    /// Serie als Ganzes verschoben: die Regel samt Ende, EXDATE, RDATE und die RECURRENCE-ID der Ausnahmen wandern mit - sonst tauchen
    /// abgesagte Termine wieder auf und einzeln geänderte stehen doppelt. Gerechnet wird in Ortszeit der Serie, so bleibt der Versatz
    /// über Sommer- und Winterzeit hinweg gleich. Auch beim Wechsel zwischen ganztägig und Uhrzeit.
    /// </summary>
    /// <param name="oldRule">Die bisherige Regel; sie wandert mit, wenn keine neue gewählt wurde (chosen).</param>
    /// <param name="keep">Die bisherige Regel nicht umschreiben (<see cref="EventInput.KeepRule"/>).</param>
    /// <param name="instance">Bisheriger Platz des bearbeiteten Vorkommens in der Serie, place der neue.</param>
    /// <param name="over">Das bearbeitete Vorkommen ist einzeln geändert.</param>
    private static void ShiftSeries(Component vcal, Component master, Prop? oldStart, string? oldRule, string? chosen, bool keep, string instance, DateTime place, bool over, TimeZoneInfo zone)
    {
        var newStart = master.Get("DTSTART");
        if (oldStart == null || newStart == null || !Repeats(master)) return;
        var same = oldStart.Value == newStart.Value && oldStart.Param("TZID") == newStart.Param("TZID") && oldStart.Param("VALUE") == newStart.Param("VALUE");
        if (same && chosen == null) return;
        if (Ics.Time(oldStart, zone, out var oldAllDay) is not DateTime before || Ics.Time(newStart, zone, out var newAllDay) is not DateTime after) return;
        TimeZoneInfo oldTz = SeriesZone(oldStart, zone), newTz = SeriesZone(newStart, zone);
        DateTime begin = Wall(before, oldTz), now = Wall(after, newTz), to = Wall(place, newTz), was = ParseIso(instance, out var wasAllDay);
        var from = oldAllDay ? (wasAllDay ? was : Wall(was, zone)).Date : wasAllDay ? was.Date + begin.TimeOfDay : Wall(was, oldTz);
        SeriesMove Move() => new(begin, from, oldAllDay, oldTz, to, newAllDay, newTz, over, keep && chosen == null);
        var move = Move();
        // Gewählt ist, wohin die bisherige Regel ohnehin wandert („Wöchentlich am Montag“ → „am Dienstag“): dann wandert alles mit
        bool follows = chosen == null;
        if (!follows && !same && oldRule != null)
            try { follows = string.Equals(move.Rule(oldRule), Bare(chosen!), StringComparison.OrdinalIgnoreCase); }
            catch (ArgumentException) { }
        if (follows)
        {
            var rules = chosen == null ? master.All("RRULE").ToList() : [];
            if (rules.Count > 0) rules[0].Value = move.Rule(rules[0].Value);
            foreach (var more in rules.Skip(1)) more.Value = Move().Rule(more.Value);
            Begin(move.Begin());
        }
        else
        {
            move = Move();
            Begin(SeriesMove.FirstDay(Bare(chosen!), now, to));
        }
        if (same) return;

        // Beginn und Ende der Serie in ihrer Zeitform
        void Begin(DateTime at)
        {
            if (at == now) return;
            foreach (var name in new[] { "DTSTART", "DTEND" })
                if (master.Get(name) is { } p && Ics.Time(p, zone, out _) is DateTime t)
                    master.Props[master.Props.IndexOf(p)] = TimeProp(name, newStart, Ics.ToUtc(Wall(t, newTz) + (at - now), newTz), newAllDay, zone);
        }

        Prop? Shift(string name, Prop value)
        {
            if (Ics.Time(value, zone, out var dateOnly) is not DateTime t) return null;
            // Tag ohne Uhrzeit an einer Serie mit Uhrzeit meint das Vorkommen dieses Tages, und umgekehrt
            var wall = dateOnly == oldAllDay ? Wall(t, oldTz) : dateOnly ? t.Date + from.TimeOfDay : Wall(t, zone).Date;
            var at = DateTime.SpecifyKind(move.Map(wall), DateTimeKind.Unspecified);
            var p = TimeProp(name, newStart, newAllDay ? DateTime.SpecifyKind(at.Date, DateTimeKind.Utc) : Ics.ToUtc(at, newTz), newAllDay, zone);
            if (value.Param("RANGE") is { } range) p.With("RANGE", range);
            return p;
        }

        // Auch mit mehreren Werten in einer Zeile; Zeiträume (RDATE;VALUE=PERIOD) bleiben, wie sie sind
        foreach (var name in new[] { "EXDATE", "RDATE" })
        {
            var all = master.All(name).ToList();
            if (all.Count == 0) continue;
            var shifted = new List<Prop>();
            foreach (var p in all)
                foreach (var v in p.Value.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                {
                    var single = new Prop(name, v);
                    single.Params.AddRange(p.Params);
                    shifted.Add(Shift(name, single) ?? single);
                }
            master.Remove(name);
            master.Props.AddRange(shifted);
        }

        foreach (var o in vcal.Of("VEVENT"))
        {
            if (o == master || o.Get("RECURRENCE-ID") is not { } rid) continue;
            if (Shift("RECURRENCE-ID", rid) is not { } moved) continue;
            o.Props[o.Props.IndexOf(rid)] = moved;
        }

        // Das verschobene Vorkommen steht nicht dort, wohin es gelegt wurde (hinter dem Ende der Serie, auf einem abgesagten Tag): nichts ändern
        if (follows && !over && from.Date != to.Date && !Stands(vcal, place, newAllDay ? TimeZoneInfo.Utc : zone)) throw new ArgumentException(SeriesMove.NotMovable);
    }

    /// <summary>Steht zu dieser Zeit ein Termin der Serie? Lässt sie sich nicht ausrechnen: ja.</summary>
    private static bool Stands(Component vcal, DateTime at, TimeZoneInfo zone)
    {
        try
        {
            if (Ical.Net.Calendar.Load(vcal.ToString()) is not { } ical || SeriesLimit.Occurrences(ical, at.AddDays(-1), at.AddDays(1)) is not { } found) return true;
            // Eine Stunde Spielraum: Zeiten in der Lücke der Zeitumstellung rechnet jeder anders
            return found.Any(o => Math.Abs((Instant(o.Period.StartTime, zone) - at).TotalHours) <= 1);
        }
        catch (Exception) { return true; }
    }

    private static bool Repeats(Component master) => master.Get("RRULE") != null || master.Get("RDATE") != null;

    private static string Bare(string rule) => rule.StartsWith("RRULE:", StringComparison.OrdinalIgnoreCase) ? rule[6..] : rule;

    /// <summary>Einzeln geänderte Vorkommen aus dem Objekt nehmen: je eines als Kalender mit eigener Kennung (abgesagte entfallen).</summary>
    private static List<Component> Detach(Component vcal, Component master)
    {
        var singles = new List<Component>();
        foreach (var o in vcal.Of("VEVENT").Where(e => e != master && e.Get("RECURRENCE-ID") != null).ToList())
        {
            vcal.Children.Remove(o);
            if (string.Equals(o.Text("STATUS"), "CANCELLED", StringComparison.OrdinalIgnoreCase)) continue;
            o.Remove("RECURRENCE-ID");
            o.Set("UID", Guid.NewGuid().ToString("D"));
            var own = NewCalendar();
            foreach (var tz in vcal.Of("VTIMEZONE")) own.Children.Add(Clone(tz));
            own.Children.Add(o);
            singles.Add(own);
        }
        return singles;
    }

    /// <summary>Objekt ohne Wiederholung mit mehreren Terminen: der gemeinte - nach seinem Platz, sonst nach Beginn oder Titel.</summary>
    private static Component Meant(Component vcal, Component master, EventInput input, TimeZoneInfo zone)
    {
        var events = vcal.Of("VEVENT").OrderBy(e => e == master ? 0 : 1).ToList();
        if (events.Count == 1) return master;
        if (!string.IsNullOrEmpty(input.Instance))
        {
            var at = ParseIso(input.Instance, out _);
            return events.FirstOrDefault(e => Ics.Time(e.Get("RECURRENCE-ID"), zone, out _) == at) ?? throw new KeyNotFoundException("Termin nicht gefunden.");
        }
        var start = ParseIso(input.Start, out _);
        return events.FirstOrDefault(e => Ics.Time(e.Get("DTSTART"), zone, out _) == start)
            ?? events.FirstOrDefault(e => Same(input.Title, e.Text("SUMMARY"))) ?? master;
    }

    /// <summary>Die Zone, in der eine Zeit der Serie gilt: ihre TZID, UTC, oder bei schwebender Zeit die eigene.</summary>
    private static TimeZoneInfo SeriesZone(Prop p, TimeZoneInfo zone)
    {
        var v = p.Value.Trim();
        if (p.Param("VALUE") == "DATE" || v.Length == 8 || v.EndsWith('Z')) return TimeZoneInfo.Utc;
        return Ics.Zone(p.Param("TZID")) ?? zone;
    }

    private static DateTime Wall(DateTime utc, TimeZoneInfo tz) => SeriesMove.Wall(utc, tz);

    private static void Touch(Component e, bool sequence = true)
    {
        e.Set("DTSTAMP", Ics.Stamp());
        e.Set("LAST-MODIFIED", Ics.Stamp());
        if (sequence) e.Set("SEQUENCE", ((int.TryParse(e.Text("SEQUENCE"), out var s) ? s : 0) + 1).ToString());
    }

    /// <summary>Termin aus einer Einladung: der Organisator ist jemand anderes.</summary>
    private static bool Invited(UserSpace space, Component master) =>
        Mail.Invites.Mailto(master.Get("ORGANIZER")) is { } org
        && !space.Settings.MailAccounts.Any(a => a.Email.Equals(org, StringComparison.OrdinalIgnoreCase));

    /// <summary>
    /// Ein Vorkommen der Serie als eigene Komponente (RECURRENCE-ID): die vorhandene oder eine neue aus der Serie, mit Beginn
    /// und Ende dieses Vorkommens. Fuer Antworten und Absagen, die nur einen Termin der Serie betreffen.
    /// </summary>
    internal static Component Occurrence(Component vcal, DateTime utc, TimeZoneInfo zone)
    {
        var master = vcal.Of("VEVENT").First(e => e.Get("RECURRENCE-ID") == null);
        if (vcal.Of("VEVENT").FirstOrDefault(e => e.Get("RECURRENCE-ID") is { } p && Ics.Time(p, zone, out _) == utc) is { } found) return found;
        var dtstart = master.Get("DTSTART");
        var start = Ics.Time(dtstart, zone, out var allDay) ?? utc;
        var end = Ics.Time(master.Get("DTEND"), zone, out _);
        if (end == null && master.Text("DURATION") is { } dur && PimStore.TryDuration(dur, out var d)) end = start + d;
        var o = NewOverride(vcal, master, TimeProp("RECURRENCE-ID", dtstart, utc, allDay, zone));
        o.Props.Add(TimeProp("DTSTART", dtstart, utc, allDay, zone));
        o.Props.Add(TimeProp("DTEND", dtstart, utc + ((end ?? start) - start), allDay, zone));
        return o;
    }

    /// <summary>RECURRENCE-ID/EXDATE in derselben Zeitform wie DTSTART der Serie.</summary>
    private static Prop TimeProp(string name, Prop? dtstart, DateTime utc, bool allDay, TimeZoneInfo zone)
    {
        if (allDay || dtstart?.Param("VALUE") == "DATE" || dtstart?.Value.Length == 8)
            return new Prop(name, Ics.Date(utc)).With("VALUE", "DATE");
        if (dtstart?.Param("TZID") is { } tzid && Ics.Zone(tzid) is { } tz)
            return new Prop(name, Ics.Local(utc, tz)).With("TZID", tzid);
        if (dtstart != null && !dtstart.Value.EndsWith('Z'))
            return new Prop(name, Ics.Local(utc, zone));   // schwebende Zeit
        return new Prop(name, Ics.Utc(utc));
    }

    public static DateTime ParseIso(string s, out bool dateOnly)
    {
        dateOnly = s.Length == 10;
        if (dateOnly) return DateTime.SpecifyKind(DateTime.ParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture), DateTimeKind.Utc);
        return DateTime.Parse(s, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal);
    }

    public static Component NewCalendar()
    {
        var vcal = new Component("VCALENDAR");
        vcal.Set("VERSION", "2.0");
        vcal.Set("PRODID", Prodid);
        vcal.Set("CALSCALE", "GREGORIAN");
        return vcal;
    }

    // ---------------- Aufgaben ----------------

    public static List<TaskDto> Tasks(UserSpace space, IEnumerable<long> lists)
    {
        var result = new List<TaskDto>();
        foreach (var list in lists) result.AddRange(CachedTasks(space, list));
        return result;
    }

    /// <summary>Gelesene Aufgaben je Liste, solange sich die Liste nicht geändert hat (Sync-Token, Anzahl, höchste Kennung) und
    /// die Zeitzone dieselbe ist - die Aufgabenliste las sonst bei jedem Aufruf alle Einträge neu.</summary>
    private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<UserDb, System.Collections.Concurrent.ConcurrentDictionary<long, (string Key, List<TaskDto> List)>> ParsedTasks = new();

    private static List<TaskDto> CachedTasks(UserSpace space, long list)
    {
        var db = space.Db;
        var key = db.Query("SELECT c.synctoken, (SELECT COUNT(*) FROM objects WHERE collection=c.id), (SELECT COALESCE(MAX(id), 0) FROM objects WHERE collection=c.id) FROM collections c WHERE c.id=$c",
            r => r.GetInt64(0) + "/" + r.GetInt64(1) + "/" + r.GetInt64(2), ("$c", list)).FirstOrDefault();
        if (key == null) return [];
        key += "/" + space.Zone.Id;
        var cache = ParsedTasks.GetValue(db, _ => new());
        if (cache.TryGetValue(list, out var hit) && hit.Key == key) return hit.List;
        var parsed = ParseTasks(space, list);
        cache[list] = (key, parsed);
        return parsed;
    }

    private static List<TaskDto> ParseTasks(UserSpace space, long list)
    {
        var zone = space.Zone;
        var result = new List<TaskDto>();
        foreach (var obj in PimStore.InRange(space.Db, new[] { list }, "VTODO", null, null))
        {
            Component? t;
            try { t = Ics.Parse(obj.Data).First(r => r.Name == "VCALENDAR").Of("VTODO").FirstOrDefault(); }
            catch { continue; }
            if (t == null) continue;
            // Eine kaputte Aufgabe darf nicht die ganze Liste scheitern lassen
            try
            {
                var due = Ics.Time(t.Get("DUE"), zone, out var dueAllDay);
                var start = Ics.Time(t.Get("DTSTART"), zone, out var startAllDay);
                var completedAt = Ics.Time(t.Get("COMPLETED"), zone, out _);
                var status = t.Text("STATUS");
                bool completed = completedAt != null || string.Equals(status, "COMPLETED", StringComparison.OrdinalIgnoreCase);
                var created = Ics.Time(t.Get("CREATED"), zone, out _) ?? Ics.Time(t.Get("DTSTAMP"), zone, out _) ?? DateTime.UtcNow;
                result.Add(new TaskDto(obj.Collection + "/" + obj.Uri, obj.Collection, obj.Uri, obj.Etag, t.Text("UID"),
                    t.Text("SUMMARY") ?? "", t.Text("DESCRIPTION"),
                    due == null ? null : Iso(due.Value, dueAllDay), dueAllDay,
                    start == null ? null : Iso(start.Value, startAllDay),
                    completed, completedAt == null ? null : Iso(completedAt.Value, false),
                    int.TryParse(t.Text("PRIORITY"), out var pr) ? pr : 0,
                    int.TryParse(t.Text("PERCENT-COMPLETE"), out var pc) ? pc : (completed ? 100 : 0),
                    status,
                    t.All("CATEGORIES").SelectMany(p => p.Value.Split(',')).Select(Ics.Unescape).Where(x => x.Length > 0).ToList(),
                    t.All("RELATED-TO").FirstOrDefault(p => (p.Param("RELTYPE") ?? "PARENT").Equals("PARENT", StringComparison.OrdinalIgnoreCase))?.Text,
                    Iso(created, false),
                    t.Text("X-DM-ITEM"), t.Text("X-DM-QTY"), t.Text("X-DM-UNIT"), t.Text("X-DM-SECTION"), t.Text("X-DM-ASSIGNEE")
                    ));
            }
            catch { /* auslassen */ }
        }
        return result;
    }

    /// <summary>UID eines Aufgabeneintrags (ics-Text); null, wenn sie fehlt oder der Text nicht lesbar ist.</summary>
    public static string? UidOf(string data)
    {
        try { return Ics.Parse(data).FirstOrDefault(r => r.Name == "VCALENDAR")?.Of("VTODO").FirstOrDefault()?.Text("UID"); }
        catch (Exception) { return null; }
    }

    public static string SaveTask(UserSpace space, TaskInput input)
    {
        CheckLength(input.Title);
        var db = space.Db;
        var zone = space.Zone;
        var coll = PimStore.Find(db, input.List) ?? throw new KeyNotFoundException("Liste nicht gefunden.");
        Component vcal, t;
        string uri;
        string? etag = null;
        if (string.IsNullOrEmpty(input.Uri))
        {
            uri = PimStore.NewUri(".ics");
            vcal = NewCalendar();
            t = new Component("VTODO");
            t.Set("UID", Guid.NewGuid().ToString("D"));
            t.Set("CREATED", Ics.Stamp());
            vcal.Children.Add(t);
        }
        else
        {
            uri = input.Uri;
            var obj = PimStore.Object(db, coll.Id, uri) ?? throw new KeyNotFoundException("Aufgabe nicht gefunden.");
            if (!string.IsNullOrEmpty(input.Etag) && input.Etag != obj.Etag) throw new PreconditionFailedException();
            etag = obj.Etag;
            vcal = Ics.Parse(obj.Data).First(r => r.Name == "VCALENDAR");
            t = vcal.Of("VTODO").First();
        }

        t.SetText("SUMMARY", input.Title);
        t.SetText("DESCRIPTION", input.Description);
        if (string.IsNullOrEmpty(input.Due)) t.Remove("DUE");
        else
        {
            var due = ParseIso(input.Due, out var dateOnly);
            if (input.DueAllDay || dateOnly) t.Set("DUE", Ics.Date(due)).With("VALUE", "DATE");
            else t.Set("DUE", Ics.Utc(due));
            // DTSTART nach DUE ist ungueltig
            if (Ics.Time(t.Get("DTSTART"), zone, out _) is DateTime st && st > due) t.Remove("DTSTART");
        }
        if (input.Priority > 0) t.Set("PRIORITY", Math.Clamp(input.Priority, 1, 9).ToString()); else t.Remove("PRIORITY");
        if (input.Completed)
        {
            if (t.Get("COMPLETED") == null) t.Set("COMPLETED", Ics.Stamp());
            t.Set("STATUS", "COMPLETED");
            t.Set("PERCENT-COMPLETE", "100");
        }
        else
        {
            t.Remove("COMPLETED");
            if (t.Text("STATUS") == "COMPLETED") t.Set("STATUS", "NEEDS-ACTION");
            if (input.Percent is int p) { if (p > 0) t.Set("PERCENT-COMPLETE", Math.Clamp(p, 0, 99).ToString()); else t.Remove("PERCENT-COMPLETE"); }
            else if (t.Text("PERCENT-COMPLETE") == "100") t.Remove("PERCENT-COMPLETE");
        }
        if (input.Categories != null)
        {
            t.Remove("CATEGORIES");
            if (input.Categories.Count > 0) t.Set("CATEGORIES", string.Join(",", input.Categories.Select(Ics.Escape)));
        }
        // Einkaufsliste: neue Artikel und geaenderte Abteilungen merken (nicht jedes Abhaken)
        bool learn = input.Item != null && (string.IsNullOrEmpty(input.Uri)
            || !string.Equals(t.Text("X-DM-ITEM"), input.Item, StringComparison.OrdinalIgnoreCase)
            || t.Text("X-DM-SECTION") != (input.Section ?? t.Text("X-DM-SECTION")));
        if (input.Item != null) t.SetText("X-DM-ITEM", input.Item);
        if (input.Qty != null) t.SetText("X-DM-QTY", input.Qty);
        if (input.Unit != null) t.SetText("X-DM-UNIT", input.Unit);
        if (input.Section != null) t.SetText("X-DM-SECTION", input.Section);
        if (input.Assignee != null) { if (input.Assignee.Length > 0) t.SetText("X-DM-ASSIGNEE", input.Assignee); else t.Remove("X-DM-ASSIGNEE"); }
        t.Set("DTSTAMP", Ics.Stamp());
        t.Set("LAST-MODIFIED", Ics.Stamp());

        var data = vcal.ToString();
        if (learn && !string.IsNullOrWhiteSpace(input.Item)) Lists.Learn(db, coll.Id, input.Item, input.Unit, input.Section);
        if (input.MoveTo is long move && move != coll.Id)
        {
            var dest = PimStore.Find(db, move) ?? throw new KeyNotFoundException();
            PimStore.Put(db, dest, uri, data, zone: zone);
            PimStore.Delete(db, coll, uri);
            DmOffice.Plugins.PimEvents.Changed(space, coll.Id, uri); // [feature:pimext]
            DmOffice.Plugins.PimEvents.Changed(space, dest.Id, uri); // [feature:pimext]
            return dest.Id + "/" + uri;
        }
        PimStore.Put(db, coll, uri, data, ifMatch: etag, zone: zone);
        // Projekte: jede Änderung von außen (Aufgaben, Kalender, Pukki) rechnet den Plan gleich neu, nicht erst beim Öffnen
        DmOffice.Plugins.PimEvents.Changed(space, coll.Id, uri); // [feature:pimext]
        return coll.Id + "/" + uri;
    }
}
