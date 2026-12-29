using System.Collections;
using System.Reflection;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace DmOffice.Tests;

/// <summary>
/// Beendet einen Testserver so, dass sein Speicher frei wird. Factory.Dispose() allein reicht nicht: Die Bremse von ASP.NET
/// (UseRateLimiter) legt je Server einen Begrenzer mit eigenem Zeitgeber an und gibt ihn nie frei. Der Zeitgeber hält die
/// ganze Kette der Anfragen und damit den Server fest - je Testklasse rund 60 MB, über alle Klassen mehrere GB. Der echte
/// Server legt genau einen an, dort ist das ohne Folgen.
/// </summary>
internal static class TestHost
{
    private const BindingFlags Any = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic;

    public static void Stop(WebApplicationFactory<Program> factory)
    {
        object? options = null, clients = null;
        try
        {
            options = factory.Services.GetService<IOptions<RateLimiterOptions>>()?.Value;
            clients = factory.Services.GetService<IHttpClientFactory>();
        }
        catch (ObjectDisposedException) { }
        factory.Dispose();
        if (options != null) StopLimiter(options);
        if (clients != null) StopHandlers(clients);
        SqliteConnection.ClearAllPools(); // Zeitgeber der Verbindungspools und offene Datenbankdateien
    }

    /// <summary>Den Begrenzer des Servers mit diesen Einstellungen freigeben.</summary>
    private static void StopLimiter(object options) => (Find(options) as IDisposable)?.Dispose();

    /// <summary>Die Zeitgeber der HTTP-Clients: Jeder hält seinen Server sonst noch rund zwei Minuten fest.</summary>
    private static void StopHandlers(object clients)
    {
        (Get(clients, "_cleanupTimer") as IDisposable)?.Dispose();
        if (Get(clients, "_activeHandlers") is not IDictionary active) return;
        foreach (var lazy in active.Values)
            (Get(lazy?.GetType().GetProperty("Value")?.GetValue(lazy), "_timer") as IDisposable)?.Dispose();
        active.Clear();
    }

    /// <summary>Läuft der Begrenzer des Servers mit diesen Einstellungen?</summary>
    internal static bool LimiterRuns(object options) => Find(options) != null;

    private static object? Find(object options)
    {
        for (var i = 0; i < 10; i++) // noch einmal, falls der Zeitgeber gerade auslöst
        {
            if (i > 0) Thread.Sleep(20);
            if (Limiters().Find(l => Same(Get(Target(Get(l, "_partitioner")), "_policyMap"), Get(options, "<PolicyMap>k__BackingField"))) is { } limiter) return limiter;
        }
        return null;
    }

    /// <summary>Gehören beide Listen zum selben Server? Die Bremse kopiert die Liste, die Regeln darin sind dieselben Objekte.</summary>
    private static bool Same(object? a, object? b) =>
        a is IDictionary x && b is IDictionary y && x.Values.Cast<object>().Any(v => y.Values.Cast<object>().Any(w => ReferenceEquals(v, w)));

    /// <summary>Begrenzer, deren Zeitgeber läuft. Der Weg geht über Interna von .NET: Ändern sie sich, wird nur nichts gefunden.</summary>
    private static List<object> Limiters()
    {
        var found = new List<object>();
        var queue = typeof(Timer).Assembly.GetType("System.Threading.TimerQueue");
        if (queue?.GetProperty("Instances", Any)?.GetValue(null) is not IEnumerable queues) return found;
        foreach (var q in queues)
            lock (q)
                foreach (var list in new[] { "_shortTimers", "_longTimers" })
                    for (var t = Get(q, list); t != null; t = Get(t, "_next"))
                        if (Get(t, "_state") is { } state && state.GetType().Name == "TimerAwaitable"
                            && Get(Get(Target(Get(state, "_callback")), "StateMachine"), "<>4__this") is IDisposable limiter && Get(limiter, "_partitioner") != null)
                            found.Add(limiter);
        return found;
    }

    private static object? Target(object? d) => (d as Delegate)?.Target;

    private static object? Get(object? o, string field)
    {
        for (var t = o?.GetType(); t != null; t = t.BaseType)
            if (t.GetField(field, Any | BindingFlags.DeclaredOnly) is { } f) return f.GetValue(o);
        return null;
    }
}
