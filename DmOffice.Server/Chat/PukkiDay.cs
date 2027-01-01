using System.Globalization;
using System.Text.RegularExpressions;
using DmOffice.Core;
using DmOffice.Pim;

namespace DmOffice.Chat;

/// <summary>
/// Pukkis Tagesübersicht (Kennung pukkiday) als Karte zu einer Chat-Nachricht: Wetter, Termine, Aufgaben zum Abhaken, Schlagzeilen und der Tagebucheintrag von vor einem Jahr.
/// Text und Knöpfe der Nachricht bleiben dieselben wie ohne Karte: für Benachrichtigungen, die Suche und ältere Apps. Was in beiden Sprachen
/// vorliegt, zeigen Web und App in der Sprache der Oberfläche.
/// </summary>
public sealed record PukkiDayCard(DateOnly Date, PukkiDayWeather? Weather, List<PukkiDayEvent> Events, List<PukkiDayTask> Tasks, List<PukkiDayNews> News, PukkiDayJournal? Journal)
{
    /// <summary>So geht die Karte an Web und App: ohne Bezüge auf Listen anderer und ohne Abschnitte ausgeschalteter Module. Null: keine Karte.</summary>
    internal static object? View(PukkiDayCard? c) => c == null || !Features.On(Features.PukkiDay) ? null : new
    {
        c.Date, c.Weather, c.Events,
        tasks = c.Tasks.Select(t => new { t.Id, t.Title, t.Overdue, t.Time, t.Done, t.Locked }),
        c.News,
        journal = Features.On(Features.Journal) ? c.Journal : null,
    };
}

public sealed record PukkiDayWeather(int Code, int Max, int Min, string Text, string TextEn, string? Place);
/// <param name="Start">Beginn (HH:mm), null: ganztägig</param>
/// <param name="Icon">Art des Termins: Schlüssel aus <see cref="PukkiArts"/>, dazu tonne, paket, geburtstag, uhr und termin</param>
public sealed record PukkiDayEvent(string Title, string TitleEn, string? Start, string? Sub, string? SubEn, string Icon);
/// <param name="Overdue">Tage seit der Fälligkeit, 0: heute fällig</param>
/// <param name="Locked">nur zum Lesen geteilte Liste: nicht abhakbar</param>
public sealed record PukkiDayTask(int Id, string Title, int Overdue, string? Time, bool Done, bool Locked, string Owner, long Collection, string Uri);
public sealed record PukkiDayNews(string Title, string Link, string Source);
public sealed record PukkiDayJournal(int Years, string Text, long Journal, string Uri);

public static partial class Pukki
{
    private static readonly Regex BinRx = new(@"tonne\b|müll|gelber?\s+sack|altpapier|altglas|wertstoff|sperrgut|\bbins?\b|\btrash\b|\bgarbage\b|\brubbish\b|\brecycling\b", RegexOptions.IgnoreCase);
    private static readonly Regex DayBirthdayRx = new(@"geburtstag|birthday", RegexOptions.IgnoreCase);
    /// <summary>Termine der Nachverfolgung aus Mails (Mail/SmartMail.cs): „📦 Paket von Händler (DHL)“, „📦 Paket (DHL)“.</summary>
    private static readonly Regex ParcelRx = new(@"^📦\s*Paket(?:\s+von\s+(?<from>[^(:]+?))?\s*(?:\((?<carrier>[^)]+)\))?\s*(?::.*)?$");

    /// <summary>Die Karte für heute; null, wenn nichts ansteht (leere Tage bleiben still).</summary>
    internal static PukkiDayCard? DayCard(IServiceProvider services, UserSpace space, DateOnly today, PukkiBriefing.Found found)
    {
        var card = new PukkiDayCard(today, found.Weather, DayCardEvents(services, space, today), DayCardTasks(services, space, today),
            found.News.Select(h => new PukkiDayNews(h.Title, h.Link, h.Source)).ToList(), DayCardJournal(space, today));
        return card is { Weather: null, Events.Count: 0, Tasks.Count: 0, News.Count: 0, Journal: null } ? null : card;
    }

