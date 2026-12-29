namespace DmOffice.Core;

/// <summary>
/// Kennung eines Sendeversuchs (Abfragewert sendId): Der Client vergibt sie einmal je Nachricht und schickt sie bei jeder Wiederholung wieder
/// mit. So geht die Nachricht nur einmal hinaus, auch wenn die Antwort auf den ersten Versuch verloren ging. Ohne Kennung (ältere Versionen)
/// ist jede Anfrage eine neue Nachricht.
/// </summary>
internal static class SendId
{
    /// <summary>So lange erkennt der Server eine Wiederholung; ein Handy kann lange ohne Netz sein.</summary>
    public static readonly TimeSpan Keep = TimeSpan.FromDays(90);

    /// <summary>Brauchbare Kennung oder null (keine, zu kurz, zu lang, unerwartete Zeichen) - dann wie ohne Kennung.</summary>
    public static string? Of(string? id) =>
        id is { Length: >= 16 and <= 80 } && id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_') ? id : null;
}
