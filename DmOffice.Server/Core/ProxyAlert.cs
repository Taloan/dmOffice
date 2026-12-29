using System.Net;

namespace DmOffice.Core;

/// <summary>
/// Kennung proxyalert: Ein Reverse-Proxy im eigenen Netz schickt Anfragen weiter, ist aber nicht bestätigt. Dann kommt jeder Besucher mit
/// der Adresse des Proxys an, und private Netze sperrt das Security Center nie. Pukki sagt es allen Administratoren, höchstens einmal
/// je Woche und Adresse. Absender mit öffentlicher Adresse zählen nicht: Dort wirken die Sperren, und solche Kopfzeilen schickt jeder Scanner.
/// </summary>
public sealed class ProxyAlert(SecurityCenter center, UserStore users, IServiceProvider services, ILogger<ProxyAlert> log) : BackgroundService
{
    /// <summary>Einzelne Anfragen (ein Test, ein falsch eingestelltes Gerät) melden noch nichts.</summary>
    public const int MinHits = 20;
    public static readonly TimeSpan Again = TimeSpan.FromDays(7);
    private static readonly IPNetwork[] Private = SecurityCenter.BuiltIn.Select(IPNetwork.Parse).ToArray();

    /// <summary>Welche Absender zu melden sind.</summary>
    public static List<ProxyConfirm.Entry> Open(IEnumerable<ProxyConfirm.Entry> all, DateTime now) =>
        all.Where(e => e.State == ProxyConfirm.Seen && e.Hits >= MinHits && now - e.Last < TimeSpan.FromHours(1)
            && IPAddress.TryParse(e.Address, out var ip) && !IPAddress.IsLoopback(ip) && Private.Any(n => n.Contains(ip))).ToList();

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        try
        {
            while (true)
            {
                await Task.Delay(TimeSpan.FromMinutes(5), stop);
                try { Check(DateTime.UtcNow); }
                catch (Exception e) when (e is not OutOfMemoryException) { log.LogWarning("Hinweis auf einen Reverse-Proxy: {Error}", e.Message); }
            }
        }
        catch (OperationCanceledException) { }
    }

    internal int Check(DateTime now)
    {
        if (!Features.On(Features.ProxyAlert) || !Features.On(Features.SecurityCenter) || ProxyConfirm.Shared is not { } list) return 0;
        var told = 0;
        foreach (var p in Open(list.List(), now))
        {
            if (center.ProxyTold(p.Address) is { } at && now - at < Again) continue;
            center.SetProxyTold(p.Address, now);
            told++;
            var de = $"⚠️ Über {p.Address} kommen weitergeleitete Anfragen, die Adresse ist aber nicht als Reverse-Proxy bestätigt. dmOffice sieht deshalb nicht, von welcher Adresse ein Besucher kommt, und kann Angreifer dahinter nicht sperren.\n"
                + "Ist das dein Reverse-Proxy, kannst du ihn in der Verwaltung unter Sicherheit → Reverse-Proxys bestätigen.";
            var en = $"⚠️ Forwarded requests are coming in from {p.Address}, but this address is not confirmed as a reverse proxy. dmOffice therefore cannot see which address a visitor comes from and cannot block attackers behind it.\n"
                + "If this is your reverse proxy, you can confirm it in Admin under Security → Reverse proxies.";
            foreach (var a in users.All().Where(u => u.IsAdmin && !u.LockedOut))
                try { SecurityNotice.FromPukki(services, a.Id, de, en); }
                catch (Exception e) when (e is not OutOfMemoryException) { log.LogWarning("Hinweis an {User} über Pukki: {Error}", a.Login, e.Message); }
        }
        return told;
    }
}