    /// <summary>Termine mit Uhrzeit zuerst, dann ganztägige; mehrere Pakete in einer Zeile, am Ende die Zeitumstellung.</summary>
    private static List<PukkiDayEvent> DayCardEvents(IServiceProvider services, UserSpace space, DateOnly today)
    {
        var all = DayEvents(services, space, today);
        var result = new List<PukkiDayEvent>();
        var parcels = new List<string?>();
        foreach (var e in all.OrderBy(e => e.AllDay))
        {
            var title = string.IsNullOrWhiteSpace(e.Title) ? "(Ohne Titel)" : e.Title;
            if (e.AllDay && ParcelRx.Match(title) is { Success: true } p)
            {
                parcels.Add(new[] { p.Groups["from"].Value.Trim(), p.Groups["carrier"].Value.Trim() }.FirstOrDefault(x => x.Length > 0));
                continue;
            }
            var (sub, subEn) = (e.AllDay ? null : "bis " + e.End.ToString("HH:mm"), e.AllDay ? null : "until " + e.End.ToString("HH:mm"));
            // Geteilter Kalender: wessen Termin es ist
            if (e.Calendar != null) (sub, subEn) = (sub == null ? e.Calendar : $"{sub} · {e.Calendar}", subEn == null ? e.Calendar : $"{subEn} · {e.Calendar}");
            var parcel = title.StartsWith("📦");
            if (parcel) title = title[2..].Trim();
            result.Add(new(title, title == "(Ohne Titel)" ? "(No title)" : title, e.AllDay ? null : e.Start.ToString("HH:mm"), sub, subEn, parcel ? "paket" : IconKey(title, e.Icon)));
        }
        if (parcels.Count > 0)
        {
            var from = parcels.Where(x => x != null).Select(x => x!).Distinct().ToList();
            result.Add(new(parcels.Count == 1 ? "Paket" : parcels.Count + " Pakete", parcels.Count == 1 ? "Parcel" : parcels.Count + " parcels", null, Names(from, "und"), Names(from, "and"), "paket"));
        }
        if (ClockShift(space.Zone, today) is { } shift)
            result.Add(new("Zeitumstellung", "Clock change", null,
                shift.Tonight ? (shift.Back ? "Heute Nacht geht die Uhr eine Stunde zurück" : "Heute Nacht geht die Uhr eine Stunde vor") : shift.Back ? "Die Uhr ging eine Stunde zurück" : "Die Uhr ging eine Stunde vor",
                shift.Tonight ? (shift.Back ? "Tonight the clock goes back one hour" : "Tonight the clock goes forward one hour") : shift.Back ? "The clock went back one hour" : "The clock went forward one hour", "uhr"));
        return result;
    }

    private static string? Names(List<string> names, string and) =>
        names.Count == 0 ? null : names.Count == 1 ? names[0] : string.Join(", ", names.Take(names.Count - 1)) + " " + and + " " + names[^1];

    private static string IconKey(string title, string? emoji) =>
        BinRx.IsMatch(title) ? "tonne" : DayBirthdayRx.IsMatch(title) ? "geburtstag" : PukkiArts.All.FirstOrDefault(a => a.Icon == emoji)?.Key ?? "termin";

    /// <summary>Überfällige Aufgaben (älteste zuerst), danach die von heute.</summary>
    private static List<PukkiDayTask> DayCardTasks(IServiceProvider services, UserSpace space, DateOnly today) =>
        DueTaskItems(services, space, today, true).OrderBy(x => x.Due).ThenBy(x => x.Time).Select((x, i) =>
            new PukkiDayTask(i, x.Title, today.DayNumber - x.Due.DayNumber, x.Due == today ? x.Time?.ToString("HH:mm") : null, false,
                TaskSource(services, space, x.Owner.User.Id, x.Collection) is not { MayEdit: true }, x.Owner.User.Id, x.Collection, x.Uri)).ToList();

    private static PukkiDayJournal? DayCardJournal(UserSpace space, DateOnly today)
    {
        if (!Features.On(Features.Journal) || YearsAgo(space, today) is not { } hit) return null;
        return new(today.Year - hit.Day.Year, Shorten(hit.Entry), hit.Entry.Journal, hit.Entry.Uri);
    }

    /// <summary>Knöpfe „✓ …“ für ältere Apps, die die Karte nicht kennen.</summary>
    private static List<ChatAction>? CardActions(PukkiDayCard card) =>
        card.Tasks.Where(t => !t.Done && !t.Locked).Take(8).Select(t => new ChatAction("done" + t.Id, "✓ " + (t.Title.Length > 40 ? t.Title[..39] + "…" : t.Title),
            Pack(new ActData(Owner: t.Owner, Collection: t.Collection, Text: t.Uri)))).ToList() is { Count: > 0 } list ? list : null;

