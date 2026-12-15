namespace DmOffice.Emergency;

/// <summary>
/// Alarm bei Fehlversuchen (Schalter emeralarm): Falsche Notfallcodes zu einem Paket zählen über alle Adressen. Ab
/// Berechtigte × 3 + Puffer in zehn Minuten schlägt dmOffice Alarm (Besitzer und Verwaltung) und bremst die beteiligten
/// Adressen stärker. Eine Sperre für alle gibt es bewusst nicht - sonst könnte ein Angreifer mit vielen falschen Codes die
/// echten Berechtigten aussperren. Die Sperre je Benutzer und Paket (fünf Versuche, dann eine Stunde) bleibt daneben bestehen.
/// </summary>
public static class EmergencyAlarm
{
    public static readonly TimeSpan Window = TimeSpan.FromMinutes(10);
    /// <summary>Nach einem Alarm: so lange gilt jede Adresse mit einem falschen Code zu diesem Paket als beteiligt; kein zweiter Alarm.</summary>
    public static readonly TimeSpan AlarmFor = TimeSpan.FromHours(1);
    /// <summary>Beteiligte Adressen: so lange gebremst (jeder weitere Fehlversuch verlängert).</summary>
    public static readonly TimeSpan SlowFor = TimeSpan.FromHours(1);
    /// <summary>Gebremst: höchstens eine Prüfung des Notfallcodes in diesem Abstand - ein echter Berechtigter kommt weiter durch.</summary>
    public static readonly TimeSpan SlowStep = TimeSpan.FromMinutes(2);
    public const int Buffer = 5;

    private sealed class Pkg { public readonly List<(DateTime At, string Ip)> Fails = new(); public DateTime? Alarmed; }
    private sealed class Slow { public DateTime Until; public DateTime Next; }

    private static readonly object Lock = new();
    private static readonly Dictionary<string, Pkg> Packages = new();
    private static readonly Dictionary<string, Slow> Slowed = new();

    /// <summary>Wie viele Benutzer das Paket anfordern dürfen (mit und ohne Konto, jeder einmal).</summary>
    public static int Entitled(EmergencyPackage p) =>
        Math.Max(1, p.Requesters.Concat(p.Contacts.Select(c => c.UserId ?? EmergencyStore.ContactPrefix + c.Id)).Distinct().Count());

    public static int Threshold(EmergencyPackage p) => Entitled(p) * 3 + Buffer;

    /// <summary>Darf von dieser Adresse jetzt ein Notfallcode geprüft werden? Gebremste Adressen nur einmal je <see cref="SlowStep"/>.</summary>
    public static bool MayTry(string? ip, DateTime now)
    {
        if (string.IsNullOrEmpty(ip)) return true;
        lock (Lock)
        {
            if (!Slowed.TryGetValue(ip, out var s) || s.Until <= now) return true;
            if (now < s.Next) return false;
            s.Next = now + SlowStep;
            return true;
        }
    }

    /// <summary>Ist die Adresse gerade gebremst (für den Fehlertext)?</summary>
    public static bool IsSlowed(string? ip, DateTime now)
    {
        if (string.IsNullOrEmpty(ip)) return false;
        lock (Lock) return Slowed.TryGetValue(ip, out var s) && s.Until > now;
    }

    /// <summary>Ergebnis eines neuen Alarms: Fehlversuche im Zeitfenster und beteiligte Adressen.</summary>
    public sealed record Alarm(int Count, int Threshold, List<string> Ips);

    /// <summary>Falscher Notfallcode zu <paramref name="p"/> von <paramref name="ip"/>. Rückgabe: ein neuer Alarm, sonst null.</summary>
    public static Alarm? Failed(EmergencyPackage p, string? ip, DateTime now)
    {
        ip = string.IsNullOrEmpty(ip) ? "?" : ip;
        lock (Lock)
        {
            Prune(now);
            if (!Packages.TryGetValue(p.Id, out var pk)) Packages[p.Id] = pk = new Pkg();
            pk.Fails.RemoveAll(f => now - f.At > Window);
            pk.Fails.Add((now, ip));
            // Gebremste Adresse probiert weiter: Bremse verlängern
            if (Slowed.TryGetValue(ip, out var s) && s.Until > now) { s.Until = now + SlowFor; s.Next = now + SlowStep; }
            // Laufender Alarm: jede Adresse mit einem falschen Code ist beteiligt
            if (pk.Alarmed is { } since && now - since < AlarmFor) { SlowDown(ip, now); return null; }
            var threshold = Threshold(p);
            if (pk.Fails.Count < threshold) return null;
            pk.Alarmed = now;
            var ips = pk.Fails.Select(f => f.Ip).Distinct().ToList();
            foreach (var x in ips) SlowDown(x, now);
            return new Alarm(pk.Fails.Count, threshold, ips);
        }
    }

    private static void SlowDown(string ip, DateTime now)
    {
        if (ip == "?") return;
        Slowed[ip] = new Slow { Until = now + SlowFor, Next = now + SlowStep };
    }

    private static void Prune(DateTime now)
    {
        foreach (var k in Slowed.Where(x => x.Value.Until <= now).Select(x => x.Key).ToList()) Slowed.Remove(k);
        foreach (var k in Packages.Where(x => x.Value.Fails.All(f => now - f.At > Window) && (x.Value.Alarmed == null || now - x.Value.Alarmed > AlarmFor)).Select(x => x.Key).ToList())
            Packages.Remove(k);
    }

    /// <summary>Nur für Tests.</summary>
    internal static void Reset() { lock (Lock) { Packages.Clear(); Slowed.Clear(); } }
}
