using System.Globalization;
using System.Net;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.RegularExpressions;
using DmOffice.Core;
using MimeKit;
using MimeKit.Cryptography;

namespace DmOffice.Mail;

/// <summary>
/// Warnmerkmale fuer Phishing, ganz ohne Dienst von aussen: Absenderpruefung des eigenen Mailservers fehlgeschlagen,
/// Linktext und Linkziel passen nicht, aehnlich aussehende Domain, erstmaliger Absender mit Anmeldelink.
/// Gerufen beim Anzeigen einer Mail; das Ergebnis ist nur ein Hinweis, verschoben oder gesperrt wird nichts.
/// Die Saetze fuer den Benutzer baut die Oberflaeche aus Art und Domains (Deutsch und Englisch).
/// </summary>
public static partial class PhishCheck
{
    /// <summary>Ein Merkmal.
    /// Kind "auth": Domain = Absenderdomain, Detail "dmarc" oder "spf".
    /// Kind "link": Shown = angezeigte Domain, Target = tatsaechliches Ziel.
    /// Kind "lookalike": Domain = verdaechtige Domain, Like = bekannte Domain, der sie gleicht (bei "mixed" leer), Detail "sender", "link" oder "mixed".
    /// Kind "newsender": Domain = Absenderadresse, Target = Ziel des Anmeldelinks.
    /// Kind "freemail-org": Domain = Absenderadresse (kostenloses Postfach), Like = Absendername, der nach Firma klingt; Detail "not-to-me", wenn sie nicht an einen selbst ging.
    /// Kind "hosted": Target = Linkziel auf gemietetem Cloud-Speicher (S3, Netlify …), Shown = Linktext (kann fehlen).
    /// Kind "myaddress": Domain = eigene Adresse, die unleserlich gemacht (Base64) im Link steckt, Target = Linkziel.
    /// Kind "pressure": die Mail droht mit Sperre und setzt eine Frist.
    /// Ab 2.3 (phish23): Kind "impersonate": Domain = Absenderdomain, Like = Behörde oder Marke, Detail "name" oder "footer".
    /// Kind "brandlogo": Domain = Absenderdomain, Like = Marke, Target = Domain, von der das Logo geladen wird.
    /// Kind "redirect": Target = Weiterleitungs- oder Kurzlinkdienst, Shown = Linktext (kann fehlen).
    /// Kind "lure": Geld oder Gewinn mit Frist gegen Bank- oder persönliche Daten. Kind "filler": viele Leerzeilen, dahinter weiterer Inhalt.
    // [feature:phishreplyto]
    /// Ab 2.3.2 (phishreplyto): Kind "replyto": Domain = Absenderdomain, Target = abweichende Domain der Antwortadresse.
    // [/feature:phishreplyto]
    // [feature:mailtoself]
    /// Ab 2.4 (mailtoself): Kind "toself": in „An“ steht nur die Absenderadresse selbst, die eigene weder in „An“ noch in „Cc“.
    // [/feature:mailtoself]
    // [feature:fraudshare]
    /// Ab 2.4 (fraudshare): Kind "fraudshare": Merkmale der Mail wurden als Phishing gemeldet (Zahl der Benutzer: MessageDto.Fraud).
    // [/feature:fraudshare]
    /// Strong: allein schon Grund zur Warnung; sonst erst zusammen mit einem zweiten Merkmal.</summary>
    public sealed record Finding(string Kind, bool Strong, string? Domain = null, string? Shown = null, string? Target = null,
        string? Like = null, string? Detail = null);

    /// <summary>Was die Pruefung ausser der Mail braucht - im Test von Hand gefuellt.</summary>
    public sealed class Context
    {
        /// <summary>Absender steht im Adressbuch oder bekam schon Post von uns.</summary>
        public bool KnownSender { get; init; }
        /// <summary>Registrierbare Domains, die man kennt (ASCII): Adressbuch, gesendete Mails, eigene Konten, eingebaute Marken.</summary>
        public IReadOnlySet<string> KnownDomains { get; init; } = new HashSet<string>();
        /// <summary>Hosts des eigenen Mailservers (IMAP-Server, Domain der eigenen Adresse): nur deren Authentication-Results zaehlen.</summary>
        public IReadOnlyCollection<string> OwnHosts { get; init; } = [];
        /// <summary>Eigene Adressen (Mailkonten): von dort ist ein Markenname kein Betrug (Push-Mail der eigenen FRITZ!Box).</summary>
        public IReadOnlyCollection<string> OwnAddresses { get; init; } = [];
        /// <summary>Kam vom Absender schon frueher Post? Nur bei Bedarf gefragt (Datenbank).</summary>
        public Func<bool> WroteBefore { get; init; } = () => false;
        // [feature:phish23]
        /// <summary>Prüfungen ab 2.3 (Behörde/Marke im Namen, Kurzlinks, Lockangebot, Fülltext). Vom Server aus <see cref="Features.Phish23"/>.</summary>
        public bool Extended { get; init; }
        // [/feature:phish23]
        // [feature:phishreplyto]
        /// <summary>Antwortadresse mit anderer Domain als der Absender. Vom Server aus <see cref="Features.PhishReplyTo"/>.</summary>
        public bool ReplyTo { get; init; }
        // [/feature:phishreplyto]
        // [feature:mailtoself]
        /// <summary>Mail nur an die Absenderadresse selbst gerichtet. Vom Server aus <see cref="Features.MailToSelf"/>.</summary>
        public bool ToSelf { get; init; }
        /// <summary>Gehört die Adresse außer <see cref="OwnAddresses"/> dem Benutzer (weitere eigene Adresse, Alias, Catchall-Domain)? Nur für <see cref="ToSelf"/>.</summary>
        public Func<string, bool> Mine { get; init; } = _ => false;
        // [/feature:mailtoself]
        // [feature:fraudpairs]
        /// <summary>Gilt die Verbindung von Absenderdomain (Host), Zieldomain (Host) und Pfad als unbedenklich? Gefragt wird bei jeder Abweichung von
        /// Link oder Antwortadresse, die sonst ein Hinweis würde, und nur, wenn der eigene Mailserver die Absenderdomain bestätigt hat.</summary>
        public Func<string, string, string, bool>? Released { get; init; }
        // [/feature:fraudpairs]
    }

    private const int MaxPerKind = 3;

    // ---------------- Einstieg vom Server ----------------

    public static List<Finding> Check(UserSpace space, MailAccount account, MimeMessage m)
    {
        try { return Evaluate(space, account, m); }
        // Ein Hinweis darf die Anzeige der Mail nie verhindern
        catch (Exception) { return []; }
    }

    /// <summary>Geprüft und nichts gefunden. Lässt sich die Mail nicht prüfen, gilt sie nicht als sauber.</summary>
    // [feature:fraudpairs]
    /// <param name="pairs">false: Freigaben der gemeinsamen Liste (<see cref="FraudPairs"/>) außer Acht lassen</param>
    // [/feature:fraudpairs]
    internal static bool Clean(UserSpace space, MailAccount account, MimeMessage m
        , bool pairs = true // [feature:fraudpairs]
        )
    {
        try
        {
            return Evaluate(space, account, m
                , pairs // [feature:fraudpairs]
                )
                .Where(f => f.Kind != "toself") // nur ein Hinweis, hält für sich allein nichts zurück // [feature:mailtoself]
                .Count() == 0;
        }
        catch (Exception) { return false; }
    }

    /// <summary>Hat der eigene Mailserver bestätigt, dass die Mail von der Domain des Absenders stammt (DMARC oder deren DKIM)?</summary>
    internal static bool SenderVerified(MimeMessage m, MailAccount account) =>
        Ascii(DomainOf(m.From.Mailboxes.FirstOrDefault()?.Address ?? "")) is { } host
        && Auth(m, [account.ImapHost, DomainOf(account.Email)]) is var auth
        && auth.Dmarc != "fail" && (auth.Dmarc == "pass" || auth.DkimDomains.Contains(Registrable(host)));

    // [feature:fraudpairs]
    /// <summary>Alle Abweichungen von Link und Antwortadresse einer Mail mit bestätigter Absenderdomain an <paramref name="each"/> geben, wie bei der Prüfung.</summary>
    /// <param name="stranger">true: wie bei einem unbekannten Absender prüfen</param>
    /// <param name="each">Antwort true: zählt nicht zu den höchstens drei Hinweisen</param>
    internal static void Mismatches(UserSpace space, MailAccount account, MimeMessage m, bool stranger, Func<string, string, string, bool> each)
    {
        var from = m.From.Mailboxes.FirstOrDefault()?.Address?.ToLowerInvariant() ?? "";
        Analyze(m, new Context
        {
            KnownSender = !stranger && KnownSender(space, account, m, from),
            KnownDomains = DomainsOf(space),
            OwnHosts = [account.ImapHost, DomainOf(account.Email)],
            OwnAddresses = space.Settings.MailAccounts.Select(a => a.Email.ToLowerInvariant()).ToList(),
            WroteBefore = () => true,
            // [feature:phishreplyto]
            ReplyTo = Features.On(Features.PhishReplyTo),
            // [/feature:phishreplyto]
            Released = each,
        });
    }
    // [/feature:fraudpairs]

