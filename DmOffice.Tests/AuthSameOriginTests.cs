using Microsoft.AspNetCore.Http;

namespace DmOffice.Tests;

/// <summary>Origin ohne Sec-Fetch-Site: Schema, Rechnername und Port müssen zur öffentlichen Adresse der Anfrage passen.</summary>
public class AuthSameOriginTests
{
    [Theory]
    [InlineData("https://office.example", "https", "office.example", true)]
    [InlineData("https://office.example:443", "https", "office.example", true)]
    [InlineData("https://office.example", "https", "office.example:443", true)]
    [InlineData("https://OFFICE.example", "https", "office.example", true)]
    [InlineData("http://localhost", "http", "localhost", true)]
    [InlineData("http://127.0.0.1:5123", "http", "127.0.0.1:5123", true)]   // dmOffice Desktop
    [InlineData("http://[::1]:5123", "http", "[::1]:5123", true)]
    [InlineData("https://office.example:8443", "https", "office.example:8443", true)]
    [InlineData("http://office.example", "https", "office.example", false)]  // anderes Schema
    [InlineData("https://office.example:8443", "https", "office.example", false)] // anderer Port
    [InlineData("http://127.0.0.1:5124", "http", "127.0.0.1:5123", false)]
    [InlineData("https://fremd.example", "https", "office.example", false)]
    [InlineData("https://office.example.fremd.example", "https", "office.example", false)]
    [InlineData("null", "https", "office.example", false)]
    [InlineData("capacitor://localhost", "http", "localhost", false)]
    [InlineData("https://bücher.example", "https", "xn--bcher-kva.example", true)]
    public void Vergleicht_Schema_Host_und_Port(string origin, string scheme, string host, bool same) =>
        Assert.Equal(same, Auth.SameOrigin(origin, scheme, new HostString(host)));
}
