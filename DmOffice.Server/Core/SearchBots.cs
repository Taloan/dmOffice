using System.Net;

namespace DmOffice.Core;

/// <summary>
/// Kennung searchbots: Adressen der Suchmaschinen und KI-Suchen laut den Listen ihrer Betreiber (searchbots.txt, erzeugt von
/// tools/suchmaschinen.mjs). Das Security Center sperrt sie nicht von selbst - AbuseIPDB führt auch sie als Angreifer. Es zählt
/// allein die Adresse, nie der User-Agent: den kann jeder vortäuschen.
/// </summary>
public static class SearchBots
{
    private static readonly Lazy<IPNetwork[]> Nets = new(Load);

    /// <summary>Nur wer eine öffentliche Website betreibt, will gefunden werden. Ohne das Modul gelten für Suchmaschinen die üblichen Sperren.</summary>
    public static bool Wanted => WantedOverride ?? Plugins.PluginHost.On("website");
    internal static bool? WantedOverride;

    public static int Count => Nets.Value.Length;

    public static bool Contains(IPAddress ip)
    {
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        foreach (var n in Nets.Value) if (n.Contains(ip)) return true;
        return false;
    }

    private static IPNetwork[] Load()
    {
        using var s = typeof(SearchBots).Assembly.GetManifestResourceStream("DmOffice.Core.searchbots.txt")!;
        using var r = new StreamReader(s);
        var list = new List<IPNetwork>();
        while (r.ReadLine() is { } line)
            if (line.Length > 0 && line[0] != '#' && IPNetwork.TryParse(line, out var n)) list.Add(n);
        return [.. list];
    }
}
