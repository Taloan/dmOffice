using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Mail;

namespace DmOffice.Tests;

/// <summary>Mail mit Kennung (sendId): geht genau einmal hinaus, auch bei Abbruch und Wiederholung.</summary>
[Collection("server")]
public class MailSendOnceTests : IClassFixture<InviteFlowFixture>
{
    private readonly InviteFlowFixture _fx;
    public MailSendOnceTests(InviteFlowFixture fx)
    {
        _fx = fx;
        (_fx.Smtp.HangUp, _fx.Smtp.Refuse, _fx.Smtp.Hold) = (false, false, null);
        _fx.Smtp.Take();
    }

    private static string NewId() => Guid.NewGuid().ToString();

    private Task<HttpResponseMessage> Send(string? id, object? more = null, CancellationToken ct = default, HttpClient? client = null)
    {
        var form = new MultipartFormDataContent
        {
            { new StringContent(JsonSerializer.Serialize(more ?? new { to = "anna@example.org", subject = "Hallo", html = "<p>Hallo</p>" })), "json" },
        };
        return (client ?? _fx.As("chris")).PostAsync($"/api/mail/{_fx.Account("chris").Id}/send" + (id == null ? "" : "?sendId=" + id), form, ct);
    }

    [Fact]
    public async Task Wiederholung_bekommt_die_Antwort_und_sendet_nicht_noch_einmal()
    {
        var id = NewId();
        Assert.Equal(HttpStatusCode.OK, (await Send(id)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(id)).StatusCode);
        Assert.Single(_fx.Smtp.Take());
        // Andere Kennung, keine Kennung und eine unbrauchbare: jedes Mal eine neue Mail
        foreach (var other in new[] { NewId(), null, null, "x", "x" }) Assert.Equal(HttpStatusCode.OK, (await Send(other)).StatusCode);
        Assert.Equal(5, _fx.Smtp.Take().Count);
    }

    [Fact]
    public async Task Abbruch_des_Clients_laesst_den_Versand_zu_Ende_laufen_und_die_Wiederholung_wartet_darauf()
    {
        var id = NewId();
        var hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _fx.Smtp.Hold = hold.Task;
        using var gone = new CancellationTokenSource();
        var first = Send(id, ct: gone.Token);
        var until = DateTime.UtcNow.AddSeconds(20);
        while (_fx.Space("chris").Db.Get("mail.sent:" + id) == null && DateTime.UtcNow < until) await Task.Delay(20);
        await Task.Delay(300);
        gone.Cancel();
        var again = Send(id);
        await Task.Delay(300);
        Assert.False(again.IsCompleted);
        hold.SetResult();
        try { await first; } catch (OperationCanceledException) { /* der Client ist weg */ }
        Assert.Equal(HttpStatusCode.OK, (await again).StatusCode);
        Assert.Single(_fx.Smtp.Take());
    }

    [Fact]
    public async Task Bricht_die_Uebergabe_ab_wird_nachgefragt_statt_doppelt_gesendet()
    {
        var id = NewId();
        _fx.Smtp.HangUp = true;
        var r = await Send(id);
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Contains("send-unclear", await r.Content.ReadAsStringAsync());
        _fx.Smtp.HangUp = false;
        r = await Send(id);
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Contains("send-unclear", await r.Content.ReadAsStringAsync());
        Assert.Single(_fx.Smtp.Take());
        // Der Benutzer will es trotzdem: neue Kennung
        Assert.Equal(HttpStatusCode.OK, (await Send(NewId())).StatusCode);
        Assert.Single(_fx.Smtp.Take());
    }

    [Fact]
    public async Task Neustart_waehrend_der_Uebergabe_sendet_nicht_von_selbst_noch_einmal()
    {
        var id = NewId();
        _fx.Space("chris").Db.Set("mail.sent:" + id, DateTimeOffset.UtcNow.ToUnixTimeSeconds() + "|running|");
        Assert.Equal(HttpStatusCode.Conflict, (await Send(id)).StatusCode);
        Assert.Empty(_fx.Smtp.Take());
    }

    [Fact]
    public async Task Abgelehnte_Mail_darf_es_unter_derselben_Kennung_noch_einmal_versuchen()
    {
        var id = NewId();
        _fx.Smtp.Refuse = true;
        Assert.False((await Send(id)).IsSuccessStatusCode);
        _fx.Smtp.Refuse = false;
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(id, new { to = "kein empfänger@@", subject = "x" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(id)).StatusCode);
        Assert.Single(_fx.Smtp.Take());
    }

