using System.Net;
using System.Net.Sockets;
using DmOffice.Core;
using MimeKit;

namespace DmOffice.Mail;

/// <summary>
/// Automatisch abmelden (Features.AutoUnsubscribe, Smart Inbox): Wer einen Newsletter in den Junk-Ordner verschiebt, wird von der
/// Verteilerliste abgemeldet. Abmeldekopfzeilen kann jeder in seine Mail schreiben, auch ein Betrüger - jede Abmeldung bestätigt
/// ihm die Adresse. Deshalb nur, wenn alles zutrifft (<see cref="Eligible"/>):
///   1. aus dem Posteingang verschoben (was schon als Junk ankommt, zählt nie),
///   2. Abmeldung mit einem Klick (RFC 8058),
///   3. Absenderdomain vom eigenen Mailserver bestätigt,
///   4. die Phishing-Prüfung findet nichts,
///   5. vom selben Absender schon länger Post, die nicht im Junk oder Papierkorb liegt.
/// Mails zu einem Auftrag zählen nie als Newsletter (<see cref="Unsubscribe.Offer"/>).
/// Der einzige Weg ist der POST nach RFC 8058: keine Mail vom eigenen Konto, kein Aufruf des Links.
/// Jeder Versuch steht in einer Liste je Benutzer (Einstellungen → Smart Inbox). Nur Adressen im Internet: Geprüft wird beim
/// Verbinden selbst, auch gegen DNS-Tricks.
/// </summary>
public static class AutoUnsubscribe
{
    public const string LogKey = "mail.autounsub.log";
    private const int MaxLog = 200;
    /// <summary>So viele frühere Mails desselben Absenders, die älteste so alt, machen ihn zum Newsletter.</summary>
    internal const int EarlierMails = 3;
    internal static readonly TimeSpan KnownFor = TimeSpan.FromDays(30);
    /// <summary>Dieselbe Liste wird so lange nicht noch einmal abgemeldet.</summary>
    private static readonly TimeSpan Again = TimeSpan.FromDays(30);
    public const string Done = "done", Unconfirmed = "unconfirmed", Failed = "failed";

    /// <param name="How">oneclick; ältere Einträge auch mail oder link</param>
    public sealed record Entry(DateTime At, string Account, string Sender, string? Subject, string? List, string Result, string? How);

    private static readonly object LogLock = new();

