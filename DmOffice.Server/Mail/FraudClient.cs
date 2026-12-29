// [feature:fraudshare]
using System.Buffers.Binary;
using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace DmOffice.Mail;

/// <summary>
/// Verbindung zum Dienst „dmOffice Fraud &amp; Junk Prevention“ (Protokoll v1). Nur Registrierung und Meldung tragen die Kennung dieser
/// Installation; beim Laden der Liste erfährt der Dienst sie nicht. Kein User-Agent, keine Cookies, keine Umleitungen.
/// </summary>
public sealed class FraudClient
{
    /// <summary>Vorgabe von dmOffice Cloud, wie bei dmOffice Desktop (eigene Konstante, weil dessen Code nicht in jeder Ausgabe enthalten ist).</summary>
    public const string DefaultUrl = "https://cloud.dmoffice.de";
    /// <summary>Andere Adresse für Tests und eigene Prüfstände.</summary>
    public const string EnvVar = "DMOFFICE_FRAUD_URL";
    public const int MaxItems = 200, ProofBits = 22, MaxProofBits = 26;
    /// <summary>Größer darf die Liste ausgepackt nicht sein (200 000 Einträge brauchen rund 13 MB).</summary>
    internal const long MaxList = 40L * 1024 * 1024;
    /// <summary>So viele Einträge höchstens; der Dienst liefert bis 200 000.</summary>
    internal const int MaxEntries = 250_000;

    private static readonly JsonSerializerOptions Plain = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    private readonly HttpClient _http;
    private readonly string? _base;

    /// <param name="url">Adresse; null: Umgebungsvariable oder Vorgabe</param>
    public FraudClient(string? url = null, HttpMessageHandler? handler = null)
    {
        _base = Normalize(url ?? Environment.GetEnvironmentVariable(EnvVar));
        _http = new HttpClient(handler ?? new SocketsHttpHandler
        {
            AllowAutoRedirect = false, UseCookies = false, AutomaticDecompression = DecompressionMethods.GZip,
            PooledConnectionLifetime = TimeSpan.FromMinutes(5), ConnectTimeout = TimeSpan.FromSeconds(15),
            // Kein „traceparent“: .NET schickte sonst die Kennung der auslösenden Anfrage mit, Anfragen ließen sich darüber zusammenführen
            ActivityHeadersPropagator = null,
        }) { Timeout = TimeSpan.FromSeconds(60) };
    }

    public bool Configured => _base != null;
    /// <summary>Verlangte Bits des Arbeitsnachweises; im Test weniger.</summary>
    internal int Bits { get; init; } = ProofBits;

