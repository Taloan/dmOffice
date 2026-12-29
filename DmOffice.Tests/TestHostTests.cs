using System.Runtime.CompilerServices;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace DmOffice.Tests;

/// <summary>Ein beendeter Testserver darf keinen Speicher festhalten, sonst wächst der Lauf aller Klassen auf mehrere GB.</summary>
[Collection("server")]
public class TestHostTests
{
    [Fact]
    public void Die_Bremse_eines_beendeten_Servers_laeuft_nicht_weiter()
    {
        var options = Run();
        Assert.False(TestHost.LimiterRuns(options));
    }


    [MethodImpl(MethodImplOptions.NoInlining)]
    private static object Run(Action? running = null)
    {
        var dir = Directory.CreateTempSubdirectory("dmhost");
        Environment.SetEnvironmentVariable("DMOFFICE_DATA", dir.FullName);
        var factory = new WebApplicationFactory<Program>();
        try
        {
            using var c = factory.CreateClient();
            var options = factory.Services.GetRequiredService<IOptions<RateLimiterOptions>>().Value;
            Assert.True(TestHost.LimiterRuns(options)); // sonst haben sich die Interna geändert und TestHost gibt nichts mehr frei
            running?.Invoke();
            return options;
        }
        finally
        {
            TestHost.Stop(factory);
            try { dir.Delete(true); } catch (IOException) { }
        }
    }
}
