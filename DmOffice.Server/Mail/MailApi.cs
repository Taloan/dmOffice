using System.Text.Json;
using DmOffice.Core;
using MailKit;
using MailKit.Net.Imap;
using MimeKit;

namespace DmOffice.Mail;

/// <summary>
/// Liste, Lesen und Suche aus der eigenen Datenbank; Aenderungen (Flags,
/// Verschieben, Loeschen, Senden) gehen sofort zum Server und werden hier
/// gleich nachgezogen, damit die Oberflaeche nicht auf den Sync wartet.
/// </summary>
public static class MailApi
{
    public record AttachmentDto(int Index, string Name, string Mime, long Size, bool Inline);

    public record MessageDto(string Account, uint Uid, string Folder, string Subject, Addr? From, List<Addr> To, List<Addr> Cc,
        List<Addr> Bcc, List<Addr> ReplyTo, DateTimeOffset Date, string Html, bool HasRemoteImages, string Text,
        List<AttachmentDto> Attachments, string? MessageId, string? InReplyTo, List<string> References,
        bool Seen, bool Flagged, double? Spam, bool Cached, bool ImagesAllowed, bool ImagesTrusted, Unsubscribe.Info? Unsubscribe = null,
        bool Junk = false, List<PhishCheck.Finding>? Phish = null,
        /** Kopfzeile List-Id (Newsletter, Mailinglisten) - fuer "Regel erstellen" */
        string? ListId = null,
        /** An diesen Catchall-Alias gegangen (CatchallAliases) - und ob die Antwort sie als Absender nehmen darf */
        string? Alias = null, bool AliasReply = false, string? AliasState = null,
        /** OpenPGP: "mime"/"inline" (signiert), "key" (Schlüssel dabei) - dann holt die Oberfläche /signature */
        string? Pgp = null,
        /** Nur Text, kein HTML-Teil (Kennung mailplain): die Oberfläche zeigt ihn mit eigener Schrift und Zeilenlänge */
        bool Plain = false,
        /** Mail war verschlüsselt (Kennung pgpdecrypt): "ok" (entschlüsselt), "nokey" (kein passender Schlüssel), "error" */
        string? Encrypted = null)
    {
        /** Tracker-Schutz (Kennung mailtrackers): entfernte Zählpixel und bereinigte Links; null, wenn aus */
        public TrackerInfo? Trackers { get; init; }
        /** Der Aufbau war zu umfangreich (Zeitgrenze in MailHtml): Html enthält nur den Text; die Oberfläche weist darauf hin */
        public bool TextOnly { get; init; }
        /** Helpdesk hat sie in den Kein-Ticket-Ordner gelegt (Kennung hdnoticket): Grund als Code; sonst null */
        // [feature:catchalldomains]
        /** Antworten von (Catchall-Domain): Mailkonto, aus dem die Antwort geht, wenn nicht vom Alias; sonst null */
        public string? ReplyAccount { get; init; }
        // [/feature:catchalldomains]
        /** Merkmale der Mail sind schon gemeldet (gemeinsame Liste aller Installationen); null ohne Teilnahme oder Befund */
        public FraudShare.Told? Fraud { get; init; } // [feature:fraudshare]
        /** Eigener Meldestand und ob es einen Hinweis gibt (Klappe „Melden“); null ohne Teilnahme */
        public FraudShareApi.Stand? Report { get; init; } // [feature:fraudshare]
        /** Kasten „andere dmOffice-Benutzer“; null ohne Teilnahme oder Befund */
        public FraudShare.Box? FraudBox { get; init; } // [feature:fraudbox]
        /** Entwurf: Dateien, die als Freigabelink gehen sollen; sonst null */
        public MailDraftParts.Links? DraftLinks { get; init; }
        /** Karten über dem Text; null bei Junk oder gescheiterter Auswertung (dann fragt die Oberfläche /smart und /invite) */
        public MailCards? Cards { get; init; }
    }

    public record SmartCardItem(string Kind, string Title, DateTime Start, DateTime? End, bool AllDay, string? Location, string? Details, bool InCalendar);
    public record MailCards(List<SmartCardItem> Smart, InviteDto? Invite);

    public record TrackerInfo(int Pixels, int Links);

    public record UidsBody(string Folder, List<uint> Uids);
    public record DiscardBody(uint? DraftUid, string? DraftId); // [feature:maildiscard]
    public record TrustBody(string Token, string Scope);
    public record AiReplyBody(string Folder, uint Uid, string? Mode, string? Hint); // [feature:mailaireply]
    public record FlagsBody(string Folder, List<uint> Uids, bool? Seen, bool? Flagged);
    public record MoveBody(string Folder, List<uint> Uids, string Target);
    /// <summary>Rückgängig: Mails aus Folder (wo sie jetzt liegen) zurück nach Target, gefunden über ihre Message-ID.</summary>
    // [feature:fraudshare]
    /// <param name="Reported">Davon die Mails, deren Einstufung der Klick geändert hat (uids aus der Antwort): nur ihre wird zurückgenommen</param>
    /// <param name="Spam">„Als vertrauenswürdig einstufen“ ohne Verschieben: Bewertung vor dem Klick, null: keine</param>
    public record MoveBackBody(string Folder, string Target, List<string> MessageIds, List<string>? Reported = null, double? Spam = null);
    // [feature:fraudshare:else]
    // public record MoveBackBody(string Folder, string Target, List<string> MessageIds);
    // [/feature:fraudshare]
    /// <param name="TargetAccount">Zielpostfach; null: dasselbe</param>
    /// <param name="Copy">kopieren statt verschieben (Ziehen mit Strg)</param>
    public record TransferBody(string Folder, List<uint> Uids, string? TargetAccount, string Target, bool Copy);
    public record FolderBody(string Path, string? NewName);
    public record ReclassifyBody(string Folder, List<uint>? Uids);
    public record SnoozeBody(string Folder, List<uint> Uids, DateTime Until);
    public record ToNotiziBody(string Folder, uint Uid, bool Attachments = true);
    public record FollowUpBody(string Folder, List<uint> Uids, string? Due, bool Done = false);
    public record UidBody(string Folder, uint Uid);
    public record FocusBody(string Folder, List<uint> Uids, bool Focused, bool Always = false);
    public record CleanupBody(string Special, int Days);
    public record QueueTimeBody(string? SendAt);
    public record InviteBody(string Folder, uint Uid, string Response, bool Send = true);
    public record CategoryBody(string Folder, List<uint> Uids, string Key, bool On);

