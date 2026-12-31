using System.Net;
using DmOffice.Core;
using MimeKit;

namespace DmOffice.Mail;

/// <summary>Mails bauen - zum Senden aus der Oberflaeche und fuer Regeln (weiterleiten).</summary>
public static partial class MailCompose
{
    public sealed class Draft
    {
        public string To { get; set; } = "";
        public string Cc { get; set; } = "";
        public string Bcc { get; set; } = "";
        public string Subject { get; set; } = "";
        public string Html { get; set; } = "";
        public string? InReplyTo { get; set; }
        public List<string> References { get; set; } = new();
        /// <summary>Beantwortete Mail - bekommt \Answered.</summary>
        public string? ReplyFolder { get; set; }
        public uint? ReplyUid { get; set; }
        /// <summary>Weitergeleitete Mail - die gewaehlten Anhaenge kommen mit.</summary>
        public string? ForwardFolder { get; set; }
        public uint? ForwardUid { get; set; }
        // [feature:mailreplyatt]
        /// <summary>Konto der beantworteten oder weitergeleiteten Mail (ReplyUid, ForwardUid), wenn es nicht SourceAccount ist - etwa nach
        /// Wechsel des Absenders und gespeichertem Entwurf. Leer: wie SourceAccount.</summary>
        public string? OriginalAccount { get; set; }
        // [/feature:mailreplyatt]
        public List<int> ForwardAttachments { get; set; } = new();
        /// <summary>Die ganze Mail als .eml anhaengen (Als Anlage weiterleiten).</summary>
        public bool ForwardAsAttachment { get; set; }
        /// <summary>Entwurf, den dieser ersetzt.</summary>
        public uint? DraftUid { get; set; }
        /// <summary>Feste Kennung des Entwurfs (seine Message-ID, vor dem ersten Speichern eine Zufallskennung des Web): Speichern ersetzt
        /// jeden Entwurf mit dieser Kennung, auch wenn ein anderer Tab ihn inzwischen neu abgelegt hat (DraftUid wäre dann veraltet).</summary>
        public string? DraftId { get; set; }
        public bool HighPriority { get; set; }
        public bool ReadReceipt { get; set; }
        /// <summary>Konto der Original-Mail (ReplyUid, ForwardUid) und des alten Entwurfs (DraftUid),
        /// wenn es nicht das Absenderkonto ist. Leer: das Absenderkonto.</summary>
        public string? SourceAccount { get; set; }
        /// <summary>Geplant senden (ISO-Zeit). Leer: gleich - nach DelaySeconds (Zurueckrufen, hoechstens 30).</summary>
        public string? SendAt { get; set; }
        public int? DelaySeconds { get; set; }
        /// <summary>Dateien aus der eigenen Dateiablage (Pfade) - der Server haengt sie an, das Geraet laedt nichts herunter.</summary>
        public List<string> FilePaths { get; set; } = new();
        /// <summary>Als Freigabelink statt als Anhang: Dateien aus der Dateiablage (Pfade) ...</summary>
        public List<string> LinkPaths { get; set; } = new();
        /// <summary>... und hochgeladene Dateien (ihre Namen im Formular) - die kommen erst in die Dateiablage.</summary>
        public List<string> LinkUploads { get; set; } = new();
        /// <summary>Absender statt der Adresse des Kontos - nur einen Catchall-Alias (CatchallAliases.CanSendAs prüft der Aufrufer).</summary>
        public string? From { get; set; }
        /// <summary>OpenPGP-signieren; null: wie fürs Konto eingestellt (OpenPgpKeys.AccountSettings.Sign).</summary>
        public bool? Sign { get; set; }
        /// <summary>OpenPGP-verschlüsseln; null (App): wenn die beantwortete oder weitergeleitete Mail verschlüsselt war.</summary>
        public bool? Encrypt { get; set; }
        /// <summary>Antwortadresse (Reply-To), etwa aus den Einstellungen von Finanzen; leer: keine.</summary>
        public string? ReplyTo { get; set; }
    }

    public static string Wrap(string html) =>
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head><body style=\"font-family:Segoe UI,Calibri,Arial,sans-serif;font-size:11pt\">"
        + html + "</body></html>";

