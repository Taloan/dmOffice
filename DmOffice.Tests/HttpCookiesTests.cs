using Microsoft.AspNetCore.Http;

namespace DmOffice.Tests;

/// <summary>Cookies über HTTP zusätzlich unter einem zweiten Namen: Ein Secure-Cookie desselben Namens verhindert die Anmeldung nicht.</summary>
public sealed class HttpCookiesTests
{
    private const string Value = "abcdefghijklmnopqrstuvwxyz";

    private static HttpContext Context(string? cookies = null, bool https = false)
    {
        var c = new DefaultHttpContext();
        c.Request.Scheme = https ? "https" : "http";
        if (cookies != null) c.Request.Headers.Cookie = cookies;
        return c;
    }

    [Theory]
    [InlineData(false, 2)]
    [InlineData(true, 1)]
    public void Nur_ueber_Http_gibt_es_den_zweiten_Namen(bool https, int count)
    {
        var c = Context(https: https);
        new SecureForwardedCookies().AppendResponseCookie(c, "dmoffice", Value, new CookieOptions { Secure = https });
        Assert.Equal(count, c.Response.Headers.SetCookie.Count);
        var d = Context(https: https);
        HttpCookies.Append(d, "dm_known", Value, new CookieOptions { Secure = https });
        Assert.Equal(count, d.Response.Headers.SetCookie.Count);
    }

    [Theory]
    [InlineData("dmoffice=" + Value)]
    [InlineData("dmoffice_http=" + Value)]
    [InlineData("dmoffice=" + Value + "; dmoffice_http=zzzzzzzzzzzzzzzzzzzzzzzz")]
    public void Beide_Namen_werden_gelesen(string cookies)
    {
        var c = Context(cookies);
        Assert.Equal(Value, new SecureForwardedCookies().GetRequestCookie(c, "dmoffice"));
        Assert.Equal(Value, HttpCookies.Token(c.Request, "dmoffice"));
    }

    [Fact]
    public void Abmelden_loescht_beide()
    {
        var c = Context("dmoffice=" + Value + "; dmoffice_http=" + Value);
        new SecureForwardedCookies().DeleteCookie(c, "dmoffice", new CookieOptions { Path = "/" });
        Assert.Contains(c.Response.Headers.SetCookie, x => x!.StartsWith("dmoffice=;"));
        Assert.Contains(c.Response.Headers.SetCookie, x => x!.StartsWith("dmoffice_http=;"));
    }
}
