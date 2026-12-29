using System.Net;
using DmOffice.Core;

namespace DmOffice.Tests;

/// <summary>Kennung trapplus: POST auf Seiten der Oberfläche sperrt, Aufrufen nicht; unter /p/… nur Dateien, nach denen nur Scanner fragen.</summary>
[Collection("server")]
public class TrapPlusTests(FilesServerFixture fx) : IClassFixture<FilesServerFixture>
{
    private static int _last = 100;
    private static SecurityCenter Sc => SecurityCenter.Shared!;
    private (string Ip, HttpClient Client) New()
    {
        var ip = $"198.51.100.{Interlocked.Increment(ref _last)}";
        var c = fx.Client(signedIn: false);
        c.DefaultRequestHeaders.Remove("X-Test-Ip");
        c.DefaultRequestHeaders.Add("X-Test-Ip", ip);
        return (ip, c);
    }

    [Theory]
    [InlineData("/")]
    [InlineData("/login")]
    [InlineData("/index.html")]
    public async Task Post_auf_eine_Seite_sperrt(string path)
    {
        var (ip, c) = New();
        await c.GetAsync(path);
        Assert.Null(Sc.BlockOf(ip));
        Assert.Equal(HttpStatusCode.NotFound, (await c.PostAsync(path, new StringContent("x=1"))).StatusCode);
        Assert.StartsWith("Falle: POST", Sc.BlockOf(ip)!.Reason);
        Sc.Unblock(ip, "test");
    }

    [Fact]
    public async Task Andere_Methoden_und_echte_Wege_sperren_nicht()
    {
        var (ip, c) = New();
        // DAV-Programme fragen ohne Anmeldung zuerst so
        foreach (var m in new[] { "OPTIONS", "PROPFIND", "HEAD" }) await c.SendAsync(new HttpRequestMessage(new HttpMethod(m), "/"));
        await c.PostAsync("/api/auth/login", new StringContent("{\"login\":\"niemand\",\"password\":\"x\"}", System.Text.Encoding.UTF8, "application/json"));
        Assert.Null(Sc.BlockOf(ip));
    }

    [Fact]
    public void Koeder_sind_nur_Dateien_die_niemand_verlinkt()
    {
        foreach (var p in new[] { "/p/website/.env", "/p/website/en/.env.local", "/p/website/en/.git/config", "/p/website/.git", "/p/website/en/.aws/credentials", "/p/website/wp-config.php.bak", "/p/website/xmlrpc.php", "/p/website/en/appsettings.json", "/p/website/db.sql" })
            Assert.True(SecurityCenter.Bait(p), p);
        foreach (var p in new[] { "/p/website", "/p/website/en/environment", "/p/website/en/git", "/p/website/file/8/backup.zip", "/p/website/index.php", "/p/website/wp-content/uploads/bild.jpg", "/p/website/favicon.ico", "/p/website/robots.txt", "/p/website/sitemap.xml", "/p/website/mein.env", "/p/website/en/config.json" })
            Assert.False(SecurityCenter.Bait(p), p);
    }
}
