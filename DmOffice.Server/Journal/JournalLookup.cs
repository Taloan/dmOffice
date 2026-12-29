using System.Globalization;
using System.Text.Json;
using DmOffice.Core;

namespace DmOffice.Journal;

/// <summary>
/// Wetter (Core/WeatherLookup) und Ortsname zu einem Tagebucheintrag - nur, wenn der Benutzer es einschaltet (Ort und Datum gehen dabei an Dienste
/// außerhalb): Wetter von Open-Meteo (kostenlos, ohne Anmeldung, auch rückwirkend aus dem Archiv), Ortsname von OpenStreetMap
/// (Nominatim, höchstens eine Anfrage je Sekunde).
/// </summary>
public static class JournalLookup
{
    private const string Key = "journal.lookup";
    private static readonly SemaphoreSlim NominatimGate = new(1, 1);
    private static DateTime _lastNominatim = DateTime.MinValue;

    public static bool Enabled(UserDb db) => db.Get(Key) == "1";
    public static void SetEnabled(UserDb db, bool on) => db.Set(Key, on ? "1" : null);

    /// <summary>Ortsname zu Koordinaten: Ort bzw. Stadtteil und Land, z. B. „Füssen, Deutschland“.</summary>
    public static async Task<string?> PlaceName(HttpClient http, double lat, double lon, CancellationToken ct, string language = "de")
    {
        await NominatimGate.WaitAsync(ct);
        try
        {
            var wait = TimeSpan.FromSeconds(1.1) - (DateTime.UtcNow - _lastNominatim);
            if (wait > TimeSpan.Zero) await Task.Delay(wait, ct);
            _lastNominatim = DateTime.UtcNow;
            using var req = new HttpRequestMessage(HttpMethod.Get, "https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=" + (language == "en" ? "en" : "de")
                + $"&lat={lat.ToString("0.######", CultureInfo.InvariantCulture)}&lon={lon.ToString("0.######", CultureInfo.InvariantCulture)}");
            req.Headers.UserAgent.ParseAdd("dmOffice/2.0 (Tagebuch; https://github.com/Taloan/dmOffice)");
            using var res = await http.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode) return null;
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
            if (!doc.RootElement.TryGetProperty("address", out var a)) return null;
            string? Get(params string[] keys) => keys.Select(k => a.TryGetProperty(k, out var v) ? v.GetString() : null).FirstOrDefault(v => !string.IsNullOrWhiteSpace(v));
            var place = Get("city", "town", "village", "municipality", "suburb", "hamlet", "county");
            var country = Get("country");
            return place == null ? country : country == null ? place : $"{place}, {country}";
        }
        catch (Exception e) when (e is HttpRequestException or JsonException or TaskCanceledException or InvalidOperationException) { return null; }
        finally { NominatimGate.Release(); }
    }

    // [feature:placesearch]
    /// <summary>Treffer der Ortssuche: Name für das Feld Ort, Einordnung (Region, Land) und Koordinaten.</summary>
    public sealed record PlaceMatch(string Name, string? Detail, double Lat, double Lon, bool Own = false);

    /// <summary>Orte zu einem Namen bei OpenStreetMap (Nominatim) - für Einträge ohne Foto- oder Standortdaten.</summary>
    public static async Task<List<PlaceMatch>> Search(HttpClient http, string query, CancellationToken ct, string language = "de")
    {
        await NominatimGate.WaitAsync(ct);
        try
        {
            var wait = TimeSpan.FromSeconds(1.1) - (DateTime.UtcNow - _lastNominatim);
            if (wait > TimeSpan.Zero) await Task.Delay(wait, ct);
            _lastNominatim = DateTime.UtcNow;
            using var req = new HttpRequestMessage(HttpMethod.Get, "https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=8&accept-language="
                + (language == "en" ? "en" : "de") + "&q=" + Uri.EscapeDataString(query));
            req.Headers.UserAgent.ParseAdd("dmOffice/2.0 (Tagebuch; https://github.com/Taloan/dmOffice)");
            using var res = await http.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode) return [];
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
            if (doc.RootElement.ValueKind != JsonValueKind.Array) return [];
            var list = new List<PlaceMatch>();
            foreach (var r in doc.RootElement.EnumerateArray())
            {
                if (!double.TryParse(r.TryGetProperty("lat", out var la) ? la.GetString() : null, NumberStyles.Float, CultureInfo.InvariantCulture, out var lat)
                    || !double.TryParse(r.TryGetProperty("lon", out var lo) ? lo.GetString() : null, NumberStyles.Float, CultureInfo.InvariantCulture, out var lon)) continue;
                var a = r.TryGetProperty("address", out var ad) ? ad : default;
                string? Get(params string[] keys) => a.ValueKind != JsonValueKind.Object ? null
                    : keys.Select(k => a.TryGetProperty(k, out var v) ? v.GetString() : null).FirstOrDefault(v => !string.IsNullOrWhiteSpace(v));
                var name = (r.TryGetProperty("name", out var n) ? n.GetString() : null) is { Length: > 0 } nm ? nm
                    : Get("city", "town", "village", "municipality", "suburb", "hamlet", "county") ?? query.Trim();
                var region = new[] { Get("city", "town", "village", "municipality"), Get("county"), Get("state"), Get("country") }
                    .Where(x => !string.IsNullOrWhiteSpace(x) && x != name).Distinct().ToList();
                var detail = region.Count > 0 ? string.Join(", ", region) : null;
                // Gleicher Name und gleiche Einordnung (z. B. Gemeinde und Ort): nur einmal
                if (list.Any(m => m.Name == name && m.Detail == detail)) continue;
                list.Add(new PlaceMatch(name, detail, Math.Round(lat, 6), Math.Round(lon, 6)));
            }
            return list;
        }
        catch (Exception e) when (e is HttpRequestException or JsonException or TaskCanceledException or InvalidOperationException) { return []; }
        finally { NominatimGate.Release(); }
    }
    // [/feature:placesearch]
}
