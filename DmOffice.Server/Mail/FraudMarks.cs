// [feature:fraudshare]
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using DmOffice.Core;
using MimeKit;

namespace DmOffice.Mail;

/// <summary>Ein Merkmal einer Mail: Art (sender, link, phone, text, file) und Prüfsumme (32 Hex-Zeichen). Mehr wird nie übertragen.</summary>
public sealed record FraudMark(string Kind, string Hash);

/// <summary>
/// Merkmale für „dmOffice Fraud &amp; Junk Prevention“ (Protokoll v1): Aus einer Mail entstehen Prüfsummen von Absenderdomain, Linkzielen,
/// Telefonnummern, Textabschnitten und Anhängen. Alle Installationen rechnen gleich, darum hängt nichts davon ab, wer die Mail
/// bekommen hat. Nicht dabei: eigene Domains und Nummern des Benutzers, Freemail, große Dienste, Versanddienste, soziale Netze,
/// Kurzlink- und Baukastendienste (<see cref="Excluded"/>), Zitate in Antworten und die Namen der Empfänger im Text.
/// </summary>
public static partial class FraudMarks
{
    public const string Sender = "sender", Link = "link", Phone = "phone", Text = "text", File = "file";
    // [feature:fraudpairs]
    /// <summary>Absenderdomain und Linkziel zusammen (<see cref="FraudPairs"/>); hängt vom Mailkonto ab und kommt darum nicht aus <see cref="Of"/>.</summary>
    public const string Pair = "pair";
    // [/feature:fraudpairs]
    public static readonly string[] Kinds = [Sender, Link, Phone, Text, File];
    public const int MaxLinks = 20, MaxPhones = 5, MaxFiles = 10, BottomK = 12, ShingleWords = 4, MinFile = 1024;

    /// <summary>Was zum Benutzer selbst gehört und deshalb kein Merkmal wird.</summary>
    /// <param name="Domains">registrierbare Domains seiner Konten und Aliase</param>
    /// <param name="Phones">Nummern aus seinen Signaturen (international)</param>
    /// <param name="Names">Namensteile aus Konten und Benutzer (klein), im Text ausgelassen</param>
    public sealed record Own(IReadOnlySet<string> Domains, IReadOnlySet<string> Phones, IReadOnlySet<string> Names)
    {
        public static readonly Own None = new(new HashSet<string>(), new HashSet<string>(), new HashSet<string>());
    }