    /// <summary>Nur https; http nur auf demselben Rechner (Tests).</summary>
    internal static string? Normalize(string? url)
    {
        if (string.IsNullOrWhiteSpace(url)) return DefaultUrl;
        if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var u) || !string.IsNullOrEmpty(u.UserInfo)) return null;
        return u.Scheme == "https" || (u.Scheme == "http" && u.IsLoopback) ? u.GetLeftPart(UriPartial.Authority) : null;
    }

    /// <summary>Limited: Grenze je Netz oder Tag erreicht oder Dienst voll - die Meldung bleibt liegen, bis sie angenommen wird. TooLarge: aufteilen.</summary>
    public enum Outcome { Ok, Later, Limited, TooLarge, Rejected, Unknown, Blocked }

    /// <param name="Retry">so lange soll laut Dienst gewartet werden</param>
    /// <param name="ServiceNow">Zeit des Dienstes, wenn die eigene Uhr zu weit abweicht</param>
    /// <param name="Bits">verlangte Bits des Arbeitsnachweises</param>
    public sealed record Answer(Outcome Outcome, string? Code = null, TimeSpan? Retry = null, long? ServiceNow = null, int? Bits = null);

    public static string IdOf(ECDsa key) => Hex(SHA256.HashData(key.ExportSubjectPublicKeyInfo()))[..32];

    private static string Hex(byte[] b) => Convert.ToHexString(b).ToLowerInvariant();

    internal static string SignedText(string prefix, long at, byte[] body) => string.Create(CultureInfo.InvariantCulture, $"{prefix}\n{at}\n{Hex(SHA256.HashData(body))}");

    private static string Sign(ECDsa key, string prefix, long at, byte[] body) =>
        Convert.ToBase64String(key.SignData(Encoding.UTF8.GetBytes(SignedText(prefix, at, body)), HashAlgorithmName.SHA256));

    // ---------------- Arbeitsnachweis ----------------

    /// <summary>Kleinste Nonce, mit der die ersten <paramref name="bits"/> Bit der Prüfsumme 0 sind (auf einem NAS wenige Sekunden).</summary>
    internal static long Proof(byte[] spki, long at, int bits, CancellationToken ct = default)
    {
        Span<byte> data = stackalloc byte[52];
        Span<byte> hash = stackalloc byte[32];
        "dmfpow1\n"u8.CopyTo(data);
        SHA256.HashData(spki, data[8..40]);
        BinaryPrimitives.WriteUInt32BigEndian(data[40..], (uint)(at / 86400));
        for (long nonce = 0; ; nonce++)
        {
            if ((nonce & 0xFFFF) == 0) ct.ThrowIfCancellationRequested();
            BinaryPrimitives.WriteUInt64BigEndian(data[44..], (ulong)nonce);
            SHA256.HashData(data, hash);
            if (BinaryPrimitives.ReadUInt32BigEndian(hash) >> (32 - bits) == 0) return nonce;
        }
    }

    // ---------------- Registrieren und Melden ----------------

    public async Task<Answer> RegisterAsync(ECDsa key, Func<long> now, CancellationToken ct)
    {
        var spki = key.ExportSubjectPublicKeyInfo();
        var bits = Bits;
        long offset = 0;
        for (int attempt = 0; ; attempt++)
        {
            var at = now() + offset;
            var proof = await Task.Run(() => Proof(spki, at, bits, ct), ct);
            // Gilt je Tag: hat das Rechnen länger gedauert, nur die Zeit erneuern, nach Mitternacht neu rechnen
            var after = now() + offset;
            if (after / 86400 != at / 86400) continue;
            var body = JsonSerializer.SerializeToUtf8Bytes(new { v = 1, key = Convert.ToBase64String(spki), at = after, proof }, Plain);
            var a = await PostAsync("/api/fraud/register", body, r => r.Headers.Add("X-Fraud-Signature", Sign(key, "dmoffice-fraud-register-v1", after, body)), ct);
            if (attempt == 0 && a is { Code: "proof", Bits: > 0 and <= MaxProofBits }) { bits = a.Bits.Value; continue; }
            if (attempt == 0 && a.ServiceNow is { } o) { offset = o - now(); continue; }
            return a;
        }
    }

    /// <summary>Stand dieser Installation zu einem Merkmal: so viele ihrer Benutzer stufen es so ein. Alles 0 nimmt die Meldung zurück.</summary>
    public sealed record Item(string K, string H, Tally Votes);
    public readonly record struct Tally(int Junk, int Phishing, int Good)
    {
        public bool Empty => this == default;
    }

    internal static byte[] Body(IReadOnlyList<Item> items) =>
        JsonSerializer.SerializeToUtf8Bytes(new { v = 1, items = items.Select(i => new { k = i.K, h = i.H, junk = i.Votes.Junk, phishing = i.Votes.Phishing, good = i.Votes.Good }) }, Plain);

    public async Task<Answer> ReportAsync(ECDsa key, IReadOnlyList<Item> items, Func<long> now, CancellationToken ct)
    {
        var body = Body(items);
        long offset = 0;
        for (int attempt = 0; ; attempt++)
        {
            var at = now() + offset;
            var a = await PostAsync("/api/fraud/reports", body, r =>
            {
                r.Headers.Add("X-Fraud-Id", IdOf(key));
                r.Headers.Add("X-Fraud-Time", at.ToString(CultureInfo.InvariantCulture));
                r.Headers.Add("X-Fraud-Signature", Sign(key, "dmoffice-fraud-report-v1", at, body));
            }, ct);
            if (attempt == 0 && a.ServiceNow is { } o) { offset = o - now(); continue; }
            // Genau diese Meldung hat der Dienst schon verarbeitet
            return a.Code == "fraud-replay" ? new Answer(Outcome.Ok) : a;
        }
    }

    private async Task<Answer> PostAsync(string path, byte[] body, Action<HttpRequestMessage> headers, CancellationToken ct)
    {
        if (_base == null) return new Answer(Outcome.Later, "url");
        using var req = new HttpRequestMessage(HttpMethod.Post, _base + path) { Content = new ByteArrayContent(body) };
        req.Content.Headers.ContentType = new("application/json");
        headers(req);
        try
        {
            using var r = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
            if (r.IsSuccessStatusCode) return new Answer(Outcome.Ok);
            string? code = null;
            long? serviceNow = null;
            int? bits = null;
            try
            {
                using var doc = JsonDocument.Parse(await ReadAsync(r, 64 * 1024, ct));
                if (doc.RootElement.TryGetProperty("error", out var e) && e.ValueKind == JsonValueKind.String) code = e.GetString();
                if (doc.RootElement.TryGetProperty("detail", out var d) && d.ValueKind == JsonValueKind.Object)
                {
                    if (d.TryGetProperty("now", out var n) && n.TryGetInt64(out var t)) serviceNow = t;
                    if (d.TryGetProperty("bits", out var b) && b.TryGetInt32(out var x)) bits = x;
                }
            }
            catch (Exception e) when (e is JsonException or InvalidDataException or InvalidOperationException) { }
            var retry = r.Headers.RetryAfter?.Delta;
            return r.StatusCode switch
            {
                // Ein 403 ohne diese Kennung stammt nicht vom Dienst (Proxy, Firewall) und sperrt nichts
                HttpStatusCode.Forbidden when code == "fraud-blocked" => new Answer(Outcome.Blocked, code),
                HttpStatusCode.TooManyRequests or HttpStatusCode.ServiceUnavailable => new Answer(Outcome.Limited, code ?? ((int)r.StatusCode).ToString(), retry),
                HttpStatusCode.RequestEntityTooLarge => new Answer(Outcome.TooLarge, code ?? "413"),
                HttpStatusCode.Unauthorized when code == "fraud-unknown" => new Answer(Outcome.Unknown, code),
                HttpStatusCode.Unauthorized when code == "fraud-time" && serviceNow is { } now => new Answer(Outcome.Later, code, retry, now),
                HttpStatusCode.Unauthorized or HttpStatusCode.BadRequest or HttpStatusCode.Conflict => new Answer(Outcome.Rejected, code ?? ((int)r.StatusCode).ToString(), Bits: bits),
                _ => new Answer(Outcome.Later, code ?? ((int)r.StatusCode).ToString(), retry),
            };
        }
        catch (Exception e) when (e is HttpRequestException or IOException || (e is TaskCanceledException && !ct.IsCancellationRequested))
        { return new Answer(Outcome.Later, "offline"); }
    }

    private static async Task<byte[]> ReadAsync(HttpResponseMessage r, long max, CancellationToken ct)
    {
        await using var s = await r.Content.ReadAsStreamAsync(ct);
        using var ms = new MemoryStream();
        var buffer = new byte[64 * 1024];
        for (int n; (n = await s.ReadAsync(buffer, ct)) > 0;)
        {
            if (ms.Length + n > max) throw new InvalidDataException("Antwort zu groß");
            ms.Write(buffer, 0, n);
        }
        return ms.ToArray();
    }

    // ---------------- Liste ----------------

    /// <param name="Count">Benutzer, die das Merkmal gemeldet haben: bis 10 genau, darüber „mehr als Count − 1“</param>
    public sealed record Entry(string K, string H, string C, int Count);
    /// <param name="Full">ganzer Bestand: ersetzt den vorhandenen</param>
    public sealed record Changes(string Epoch, long Version, bool Full, List<Entry> Set, List<(string K, string H)> Del);
    /// <param name="Ok">Der Dienst hat geantwortet</param>
    /// <param name="Changes">null bei Ok: nichts Neues</param>
    public sealed record ListAnswer(bool Ok, Changes? Changes = null, string? Error = null);

    /// <summary>Änderungen seit der eigenen Version, ohne Version der ganze Bestand. Unstimmige Antworten gelten als Fehler.</summary>
    public async Task<ListAnswer> ListAsync(string? epoch, long? since, CancellationToken ct
        , bool pairs = false // [feature:fraudpairs]
        )
    {
        if (_base == null) return new(false, Error: "url");
        var url = _base + "/api/fraud/list" + (epoch != null && since is { } v ? string.Create(CultureInfo.InvariantCulture, $"?epoch={epoch}&since={v}") : "");
        if (pairs) url += (url.Contains('?') ? "&" : "?") + "pairs=1"; // [feature:fraudpairs]
        try
        {
            using var r = await _http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, ct);
            if (r.StatusCode == HttpStatusCode.NoContent) return epoch != null && since != null ? new(true) : new(false, Error: "204");
            if (r.StatusCode != HttpStatusCode.OK) return new(false, Error: ((int)r.StatusCode).ToString());
            return Parse(await ReadAsync(r, MaxList, ct), epoch, since
                , pairs // [feature:fraudpairs]
                ) is { } c ? new(true, c) : new(false, Error: "invalid");
        }
        catch (Exception e) when (e is HttpRequestException or IOException or JsonException or InvalidDataException || (e is TaskCanceledException && !ct.IsCancellationRequested))
        { return new(false, Error: e is TaskCanceledException ? "timeout" : e is HttpRequestException ? "offline" : "invalid"); }
    }

    private static bool IsHash(string? h) => h is { Length: 32 } && h.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

    /// <summary>Gibt es diese Art mit dieser Klasse (null: gelöschter Eintrag)?</summary>
    private static bool Fits(string? kind, string? cls, bool pairs)
    {
        // [feature:fraudpairs]
        // Paare nur auf Anfrage; „good“ gibt es bei ihnen und nur bei ihnen
        if (kind == FraudMarks.Pair) return pairs && cls is null or FraudShare.Good;
        // [/feature:fraudpairs]
        return FraudMarks.Kinds.Contains(kind) && cls is null or FraudShare.Junk or FraudShare.Phishing;
    }

    internal static Changes? Parse(byte[] json, string? epoch, long? since, bool pairs = false)
    {
        using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 8 });
        var o = doc.RootElement;
        if (o.ValueKind != JsonValueKind.Object || !Num(o, "v", out var v) || v != 1 || !Num(o, "version", out var version) || version < 0 || !Num(o, "from", out var from)) return null;
        if (!o.TryGetProperty("epoch", out var ep) || ep.ValueKind != JsonValueKind.String || ep.GetString() is not { } e || !IsHash(e)) return null;
        var full = o.TryGetProperty("full", out var f) && f.ValueKind == JsonValueKind.True;
        // Änderungen passen nur auf genau die eigene Version
        if (!full && (e != epoch || from != since || version < from)) return null;
        if (!o.TryGetProperty("set", out var set) || set.ValueKind != JsonValueKind.Array || set.GetArrayLength() > MaxEntries) return null;
        if (!o.TryGetProperty("del", out var del) || del.ValueKind != JsonValueKind.Array || del.GetArrayLength() > MaxEntries * 2) return null;
        var entries = new List<Entry>(set.GetArrayLength());
        foreach (var x in set.EnumerateArray())
        {
            if (x.ValueKind != JsonValueKind.Array || x.GetArrayLength() != 4 || Str(x[0]) is not { } k || Str(x[1]) is not { } h || !IsHash(h)
                || Str(x[2]) is not { } c || !Fits(k, c, pairs) || x[3].ValueKind != JsonValueKind.Number || !x[3].TryGetInt64(out var count) || count < 1) return null;
            entries.Add(new Entry(k, h, c, (int)Math.Min(count, int.MaxValue)));
        }
        var gone = new List<(string, string)>(del.GetArrayLength());
        foreach (var x in del.EnumerateArray())
        {
            if (x.ValueKind != JsonValueKind.Array || x.GetArrayLength() != 2 || Str(x[0]) is not { } k || !Fits(k, null, pairs) || Str(x[1]) is not { } h || !IsHash(h)) return null;
            gone.Add((k, h));
        }
        return new Changes(e, version, full, entries, gone);

        static string? Str(JsonElement x) => x.ValueKind == JsonValueKind.String ? x.GetString() : null;
        static bool Num(JsonElement o, string name, out long n) { n = 0; return o.TryGetProperty(name, out var x) && x.ValueKind == JsonValueKind.Number && x.TryGetInt64(out n); }
    }
}
// [/feature:fraudshare]
