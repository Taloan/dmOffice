using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>KI im Haushalt (Kennung hhaiadmin): serverweite Einstellung der Verwaltung, Vorgabe deaktiviert.</summary>
[Collection("server")]
public class HouseholdAiAdminTests : IClassFixture<ChatFixture>, IDisposable
{
    private readonly ChatFixture _fx;
    private readonly List<string> _before;

    public HouseholdAiAdminTests(ChatFixture fx)
    {
        _fx = fx;
        _before = Features.InReleaseOff.ToList();
    }

    public void Dispose() => Features.Set(_before);

    private async Task<HttpClient> Session(string login)
    {
        var c = _fx.Factory.CreateClient(new() { HandleCookies = true });
        Assert.True((await c.PostAsJsonAsync("/api/auth/login", new { login, password = "geheim-123456" })).IsSuccessStatusCode);
        c.DefaultRequestHeaders.Add("X-Requested-With", "XMLHttpRequest");
        return c;
    }

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        var text = await r.Content.ReadAsStringAsync();
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {text}");
        return text.Length > 0 ? JsonDocument.Parse(text).RootElement.Clone() : default;
    }

    private static async Task Refused(Task<HttpResponseMessage> call, HttpStatusCode status)
    {
        var r = await call;
        Assert.True(r.StatusCode == status, $"{r.RequestMessage?.Method} {r.RequestMessage?.RequestUri}: {r.StatusCode} {await r.Content.ReadAsStringAsync()}");
    }

    [Fact]
    public async Task KI_im_Haushalt_nur_wenn_der_Admin_sie_aktiviert_hat()
    {
        Features.Set(_before.Where(x => x is not (Features.Household or Features.HouseholdAiAdmin)));
        var anna = await Session("anna");   // Admin
        var ben = await Session("ben");
        var config = _fx.Factory.Services.GetRequiredService<ServerConfig>();
        config.Update(c => { c.AiProvider = "openai"; c.AiEndpoint = "http://127.0.0.1:9/v1"; c.AiModel = "test"; });
        await Json(await anna.PutAsJsonAsync($"/api/admin/users/{_fx.Id("anna")}", new { aiAllowed = true }));
        var h = (await Json(await anna.PostAsJsonAsync("/api/household", new { name = "KI" }))).GetProperty("id").GetInt64();
        async Task<bool> Offered() => (await Json(await anna.GetAsync($"/api/household/{h}/settings"))).GetProperty("ai").GetBoolean();
        Task<HttpResponseMessage> Ask() => anna.PostAsJsonAsync($"/api/household/{h}/categorize", new { merchant = "Laden", names = new[] { "Brot" } });

        // Vorgabe: deaktiviert
        Assert.False((await Json(await anna.GetAsync("/api/admin/household"))).GetProperty("ai").GetBoolean());
        Assert.False(await Offered());
        await Refused(Ask(), HttpStatusCode.BadRequest);
        await Refused(ben.PutAsJsonAsync("/api/admin/household", new { ai = true }), HttpStatusCode.Forbidden);

        await Json(await anna.PutAsJsonAsync("/api/admin/household", new { ai = true }));
        Assert.True(await Offered());
        await Json(await Ask());
        // Ohne Freigabe für das Konto bleibt es dabei
        await Json(await anna.PutAsJsonAsync($"/api/admin/users/{_fx.Id("anna")}", new { aiAllowed = false }));
        Assert.False(await Offered());
        await Refused(Ask(), HttpStatusCode.BadRequest);

        // Ohne Kennung zählt nur die Freigabe für das Konto
        await Json(await anna.PutAsJsonAsync($"/api/admin/users/{_fx.Id("anna")}", new { aiAllowed = true }));
        config.Update(c => c.HouseholdAi = false);
        Features.Set(_before.Where(x => x != Features.Household).Append(Features.HouseholdAiAdmin));
        Assert.True(await Offered());
        await Refused(anna.GetAsync("/api/admin/household"), HttpStatusCode.NotFound);
    }
}