    public static string Hash(string kind, string value) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("dmoffice-fraud-v1|" + kind + "|" + value))).ToLowerInvariant()[..32];

    /// <param name="publicUrl">Öffentliche Adresse dieses Servers (Freigabelinks), ebenfalls eigen</param>
    public static Own OwnOf(UserSpace space, string? publicUrl = null)
    {
        var s = space.Settings;
        var domains = new HashSet<string>();
        void Add(string? domain) { if (PhishCheck.Ascii(domain) is { } d) domains.Add(PhishCheck.Registrable(d)); }
        var addresses = s.MailAccounts.Select(a => a.Email).Concat(s.OwnAddresses ?? []);
        foreach (var a in addresses) Add(PhishCheck.DomainOf(a));
        foreach (var d in CatchallAliases.Load(space.Db).Domains) Add(d);
        if (Uri.TryCreate(publicUrl, UriKind.Absolute, out var u)) Add(u.Host);
        var phones = new HashSet<string>();
        // [feature:mailsignatures]
        foreach (var html in s.MailAccounts.Select(a => a.Signature).Concat(MailSignatures.All(space.Db).Select(x => x.Html)))
        // [feature:mailsignatures:else]
        // foreach (var html in s.MailAccounts.Select(a => a.Signature))
        // [/feature:mailsignatures]
            if (!string.IsNullOrWhiteSpace(html)) phones.UnionWith(Phones(MailHtml.ToText(html)));
        var names = new HashSet<string>();
        foreach (var n in s.MailAccounts.Select(a => a.DisplayName).Append(space.User.DisplayName)) AddNames(names, n);
        return new Own(domains, phones, names);
    }

    private static void AddNames(HashSet<string> names, string? name)
    {
        if (name != null && !name.Contains('@')) foreach (Match w in LetterWords().Matches(name.ToLowerInvariant())) if (w.Length >= 3 && !Common.Contains(w.Value)) names.Add(w.Value);
    }

    /// <summary>Allerweltswörter in Kontonamen („Info“, „Familie Muster“): bleiben im Text, sonst wichen die Abschnitte ab.</summary>
    private static readonly HashSet<string> Common = ["info", "team", "service", "support", "familie", "family", "admin", "administrator", "büro", "office", "post", "mail", "email",
        "kontakt", "privat", "firma", "verein", "der", "die", "das", "und", "von", "van", "the", "and", "für", "bei", "gmbh"];

    /// <summary>Alle Merkmale einer Mail.</summary>
    public static List<FraudMark> Of(MimeMessage m, Own own)
    {
        var marks = new List<FraudMark>();
        void Add(string kind, string value) => marks.Add(new FraudMark(kind, Hash(kind, value)));

        if (Domain(PhishCheck.DomainOf(m.From.Mailboxes.FirstOrDefault()?.Address ?? ""), own) is { } sender) Add(Sender, sender);

        var (text, hrefs) = Body(m);
        foreach (var d in hrefs.Select(h => Uri.TryCreate(h.Trim(), UriKind.Absolute, out var u) && u.Scheme is "http" or "https" ? Domain(u.IdnHost, own) : null)
                     .OfType<string>().Distinct().Take(MaxLinks)) Add(Link, d);

        var phones = hrefs.Where(h => h.TrimStart().StartsWith("tel:", StringComparison.OrdinalIgnoreCase))
            .SelectMany(h => Phones("Tel. " + Uri.UnescapeDataString(h.Trim()[4..]))).Concat(Phones(UrlOrMail().Replace(text, " ; ")));
        foreach (var p in phones.Distinct().Where(p => !own.Phones.Contains(p)).Take(MaxPhones)) Add(Phone, p);

        foreach (var h in Shingles(text, NamesOf(m, own))) marks.Add(new FraudMark(Text, h));

        var files = new HashSet<string>();
        foreach (var part in MailCompose.Parts(m))
        {
            if (files.Count >= MaxFiles) break;
            if (!IsFile(part)) continue;
            var bytes = MailCompose.Decode(part);
            if (bytes.Length < MinFile) continue;
            var sum = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
            if (files.Add(sum)) Add(File, sum);
        }
        return marks;
    }

    /// <summary>Prüfsumme, die ein Link auf die Absenderdomain hat: Absender und Links derselben Domain zählen in der Wertung nur einmal.</summary>
    internal static string? SenderAsLink(MimeMessage m, Own own) =>
        Domain(PhishCheck.DomainOf(m.From.Mailboxes.FirstOrDefault()?.Address ?? ""), own) is { } d ? Hash(Link, d) : null;

    /// <summary>Anhang, keine eingebetteten Bilder, keine Textteile der Mail, keine Signaturen.</summary>
    private static bool IsFile(MimePart p)
    {
        var type = p.ContentType.MimeType.ToLowerInvariant();
        if (type is "application/pgp-signature" or "application/pkcs7-signature" or "application/x-pkcs7-signature" or "application/pgp-encrypted" or "application/pgp-keys") return false;
        if (type.StartsWith("image/", StringComparison.Ordinal)) return p.IsAttachment && string.IsNullOrEmpty(p.ContentId);
        return p.IsAttachment || !string.IsNullOrEmpty(p.FileName);
    }

    /// <summary>Registrierbare Domain als Merkmal; null bei eigenen, ausgenommenen und örtlichen Namen und bei IP-Adressen.</summary>
    internal static string? Domain(string? host, Own own)
    {
        if (PhishCheck.Ascii(host) is not { } ascii || !ascii.Contains('.') || ascii.Contains(':') || IPAddress.TryParse(ascii, out _)) return null;
        var tld = ascii[(ascii.LastIndexOf('.') + 1)..];
        // Auch „[192.0.2.1]“ in Mailadressen: Keine Domain endet auf Ziffern
        if (tld.Length < 2 || !char.IsAsciiLetter(tld[0]) || tld.Any(c => !char.IsAsciiLetterOrDigit(c) && c != '-')) return null;
        if (tld is "local" or "lan" or "home" or "internal" or "localdomain" or "localhost" or "arpa" or "intranet" || ascii.EndsWith("fritz.box", StringComparison.Ordinal)) return null;
        var reg = PhishCheck.Registrable(ascii);
        return own.Domains.Contains(reg) || IsExcluded(reg) ? null : reg;
    }

    /// <summary>Sichtbarer Text und Linkziele. Antworten ohne das Zitat der vorigen Nachricht (die kann vom Benutzer selbst sein);
    /// versteckter Fülltext zählt nicht, er stammt meist aus fremden Newslettern.</summary>
    private static (string Text, List<string> Hrefs) Body(MimeMessage m)
    {
        var reply = !string.IsNullOrEmpty(m.InReplyTo) || m.References.Count > 0 || ReplySubject().IsMatch(m.Subject ?? "");
        var hrefs = new List<string>();
        string? text = m.TextBody;
        if (m.HtmlBody is { } html)
        {
            var whole = html;
            if (PhishCheck.FillerStart(html, true) is int cut) { html = html[..cut]; text = null; }
            using var doc = MailHtml.Read(html, of: whole);
            if (doc == null)
            {
                // Aufbau in der Zeit nicht lesbar: Ziele und Text ohne ihn
                hrefs.AddRange(MailHtml.CrudeLinks(html));
                if (string.IsNullOrWhiteSpace(text)) text = MailHtml.CrudeText(html);
            }
            else
            {
                if (reply) foreach (var q in doc.QuerySelectorAll("blockquote, .gmail_quote, #divRplyFwdMsg, #appendonsend, .moz-cite-prefix").ToList()) q.Remove();
                foreach (var a in doc.QuerySelectorAll("a[href], area[href]").Take(500)) hrefs.Add(a.GetAttribute("href")!);
                if (string.IsNullOrWhiteSpace(text)) text = MailHtml.TextOf(doc);
            }
        }
        else if (text != null && PhishCheck.FillerStart(text, false) is int cut) text = text[..cut];
        text = (text ?? "").Replace("\r", "");
        if (text.Length > 50_000) text = text[..50_000];
        if (reply) text = WithoutQuote(text);
        if (m.HtmlBody == null) foreach (Match x in Url().Matches(text)) hrefs.Add(x.Value.TrimEnd('.', ',', ')', ';'));
        return (text, hrefs);
    }

    /// <summary>Text einer Antwort ohne das Zitat: alles ab dem Zitatkopf („Am … schrieb …:“, „-----Ursprüngliche Nachricht-----“, „Von: … Gesendet: …“)
    /// und Zeilen mit „&gt;“.</summary>
    internal static string WithoutQuote(string text)
    {
        var lines = text.Split('\n');
        var keep = new List<string>();
        for (int i = 0; i < lines.Length; i++)
        {
            var line = lines[i].Trim();
            var next = i + 1 < lines.Length ? lines[i + 1].Trim() : "";
            if (QuoteLine().IsMatch(line) || WroteLine().IsMatch(line) || (WroteStart().IsMatch(line) && WroteLine().IsMatch(line + " " + next))) break;
            if (HeadFrom().IsMatch(line) && lines.Skip(i + 1).Take(4).Any(l => HeadSent().IsMatch(l.Trim()))) break;
            if (!line.StartsWith('>')) keep.Add(lines[i]);
        }
        return string.Join('\n', keep);
    }

    [GeneratedRegex(@"^-{2,}\s*(?:ursprüngliche nachricht|original(?:nachricht| message)|weitergeleitete nachricht|forwarded message)\s*-{2,}$|^_{20,}$", RegexOptions.IgnoreCase)]
    private static partial Regex QuoteLine();

    [GeneratedRegex(@"^(?:am|on)\b.{6,200}\b(?:schrieb|wrote)\b.{0,120}:$", RegexOptions.IgnoreCase)]
    private static partial Regex WroteLine();

    [GeneratedRegex(@"^(?:am|on)\b.*\d", RegexOptions.IgnoreCase)]
    private static partial Regex WroteStart();

    [GeneratedRegex(@"^\*?(?:von|from)\s*:\*?\s*\S", RegexOptions.IgnoreCase)]
    private static partial Regex HeadFrom();

    [GeneratedRegex(@"^\*?(?:gesendet|datum|sent|date)\s*:", RegexOptions.IgnoreCase)]
    private static partial Regex HeadSent();

    /// <summary>Namen, die im Text ausgelassen werden: eigene und die der Empfänger. So bleibt „Hallo Max Mustermann“ außen vor, und dieselbe
    /// Mail an zwei Empfänger ergibt dieselben Abschnitte.</summary>
    private static HashSet<string> NamesOf(MimeMessage m, Own own)
    {
        var names = new HashSet<string>(own.Names);
        foreach (var box in m.To.Mailboxes.Concat(m.Cc.Mailboxes).Take(20)) AddNames(names, box.Name);
        return names;
    }

    /// <summary>Text wie in JunkPrints: Wörter ohne Zahlen, Adressen und Links; Abschnitte aus je vier Wörtern, davon die zwölf mit den
    /// kleinsten Prüfsummen.</summary>
    internal static List<string> Shingles(string text, IReadOnlySet<string> names)
    {
        var words = LetterWords().Matches(UrlOrMail().Replace(text.ToLowerInvariant(), " ")).Select(x => x.Value)
            .Where(w => w.Length >= 2 && !names.Contains(w)).ToList();
        if (words.Count < 12) return [];
        var all = new HashSet<string>();
        for (int i = 0; i + ShingleWords <= words.Count && all.Count < 5000; i++) all.Add(Hash(Text, string.Join(' ', words.Skip(i).Take(ShingleWords))));
        return all.Order(StringComparer.Ordinal).Take(BottomK).ToList();
    }

    // ---------------- Telefonnummern ----------------

    /// <summary>Telefonnummern im Text, international mit „+“ und nur Ziffern. Nummern mit führender 0 gelten als deutsche - auf jeder
    /// Installation gleich, sonst passten die Merkmale nicht zueinander. Datum, IBAN und Bestellnummern zählen nicht.</summary>
    internal static List<string> Phones(string text)
    {
        text = IbanRx().Replace(SpacesRx().Replace(text, " "), " ; ");
        text = DateRx().Replace(text, " ; ");
        var found = new List<string>();
        foreach (Match x in PhoneRx().Matches(text))
        {
            if (Normalize(x.Value, text[Math.Max(0, x.Index - 40)..x.Index]) is { } n && !found.Contains(n)) found.Add(n);
            if (found.Count >= 50) break;
        }
        return found;
    }

    private static string? Normalize(string raw, string before)
    {
        before = before[(before.LastIndexOfAny(['\n', ';']) + 1)..];
        var named = PhoneWord().IsMatch(before);
        // „Bestellnummer 0123 4567“, „Auftrag: 0…“, aber nicht „Telefonnummer 0…“
        if (!named && NumberWord().IsMatch(before)) return null;
        var plus = raw.TrimStart('(', ' ').StartsWith('+');
        var s = raw.Replace("(0)", "");
        var digits = new string(s.Where(char.IsAsciiDigit).ToArray());
        var separated = s.Trim().Any(c => c is ' ' or '/' or '-' or '–' or '(' or '.');
        string number;
        if (plus) number = digits;
        else if (digits.StartsWith("00", StringComparison.Ordinal))
        {
            if (!separated && !named) return null;
            number = digits[2..];
        }
        else
        {
            // Ohne Trennzeichen und ohne „Tel.“ nur eindeutige Mobil- und Servicenummern - sonst ist es meist eine Vorgangsnummer
            if (digits.Length < 8 || (!separated && !named && !ClearNational().IsMatch(digits))) return null;
            number = "49" + digits[1..];
        }
        if (number.StartsWith("490", StringComparison.Ordinal)) number = "49" + number[3..];
        return number.Length is >= 8 and <= 15 && number[0] != '0' ? "+" + number : null;
    }

    [GeneratedRegex(@"(?<![\p{L}\p{N}.,:/#=_*+-])\(?(?:\+ ?[1-9]|0)\d*(?:(?: / | [-–] |[ ./()\-–]{1,2})\(?\d+)*(?![\p{L}\p{N}])")]
    private static partial Regex PhoneRx();

    [GeneratedRegex(@"\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b")]
    private static partial Regex IbanRx();

    [GeneratedRegex(@"(?<![\d./-])(?:(?:0?[1-9]|[12]\d|3[01])[./-] ?(?:0?[1-9]|1[0-2])[./-] ?(?:19|20)?\d{2}|(?:0?[1-9]|1[0-2])/(?:0?[1-9]|[12]\d|3[01])/(?:19|20)?\d{2}|(?:19|20)\d{2}[./-](?:0[1-9]|1[0-2])[./-](?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|1[0-2])[./-](?:19|20)\d{2})(?!\d)")]
    private static partial Regex DateRx();

    [GeneratedRegex(@"\btel\b|telefon|telephone|\bfon\b|phone|mobil|handy|hotline|\bruf|anruf|\bcall\b|whatsapp|\bsms\b|\bfax|durchwahl|erreich", RegexOptions.IgnoreCase)]
    private static partial Regex PhoneWord();

    [GeneratedRegex(@"(?:nummer|\bnr|\bno|number|\bid|code|konto|iban|blz|\bpin|\btan|bestellung|auftrag|rechnung|sendung|\border|invoice|vorgang|ticket|paket|vertrag|aktenzeichen|\baz|referenz|reference|\bref|tracking|beleg)\.?\s*(?:[:#]|ist|lautet|is)?\s*$", RegexOptions.IgnoreCase)]
    private static partial Regex NumberWord();

    [GeneratedRegex(@"^0(?:1[567]\d{8,9}|(?:800|900|180)\d{5,8})$")]
    private static partial Regex ClearNational();

    [GeneratedRegex(@"[ \t  -  ]+")]
    private static partial Regex SpacesRx();

    [GeneratedRegex(@"\p{L}+")]
    private static partial Regex LetterWords();

    [GeneratedRegex(@"https?://\S+|www\.\S+|(?:(?<![\w.+-])|\G)[\w.+-]+@[\w-]+(\.[\w-]+)+", RegexOptions.IgnoreCase)]
    internal static partial Regex UrlOrMail();

    [GeneratedRegex(@"https?://[^\s<>""]+", RegexOptions.IgnoreCase)]
    private static partial Regex Url();

    [GeneratedRegex(@"^\s*(?:re|aw|antw)\s*:", RegexOptions.IgnoreCase)]
    private static partial Regex ReplySubject();

    // ---------------- Ausnahmen ----------------

    /// <summary>Ausgenommen: Freemail, Alias-Dienste und <see cref="Excluded"/>.</summary>
    internal static bool IsExcluded(string registrable) =>
        SafeList.Freemail.Contains(registrable) || Forwarders.ServiceOf(registrable) != null || Excluded.Contains(registrable) || Brands.Contains(registrable);

    private static readonly HashSet<string> Brands = PhishCheck.Brands.ToHashSet(StringComparer.Ordinal);

    /// <summary>Domains, deren Meldung viele echte Mails träfe: große Dienste, Versand, soziale Netze, Kurzlinks, Dienste, auf denen jeder
    /// eine Seite ablegen kann, und die Zähldomains der Newsletter-Versender.</summary>
    internal static readonly HashSet<string> Excluded = new(StringComparer.Ordinal)
    {
        // Große Dienste
        "google.de", "google.at", "google.ch", "google.co.uk", "googleapis.com", "googleusercontent.com", "gstatic.com", "googletagmanager.com",
        "google-analytics.com", "googleadservices.com", "doubleclick.net", "goo.gle", "withgoogle.com", "youtube.com", "youtu.be", "youtube-nocookie.com", "android.com",
        "microsoftonline.com", "office365.com", "microsoft365.com", "sharepoint.com", "onedrive.com", "1drv.ms", "windows.com", "windows.net", "azure.com",
        "azurewebsites.net", "onmicrosoft.com", "azureedge.net", "azurefd.net", "msftauth.net", "bing.com", "skype.com", "teams.live.com", "xbox.com", "aka.ms", "live.net", "github.com", "githubusercontent.com",
        "gitlab.com", "bitbucket.org", "atlassian.com", "atlassian.net", "apple.news", "me.com", "cdn-apple.com", "mzstatic.com", "itunes.com", "amazonaws.com", "cloudfront.net",
        "aws.com", "amazon.co.uk", "amazon.fr", "amazon.it", "amazon.es", "amazon.nl", "amazon.pl", "media-amazon.com", "ssl-images-amazon.com", "amzn.to", "amzn.eu", "audible.de", "audible.com", "a.co",
        "cloudflare.com", "cloudflare.net", "akamai.net", "akamaihd.net", "akamaized.net", "fastly.net", "jsdelivr.net", "wikipedia.org", "wikimedia.org", "w3.org", "schema.org",
        "mozilla.org", "firefox.com", "yahoo.com", "duckduckgo.com", "openai.com", "chatgpt.com", "claude.ai", "anthropic.com", "zoom.us", "zoom.com", "webex.com", "gotomeeting.com", "slack.com",
        "notion.so", "trello.com", "wetransfer.com", "we.tl", "box.com", "dropboxusercontent.com", "db.tt", "adobe.io", "adobesign.com", "echosign.com", "salesforce.com", "force.com", "zendesk.com", "freshdesk.com",
        "shopify.com", "myshopify.com", "stripe.com", "klarna.com", "klarna.de", "paypalobjects.com", "paypal.me", "adyen.com", "mollie.com", "sumup.com", "wise.com", "revolut.com", "ebay.at", "ebay.co.uk",
        "ebayimg.com", "ebaystatic.com", "kleinanzeigen.de", "ebay-kleinanzeigen.de", "etsy.com", "aliexpress.com", "temu.com", "idealo.de", "check24.de", "otto.at", "mediamarkt.de", "saturn.de", "ikea.com",
        "lidl.de", "aldi.de", "rewe.de", "dm.de", "bahn.de", "lufthansa.com", "expedia.de", "expedia.com", "tripadvisor.de", "trustpilot.com", "steampowered.com", "steamcommunity.com", "playstation.com", "nintendo.com",
        "twitch.tv", "disneyplus.com", "primevideo.com", "sky.de", "dazn.com", "wordpress.com", "wordpress.org", "wp.com", "gravatar.com", "blogger.com", "medium.com", "substack.com", "patreon.com",
        "ionos.de", "ionos.com", "ionos.at", "1und1.de", "strato.de", "hetzner.com", "hetzner.de", "all-inkl.com", "netcup.de", "ovh.com", "ovhcloud.com", "godaddy.com", "namecheap.com", "united-domains.de",
        "telekom.com", "magenta.de", "o2.de", "1und1.net", "kabeldeutschland.de", "unitymedia.de", "congstar.de", "freenet-mobilfunk.de", "a1.at", "drei.at", "sunrise.ch", "salt.ch",
        // Behörden, Banken
        "europa.eu", "gov.uk", "bund.de", "deutschland.de", "oesterreich.gv.at", "admin.ch", "bzst.de", "zoll.de", "polizei.de", "sparkasse.com", "sparkassen-direkt.de", "s-payment.com", "volksbank.at",
        "vr.de", "fiducia.de", "atruvia.de", "ing.com", "santander.de", "targobank.de", "hypovereinsbank.de", "norisbank.de", "visa.com", "visa.de", "mastercard.com", "mastercard.de", "americanexpress.com", "schufa.de",
        // Versanddienste
        "dhl.at", "dhl.ch", "dpd.com", "dpdgroup.com", "myhermes.de", "hermes-europe.eu", "gls-group.eu", "gls-group.com", "gls-pakete.de", "gls-one.de", "ups.de", "fedex.com", "tnt.com", "tnt.de", "usps.com", "royalmail.com", "post.ch",
        "postnl.nl", "postnl.com", "laposte.fr", "parcellab.com", "aftership.com", "17track.net", "amazonlogistics.eu", "go-express.com", "sendcloud.com", "sendcloud.sc", "shipcloud.io",
        // Soziale Netze und Nachrichtendienste
        "fb.com", "fb.me", "fbcdn.net", "facebookmail.com", "messenger.com", "cdninstagram.com", "threads.net", "threads.com", "wa.me", "whatsapp.net", "twitter.com", "x.com", "twimg.com", "licdn.com", "xing.com", "xing.de",
        "tiktok.com", "pinterest.de", "pinterest.com", "pin.it", "reddit.com", "redd.it", "snapchat.com", "discord.com", "discord.gg", "discordapp.com", "t.me", "telegram.org", "telegram.me", "signal.org", "signal.me", "vimeo.com",
        "flickr.com", "tumblr.com", "bsky.app", "mastodon.social", "mastodon.online", "nextdoor.de", "nextdoor.com", "meetup.com", "eventbrite.de", "eventbrite.com", "soundcloud.com", "linktr.ee",
        // Kurzlinks und Weiterleitungen
        "share.google", "goo.gl", "bit.ly", "bitly.com", "t.co", "tinyurl.com", "ow.ly", "is.gd", "v.gd", "rebrand.ly", "cutt.ly", "lnkd.in", "buff.ly", "t.ly", "shorturl.at", "rb.gy", "tiny.cc", "s.id", "bl.ink", "short.io",
        "shorte.st", "adf.ly", "qrco.de", "urlz.fr", "tny.im", "app.link", "onelink.me", "page.link", "smart.link", "dub.co", "dub.sh", "safelinks.protection.outlook.com", "urldefense.com", "proofpoint.com", "mimecast.com",
        // Seiten, die jeder ohne eigene Domain anlegen kann: hier träfe die registrierbare Domain alle Nutzer des Dienstes
        "r2.dev", "cloudflarestorage.com", "pages.dev", "workers.dev", "web.app", "firebaseapp.com", "firebaseio.com", "appspot.com", "run.app", "netlify.app", "netlify.com", "vercel.app", "now.sh", "github.io", "gitlab.io",
        "glitch.me", "onrender.com", "herokuapp.com", "weebly.com", "wixsite.com", "wix.com", "wixstudio.com", "webflow.io", "framer.app", "framer.website", "square.site", "godaddysites.com", "jimdosite.com", "jimdofree.com", "jimdo.com",
        "canva.site", "canva.com", "carrd.co", "forms.gle", "typeform.com", "jotform.com", "surveymonkey.com", "google.site", "blogspot.com", "ipfs.io", "dweb.link", "surge.sh", "replit.app", "repl.co", "000webhostapp.com", "backblazeb2.com",
        "digitaloceanspaces.com", "ondigitalocean.app", "linodeobjects.com", "wasabisys.com", "ngrok.io", "ngrok-free.app", "trycloudflare.com", "my.canva.site", "strikingly.com", "tilda.ws", "notion.site", "gitbook.io", "azurestaticapps.net",
        "duckdns.org", "myfritz.net", "synology.me", "myqnapcloud.com", "ddns.net", "no-ip.org", "dyndns.org", "selfhost.eu", "spdns.de", "nip.io", "sslip.io", "ts.net",
        // Versender von Newslettern und Bestellmails: dieselbe Zähldomain für Tausende Firmen
        "list-manage.com", "mailchimp.com", "mailchi.mp", "mcusercontent.com", "chimpstatic.com", "mandrillapp.com", "sendgrid.net", "sendgrid.com", "sendgrid.info", "mailgun.org", "mailgun.net", "mailgun.com", "mailjet.com", "mjt.lu", "sendinblue.com",
        "sibforms.com", "brevo.com", "sparkpostmail.com", "sparkpost.com", "postmarkapp.com", "pstmrk.it", "amazonses.com", "awstrack.me", "constantcontact.com", "rs6.net", "ctctcdn.com", "hubspot.com", "hubspotemail.net", "hubspotlinks.com",
        "hs-sites.com", "hsforms.com", "klaviyo.com", "klaviyomail.com", "klclick.com", "klclick1.com", "klclick2.com", "klclick3.com", "exacttarget.com", "exct.net", "sfmc-content.com", "marketingcloudapps.com", "emarsys.net", "emarsys.com",
        "cleverreach.com", "crsend.com", "rapidmail.de", "rapidmail.com", "emailsys1a.net", "newsletter2go.com", "episerver.net", "optivo.net", "optimizely.com", "inxmail.com", "inxmail.de", "xqueue.com", "mailingwork.de", "activecampaign.com", "activehosted.com",
        "acemlna.com", "getresponse.com", "createsend.com", "createsend1.com", "cmail19.com", "cmail20.com", "campaign-archive.com", "mailerlite.com", "mlsend.com", "convertkit.com", "convertkit-mail.com", "customeriomail.com", "customer.io", "iterable.com",
        "braze.com", "braze.eu", "intercom-mail.com", "intercom.io", "intercom.com", "pardot.com", "marketo.com", "mktoweb.com", "eloqua.com", "responsys.net", "dotdigital.com", "dmoffice.de",
    };
}
// [/feature:fraudshare]