    /// <summary>Baut die Mail. Ungueltige Adressen: ArgumentException (die Oberflaeche zeigt die Meldung).</summary>
    /// <param name="linked">Eingebettete Bilder (cid:) - bleiben mit ihrer Content-ID verknuepft.</param>
    public static MimeMessage Build(MailAccount account, Draft d, IEnumerable<(string Name, string Mime, byte[] Data)> attachments,
        IEnumerable<MimePart>? linked = null
        )
    {
        var text = d.Html;
        var m = new MimeMessage();
        m.From.Add(new MailboxAddress(string.IsNullOrEmpty(account.DisplayName) ? null : account.DisplayName,
            string.IsNullOrWhiteSpace(d.From) ? account.Email : d.From.Trim()));
        AddAddresses(m.To, d.To, "An");
        AddAddresses(m.Cc, d.Cc, "Cc");
        AddAddresses(m.Bcc, d.Bcc, "Bcc");
        if (!string.IsNullOrWhiteSpace(d.ReplyTo)) AddAddresses(m.ReplyTo, d.ReplyTo, "Antwort an");
        m.Subject = d.Subject;
        // Message-ID mit der Domain des Absenders statt dem Rechnernamen (im Container ein Zufallsname): Mailprogramme und
        // Spamfilter beim Empfaenger werten eine Kennung ohne echte Domain schlecht
        // Bei einem Catchall-Alias deren Domain - sonst verriete die Kennung das eigentliche Postfach
        var sender = m.From.Mailboxes.First().Address;
        var domain = sender.Contains('@') ? sender[(sender.LastIndexOf('@') + 1)..].Trim() : "";
        if (domain.Contains('.') && domain.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '-')) m.MessageId = MimeKit.Utils.MimeUtils.GenerateMessageId(domain);
        if (!string.IsNullOrEmpty(d.InReplyTo)) m.InReplyTo = d.InReplyTo;
        foreach (var r in d.References) m.References.Add(r);
        if (d.HighPriority) m.Priority = MessagePriority.Urgent;
        if (d.ReadReceipt) m.Headers.Add(HeaderId.DispositionNotificationTo, sender);
        m.Headers.Add(HeaderId.ContentLanguage, account.Language == "en" ? "en" : "de");