    /// <summary>Dateiname eines Anhangs für die Ablage: nur der letzte Teil (der Absender wählt den Namen), ohne Steuerzeichen,
    /// nicht „.“ oder „..“, höchstens 200 Zeichen (Endung bleibt); sonst „anhang-N“.</summary>
    internal static string SaveName(string? raw, int index)
    {
        var n = (raw ?? "").Replace('\\', '/');
        n = n[(n.LastIndexOf('/') + 1)..];
        n = new string(n.Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (n.Trim('.').Length == 0) return $"anhang-{index}";
        if (n.Length > 200)
        {
            var ext = Path.GetExtension(n);
            n = ext.Length is > 0 and <= 20 ? n[..(200 - ext.Length)] + ext : n[..200];
        }
        return n;
    }

    public static void Map(WebApplication app)
    {
        var api = app.MapGroup("/api/mail").RequireAuthorization();
        FraudShareApi.Map(api); // [feature:fraudshare]

        // Konten des Mailbereichs (Web und App): deaktivierte fehlen (Kennung mailaccountoff), mit all=true kommen sie gekennzeichnet mit
        // (Regeln in den Einstellungen)
        api.MapGet("/accounts", (HttpContext http, bool? all) =>
        {
            var s = http.Space().Settings;
            return (all == true ? s.MailAccounts : s.ActiveMailAccounts()).Select(a => new { a.Id, a.Name, a.Email, a.DisplayName, a.Signature, a.Language, a.TrashDays, a.JunkDays, a.Storage, a.InUnified, isDefault = s.IsDefault(a),
                // [feature:mailaccountoff]
                disabled = a.Off,
                // [/feature:mailaccountoff]
            });
        });

        api.MapGet("/status", (HttpContext http, MailSync sync) =>
        {
            var space = http.Space();
            return new
            {
                version = sync.Version(space.User.Id),
                outbox = MailQueue.Count(space.Db),
                // [feature:fraudshare]
                fraud = FraudShare.Shared?.On(space) == true,
                // Zählt mit jeder Änderung des Bestands: vorgeladene Mails tragen sonst noch den alten Hinweis
                fraudSeq = FraudShare.Shared?.On(space) == true ? FraudShare.Shared.Seq() : 0,
                // [/feature:fraudshare]
                accounts = space.Settings.ActiveMailAccounts().ToDictionary(a => a.Id, a =>
                {
                    var s = sync.StateOf(space.User.Id, a.Id);
                    var inbox = MailStore.Folders(space.Db, a.Id).FirstOrDefault(f => f.Special == "inbox");
                    var unread = inbox?.Unread ?? 0;
                    return new { s.Running, s.Phase, s.LastFull, s.LastQuick, s.Error, s.PendingBodies, unread,
                        // [feature:mailpush]
                        // Meldet der Mailserver Neues gerade selbst (IDLE)?
                        push = sync.PushLive?.Invoke(space.User.Id, a.Id) == true,
                        // [/feature:mailpush]
                    };
                })
            };
        });

        api.MapPost("/sync", (HttpContext http, MailSync sync) =>
        {
            var space = http.Space();
            foreach (var a in space.Settings.ActiveMailAccounts()) sync.Kick(space.User.Id, a.Id);
            return Results.Ok();
        });

        api.MapGet("/{acc}/folders", (string acc, HttpContext http) =>
        {
            var space = http.Space();
            var db = space.Db;
            var helpdeskFolders = new HashSet<string>();
            // Gesamtzahl wie die Liste: bei abgeglichenen Ordnern der lokale Bestand. Die Zahl vom letzten
            // Abgleich blieb sonst nach Verschieben/Loeschen stehen ("1" an einem leeren Ordner).
            var local = MailStore.LocalCounts(db, acc);
            var list = MailStore.Folders(db, acc).Select(f => new { f.Path, f.Name, f.Delimiter, f.Special, f.Selectable, Unread = f.Special == "inbox" && helpdeskFolders.Contains(f.Path) ? 0 : f.Unread,
                Total = f.Synced != null ? local.GetValueOrDefault(f.Path) : f.Total, f.Synced }).ToList();
            if (list.Count == 0) return list;
            // "Markiert": alle gekennzeichneten Mails aus allen Ordnern
            var (total, unread) = MailStore.FlaggedCounts(db, acc);
            list.Add(new { Path = MailStore.FlaggedFolder, Name = "Markiert", Delimiter = "/", Special = (string?)"flagged", Selectable = true, Unread = unread, Total = total, Synced = (string?)null });
            return list;
        });

        api.MapGet("/{acc}/messages", (string acc, string folder, int? page, int? size, string? filter, string? sort, bool? threads, HttpContext http) =>
        {
            int n = Math.Clamp(size ?? 100, 1, 500), p = Math.Max(0, page ?? 0);
            var space = http.Space();
            // Alle Posteingaenge (App und Web): die Posteingaenge aller Konten zusammen, ohne Relevant/Sonstige -
            // die Konten koennen das unterschiedlich eingestellt haben
            if (folder == MailStore.UnifiedFolder)
            {
                var unified = MailStore.UnifiedAccounts(space.Settings);
                var inboxes = unified.SelectMany(a => MailStore.Folders(space.Db, a.Id).Where(f => f.Special == "inbox").Select(f => (a.Id, f.Path))).ToList();
                var (ut, uu, ui) = MailStore.Unified(space.Db, inboxes, p, n, filter is "focused" or "other" ? null : filter, sort);
                return Results.Ok(new { total = ut, unread = uu, page = p, size = n, items = CatchallAliases.Tag(space.Db, ui) });
            }
            // [feature:catchalldomains]
            // Catchall-Aliase bei „Auch im Posteingang“: Ansicht über mail_alias_hit, die Mails liegen im Posteingang
            if (CatchallAliases.View(space.Db, folder) is { } view)
            {
                // [feature:mailthreads]
                if (threads == true && Features.On(Features.MailThreads) && sort is null or "" or "newest" or "oldest"
                    && view.Accounts?.SingleOrDefault() is { } viewAccount && !space.Settings.OffMailAccountIds().Contains(viewAccount))
                {
                    var (count, aliasItems) = MailStore.Threads(space.Db, viewAccount, folder, p, n, filter is "focused" or "other" ? null : filter, sort);
                    return Results.Ok(new { total = count, page = p, size = n, items = CatchallAliases.Tag(space.Db, aliasItems) });
                }
                // [/feature:mailthreads]
                var (ct, _, ci) = MailStore.Query(space.Db, view, p, n, filter, sort, space.Settings.OffMailAccountIds());
                return Results.Ok(new { total = ct, page = p, size = n, items = CatchallAliases.Tag(space.Db, ci) });
            }
            // [/feature:catchalldomains]
            // Suchordner und Kategorie-Ordner: ueber alle Konten
            if (MailStore.Virtual(space.Settings, folder) is { } criteria)
            {
                var (vt, _, vi) = MailStore.Query(space.Db, criteria, p, n, filter, sort, space.Settings.OffMailAccountIds());
                return Results.Ok(new { total = vt, page = p, size = n, items = CatchallAliases.Tag(space.Db, vi) });
            }
            // Prio-Posteingang: noch nicht Eingeordnetes erst einordnen
            if (filter is "focused" or "other") Focus.Backfill(space, acc, folder);
            // [feature:mailthreads]
            // Als Unterhaltungen: nur in echten Ordnern und nach Datum geordnet (sonst die gewohnte Liste)
            var threaded = threads == true && Features.On(Features.MailThreads) && folder != MailStore.FlaggedFolder && sort is null or "" or "newest" or "oldest";
            var (total, items) = threaded ? MailStore.Threads(space.Db, acc, folder, p, n, filter, sort) : MailStore.List(space.Db, acc, folder, p, n, filter, sort);
            // [feature:mailthreads:else]
            // var (total, items) = MailStore.List(space.Db, acc, folder, p, n, filter, sort);
            // [/feature:mailthreads]
            return Results.Ok(new { total, page = p, size = n, items = CatchallAliases.Tag(space.Db, items) });
        });

        // [feature:mailthreads]
        // Alle Mails einer Unterhaltung (Lesebereich „Als Unterhaltungen“), auch eigene Antworten aus „Gesendet“
        api.MapGet("/{acc}/conversation", (string acc, string key, string? folder, HttpContext http) =>
        {
            if (!Features.On(Features.MailThreads)) return Results.NotFound();
            var space = http.Space();
            space.Account(acc);
            // [feature:catchalldomains]
            if (folder?.StartsWith(CatchallAliases.ViewPrefix, StringComparison.Ordinal) == true
                && CatchallAliases.View(space.Db, folder)?.Accounts?.Contains(acc) != true) return Results.NotFound();
            // [/feature:catchalldomains]
            return Results.Ok(CatchallAliases.Tag(space.Db, MailStore.Conversation(space.Db, acc, key, folder)));
        });
        // [/feature:mailthreads]

        // [feature:mailaireply]
        // „Antwort mit KI“: nur sichtbar, wenn eine KI eingerichtet und für den Benutzer freigegeben ist
        api.MapGet("/ai", (HttpContext http, ServerConfig config, UserStore users) =>
            new { available = Features.On(Features.MailAiReply) && DmOffice.Chat.PukkiAi.Allowed(config, users.ById(http.Space().User.Id)) });

        // Antwortentwurf mit Zweck - kommt als bearbeitbarer Text ins Schreibfenster, gesendet wird nie von hier
        api.MapPost("/{acc}/ai-reply", async (string acc, AiReplyBody b, HttpContext http, ServerConfig config, UserStore users, ImapPool pool,
            ILoggerFactory logs, CancellationToken ct) =>
        {
            if (!Features.On(Features.MailAiReply)) return Results.NotFound();
            var space = http.Space();
            var account = space.Account(acc);
            if (!DmOffice.Chat.PukkiAi.Allowed(config, users.ById(space.User.Id)))
                return Results.BadRequest(new { error = "Die KI ist nicht eingerichtet oder für dich nicht freigegeben." });
            if (Junk(space, acc, b.Folder, b.Uid)) return JunkLocked(); // [feature:junklock]
            var message = await Load(space, account, b.Folder, b.Uid, pool, ct);
            var (reply, error) = await MailAiReply.Draft(message, b.Mode ?? "", b.Hint, account.DisplayName,
                (system, prompt) => DmOffice.Chat.PukkiAi.Write(config, system, prompt, logs.CreateLogger("MailAi"), ct, 1500, search: false));
            return error != null ? Results.BadRequest(new { error }) : Results.Ok(new { reply });
        });
        // [/feature:mailaireply]

        // Zaehler fuer Suchordner und Kategorien im Ordnerbereich
        api.MapGet("/virtual-counts", (HttpContext http, CancellationToken ct) =>
            VirtualCounts.Get(http.Space(), ct));

        // Vorschau beim Einrichten eines Suchordners
        api.MapPost("/query", (MailCriteria body, HttpContext http) =>
        {
            var space = http.Space();
            var (t, u, items) = MailStore.Query(space.Db, body, 0, 20, hidden: space.Settings.OffMailAccountIds());
            return new { total = t, unread = u, items };
        });

        api.MapGet("/search", (string q, string? acc, string? folder, bool? deleted, bool? relevance, HttpContext http) =>
            MailStore.Search(http.Space().Db, q, acc, folder, 300, deleted ?? true, relevance ?? false, http.Space().Settings.OffMailAccountIds()));

        // „Ähnliche Mails“ zu einer Mail, über alle Konten
        api.MapGet("/similar", (string acc, string folder, uint uid, bool? deleted, HttpContext http) =>
            Features.On(Features.SimilarMail) ? Results.Ok(SimilarMail.Find(http.Space().Db, acc, folder, uid, deleted ?? true)
                .Where(m => !http.Space().Settings.OffMailAccountIds().Contains(m.Account))) : Results.NotFound());

        // Speichermodus "Schlank": den Text der Mails, deren Inhalt hier nicht liegt, beim Anbieter durchsuchen
        // (IMAP SEARCH). Die Oberflaeche zeigt zuerst die eigenen Treffer und haengt diese danach an.
        api.MapGet("/search/remote", async (string q, string? acc, string? folder, bool? deleted, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            var space = http.Space();
            if (MailStore.ImapQuery(q) is not { } query) return Results.Ok(Array.Empty<MailRow>());
            var accounts = space.Settings.ActiveMailAccounts()
                .Where(a => a.Slim && !string.IsNullOrEmpty(a.ImapHost) && (string.IsNullOrEmpty(acc) || a.Id == acc)).ToList();
            var until = DateTime.UtcNow + RemoteSearchBudget;
            var found = await Task.WhenAll(accounts.Select(a => SearchRemote(space, a, string.IsNullOrEmpty(folder) ? null : folder,
                deleted ?? true, query, until, pool, ct)));
            return Results.Ok(found.SelectMany(x => x).OrderByDescending(m => m.Date).Take(300));
        });

        api.MapGet("/{acc}/message", async (string acc, string folder, uint uid, bool? images, bool? markSeen,
            HttpContext http, ImapPool pool, MailOutbox outbox, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            var row = MailStore.Row(space.Db, acc, folder, uid) ?? throw new KeyNotFoundException("Mail nicht gefunden.");
            var message = await LoadOpen(space, account, folder, uid, pool, ct);
            if (account.Slim) MailStore.Opened(space.Db, acc, folder, uid);
            // Sichere Absender: Bilder ohne Nachfrage
            var from = message.From.Mailboxes.FirstOrDefault()?.Address?.ToLowerInvariant() ?? "";
            var trusted = from.Length > 0 && space.Settings.TrustedImageSenders.Any(t =>
                t.StartsWith('@') ? from.EndsWith(t, StringComparison.OrdinalIgnoreCase) : from.Equals(t, StringComparison.OrdinalIgnoreCase));
            // Junk (Ordner oder Spamwert ueber der Grenze): alles gesperrt, auch fuer sichere Absender - nur von Hand freigeben
            var special = MailStore.Folder(space.Db, acc, folder)?.Special;
            var junk = special == "junk" || row.Spam >= space.Settings.Spam.SpamCutoff;
            if (trusted && !junk) images = true;
            if (markSeen == true && !row.Seen) SetFlags(space, account, outbox, folder, new() { uid }, seen: true, flagged: null);
            // Phishing-Merkmale (Warnbalken), nicht fuer eigene Mails
            var phish = special is "sent" or "drafts" ? null : PhishCheck.Check(space, account, message);
            // Virenfund beim Eingang: zuerst und deutlich
            if (MailVirus.Of(space.Db, MailVirus.KeyOf(message, acc, folder, uid)) is { } virus)
                (phish ??= []).Insert(0, new PhishCheck.Finding("virus", true, Detail: virus));
            // [feature:phishtrust]
            if (Features.On(Features.PhishTrust)) phish = PhishDismissed.Apply(space.Db, MailVirus.KeyOf(message, acc, folder, uid), phish);
            // [/feature:phishtrust]
            var aliases = CatchallAliases.Load(space.Db);
            var alias = CatchallAliases.ActiveFor(aliases, acc) ? CatchallAliases.Of(aliases, message, acc, account.Email) : null;
            if (alias != null && message.MessageId is { } mid)
                CatchallAliases.Hit(space.Db, aliases, alias, mid, message.From.Mailboxes.FirstOrDefault()?.Address,
                    message.From.Mailboxes.FirstOrDefault()?.Name, message.Date, account.Email);
            var detail = Detail(acc, folder, uid, message, images == true, row with { Seen = row.Seen || markSeen == true }, trusted && !junk, junk, db: space.Db)
                with { Phish = phish, Alias = alias, AliasReply = alias != null && CatchallAliases.CanSendAs(space.Db, account, alias),
                    AliasState = alias != null ? CatchallAliases.StateOf(space.Db, alias) : null };
            // [feature:fraudshare]
            if (special is not ("sent" or "drafts") && FraudShare.Shared is { } fraud && fraud.On(space))
                detail = detail with { Fraud = fraud.TellOf(space, account, message), Report = FraudShareApi.StandOf(space, fraud, account, folder, uid, message)
                    , FraudBox = fraud.BoxOf(space, account, message) // [feature:fraudbox]
                };
            // [/feature:fraudshare]
            // [feature:catchalldomains]
            // Antworten von: Alias (auch nicht angelegt) oder das bei der Domain eingestellte Mailkonto
            if (alias != null && Features.On(Features.CatchallDomains) && CatchallAliases.ReplySender(space.Db, account, alias) is { } reply)
                detail = detail with { AliasReply = reply.From != null, ReplyAccount = reply.From == null && reply.Account != acc ? reply.Account : null };
            // [/feature:catchalldomains]
            // Karten über dem Text (Lieferung, Einladung) gleich mitliefern: Kämen sie einzeln nach, rutschte die Mail nach unten
            if (!junk) detail = detail with { Cards = CardsOf(space, message) };
            // Entwurf: angehängte Mails und gewählte Freigabelinks gehören dazu, sonst fehlten sie beim Weiterschreiben
            if (special == "drafts")
                detail = detail with { DraftLinks = MailDraftParts.LinksOf(space.Db, message.MessageId),
                    Attachments = [.. detail.Attachments, .. MailCompose.MailParts(message).Select((p, i) =>
                        new AttachmentDto(MailCompose.MailPartBase + i, MailCompose.MailPartName(p), "message/rfc822", MailCompose.Decode(p).LongLength, false))] };
            return Results.Ok(detail);
        });

        api.MapGet("/{acc}/part", async (string acc, string folder, uint uid, int index, bool? download,
            HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            var space = http.Space();
            if (Junk(space, acc, folder, uid)) return JunkLocked(); // [feature:junklock]
            var message = await LoadOpen(space, space.Account(acc), folder, uid, pool, ct);
            var parts = MailCompose.Parts(message);
            var mails = MailCompose.MailParts(message);
            var mail = index - MailCompose.MailPartBase;
            if (index < 0 || (index >= parts.Count && (mail < 0 || mail >= mails.Count))) return Results.NotFound();
            if (MailVirus.Of(space.Db, MailVirus.KeyOf(message, acc, folder, uid)) is { } virus)
                return Results.Json(new { error = $"Diese Mail enthält Schadsoftware ({virus}) – ihre Anhänge sind gesperrt." }, statusCode: 403);
            if (index >= parts.Count) return Results.File(MailCompose.Decode(mails[mail]), "application/octet-stream", MailCompose.MailPartName(mails[mail]));
            var part = parts[index];
            var name = part.FileName ?? part.ContentType.Name ?? $"anhang-{index}";
            var mime = ViewableMime(part.ContentType.MimeType, name);
            // Zum Ansehen in dmOffice nur harmlose Arten inline (Positivliste): Rasterbilder, PDF, Audio, Video - SVG, HTML und
            // alles andere als Download, damit kein Skript aus einer Mail unter dieser Adresse laeuft. nosniff gegen MIME-Raten.
            bool inline = download != true && mime != null;
            http.Response.Headers.XContentTypeOptions = "nosniff";
            // PDF ohne sandbox: sonst blockiert der Browser seinen eigenen PDF-Betrachter (wie bei den Dateien)
            if (inline && mime != "application/pdf") http.Response.Headers.ContentSecurityPolicy = "sandbox; default-src 'none'; media-src 'self'";
            // Angezeigt mit Dateinamen: „In neuem Tab öffnen“ und Speichern aus dem Browser behalten den Namen des Anhangs
            if (inline) DmOffice.Dav.FilesApi.InlineName(http, name);
            return Results.File(MailCompose.Decode(part), inline ? mime! : "application/octet-stream", inline ? null : name, enableRangeProcessing: true);
        });

        // Anhang im Office-Server ansehen (Word, Excel, PowerPoint ...): als Kopie in den Systemordner der Dateiablage
        // („sys-dmoffice-mail“, je Mail und Anhang ein Unterordner, nach drei Tagen wieder weg), dann wie eine Datei oeffnen
        api.MapPost("/{acc}/part/office", async (string acc, PartBody body, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            var space = http.Space();
            if (Junk(space, acc, body.Folder, body.Uid)) return JunkLocked(); // [feature:junklock]
            var message = await LoadOpen(space, space.Account(acc), body.Folder, body.Uid, pool, ct);
            var parts = MailCompose.Parts(message);
            if (body.Index < 0 || body.Index >= parts.Count) return Results.NotFound();
            // Wie Ansehen und Speichern: Anhänge einer Mail mit Schadsoftware bleiben gesperrt
            if (MailVirus.Of(space.Db, MailVirus.KeyOf(message, acc, body.Folder, body.Uid)) is { } virus)
                return Results.Json(new { error = $"Diese Mail enthält Schadsoftware ({virus}) – ihre Anhänge sind gesperrt." }, statusCode: 403);
            var part = parts[body.Index];
            var name = string.Concat((part.FileName ?? part.ContentType.Name ?? $"anhang-{body.Index}").Split(Path.GetInvalidFileNameChars())).Trim();
            if (name.Length == 0) name = $"anhang-{body.Index}";
            return Results.Ok(new { path = MailAttachmentCopy.Store(space.Db, $"{acc}|{body.Folder}|{body.Uid}|{body.Index}|{message.MessageId}", name, MailCompose.Decode(part)) });
        });

        // Anhang in die eigene Ablage speichern (Kennung attsave): in den gewählten Ordner, bei gleichem Namen mit Nummer
        api.MapPost("/{acc}/part/save", async (string acc, PartSaveBody body, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            var space = http.Space();
            if (!Features.On(Features.AttachSave)) return Results.NotFound();
            if (Junk(space, acc, body.Folder, body.Uid)) return JunkLocked(); // [feature:junklock]
            var message = await LoadOpen(space, space.Account(acc), body.Folder, body.Uid, pool, ct);
            if (MailVirus.Of(space.Db, MailVirus.KeyOf(message, acc, body.Folder, body.Uid)) is { } virus)
                return Results.Json(new { error = $"Diese Mail enthält Schadsoftware ({virus}) – ihre Anhänge sind gesperrt." }, statusCode: 403);
            var parts = MailCompose.Parts(message);
            if (body.Index < 0 || body.Index >= parts.Count) return Results.NotFound();
            var part = parts[body.Index];
            var name = SaveName(part.FileName ?? part.ContentType.Name, body.Index);
            var dir = DmOffice.Dav.FileStore.Normalize(body.Dir ?? "");
            DmOffice.Emergency.EmergencyApi.NoMoveIntoShared(http, space, null, dir + "/*");
            DmOffice.Dav.FileStore.EnsureDir(space.Db, dir);
            using var data = new MemoryStream(MailCompose.Decode(part));
            var path = await DmOffice.Dav.FileStore.PutNewAsync(space.Db, DmOffice.Dav.FileStore.Normalize((dir.Length > 0 ? dir + "/" : "") + name), data, part.ContentType.MimeType, ct);
            return Results.Ok(new { path, dir });
        });

        // [feature:attpreview]
        // Anhang-Vorschau: Textschicht einer PDF zum Markieren, und bei Seiten ohne Text der Text in einem aufgezogenen Rahmen
        api.MapGet("/{acc}/part/text", async (string acc, string folder, uint uid, int index, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            if (!Features.On(Features.AttPreview)) return Results.NotFound();
            var space = http.Space();
            if (Junk(space, acc, folder, uid)) return JunkLocked(); // [feature:junklock]
            var (pdf, error) = await PreviewPdf(space, acc, folder, uid, index, pool, ct);
            if (pdf == null) return error!;
            await PreviewGate.WaitAsync(ct);
            try
            {
                var pages = await Task.Run(() => DmOffice.Dms.DmsRegion.Layer(pdf, 100, ct), ct);
                http.Response.Headers.CacheControl = "private, max-age=600";
                return Results.Ok(new { pages, ocr = DmOffice.Search.Ocr.Available });
            }
            finally { PreviewGate.Release(); }
        });
        api.MapPost("/{acc}/part/region", async (string acc, PartRegionBody body, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            if (!Features.On(Features.AttPreview)) return Results.NotFound();
            var space = http.Space();
            if (Junk(space, acc, body.Folder, body.Uid)) return JunkLocked(); // [feature:junklock]
            var (pdf, error) = await PreviewPdf(space, acc, body.Folder, body.Uid, body.Index, pool, ct);
            if (pdf == null) return error!;
            var area = new DmOffice.Dms.DmsRegion.Area(body.Page, body.X0, body.Y0, body.X1, body.Y1);
            await PreviewGate.WaitAsync(ct);
            try { return Results.Ok(await Task.Run(() => DmOffice.Dms.DmsRegion.TextIn(pdf, area, DmOffice.Dms.DmsHost.Current!, ct), ct)); }
            finally { PreviewGate.Release(); }
        });
        // [/feature:attpreview]

        // Warum hat der Spamfilter so eingestuft? Die stärksten Merkmale je Richtung, Treffer der Spamlisten, wie viel gelernt ist
        api.MapGet("/{acc}/spam-why", async (string acc, string folder, uint uid, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            var space = http.Space();
            var message = await Load(space, space.Account(acc), folder, uid, pool, ct);
            var account = space.Account(acc);
            var (score, junk, good, lists, nspam, nham) = SpamFilter.Explain(space.Db, message);
            // Feste Regeln obendrauf (SpamSignals): bestätigte Absender, Markenimitation, gefälschte Absenderadresse
            var (final, rule, sig) = SpamSignals.Judge(space, account, message, nspam > 0 && nham > 0 ? score : null);
            var (known, knownRule) = SpamSignals.Trusted(space, message, sig);
            return Results.Ok(new
            {
                // Alle Prüfungen, nicht nur die Wörter: Absenderbestätigung, bekannter Absender, Verteiler, Markenimitation,
                // Meldungen anderer, Erkennungsregeln, Urteil des eigenen Mailservers
                checks = new
                {
                    dmarc = sig.Dmarc, dkim = sig.DkimDomains, known = known ? knownRule : null, list = sig.List,
                    obfuscated = sig.Obfuscated, randomId = sig.RandomId, forwarded = sig.Forwarded?.Service, freemailOrg = sig.FreemailOrg, notToMe = sig.NotToMe,
                    server = SpamHeaders.Tokens(message).ToList(),
                    hiddenFiller = sig.HiddenFiller, // [feature:phish23]
                },
                score = Math.Round(score, 2), junk, good, nspam, nham,
                final = final is double f ? Math.Round(f, 2) : (double?)null, rule, verified = sig.VerifiedDomain,
                alias = rule is "alias-blocked" or "alias-unknown" ? CatchallAliases.Of(CatchallAliases.Load(space.Db), message, acc, account.Email) : null, shared = sig.SharedReports, custom = sig.StrongestRule?.Name, rules = sig.Rules.Select(x => new { id = x.Id, name = x.Name }),
                // [feature:fraudshare]
                // Treffer der gemeinsamen Liste aller Installationen: die höchste Zahl eines Merkmals (wie über der Mail), dazu je Art und Klasse
                // marks = Zahl der Merkmale dieser Mail, count/more = höchste Zahl der Benutzer
                fraud = sig.Fraud.Told,
                fraudHits = sig.Fraud.Hits.GroupBy(x => (x.Kind, x.Class)).Select(g =>
                    (Hit: g.Key, Marks: g.Count(), Told: FraudShare.Told.Of(g.Key.Class, g.Max(x => x.Count)))).Select(x => new { kind = x.Hit.Kind, cls = x.Hit.Class, marks = x.Marks, count = x.Told.Count, more = x.Told.More }),
                // [/feature:fraudshare]
                fraudBox = FraudShare.Shared?.BoxOf(space, account, message), // [feature:fraudbox]
                lists = lists.Select(id => new { id, name = Blocklists.All.FirstOrDefault(l => l.Id == id)?.Name ?? id }),
            });
        });

        api.MapGet("/{acc}/source", async (string acc, string folder, uint uid, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            var space = http.Space();
            // [feature:junksource]
            // Junk: Quelltext nur zum Ansehen (view=1, als reiner Text), nie als .eml-Datei
            var view = Features.On(Features.JunkSource) && http.Request.Query["view"] == "1";
            if (!view && Junk(space, acc, folder, uid)) return JunkLocked(); // [feature:junklock]
            // [feature:junksource:else]
            // if (Junk(space, acc, folder, uid)) return JunkLocked(); // [feature:junklock]
            // [/feature:junksource]
            var message = await Load(space, space.Account(acc), folder, uid, pool, ct);
            var ms = new MemoryStream();
            await message.WriteToAsync(ms, ct);
            // [feature:junksource]
            if (view)
            {
                http.Response.Headers.XContentTypeOptions = "nosniff";
                http.Response.Headers.CacheControl = "no-store";
                return Results.Bytes(ms.ToArray(), "text/plain; charset=utf-8");
            }
            // [/feature:junksource]
            return Results.File(ms.ToArray(), "message/rfc822", $"mail-{uid}.eml");
        });

        // Quelltext (.eml) in die eigene Ablage speichern - folgt wie die Anhänge der Einstellung „Beim Speichern von Anhängen“
        api.MapPost("/{acc}/source/save", async (string acc, SourceSaveBody body, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            var space = http.Space();
            if (!Features.On(Features.AttachSave)) return Results.NotFound();
            if (Junk(space, acc, body.Folder, body.Uid)) return JunkLocked(); // [feature:junklock]
            var message = await Load(space, space.Account(acc), body.Folder, body.Uid, pool, ct);
            if (MailVirus.Of(space.Db, MailVirus.KeyOf(message, acc, body.Folder, body.Uid)) is { } virus)
                return Results.Json(new { error = $"Diese Mail enthält Schadsoftware ({virus}) – ihre Anhänge sind gesperrt." }, statusCode: 403);
            var dir = DmOffice.Dav.FileStore.Normalize(body.Dir ?? "");
            DmOffice.Emergency.EmergencyApi.NoMoveIntoShared(http, space, null, dir + "/*");
            DmOffice.Dav.FileStore.EnsureDir(space.Db, dir);
            using var data = new MemoryStream();
            await message.WriteToAsync(data, ct);
            data.Position = 0;
            var path = await DmOffice.Dav.FileStore.PutNewAsync(space.Db, DmOffice.Dav.FileStore.Normalize((dir.Length > 0 ? dir + "/" : "") + $"mail-{body.Uid}.eml"),
                data, "message/rfc822", ct);
            return Results.Ok(new { path, dir });
        });

        api.MapPost("/{acc}/flags", async (string acc, FlagsBody body, HttpContext http, ImapPool pool, MailSync sync, MailOutbox outbox, CancellationToken ct) =>
        {
            var space = http.Space();
            SetFlags(space, space.Account(acc), outbox, body.Folder, body.Uids, body.Seen, body.Flagged);
            sync.Touch(space.User.Id);
            return Results.Ok();
        });

        // ---------------- Prio-Posteingang ----------------
        // Ungelesene je Reiter (Relevant/Sonstige)
        api.MapGet("/{acc}/focus", (string acc, string folder, HttpContext http) =>
        {
            var space = http.Space();
            if (!space.Settings.FocusOn(space.Account(acc))) return Results.Ok(new { enabled = false, focused = 0, other = 0 });
            Focus.Backfill(space, acc, folder);
            var (focused, other) = MailStore.FocusUnread(space.Db, acc, folder);
            var (focusedTotal, otherTotal) = MailStore.FocusTotal(space.Db, acc, folder);
            return Results.Ok(new { enabled = true, focused, other, focusedTotal, otherTotal });
        });

        // Nach Relevant/Sonstige verschieben: lernt aus dem Inhalt; "always" merkt sich den Absender fest
        api.MapPost("/{acc}/focus", async (string acc, FocusBody body, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            MailStore.SetFocus(space.Db, acc, body.Folder, body.Uids, body.Focused);
            foreach (var uid in body.Uids)
            {
                if (body.Always && MailStore.Row(space.Db, acc, body.Folder, uid)?.From?.Address is { Length: > 0 } from)
                    Focus.SetSender(space.Db, from, body.Focused);
                try { Focus.Train(space.Db, await Load(space, account, body.Folder, uid, pool, ct), body.Focused); }
                catch (KeyNotFoundException) { }
            }
            sync.Touch(space.User.Id);
            return Results.Ok();
        });

        // ---------------- Von Newslettern abmelden ----------------
        // One-Click (RFC 8058) erledigt der Server, sonst eine Mail an die mailto-Adresse; bleibt nur ein Link,
        // kommt er zurueck und der Browser bzw. die App oeffnet ihn.
        api.MapPost("/{acc}/unsubscribe", async (string acc, UidBody body, HttpContext http, ImapPool pool, IHttpClientFactory clients, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            if (Junk(space, acc, body.Folder, body.Uid)) return JunkLocked(); // [feature:junklock]
            var message = await Load(space, account, body.Folder, body.Uid, pool, ct);
            var u = Unsubscribe.Of(message) ?? throw new InvalidOperationException("Diese Mail bietet keine Abmeldung an.");
            if (u.OneClick && u.Url != null)
                try { if (await Unsubscribe.OneClickAsync(clients.CreateClient("unsub"), u.Url, ct)) return Results.Ok(new { done = true, how = "oneclick" }); }
                catch (Exception e) when (e is HttpRequestException or TaskCanceledException) { }
            if (u.Mailto != null)
            {
                using var smtp = await ImapPool.SmtpAsync(account, ct);
                await smtp.SendAsync(Unsubscribe.MailFor(account, u.Mailto), ct);
                await smtp.DisconnectAsync(true, ct);
                return Results.Ok(new { done = true, how = "mail" });
            }
            return Results.Ok(new { done = false, url = u.Url });
        });

        // ---------------- E-Mail-Nachverfolgung ----------------
        api.MapGet("/followups", (HttpContext http) =>
            MailStore.FollowUps(http.Space().Db, hidden: http.Space().Settings.OffMailAccountIds()).Select(x => new { mail = x.Mail, due = x.Due }));

        // Kennzeichnen mit Faelligkeit (due: yyyy-MM-dd oder null = ohne Datum)
        api.MapPost("/{acc}/followup", async (string acc, FollowUpBody body, HttpContext http, ImapPool pool, MailSync sync, MailOutbox outbox, CancellationToken ct) =>
        {
            var space = http.Space();
            if (body.Due != null && !DateOnly.TryParse(body.Due, out _)) return Results.BadRequest(new { error = "Ungültiges Datum." });
            SetFlags(space, space.Account(acc), outbox, body.Folder, body.Uids, null, body.Done ? false : true);
            MailStore.SetFollowUpDue(space.Db, acc, body.Folder, body.Uids, body.Done ? null : body.Due);
            sync.Touch(space.User.Id);
            return Results.Ok();
        });

        api.MapPost("/{acc}/move", async (string acc, MoveBody body, HttpContext http, ImapPool pool, MailSync sync, MailOutbox outbox, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            // Aus Junk heraus (nicht in den Papierkorb) lernt "kein Junk", in den Junk-Ordner hinein lernt "Junk" -
            // wie die Knoepfe, damit Ziehen und Verschieben genauso wirken
            var from = MailStore.Folder(space.Db, acc, body.Folder)?.Special;
            var to = MailStore.Folder(space.Db, acc, body.Target)?.Special;
            bool? spam = from == "junk" && to is not ("junk" or "trash") ? false : to == "junk" && from != "junk" ? true : null;
            // Komfort: Archivieren heißt „das war in Ordnung“ - als „Kein Junk“ lernen (abschaltbar unter Junk-E-Mail)
            if (spam == null && to == "archive" && from is not ("junk" or "archive") && space.Settings.Spam.Enabled && space.Settings.Spam.LearnArchive)
            {
                spam = false;
                foreach (var uid in body.Uids) MailStore.SetSpamScore(space.Db, acc, body.Folder, uid, 0);
            }
            // Aus Junk in den Papierkorb gezogen: wie Löschen im Junk-Ordner als Junk lernen
            if (from == "junk" && to == "trash") await LearnDeletedJunk(space, account, body.Folder, body.Uids, pool, ct);
            if (spam is bool isSpam)
                foreach (var uid in body.Uids)
                    try
                    {
                        var m = await Load(space, account, body.Folder, uid, pool, ct);
                        SpamFilter.Train(space.Db, m, spam: isSpam);
                        if (isSpam) AutoUnsubscribe.Trigger(space, account, m, body.Folder, body.Uids);
                        // Gemeinsames Junk-Wissen: melden bzw. die eigene Meldung zurücknehmen
                        if (isSpam) JunkPrints.Shared?.Report(space, m); else JunkPrints.Shared?.Withdraw(space, m);
                        // [feature:fraudshare]
                        // Verschieben meldet nichts, nimmt aber eine gegenteilige eigene Meldung zurück
                        if (isSpam || from == "junk") FraudShare.Shared?.Withdraw(space, [SpamFilter.KeyOf(m)], good: isSpam);
                        // [/feature:fraudshare]
                    }
                    catch (Exception) { /* Lernen ist Zugabe - das Verschieben selbst darf daran nicht scheitern */ }
            if (from == "junk" && to is not ("junk" or "trash")) UnreadIfWanted(space, account, outbox, body.Folder, body.Uids);
            Move(space, account, outbox, sync, body.Folder, body.Uids, body.Target);
            return Results.Ok();
        });

        // Rückgängig (Kennung undoall): Mails zurück in den Ordner, aus dem sie gerade verschoben, gelöscht, archiviert oder als Junk
        // einsortiert wurden. Ihre UIDs im neuen Ordner kennt das Web nicht (das Verschieben läuft im Hintergrund) - die Message-ID findet
        // sie wieder. Läuft in derselben Reihe wie das Verschieben, also erst danach. Gelerntes (Junk) bleibt.
        api.MapPost("/{acc}/move-back", (string acc, MoveBackBody body, HttpContext http, MailSync sync, MailOutbox outbox) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            var ids = UndoMessageIds(body.MessageIds);
            // [feature:fraudshare]
            // „Junk melden“, „Phishing melden“ oder „Als vertrauenswürdig einstufen“ rückgängig: auch die Meldung zurücknehmen; eine frühere gilt dann wieder. Mails, die der Klick
            // nur verschoben hat, weil sie schon so eingestuft waren, behalten ihre Einstufung. Im Junk-Ordner gemeldet, lagen die Mails schon dort
            // (Folder = Target) - dann bleibt es dabei. Außerhalb des Junk-Ordners heißt Folder = Target: als vertrauenswürdig eingestuft
            var (was, back) = (MailStore.Folder(space.Db, acc, body.Folder)?.Special, MailStore.Folder(space.Db, acc, body.Target)?.Special);
            if (was == "junk" || was == "inbox" && back == "junk" || body.Folder == body.Target)
            {
                var undone = UndoMessageIds(body.Reported).Intersect(ids).ToList();
                FraudShare.Shared?.Withdraw(space, undone.Select(SpamFilter.KeyOfId), good: was != "junk", undo: true);
                // „Als vertrauenswürdig einstufen“ hatte auch die Betrugswarnung ausgeblendet
                if (was != "junk" && Features.On(Features.PhishTrust)) foreach (var id in undone) PhishDismissed.Unmark(space.Db, id); // [feature:phishtrust]
                if (was != "junk" && body.Folder == body.Target)
                {
                    foreach (var uid in MailStore.UidsByMessageIds(space.Db, acc, body.Folder, undone))
                        MailStore.SetSpamScore(space.Db, acc, body.Folder, uid, body.Spam is { } s && double.IsFinite(s) ? Math.Clamp(s, 0, 1) : null);
                    sync.Touch(space.User.Id);
                }
                if (was != "junk") SmartMail.Unconfirmed(space, acc, undone); // [feature:smarthold]
            }
            // [/feature:fraudshare]
            if (ids.Count == 0 || body.Folder == body.Target) return Results.Ok(new { count = 0 });
            if (MailStore.Folder(space.Db, acc, body.Folder) == null || MailStore.Folder(space.Db, acc, body.Target) == null)
                return Results.BadRequest(new { error = "Den Ordner gibt es nicht mehr." });
            // Schon abgeglichen: gleich aus dem Ordner nehmen
            var known = MailStore.UidsByMessageIds(space.Db, acc, body.Folder, ids);
            if (known.Count > 0) { MailStore.Delete(space.Db, acc, body.Folder, known); sync.Touch(space.User.Id); }
            outbox.Enqueue(space, account, body.Folder, known, removes: true, "move-back", async (c, ct) =>
            {
                var f = await c.GetFolderAsync(body.Folder, ct);
                await f.OpenAsync(FolderAccess.ReadWrite, ct);
                var found = new HashSet<UniqueId>();
                foreach (var id in ids) found.UnionWith(await f.SearchAsync(MailKit.Search.SearchQuery.HeaderContains("Message-ID", id), ct));
                if (found.Count == 0) return;
                // Die Suche findet Teilzeichenketten: nur genau passende Message-IDs
                var exact = (await f.FetchAsync(found.ToList(), MessageSummaryItems.Envelope | MessageSummaryItems.UniqueId, ct))
                    .Where(m => m.Envelope?.MessageId is { } mid && ids.Contains(mid.Trim('<', '>'))).Select(m => m.UniqueId).ToList();
                if (exact.Count == 0) return;
                await f.MoveToAsync(exact, await c.GetFolderAsync(body.Target, ct), ct);
                MailStore.Delete(space.Db, acc, body.Folder, exact.Select(u => u.Id).ToList());
            }, after: () => { sync.Kick(space.User.Id, account.Id, body.Target); sync.Kick(space.User.Id, account.Id, body.Folder); });
            return Results.Ok(new { count = ids.Count });
        });

        // Kopieren (Strg beim Ziehen) und Verschieben in ein anderes Postfach. Zwischen Postfächern: erst jede Mail ins Ziel
        // hochladen (APPEND, mit gelesen/markiert/beantwortet), erst danach im Quellpostfach entfernen - nie umgekehrt.
        // Scheitert eine Mail, bleiben sie und alle folgenden unverändert im Quellpostfach.
        api.MapPost("/{acc}/transfer", async (string acc, TransferBody body, HttpContext http, ImapPool pool, MailSync sync, MailOutbox outbox, CancellationToken ct) =>
        {
            if (!Features.On(Features.MailMove)) return Results.NotFound();
            var space = http.Space();
            var source = space.Account(acc);
            var dest = space.Account(body.TargetAccount ?? acc);
            if (body.Uids.Count == 0) return Results.Ok(new { done = 0, failed = 0 });
            if (dest.Id == source.Id)
            {
                if (body.Target == body.Folder) return Results.Ok(new { done = 0, failed = 0 });
                if (!body.Copy) { Move(space, source, outbox, sync, body.Folder, body.Uids, body.Target); return Results.Ok(new { done = body.Uids.Count, failed = 0 }); }
                outbox.Enqueue(space, source, body.Folder, body.Uids, removes: false, "copy", async (c, ct) =>
                {
                    var f = await c.GetFolderAsync(body.Folder, ct);
                    await f.OpenAsync(FolderAccess.ReadOnly, ct);
                    await f.CopyToAsync(body.Uids.Select(u => new UniqueId(u)).ToList(), await c.GetFolderAsync(body.Target, ct), ct);
                }, after: () => sync.Kick(space.User.Id, source.Id, body.Target));
                return Results.Ok(new { done = body.Uids.Count, failed = 0 });
            }
            if (body.Uids.Count > 500) return Results.BadRequest(new { error = "Bitte höchstens 500 Mails auf einmal in ein anderes Postfach übertragen." });
            var done = new List<uint>();
            string? error = null;
            foreach (var uid in body.Uids)
            {
                try
                {
                    var message = await Load(space, source, body.Folder, uid, pool, ct);
                    var flags = space.Db.Query("SELECT seen, flagged, answered FROM mail WHERE account = $a AND folder = $f AND uid = $u",
                        r => (r.GetInt64(0) != 0 ? MessageFlags.Seen : MessageFlags.None) | (r.GetInt64(1) != 0 ? MessageFlags.Flagged : MessageFlags.None)
                             | (r.GetInt64(2) != 0 ? MessageFlags.Answered : MessageFlags.None),
                        ("$a", source.Id), ("$f", body.Folder), ("$u", (long)uid)).FirstOrDefault();
                    await pool.UseAsync(dest, ImapPool.Ui, async c =>
                    {
                        var target = await c.GetFolderAsync(body.Target, ct);
                        await target.AppendAsync(new AppendRequest(message, flags), ct);
                    }, ct);
                    done.Add(uid);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    error = ex.Message;
                    break;
                }
            }
            if (done.Count > 0) sync.Kick(space.User.Id, dest.Id, body.Target);
            if (!body.Copy && done.Count > 0)
            {
                // Im Ziel angekommen: im Quellpostfach endgültig entfernen (eine Kopie liegt ja im Ziel)
                MailStore.Delete(space.Db, acc, body.Folder, done);
                sync.Touch(space.User.Id);
                outbox.Enqueue(space, source, body.Folder, done, removes: true, "expunge", async (c, ct) =>
                {
                    var f = await c.GetFolderAsync(body.Folder, ct);
                    await f.OpenAsync(FolderAccess.ReadWrite, ct);
                    await ExpungeOnly(c, f, done.Select(u => new UniqueId(u)).ToList(), ct);
                });
            }
            if (done.Count == 0 && error != null) return Results.BadRequest(new { error = "Übertragen nicht möglich: " + error });
            return Results.Ok(new { done = done.Count, failed = body.Uids.Count - done.Count, error, moved = body.Copy ? new List<uint>() : done });
        });

        // Neu einordnen (nur Posteingang): Junk-Erkennung, Relevant/Sonstige, Kategorien für Mails, die schon da waren - im Hintergrund,
        // der Fortschritt steht unter „Aktivität“. Ohne Auswahl die neuesten Mails des Posteingangs.
        api.MapPost("/{acc}/reclassify", (string acc, ReclassifyBody body, HttpContext http, MailSync sync, ImapPool pool, ILogger<MailSync> log) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            if (MailStore.Folder(space.Db, acc, body.Folder)?.Special != "inbox") return Results.BadRequest(new { error = "Neu einordnen geht nur im Posteingang." });
            var count = body.Uids?.Count ?? Math.Min(MailSync.ReclassifyMax, MailStore.Uids(space.Db, acc, body.Folder).Count);
            _ = Task.Run(async () =>
            {
                try { await sync.Reclassify(space, account, body.Uids, pool, CancellationToken.None); }
                catch (Exception ex) { log.LogWarning("Neu einordnen {Account}: {Error}", LogNames.Of(space, account), ex.Message); }
            });
            return Results.Ok(new { count });
        });

