using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using DmOffice.Core;
using Microsoft.AspNetCore.WebUtilities;
using MimeKit;

namespace DmOffice.Mail;

/// <summary>Was ein Entwurf außer Text und Anhängen behalten muss: Dateien, die als Freigabelink gehen, und Bilder im Zitat.</summary>
public static partial class MailDraftParts
{
    /// <summary>Gewählte Freigabelinks eines Entwurfs: Dateien aus der Ablage und Namen der Anhänge, die als Link gehen.</summary>
    public sealed record Links(List<LinkFile> Paths, List<string> Uploads);
    public sealed record LinkFile(string Path, string Name, long Size);
    private sealed record Kept(List<string> Paths, List<string> Uploads);

    private static string Key(string messageId) => "maildraft.links:" + messageId.Trim().Trim('<', '>');

    /// <summary>Der Link entsteht erst beim Senden. Bis dahin steht die Auswahl unter der Kennung des Entwurfs in der Datenbank des Benutzers.</summary>
    public static void KeepLinks(UserDb db, string? messageId, MailCompose.Draft d)
    {
        if (string.IsNullOrEmpty(messageId)) return;
        db.Set(Key(messageId), d.LinkPaths.Count == 0 && d.LinkUploads.Count == 0 ? null
            : JsonSerializer.Serialize(new Kept(d.LinkPaths.Distinct().ToList(), d.LinkUploads.Distinct().ToList())));
    }

    public static void ForgetLinks(UserDb db, string? messageId)
    {
        if (string.IsNullOrEmpty(messageId)) return;
        db.Set(Key(messageId), null);
    }


    public static Links? LinksOf(UserDb db, string? messageId)
    {
        if (string.IsNullOrEmpty(messageId) || db.Get(Key(messageId)) is not { } raw || JsonSerializer.Deserialize<Kept>(raw) is not { } kept) return null;
        return new Links(kept.Paths.Select(p =>
        {
            long size = 0;
            try { size = Dav.FileStore.Get(db, Dav.FileStore.Normalize(p))?.Size ?? 0; } catch (ArgumentException) { }
            return new LinkFile(p, p[(p.LastIndexOf('/') + 1)..], size);
        }).ToList(), kept.Uploads);
    }

    [GeneratedRegex("(<img\\b[^>]*?\\ssrc\\s*=\\s*)([\"'])/api/mail/([^/\"'?]+)/part\\?([^\"']*)\\2", RegexOptions.IgnoreCase)]
    private static partial Regex PartImageRx();

    /// <summary>
    /// Bilder einer Mail stehen im Zitat mit ihrer Adresse auf diesem Server; die kann nur der Benutzer selbst öffnen. Vor dem Speichern
    /// und Senden kommen sie deshalb in die Mail: als verknüpfte Teile (cid:) nach <paramref name="parts"/>, ohne diese Liste als data:.
    /// Lässt sich eines nicht laden, bleibt seine Adresse stehen.
    /// </summary>
    public static async Task<string> EmbedPartImages(string html, List<MimePart>? parts, Func<string, string, uint, int, Task<MimePart?>> load)
    {
        var known = new Dictionary<string, string?>();
        var result = new System.Text.StringBuilder();
        var at = 0;
        foreach (Match x in PartImageRx().Matches(html))
        {
            var account = Uri.UnescapeDataString(WebUtility.HtmlDecode(x.Groups[3].Value));
            var query = WebUtility.HtmlDecode(x.Groups[4].Value);
            if (!known.TryGetValue(account + "?" + query, out var target))
            {
                var q = QueryHelpers.ParseQuery(query);
                if (uint.TryParse(q.GetValueOrDefault("uid"), out var uid) && int.TryParse(q.GetValueOrDefault("index"), out var index)
                    && await load(account, q.GetValueOrDefault("folder").ToString(), uid, index) is { } part)
                {
                    var data = MailCompose.Decode(part);
                    if (parts == null) target = $"data:{part.ContentType.MimeType.ToLowerInvariant()};base64,{Convert.ToBase64String(data)}";
                    else
                    {
                        var cid = Guid.NewGuid().ToString("N") + "@dmoffice";
                        parts.Add(new MimePart(part.ContentType.MediaType, part.ContentType.MediaSubtype)
                        {
                            Content = new MimeContent(new MemoryStream(data)), ContentId = cid,
                            FileName = part.FileName ?? $"image{parts.Count + 1}.{part.ContentType.MediaSubtype.ToLowerInvariant()}",
                        });
                        target = "cid:" + cid;
                    }
                }
                known[account + "?" + query] = target;
            }
            if (target == null) continue;
            result.Append(html, at, x.Index - at).Append(x.Groups[1].Value).Append(x.Groups[2].Value).Append(target).Append(x.Groups[2].Value);
            at = x.Index + x.Length;
        }
        return at == 0 ? html : result.Append(html, at, html.Length - at).ToString();
    }
}