        var builder = new BodyBuilder { HtmlBody = Wrap(text), TextBody = MailHtml.ToText(text) };
        foreach (var (name, mime, data) in attachments)
            builder.Attachments.Add(name, data, ContentType.TryParse(mime, out var t) ? t : new ContentType("application", "octet-stream"));
        foreach (var p in linked ?? Enumerable.Empty<MimePart>())
        {
            // Kopie, nicht das Teil der Original-Mail selbst
            var type = new ContentType(p.ContentType.MediaType, p.ContentType.MediaSubtype);
            if (!string.IsNullOrEmpty(p.ContentType.Name)) type.Name = p.ContentType.Name;
            var part = new MimePart(type)
            {
                Content = new MimeContent(new MemoryStream(Decode(p))),
                ContentTransferEncoding = ContentEncoding.Base64,
                ContentDisposition = new ContentDisposition(ContentDisposition.Inline),
                ContentId = p.ContentId,
            };
            if (!string.IsNullOrEmpty(p.FileName)) part.FileName = p.FileName;
            builder.LinkedResources.Add(part);
        }
        m.Body = builder.ToMessageBody();
        return m;
    }


    /// <summary>Vor dem Senden: Jeder Empfänger braucht eine vollständige Adresse. Der Parser nimmt auch „anna“ an, der Mailserver
    /// lehnt das ab oder stellt es irgendwem zu. In Entwürfen bleibt Unfertiges stehen.</summary>
    public static void CheckRecipients(Draft d)
    {
        foreach (var (value, field) in new[] { (d.To, "An"), (d.Cc, "Cc"), (d.Bcc, "Bcc") })
        {
            var list = new InternetAddressList();
            AddAddresses(list, value, field);
            var bad = list.Mailboxes.FirstOrDefault(x => x.Address.IndexOf('@') <= 0 || x.Address.EndsWith('@'));
            if (bad != null) throw new ArgumentException($"Adresse in {field} ungültig: {(bad.Address.Length > 0 ? bad.Address : bad.ToString())}");
        }
    }

    private static void AddAddresses(InternetAddressList target, string? value, string field)
    {
        if (string.IsNullOrWhiteSpace(value)) return;
        if (!InternetAddressList.TryParse(value, out var list))
            throw new ArgumentException($"Adresse in {field} ungültig: {value.Trim()}");
        target.AddRange(list);
    }

    /// <summary>Teile einer Mail, die als Anhang zaehlen (alles ausser dem Text).
    /// Die Nummer darin ist die Nummer eines Anhangs in der Oberflaeche.</summary>
    public static List<MimePart> Parts(MimeMessage m)
    {
        var html = m.HtmlBody;
        var text = m.TextBody;
        return m.BodyParts.OfType<MimePart>()
            .Where(p => !(p is TextPart tp && !p.IsAttachment && (tp.IsHtml ? tp.Text == html : tp.Text == text)))
            .ToList();
    }

    /// <summary>Ab dieser Nummer zählen angehängte Mails (.eml): sie sind keine <see cref="MimePart"/> und fehlen in <see cref="Parts"/>.</summary>
    public const int MailPartBase = 1000;

    /// <summary>Angehängte Mails (message/rfc822); Nummer eines Anhangs: <see cref="MailPartBase"/> + Stelle.</summary>
    public static List<MessagePart> MailParts(MimeMessage m) => m.Attachments.OfType<MessagePart>().Where(p => p.Message != null).ToList();

    public static string MailPartName(MessagePart p) =>
        p.ContentDisposition?.FileName ?? p.ContentType.Name ?? (string.IsNullOrWhiteSpace(p.Message.Subject) ? "Nachricht" : p.Message.Subject) + ".eml";

    public static byte[] Decode(MessagePart part)
    {
        using var ms = new MemoryStream();
        part.Message.WriteTo(ms);
        return ms.ToArray();
    }

    public const string SequencePart = "dm-part-";

    /// <summary>
    /// Apple Mail und das iPhone schicken Text, Bild und weiteren Text als Teile nacheinander in multipart/mixed (alle inline,
    /// das Bild ohne Content-ID). Dann zeigen wir sie wie dort in dieser Reihenfolge als einen Inhalt statt den ersten Text plus
    /// „Anhänge“. Die verwendeten Teile kommen in <paramref name="used"/> (Nummern aus <see cref="Parts"/>), damit sie nicht
    /// noch einmal als Anhang erscheinen. null, wenn die Mail nicht so aufgebaut ist.
    /// </summary>
    public static string? InlineSequence(MimeMessage m, List<MimePart> parts, HashSet<int> used)
    {
        if (m.Body is not Multipart mixed || !mixed.ContentType.IsMimeType("multipart", "mixed")) return null;
        var html = new System.Text.StringBuilder();
        var take = new List<int>();
        int shown = 0, pictures = 0;
        foreach (var child in mixed)
        {
            switch (child)
            {
                case TextPart tp when !tp.IsAttachment && (tp.IsHtml || tp.IsPlain):
                    html.Append(tp.IsHtml ? tp.Text : MailHtml.FromText(tp.Text));
                    if (parts.IndexOf(tp) is var ti and >= 0) take.Add(ti);
                    shown++;
                    break;
                case MimePart mp when !mp.IsAttachment && mp.ContentType.MediaType.Equals("image", StringComparison.OrdinalIgnoreCase) && parts.IndexOf(mp) is var pi and >= 0:
                    html.Append($"<div><img src=\"cid:{SequencePart}{pi}\" alt=\"{WebUtility.HtmlEncode(mp.FileName ?? "")}\" style=\"max-width:100%\"></div>");
                    take.Add(pi);
                    shown++; pictures++;
                    break;
                case Multipart alt when alt.ContentType.IsMimeType("multipart", "alternative") || alt.ContentType.IsMimeType("multipart", "related"):
                    // Text und HTML zur Wahl bzw. HTML mit eigenen Bildern: das HTML, sonst der Text
                    var h = alt.OfType<TextPart>().FirstOrDefault(x => x.IsHtml) ?? alt.OfType<Multipart>().SelectMany(x => x.OfType<TextPart>()).FirstOrDefault(x => x.IsHtml);
                    var p = alt.OfType<TextPart>().FirstOrDefault(x => x.IsPlain);
                    if (h == null && p == null) return null;
                    html.Append(h != null ? h.Text : MailHtml.FromText(p!.Text));
                    shown++;
                    break;
                default:
                    break; // echte Anhänge bleiben Anhänge
            }
        }
        // Nur wenn es wirklich mehrere Stücke sind, darunter ein Bild im Text - sonst wie bisher
        if (shown < 2 || pictures == 0) return null;
        foreach (var i in take) used.Add(i);
        return html.ToString();
    }

    public static byte[] Decode(MimePart part)
    {
        using var ms = new MemoryStream();
        part.Content?.DecodeTo(ms);
        return ms.ToArray();
    }

    /// <summary>Kopf des Zitats wie in Outlook: Von, Gesendet, An, Betreff - in der Sprache des Kontos.</summary>
    public static string QuoteHeader(MimeMessage o, string language = "de")
    {
        var en = language == "en";
        var date = en
            ? o.Date.ToLocalTime().ToString("dddd, MMMM d, yyyy h:mm tt", new System.Globalization.CultureInfo("en-US"))
            : o.Date.ToLocalTime().ToString("dddd, d. MMMM yyyy HH:mm", new System.Globalization.CultureInfo("de-DE"));
        return "<div style=\"border-top:1px solid #b5c4df;padding-top:6px;margin-top:12px\"><b>" + (en ? "From" : "Von") + ":</b> " + WebUtility.HtmlEncode(o.From.ToString()) +
            "<br><b>" + (en ? "Sent" : "Gesendet") + ":</b> " + date +
            "<br><b>" + (en ? "To" : "An") + ":</b> " + WebUtility.HtmlEncode(o.To.ToString()) +
            (o.Cc.Count > 0 ? "<br><b>Cc:</b> " + WebUtility.HtmlEncode(o.Cc.ToString()) : "") +
            "<br><b>" + (en ? "Subject" : "Betreff") + ":</b> " + WebUtility.HtmlEncode(o.Subject ?? "") + "</div><br>";
    }

    /// <summary>Betreff fuer Antwort/Weiterleitung, ohne Praefix doppelt zu setzen.</summary>
    public static string Prefixed(string? subject, bool forward, string language)
    {
        subject ??= "";
        var known = forward ? new[] { "wg:", "fw:", "fwd:" } : new[] { "aw:", "re:", "antw:" };
        if (known.Any(k => subject.TrimStart().StartsWith(k, StringComparison.OrdinalIgnoreCase))) return subject;
        return (forward ? (language == "en" ? "Fwd: " : "WG: ") : (language == "en" ? "Re: " : "AW: ")) + subject;
    }

    /// <summary>Weiterleitung durch eine Regel: Text der Mail darunter, Anhaenge mit,
    /// eingebettete Bilder (cid:) als verknuepfte Teile.</summary>
    public static MimeMessage Forward(MailAccount account, MimeMessage original, string to)
    {
        var parts = Parts(original);
        var used = new List<MimePart>();
        string body;
        if (original.HtmlBody is { } h)
        {
            // Die Bereinigung kennt cid: nicht und wuerfe die Bilder weg - daher erst auf einen
            // Platzhalter mit erlaubtem Schema, danach wieder auf cid:
            var cids = new List<string>();
            var html = MailHtml.Sanitize(h, true, cid =>
            {
                var part = parts.FirstOrDefault(p => p.ContentId != null && p.ContentId.Trim('<', '>') == cid);
                if (part == null) return null;
                if (!used.Contains(part)) used.Add(part);
                cids.Add(cid);
                return CidPlaceholder + (cids.Count - 1) + "/";
            }).Html;
            // Mit Schraegstrich am Ende passt .../1/ nicht in .../10/
            for (int i = 0; i < cids.Count; i++) html = html.Replace(CidPlaceholder + i + "/", "cid:" + cids[i]);
            body = html;
        }
        else body = MailHtml.FromText(original.TextBody ?? "");
        var d = new Draft
        {
            To = to,
            Subject = Prefixed(original.Subject, true, account.Language),
            Html = QuoteHeader(original, account.Language) + body
        };
        var atts = parts.Where(p => p.IsAttachment && !used.Contains(p))
            .Select(p => (p.FileName ?? "anhang", p.ContentType.MimeType, Decode(p)));
        var m = Build(account, d, atts, used);
        // Kennzeichen gegen Schleifen zwischen zwei Postfaechern mit Weiterleitung
        m.Headers.Add("X-dmOffice-Forwarded", "1");
        return m;
    }

    /// <summary>
    /// Umleiten durch eine Regel (Kennung ruleforward, wie Sieve „redirect“): die Mail unverändert, oben nur Resent-Angaben
    /// (RFC 5322 3.6.6) und das Kennzeichen gegen Schleifen. Kopfzeilen und Inhalt des Originals bleiben Byte für Byte - eine
    /// DKIM-Signatur bleibt gültig, denn sie deckt nur die in h= genannten Kopfzeilen ab. Absender im Umschlag: das Konto.
    /// </summary>
    public static MimeMessage Redirect(MailAccount account, MimeMessage original, string to)
    {
        using var ms = new MemoryStream();
        original.WriteTo(ms);
        ms.Position = 0;
        var m = MimeMessage.Load(ms);
        // Oben einfügen, in umgekehrter Reihenfolge: Resent-Date, Resent-From, Resent-To, Resent-Message-ID, Kennzeichen
        m.Headers.Insert(0, new Header("X-dmOffice-Forwarded", "1"));
        m.Headers.Insert(0, new Header(HeaderId.ResentMessageId, "<" + MimeKit.Utils.MimeUtils.GenerateMessageId(DomainOf(account.Email)) + ">"));
        m.Headers.Insert(0, new Header(HeaderId.ResentTo, to.Trim()));
        m.Headers.Insert(0, new Header(HeaderId.ResentFrom, account.Email));
        m.Headers.Insert(0, new Header(HeaderId.ResentDate, MimeKit.Utils.DateUtils.FormatDate(DateTimeOffset.Now)));
        return m;
    }

    private static string DomainOf(string email) => email.Contains('@') ? email[(email.IndexOf('@') + 1)..] : "localhost";

    private const string CidPlaceholder = "https://cid.dmoffice.invalid/";
}