    /// <summary>Bekannte Domains samt denen der eigenen Mailkonten.</summary>
    private static HashSet<string> DomainsOf(UserSpace space)
    {
        var domains = new HashSet<string>(KnownDomainsOf(SafeSenders.Known(space)));
        foreach (var a in space.Settings.MailAccounts)
            if (Ascii(DomainOf(a.Email)) is { } own) domains.Add(Registrable(own));
        return domains;
    }

    /// <summary>Adressbuch und Gesendet. Sichere Absender aus „Kein Betrug“/„Kein Junk“ (SafeList) zählen wie bekannte - nur mit bestätigter Absenderdomain.</summary>
    private static bool KnownSender(UserSpace space, MailAccount account, MimeMessage m, string from) =>
        from.Length > 0 && (SafeSenders.Known(space).Contains(from) || (Features.On(Features.PhishTrust)
            && SafeList.Trusts(space.Db, m, SpamSignals.Of(m, [account.ImapHost, DomainOf(account.Email)]))));

    private static List<Finding> Evaluate(UserSpace space, MailAccount account, MimeMessage m
        , bool pairs = true // [feature:fraudpairs]
        )
    {
        var from = m.From.Mailboxes.FirstOrDefault()?.Address?.ToLowerInvariant() ?? "";
        var ctx = new Context
        {
            KnownSender = KnownSender(space, account, m, from),
            KnownDomains = DomainsOf(space),
            OwnHosts = [account.ImapHost, DomainOf(account.Email)],
            OwnAddresses = space.Settings.MailAccounts.Select(a => a.Email.ToLowerInvariant()).ToList(),
            // Die angezeigte Mail liegt selbst schon in der Datenbank - "frueher" heisst also eine zweite. Bei Firefox Relay
            // steht die eigene Tarnadresse als Absender (für alle gleich): dort sagt das nichts
            WroteBefore = () => from.Length > 0 && Forwarders.Decode(from, m.From.Mailboxes.FirstOrDefault()?.Name) is not { PerSender: false } && space.Db.Query(
                "SELECT COUNT(*) FROM (SELECT 1 FROM mail WHERE from_addr = $a COLLATE NOCASE LIMIT 2)", r => r.GetInt64(0), ("$a", from))[0] > 1,
            // [feature:phish23]
            Extended = Features.On(Features.Phish23),
            // [/feature:phish23]
            // [feature:phishreplyto]
            ReplyTo = Features.On(Features.PhishReplyTo),
            // [/feature:phishreplyto]
            // [feature:mailtoself]
            ToSelf = Features.On(Features.MailToSelf),
            Mine = a => Alias(space, a),
            // [/feature:mailtoself]
            // [feature:fraudpairs]
            // Von anderen Teilnehmern bestätigte Verbindungen von Absenderdomain und Linkziel; null ohne Teilnahme
            Released = pairs ? FraudShare.Shared?.PairFilter(space) : null,
            // [/feature:fraudpairs]
        };
        var found = Analyze(m, ctx);
        // [feature:fraudshare]
        // Als Phishing gemeldet (gemeinsame Liste aller Installationen); sichere Absender nimmt FraudShare.Check aus
        if (FraudShare.Shared is { } fraud && fraud.On(space) && fraud.Check(space, m, SpamSignals.Of(m, [account.ImapHost, DomainOf(account.Email)])).Phishing)
            found.Insert(0, new("fraudshare", true));
        // [/feature:fraudshare]
        return found;
    }

    // [feature:mailtoself]
    /// <summary>Weitere Adresse des Benutzers neben den Mailkonten: bestätigte eigene Adresse, Alias oder eine Adresse seiner Catchall-Domains.</summary>
    private static bool Alias(UserSpace space, string address)
    {
        var own = space.Settings.OwnAddresses ?? Enumerable.Empty<string>();
        // Auch „Name <adresse>“
        if (own.Any(x => MailboxAddress.TryParse(x, out var mb) && Plain(mb.Address) == Plain(address))) return true;
        return Features.On(Features.Catchall) && Ascii(DomainOf(address)) is { } d
            && CatchallAliases.DomainsOf(CatchallAliases.Load(space.Db), null).Contains(d);
    }

    /// <summary>Adresse zum Vergleichen: klein, Domain in ASCII (Punycode).</summary>
    private static string Same(string? address)
    {
        address = address?.Trim().ToLowerInvariant() ?? "";
        return address.LastIndexOf('@') is var at and > 0 ? address[..at] + "@" + (Ascii(address[(at + 1)..]) ?? address[(at + 1)..]) : address;
    }

    /// <summary>Wie <see cref="Same"/>, dazu ohne Zusatz nach „+“ (ich+shop@… ist das Postfach ich@…). Nur für die Adressen des Benutzers.</summary>
    private static string Plain(string? address)
    {
        var a = Same(address);
        return a.LastIndexOf('@') is var at and > 0 && a.IndexOf('+') is var plus and > 0 && plus < at ? a[..plus] + a[at..] : a;
    }
    // [/feature:mailtoself]

    /// <summary>Domains der sicheren Absender, je Fassung der Menge einmal gerechnet (SafeSenders haelt sie 10 Minuten).</summary>
    private static readonly ConditionalWeakTable<HashSet<string>, HashSet<string>> DomainCache = new();

    private static HashSet<string> KnownDomainsOf(HashSet<string> addresses) => DomainCache.GetValue(addresses, set =>
    {
        var result = new HashSet<string>(Brands);
        foreach (var a in set)
            if (Ascii(DomainOf(a)) is { } d) result.Add(Registrable(d));
        return result;
    });

    // ---------------- Pruefung ----------------

