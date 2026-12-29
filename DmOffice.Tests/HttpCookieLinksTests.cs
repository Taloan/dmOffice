using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace DmOffice.Tests;

/// <summary>
/// Links mit Passwort über HTTP, wenn im Browser schon ein Secure-Cookie desselben Links liegt (vorher über HTTPS geöffnet): Der Browser
/// nimmt dann nur das Cookie unter dem zweiten Namen an und schickt auch nur dieses mit.
/// </summary>
[Collection("server")]
public sealed class HttpCookieLinksTests : IClassFixture<ChatFixture>
{
    private const string Pw = "sesam-öffne";
    private readonly ChatFixture _fx;
    public HttpCookieLinksTests(ChatFixture fx) => _fx = fx;

    /// <summary>Cookies einer Antwort als „Name=Wert“, dazu ob Secure gesetzt ist.</summary>
    internal static List<(string Pair, bool Secure)> SetCookies(HttpResponseMessage r) =>
        (r.Headers.TryGetValues("Set-Cookie", out var all) ? all : [])
        .Select(c => (c.Split(';')[0], c.Contains("; secure", StringComparison.OrdinalIgnoreCase))).ToList();

    /// <summary>Das Cookie unter dem zweiten Namen.</summary>
    internal static string Second(HttpResponseMessage r) => Assert.Single(SetCookies(r), c => c.Pair.Split('=')[0].EndsWith("_http")).Pair;

    private static async Task<JsonElement> Json(HttpResponseMessage r)
    {
        var body = await r.Content.ReadAsStringAsync();
        Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    private HttpClient Anon(string scheme) => _fx.Factory.CreateClient(new() { BaseAddress = new Uri(scheme + "://localhost"), HandleCookies = false });

    private static Task<HttpResponseMessage> Get(HttpClient c, string url, string cookie)
    {
        var r = new HttpRequestMessage(HttpMethod.Get, url);
        r.Headers.Add("Cookie", cookie);
        return c.SendAsync(r);
    }

    private async Task Check(string url)
    {
        var http = Anon("http");
        Assert.Equal(HttpStatusCode.Unauthorized, (await http.GetAsync(url + "/")).StatusCode);
        var ok = await http.PostAsJsonAsync(url + "/auth", new { password = Pw });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal(2, SetCookies(ok).Count);
        // Nur eines der beiden kommt an: beide Namen gelten für sich
        foreach (var (pair, _) in SetCookies(ok)) Assert.Equal(HttpStatusCode.OK, (await Get(http, url + "/", pair)).StatusCode);
        // Ein verändertes Cookie gilt auch unter dem zweiten Namen nicht
        Assert.Equal(HttpStatusCode.Unauthorized, (await Get(http, url + "/", Second(ok).Split('=')[0] + "=" + new string('x', 40))).StatusCode);

        // Über HTTPS bleibt es bei einem Cookie mit Secure
        var https = Anon("https");
        var secure = await https.PostAsJsonAsync(url + "/auth", new { password = Pw });
        var only = Assert.Single(SetCookies(secure));
        Assert.True(only.Secure);
        Assert.False(only.Pair.Split('=')[0].EndsWith("_http"));
        Assert.Equal(HttpStatusCode.OK, (await Get(https, url + "/", only.Pair)).StatusCode);
    }

    [Fact]
    public async Task Freigabelink_oeffnet_ueber_Http_trotz_Secure_Cookie()
    {
        var c = _fx.As("ben");
        (await c.PostAsJsonAsync("/api/files/mkdir", new { path = "CookieLink" })).EnsureSuccessStatusCode();
        var link = await Json(await c.PostAsJsonAsync("/api/files/links", new { path = "CookieLink", mode = "read", password = Pw }));
        await Check("/api/public/" + link.GetProperty("token").GetString());
    }

    [Fact]
    public async Task Albumlink_oeffnet_ueber_Http_trotz_Secure_Cookie()
    {
        var c = _fx.Factory.CreateClient(new() { HandleCookies = true });
        (await c.PostAsJsonAsync("/api/auth/login", new { login = "ben", password = "geheim-123456" })).EnsureSuccessStatusCode();
        var album = (await Json(await c.PostAsJsonAsync("/api/gallery/albums", new { name = "Cookie" }))).GetProperty("id").GetInt64();
        var link = await Json(await c.PostAsJsonAsync($"/api/gallery/albums/{album}/links", new { download = true, password = Pw }));
        await Check("/api/public-album/" + link.GetProperty("token").GetString());
    }
}