        api.MapPost("/{acc}/delete", async (string acc, UidsBody body, HttpContext http, ImapPool pool, MailSync sync, MailOutbox outbox, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            var trash = MailStore.Folders(space.Db, acc).FirstOrDefault(f => f.Special == "trash");
            // Im Junk-Ordner gelöscht heißt „das ist Müll“: als Junk lernen
            if (MailStore.Folder(space.Db, acc, body.Folder)?.Special == "junk") await LearnDeletedJunk(space, account, body.Folder, body.Uids, pool, ct);
            if (trash != null && trash.Path != body.Folder)
            {
                Move(space, account, outbox, sync, body.Folder, body.Uids, trash.Path);
                return Results.Ok(new { moved = true });
            }
            // Schon im Papierkorb (oder es gibt keinen): endgueltig
            MailStore.Delete(space.Db, acc, body.Folder, body.Uids);
            sync.Touch(space.User.Id);
            outbox.Enqueue(space, account, body.Folder, body.Uids, removes: true, "expunge", async (c, ct) =>
            {
                var f = await c.GetFolderAsync(body.Folder, ct);
                await f.OpenAsync(FolderAccess.ReadWrite, ct);
                await ExpungeOnly(c, f, body.Uids.Select(u => new UniqueId(u)).ToList(), ct);
            });
            return Results.Ok(new { moved = false });
        });