    public static List<Finding> Analyze(MimeMessage m, Context ctx)
    {
        var found = new List<Finding>();
        var from = m.From.Mailboxes.FirstOrDefault()?.Address ?? "";
        var fromHost = Ascii(DomainOf(from));

        // 1. Absenderpruefung des eigenen Mailservers
        var auth = Auth(m, ctx.OwnHosts);
        // ARC bestanden: ein Verteiler oder eine Weiterleitung hat die Mail veraendert, DMARC scheitert dann zwangslaeufig
        if (auth.Dmarc == "fail" && auth.Arc != "pass") found.Add(new("auth", true, Domain: fromHost, Detail: "dmarc"));
        else if (auth.Dmarc == null && auth.Spf == "fail" && !auth.DkimPass) found.Add(new("auth", false, Domain: fromHost, Detail: "spf"));

        var links = Links(m);
        // Alias-Dienste (SimpleLogin …) ersetzen den Absender durch eine eigene Antwortadresse: den eigentlichen ablesen
        var name = m.From.Mailboxes.FirstOrDefault()?.Name ?? "";
        var fromReg = fromHost == null ? null : Registrable(fromHost);
        bool senderVerified = fromReg != null && (auth.Dmarc == "pass" || auth.DkimDomains.Contains(fromReg));
        var decoded = Forwarders.Decode(from, name);
        var fwd = senderVerified ? decoded : null;

        // 2. Linktext zeigt eine andere Domain als das Ziel. Newsletter leiten ueber Zaehl-Domains um - stammt die Mail
        // nachweislich vom Absender (DMARC) und ist er bekannt oder ein Verteiler, ist es nur ein Hinweis.
        bool vouched = auth.Dmarc == "pass" && (ctx.KnownSender || m.Headers.Contains(HeaderId.ListUnsubscribe));
        // Bekannter Absender mit bestätigter Domain („Kein Betrug“): Linkabweichungen sind dort Zähl- und Weiterleitungsdomains, kein Hinweis.
        // Führt ein Link zur bestätigten Domain eines bekannten Absenders selbst (amazon.de zeigt „audible.de“), ebenso nicht -
        // bei Freemail-Domains schon, dort kann sich jeder eine Adresse anlegen
        bool ownTarget(string host) => senderVerified && fromReg != null && Registrable(host) == fromReg
            && ctx.KnownDomains.Contains(fromReg) && !SafeList.Freemail.Contains(fromReg);
        // Dieselbe Marke unter anderer Endung („dpd.de“ führt zu www.dpd.com): kein Hinweis, wenn beide Domains nachweislich dem gleichen
        // Inhaber gehören - eingebaute Liste, oder die angezeigte ist die bestätigte Domain des Absenders selbst. Gemietete Seiten
        // und Weiterleitungen zählen nicht dazu; eine fremde Domain mit gleichem Namen (dpd.example) bleibt ein Hinweis
        bool sameBrand(string shown, Link l)
        {
            var (a, b) = (Registrable(shown), Registrable(l.Host));
            if (a.Split('.')[0] != b.Split('.')[0] || Hosted(l.Host, l.Path)) return false;
            if (Redirector(l.Host, l.Path)) return false; // [feature:phish23]
            if (Owners.Any(o => o.Lists(a) && o.Lists(b))) return true; // [feature:phish23]
            return senderVerified && a == fromReg && !SafeList.Freemail.Contains(a);
        }
        // [feature:fraudpairs]
        // Nur mit genau einem Absender: Bei mehreren sagt die Bestätigung nicht, für welchen sie gilt
        bool released(string host, string path) => ctx.Released != null && senderVerified && auth.Dmarc != "fail" && m.From.Mailboxes.Count() == 1
            && m.Headers.Count(h => h.Id == HeaderId.From) == 1 && ctx.Released(fromHost!, host, path);
        // [/feature:fraudpairs]
        var seen = new HashSet<(string, string)>();
        foreach (var l in links)
        {
            if (senderVerified && ctx.KnownSender) break;
            if (ShownHost(l.Text) is not { } shown) continue;
            if (Registrable(shown) == Registrable(l.Host) || ownTarget(l.Host) || sameBrand(shown, l)) continue;
            // Ein Link, der sich als Marke oder Behörde ausgibt, bleibt ein Hinweis
            if (released(l.Host, l.Path) && !ForeignBrand(shown, fromHost!)) continue; // [feature:fraudpairs]
            if (!seen.Add((shown, l.Host))) continue;
            found.Add(new("link", !vouched, Shown: shown, Target: l.Host));
            if (seen.Count >= MaxPerKind) break;
        }

        // 3. Aehnlich aussehende Domains: zuerst der Absender, dann die Linkziele
        int alike = 0;
        var checkedHosts = new HashSet<string>();
        foreach (var (host, what) in new[] { (fromHost, "sender") }.Concat(links.Select(l => ((string?)l.Host, "link"))))
        {
            if (host == null || !checkedHosts.Add(host)) continue;
            if (MixedScripts(host))
                found.Add(new("lookalike", true, Domain: Unicode(host), Detail: "mixed"));
            else if (LooksLike(host, ctx.KnownDomains) is { } like)
                found.Add(new("lookalike", true, Domain: Unicode(host), Like: Unicode(like), Detail: what));
            else continue;
            if (++alike >= MaxPerKind) break;
        }

        // [feature:mailtoself]
        // In „An“ steht nur die Absenderadresse selbst, der Empfänger stand verdeckt in Bcc. Newsletter und Verteiler adressieren
        // oft so (dort kein Hinweis), ebenso Alias-Dienste, die eine Tarnadresse als Absender einsetzen
        bool toSelf = ctx.ToSelf && !ctx.KnownSender && decoded == null && ToSelf(m, from, ctx);
        // [/feature:mailtoself]

        // 4. Kostenloses Postfach unter einem Firmennamen („Cloud-Support-Team“ von zohomail.com) - Firmen schreiben nicht von
        // dort. Ist sie dazu gar nicht an einen selbst adressiert (Massenversand per Bcc), ist das allein Grund zur Warnung
        if (!ctx.KnownSender && !ctx.OwnAddresses.Contains(from.ToLowerInvariant()) && fwd == null && SpamSignals.FreemailOrgName(name, fromReg))
        {
            var notToMe = SpamSignals.NotToMe(m, ctx.OwnAddresses);
            // [feature:mailtoself]
            // An den Absender selbst: „Nicht an dich, sondern …“ steht dann schon im eigenen Hinweis
            // [/feature:mailtoself]
            found.Add(new("freemail-org", notToMe, Domain: from.ToLowerInvariant(), Like: name, Detail: notToMe
                && !toSelf // [feature:mailtoself]
                ? "not-to-me" : null));
        }

        // [feature:mailtoself]
        if (toSelf) found.Add(new("toself", false));
        // [/feature:mailtoself]

        // [feature:phishreplyto]
        // 4a. Antworten gehen an eine andere Domain als die des Absenders (Absender absender.example, Antwort an andere-domain.example): so
        // landen Rückfragen beim Betrüger, auch wenn der Absender selbst ein gekapertes Postfach ist. Newsletter mit
        // bestätigter Domain und Alias-Dienste setzen eigene Antwortadressen - dort kein Hinweis
        if (ctx.ReplyTo && !ctx.KnownSender && fromReg != null && decoded == null && !(auth.Dmarc == "pass" && m.Headers.Contains(HeaderId.ListUnsubscribe))
            && m.ReplyTo.Mailboxes.Select(r => r.Address?.ToLowerInvariant() ?? "")
                .FirstOrDefault(r => r.Length > 0 && !ctx.OwnAddresses.Contains(r) && Ascii(DomainOf(r)) is { } rh
                    && Registrable(rh) != fromReg && Forwarders.ServiceOf(Registrable(rh)) == null
                    && !released(rh, "/") // [feature:fraudpairs]
                    ) is { } reply)
            found.Add(new("replyto", false, Domain: Unicode(fromHost!), Target: Unicode(Ascii(DomainOf(reply))!)));
        // [/feature:phishreplyto]

        // 5. Erstmaliger Absender mit einem Link zum Anmelden, Passwort, Konto bestaetigen ... - außer der Link führt auf die
        // bekannte Seite genau dieses Absenders (amazon.de von amazon.de, auch über SimpleLogin): dort kann er nichts abgreifen
        var senderSite = (decoded?.Domain ?? fromHost) is { } sd ? Registrable(sd) : null;
        bool OwnSite(Link l) => senderSite != null && Registrable(l.Host) == senderSite && ctx.KnownDomains.Contains(senderSite);
        if (!ctx.KnownSender && from.Length > 0
            // [feature:phish23]
            && links.FirstOrDefault(l => (LoginLink(l.Text, ctx) || LoginLink(l.Host + l.Path, ctx)) && !OwnSite(l)) is { } login
            // [feature:phish23:else]
            // && links.FirstOrDefault(l => (LoginRx().IsMatch(l.Text) || LoginRx().IsMatch(l.Host + l.Path)) && !OwnSite(l)) is { } login
            // [/feature:phish23]
            && !ctx.WroteBefore())
            found.Add(new("newsender", false, Domain: (fwd?.Original ?? from).ToLowerInvariant(), Target: login.Host, Detail: fwd?.Service));

        // 6.-8. Was Betrugsmails sonst verraet, wenn Absender und Domain sauber sind (Volksbank-Imitat von einem gekaperten
        // Server in Indonesien): Seite im gemieteten Cloud-Speicher, eigene Adresse versteckt im Link, Drohung mit Frist.
        // Jedes fuer sich kommt auch bei echten Mails vor - erst zu zweit eine Warnung.
        if (!ctx.KnownSender && links.Count > 0)
        {
            if (links.FirstOrDefault(l => Hosted(l.Host, l.Path) && Registrable(l.Host) != fromReg) is { } hosted)
                found.Add(new("hosted", false, Shown: Short(hosted.Text), Target: hosted.Host));

            var mine = ctx.OwnAddresses.Concat(m.To.Mailboxes.Concat(m.Cc.Mailboxes).Select(x => x.Address))
                .Where(a => a.Contains('@')).Select(a => a.ToLowerInvariant()).ToHashSet();
            // Mit bestandenem DMARC stammt die Mail nachweislich von der Domain des Absenders: Dann ist die eigene Adresse im Link
            // der übliche Anmeldelink, den man gerade selbst angefordert hat (claude.ai, Slack …). Gekaperte Server haben kein DMARC
            if (auth.Dmarc != "pass")
                foreach (var l in links)
                    if (HiddenAddress(l.Href, mine) is { } address)
                    {
                        found.Add(new("myaddress", false, Domain: address, Target: l.Host));
                        break;
                    }

            // [feature:phish23]
            // Weiterleitungs- und Kurzlinkdienste verbergen das eigentliche Ziel - wie gemieteter Speicher nur ein schwaches Merkmal
            if (ctx.Extended && links.FirstOrDefault(l => Redirector(l.Host, l.Path) && Registrable(l.Host) != fromReg) is { } redirect)
                found.Add(new("redirect", false, Shown: Short(redirect.Text), Target: redirect.Host));
            if (Pressure(m, ctx.Extended)) found.Add(new("pressure", false));
            // [feature:phish23:else]
            // if (Pressure(m)) found.Add(new("pressure", false));
            // [/feature:phish23]
        }

        // [feature:phish23]
        if (ctx.Extended) Extended(m, ctx, found, auth, from, Ascii(decoded?.Domain) ?? fromHost, senderSite, name);
        // [/feature:phish23]

        return found;
    }

