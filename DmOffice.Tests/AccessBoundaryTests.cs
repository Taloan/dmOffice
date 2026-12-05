using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;

namespace DmOffice.Tests;

public class LoginFailureTests
{
    [Fact]
    public async Task Parallele_Fehlversuche_erreichen_die_Sperrschwelle()
    {
        var key = Auth.NameKey(Guid.NewGuid().ToString("N"));
        try
        {
            await Parallel.ForAsync(0, 5, new ParallelOptions { MaxDegreeOfParallelism = 5 }, (_, _) =>
            {
                Auth.Failed(key);
                return ValueTask.CompletedTask;
            });
            Assert.True(Auth.Blocked(key));
        }
        finally { Auth.Succeeded(key); }
    }
}

[Collection("server")]
public class AccessBoundaryTests(SharedCalendarFixture fixture) : IClassFixture<SharedCalendarFixture>
{
    [Fact]
    public async Task Private_Notiz_ist_nur_fuer_den_Besitzer_lesbar()
    {
        using var owner = fixture.As("anna");
        using var stranger = fixture.As("dora");
        using var anonymous = fixture.Factory.CreateClient(new() { AllowAutoRedirect = false });
        using var created = await owner.PostAsJsonAsync("/api/notes", new { folder = (string?)null });
        created.EnsureSuccessStatusCode();
        var note = await created.Content.ReadFromJsonAsync<JsonElement>();
        var path = "/api/notes/" + note.GetProperty("id").GetInt64();
        using var allowed = await owner.GetAsync(path);
        using var denied = await stranger.GetAsync(path);
        using var rejected = await anonymous.GetAsync(path);
        Assert.Equal(HttpStatusCode.OK, allowed.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, rejected.StatusCode);
    }

    [Theory]
    [InlineData("anna", HttpStatusCode.OK)]
    [InlineData("ben", HttpStatusCode.Forbidden)]
    public async Task Benutzerverwaltung_verlangt_Adminrolle(string login, HttpStatusCode expected)
    {
        using var client = fixture.Factory.CreateClient(new() { AllowAutoRedirect = false });
        using var session = await client.PostAsJsonAsync("/api/auth/login", new { login, password = "geheim-123456" });
        session.EnsureSuccessStatusCode();
        using var response = await client.GetAsync("/api/admin/users");
        Assert.Equal(expected, response.StatusCode);
    }
}