        // Junk: verschieben und lernen. Kein Junk: zurueck in den Posteingang und als gut lernen.
        // An den gemeinsamen Bestand meldet das nichts, nur /report; eine gegenteilige eigene Meldung nimmt es zurück
        api.MapPost("/{acc}/junk", async (string acc, UidsBody body, HttpContext http, ImapPool pool, MailSync sync, MailOutbox outbox, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            foreach (var uid in body.Uids)
            {
                var m = await Load(space, account, body.Folder, uid, pool, ct);
                SpamFilter.Train(space.Db, m, spam: true);
                // Gemeinsames Junk-Wissen (wenn eingeschaltet): Fingerabdruck melden - schützt die anderen im Haushalt
                JunkPrints.Shared?.Report(space, m);
                FraudShare.Shared?.Withdraw(space, [SpamFilter.KeyOf(m)], good: true); // [feature:fraudshare]
                AutoUnsubscribe.Trigger(space, account, m, body.Folder, body.Uids);
            }
            var junk = MailStore.Folders(space.Db, acc).FirstOrDefault(f => f.Special == "junk")
                ?? throw new InvalidOperationException("Kein Junk-Ordner gefunden.");
            if (junk.Path != body.Folder) Move(space, account, outbox, sync, body.Folder, body.Uids, junk.Path);
            return Results.Ok();
        });

        api.MapPost("/{acc}/notjunk", async (string acc, UidsBody body, HttpContext http, ImapPool pool, MailSync sync, MailOutbox outbox, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            var inJunk = MailStore.Folder(space.Db, acc, body.Folder)?.Special == "junk";
            // Erst den Wert, dann lernen: Lernen lädt die Mails (dauert) - eine Liste, die solange neu lädt, zeigte sonst weiter „unsicher“
            if (!inJunk) foreach (var uid in body.Uids) MailStore.SetSpamScore(space.Db, acc, body.Folder, uid, 0);
            foreach (var uid in body.Uids)
            {
                var m = await Load(space, account, body.Folder, uid, pool, ct);
                SpamFilter.Train(space.Db, m, spam: false);
                JunkPrints.Shared?.Withdraw(space, m);
                FraudShare.Shared?.Withdraw(space, [SpamFilter.KeyOf(m)]); // [feature:fraudshare]
            }
            SmartMail.Confirmed(space); // [feature:smarthold]
            if (inJunk)
            {
                var inbox = MailStore.Folders(space.Db, acc).First(f => f.Special == "inbox");
                UnreadIfWanted(space, account, outbox, body.Folder, body.Uids);
                Move(space, account, outbox, sync, body.Folder, body.Uids, inbox.Path);
            }
            return Results.Ok();
        });

        // Sichere Absender nach „Kein Junk“: was sich eintragen ließe (Adresse, Domain, verifiziert, Freemail) und eintragen
        api.MapGet("/{acc}/trust", async (string acc, string folder, uint uid, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            var m = await Load(space, account, folder, uid, pool, ct);
            var check = SafeList.Inspect(space.Db, m, SpamSignals.Of(m, [account.ImapHost, PhishCheck.DomainOf(account.Email)]));
            return new { check.Address, check.Domain, check.Verified, check.Freemail, check.AddressListed, check.DomainListed, token = SafeList.Remember(space.User.Id, check) };
        });
        // [feature:phishtrust]
        // „Kein Betrug“: Warnung für diese Mail dauerhaft ausblenden (auch wenn sich der Absender nicht eintragen lässt)
        api.MapPost("/{acc}/notphish", async (string acc, UidBody body, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            if (!Features.On(Features.PhishTrust)) return Results.NotFound();
            var space = http.Space();
            var m = await Load(space, space.Account(acc), body.Folder, body.Uid, pool, ct);
            PhishDismissed.Mark(space.Db, MailVirus.KeyOf(m, acc, body.Folder, body.Uid));
            SmartMail.Confirmed(space); // [feature:smarthold]
            return Results.Ok();
        });
        // [/feature:phishtrust]
        api.MapPost("/trust", (TrustBody body, HttpContext http) =>
        {
            var space = http.Space();
            var check = SafeList.Recall(space.User.Id, body.Token) ?? throw new ArgumentException("Das ist schon zu lange her – bitte die Mail noch einmal öffnen.");
            var entry = SafeList.Add(space.Db, check, body.Scope);
            SmartMail.Confirmed(space); // [feature:smarthold]
            return Results.Ok(new { entry });
        });

        // ---------------- Termine aus Mails (Pakete, Reisen) ----------------
        api.MapGet("/{acc}/smart", async (string acc, string folder, uint uid, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            var space = http.Space();
            if (Junk(space, acc, folder, uid)) return Results.NoContent(); // [feature:junklock]
            var message = await LoadOpen(space, space.Account(acc), folder, uid, pool, ct);
            var items = SmartOf(space, message);
            return items.Count == 0 ? Results.NoContent() : Results.Ok(items);
        });

        api.MapPost("/{acc}/smart", async (string acc, UidBody body, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            var space = http.Space();
            var message = await LoadOpen(space, space.Account(acc), body.Folder, body.Uid, pool, ct);
            var link = message.MessageId is { Length: > 0 } mid
                ? $"{PublicAddress.Base(http)}/#/mail/open/{Uri.EscapeDataString(acc)}/{Uri.EscapeDataString(mid)}" : null;
            long? calendar = null;
            foreach (var item in SmartMail.Extract(message, space.Zone, DateTime.UtcNow)) calendar = SmartMail.Upsert(space, item, link);
            return Results.Ok(new { calendar });
        });

        // ---------------- Einladungen (iMIP) ----------------
        api.MapGet("/{acc}/invite", async (string acc, string folder, uint uid, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            var space = http.Space();
            var message = await LoadOpen(space, space.Account(acc), folder, uid, pool, ct);
            return Invites.Read(space, message) is { } dto ? Results.Ok(dto) : Results.NoContent();
        });

        api.MapPost("/{acc}/invite", async (string acc, InviteBody body, HttpContext http, ImapPool pool, CancellationToken ct) =>
        {
            if (body.Response is not ("accept" or "tentative" or "decline" or "remove" or "apply"))
                return Results.BadRequest(new { error = "Unbekannte Antwort." });
            var space = http.Space();
            var account = space.Account(acc);
            if (Junk(space, acc, body.Folder, body.Uid)) return JunkLocked(); // [feature:junklock]
            var message = await LoadOpen(space, account, body.Folder, body.Uid, pool, ct);
            var sent = await Invites.RespondAsync(space, account, message, body.Response, body.Send, ct);
            return Results.Ok(new { sent, invite = Invites.Read(space, message) });
        });

        // ---------------- Kategorien (IMAP-Schlagworte) ----------------
        api.MapPost("/{acc}/category", async (string acc, CategoryBody body, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            var key = body.Key.Trim().ToLowerInvariant();
            if (!Settings.Categories.ValidKey(key)) return Results.BadRequest(new { error = "Ungültige Kategorie." });
            var account = space.Account(acc);
            // Microsoft-Konten mit Graph: Outlook-Kategorien statt IMAP-Schlagworte (setzt auch lokal)
            if (GraphCategories.Uses(account)) await GraphCategories.SetAsync(space, account, body.Folder, body.Uids, key, body.On, ct);
            else await pool.UseAsync(account, ImapPool.Ui, async c =>
            {
                var f = await c.GetFolderAsync(body.Folder, ct);
                await f.OpenAsync(FolderAccess.ReadWrite, ct);
                // Nimmt der Server keine eigenen Schlagworte an (z. B. Gmail), meldet er das hier
                if (!f.PermanentFlags.HasFlag(MessageFlags.UserDefined) && !f.PermanentKeywords.Contains(key))
                    throw new InvalidOperationException(account.Auth == MailAuth.Microsoft ? GraphCategories.NotConnected
                        : "Dieser Mailserver speichert keine Kategorien (eigene IMAP-Tags).");
                var req = new StoreFlagsRequest(body.On ? StoreAction.Add : StoreAction.Remove, MessageFlags.None) { Silent = true };
                req.Keywords.Add(key);
                await f.StoreAsync(body.Uids.Select(u => new UniqueId(u)).ToList(), req, ct);
            }, ct);
            if (!GraphCategories.Uses(account)) MailStore.SetKeyword(space.Db, acc, body.Folder, body.Uids, key, body.On);
            // Lernende Kategorie: von Hand gesetzt = gehört dazu, entfernt = gehört nicht dazu
            if (Settings.Categories.Of(space.Settings).Any(c => c.Key == key && c.Smart))
                foreach (var uid in body.Uids)
                    if (SmartInbox.OfStored(space, acc, body.Folder, uid) is { } doc)
                        SmartInbox.Train(space.Db, doc, key, body.On);
            sync.Touch(space.User.Id);
            return Results.Ok();
        });