    // [feature:mailtoself]
    /// <summary>Alle Adressen in „An“ sind die des Absenders, und keine Adresse des Benutzers steht in „An“ oder „Cc“. Ohne Adresse
    /// in „An“ (undisclosed-recipients), bei Mails von einem selbst und bei Verteilern false.</summary>
    private static bool ToSelf(MimeMessage m, string from, Context ctx)
    {
        var to = m.To.Mailboxes.Select(x => x.Address).ToList();
        // Von gegen An mit der vollen Adresse: Ob „+“ dasselbe Postfach meint, ist bei fremden Anbietern nicht bekannt
        var sender = Same(from);
        if (sender.Length == 0 || to.Count == 0 || to.Any(a => Same(a) != sender)) return false;
        // Ältere Verteiler tragen weder List-Id noch List-Unsubscribe, aber Precedence oder List-Post
        if (m.Headers[HeaderId.Precedence]?.Trim().ToLowerInvariant() is "bulk" or "list" or "junk" || m.Headers.Contains(HeaderId.ListPost)) return false;
        // Der Absender steht auch in „An“: Mails von einer eigenen Adresse fallen damit ebenfalls heraus
        var own = ctx.OwnAddresses.Select(Plain).ToHashSet();
        return SpamSignals.NotToMe(m, ctx.OwnAddresses) && !to.Concat(m.Cc.Mailboxes.Select(x => x.Address)).Any(a => own.Contains(Plain(a)) || ctx.Mine(a));
    }
    // [/feature:mailtoself]

    // [feature:phish23]
    /// <param name="senderSite">Registrierbare Domain des Absenders (bei Alias-Diensten die des eigentlichen Absenders)</param>
    private static void Extended(MimeMessage m, Context ctx, List<Finding> found, AuthResult auth, string from, string? fromHost, string? senderSite, string name)
    {
        if (ctx.KnownSender || senderSite == null || fromHost == null || ctx.OwnAddresses.Contains(from.ToLowerInvariant())) return;
        var (visible, filler) = Visible(m);

        // 9. Behörde oder Marke im Absendernamen oder in der Grußformel am Ende („Das ELSTER-Team“), die Mail kommt aber von einer
        // fremden Domain. Ohne bestandenes DMARC allein Grund zur Warnung; mit DMARC nur ein Hinweis (Volksbank Mittelhessen
        // schreibt von vb-mittelhessen.de). Wer die Marke nur im Text erwähnt (Newsletter: „jetzt mit PayPal zahlen“), zählt nicht.
        // Bekannte Domains (Adressbuch, Gesendet) zählen nicht - außer kostenlosen Postfächern
        bool contact = ctx.KnownDomains.Contains(senderSite) && !SafeList.Freemail.Contains(senderSite) && !Brands.Contains(senderSite);
        bool strong = auth.Dmarc != "pass";
        var footer = visible.Length > 400 ? visible[^400..] : visible;
        Owner? named = null;
        if (!contact)
            foreach (var o in Owners)
            {
                if (o.Owns(fromHost)) continue;
                string? where = o.Rx.IsMatch(name) ? "name" : o.SignedRx.IsMatch(footer) ? "footer" : null;
                if (where == null) continue;
                found.Add(new("impersonate", strong, Domain: Unicode(fromHost), Like: o.Label, Detail: where));
                named = o;
                break;
            }

        // 10. Logo von der Seite einer Marke oder Behörde (download.elster.de), die Mail stammt aber von fremder Domain und
        // nennt die Marke. Newsletter mit Abmeldelink oder bestandenes DMARC: nur ein Hinweis
        if (!contact && named == null && m.HtmlBody is { } html)
            foreach (var img in ImageHosts(html))
            {
                if (Owners.FirstOrDefault(o => o.Owns(img) && !o.Owns(fromHost) && (o.Rx.IsMatch(name) || o.Rx.IsMatch(visible))) is not { } o) continue;
                found.Add(new("brandlogo", strong && !m.Headers.Contains(HeaderId.ListUnsubscribe), Domain: Unicode(fromHost), Like: o.Label, Target: img));
                break;
            }

        // 11. Geld oder Gewinn mit Frist, dafür sollen Bank- oder persönliche Daten eingegeben werden
        var text = visible.Length > 50_000 ? visible[..50_000] : visible;
        if (LureRx().IsMatch(text) && (DeadlineRx().IsMatch(text) || DeadlineExtRx().IsMatch(text)) && DataRx().IsMatch(text))
            found.Add(new("lure", false));

        // 12. Viele leere Absätze, dahinter weiterer Inhalt: Tarntext gegen Spamfilter, den man beim Lesen nicht sieht
        if (filler) found.Add(new("filler", false));
    }