    /// <summary>Morgens: die Karte mit dem bisherigen Text als Nachricht schicken. Nichts an leeren Tagen.</summary>
    internal static void PostDay(IServiceProvider services, ChatStore chat, UserSpace space, long room, DateOnly today)
    {
        var found = PukkiBriefing.Find(services, space, today);
        if (DayCard(services, space, today, found) is not { } card) return;
        var parts = new[]
        {
            Overview(services, space, today, today), ClockChange(space.Zone, today), PukkiBriefing.Format(PukkiBriefing.Of(space.Db), found),
            Features.On(Features.Journal) ? JournalLookBack(space, today) : null,
        }.Where(x => x != null);
        chat.Post(Id, room, L("Guten Morgen! ", "Good morning! ") + string.Join("\n\n", parts), actions: CardActions(card), mood: "kaffee", card: card);
    }

    /// <summary>Liste einer Aufgabe: die eigene oder eine mit mir geteilte. Null: nicht (mehr) zugänglich.</summary>
    private static (UserSpace Owner, bool MayEdit)? TaskSource(IServiceProvider services, UserSpace space, string owner, long collection)
    {
        if (owner == space.User.Id) return (space, true);
        var spaces = services.GetRequiredService<Spaces>();
        var share = SharedLists.For(services.GetRequiredService<ShareStore>(), spaces, space.User.Id).FirstOrDefault(x => x.Owner.User.Id == owner && x.Coll.Id == collection);
        return share.Owner == null ? null : (share.Owner, SharedLists.MayEdit(spaces, share.Share, space.User.Id));
    }

    /// <summary>
    /// Karte mit dem heutigen Stand abgleichen: anderswo Abgehaktes, gelöschte Aufgaben, nicht mehr geteilte Listen, ein gelöschter oder in den Tresor
    /// verschobener Tagebucheintrag. Geschrieben wird nur bei einer Änderung, sie kommt dann auf allen Geräten an.
    /// </summary>
    internal static void SyncDay(IServiceProvider services, ChatStore chat, UserSpace space, long message)
    {
        if (!Features.On(Features.PukkiDay)) return;
        lock (DayLocks.GetOrAdd(space.User.Id, _ => new object()))
        {
            if (chat.Message(space.User.Id, message).Card is not { } card) return;
            var tasks = new List<PukkiDayTask>();
            foreach (var t in card.Tasks)
                if (TaskSource(services, space, t.Owner, t.Collection) is { } source
                    && CalendarModel.Tasks(source.Owner, [t.Collection]).FirstOrDefault(x => x.Uri == t.Uri) is { } now)
                    tasks.Add(t with { Title = now.Title, Done = now.Completed, Locked = !source.MayEdit });
            var journal = card.Journal;
            if (journal != null && Features.On(Features.Journal))
                journal = Journal.JournalStore.Journals(space.Db).Where(j => j.Id == journal.Journal).SelectMany(j => Journal.JournalStore.Entries(space.Db, j))
                    .FirstOrDefault(e => e.Uri == journal.Uri) is { } entry ? journal with { Text = Shorten(entry) } : null;
            if (tasks.SequenceEqual(card.Tasks) && journal == card.Journal) return;
            var next = card with { Tasks = tasks, Journal = journal };
            chat.SetCard(message, next, CardActions(next));
        }
    }

    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, object> DayLocks = new();

    /// <summary>Haken in der Karte setzen oder wieder wegnehmen.</summary>
    internal static void CheckDayTask(IServiceProvider services, ChatStore chat, UserSpace space, long message, int task, bool done)
    {
        var t = chat.Message(space.User.Id, message).Card?.Tasks.FirstOrDefault(x => x.Id == task) ?? throw new KeyNotFoundException("Die Aufgabe gibt es nicht mehr.");
        if (TaskSource(services, space, t.Owner, t.Collection) is not { } source) throw new KeyNotFoundException("Die Liste ist nicht mehr mit dir geteilt.");
        if (!source.MayEdit) throw new InvalidOperationException("Die Liste ist nur zum Lesen mit dir geteilt.");
        var now = CalendarModel.Tasks(source.Owner, [t.Collection]).FirstOrDefault(x => x.Uri == t.Uri) ?? throw new KeyNotFoundException("Die Aufgabe gibt es nicht mehr.");
        if (now.Completed != done) CalendarModel.SaveTask(source.Owner, PimApi.Input(now, done));
        SyncDay(services, chat, space, message);
    }
}