        // ---------------- Als Notiz speichern ----------------
        // Wie "An OneNote senden": eine Notiz mit Kopf, Text und Anhaengen - geht auch ohne notizi-Abgleich.
        // Der Text statt des HTML - Newsletter-Tabellen waeren in notizi am PC sonst gesperrte Bloecke.
        // Ruecklink aus einer Notiz: Mail per Message-ID finden (sie kann inzwischen verschoben sein)
        // folder: nur dort suchen (nach dem Verschieben, bis der Abgleich sie am neuen Platz eingetragen hat)
        // at, uid: wo sie zuletzt lag; subject, from: welche von mehreren mit derselben Message-ID gemeint ist
        api.MapGet("/{acc}/find", (string acc, string messageId, string? folder, string? at, uint? uid, string? subject, string? from, HttpContext http) =>
        {
            var space = http.Space();
            space.Account(acc);
            return MailStore.ByMessageId(space.Db, acc, messageId, folder, at, uid, subject, from) is { } row ? Results.Ok(row) : Results.NotFound(new { error = "Die Mail gibt es hier nicht mehr." });
        });

        api.MapPost("/{acc}/to-note", async (string acc, ToNotiziBody body, HttpContext http, ImapPool pool, Notes.NotesSync notes, CancellationToken ct) =>
        {
            var space = http.Space();
            if (Junk(space, acc, body.Folder, body.Uid)) return JunkLocked(); // [feature:junklock]
            var message = await LoadOpen(space, space.Account(acc), body.Folder, body.Uid, pool, ct);
            var db = Notes.NotesDb.Of(space);

            string E(string s) => System.Net.WebUtility.HtmlEncode(s);
            var head = new System.Text.StringBuilder();
            // Ruecklink: oeffnet die Mail in dmOffice, auch nachdem sie verschoben wurde
            string? link = message.MessageId is { Length: > 0 } mid0
                ? $"{PublicAddress.Base(http)}/#/mail/open/{Uri.EscapeDataString(acc)}/{Uri.EscapeDataString(mid0)}"
                : null;
            if (link != null) head.Append("<p><a href=\"").Append(E(link)).Append("\">✉ Mail in dmOffice öffnen</a></p>");
            var subject = string.IsNullOrWhiteSpace(message.Subject) ? "(ohne Betreff)" : message.Subject.Trim();
            head.Append("<p>Von: ").Append(E(message.From.ToString())).Append("</p>");
            head.Append("<p>Datum: ").Append(E(message.Date.ToLocalTime().ToString("dd.MM.yyyy HH:mm"))).Append("</p>");
            if (message.To.Count > 0) head.Append("<p>An: ").Append(E(message.To.ToString())).Append("</p>");
            head.Append("<p></p>");
            var text = MailStore.BodyText(message);
            // Der Betreff ist der Titel der Notiz - im Text steht er nicht noch einmal
            var plain = new System.Text.StringBuilder();
            // Leerzeilen zusammenfassen, sonst stehen Newsletter mit Dutzenden Leerabsaetzen da
            bool blank = false;
            foreach (var line in text.Replace("\r", "").Split('\n'))
            {
                var t = line.TrimEnd();
                if (t.Length == 0) { if (!blank) head.Append("<p></p>"); blank = true; continue; }
                blank = false;
                // Textteile mancher Absender enthalten HTML-Entities ("&amp;") - einmal aufloesen
                head.Append("<p>").Append(E(System.Net.WebUtility.HtmlDecode(t))).Append("</p>");
                plain.Append(t).Append("\r\n");
            }
            var html = "<div data-notizi=\"1\">" + head.ToString().Replace("&nbsp;", "&#160;") + "</div>";

            var id = db.CreateNote(null);
            db.SaveNote(id, html, plain.ToString());
            db.SetCustomTitle(id, subject);
            db.SetSources(id, new List<Notizi.Sync.SourceRef> { new() { Title = subject, Url = link ?? (message.MessageId is { } mid ? "mid:" + mid : null), App = "dmOffice Mail" } });

            int attached = 0;
            if (body.Attachments)
            {
                foreach (var part in MailCompose.Parts(message).Where(p => p.IsAttachment))
                {
                    var data = MailCompose.Decode(part);
                    db.AddAttachment(id, part.FileName ?? "anhang", part.ContentType.MimeType, data, await Notes.NotesSync.BlobNameAsync(space, data, ct));
                    attached++;
                }
            }
            notes.Kick(space.User.Id, TimeSpan.FromSeconds(3));
            return Results.Ok(new { id, attached });
        });

        // ---------------- Erneut erinnern ----------------

        api.MapGet("/snoozes", (HttpContext http) =>
        {
            var off = http.Space().Settings.OffMailAccountIds();
            return Snooze.All(http.Space().Db).Where(e => !off.Contains(e.Account)).Select(e => new { e.Account, e.Uid, e.MessageId, e.Until, e.Subject });
        });

        api.MapPost("/{acc}/snooze", async (string acc, SnoozeBody body, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            if (body.Until.ToUniversalTime() <= DateTime.UtcNow.AddMinutes(1)) return Results.BadRequest(new { error = "Der Zeitpunkt liegt in der Vergangenheit." });
            string? path = null;
            await pool.UseAsync(account, ImapPool.Ui, async c =>
            {
                await Snooze.AddAsync(c, space, account, body.Folder, body.Uids, body.Until, ct);
                path = (await Snooze.FolderAsync(c, space, account, ct)).FullName;
            }, ct);
            // Ordnerliste neu, falls er gerade angelegt wurde; der Ordner selbst bekommt die Mails
            sync.Kick(space.User.Id, acc);
            sync.Touch(space.User.Id);
            return Results.Ok(new { folder = path });
        });

        // Sofort zurueckholen (Erinnerung aufheben)
        api.MapPost("/{acc}/unsnooze", async (string acc, UidsBody body, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            var ids = body.Uids.ToHashSet();
            var messageIds = MailStore.Folders(space.Db, acc).Any(f => f.Path == body.Folder)
                ? body.Uids.Select(u => MailStore.Row(space.Db, acc, body.Folder, u)?.MessageId).Where(x => x != null).ToHashSet()
                : new HashSet<string?>();
            var n = await pool.UseAsync(account, ImapPool.Ui, c =>
                Snooze.ReturnAsync(c, space, account, e => ids.Contains(e.Uid) || (e.MessageId != null && messageIds.Contains(e.MessageId)), ct), ct);
            sync.Kick(space.User.Id, acc, "INBOX");
            sync.Touch(space.User.Id);
            return Results.Ok(new { returned = n });
        });

        api.MapPost("/{acc}/folders", async (string acc, FolderBody body, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            var path = await pool.UseAsync(space.Account(acc), ImapPool.Ui, async c =>
            {
                // Path = Elternordner ("" = oberste Ebene), NewName = Name des neuen Ordners
                var parent = string.IsNullOrEmpty(body.Path) ? c.GetFolder(c.PersonalNamespaces[0]) : await c.GetFolderAsync(body.Path, ct);
                var created = await parent.CreateAsync(body.NewName ?? "Neuer Ordner", true, ct)
                    ?? throw new InvalidOperationException("Der Server hat den Ordner nicht angelegt.");
                return created.FullName;
            }, ct);
            sync.Kick(space.User.Id, acc);
            return Results.Ok(new { path });
        });

        // Alles im Ordner gelesen - auf dem Server alle Ungelesenen, nicht nur die im Sync-Zeitraum
        api.MapPost("/{acc}/folders/read", async (string acc, FolderBody body, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            await pool.UseAsync(space.Account(acc), ImapPool.Ui, async c =>
            {
                var f = await c.GetFolderAsync(body.Path, ct);
                await f.OpenAsync(FolderAccess.ReadWrite, ct);
                var unseen = await f.SearchAsync(MailKit.Search.SearchQuery.NotSeen, ct);
                foreach (var batch in unseen.Chunk(1000))
                    await f.StoreAsync(batch, new StoreFlagsRequest(StoreAction.Add, MessageFlags.Seen) { Silent = true }, ct);
            }, ct);
            MailStore.MarkFolderRead(space.Db, acc, body.Path);
            sync.Touch(space.User.Id);
            return Results.Ok();
        });

        // Leeren wie in Outlook: im Papierkorb und in Junk endgueltig, sonst alles in den Papierkorb
        api.MapPost("/{acc}/folders/empty", async (string acc, FolderBody body, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            var row = MailStore.Folder(space.Db, acc, body.Path) ?? throw new KeyNotFoundException("Ordner nicht gefunden.");
            var trash = MailStore.Folders(space.Db, acc).FirstOrDefault(f => f.Special == "trash");
            bool permanent = row.Special is "trash" or "junk" || trash == null;
            var count = await pool.UseAsync(account, ImapPool.Ui, async c =>
            {
                var f = await c.GetFolderAsync(body.Path, ct);
                await f.OpenAsync(FolderAccess.ReadWrite, ct);
                var all = await f.SearchAsync(MailKit.Search.SearchQuery.All, ct);
                if (all.Count == 0) return 0;
                if (permanent)
                {
                    foreach (var batch in all.Chunk(1000))
                        await f.StoreAsync(batch, new StoreFlagsRequest(StoreAction.Add, MessageFlags.Deleted) { Silent = true }, ct);
                    await f.ExpungeAsync(ct);
                }
                else
                {
                    var target = await c.GetFolderAsync(trash!.Path, ct);
                    foreach (var batch in all.Chunk(1000)) await f.MoveToAsync(batch, target, ct);
                }
                return all.Count;
            }, ct);
            MailStore.WipeFolder(space.Db, acc, body.Path);
            MailStore.SetFolderState(space.Db, acc, body.Path, row.UidValidity, 0, 0, 0);
            if (!permanent) sync.Kick(space.User.Id, acc, trash!.Path);
            sync.Touch(space.User.Id);
            return Results.Ok(new { count, permanent });
        });

        // Papierkorb/Junk automatisch leeren: Tage einstellen und gleich einmal aufraeumen
        api.MapPost("/{acc}/folders/cleanup", async (string acc, CleanupBody body, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            if (body.Special is not ("trash" or "junk")) return Results.BadRequest(new { error = "Nur für Papierkorb und Junk." });
            var days = Math.Clamp(body.Days, 0, 3650);
            space.UpdateSettings(s =>
            {
                var a = s.MailAccounts.First(x => x.Id == acc);
                if (body.Special == "trash") a.TrashDays = days; else a.JunkDays = days;
            });
            var count = days > 0 ? await MailCleanup.RunAsync(space, space.Account(acc), pool, sync, ct) : 0;
            return Results.Ok(new { count });
        });

        api.MapPost("/{acc}/folders/rename", async (string acc, FolderBody body, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            await pool.UseAsync(space.Account(acc), ImapPool.Ui, async c =>
            {
                var folder = await c.GetFolderAsync(body.Path, ct);
                await folder.RenameAsync(folder.ParentFolder ?? c.GetFolder(c.PersonalNamespaces[0]), body.NewName ?? folder.Name, ct);
            }, ct);
            sync.Kick(space.User.Id, acc);
            return Results.Ok();
        });

        api.MapPost("/{acc}/folders/delete", async (string acc, FolderBody body, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            await pool.UseAsync(space.Account(acc), ImapPool.Ui, async c => await (await c.GetFolderAsync(body.Path, ct)).DeleteAsync(ct), ct);
            sync.Kick(space.User.Id, acc);
            return Results.Ok();
        });

        // Senden: in den Postausgang (verzoegert zum Zurueckrufen oder zu einer geplanten Zeit), oder sofort
        // sendId: Kennung des Versuchs (App) - eine Wiederholung bekommt die Antwort des ersten Versuchs, die Mail geht nur einmal hinaus
        api.MapPost("/{acc}/send", async (string acc, string? sendId, HttpRequest request, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            // [feature:mailaccountoff]
            if (account.Off) return Results.BadRequest(new { error = "Dieses Mailkonto ist deaktiviert. Aktivieren lässt es sich unter Einstellungen › E-Mail › E-Mail-Konten." });
            // [/feature:mailaccountoff]
            using var once = await MailSendOnce.EnterAsync(space, sendId, ct);
            if (once.Answer is { } earlier)
            {
                // Anhänge trotzdem annehmen: Bricht der Server das Hochladen ab, sieht der Client nur einen Verbindungsfehler und versucht es ewig
                await request.Body.CopyToAsync(Stream.Null, ct);
                return earlier;
            }
            var (draft, files) = await ReadDraft(request, ct);
            // Als Catchall-Alias senden: nur, wenn das eingeschaltet und die Adresse bekannt ist
            if (!string.IsNullOrEmpty(draft.From) && !CatchallAliases.CanSendAs(space.Db, account, draft.From))
                return Results.BadRequest(new { error = "Als diese Adresse kann aus diesem Postfach nicht gesendet werden." });
            try { MailCompose.CheckRecipients(draft); }
            catch (ArgumentException ex) { return Results.BadRequest(new { error = ex.Message }); }
            var source = SourceOf(space, account, draft);
            var linked = new List<MimePart>();
            // Bilder aus dem Zitat gehen mit der Mail hinaus
            draft.Html = await MailDraftParts.EmbedPartImages(draft.Html,
                linked, PartImages(space, pool, ct));
            // Anhaenge als Freigabelink: Links anlegen und als Abschnitt unter den Text
            try { draft.Html += await MailLinks.CreateAsync(http, space, account, draft, files, ct); }
            catch (ArgumentException ex) { return Results.BadRequest(new { error = ex.Message }); }
            catch (Dav.QuotaExceededException ex) { return Results.Json(new { error = ex.Message }, statusCode: 507); }
            MimeMessage message;
            // Ungueltige Adresse: 400 mit Meldung, wie die anderen Eingabefehler
            try
            {
                message = MailCompose.Build(account, draft, await Attachments(space, OriginalOf(space, source, draft), draft, files, pool, ct, http.RequestServices.GetRequiredService<ServerConfig>()), linked
                    );
                OpenPgpMail.Outgoing(space.Db, account, message, draft.Sign ?? OpenPgpKeys.SignsByDefault(space.Db, account.Id),
                    await Encrypts(space, OriginalOf(space, source, draft), draft, pool, ct));
            }
            catch (ArgumentException ex) { return Results.BadRequest(new { error = ex.Message }); }
            if (!message.To.Mailboxes.Any() && !message.Cc.Mailboxes.Any() && !message.Bcc.Mailboxes.Any())
                return Results.BadRequest(new { error = "Kein Empfänger." });

            DateTime? at = null;
            if (!string.IsNullOrEmpty(draft.SendAt))
            {
                if (!DateTime.TryParse(draft.SendAt, null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var when))
                    return Results.BadRequest(new { error = "Ungültige Sendezeit." });
                at = when;
            }
            else if (draft.DelaySeconds is int d && d > 0) at = DateTime.UtcNow.AddSeconds(Math.Min(d, 30));
            // [feature:catchalldomains]
            // Erstes Senden als Alias dieser Domain: sofort, damit eine Ablehnung des Absenders hier ankommt (Entwurf bleibt offen)
            var firstAs = CatchallAliases.FirstSendAs(space.Db, account, draft.From);
            if (firstAs && string.IsNullOrEmpty(draft.SendAt)) at = null;
            // [/feature:catchalldomains]
            if (at != null)
            {
                once.Handing();
                var id = MailQueue.Add(space.Db, account.Id, source.Id, draft, message, at.Value);
                sync.Touch(space.User.Id);
                return once.Done(new { queued = id, sendAt = at.Value.ToString("o") });
            }

            var log = http.RequestServices.GetService<ILoggerFactory>()?.CreateLogger("DmOffice.Mail.Send");
            // Mit Kennung läuft die Übergabe zu Ende, auch wenn das Handy die Verbindung verliert: Die Wiederholung holt sich das Ergebnis
            Task<List<string>> Out() => Deliver(space, account, source, draft, message, pool, sync, log, once.Given ? CancellationToken.None : ct, once.Handing);
            // [feature:catchalldomains]
            List<string> warnings;
            try { warnings = await Out(); }
            catch (Exception ex) when (once.Broken(ex)) { log?.LogWarning("Senden {Account}: Übergabe abgebrochen: {Error}", LogNames.Of(space, account), ex.Message); return once.StayUnclear(); }
            catch (Exception ex) when (!string.IsNullOrEmpty(draft.From) && CatchallAliases.SenderRejected(ex))
            {
                // Lehnt der Mailserver den Alias als Absender ab: die Oberfläche bietet „Mit <Postfach> senden“ und „Für diese Domain immer so“
                return Results.Json(new { error = ex.Message, code = "sender-rejected", from = draft.From, domain = CatchallAliases.DomainOf(draft.From.Trim().ToLowerInvariant()),
                    account = account.Id, email = account.Email }, statusCode: 409);
            }
            if (firstAs) CatchallAliases.ConfirmSend(space.Db, draft.From!);
            // [feature:catchalldomains:else]
            // List<string> warnings;
            // try { warnings = await Out(); }
            // catch (Exception ex) when (once.Broken(ex)) { log?.LogWarning("Senden {Account}: Übergabe abgebrochen: {Error}", LogNames.Of(space, account), ex.Message); return once.StayUnclear(); }
            // [/feature:catchalldomains]
            sync.Touch(space.User.Id);
            return once.Done(warnings.Count == 0 ? null : new { sent = true, warning = "Die Mail wurde gesendet. Nicht geklappt hat: " + string.Join("; ", warnings) });
        }).DisableAntiforgery();