    /// <summary>Behörde oder Marke: Name (zum Anzeigen), Muster für Absendername und Text, Domains, die dazugehören.</summary>
    private sealed class Owner(string label, string pattern, string[] domains, bool authority = false, string[]? contains = null)
    {
        public string Label { get; } = label;
        public Regex Rx { get; } = new(pattern, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));
        /// <summary>Am Ende als Absender genannt: „Das ELSTER-Team“, „Ihr Online-Finanzamt“, „PayPal-Kundenservice“, „© 2026 PayPal“.</summary>
        public Regex SignedRx { get; } = new(@"(?:\b(?:das|dein|ihr|euer|your|the)\s+(?:online-)?(?:" + pattern + @")|(?:" + pattern
            + @")[\s-]+(?:team|kundendienst|kundenservice|kundenteam|support|service)\b|©\s*(?:\d{4}\s*)?(?:" + pattern + "))",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));

        /// <summary>Steht die registrierbare Domain ausdrücklich in der Liste der Marke?</summary>
        public bool Lists(string registrable) => domains.Contains(registrable);

        /// <summary>Gehört der Host zur Marke oder Behörde (auch Subdomains, bei Behörden die Domains von Bund und Ländern)?</summary>
        public bool Owns(string host)
        {
            var reg = Registrable(host);
            if (domains.Contains(reg) || (authority && Government(host))) return true;
            return contains != null && contains.Any(c => reg.Contains(c, StringComparison.Ordinal));
        }
    }

    /// <summary>Domains von Bund, Ländern und Behörden (DE, AT, CH).</summary>
    private static bool Government(string host)
    {
        var reg = Registrable(host);
        return GovDomains.Contains(reg) || host.EndsWith(".bund.de", StringComparison.Ordinal) || reg.EndsWith(".gv.at", StringComparison.Ordinal)
            || reg == "admin.ch";
    }

    private static readonly HashSet<string> GovDomains =
    [
        "bund.de", "elster.de", "bzst.de", "zoll.de", "bundesfinanzministerium.de", "arbeitsagentur.de", "deutsche-rentenversicherung.de",
        "drv-bund.de", "familienkasse.de", "polizei.de", "bka.de", "bundespolizei.de", "bundesregierung.de", "bayern.de", "nrw.de",
        "niedersachsen.de", "hessen.de", "sachsen.de", "berlin.de", "hamburg.de", "bremen.de", "saarland.de", "brandenburg.de",
        "thueringen.de", "sachsen-anhalt.de", "mv-regierung.de", "rlp.de", "schleswig-holstein.de", "baden-wuerttemberg.de", "bwl.de",
        "service-bw.de", "admin.ch",
    ];

    /// <summary>Behörden und die oft nachgeahmten Marken aus <see cref="Brands"/>. Nur eindeutige Namen: „ING“, „Otto“ oder „Post“
    /// allein kommen in Namen zu oft vor. Kostenlose Postfächer (gmail.com, outlook.com, icloud.com) gehören nicht zur Marke - von dort
    /// kann jeder unter dem Namen „Google“ schreiben.</summary>
    private static readonly Owner[] Owners =
    [
        new("Finanzamt", @"\bfinanz(?:amt|ämter|aemter|verwaltung|behörde|behoerde)\w*|\bfinanzonline\b|\bsteuerverwaltung\b|\bbundeszentralamt für steuern\b|\bbzst\b", ["elster.de", "bzst.de"], true),
        new("ELSTER", @"(?-i:\bELSTER\b)(?!\s*(?:gmbh|ag\b|instromet|group))|\belster[- ](?:team|kundendienst|online|portal)", ["elster.de"], true),
        new("Zoll", @"\b(?:zoll|zollamt|zollverwaltung|generalzolldirektion)\b", ["zoll.de"], true),
        new("Polizei", @"\b(?:bundes|landes)?polizei\w*|\b(?:bundes|landes)kriminalamt\b", ["polizei.de", "bka.de"], true),
        new("Bundesagentur für Arbeit", @"\bbundesagentur für arbeit\b|\barbeitsagentur\b|\bjobcenter\b|\bfamilienkasse\b", ["arbeitsagentur.de"], true),
        new("Rentenversicherung", @"\brentenversicherung\b", ["deutsche-rentenversicherung.de", "drv-bund.de"], true),
        new("Bundesministerium", @"\bbundesministerium\b", [], true),
        new("Bundesamt", @"\bbundesamt\b", [], true),
        new("AOK", @"(?-i:\bAOK\b)", ["aok.de"]),
        new("Techniker Krankenkasse", @"\btechniker krankenkasse\b", ["tk.de"]),
        new("BARMER", @"\bbarmer\b", ["barmer.de"]),
        new("DAK-Gesundheit", @"\bdak[- ]gesundheit\b", ["dak.de"]),
        new("PayPal", @"\bpaypal\b", ["paypal.com", "paypal.de"]),
        new("Amazon", @"\bamazon\b", ["amazon.de", "amazon.com", "amazon.at", "amazon.co.uk", "amazon.fr", "amazon.it", "amazon.es", "aws.com", "amazonaws.com"]),
        new("Apple", @"\bapple\b|\bicloud\b", ["apple.com"]),
        new("Microsoft", @"\bmicrosoft\b|\boffice 365\b|\boutlook\b", ["microsoft.com", "office.com", "microsoftonline.com", "microsoft365.com", "office365.com"]),
        new("Google", @"\bgoogle\b|\bgmail\b", ["google.com", "google.de", "youtube.com"]),
        new("DHL", @"\bdhl\b|\bdeutsche post\b", ["dhl.de", "dhl.com", "deutschepost.de"]),
        new("DPD", @"(?-i:\bDPD\b)", ["dpd.de", "dpd.com"]),
        new("Hermes", @"\bhermes\b", ["hermesworld.com"]),
        new("UPS", @"(?-i:\bUPS\b)", ["ups.com"]),
        new("Österreichische Post", @"\bösterreichische post\b", ["post.at"]),
        new("Sparkasse", @"\w*sparkasse\b", ["sparkasse.de", "sparkasse.at"], contains: ["sparkasse"]),
        new("Volksbank", @"\bvolksbank\w*|\braiffeisen\w*", ["volksbank.de", "raiffeisen.at"], contains: ["volksbank", "raiffeisen"]),
        new("Commerzbank", @"\bcommerzbank\b", ["commerzbank.de"]),
        new("Deutsche Bank", @"\bdeutsche bank\b", ["deutsche-bank.de"]),
        new("Postbank", @"\bpostbank\b", ["postbank.de"]),
        new("DKB", @"(?-i:\bDKB\b)", ["dkb.de"]),
        new("comdirect", @"\bcomdirect\b", ["comdirect.de"]),
        new("Consorsbank", @"\bconsorsbank\b", ["consorsbank.de"]),
        new("N26", @"\bn26\b", ["n26.com"]),
        new("Erste Bank", @"\berste bank\b", ["erstebank.at"]),
        new("Bank Austria", @"\bbank austria\b", ["bankaustria.at"]),
        new("BAWAG", @"\bbawag\b", ["bawag.at"]),
        new("UBS", @"(?-i:\bUBS\b)", ["ubs.com"]),
        new("PostFinance", @"\bpostfinance\b", ["postfinance.ch"]),
        new("Telekom", @"\btelekom\b|\bt-online\b", ["telekom.de", "t-online.de"]),
        new("Vodafone", @"\bvodafone\b", ["vodafone.de"]),
        new("Swisscom", @"\bswisscom\b", ["swisscom.ch"]),
        new("GMX", @"(?-i:\bGMX\b)", ["gmx.de", "gmx.net"]),
        new("WEB.DE", @"\bweb\.de\b", ["web.de"]),
        new("Netflix", @"\bnetflix\b", ["netflix.com"]),
        new("Spotify", @"\bspotify\b", ["spotify.com"]),
        new("eBay", @"\bebay\b", ["ebay.de", "ebay.com"]),
        new("Facebook", @"\bfacebook\b|\binstagram\b|\bwhatsapp\b", ["facebook.com", "instagram.com", "whatsapp.com"]),
        new("LinkedIn", @"\blinkedin\b", ["linkedin.com"]),
        new("Dropbox", @"\bdropbox\b", ["dropbox.com"]),
        new("DocuSign", @"\bdocusign\b", ["docusign.com", "docusign.net"]),
        new("Adobe", @"\badobe\b", ["adobe.com"]),
        new("Booking.com", @"\bbooking\.com\b", ["booking.com"]),
        new("Airbnb", @"\bairbnb\b", ["airbnb.com"]),
        new("Zalando", @"\bzalando\b", ["zalando.de"]),
    ];

    /// <summary>Hosts der Bilder im HTML (Logos), höchstens 50.</summary>
    private static List<string> ImageHosts(string html)
    {
        var hosts = new List<string>();
        // Lässt sich der Aufbau in der Zeit nicht lesen, zeigt die Anzeige nur Text und damit auch keine Logos
        using var doc = MailHtml.Read(html);
        if (doc == null) return hosts;
        foreach (var img in doc.QuerySelectorAll("img[src]"))
            if (Target(img.GetAttribute("src")) is { } t && !hosts.Contains(t.Host) && hosts.Count < 50) hosts.Add(t.Host);
        return hosts;
    }

    /// <summary>Weiterleitungs- und Kurzlinkdienste: Das eigentliche Ziel sieht man erst nach dem Klick.</summary>
    private static readonly string[] Redirectors =
    [
        "share.google", "goo.gl", "bit.ly", "t.co", "tinyurl.com", "ow.ly", "is.gd", "v.gd", "rebrand.ly", "cutt.ly", "lnkd.in", "buff.ly",
        "t.ly", "shorturl.at", "rb.gy", "tiny.cc", "s.id", "bl.ink", "short.io", "shorte.st", "adf.ly", "qrco.de", "urlz.fr", "tny.im",
    ];

    private static bool Redirector(string host, string path)
    {
        // google.com/url?q=…, www.google.de/url?q=…
        if ((host.StartsWith("google.", StringComparison.Ordinal) || host.StartsWith("www.google.", StringComparison.Ordinal)) && path == "/url") return true;
        return Redirectors.Any(s => host == s || host.EndsWith("." + s, StringComparison.Ordinal));
    }

    private static bool LoginLink(string text, Context ctx) => LoginRx().IsMatch(text) || (ctx.Extended && LoginExtRx().IsMatch(text));

    /// <summary>Ab so vielen leeren Absätzen oder Zeilen in Folge gilt, was danach kommt, als versteckter Fülltext.</summary>
    internal const int FillerBlocks = 30;
    /// <summary>So viel sichtbarer Text (ohne Leerraum) muss hinter dem Leerblock stehen - sonst ist es nur Abstand am Ende.</summary>
    private const int FillerText = 200;

    /// <summary>Beginn eines versteckten Fülltexts: lange Folge leerer Absätze oder Zeilen, danach weiterer Inhalt.
    /// Gibt die Stelle zurück, an der der Leerblock beginnt (im HTML bzw. im Text), sonst null.</summary>
    internal static int? FillerStart(string body, bool html)
    {
        if (body.Length > 1_000_000) body = body[..1_000_000];
        if (!html)
        {
            foreach (Match x in BlankLinesRx().Matches(body))
                if (SpaceRx().Replace(body[(x.Index + x.Length)..], "").Length >= FillerText) return x.Index;
            return null;
        }
        int run = 0, start = -1, end = -1;
        foreach (Match x in EmptyBlockRx().Matches(body))
        {
            if (end < 0 || !IsBlank(body, end, x.Index))
            {
                if (run >= FillerBlocks && TextAfter(body, end)) return start;
                run = 0;
                start = x.Index;
            }
            run++;
            end = x.Index + x.Length;
        }
        return run >= FillerBlocks && TextAfter(body, end) ? start : null;

        static bool IsBlank(string s, int from, int to)
        {
            for (int i = from; i < to; i++) if (!char.IsWhiteSpace(s[i])) return false;
            return true;
        }
        static bool TextAfter(string s, int from) =>
            SpaceRx().Replace(WebUtility.HtmlDecode(TagRx().Replace(s[from..], " ")), "").Length >= FillerText;
    }

    /// <summary>Sichtbarer Text der Mail - bei verstecktem Fülltext nur der Teil davor - und ob es Fülltext gibt.</summary>
    internal static (string Text, bool Filler) Visible(MimeMessage m)
    {
        if (m.HtmlBody is not { } html)
        {
            var text = m.TextBody ?? "";
            var cut = FillerStart(text, false);
            return (SpaceRx().Replace(cut is int c ? text[..c] : text, " ").Trim(), cut != null);
        }
        var start = FillerStart(html, true);
        var shown = start is int s ? html[..s] : html;
        using var doc = MailHtml.Read(shown, of: html);
        var visible = doc == null ? MailHtml.CrudeText(shown) : doc.Body?.TextContent ?? "";
        return (SpaceRx().Replace(visible, " ").Trim(), start != null);
    }

    /// <summary>Hat die Mail versteckten Fülltext? (für den lernenden Filter)</summary>
    internal static bool HasFiller(MimeMessage m) =>
        m.HtmlBody is { } html ? FillerStart(html, true) != null : m.TextBody is { } text && FillerStart(text, false) != null;
    // [/feature:phish23]

    // ---------------- Authentication-Results ----------------

    /// <param name="DkimDomains">Domains (header.d) der bestandenen DKIM-Signaturen</param>
    internal sealed record AuthResult(string? Dmarc, string? Spf, bool DkimPass, string? Arc, List<string> DkimDomains);

    /// <summary>Ergebnis der obersten Authentication-Results-Zeile des eigenen Mailservers. Zeilen mit fremder Kennung
    /// (authserv-id) kann jeder Absender selbst hineinschreiben - sie zaehlen nicht.</summary>
    internal static AuthResult Auth(MimeMessage m, IEnumerable<string> ownHosts)
    {
        var trusted = ownHosts.Select(Ascii).OfType<string>().Select(Registrable).ToHashSet();
        // Dazu die oberste Empfangsstation mit Namen ("Received: from … by mx.google.com"); eine Station nur mit Adresse davor
        // (Gmail: "by 2002:…") wird übersprungen. Alles darunter kann der Absender selbst schreiben.
        foreach (var r in m.Headers.Where(h => h.Id == HeaderId.Received).Take(2))
            if (ByRx().Match(r.Value) is { Success: true } x && Ascii(x.Groups[1].Value) is { } by) { trusted.Add(Registrable(by)); break; }
        // Exchange Online schreibt keine Kennung
        bool microsoft = trusted.Any(t => t is "office365.com" or "outlook.com");

        foreach (var h in m.Headers.Where(h => h.Id == HeaderId.AuthenticationResults))
        {
            if (!AuthenticationResults.TryParse(h.RawValue, out var ar)) continue;
            var id = ar.AuthenticationServiceIdentifier;
            if (string.IsNullOrEmpty(id) ? !microsoft : Ascii(id) is not { } ascii || !trusted.Contains(Registrable(ascii))) continue;
            string? Result(string method) => ar.Results.FirstOrDefault(r => r.Method.Equals(method, StringComparison.OrdinalIgnoreCase))?.Result?.ToLowerInvariant();
            var dkim = ar.Results.Where(r => r.Method.Equals("dkim", StringComparison.OrdinalIgnoreCase) && r.Result.Equals("pass", StringComparison.OrdinalIgnoreCase)).ToList();
            var signers = dkim.SelectMany(r => r.Properties).Where(x => x.PropertyType.Equals("header", StringComparison.OrdinalIgnoreCase)
                    && x.Property.Equals("d", StringComparison.OrdinalIgnoreCase))
                .Select(x => Ascii(x.Value)).OfType<string>().Select(Registrable).Distinct().ToList();
            var own = new AuthResult(Result("dmarc"), Result("spf"), dkim.Count > 0, Result("arc"), signers);
            // Weitergeleitet und der eigene Mailserver prüft ARC nicht: die Kette selbst prüfen (ArcTrust)
            if (own.Dmarc == "fail" && own.Arc == null && m.Headers.Contains(HeaderId.ArcSeal) && ArcTrust.Of(m) is { } forwarded) return forwarded;
            return own;
        }
        return new AuthResult(null, null, false, null, []);
    }

    // ---------------- Links ----------------

    private sealed record Link(string Host, string Path, string Text, string Href);

    private static List<Link> Links(MimeMessage m)
    {
        var list = new List<Link>();
        if (m.HtmlBody is { } html)
        {
            using var doc = MailHtml.Read(html);
            // Lässt sich der Aufbau in der Zeit nicht lesen, werden die Ziele trotzdem geprüft, nur ohne ihren sichtbaren Text
            if (doc == null)
            {
                foreach (var href in MailHtml.CrudeLinks(html))
                    if (Target(href) is { } uri) list.Add(new Link(uri.Host, uri.AbsolutePath, "", href));
                return list;
            }
            // Klickbereiche einer Bildkarte (area) zählen wie Links; ihr sichtbarer Text ist das alt-Attribut
            foreach (var a in doc.QuerySelectorAll("a[href], area[href]"))
            {
                if (Target(a.GetAttribute("href")) is not { } uri) continue;
                var text = a.LocalName == "area" ? a.GetAttribute("alt") ?? "" : a.TextContent;
                list.Add(new Link(uri.Host, uri.AbsolutePath, SpaceRx().Replace(text, " ").Trim(), a.GetAttribute("href")!));
                if (list.Count >= 500) break;
            }
        }
        else if (m.TextBody is { } text)
            foreach (Match x in UrlRx().Matches(text))
                if (Target(x.Value) is { } uri) list.Add(new Link(uri.Host, uri.AbsolutePath, "", x.Value));
        return list;
    }

    /// <summary>Ziel eines Links mit Host in ASCII (Punycode), klein; nur http und https.</summary>
    private static (string Host, string AbsolutePath)? Target(string? href)
    {
        if (string.IsNullOrWhiteSpace(href) || !Uri.TryCreate(href.Trim(), UriKind.Absolute, out var uri)
            || uri.Scheme is not ("http" or "https")) return null;
        var host = uri.IdnHost.ToLowerInvariant().TrimEnd('.');
        return host.Length == 0 ? null : (host, uri.AbsolutePath);
    }

    /// <summary>Domain, die ein Linktext als Adresse zeigt ("www.sparkasse.de", "https://paypal.com/login"), sonst null.
    /// Ohne "http" oder "www." muss die Endung wie eine Top-Level-Domain aussehen - "bericht.pdf" ist keine Adresse.</summary>
    private static string? ShownHost(string text)
    {
        var x = ShownRx().Match(text);
        if (!x.Success) return null;
        var host = Ascii(x.Groups["host"].Value);
        if (host == null) return null;
        bool explicitAddress = x.Groups["scheme"].Success || host.StartsWith("www.");
        var tld = host[(host.LastIndexOf('.') + 1)..];
        if (!explicitAddress && tld.Length != 2 && !CommonTlds.Contains(tld)) return null;
        return host;
    }

    private static readonly HashSet<string> CommonTlds =
        ["com", "net", "org", "info", "biz", "online", "shop", "store", "app", "dev", "site", "xyz", "top", "club", "live", "cloud", "email", "bank", "gov", "edu"];

    private static string? Short(string text) => text.Length == 0 ? null : text.Length <= 40 ? text : text[..39] + "…";

    // ---------------- Cloud-Speicher, versteckte Adresse, Drohung ----------------

    /// <summary>Gemieteter Speicher oder Baukasten-Seiten, auf denen jeder ohne eigene Domain eine Seite ablegen kann.</summary>
    private static readonly string[] HostedSites =
    [
        "storage.googleapis.com", "firebasestorage.googleapis.com", "blob.core.windows.net", "web.core.windows.net", "r2.dev",
        "r2.cloudflarestorage.com", "pages.dev", "workers.dev", "web.app", "firebaseapp.com", "netlify.app", "vercel.app", "github.io",
        "gitlab.io", "glitch.me", "onrender.com", "herokuapp.com", "weebly.com", "wixsite.com", "webflow.io", "framer.app",
        "framer.website", "square.site", "godaddysites.com", "jimdosite.com", "canva.site", "carrd.co", "sites.google.com", "forms.gle",
        "ipfs.io", "dweb.link", "surge.sh", "replit.app", "000webhostapp.com", "backblazeb2.com", "digitaloceanspaces.com",
        "linodeobjects.com", "wasabisys.com", "ngrok.io", "ngrok-free.app", "trycloudflare.com",
    ];

    private static bool Hosted(string host, string path)
    {
        // Amazon S3: s3.eu-west-3.amazonaws.com, bucket.s3.amazonaws.com, s3-eu-west-1.amazonaws.com
        if (host.EndsWith(".amazonaws.com", StringComparison.Ordinal)
            && (host.StartsWith("s3.") || host.StartsWith("s3-") || host.Contains(".s3.") || host.Contains(".s3-"))) return true;
        if (host == "docs.google.com" && path.StartsWith("/forms/", StringComparison.Ordinal)) return true;
        return HostedSites.Any(s => host == s || host.EndsWith("." + s, StringComparison.Ordinal));
    }

    // [feature:fraudpairs]
    /// <summary>Gehört der angezeigte Host zu einer Marke oder Behörde, zu der die Absenderdomain nicht gehört?</summary>
    private static bool ForeignBrand(string shown, string sender)
    {
        if (Ascii(shown) is not { } host || Registrable(host) is var reg && reg == Registrable(sender)) return false;
        var owners = Owners.Where(o => o.Owns(host)).ToList();
        return (owners.Count > 0 || Brands.Contains(reg) || Government(host)) && !owners.Any(o => o.Owns(sender));
    }

    /// <summary>Gemietete Seite, Kurzlink oder Weiterleiter: Die Domain sagt nichts über den Inhaber der Seite.</summary>
    internal static bool Rented(string host, string path) =>
        Redirector(host, path) || // [feature:phish23]
        Hosted(host, path);
    // [/feature:fraudpairs]

    /// <summary>Eigene Adresse, die als Base64 im Link steckt (ref=ZGltZXNAZ214LmRl) - so sieht der Absender, wer klickt,
    /// und fuellt seine Anmeldeseite vor. Offen dastehende Adressen nicht: das tun auch Abmeldelinks jedes Newsletters.</summary>
    private static string? HiddenAddress(string href, IReadOnlySet<string> mine)
    {
        if (mine.Count == 0) return null;
        string url;
        try { url = Uri.UnescapeDataString(href); } catch (UriFormatException) { url = href; }
        int tried = 0;
        foreach (Match x in Base64Rx().Matches(url))
        {
            if (++tried > 30) break;
            var b = x.Value.TrimEnd('=').Replace('-', '+').Replace('_', '/');
            b += new string('=', (4 - b.Length % 4) % 4);
            byte[] bytes;
            try { bytes = Convert.FromBase64String(b); } catch (FormatException) { continue; }
            var text = Encoding.UTF8.GetString(bytes).ToLowerInvariant();
            if (mine.FirstOrDefault(text.Contains) is { } a) return a;
        }
        return null;
    }

    /// <summary>Droht mit Sperre oder Abschaltung und setzt dazu eine Frist - der Zeitdruck, mit dem Betrueger zum Klicken draengen.</summary>
    // [feature:phish23]
    private static bool Pressure(MimeMessage m, bool extended)
    // [feature:phish23:else]
    // private static bool Pressure(MimeMessage m)
    // [/feature:phish23]
    {
        var text = m.TextBody;
        if (string.IsNullOrWhiteSpace(text) && m.HtmlBody is { } html)
        {
            using var doc = MailHtml.Read(html);
            text = doc == null ? MailHtml.CrudeText(html) : doc.Body?.TextContent;
        }
        if (string.IsNullOrWhiteSpace(text)) return false;
        if (text.Length > 50_000) text = text[..50_000];
        text = SpaceRx().Replace(text, " ");
        // [feature:phish23]
        // Auch „bis zum 11. Dezember“, „Stichtag“
        if (extended) return ThreatRx().IsMatch(text) && (DeadlineRx().IsMatch(text) || DeadlineExtRx().IsMatch(text));
        // [/feature:phish23]
        return ThreatRx().IsMatch(text) && DeadlineRx().IsMatch(text);
    }

    // ---------------- Aehnliche Domains ----------------

    /// <summary>Bekannte Domain, der die (unbekannte) Domain des Hosts zum Verwechseln aehnlich sieht, sonst null.</summary>
    private static string? LooksLike(string host, IReadOnlySet<string> known)
    {
        var reg = Registrable(host);
        if (known.Contains(reg)) return null;
        // Bekannte Domain vorgeschoben: paypal.com.konto-pruefen.example
        foreach (var k in known)
            if (host.StartsWith(k + ".", StringComparison.Ordinal) || host.Contains("." + k + ".", StringComparison.Ordinal)) return k;
        var skeleton = Skeleton(Unicode(reg));
        foreach (var k in known)
            if (Skeleton(Unicode(k)) == skeleton || OneEdit(reg, k)) return k;
        return null;
    }

    /// <summary>Ein Zeichen Unterschied (ersetzt, eingefuegt, weggelassen, vertauscht) im Namen vor der Endung,
    /// bei gleicher Endung und Namen ab 6 Zeichen - kuerzere Namen gleichen einander zu oft zufaellig.
    /// Ein anderer erster Buchstabe zaehlt nur, wenn er dem Vorbild aehnlich sieht: Den Anfang liest man genau,
    /// pcloud.com ist ein eigener Dienst und keine Nachahmung von icloud.com.</summary>
    private static bool OneEdit(string a, string b)
    {
        int da = a.IndexOf('.'), db = b.IndexOf('.');
        if (da < 6 || db < 6 || a[da..] != b[db..]) return false;
        string x = a[..da], y = b[..db];
        if (x == y || Math.Abs(x.Length - y.Length) > 1) return false;
        int i = 0;
        while (i < Math.Min(x.Length, y.Length) && x[i] == y[i]) i++;
        if (x.Length == y.Length)
            return (x[(i + 1)..] == y[(i + 1)..] && (i > 0 || SimilarLetters(x[0], y[0])))
                || (i + 1 < x.Length && x[i] == y[i + 1] && x[i + 1] == y[i] && x[(i + 2)..] == y[(i + 2)..]);
        return x.Length > y.Length ? x[(i + 1)..] == y[i..] : x[i..] == y[(i + 1)..];
    }

    private static readonly string[] SimilarGroups = ["il1jt", "o0q", "ce", "uv", "nm", "gq", "bdh", "rn"];
    private static bool SimilarLetters(char a, char b) => SimilarGroups.Any(g => g.Contains(a) && g.Contains(b));

    /// <summary>Form zum Vergleichen: verwechselbare Zeichen auf ein lateinisches Vorbild gebracht, Akzente weg.</summary>
    private static string Skeleton(string s)
    {
        var sb = new StringBuilder(s.Length);
        foreach (var c in s.ToLowerInvariant().Normalize(NormalizationForm.FormKD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) == UnicodeCategory.NonSpacingMark) continue;
            sb.Append(Confusables.TryGetValue(c, out var r) ? r : c);
        }
        return sb.ToString().Replace("rn", "m").Replace("vv", "w");
    }

    private static readonly Dictionary<char, char> Confusables = new()
    {
        ['0'] = 'o', ['1'] = 'l', ['ı'] = 'i',
        // Kyrillisch
        ['а'] = 'a', ['в'] = 'b', ['е'] = 'e', ['ё'] = 'e', ['к'] = 'k', ['м'] = 'm', ['н'] = 'h', ['о'] = 'o', ['р'] = 'p',
        ['с'] = 'c', ['т'] = 't', ['у'] = 'y', ['х'] = 'x', ['і'] = 'i', ['ј'] = 'j', ['ѕ'] = 's', ['ԁ'] = 'd', ['ӏ'] = 'l',
        ['һ'] = 'h', ['ԛ'] = 'q', ['ԝ'] = 'w', ['ɡ'] = 'g',
        // Griechisch
        ['α'] = 'a', ['ο'] = 'o', ['ρ'] = 'p', ['ι'] = 'i', ['κ'] = 'k', ['ν'] = 'v', ['τ'] = 't', ['υ'] = 'u', ['χ'] = 'x',
        ['ε'] = 'e', ['η'] = 'n', ['β'] = 'b',
    };

    /// <summary>Lateinische und kyrillische oder griechische Buchstaben in einem Namen - so baut man bekannte Namen nach.</summary>
    private static bool MixedScripts(string host)
    {
        if (!host.Contains("xn--")) return false;
        foreach (var label in Unicode(host).Split('.'))
        {
            bool latin = false, other = false;
            foreach (var c in label)
            {
                if (c is >= 'a' and <= 'z') latin = true;
                else if (c is >= 'Ͱ' and <= 'Ͽ' or >= 'Ѐ' and <= 'ԯ') other = true;
            }
            if (latin && other) return true;
        }
        return false;
    }

    /// <summary>Oft nachgeahmte Absender - gelten auch ohne Eintrag im Adressbuch als bekannt.</summary>
    internal static readonly string[] Brands =
    [
        "paypal.com", "paypal.de", "amazon.de", "amazon.com", "amazon.at", "apple.com", "icloud.com", "microsoft.com", "office.com",
        "outlook.com", "live.com", "google.com", "gmail.com", "dhl.de", "dhl.com", "dpd.de", "hermesworld.com", "ups.com", "post.at",
        "deutschepost.de", "sparkasse.de", "volksbank.de", "commerzbank.de", "deutsche-bank.de", "postbank.de", "ing.de", "dkb.de",
        "comdirect.de", "consorsbank.de", "n26.com", "raiffeisen.at", "sparkasse.at", "erstebank.at", "bankaustria.at", "bawag.at",
        "ubs.com", "postfinance.ch", "telekom.de", "vodafone.de", "o2online.de", "a1.net", "magenta.at", "swisscom.ch", "gmx.de",
        "gmx.net", "web.de", "t-online.de", "netflix.com", "spotify.com", "ebay.de", "ebay.com", "facebook.com", "instagram.com",
        "whatsapp.com", "linkedin.com", "dropbox.com", "docusign.com", "docusign.net", "adobe.com", "elster.de", "bmf.gv.at",
        "oesterreich.gv.at", "bund.de", "arbeitsagentur.de", "booking.com", "airbnb.com", "zalando.de", "otto.de",
    ];

    // ---------------- Domains ----------------

    internal static string DomainOf(string address)
    {
        var at = address.LastIndexOf('@');
        return at < 0 ? "" : address[(at + 1)..];
    }

    /// <summary>Host in ASCII (Punycode), klein, ohne Punkt am Ende; null, wenn er sich nicht umwandeln laesst.</summary>
    internal static string? Ascii(string? host)
    {
        host = host?.Trim().TrimEnd('.');
        if (string.IsNullOrEmpty(host)) return null;
        try { return new IdnMapping().GetAscii(host).ToLowerInvariant(); }
        catch (ArgumentException) { return null; }
    }

    private static string Unicode(string host)
    {
        try { return new IdnMapping().GetUnicode(host); }
        catch (ArgumentException) { return host; }
    }

    /// <summary>Registrierbare Domain ohne die vollstaendige Public Suffix List: die letzten zwei Teile, bei Zweitebenen
    /// unter Laenderendungen ("co.uk", "gv.at", "com.au") drei. Fuer Warnungen genau genug.</summary>
    public static string Registrable(string host)
    {
        if (IPAddress.TryParse(host, out _)) return host;
        var labels = host.Split('.');
        if (labels.Length <= 2) return host;
        bool secondLevel = labels[^1].Length == 2 && SecondLevels.Contains(labels[^2]);
        return string.Join('.', labels[(secondLevel ? ^3 : ^2)..]);
    }

    private static readonly HashSet<string> SecondLevels = ["co", "com", "net", "org", "gov", "gv", "ac", "edu", "or", "ne", "go", "priv", "ltd", "plc", "me"];

    [GeneratedRegex(@"^(?<scheme>https?://)?(?<host>(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,})(?:[:/?#]\S*)?$", RegexOptions.IgnoreCase)]
    private static partial Regex ShownRx();

    [GeneratedRegex(@"\bby\s+([a-z0-9.-]+\.[a-z]{2,})", RegexOptions.IgnoreCase)]
    private static partial Regex ByRx();

    [GeneratedRegex(@"https?://[^\s<>""]+")]
    private static partial Regex UrlRx();

    [GeneratedRegex(@"\s+")]
    private static partial Regex SpaceRx();

    [GeneratedRegex(@"[A-Za-z0-9+/_-]{12,}={0,2}")]
    private static partial Regex Base64Rx();

    [GeneratedRegex(@"\b(sperr\w*|gesperrt\w*|deaktivier\w*|eingeschr(ä|ae)nkt\w*|einschr(ä|ae)nk\w*|stillgeleg\w*|inaktiv\w*|unwiderruflich gel(ö|oe)scht|blockier\w*|suspend\w*|deactivat\w*|restricted|locked|blocked|terminated|permanently (closed|deleted))", RegexOptions.IgnoreCase)]
    private static partial Regex ThreatRx();

    [GeneratedRegex(@"\b(frist\w*|sp(ä|ae)testens|innerhalb (von |der n(ä|ae)chsten )?(\d+|zwei|drei|vier|f(ü|ue)nf|sechs|sieben|vierzehn) (tag|tage|tagen|stunden|werktag|werktagen)\b|within (the next )?(\d+|two|three|five|seven) (hours|days)|deadline|no later than|\d+ ?(stunden|hours)\b)", RegexOptions.IgnoreCase)]
    private static partial Regex DeadlineRx();

    [GeneratedRegex(@"anmeld|einlogg|log-?in|log-?on|sign-?in|signon|passwor|kennwort|verifizier|verify|verification|best(ä|ae)tig|confirm|entsperr|unlock|reaktivier|webscr|konto|account|zahlung|zahlungsdaten|payment|kreditkart|bezahl|billing", RegexOptions.IgnoreCase)]
    private static partial Regex LoginRx();

    // [feature:phish23]
    /// <summary>Frist mit Datum („bis zum 11. Dezember“, „bis 11.12.“), Stichtag, „innerhalb von 3 Tagen“, Englisch „by December 11“.</summary>
    [GeneratedRegex(@"\bbis (?:zum |spätestens |spaetestens )?\d{1,2}\.\s?(?:\d{1,2}\.|januar|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember)|\bstichtag\w*|\b(?:by|until|before) (?:\d{1,2}(?:st|nd|rd|th)? )?(?:january|february|march|april|may|june|july|august|september|october|november|december)\b|\binnerhalb (?:von )?\d+ (?:tag|tagen|stunden|werktagen)\b", RegexOptions.IgnoreCase)]
    private static partial Regex DeadlineExtRx();

    /// <summary>Lockangebot: Geld oder Gewinn, das man bekommen soll.</summary>
    [GeneratedRegex(@"\b(?:rück|rueck)?erstattung\w*|\brückzahlung\w*|\bgutschrift\w*|\bguthaben\b|\bgewinn\b|\bgewonnen\b|\bprämie\w*|\bpraemie\w*|\bauszahlung\w*|\brefund\w*|\breimburse\w*|\bcashback\b|\bprize\b", RegexOptions.IgnoreCase)]
    private static partial Regex LureRx();

    /// <summary>Bitte um Bank- oder persönliche Daten.</summary>
    [GeneratedRegex(@"\bpers(?:ö|oe)nlichen? daten\b|\bbankverbindung\w*|\bbankdaten\b|\bkontodaten\b|\biban\b|\bkreditkarten(?:daten|nummer)\b|\b(?:daten|angaben|informationen)\s+(?:\w+\s+){0,4}?(?:aktualisier|best(?:ä|ae)tig|(?:ü|ue)berpr(?:ü|ue)f|verifizier)\w*|\b(?:aktualisieren|bestätigen|überprüfen) sie (?:bitte )?ihre (?:daten|angaben|informationen)\b|\b(?:update|verify|confirm) your (?:details|information|data|bank|payment)\b|\bbank (?:account )?details\b|\bpersonal (?:details|information|data)\b", RegexOptions.IgnoreCase)]
    private static partial Regex DataRx();

    /// <summary>Zusätzlich zu <see cref="LoginRx"/>: Links zum Aktualisieren von Daten oder zur Bankverbindung.</summary>
    [GeneratedRegex(@"aktualisier|bankverbindung|bankdaten|\biban\b|pers(?:ö|oe)nliche daten|update your|personal (?:details|information)", RegexOptions.IgnoreCase)]
    private static partial Regex LoginExtRx();

    /// <summary>Ein leerer Absatz oder Block (&lt;p&gt;&amp;nbsp;&lt;/p&gt;) oder ein Zeilenumbruch.</summary>
    [GeneratedRegex(@"<(p|div)\b[^>]*>(?:\s|&nbsp;|&#160;|&#xa0;|<br\s*/?>)*</\1\s*>|<br\s*/?>", RegexOptions.IgnoreCase)]
    private static partial Regex EmptyBlockRx();

    /// <summary>Mindestens 30 Leerzeilen in Folge (<see cref="FillerBlocks"/>).</summary>
    [GeneratedRegex(@"(?:\n[ \t\r ]*){30,}")]
    private static partial Regex BlankLinesRx();

    [GeneratedRegex(@"<[^>]*>")]
    private static partial Regex TagRx();
    // [/feature:phish23]
}
