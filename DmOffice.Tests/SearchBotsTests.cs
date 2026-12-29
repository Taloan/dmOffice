using System.Net;
using DmOffice.Core;

namespace DmOffice.Tests;

/// <summary>Kennung searchbots: Suchmaschinen sperrt das Security Center nicht von selbst - nach Adresse, nie nach User-Agent.</summary>
[Collection("server")]
public class SearchBotsTests : IClassFixture<FilesServerFixture>, IDisposable
{
    private readonly FilesServerFixture fx;
    public SearchBotsTests(FilesServerFixture f) { fx = f; SearchBots.WantedOverride = true; }
    public void Dispose() => SearchBots.WantedOverride = null;

    private const string Bing = "40.77.167.123", OpenAi = "74.7.227.31", Google = "66.249.66.195";
    private static SecurityCenter Sc => SecurityCenter.Shared!;

    private HttpClient From(string ip, string? agent = null)
    {
        var c = fx.Client(signedIn: false);
        c.DefaultRequestHeaders.Remove("X-Test-Ip");
        c.DefaultRequestHeaders.Add("X-Test-Ip", ip);
        if (agent != null) c.DefaultRequestHeaders.UserAgent.ParseAdd(agent);
        return c;
    }

    [Fact]
    public void Liste_ist_gefuellt_und_nennt_nur_Suchmaschinen()
    {
        Assert.True(SearchBots.Count > 500);
        foreach (var ip in new[] { Bing, OpenAi, Google, "::ffff:" + Bing, "2001:4860:4801:10::1" }) Assert.True(SearchBots.Contains(IPAddress.Parse(ip)), ip);
        foreach (var ip in new[] { "195.178.110.10", "34.73.155.12", "203.0.113.7", "8.8.8.8", "192.168.1.1" }) Assert.False(SearchBots.Contains(IPAddress.Parse(ip)), ip);
    }

    [Fact]
    public async Task Bei_AbuseIPDB_gefuehrte_Suchmaschine_kommt_durch_andere_nicht()
    {
        var bad = "203.0.113.201";
        var before = Sc.Current;
        SecurityCenter.CheckOverride = (_, _) => Task.FromResult<int?>(100);
        try
        {
            Sc.SaveAbuseKey("test-key");
            Sc.Save(before with { AbuseCheck = true, AbuseScore = 90 });
            Assert.Equal(HttpStatusCode.OK, (await From(Bing).GetAsync("/api/health")).StatusCode);
            Assert.Null(Sc.BlockOf(Bing));
            // Nur der User-Agent einer Suchmaschine genügt nicht
            Assert.Equal(HttpStatusCode.Forbidden, (await From(bad, "Mozilla/5.0 (compatible; bingbot/2.0)").GetAsync("/api/health")).StatusCode);
            Assert.NotNull(Sc.BlockOf(bad));
        }
        finally
        {
            SecurityCenter.CheckOverride = null;
            Sc.Save(before); Sc.SaveAbuseKey(null); Sc.Unblock(bad, "test");
        }
    }

    [Fact]
    public async Task Unbekannter_Weg_gibt_404_ohne_Sperre()
    {
        Assert.Equal(HttpStatusCode.NotFound, (await From(Google).GetAsync("/alte-seite")).StatusCode);
        Assert.Null(Sc.BlockOf(Google));
        Assert.Equal(HttpStatusCode.OK, (await From(Google).GetAsync("/api/health")).StatusCode);
    }

    [Fact]
    public async Task Fruehere_Sperre_entfaellt_eine_von_Hand_bleibt()
    {
        Sc.BlockNow(OpenAi, "AbuseIPDB: 100 %", DateTime.UtcNow.AddDays(7), null);
        Assert.Equal(HttpStatusCode.OK, (await From(OpenAi).GetAsync("/api/health")).StatusCode);
        Assert.Null(Sc.BlockOf(OpenAi));
        Sc.BlockNow(OpenAi, "von Hand gesperrt", null, "admin");
        try { Assert.Equal(HttpStatusCode.Forbidden, (await From(OpenAi).GetAsync("/api/health")).StatusCode); }
        finally { Sc.Unblock(OpenAi, "test"); }
    }

    [Fact]
    public async Task Ohne_Website_gelten_die_ueblichen_Sperren()
    {
        SearchBots.WantedOverride = null;
        Assert.False(SearchBots.Wanted);
        await From(Google).GetAsync("/alte-seite");
        Assert.NotNull(Sc.BlockOf(Google));
        Sc.Unblock(Google, "test");
    }
}