        // ---------------- Postausgang ----------------
        // [feature:mailaccountoff]
        // Mails deaktivierter Postfächer warten - der Postausgang sagt das dazu
        api.MapGet("/queue", (HttpContext http) =>
        {
            var off = http.Space().Settings.OffMailAccountIds();
            return MailQueue.List(http.Space().Db).Select(r => off.Contains(r.Account) && r.State == "queued"
                ? r with { Error = "Mailkonto deaktiviert – die Mail geht raus, sobald es wieder aktiv ist." } : r);
        });
        // [feature:mailaccountoff:else]
        // api.MapGet("/queue", (HttpContext http) => MailQueue.List(http.Space().Db));
        // [/feature:mailaccountoff]

        // Zurueckrufen oder loeschen - nur solange sie noch nicht unterwegs ist
        api.MapPost("/queue/{id:long}/cancel", (long id, HttpContext http, MailSync sync) =>
        {
            var space = http.Space();
            if (!MailQueue.Cancel(space.Db, id)) return Results.Conflict(new { error = "Die Mail ist schon unterwegs." });
            sync.Touch(space.User.Id);
            return Results.Ok();
        });

        api.MapPost("/queue/{id:long}/time", (long id, QueueTimeBody body, HttpContext http, MailSync sync) =>
        {
            var space = http.Space();
            DateTime when = DateTime.UtcNow;
            if (!string.IsNullOrEmpty(body.SendAt) && !DateTime.TryParse(body.SendAt, null,
                    System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out when))
                return Results.BadRequest(new { error = "Ungültige Sendezeit." });
            if (!MailQueue.Reschedule(space.Db, id, when)) return Results.Conflict(new { error = "Die Mail ist schon unterwegs." });
            sync.Touch(space.User.Id);
            return Results.Ok();
        });

        // Nicht senden, sondern zurueck in die Entwuerfe (mit allen Anhaengen)
        api.MapPost("/queue/{id:long}/to-drafts", async (long id, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            var item = MailQueue.Take(space.Db, id) ?? throw new KeyNotFoundException("Die Mail ist schon unterwegs.");
            var account = space.Account(item.Account);
            try
            {
                await pool.UseAsync(account, ImapPool.Ui, async c =>
                {
                    var drafts = await MailSync.Special(c, space, account, "drafts", ct)
                        ?? throw new InvalidOperationException("Kein Entwürfe-Ordner gefunden.");
                    await drafts.AppendAsync(new AppendRequest(item.Message, MessageFlags.Draft | MessageFlags.Seen), ct);
                    sync.Kick(space.User.Id, account.Id, drafts.FullName);
                }, ct);
            }
            catch { MailQueue.Restore(space.Db, item); throw; }
            sync.Touch(space.User.Id);
            return Results.Ok();
        });