    // One-Click ohne Weiterleitung (RFC 8058)
    private static readonly HttpClient Post = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false, UseCookies = false,
        ConnectCallback = async (ctx, ct) =>
        {
            var addrs = await Dns.GetHostAddressesAsync(ctx.DnsEndPoint.Host, ct);
            var ip = addrs.FirstOrDefault(Unsubscribe.IsPublic) ?? throw new HttpRequestException("Diese Adresse ist nicht erlaubt.");
            var socket = new Socket(ip.AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
            try { await socket.ConnectAsync(new IPEndPoint(ip, ctx.DnsEndPoint.Port), ct); return new NetworkStream(socket, ownsSocket: true); }
            catch { socket.Dispose(); throw; }
        },
    }) { Timeout = TimeSpan.FromSeconds(20) };

    /// <summary>Zum Testen: statt ins Netz zu gehen.</summary>
    internal static Func<Unsubscribe.Info, CancellationToken, Task<(string Result, string? How)>>? Attempt { get; set; }

    public static List<Entry> Log(UserDb db) => db.GetJson<List<Entry>>(LogKey);

    public static bool On(UserSpace space, MailAccount account) =>
        Features.On(Features.AutoUnsubscribe) && space.Settings.UnsubscribeOn(account);

    /// <summary>Kennung der Verteilerliste: List-Id, sonst die Absenderadresse.</summary>
    internal static string ListKey(MimeMessage m) =>
        (m.Headers[HeaderId.ListId] is { Length: > 0 } id ? id.Trim() : m.From.Mailboxes.FirstOrDefault()?.Address ?? "").ToLowerInvariant();

    /// <summary>Schon erledigt (oder gerade dabei)? Dann nicht noch einmal.</summary>
    internal static bool Recently(UserDb db, string key, DateTime now) =>
        key.Length > 0 && Log(db).Any(e => e.List == key && e.Result != Failed && now - e.At < Again);

    /// <summary>Die Kriterien oben. <paramref name="folder"/> ist der Ordner, aus dem verschoben wird, <paramref name="moving"/> die
    /// dabei verschobenen Mails - sie zählen nicht als frühere Post.</summary>
    internal static bool Eligible(UserSpace space, MailAccount account, MimeMessage m, Unsubscribe.Info info,
        string folder, IReadOnlyCollection<uint> moving, DateTime now)
    {
        if (MailStore.Folder(space.Db, account.Id, folder)?.Special != "inbox") return false;
        if (!info.OneClick) return false;
        if (!PhishCheck.SenderVerified(m, account)) return false;
        if (!KnownSince(space.Db, account.Id, m, folder, moving, now)) return false;
        // [feature:fraudpairs]
        // Ein Hinweis, den nur die gemeinsame Liste unterdrückt, zählt hier weiter
        return PhishCheck.Clean(space, account, m, pairs: false);
        // [feature:fraudpairs:else]
        // return PhishCheck.Clean(space, account, m);
        // [/feature:fraudpairs]
    }

    private static bool KnownSince(UserDb db, string account, MimeMessage m, string folder, IReadOnlyCollection<uint> moving, DateTime now)
    {
        if (m.From.Mailboxes.FirstOrDefault()?.Address is not { Length: > 0 } from) return false;
        var skip = MailStore.Folders(db, account).Where(f => f.Special is "junk" or "trash" or "sent" or "drafts").Select(f => f.Path).ToHashSet();
        var earlier = db.Query("SELECT folder, uid, message_id, date FROM mail WHERE account=$a AND from_addr=$f COLLATE NOCASE",
                r => (Folder: r.GetString(0), Uid: (uint)r.GetInt64(1), Id: r.IsDBNull(2) ? null : r.GetString(2), Date: r.GetInt64(3)),
                ("$a", account), ("$f", from))
            .Where(x => !skip.Contains(x.Folder) && !(x.Folder == folder && moving.Contains(x.Uid))
                && (x.Id == null || x.Id.Trim('<', '>') != m.MessageId?.Trim('<', '>')))
            .GroupBy(x => x.Id ?? $"{x.Folder}|{x.Uid}").Select(g => g.Min(x => x.Date)).ToList();
        return earlier.Count >= EarlierMails && earlier.Min() <= new DateTimeOffset(now - KnownFor).ToUnixTimeMilliseconds();
    }

    private static void Add(UserDb db, Entry e)
    {
        lock (LogLock)
        {
            var list = Log(db);
            list.RemoveAll(x => x.At == e.At && x.List == e.List);
            list.Insert(0, e);
            if (list.Count > MaxLog) list.RemoveRange(MaxLog, list.Count - MaxLog);
            db.SetJson(LogKey, list);
        }
    }

    /// <summary>Nach dem Verschieben in den Junk-Ordner: im Hintergrund abmelden, das Verschieben wartet nicht darauf.</summary>
    public static Task? Trigger(UserSpace space, MailAccount account, MimeMessage m, string folder, IReadOnlyCollection<uint> moving)
    {
        if (!On(space, account) || Unsubscribe.Offer(m) is not { } info) return null;
        var key = ListKey(m);
        var now = DateTime.UtcNow;
        if (!Eligible(space, account, m, info, folder, moving, now)) return null;
        Entry entry;
        lock (LogLock)
        {
            if (Recently(space.Db, key, now)) return null;
            var sender = m.From.Mailboxes.FirstOrDefault() is { } f ? string.IsNullOrWhiteSpace(f.Name) ? f.Address : $"{f.Name} <{f.Address}>" : "";
            entry = new Entry(now, account.Email, sender, m.Subject, key, Unconfirmed, null);
            Add(space.Db, entry);   // vorläufig - zwei Mails derselben Liste im selben Zug melden nur einmal ab
        }
        return Task.Run(async () =>
        {
            (string Result, string? How) r;
            try { r = await (Attempt ?? RunAsync)(info, CancellationToken.None); }
            catch (Exception) { r = (Failed, null); }
            Add(space.Db, entry with { Result = r.Result, How = r.How });
        });
    }

    private static async Task<(string Result, string? How)> RunAsync(Unsubscribe.Info info, CancellationToken ct)
    {
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, info.Url)
            {
                Content = new FormUrlEncodedContent([new KeyValuePair<string, string>("List-Unsubscribe", "One-Click")]),
            };
            using var res = await Post.SendAsync(req, ct);
            if (res.IsSuccessStatusCode) return (Done, "oneclick");
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or InvalidOperationException) { }
        return (Failed, null);
    }
}
