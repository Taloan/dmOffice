using System.Net.Sockets;
using System.Text.Json;
using DmOffice.Core;

namespace DmOffice.Mail;

/// <summary>
/// Eine Mail mit Kennung (<see cref="SendId"/>) geht genau einmal hinaus. Vor der Übergabe an den Mailserver steht „läuft“ in der Datenbank des
/// Benutzers, danach die Antwort; eine Wiederholung bekommt diese Antwort, ohne dass noch einmal gesendet wird. Kommt sie, während der erste
/// Versuch noch läuft, wartet sie auf ihn. Brach die Übergabe ab (Verbindung, Neustart), weiß niemand, ob die Mail draußen ist: Dann wird nicht
/// von selbst noch einmal gesendet, sondern nachgefragt (code: send-unclear). Lehnt der Mailserver ab, ist die Kennung wieder frei.
/// </summary>
internal sealed class MailSendOnce : IDisposable
{
    private const string Prefix = "mail.sent:";
    private const string Running = "running", Sent = "sent";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private sealed class Gate { public readonly SemaphoreSlim Free = new(1, 1); public int Users; }
    private static readonly Dictionary<string, Gate> Gates = new();

    private readonly UserDb? _db;
    private readonly string _key = "", _gateKey = "";
    private readonly Gate? _gate;
    private bool _handed, _settled;

    /// <summary>Antwort auf eine Wiederholung; null: Es ist zu senden.</summary>
    public IResult? Answer { get; }

    /// <summary>Hat der Client eine Kennung mitgeschickt?</summary>
    public bool Given => _db != null;

    private MailSendOnce() { }

    private MailSendOnce(UserDb db, string id, string gateKey, Gate gate)
    {
        (_db, _key, _gateKey, _gate) = (db, Prefix + id, gateKey, gate);
        if (db.Get(_key)?.Split('|', 3) is not [_, var state, var answer]) return;
        _settled = true;
        Answer = state != Sent ? Unclear() : answer.Length == 0 ? Results.Ok() : Results.Content(answer, "application/json");
    }

    public static async Task<MailSendOnce> EnterAsync(UserSpace space, string? sendId, CancellationToken ct)
    {
        if (SendId.Of(sendId) is not { } id) return new MailSendOnce();
        var gateKey = space.User.Id + "/" + id;
        Gate gate;
        lock (Gates)
        {
            if (!Gates.TryGetValue(gateKey, out gate!)) Gates[gateKey] = gate = new Gate();
            gate.Users++;
        }
        try { await gate.Free.WaitAsync(ct); }
        catch { Leave(gateKey, gate); throw; }
        try { return new MailSendOnce(space.Db, id, gateKey, gate); }
        catch { gate.Free.Release(); Leave(gateKey, gate); throw; }
    }

    /// <summary>Unmittelbar vor der Übergabe (Mailserver oder Postausgang): Ab hier darf nichts mehr ein zweites Mal hinaus.</summary>
    public void Handing()
    {
        if (_db == null) return;
        var now = DateTimeOffset.UtcNow;
        _db.Exec("DELETE FROM kv WHERE key >= $a AND key < $b AND CAST(value AS INTEGER) < $t",
            ("$a", Prefix), ("$b", Prefix[..^1] + ';'), ("$t", (now - SendId.Keep).ToUnixTimeSeconds()));
        _db.Set(_key, $"{now.ToUnixTimeSeconds()}|{Running}|");
        _handed = true;
    }

    /// <summary>Übergeben: Die Antwort gilt auch für jede Wiederholung.</summary>
    public IResult Done(object? answer = null)
    {
        if (_db != null)
        {
            _settled = true;
            _db.Set(_key, $"{DateTimeOffset.UtcNow.ToUnixTimeSeconds()}|{Sent}|{(answer == null ? "" : JsonSerializer.Serialize(answer, Json))}");
        }
        return answer == null ? Results.Ok() : Results.Ok(answer);
    }

    /// <summary>Brach die Übergabe so ab, dass die Mail trotzdem angekommen sein kann? Eine Ablehnung des Mailservers gehört nicht dazu.</summary>
    public bool Broken(Exception e) => _handed && !_settled
        && e is IOException or SocketException or TimeoutException or OperationCanceledException or MailKit.ProtocolException;

    /// <summary>„läuft“ bleibt stehen: Auch eine Wiederholung sendet nicht, sondern bekommt diese Auskunft.</summary>
    public IResult StayUnclear() { _settled = true; return Unclear(); }

    private static IResult Unclear() => Results.Json(new
    {
        error = "Der Versand wurde unterbrochen. Möglicherweise ist diese Mail schon hinausgegangen; beim erneuten Senden kommt sie dann doppelt an.",
        code = "send-unclear",
    }, statusCode: 409);

    public void Dispose()
    {
        if (_gate == null) return;
        // Nicht hinausgegangen: Dieselbe Mail darf es unter ihrer Kennung noch einmal versuchen
        try { if (_handed && !_settled) _db!.Set(_key, null); }
        finally { _gate.Free.Release(); Leave(_gateKey, _gate); }
    }

    private static void Leave(string key, Gate gate) { lock (Gates) if (--gate.Users == 0) Gates.Remove(key); }
}