        // [feature:maildiscard]
        // Entwurf verwerfen: die gespeicherte Fassung (UID) und alle mit derselben Kennung endgültig aus dem Entwürfe-Ordner löschen
        api.MapPost("/{acc}/draft/discard", async (string acc, DiscardBody body, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            if (!Features.On(Features.MailDiscard)) return Results.NotFound();
            var space = http.Space();
            var account = space.Account(acc);
            await pool.UseAsync(account, ImapPool.Ui, async c =>
            {
                if (await MailSync.Special(c, space, account, "drafts", ct) is not { } drafts) return 0;
                var gone = await RemoveDraftsById(c, space, account, drafts, DraftMessageId(body.DraftId, null), null, ct, all: true);
                if (body.DraftUid is uint du && !gone.Contains(du)) await RemoveDraft(c, space, account, du, ct);
                MailDraftParts.ForgetLinks(space.Db, DraftMessageId(body.DraftId, null));
                sync.Kick(space.User.Id, acc, drafts.FullName);
                return 0;
            }, ct);
            return Results.Ok();
        });
        // [/feature:maildiscard]
        api.MapPost("/{acc}/draft", async (string acc, HttpRequest request, HttpContext http, ImapPool pool, MailSync sync, CancellationToken ct) =>
        {
            var space = http.Space();
            var account = space.Account(acc);
            var (draft, files) = await ReadDraft(request, ct);
            if (!string.IsNullOrEmpty(draft.From) && !CatchallAliases.CanSendAs(space.Db, account, draft.From)) draft.From = null;
            var source = SourceOf(space, account, draft);
            // Der Entwurf behält die Bilder als data:, damit er sich weiterschreiben lässt, auch wenn es die Ursprungsmail nicht mehr gibt
            draft.Html = await MailDraftParts.EmbedPartImages(draft.Html, null, PartImages(space, pool, ct));
            MimeMessage message;
            try
            {
                message = MailCompose.Build(account, draft, await Attachments(space, OriginalOf(space, source, draft), draft, files, pool, ct, http.RequestServices.GetRequiredService<ServerConfig>()));
                if (await Encrypts(space, OriginalOf(space, source, draft), draft, pool, ct)) OpenPgpEncrypt.Draft(space.Db, account, message);
            }
            catch (ArgumentException ex) { return Results.BadRequest(new { error = ex.Message }); }
            var result = await pool.UseAsync(account, ImapPool.Ui, async c =>
            {
                var drafts = await MailSync.Special(c, space, account, "drafts", ct)
                    ?? throw new InvalidOperationException("Kein Entwürfe-Ordner gefunden.");
                // Feste Kennung (Message-ID): vom Web, sonst die des ersetzten Entwurfs, sonst die neu erzeugte
                var mid = DraftMessageId(draft.DraftId, message.MessageId)
                          ?? (source.Id == account.Id && draft.DraftUid is uint old
                              ? DraftMessageId(space.Db.Scalar("SELECT message_id FROM mail WHERE account=$a AND folder=$f AND uid=$u",
                                  ("$a", account.Id), ("$f", drafts.FullName), ("$u", (long)old)) as string, null)
                              : null);
                if (mid != null) message.MessageId = mid;
                var uid = await drafts.AppendAsync(new AppendRequest(message, MessageFlags.Draft | MessageFlags.Seen), ct);
                MailDraftParts.KeepLinks(space.Db, message.MessageId, draft);
                // Ältere Entwürfe mit derselben Kennung (anderer Tab, doppelt gespeichert) ersetzt dieser
                var gone = await RemoveDraftsById(c, space, account, drafts, message.MessageId, uid?.Id, ct);
                // Der alte Entwurf liegt im Quellkonto - im selben Konto gleich hier mit
                if (source.Id == account.Id && draft.DraftUid is uint du && du != uid?.Id && !gone.Contains(du))
                    await RemoveDraft(c, space, account, du, ct);
                sync.Kick(space.User.Id, acc, drafts.FullName);
                return new { uid = uid?.Id, folder = drafts.FullName, draftId = message.MessageId };
            }, ct);
            if (source.Id != account.Id && draft.DraftUid != null)
                await pool.UseAsync(source, ImapPool.Ui, c => RemoveDraft(c, space, source, draft.DraftUid, ct), ct);
            return Results.Ok(result);
        }).DisableAntiforgery();
    }

    // ------------------------------------------------------------------

    /// <summary>So lange sucht /search/remote hoechstens - neue Ordner werden danach nicht mehr begonnen.</summary>
    private static readonly TimeSpan RemoteSearchBudget = TimeSpan.FromSeconds(8);

    /// <summary>IMAP SEARCH in den Ordnern eines Kontos, in denen Inhalte fehlen; nur Treffer ohne Inhalt hier
    /// (die anderen findet schon die eigene Suche). Fehler beim Anbieter: einfach keine weiteren Treffer.</summary>
    private static async Task<List<MailRow>> SearchRemote(UserSpace space, MailAccount account, string? folder, bool withDeleted,
        MailKit.Search.SearchQuery query, DateTime until, ImapPool pool, CancellationToken ct)
    {
        var missing = space.Db.Query("SELECT DISTINCT folder FROM mail WHERE account=$a AND cached=0", r => r.GetString(0), ("$a", account.Id)).ToHashSet();
        var folders = MailStore.Folders(space.Db, account.Id)
            .Where(f => f.Selectable && f.Special != "all" && missing.Contains(f.Path)
                        && (folder != null ? f.Path == folder : withDeleted || f.Special is not ("trash" or "junk")))
            .OrderBy(f => f.Special switch { "inbox" => 0, "sent" => 1, "archive" => 2, null => 3, _ => 4 }).ToList();
        var hits = new List<MailRow>();
        if (folders.Count == 0) return hits;
        try
        {
            await pool.UseAsync(account, ImapPool.Ui, async c =>
            {
                foreach (var row in folders)
                {
                    if (DateTime.UtcNow > until) break;
                    var f = await c.GetFolderAsync(row.Path, ct);
                    await f.OpenAsync(FolderAccess.ReadOnly, ct);
                    var uids = await f.SearchAsync(query, ct);
                    if (uids.Count > 0) hits.AddRange(MailStore.NotCached(space.Db, account.Id, row.Path, uids.Select(u => u.Id)));
                }
            }, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            // Anbieter nicht erreichbar oder kein SEARCH fuer diesen Ordner: bleibt bei den eigenen Treffern
        }
        return hits;
    }

    /// <summary>Aus der Datenbank; fehlt der Inhalt noch (Sync nicht so weit, zu gross), vom Server.</summary>
    public record PartBody(string Folder, uint Uid, int Index);
    public record PartSaveBody(string Folder, uint Uid, int Index, string? Dir);
    public record SourceSaveBody(string Folder, uint Uid, string? Dir);
    // [feature:attpreview]
    public record PartRegionBody(string Folder, uint Uid, int Index, int Page, double X0, double Y0, double X1, double Y1);

    /// <summary>Größer wird für Textschicht und Texterkennung nicht gelesen.</summary>
    private const int PreviewMaxBytes = 50 * 1024 * 1024;
    private static readonly SemaphoreSlim PreviewGate = new(2);

    /// <summary>Anhang als PDF, mit denselben Sperren wie beim Herunterladen (Schadsoftware).</summary>
    private static async Task<(byte[]? Pdf, IResult? Error)> PreviewPdf(UserSpace space, string acc, string folder, uint uid, int index, ImapPool pool, CancellationToken ct)
    {
        var message = await LoadOpen(space, space.Account(acc), folder, uid, pool, ct);
        var parts = MailCompose.Parts(message);
        if (index < 0 || index >= parts.Count) return (null, Results.NotFound());
        if (MailVirus.Of(space.Db, MailVirus.KeyOf(message, acc, folder, uid)) is { } virus)
            return (null, Results.Json(new { error = $"Diese Mail enthält Schadsoftware ({virus}) – ihre Anhänge sind gesperrt." }, statusCode: 403));
        var data = MailCompose.Decode(parts[index]);
        if (data.Length > PreviewMaxBytes || !DmOffice.Dav.PdfPages.IsPdf(data))
            return (null, Results.Json(new { error = "Keine PDF oder zu groß für die Vorschau." }, statusCode: 415));
        return (data, null);
    }
    // [/feature:attpreview]

    /// <summary>Art zum Ansehen in dmOffice (Positivliste), aus dem MIME-Typ oder - bei „application/octet-stream“ - der Endung; sonst null.</summary>
    internal static string? ViewableMime(string mime, string name)
    {
        static bool Shown(string m) => m is "image/png" or "image/jpeg" or "image/gif" or "image/webp" or "image/bmp" or "application/pdf"
            or "audio/mpeg" or "audio/mp4" or "audio/ogg" or "audio/wav" or "audio/x-wav" or "audio/webm" or "video/mp4" or "video/webm" or "video/quicktime";
        var m = mime.ToLowerInvariant();
        if (Shown(m)) return m;
        // Sonst nach der Endung - wie die Oberfläche (kindOf). Absender schreiben für PDFs auch application/x-pdf, binary/octet-stream o. ä.;
        // ohne das käme ein Download, und das „neue Tab“ bliebe in der installierten App (PWA) ein leeres Fenster.
        m = Path.GetExtension(name).ToLowerInvariant() switch
        {
            ".pdf" => "application/pdf", ".jpg" or ".jpeg" => "image/jpeg", ".png" => "image/png", ".gif" => "image/gif", ".webp" => "image/webp",
            ".mp3" => "audio/mpeg", ".m4a" => "audio/mp4", ".ogg" or ".opus" => "audio/ogg", ".wav" => "audio/wav", ".mp4" or ".m4v" => "video/mp4", ".webm" => "video/webm",
            _ => m,
        };
        return Shown(m) ? m : null;
    }

    // [feature:junklock]
    /// <summary>Junk wie in der Leseansicht: im Junk-Ordner oder Spamwert über der Grenze. Dann sind Anhänge und alles, was die Mail
    /// weiterverwendet (Ablage, DMS, Notiz, Haushalt, Weiterleiten, Einladung beantworten, Abmelden), gesperrt - bis „Kein Junk“.</summary>
    internal static bool Junk(UserSpace space, string acc, string folder, uint uid) =>
        Features.On(Features.JunkLock) && (MailStore.Folder(space.Db, acc, folder)?.Special == "junk"
            || (MailStore.Row(space.Db, acc, folder, uid) is { } row && row.Spam >= space.Settings.Spam.SpamCutoff));

    // [/feature:junklock]
    private static List<SmartCardItem> SmartOf(UserSpace space, MimeMessage message) =>
        SmartMail.Extract(message, space.Zone, DateTime.UtcNow)
            .Select(i => new SmartCardItem(i.Kind, i.Title, i.Start, i.End, i.AllDay, i.Location, i.Details, SmartMail.InCalendar(space.Db, i))).ToList();

    /// <summary>Lieferung, Buchung und Einladung zur Mail. Scheitert die Auswertung, fehlt die Angabe, und die Oberfläche fragt einzeln nach.</summary>
    private static MailCards? CardsOf(UserSpace space, MimeMessage message)
    {
        try { return new MailCards(SmartOf(space, message), Invites.Read(space, message)); }
        catch (Exception) { return null; }
    }

    // [feature:junklock]
    internal const string JunkLockedText = "Bei Junk-Mails sind Anhänge und diese Aktion gesperrt. Mit „Kein Junk“ wird die Mail freigegeben.";
    internal static IResult JunkLocked() => Results.Json(new { error = JunkLockedText, junk = true }, statusCode: 403);
    // [/feature:junklock]

    /// <summary>Wie Load, verschlüsselte Mails entschlüsselt (Kennung pgpdecrypt) - zum Anzeigen und Weiterverwenden durch den Benutzer.</summary>
    internal static async Task<MimeMessage> LoadOpen(UserSpace space, MailAccount account, string folder, uint uid, ImapPool pool, CancellationToken ct)
    {
        var m = OpenPgpDecrypt.Open(space.Db, await Load(space, account, folder, uid, pool, ct));
        // Beim Eingang sah der Virenscanner nur Geheimtext
        if (OpenPgpDecrypt.Of(m) is { State: "ok" }) await MailVirus.CheckOpenedAsync(space, account, folder, uid, m, ct);
        return m;
    }

    internal static async Task<MimeMessage> Load(UserSpace space, MailAccount account, string folder, uint uid, ImapPool pool, CancellationToken ct)
    {
        if (MailStore.Raw(space.Db, account.Id, folder, uid) is { } raw) return MimeMessage.Load(new MemoryStream(raw));
        return await pool.UseAsync(account, ImapPool.Ui, async c =>
        {
            var f = await c.GetFolderAsync(folder, ct);
            await f.OpenAsync(FolderAccess.ReadOnly, ct);
            return await MailSync.Fetch(f, space, account, new UniqueId(uid), ct)
                   ?? throw new KeyNotFoundException("Die Mail gibt es auf dem Server nicht mehr.");
        }, ct);
    }

    /// <summary>Per SMTP senden, danach Kopie in Gesendet, Original markieren, Entwurf weg, Empfaenger merken.
    /// Ab dem SMTP-Versand ist die Mail draussen - was danach scheitert, kommt nur als Warnung zurueck.
    /// handing: unmittelbar vor der Übergabe an den Mailserver, wenn Verbindung und Anmeldung stehen.</summary>
    internal static async Task<List<string>> Deliver(UserSpace space, MailAccount account, MailAccount source, MailCompose.Draft draft,
        MimeMessage message, ImapPool pool, MailSync sync, ILogger? log, CancellationToken ct, Action? handing = null)
    {
        using (var smtp = await ImapPool.SmtpAsync(account, ct))
        {
            // Antwort des Mailservers festhalten: "250 ... queued as ..." heisst angenommen - mehr kann der Absender nicht wissen
            smtp.MessageSent += (_, e) => log?.LogInformation("Senden {Account}: Mailserver hat angenommen ({Count} Empfänger): {Response}",
                LogNames.Of(space, account), message.To.Mailboxes.Count() + message.Cc.Mailboxes.Count() + message.Bcc.Mailboxes.Count(), e.ResponseText);
            handing?.Invoke();
            await smtp.SendAsync(message, ct);
            // Angenommen ist sie: Ein Fehler beim Abmelden darf nicht wie eine nicht gesendete Mail aussehen
            try { await smtp.DisconnectAsync(true, ct); }
            catch (Exception ex) { log?.LogInformation("Senden {Account}: Abmelden beim Mailserver: {Error}", LogNames.Of(space, account), ex.Message); }
        }

        // Ab hier ist die Mail gesendet - scheitert der Rest, nur eine Warnung, kein Fehler
        // (sonst sendet ein erneuter Klick sie ein zweites Mal)
        var warnings = new List<string>();
        async Task After(string what, Func<Task> step)
        {
            try { await step(); }
            catch (Exception ex)
            {
                warnings.Add(what + ": " + ex.Message);
                log?.LogWarning("Senden {Account}: {What} fehlgeschlagen: {Error}", LogNames.Of(space, account), what, ex.Message);
            }
        }

        if (SecurityMails.SavesCopy(space.Db, account, message))
            await After("Kopie in Gesendet", () => pool.UseAsync(account, ImapPool.Ui, async c =>
            {
                if (await MailSync.Special(c, space, account, "sent", CancellationToken.None) is not { } sent) return;
                message.Bcc.Clear();
                await sent.AppendAsync(new AppendRequest(message, MessageFlags.Seen), CancellationToken.None);
                // Inhalt merken: kommt die Kopie beim Abgleich an, liegt sie gleich vollstaendig hier
                SentCache.Remember(space.User.Id, account.Id, sent.FullName, message, account.MaxCachedMb * 1024L * 1024L);
                sync.Kick(space.User.Id, account.Id, sent.FullName);
            }, CancellationToken.None));

        // Original und alter Entwurf liegen im Quellkonto
        var original = OriginalOf(space, source, draft);
        if (draft.ReplyFolder is { } rf && draft.ReplyUid is uint ru)
            await After("Als beantwortet markieren", () => pool.UseAsync(original, ImapPool.Ui, async c =>
            {
                var f = await c.GetFolderAsync(rf, CancellationToken.None);
                await f.OpenAsync(FolderAccess.ReadWrite, CancellationToken.None);
                await f.StoreAsync(new[] { new UniqueId(ru) }, new StoreFlagsRequest(StoreAction.Add, MessageFlags.Answered) { Silent = true }, CancellationToken.None);
                MailStore.SetFlag(space.Db, original.Id, rf, new[] { ru }, "answered", true);
            }, CancellationToken.None));
        // Antwort mit Anhängen der Ursprungsmail: nur „beantwortet“, nicht auch „weitergeleitet“
        if (draft.ForwardFolder is { } ff && draft.ForwardUid is uint fu && MarksForwarded(draft))
            await After("Als weitergeleitet markieren", () => pool.UseAsync(original, ImapPool.Ui, async c =>
            {
                var f = await c.GetFolderAsync(ff, CancellationToken.None);
                await f.OpenAsync(FolderAccess.ReadWrite, CancellationToken.None);
                await f.StoreAsync(new[] { new UniqueId(fu) }, new StoreFlagsRequest(StoreAction.Add, MessageFlags.None) { Silent = true, Keywords = { "$Forwarded" } }, CancellationToken.None);
                MailStore.SetFlag(space.Db, original.Id, ff, new[] { fu }, "forwarded", true);
            }, CancellationToken.None));
        if (draft.DraftUid != null || DraftMessageId(draft.DraftId, null) != null)
            await After("Entwurf löschen", () => pool.UseAsync(source, ImapPool.Ui, async c =>
            {
                // Auch Entwürfe mit derselben Kennung, die ein anderer Tab abgelegt hat
                var gone = DraftMessageId(draft.DraftId, null) is { } mid && await MailSync.Special(c, space, source, "drafts", CancellationToken.None) is { } drafts
                    ? await RemoveDraftsById(c, space, source, drafts, mid, null, CancellationToken.None, all: true)
                    : new List<uint>();
                if (draft.DraftUid is uint du && !gone.Contains(du)) await RemoveDraft(c, space, source, du, CancellationToken.None);
                MailDraftParts.ForgetLinks(space.Db, DraftMessageId(draft.DraftId, null));
            }, CancellationToken.None));

        await After("Empfänger merken", () => { Pim.ContactStore.RememberRecipients(space, message); return Task.CompletedTask; });
        return warnings;
    }

    /// <summary>Fahne/gelesen: sofort in der Datenbank, zum IMAP-Server im Hintergrund.</summary>
    internal static void SetFlags(UserSpace space, MailAccount account, MailOutbox outbox, string folder, List<uint> uids,
        bool? seen, bool? flagged)
    {
        if (seen is bool s2) MailStore.SetFlag(space.Db, account.Id, folder, uids, "seen", s2);
        if (flagged is bool f2) MailStore.SetFlag(space.Db, account.Id, folder, uids, "flagged", f2);
        outbox.Enqueue(space, account, folder, uids, removes: false, "flags", async (c, ct) =>
        {
            var f = await c.GetFolderAsync(folder, ct);
            await f.OpenAsync(FolderAccess.ReadWrite, ct);
            var ids = uids.Select(u => new UniqueId(u)).ToList();
            if (seen is bool s)
                await f.StoreAsync(ids, new StoreFlagsRequest(s ? StoreAction.Add : StoreAction.Remove, MessageFlags.Seen) { Silent = true }, ct);
            if (flagged is bool fl)
                await f.StoreAsync(ids, new StoreFlagsRequest(fl ? StoreAction.Add : StoreAction.Remove, MessageFlags.Flagged) { Silent = true }, ct);
        });
    }

    /// <summary>Im Junk-Ordner gelöschte Mails als Junk lernen (JunkLearn.LearnDeleted). Lernen ist Zugabe - das Löschen darf
    /// daran nicht scheitern.</summary>
    private static async Task LearnDeletedJunk(UserSpace space, MailAccount account, string folder, List<uint> uids, ImapPool pool, CancellationToken ct)
    {
        foreach (var uid in uids)
            try { JunkLearn.LearnDeleted(space, await Load(space, account, folder, uid, pool, ct)); }
            catch (Exception) { }
    }

    /// <summary>Verschieben: sofort aus dem Ordner in der Datenbank, zum IMAP-Server im Hintergrund;
    /// danach holt der Sync die Mail im Zielordner.</summary>
    /// <summary>Message-IDs für „Rückgängig“: ohne spitze Klammern, ohne Leeres und Ungültiges (Leerzeichen, Steuerzeichen, zu lang),
    /// jede einmal, höchstens 1000.</summary>
    internal static List<string> UndoMessageIds(IEnumerable<string?>? ids) =>
        (ids ?? []).Select(x => x?.Trim().Trim('<', '>') ?? "")
            .Where(x => x.Length is > 0 and <= 250 && x.All(ch => ch > ' ' && ch < (char)127 && ch != '"' && ch != '\\'))
            .Distinct(StringComparer.Ordinal).Take(1000).ToList();

    /// <summary>Kennung junkread: Mails, die Junk verlassen, wieder als ungelesen markieren (wenn gewünscht).</summary>
    internal static void UnreadIfWanted(UserSpace space, MailAccount account, MailOutbox outbox, string folder, List<uint> uids)
    {
        if (Features.On(Features.JunkRead) && space.Settings.Spam.JunkRestoreUnread) SetFlags(space, account, outbox, folder, uids, seen: false, flagged: null);
    }

    internal static void Move(UserSpace space, MailAccount account, MailOutbox outbox, MailSync sync,
        string folder, List<uint> uids, string target)
    {
        MailStore.Delete(space.Db, account.Id, folder, uids);
        sync.Touch(space.User.Id);
        outbox.Enqueue(space, account, folder, uids, removes: true, "move", async (c, ct) =>
        {
            var f = await c.GetFolderAsync(folder, ct);
            await f.OpenAsync(FolderAccess.ReadWrite, ct);
            await f.MoveToAsync(uids.Select(u => new UniqueId(u)).ToList(), await c.GetFolderAsync(target, ct), ct);
        }, after: () => sync.Kick(space.User.Id, account.Id, target));
    }

    /// <summary>
    /// Feste Kennung eines Entwurfs als Message-ID (ohne spitze Klammern): eine vollständige Message-ID bleibt, eine Zufallskennung des Web
    /// bekommt die Domain der neu erzeugten (generated). Ungültiges oder Leeres: null.
    /// </summary>
    internal static string? DraftMessageId(string? draftId, string? generated)
    {
        var id = draftId?.Trim().Trim('<', '>');
        if (string.IsNullOrEmpty(id) || id.Length > 250
            || !id.All(ch => ch > ' ' && ch < (char)127 && "<>\"\\(),;:[]".IndexOf(ch) < 0)) return null;
        var at = id.IndexOf('@');
        if (at >= 0) return at > 0 && at == id.LastIndexOf('@') && at < id.Length - 1 ? id : null;
        if (generated == null) return null;
        var g = generated.Trim('<', '>');
        var domain = g.Contains('@') ? g[(g.LastIndexOf('@') + 1)..] : "";
        return domain.Length == 0 ? null : $"{id}.draft@{domain}";
    }

    /// <summary>Welche gefundenen Entwürfe mit derselben Kennung wegfallen: alle älteren als der eigene (UIDs steigen im Ordner); ist der
    /// eigene unbekannt (Server ohne UIDPLUS), alle außer dem neuesten; all: alle (nach dem Senden).</summary>
    internal static List<uint> StaleDrafts(IEnumerable<uint> found, uint? mine, bool all = false)
    {
        var list = found.Distinct().Order().ToList();
        if (all) return list;
        return mine is uint m ? list.Where(u => u < m).ToList() : list.Take(Math.Max(0, list.Count - 1)).ToList();
    }

    /// <summary>Entwürfe mit dieser Message-ID im Entwürfe-Ordner löschen (siehe <see cref="StaleDrafts"/>); zurück: die gelöschten UIDs.</summary>
    private static async Task<List<uint>> RemoveDraftsById(ImapClient c, UserSpace space, MailAccount account, IMailFolder drafts, string? messageId,
        uint? mine, CancellationToken ct, bool all = false)
    {
        if (string.IsNullOrEmpty(messageId)) return new();
        await drafts.OpenAsync(FolderAccess.ReadWrite, ct);
        var found = await drafts.SearchAsync(MailKit.Search.SearchQuery.HeaderContains("Message-ID", messageId), ct);
        var stale = StaleDrafts(found.Select(u => u.Id), mine, all);
        if (stale.Count == 0) return stale;
        await ExpungeOnly(c, drafts, stale.Select(u => new UniqueId(u)).ToList(), ct);
        MailStore.Delete(space.Db, account.Id, drafts.FullName, stale);
        return stale;
    }

    private static async Task RemoveDraft(ImapClient c, UserSpace space, MailAccount account, uint? uid, CancellationToken ct)
    {
        if (uid is not uint du) return;
        if (await MailSync.Special(c, space, account, "drafts", ct) is not { } drafts) return;
        await drafts.OpenAsync(FolderAccess.ReadWrite, ct);
        await ExpungeOnly(c, drafts, new[] { new UniqueId(du) }, ct);
        MailStore.Delete(space.Db, account.Id, drafts.FullName, new[] { du });
    }

    /// <summary>Genau diese Mails endgueltig loeschen (Ordner zum Schreiben offen). Ohne UIDPLUS
    /// loescht EXPUNGE alles mit \Deleted - auch, was ein anderes Programm nur markiert hat. Deren
    /// Markierung daher kurz wegnehmen und danach wieder setzen.</summary>
    private static async Task ExpungeOnly(ImapClient c, IMailFolder f, IList<UniqueId> uids, CancellationToken ct)
    {
        if (uids.Count == 0) return;
        if (c.Capabilities.Contains(MailKit.Net.Imap.ImapCapability.UidPlus))
        {
            await f.StoreAsync(uids, new StoreFlagsRequest(StoreAction.Add, MessageFlags.Deleted) { Silent = true }, ct);
            await f.ExpungeAsync(uids, ct);
            return;
        }
        var mine = uids.Select(u => u.Id).ToHashSet();
        var others = (await f.SearchAsync(MailKit.Search.SearchQuery.Deleted, ct)).Where(u => !mine.Contains(u.Id)).ToList();
        if (others.Count > 0)
            await f.StoreAsync(others, new StoreFlagsRequest(StoreAction.Remove, MessageFlags.Deleted) { Silent = true }, ct);
        try
        {
            await f.StoreAsync(uids, new StoreFlagsRequest(StoreAction.Add, MessageFlags.Deleted) { Silent = true }, ct);
            await f.ExpungeAsync(ct);
        }
        finally
        {
            // UIDs bleiben beim Loeschen anderer Mails gleich. Auch bei Abbruch wieder setzen.
            if (others.Count > 0 && c.IsConnected)
                await f.StoreAsync(others, new StoreFlagsRequest(StoreAction.Add, MessageFlags.Deleted) { Silent = true }, CancellationToken.None);
        }
    }

    /// <summary>Verschlüsselt senden? Ohne Angabe (App) wie die beantwortete oder weitergeleitete Mail - das Zitat ginge sonst offen hinaus.</summary>
    private static async Task<bool> Encrypts(UserSpace space, MailAccount source, MailCompose.Draft d, ImapPool pool, CancellationToken ct)
    {
        if (!OpenPgpEncrypt.On) return false;
        if (d.Encrypt is bool chosen) return chosen;
        // Ohne eigenen Schlüssel ließ sich nichts entschlüsseln
        if (OpenPgpKeys.Secrets(space.Db).Count == 0) return false;
        async Task<bool> Was(string folder, uint uid) => OpenPgpDecrypt.Of(await LoadOpen(space, source, folder, uid, pool, ct)) is { State: "ok" };
        foreach (var (folder, uid) in new[] { (d.ReplyFolder, d.ReplyUid), (d.ForwardFolder, d.ForwardUid) })
        {
            if (folder == null || uid is not uint u) continue;
            try { if (await Was(folder, u)) return true; }
            // Aus dem Postausgang der App kommt die Antwort womöglich erst, wenn die Mail schon verschoben ist
            catch (KeyNotFoundException) when (!string.IsNullOrEmpty(d.InReplyTo) && MailStore.ByMessageId(space.Db, source.Id, d.InReplyTo) is { } row
                && (row.Folder != folder || row.Uid != u)) { if (await Was(row.Folder, (uint)row.Uid)) return true; }
            catch (KeyNotFoundException) { /* die Mail gibt es nicht mehr */ }
        }
        return false;
    }

    /// <summary>Konto der Original-Mail und des alten Entwurfs - ohne Angabe das Absenderkonto.</summary>
    private static MailAccount SourceOf(UserSpace space, MailAccount sender, MailCompose.Draft d) =>
        string.IsNullOrEmpty(d.SourceAccount) || d.SourceAccount == sender.Id ? sender : space.Account(d.SourceAccount);

    // [feature:mailreplyatt]
    /// <summary>Konto der beantworteten oder weitergeleiteten Mail: OriginalAccount, sonst das Quellkonto. Anhänge und Kennzeichen der
    /// Ursprungsmail gehören dorthin, auch wenn der Entwurf schon in einem anderen Postfach liegt.</summary>
    internal static MailAccount OriginalOf(UserSpace space, MailAccount source, MailCompose.Draft d) =>
        Features.On(Features.MailReplyAtt) && !string.IsNullOrEmpty(d.OriginalAccount) && d.OriginalAccount != source.Id
            ? space.Settings.MailAccounts.FirstOrDefault(a => a.Id == d.OriginalAccount) ?? source : source;

    /// <summary>Gilt die Ursprungsmail nach dem Senden als weitergeleitet? Nicht bei einer Antwort (ReplyUid), auch wenn ihre Anhänge mitgehen.</summary>
    internal static bool MarksForwarded(MailCompose.Draft d) =>
        d.ForwardFolder != null && d.ForwardUid != null && !(d.ReplyUid != null && Features.On(Features.MailReplyAtt));
    // [feature:mailreplyatt:else]
    // internal static MailAccount OriginalOf(UserSpace space, MailAccount source, MailCompose.Draft d) => source;
    // internal static bool MarksForwarded(MailCompose.Draft d) => d.ForwardFolder != null && d.ForwardUid != null;
    // [/feature:mailreplyatt]

    private static async Task<(MailCompose.Draft, List<IFormFile>)> ReadDraft(HttpRequest request, CancellationToken ct)
    {
        var form = await request.ReadFormAsync(ct);
        var draft = JsonSerializer.Deserialize<MailCompose.Draft>(form["json"].ToString(), new JsonSerializerOptions(JsonSerializerDefaults.Web))
            ?? throw new ArgumentException("json fehlt");
        var files = form.Files.ToList();
        // Grosse Anhaenge kommen vorab in Stuecken (Feld „upload“: Kennungen fertiger Upload-Sitzungen), nicht im Formular
        if (form["upload"] is { Count: > 0 } ids)
        {
            var http = request.HttpContext;
            await foreach (var part in DmOffice.Dav.FilesApi.SessionParts(http.Space().Db, ids, ct))
            {
                // Auf eine Zwischendatei, die mit dem Ende der Anfrage verschwindet - so liegt die Datei nicht ganz im Speicher
                var tmp = new FileStream(Path.GetTempFileName(), FileMode.Create, FileAccess.ReadWrite, FileShare.None, 81920, FileOptions.DeleteOnClose);
                http.Response.RegisterForDispose(tmp);
                await part.Body.CopyToAsync(tmp, ct);
                files.Add(new FormFile(tmp, 0, tmp.Length, "files", part.FileName)
                    { Headers = new HeaderDictionary(), ContentType = part.ContentType ?? "application/octet-stream" });
            }
        }
        return (draft, files);
    }

    /// <summary>Lädt ein Bild aus einer Mail des Benutzers für <see cref="MailDraftParts.EmbedPartImages"/>; null: gibt es nicht, gesperrt oder kein Bild.</summary>
    private static Func<string, string, uint, int, Task<MimePart?>> PartImages(UserSpace space, ImapPool pool, CancellationToken ct) => async (acc, folder, uid, index) =>
    {
        try
        {
            if (Junk(space, acc, folder, uid)) return null; // [feature:junklock]
            var m = await LoadOpen(space, space.Account(acc), folder, uid, pool, ct);
            if (MailVirus.Of(space.Db, MailVirus.KeyOf(m, acc, folder, uid)) != null) return null;
            var parts = MailCompose.Parts(m);
            return index >= 0 && index < parts.Count && parts[index].ContentType.MimeType.ToLowerInvariant() is "image/png" or "image/jpeg" or "image/jpg" or "image/gif" or "image/webp"
                ? parts[index] : null;
        }
        catch (Exception e) when (e is not OperationCanceledException) { return null; }
    };

    private static async Task<List<(string, string, byte[])>> Attachments(UserSpace space, MailAccount account,
        MailCompose.Draft d, List<IFormFile> files, ImapPool pool, CancellationToken ct, ServerConfig? config = null)
    {
        var result = new List<(string, string, byte[])>();
        foreach (var file in files)
        {
            using var ms = new MemoryStream();
            await file.CopyToAsync(ms, ct);
            result.Add((file.FileName, file.ContentType ?? "application/octet-stream", ms.ToArray()));
        }
        // [feature:junklock]
        if (d.ForwardFolder != null && d.ForwardUid is uint fj && (d.ForwardAsAttachment || d.ForwardAttachments.Count > 0) && Junk(space, account.Id, d.ForwardFolder, fj))
            throw new InvalidOperationException(JunkLockedText);
        // [/feature:junklock]
        if (d.ForwardFolder != null && d.ForwardUid is uint fa && d.ForwardAsAttachment)
        {
            var original = await Load(space, account, d.ForwardFolder, fa, pool, ct);
            using var ms = new MemoryStream();
            await original.WriteToAsync(ms, ct);
            var name = string.Concat((string.IsNullOrWhiteSpace(original.Subject) ? "Nachricht" : original.Subject).Split(Path.GetInvalidFileNameChars()));
            result.Add(((name.Length > 80 ? name[..80] : name) + ".eml", "message/rfc822", ms.ToArray()));
        }
        if (d.ForwardFolder != null && d.ForwardUid is uint fu && d.ForwardAttachments.Count > 0)
        {
            var original = await LoadOpen(space, account, d.ForwardFolder, fu, pool, ct);
            var parts = MailCompose.Parts(original);
            foreach (var i in d.ForwardAttachments.Where(i => i >= 0 && i < parts.Count))
                result.Add((parts[i].FileName ?? $"anhang-{i}", parts[i].ContentType.MimeType, MailCompose.Decode(parts[i])));
            // Angehängte Mails eines Entwurfs, der weitergeleitet wird
            var mails = MailCompose.MailParts(original);
            foreach (var i in d.ForwardAttachments.Select(i => i - MailCompose.MailPartBase).Where(i => i >= 0 && i < mails.Count))
                result.Add((MailCompose.MailPartName(mails[i]), "message/rfc822", MailCompose.Decode(mails[i])));
        }
        // Aus der Dateiablage: nur eigene Dateien, bei abgeschalteter Dateiablage nur der notizi-Ordner
        long fromFiles = 0;
        foreach (var raw in d.FilePaths.Distinct())
        {
            // Foto aus einem Galerie-Ordner (externer Ordner, „ext:Quelle/Pfad“): vom externen Ordner gelesen
            if (raw.StartsWith("ext:") && config != null)
            {
                var (src, rel) = DmOffice.Gallery.GalleryFolders.Resolve(space, config, raw[4..]);
                var (driver, _) = DmOffice.Storage.ExternalFolders.Open(space, config, src.Mount);
                using (driver)
                {
                    await using var es = await driver.OpenReadAsync(rel, ct);
                    // Höchstens, was noch bis zur Grenze passt - nicht erst alles lesen und dann zählen
                    byte[] edata;
                    try { edata = await DmOffice.Core.ReadLimit.ReadAllAsync(es, MaxFilesAttached - fromFiles, ct); }
                    catch (DmOffice.Core.ReadLimit.TooLargeException) { edata = []; fromFiles = MaxFilesAttached + 1; }
                    fromFiles += edata.Length;
                    if (fromFiles > MaxFilesAttached) throw new ArgumentException($"Zusammen höchstens {MaxFilesAttached / 1024 / 1024} MB aus der Dateiablage - für Größeres einen Link teilen.");
                    var ename = rel[(rel.LastIndexOf('/') + 1)..];
                    result.Add((ename, Dav.DavServer.Mime(ename), edata));
                }
                continue;
            }
            // Dokument aus dem DMS (Kennung maildms, „dms:Nummer“): die abgelegte Datei, auch aus einem externen Ordner; nur der offene Bereich
            if (raw.StartsWith("dms:") && Features.On(Features.MailDms))
            {
                if (!Features.On(Features.Dms)) throw new ArgumentException("Ein Dokument aus dem DMS gibt es nicht mehr.");
                if (!long.TryParse(raw[4..], out var docId) || DmOffice.Dms.DmsHost.Current is not { } host) throw new ArgumentException($"Dokument nicht gefunden: {raw}");
                DmOffice.Dms.DmsDoc doc;
                try { doc = DmOffice.Dms.Dms.Get(space.Db, docId); } catch (KeyNotFoundException) { throw new ArgumentException("Ein Dokument aus dem DMS gibt es nicht mehr."); }
                if (!DmOffice.Dms.DmsImport.IsPlaced(doc)) throw new ArgumentException($"„{doc.Title}“ ist im DMS noch nicht fertig abgelegt.");
                byte[] data;
                try { data = await DmOffice.Dms.DmsImport.ReadFileAsync(space, host, space.Db, doc, ct); }
                catch (Exception e) when (e is IOException or InvalidOperationException or UnauthorizedAccessException or HttpRequestException)
                { throw new ArgumentException($"„{doc.Title}“ lässt sich gerade nicht lesen."); }
                fromFiles += data.Length;
                if (fromFiles > MaxFilesAttached) throw new ArgumentException($"Zusammen höchstens {MaxFilesAttached / 1024 / 1024} MB aus der Dateiablage - für Größeres einen Link teilen.");
                var dname = Path.GetFileName(doc.Path ?? doc.OriginalName);
                result.Add((dname, doc.Mime ?? Dav.DavServer.Mime(dname), data));
                continue;
            }
            var path = Dav.FileStore.Normalize(raw);
            var entry = Dav.FileStore.Get(space.Db, path);
            if (entry == null || entry.IsDir) throw new ArgumentException($"Datei nicht gefunden: {raw}");
            fromFiles += entry.Size;
            if (fromFiles > MaxFilesAttached) throw new ArgumentException($"Zusammen höchstens {MaxFilesAttached / 1024 / 1024} MB aus der Dateiablage - für Größeres einen Link teilen.");
            using var stream = Dav.FileStore.OpenRead(space.Db, path);
            using var ms = new MemoryStream();
            await stream.CopyToAsync(ms, ct);
            result.Add((entry.Name, entry.Mime ?? Dav.DavServer.Mime(entry.Name), ms.ToArray()));
        }
        return result;
    }

    /// <summary>Hoechstens so viel aus der Dateiablage je Mail (die meisten Anbieter nehmen nicht mehr an).</summary>
    private const long MaxFilesAttached = 40L * 1024 * 1024;

    private static MessageDto Detail(string acc, string folder, uint uid, MimeMessage m, bool images, MailRow row, bool trusted = false, bool junk = false, UserDb? db = null)
    {
        var parts = MailCompose.Parts(m);
        string PartUrl(int i) => $"/api/mail/{Uri.EscapeDataString(acc)}/part?folder={Uri.EscapeDataString(folder)}&uid={uid}&index={i}";

        var cids = new HashSet<int>();
        var inline = MailCompose.InlineSequence(m, parts, cids);
        var plain = inline == null && m.HtmlBody == null && m.TextBody != null;
        var rawHtml = inline ?? m.HtmlBody ?? (m.TextBody is { } t ? MailHtml.FromText(t) : "");
        var sanitized = MailHtml.Sanitize(rawHtml, images, cid =>
        {
            // Bilder aus InlineSequence (ohne eigene Content-ID): Nummer des Teils
            if (cid.StartsWith(MailCompose.SequencePart, StringComparison.Ordinal) && int.TryParse(cid[MailCompose.SequencePart.Length..], out var n) && n >= 0 && n < parts.Count)
                return PartUrl(n);
            var i = parts.FindIndex(p => p.ContentId != null && p.ContentId.Trim('<', '>') == cid);
            if (i < 0) return null;
            cids.Add(i);
            return PartUrl(i);
        }, junk, Features.On(Features.MailTrackers));

        var attachments = parts.Select((p, i) => new AttachmentDto(i,
                p.FileName ?? p.ContentType.Name ?? (p.ContentType.MimeType == "message/rfc822" ? "Nachricht.eml" : $"Teil {i + 1}"),
                p.ContentType.MimeType, Size(p), cids.Contains(i)))
            .Where(a => !a.Inline && a.Mime != "application/pgp-signature")
            .Where(a => db == null || !Features.On(Features.Pgp) || !OpenPgpMail.HiddenKey(db, m, parts[a.Index], junk))
            .ToList();

        return new MessageDto(acc, uid, folder, m.Subject ?? "", Addrs(m.From).FirstOrDefault(), Addrs(m.To), Addrs(m.Cc),
            Addrs(m.Bcc), Addrs(m.ReplyTo), m.Date, sanitized.Html, sanitized.HasRemoteImages, MailStore.BodyText(m),
            attachments, m.MessageId, m.InReplyTo, m.References.ToList(), row.Seen, row.Flagged, row.Spam, row.Cached, images, trusted,
            Unsubscribe.Offer(m), junk, ListId: m.Headers[HeaderId.ListId], Pgp: Features.On(Features.Pgp) ? OpenPgpMail.Hint(m) : null, Plain: plain && Features.On(Features.MailPlain), Encrypted: OpenPgpDecrypt.Of(m)?.State)
        {
            Trackers = Features.On(Features.MailTrackers) ? new TrackerInfo(sanitized.Trackers, sanitized.CleanedLinks) : null,
            // Eine reine Textmail verliert dabei nichts
            TextOnly = sanitized.TextOnly && !plain,
        };
    }

    private static long Size(MimePart p)
    {
        try
        {
            var stream = p.Content?.Stream;
            if (stream == null || !stream.CanSeek) return 0;
            return p.ContentTransferEncoding == ContentEncoding.Base64 ? stream.Length * 3 / 4 : stream.Length;
        }
        catch { return 0; }
    }

    private static List<Addr> Addrs(InternetAddressList? list) =>
        list?.Mailboxes.Select(a => new Addr(string.IsNullOrEmpty(a.Name) ? null : a.Name, a.Address)).ToList() ?? new();
}
