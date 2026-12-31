using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Chat;
using DmOffice.Core;
using DmOffice.Mail;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>Tresor Stufe 1: Ändert die Verwaltung die Sicherheit eines Kontos, erfährt die Person es (Pukki) und es steht im Protokoll.</summary>
[Collection("server")]
public class SecurityNoticeTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public SecurityNoticeTests(ChatFixture fx) => _fx = fx;

    private async Task<HttpClient> Login(string login, string password = "geheim-123456")
    {
        var c = _fx.Factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = true });
        (await c.PostAsJsonAsync("/api/auth/login", new { login, password })).EnsureSuccessStatusCode();
        return c;
    }

    private async Task<List<JsonElement>> Log(string login) =>
        (await (await _fx.As(login).GetAsync("/api/settings/security-log")).Content.ReadFromJsonAsync<List<JsonElement>>())!;

    [Fact]
    public async Task Verwaltung_setzt_Passwort_Person_bekommt_Nachricht_und_Protokoll()
    {
        var admin = await Login("anna");
        (await admin.PutAsJsonAsync($"/api/admin/users/{_fx.Id("cleo")}", new { password = "neu-geheim-123" })).EnsureSuccessStatusCode();
        (await admin.PostAsync($"/api/admin/users/{_fx.Id("cleo")}/reset-2fa", null)).EnsureSuccessStatusCode();

        var log = await Log("cleo");
        Assert.Equal("Zwei-Faktor-Anmeldung abgeschaltet", log[0].GetProperty("what").GetString());
        Assert.Equal("Passwort neu gesetzt", log[1].GetProperty("what").GetString());
        Assert.Equal("Anna", log[1].GetProperty("by").GetString());

        var chat = _fx.Factory.Services.GetRequiredService<ChatStore>();
        var room = Pukki.RoomOf(chat, _fx.Id("cleo"))!.Value;
        Assert.Contains(chat.Messages(_fx.Id("cleo"), room, limit: 5), m => m.Text?.Contains("Passwort neu gesetzt") == true && m.Text.Contains("Anna"));

        // Eigene Änderung: nur ins Protokoll, ohne Verwaltung
        var cleo = await Login("cleo", "neu-geheim-123");
        (await cleo.PostAsJsonAsync("/api/auth/password", new { old = "neu-geheim-123", @new = "geheim-123456" })).EnsureSuccessStatusCode();
        log = await Log("cleo");
        Assert.Equal("Passwort geändert", log[0].GetProperty("what").GetString());
        Assert.Equal(JsonValueKind.Null, log[0].GetProperty("by").ValueKind);
    }

    [Fact]
    public async Task Verwaltungsrecht_und_eigenes_Konto()
    {
        var admin = await Login("anna");
        (await admin.PutAsJsonAsync($"/api/admin/users/{_fx.Id("dora")}", new { isAdmin = true })).EnsureSuccessStatusCode();
        (await admin.PutAsJsonAsync($"/api/admin/users/{_fx.Id("dora")}", new { isAdmin = false })).EnsureSuccessStatusCode();
        var log = await Log("dora");
        Assert.Equal("Verwaltungsrecht entzogen", log[0].GetProperty("what").GetString());
        Assert.Equal("Verwaltungsrecht erteilt", log[1].GetProperty("what").GetString());
        // Nichts geändert (Name): kein Eintrag
        (await admin.PutAsJsonAsync($"/api/admin/users/{_fx.Id("dora")}", new { displayName = "Dora" })).EnsureSuccessStatusCode();
        Assert.Equal(2, (await Log("dora")).Count);
    }

    private string Last(string login)
    {
        var chat = _fx.Factory.Services.GetRequiredService<ChatStore>();
        return chat.Messages(_fx.Id(login), Pukki.RoomOf(chat, _fx.Id(login))!.Value, limit: 5).OrderByDescending(m => m.Id).First().Text!;
    }

    [Fact]
    public async Task Hinweise_in_der_Sprache_der_Person_Mail_in_der_des_Mailkontos()
    {
        var sp = _fx.Factory.Services;
        var space = _fx.Space("ben");
        var account = new MailAccount { Name = "Ben", Email = "ben@beispiel.de", ImapHost = "", SmtpHost = "smtp.beispiel.invalid", Language = "de" };
        space.UpdateSettings(s => s.MailAccounts.Add(account));
        MimeKit.MimeMessage Queued()
        {
            using var raw = new MemoryStream((byte[])space.Db.Scalar("SELECT raw FROM mail_queue ORDER BY id DESC LIMIT 1")!);
            return MimeKit.MimeMessage.Load(raw);
        }
        string Mail()
        {
            // Absender „dmOffice“, und keine Kopie in „Gesendet“; eine eigene Mail an sich selbst behält sie
            var m = Queued();
            Assert.Equal("dmOffice", m.From[0].Name);
            Assert.False(SecurityMails.SavesCopy(space.Db, account, m));
            var text = m.TextBody;
            m.Subject = "Notiz an mich";
            Assert.True(SecurityMails.SavesCopy(space.Db, account, m));
            return text;
        }

        SecurityNotice.Important(sp, _fx.Id("ben"), "Tresor eingerichtet");
        Assert.StartsWith("🔐 An deinem Konto wurde gerade geändert: Tresor eingerichtet. Falls", Last("ben"));
        Assert.StartsWith("An deinem dmOffice-Konto wurde gerade geändert: Tresor eingerichtet", Mail());

        // Keine Sprache gewählt, Oberfläche englisch: Pukki englisch, die Mail weiter nach dem Mailkonto
        var ben = await Login("ben");
        (await ben.GetAsync("/api/settings/ui?lang=en")).EnsureSuccessStatusCode();
        SecurityNotice.Important(sp, _fx.Id("ben"), "Tresor eingerichtet");
        Assert.StartsWith("🔐 Your account was just changed: vault set up. If", Last("ben"));
        Assert.StartsWith("An deinem dmOffice-Konto wurde gerade geändert: Tresor eingerichtet", Mail());

        space.UpdateSettings(s => s.MailAccounts.Single(a => a.Id == account.Id).Language = "en");
        SecurityNotice.Important(sp, _fx.Id("ben"), "neuer Browser (Edge unter Windows, Adresse 10.0.0.1)", login: true);
        Assert.StartsWith("🔐 New sign-in to your account: new browser (Edge on Windows, address 10.0.0.1). If", Last("ben"));
        Assert.StartsWith("New sign-in to your dmOffice account: new browser (Edge on Windows, address 10.0.0.1)", Mail());

        SecurityNotice.ByAdmin(sp, _fx.Id("ben"), _fx.Id("anna"), "Zwei-Faktor-Anmeldung abgeschaltet");
        Assert.StartsWith("🔐 Anna changed something about your account in the administration: two-step verification turned off. If", Last("ben"));
        Assert.Contains("in the administration: two-step verification turned off", Mail());

        // Im Protokoll steht weiter der deutsche Text, die Oberfläche übersetzt ihn
        Assert.Equal("Zwei-Faktor-Anmeldung abgeschaltet", (await Log("ben"))[0].GetProperty("what").GetString());
    }
}