    [Fact]
    public async Task Verzoegerte_Mail_liegt_nur_einmal_im_Postausgang()
    {
        var id = NewId();
        var draft = new { to = "anna@example.org", subject = "Später", html = "x", sendAt = DateTime.UtcNow.AddDays(2).ToString("o") };
        var first = await (await Send(id, draft)).Content.ReadFromJsonAsync<JsonElement>();
        var again = await (await Send(id, draft)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(first.GetProperty("queued").GetInt64(), again.GetProperty("queued").GetInt64());
        Assert.Equal(first.GetProperty("sendAt").GetString(), again.GetProperty("sendAt").GetString());
        var row = Assert.Single(MailQueue.List(_fx.Space("chris").Db), x => x.Subject == "Später");
        MailQueue.Cancel(_fx.Space("chris").Db, row.Id);
    }

    [Fact]
    public async Task Alte_Kennungen_verschwinden()
    {
        var db = _fx.Space("chris").Db;
        db.Set("mail.sent:alt-0123456789abcdef", DateTimeOffset.UtcNow.AddDays(-91).ToUnixTimeSeconds() + "|sent|");
        db.Set("mail.sent:neu-0123456789abcdef", DateTimeOffset.UtcNow.AddDays(-80).ToUnixTimeSeconds() + "|sent|");
        Assert.Equal(HttpStatusCode.OK, (await Send(NewId())).StatusCode);
        _fx.Smtp.Take();
        Assert.Null(db.Get("mail.sent:alt-0123456789abcdef"));
        Assert.NotNull(db.Get("mail.sent:neu-0123456789abcdef"));
    }
}

/// <summary>Chat-Nachricht mit Kennung (sendId): entsteht genau einmal, als Text, als Datei und in Stücken hochgeladen.</summary>
[Collection("server")]
public class ChatSendOnceTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public ChatSendOnceTests(ChatFixture fx) => _fx = fx;

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        Assert.True(r.IsSuccessStatusCode, r.StatusCode + " " + await r.Content.ReadAsStringAsync());
        return await r.Content.ReadFromJsonAsync<JsonElement>();
    }

    private async Task<long> Room() =>
        (await Json(await _fx.As("anna").PostAsJsonAsync("/api/chat/rooms", new { members = new[] { _fx.Id("ben"), _fx.Id("cleo") }, title = "Einmal " + Guid.NewGuid() })))
            .GetProperty("id").GetInt64();

    private async Task<List<JsonElement>> Texts(long room) =>
        (await _fx.As("ben").GetFromJsonAsync<List<JsonElement>>($"/api/chat/rooms/{room}/messages"))!.Where(m => m.GetProperty("kind").GetString() == "text").ToList();

    [Fact]
    public async Task Text_mit_derselben_Kennung_entsteht_einmal()
    {
        var room = await Room();
        var id = Guid.NewGuid().ToString();
        Task<HttpResponseMessage> Post(string login, string? sendId) =>
            _fx.As(login).PostAsJsonAsync($"/api/chat/rooms/{room}/messages" + (sendId == null ? "" : "?sendId=" + sendId), new { text = "Hallo" });
        var all = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => Post("anna", id)));
        var ids = new HashSet<long>();
        foreach (var r in all) ids.Add((await Json(r)).GetProperty("id").GetInt64());
        Assert.Single(ids);
        Assert.Single(await Texts(room));
        // Die Kennung gilt je Benutzer; ohne Kennung ist jede Anfrage eine neue Nachricht
        await Json(await Post("ben", id));
        await Json(await Post("anna", null));
        await Json(await Post("anna", null));
        Assert.Equal(4, (await Texts(room)).Count);
    }

    [Fact]
    public async Task Datei_mit_derselben_Kennung_entsteht_einmal()
    {
        var room = await Room();
        var id = Guid.NewGuid().ToString();
        for (var i = 0; i < 2; i++)
            await Json(await _fx.As("anna").PostAsync($"/api/chat/rooms/{room}/upload?name=a.txt&sendId={id}", new ByteArrayContent("Inhalt"u8.ToArray())));
        Assert.Single(await Texts(room));

        var chunked = Guid.NewGuid().ToString();
        for (var i = 0; i < 2; i++)
        {
            var c = _fx.As("anna");
            var up = (await Json(await c.PostAsJsonAsync("/api/files/uploads", new { name = "b.txt", size = 3, mime = "text/plain" }))).GetProperty("id").GetString();
            await Json(await c.PutAsync($"/api/files/uploads/{up}?offset=0", new ByteArrayContent("abc"u8.ToArray())));
            await Json(await c.PostAsync($"/api/chat/uploads/{up}/send?room={room}&sendId={chunked}", null));
            Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync($"/api/files/uploads/{up}")).StatusCode);
        }
        Assert.Equal(2, (await Texts(room)).Count);
    }

    [Fact]
    public async Task Inzwischen_verlassene_Unterhaltung_macht_aus_Gesendetem_keine_Ablehnung()
    {
        var room = await Room();
        var id = Guid.NewGuid().ToString();
        var url = $"/api/chat/rooms/{room}/messages?sendId={id}";
        var sent = await Json(await _fx.As("cleo").PostAsJsonAsync(url, new { text = "Bin weg" }));
        (await _fx.As("cleo").PostAsJsonAsync($"/api/chat/rooms/{room}/leave", new { })).EnsureSuccessStatusCode();
        Assert.Equal(sent.GetProperty("id").GetInt64(), (await Json(await _fx.As("cleo").PostAsJsonAsync(url, new { text = "Bin weg" }))).GetProperty("id").GetInt64());
        Assert.Single(await Texts(room));
    }
}
