using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Chat;
using DmOffice.Core;
using DmOffice.Journal;
using DmOffice.Pim;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>Pukkis Tagesübersicht (Kennung pukkiday): Inhalt der Karte, Abhaken, Abgleich mit dem heutigen Stand und was ohne Schalter oder Modul gilt.</summary>
[Collection("server")]
public class PukkiDayTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public PukkiDayTests(ChatFixture fx) => _fx = fx;

    private IServiceProvider Services => _fx.Factory.Services;
    private ChatStore Chat => Services.GetRequiredService<ChatStore>();

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        var body = await r.Content.ReadAsStringAsync();
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    private static Collection Of(UserSpace s, string component)
    {
        PimStore.EnsureDefaults(s.Db);
        return PimStore.Collections(s.Db, PimStore.Calendar).First(c => c.Components.Contains(component) && CalendarKinds.Of(s.Db, c.Id) == CalendarKinds.Normal);
    }

    private static void Event(UserSpace s, string title, DateOnly day, int? hour = null)
    {
        var e = new EventInput { Calendar = Of(s, "VEVENT").Id, Title = title, AllDay = hour == null, Notify = false };
        if (hour is int h)
        {
            e.Start = Dav.Ics.ToUtc(day.ToDateTime(new TimeOnly(h, 30)), s.Zone).ToString("o");
            e.End = Dav.Ics.ToUtc(day.ToDateTime(new TimeOnly(h + 1, 15)), s.Zone).ToString("o");
        }
        else { e.Start = day.ToString("yyyy-MM-dd"); e.End = day.AddDays(1).ToString("yyyy-MM-dd"); }
        CalendarModel.SaveEvent(s, e);
    }

    private static string Task(UserSpace s, string title, DateOnly due) =>
        CalendarModel.SaveTask(s, new TaskInput { List = Of(s, "VTODO").Id, Title = title, Due = due.ToString("yyyy-MM-dd") });

    private static TaskDto Live(UserSpace s, string title) => CalendarModel.Tasks(s, [Of(s, "VTODO").Id]).Single(t => t.Title == title);

    private ChatMessage Post(UserSpace s, DateOnly today)
    {
        Pukki.Ensure(Chat, s.User.Id);
        var room = Chat.DirectRoom(s.User.Id, Pukki.Id)!.Value;
        using (Pukki.ForAccount(s)) Pukki.PostDay(Services, Chat, s, room, today);
        return Chat.Messages(s.User.Id, room).Last();
    }

    [Fact]
    public async Task Karte_mit_allem_Abhaken_und_Abgleich()
    {
        var s = _fx.Space("anna");
        var today = DateOnly.FromDateTime(Pukki.Now(s));
        Event(s, "Zahnarzt", today, 14);
        Event(s, "Urlaub", today);
        Event(s, "Biotonne", today);
        Event(s, "📦 Paket (DHL)", today);
        Event(s, "📦 Paket von Amazon", today);
        Task(s, "Rechnung überweisen", today);
        Task(s, "Wäsche waschen", today.AddDays(-1));
        Task(s, "Winterreifen bestellen", today.AddDays(-2));
        Task(s, "Erst morgen", today.AddDays(1));
        var journal = JournalStore.Journals(s.Db).First();
        var entry = JournalStore.Save(s.Db, journal, new JournalInput { Journal = journal.Id, Date = Dav.Ics.ToUtc(today.AddYears(-1).ToDateTime(new TimeOnly(12, 0)), s.Zone), Html = "<p>Rundtour durch das Donautal</p>" });

        var m = Post(s, today);
        // Text wie bisher: Benachrichtigung, Suche, ältere Apps
        Assert.StartsWith("Guten Morgen! Heute, ", m.Text);
        Assert.Contains("Rundtour durch das Donautal", m.Text);
        Assert.Equal("kaffee", m.Mood);
        Assert.Equal(["✓ Winterreifen bestellen", "✓ Wäsche waschen", "✓ Rechnung überweisen"], m.Actions!.Select(a => a.Label));

        var api = _fx.As("anna");
        var card = (await Json(await api.PostAsync($"/api/chat/messages/{m.Id}/day", null))).GetProperty("card");
        var events = card.GetProperty("events").EnumerateArray().ToList();
        Assert.Equal(["Zahnarzt", "Biotonne", "Urlaub", "2 Pakete"], events.Select(e => e.GetProperty("title").GetString()).OrderBy(t => t == "Zahnarzt" ? 0 : t == "2 Pakete" ? 2 : 1).ThenBy(t => t));
        Assert.Equal("14:30", events[0].GetProperty("start").GetString());
        Assert.Equal("bis 15:15", events[0].GetProperty("sub").GetString());
        Assert.Equal("until 15:15", events[0].GetProperty("subEn").GetString());
        string Icon(string title) => events.Single(e => e.GetProperty("title").GetString() == title).GetProperty("icon").GetString()!;
        Assert.Equal(["gesundheit", "reisen", "tonne", "paket"], new[] { Icon("Zahnarzt"), Icon("Urlaub"), Icon("Biotonne"), Icon("2 Pakete") });
        Assert.Contains(events[^1].GetProperty("sub").GetString(), new[] { "DHL und Amazon", "Amazon und DHL" });
        var tasks = card.GetProperty("tasks").EnumerateArray().ToList();
        Assert.Equal([2, 1, 0], tasks.Select(t => t.GetProperty("overdue").GetInt32()));
        // Bezüge auf die Liste bleiben auf dem Server
        Assert.False(tasks[0].TryGetProperty("uri", out _));
        Assert.Equal(1, card.GetProperty("journal").GetProperty("years").GetInt32());
        Assert.Equal(entry.Uri, card.GetProperty("journal").GetProperty("uri").GetString());

        // Abhaken und wieder öffnen; der Knopf für ältere Apps geht mit
        var done = await Json(await api.PutAsJsonAsync($"/api/chat/messages/{m.Id}/day/tasks/1", new { done = true }));
        Assert.True(done.GetProperty("card").GetProperty("tasks")[1].GetProperty("done").GetBoolean());
        Assert.Equal(2, done.GetProperty("actions").GetArrayLength());
        Assert.True(Live(s, "Wäsche waschen").Completed);
        var open = await Json(await api.PutAsJsonAsync($"/api/chat/messages/{m.Id}/day/tasks/1", new { done = false }));
        Assert.Equal(3, open.GetProperty("actions").GetArrayLength());
        Assert.False(Live(s, "Wäsche waschen").Completed);

        // Ältere App: derselbe Knopf hakt auch in der Karte ab
        (await api.PostAsync($"/api/chat/messages/{m.Id}/actions/done0", null)).EnsureSuccessStatusCode();
        Assert.True(Chat.Message(s.User.Id, m.Id).Card!.Tasks[0].Done);

        // Anderswo erledigt, gelöscht, Eintrag weg: der Abgleich holt es nach, danach ändert er nichts mehr
        var list = Of(s, "VTODO");
        CalendarModel.SaveTask(s, PimApi.Input(Live(s, "Rechnung überweisen"), true));
        PimStore.Delete(s.Db, list, Live(s, "Wäsche waschen").Uri);
        PimStore.Delete(s.Db, journal, entry.Uri);
        card = (await Json(await api.PostAsync($"/api/chat/messages/{m.Id}/day", null))).GetProperty("card");
        Assert.Equal(["Winterreifen bestellen", "Rechnung überweisen"], card.GetProperty("tasks").EnumerateArray().Select(t => t.GetProperty("title").GetString()));
        Assert.All(card.GetProperty("tasks").EnumerateArray(), t => Assert.True(t.GetProperty("done").GetBoolean()));
        Assert.Equal(JsonValueKind.Null, card.GetProperty("journal").ValueKind);
        var seq = Chat.Message(s.User.Id, m.Id).Seq;
        await api.PostAsync($"/api/chat/messages/{m.Id}/day", null);
        Assert.Equal(seq, Chat.Message(s.User.Id, m.Id).Seq);

        // Fremde kommen nicht heran
        Assert.Equal(HttpStatusCode.NotFound, (await _fx.As("ben").PutAsJsonAsync($"/api/chat/messages/{m.Id}/day/tasks/0", new { done = false })).StatusCode);
        Assert.True(Live(s, "Winterreifen bestellen").Completed);
    }

    [Fact]
    public async Task Nur_zum_Lesen_geteilt_laesst_sich_nicht_abhaken()
    {
        var (cleo, dora) = (_fx.Space("cleo"), _fx.Space("dora"));
        var today = DateOnly.FromDateTime(Pukki.Now(cleo));
        Task(cleo, "Blumen gießen", today);
        var list = Of(cleo, "VTODO").Id;
        (await _fx.As("cleo").PutAsJsonAsync($"/api/pim/shares/{list}", new { members = new[] { dora.User.Id }, readOnly = new[] { dora.User.Id } })).EnsureSuccessStatusCode();
        var m = Post(dora, today);
        var task = Assert.Single(m.Card!.Tasks);
        Assert.True(task.Locked);
        Assert.Null(m.Actions);
        Assert.False((await _fx.As("dora").PutAsJsonAsync($"/api/chat/messages/{m.Id}/day/tasks/0", new { done = true })).IsSuccessStatusCode);
        Assert.False(Live(cleo, "Blumen gießen").Completed);
        // Freigabe beendet: die Aufgabe verschwindet aus der Karte
        (await _fx.As("cleo").PutAsJsonAsync($"/api/pim/shares/{list}", new { members = Array.Empty<string>(), readOnly = Array.Empty<string>() })).EnsureSuccessStatusCode();
        var card = (await Json(await _fx.As("dora").PostAsync($"/api/chat/messages/{m.Id}/day", null))).GetProperty("card");
        Assert.Equal(0, card.GetProperty("tasks").GetArrayLength());
    }

    [Fact]
    public async Task Ohne_Schalter_keine_Karte_ohne_Modul_kein_Tagebuch_leere_Tage_still()
    {
        var s = _fx.Space("ben");
        var day = new DateOnly(2031, 5, 14);
        Pukki.Ensure(Chat, s.User.Id);
        var room = Chat.DirectRoom(s.User.Id, Pukki.Id)!.Value;
        var before = Chat.Messages(s.User.Id, room).Count;
        Pukki.PostDay(Services, Chat, s, room, day);
        Assert.Equal(before, Chat.Messages(s.User.Id, room).Count);

        var journal = JournalStore.Journals(s.Db).First();
        JournalStore.Save(s.Db, journal, new JournalInput { Journal = journal.Id, Date = new DateTime(2028, 5, 14, 10, 0, 0, DateTimeKind.Utc), Html = "<p>Am See</p>" });
        Event(s, "Training", day);
        var m = Post(s, day);
        Assert.Equal(3, m.Card!.Journal!.Years);

        var features = Features.InReleaseOff.ToList();
        async Task<JsonElement> Message() => (await Json(await _fx.As("ben").GetAsync($"/api/chat/rooms/{room}/messages"))).EnumerateArray().Single(x => x.GetProperty("id").GetInt64() == m.Id);
        try
        {
            Features.Set(features.Append(Features.Journal));
            Assert.Equal(JsonValueKind.Null, (await Message()).GetProperty("card").GetProperty("journal").ValueKind);
            Assert.Null(Post(s, day).Card!.Journal);
            Features.Set(features.Append(Features.PukkiDay));
            Assert.Equal(JsonValueKind.Null, (await Message()).GetProperty("card").ValueKind);
            Assert.Equal(HttpStatusCode.NotFound, (await _fx.As("ben").PutAsJsonAsync($"/api/chat/messages/{m.Id}/day/tasks/0", new { done = true })).StatusCode);
        }
        finally { Features.Set(features); }
    }

    [Fact]
    public void Zeitumstellung_steht_bei_den_Terminen()
    {
        var berlin = TimeZoneInfo.FindSystemTimeZoneById("Europe/Berlin");
        Assert.Equal((true, true), Pukki.ClockShift(berlin, new DateOnly(2026, 10, 24)));
        Assert.Equal((false, false), Pukki.ClockShift(berlin, new DateOnly(2026, 3, 29)));
        Assert.Null(Pukki.ClockShift(berlin, new DateOnly(2026, 7, 1)));
    }

    private sealed class Answer(string body) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken ct) => System.Threading.Tasks.Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body) });
    }

    [Fact]
    public async Task Wetter_des_Tages()
    {
        const string body = """{"daily":{"weather_code":[45],"temperature_2m_max":[7.4],"temperature_2m_min":[2.6]},"hourly":{"time":["2026-12-30T08:00","2026-12-30T12:00","2026-12-30T13:00"],"weather_code":[45,3,3]}}""";
        Assert.Equal((3, 7, 3), await WeatherLookup.DayAsync(new HttpClient(new Answer(body)), 48.4, 10, new DateOnly(2026, 12, 30), default));
        Assert.Null(await WeatherLookup.DayAsync(new HttpClient(new Answer("{}")), 48.4, 10, new DateOnly(2026, 12, 30), default));
    }
}
