using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;
using DmOffice.Core;
using MimeKit;

namespace DmOffice.Mail;

/// <summary>
/// Von Newslettern abmelden ueber die Kopfzeilen List-Unsubscribe (RFC 2369) und List-Unsubscribe-Post (RFC 8058).
/// Reihenfolge wie bei Gmail/Outlook: One-Click per HTTPS-POST, sonst eine Mail an die mailto-Adresse, sonst bleibt
/// nur der Link - den oeffnet der Browser bzw. die App. Automatisch (AutoUnsubscribe) meldet der Server nur
/// unter engen Voraussetzungen und nur mit One-Click ab.
/// </summary>
public static class Unsubscribe
{
    public sealed record Info(string? Url, string? Mailto, bool OneClick);

    /// <summary>Abmeldewege einer Mail; null, wenn sie keine anbietet.</summary>
    public static Info? Of(MimeMessage m)
    {
        var header = m.Headers[HeaderId.ListUnsubscribe];
        if (string.IsNullOrWhiteSpace(header)) return null;
        string? url = null, mailto = null;
        // "<mailto:x@y?subject=unsubscribe>, <https://...>" - Teile in spitzen Klammern
        foreach (var part in header.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var v = part.Trim().TrimStart('<').TrimEnd('>').Trim();
            if (v.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase)) mailto ??= v;
            else if (v.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || v.StartsWith("http://", StringComparison.OrdinalIgnoreCase)) url ??= v;
        }
        if (url == null && mailto == null) return null;
        var post = m.Headers["List-Unsubscribe-Post"] ?? "";
        var oneClick = url != null && url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)
            && post.Contains("List-Unsubscribe=One-Click", StringComparison.OrdinalIgnoreCase);
        return new Info(url, mailto, oneClick);
    }

    /// <summary>Die Abmeldung, die als Newsletter angeboten wird. Manche Absender hängen die Kopfzeilen auch an Mails zu einem
    /// Auftrag (Versandmeldung, Rechnung) - die sind kein Newsletter: Dort steht eine Auftrags-, Bestell-, Rechnungs- oder
    /// Sendungsnummer in Betreff oder Text.</summary>
    public static Info? Offer(MimeMessage m) => Of(m) is { } info && !AboutOrder(m) ? info : null;

    private static bool AboutOrder(MimeMessage m) => OrderNumber.IsMatch(m.Subject + "\n" + MailStore.BodyText(m));

    private static readonly Regex OrderNumber = new(
        @"\b(?:(?:auftrags|bestell|rechnungs|buchungs|sendungs|vorgangs)(?:-?nummer|-?nr\b)|(?:order|invoice|booking|tracking)\s*(?:number|no\b|id\b|#))" +
        @"[\s.:#]{0,6}(?=[A-Z0-9/-]{0,20}\d{3})[A-Z0-9][A-Z0-9/-]{4,}",
        RegexOptions.IgnoreCase | RegexOptions.Compiled, TimeSpan.FromSeconds(1));

    /// <summary>One-Click-Abmeldung (RFC 8058). Nur HTTPS und nur zu oeffentlichen Adressen - eine Mail darf den Server
    /// nicht dazu bringen, Geraete im eigenen Netz anzusprechen.</summary>
    public static async Task<bool> OneClickAsync(HttpClient http, string url, CancellationToken ct)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps) return false;
        if (!await IsPublicAsync(uri.Host, ct)) return false;
        using var req = new HttpRequestMessage(HttpMethod.Post, uri)
        {
            Content = new FormUrlEncodedContent(new[] { new KeyValuePair<string, string>("List-Unsubscribe", "One-Click") }),
        };
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(20));
        using var res = await http.SendAsync(req, cts.Token);
        return res.IsSuccessStatusCode;
    }

    /// <summary>Abmelde-Mail fuer eine mailto-Adresse ("mailto:a@b?subject=x&amp;body=y").</summary>
    public static MimeMessage MailFor(MailAccount account, string mailto)
    {
        var rest = mailto["mailto:".Length..];
        var q = rest.IndexOf('?');
        var to = Uri.UnescapeDataString(q < 0 ? rest : rest[..q]);
        // Betreff und Text NICHT aus der fremden Mail uebernehmen: sonst liesse sich ueber List-Unsubscribe eine
        // beliebige Mail (Betreff, Text) vom Konto des Benutzers an die Abmeldeadresse verschicken. Immer "unsubscribe".
        const string subject = "unsubscribe", body = "unsubscribe";
        var m = new MimeMessage();
        m.From.Add(new MailboxAddress(string.IsNullOrEmpty(account.DisplayName) ? null : account.DisplayName, account.Email));
        m.To.Add(MailboxAddress.Parse(to));
        m.Subject = subject;
        m.Body = new TextPart("plain") { Text = body };
        return m;
    }

    internal static async Task<bool> IsPublicAsync(string host, CancellationToken ct)
    {
        IPAddress[] addrs;
        try { addrs = IPAddress.TryParse(host, out var ip) ? new[] { ip } : await Dns.GetHostAddressesAsync(host, ct); }
        catch (SocketException) { return false; }
        return addrs.Length > 0 && addrs.All(IsPublic);
    }

    /// <summary>Verbindung nur zu öffentlichen Adressen. Verbunden wird mit genau den geprüften Adressen,
    /// nicht mit einer zweiten Namensauflösung.</summary>
    internal static async ValueTask<Stream> ConnectPublicAsync(SocketsHttpConnectionContext ctx, CancellationToken ct)
    {
        var host = ctx.DnsEndPoint.Host;
        var addrs = IPAddress.TryParse(host, out var literal) ? [literal] : await Dns.GetHostAddressesAsync(host, ct);
        if (addrs.Length == 0 || !addrs.All(IsPublic)) throw new HttpRequestException("Diese Adresse ist nicht erlaubt.");
        var socket = new Socket(SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
        try { await socket.ConnectAsync(addrs, ctx.DnsEndPoint.Port, ct); return new NetworkStream(socket, ownsSocket: true); }
        catch { socket.Dispose(); throw; }
    }

    internal static bool IsPublic(IPAddress a)
    {
        // Auch in IPv6 verpackte IPv4-Adressen (::ffff:…, NAT64, 6to4) als IPv4 prüfen
        a = DmOffice.Storage.ExternalFolders.Embedded(a);
        if (IPAddress.IsLoopback(a) || a.IsIPv6LinkLocal || a.IsIPv6SiteLocal || a.IsIPv6Multicast
            || a.Equals(IPAddress.Any) || a.Equals(IPAddress.IPv6Any)) return false;
        if (a.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = a.GetAddressBytes();
            return !(b[0] == 10 || b[0] == 127 || b[0] == 0 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168)
                     || (b[0] == 169 && b[1] == 254) || (b[0] == 100 && b[1] >= 64 && b[1] <= 127) || b[0] >= 224);
        }
        var v6 = a.GetAddressBytes();
        return (v6[0] & 0xFE) != 0xFC;   // fc00::/7 (Unique Local)
    }
}
