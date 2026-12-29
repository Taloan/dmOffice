namespace DmOffice.Core;

public enum Security { Ssl, StartTls, None }

/// <summary>Anmeldung am Mailserver: Passwort oder OAuth2 bei Microsoft (private Konten, Mail/MicrosoftOAuth.cs).</summary>
public enum MailAuth { Password, Microsoft }

public sealed class MailAccount
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public string DisplayName { get; set; } = "";

    public string ImapHost { get; set; } = "";
    public int ImapPort { get; set; } = 993;
    public Security ImapSecurity { get; set; } = Security.Ssl;
    public string ImapUser { get; set; } = "";
    public string? ImapPassword { get; set; }
    public MailAuth Auth { get; set; } = MailAuth.Password;
    /// <summary>Bei Auth = Microsoft: Refresh-Token, gilt fuer IMAP und SMTP. Nie an die Oberflaeche.</summary>
    public string? OAuthRefreshToken { get; set; }
    /// <summary>Nur in Anfragen der Oberflaeche: abgeschlossene Microsoft-Anmeldung, deren Token das Konto
    /// bekommen soll. Wird nicht gespeichert.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public string? OAuthFlow { get; set; }
    /// <summary>Bei Auth = Microsoft: Refresh-Token fuer Microsoft Graph (Kalender, Kontakte, Aufgaben). Nie an die Oberflaeche.</summary>
    public string? GraphRefreshToken { get; set; }
    /// <summary>Welche Bereiche mit Microsoft abgeglichen werden (Pim/Graph.cs).</summary>
    public bool GraphCalendars { get; set; }
    public bool GraphContacts { get; set; }
    public bool GraphTasks { get; set; }

    public string SmtpHost { get; set; } = "";
    public int SmtpPort { get; set; } = 465;
    public Security SmtpSecurity { get; set; } = Security.Ssl;
    /// <summary>Leer: dieselbe Anmeldung wie IMAP.</summary>
    public string SmtpUser { get; set; } = "";
    public string? SmtpPassword { get; set; }

    /// <summary>Sprache der Mails aus diesem Konto: "de" oder "en" - fuer AW/Re, WG/Fwd,
    /// Zitatkopf und Rechtschreibpruefung.</summary>
    public string Language { get; set; } = "de";

    /// <summary>HTML, wird beim Verfassen unter den Text gesetzt.</summary>
    public string Signature { get; set; } = "";
    /// <summary>Selbstsignierte Zertifikate annehmen (Server im eigenen Netz).</summary>
    public bool AcceptAnyCertificate { get; set; }
    /// <summary>
    /// Selbst festgelegte Sonderordner (Art → Ordnerpfad beim Anbieter): sent, drafts, junk, trash, archive. Fehlt eine Art,
    /// erkennt dmOffice den Ordner selbst (Kennzeichnung des Servers, sonst der Name); leerer Pfad: keiner.
    /// </summary>
    public Dictionary<string, string>? FolderMap { get; set; }
    public static readonly string[] MappableFolders = ["sent", "drafts", "junk", "trash", "archive"];

    /// <summary>Gesendetes in "Gesendet" ablegen. Aus bei Anbietern, die das
    /// selbst tun (Gmail) - sonst liegt jede Mail doppelt da.</summary>
    public bool SaveSentCopy { get; set; } = true;

    /// <summary>Posteingang dieses Kontos in „Alle Posteingänge“ zeigen. Aus etwa für ein Sammelpostfach (Kennung „unifiedpick“).</summary>
    public bool InUnified { get; set; } = true;

    /// <summary>0: alles synchronisieren; sonst so viele Monate zurueck.</summary>
    public int SyncMonths { get; set; } = 12;
    /// <summary>Mails bis zu dieser Groesse kommen vollstaendig in die
    /// Datenbank (samt Anhaengen); groessere werden beim Oeffnen geholt.</summary>
    public int MaxCachedMb { get; set; } = 50;

    /// <summary>Speichermodus: "full" - alle Mails vollstaendig hier (wie bisher);
    /// "slim" - nur Kopfdaten, Flags und Vorschau immer, Inhalte und Anhaenge nur fuer
    /// die juengsten (SlimDays/SlimMb), aeltere werden beim Oeffnen geholt (MailCleanup.Slim).</summary>
    public string Storage { get; set; } = StorageFull;
    /// <summary>Schlank: Inhalte der Mails, die in so vielen Tagen kamen oder geoeffnet wurden.</summary>
    public int SlimDays { get; set; } = 30;
    /// <summary>Schlank: hoechstens so viel Mail (Groesse laut Server) vollstaendig hier.</summary>
    public int SlimMb { get; set; } = 200;

    public const string StorageFull = "full", StorageSlim = "slim";
    [System.Text.Json.Serialization.JsonIgnore] public bool Slim => Storage == StorageSlim;

    /// <summary>Papierkorb/Junk automatisch leeren: Mails, die laut Datum aelter als so
    /// viele Tage sind, endgueltig loeschen. 0: nie.</summary>
    public int TrashDays { get; set; }
    public int JunkDays { get; set; }

    /// <summary>Smart Inbox fuer dieses Konto (Einstellungen → Smart Inbox, „Gilt für“): Relevant/Sonstige, Termine aus Mails,
    /// Kategorien. Heisst aus Zeiten, als es nur den Prio-Posteingang gab, noch so.</summary>
    public bool FocusedInbox { get; set; } = true;

    // [feature:mailaccountoff]
    /// <summary>Von der Person deaktiviert (Kennung mailaccountoff): kein Abruf, kein Abgleich, kein Senden, nicht im Mailbereich.
    /// Mails, Ordner, Regeln und Einstellungen bleiben; nach dem Aktivieren holt der Abgleich ab dem gespeicherten Stand nur Neues.</summary>
    public bool Disabled { get; set; }
    /// <summary>Deaktiviert und der Schalter ist an.</summary>
    [System.Text.Json.Serialization.JsonIgnore] public bool Off => Disabled && Features.On(Features.MailAccountOff);
    // [/feature:mailaccountoff]

}

public sealed class RuleCondition
{
    /// <summary>from | to | subject | body | any | header:&lt;Name&gt;</summary>
    public string Field { get; set; } = "from";
    /// <summary>contains | equals | startsWith | endsWith | regex | notContains | domain (Absender oder Empfänger dieser Domain, samt Unterdomains)</summary>
    public string Op { get; set; } = "contains";
    public string Value { get; set; } = "";
}

public sealed class RuleAction
{
    /// <summary>move | copy | markRead | flag | category | delete | forward | redirect | trashAfter | destroyAfter | stop</summary>
    public string Type { get; set; } = "move";
    /// <summary>Ordner bei move/copy (mit Kennung ruleforward auch „Konto|Ordner“ eines anderen eigenen Kontos),
    /// Adressen bei forward/redirect, Tage bei trashAfter/destroyAfter.</summary>
    public string Value { get; set; } = "";
    // [feature:rulecopyread]
    /// <summary>Bei copy: die Kopie als gelesen ablegen (das Original bleibt, wie es ist).</summary>
    public bool Read { get; set; }
    // [/feature:rulecopyread]
}

public sealed class MailRule
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Name { get; set; } = "";
    public bool Enabled { get; set; } = true;
    /// <summary>Null: alle Konten.</summary>
    public string? AccountId { get; set; }
    /// <summary>all | any</summary>
    public string Match { get; set; } = "all";
    public List<RuleCondition> Conditions { get; set; } = new();
    public List<RuleAction> Actions { get; set; } = new();
}

/// <summary>
/// Ziel einer Weiterleitung oder Umleitung (Kennung ruleforward): dorthin geht erst etwas, wenn der Empfänger es per Link
/// oder Code bestätigt hat. Token und Code stehen nur als SHA-256 hier.
/// </summary>
public sealed class ForwardTarget
{
    /// <summary>Adresse in Kleinbuchstaben.</summary>
    public string Address { get; set; } = "";
    public bool Confirmed { get; set; }
    public DateTime? ConfirmedAt { get; set; }
    /// <summary>Letzte Bestätigungsmail.</summary>
    public DateTime? SentAt { get; set; }
    /// <summary>Link und Code gelten bis dahin.</summary>
    public DateTime? Expires { get; set; }
    public string? TokenHash { get; set; }
    public string? CodeHash { get; set; }
    /// <summary>Falsch eingegebene Codes seit der letzten Bestätigungsmail.</summary>
    public int CodeTries { get; set; }
    /// <summary>Versand der Bestätigungsmail gescheitert: warum.</summary>
    public string? Error { get; set; }
    /// <summary>Sprache der Bestätigungsseite (die des sendenden Kontos).</summary>
    public string Language { get; set; } = "de";
}

/// <summary>Kategorie einer Mail - auf dem Server ein IMAP-Schlagwort (Key), hier Name und Farbe.</summary>
public sealed class MailCategory
{
    /// <summary>IMAP-Schlagwort, nur a-z, 0-9 und _ (Atom nach RFC 3501).</summary>
    public string Key { get; set; } = "";
    public string Name { get; set; } = "";
    public string Color { get; set; } = "#0F6CBD";
    /// <summary>Lernt: dmOffice setzt diese Kategorie bei neu eingehenden Mails selbst und lernt aus Setzen/Entfernen (Mail/SmartInbox.cs).</summary>
    public bool Smart { get; set; }
    /// <summary>Mitgelieferte Kategorie: Voreinstellung (SmartInbox.Rules), solange nichts gelernt ist - "orders", "travel" ...</summary>
    public string? Preset { get; set; }
    /// <summary>Ohne Benachrichtigung: Eine neue Mail, deren Kategorien alle so stehen, meldet dmOffice nicht (Web, Push, App).</summary>
    public bool Quiet { get; set; }
}

/// <summary>Wonach ein Suchordner sucht - alles optional, mehrere Angaben gelten zusammen (UND).</summary>
public sealed class MailCriteria
{
    /// <summary>Suchbegriffe wie in der Suche, auch von:/an:/betreff:.</summary>
    public string? Text { get; set; }
    /// <summary>Nur diese Konten (Id). Leer: alle.</summary>
    public List<string>? Accounts { get; set; }
    /// <summary>Nur diese Ordner als "konto|pfad". Leer: alle.</summary>
    public List<string>? Folders { get; set; }
    /// <summary>Mindestens eine dieser Kategorien (IMAP-Schlagwort).</summary>
    public List<string>? Categories { get; set; }
    /// <summary>Nur die letzten N Tage.</summary>
    public int? Days { get; set; }
    /// <summary>Fester Zeitraum, ISO-Datum (yyyy-MM-dd), jeweils einschliesslich.</summary>
    public string? From { get; set; }
    public string? To { get; set; }
    public bool Unread { get; set; }
    public bool Flagged { get; set; }
    public bool Attachments { get; set; }
    /// <summary>Auch Papierkorb und Junk durchsuchen.</summary>
    public bool IncludeDeleted { get; set; }
    // [feature:catchalldomains]
    /// <summary>Nur Mails an diese Catchall-Aliase („x@domain“, „@domain“ für alle der Domain) - Ansicht „ca:“, nicht gespeichert.</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public List<string>? Aliases { get; set; }
    // [/feature:catchalldomains]
}

/// <summary>Gespeicherte Suche, die wie ein Ordner erscheint (virtuell - die Mails bleiben, wo sie sind).</summary>
public sealed class SearchFolder
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N")[..10];
    public string Name { get; set; } = "";
    public string Color { get; set; } = "#0F6CBD";
    public MailCriteria Criteria { get; set; } = new();
}

public sealed class SpamSettings
{
    public bool Enabled { get; set; } = true;
    /// <summary>Ab diesem Wert (0..1) Junk.</summary>
    public double SpamCutoff { get; set; } = 0.90;
    /// <summary>Ab diesem Wert "unsicher" - markiert, bleibt im Posteingang.</summary>
    public double HamCutoff { get; set; } = 0.20;
    /// <summary>Erst ab so vielen gelernten Mails je Seite wird verschoben.</summary>
    public int MinTrained { get; set; } = 10;
    /// <summary>Kontakte und Empfaenger gesendeter Mails sind sichere Absender: nie Junk (SafeSenders).</summary>
    public bool TrustKnown { get; set; } = true;
    /// <summary>Ihre neuen Mails als gut lernen.</summary>
    public bool LearnKnown { get; set; } = true;
    /// <summary>Globale Spamlisten (Mail/Blocklists.cs), Kennungen wie "zen", "dbl".</summary>
    public List<string> Lists { get; set; } = new();
    /// <summary>Spamlisten, deren Treffer die Mail gleich in Junk schieben.</summary>
    public List<string> ListsJunk { get; set; } = new();
    /// <summary>Alle wie viele Stunden aus dem Junk-Ordner des Mailanbieters lernen (0 = nie, 6, 24): was dort nach drei Tagen noch liegt, als Junk (JunkLearn).</summary>
    public int JunkFolderHours { get; set; } = 24;
    /// <summary>Archivieren lernt die Mail als „Kein Junk“ und nimmt die Markierung „unsicher“ weg.</summary>
    public bool LearnArchive { get; set; } = true;
    /// <summary>Beim gemeinsamen Junk-Wissen mitmachen (JunkPrints) - nur, wenn der Admin es eingeschaltet hat.</summary>
    public bool ShareJunk { get; set; } = true;
    // [feature:fraudshare]
    /// <summary>An „dmOffice Fraud &amp; Junk Prevention“ teilnehmen (Mail/FraudShare.cs): melden und die gemeinsame Liste nutzen. Geschaltet nur über
    /// /api/settings/fraud, nicht mit den übrigen Junk-Einstellungen.</summary>
    public bool FraudShare { get; set; }
    // [/feature:fraudshare]
    /// <summary>Kennung junkread: Was der Filter nach Junk verschiebt, gilt dort als gelesen.</summary>
    public bool JunkMarkRead { get; set; }
    /// <summary>Kennung junkread: Was aus Junk in einen anderen Ordner kommt (auch „Kein Junk“ in den Posteingang), gilt dort als ungelesen.</summary>
    public bool JunkRestoreUnread { get; set; }
}

public sealed class NotiziSettings
{
    public bool Enabled { get; set; }
    /// <summary>Das E2EE-Passwort, wie in notizi unter Einstellungen → Sync.</summary>
    public string? E2eePassword { get; set; }
    /// <summary>Wurzel des Abgleichs im eigenen WebDAV, z. B. "notizisync".</summary>
    public string Root { get; set; } = "notizisync";
    /// <summary>Ordner der Datenbank unter der Wurzel.</summary>
    public string DbFolder { get; set; } = "";
    public string? DbId { get; set; }
    /// <summary>Zu welcher Datenbank (Kennung) die Notizen hier gehoeren. Null: noch nie abgeglichen - dann
    /// gehen sie in die erste Datenbank. Sonst wandern sie nie in eine andere (siehe NotesSync.RunAsync).</summary>
    public string? LocalDbId { get; set; }
    public string? BlobKeyMark { get; set; }

    /// <summary>Andere Datenbank gewaehlt: Kennung vergessen, Herkunft der Notizen hier aber behalten.</summary>
    public void SwitchDb()
    {
        LocalDbId ??= DbId;
        DbId = null;
    }
}

public sealed class UserSettings
{
    public List<MailAccount> MailAccounts { get; set; } = new();
    /// <summary>Kennung des Standard-Mailkontos (neue Mails, Start-Posteingang, Versand aus anderen Bereichen).
    /// Null oder unbekannt: das erste Konto der Liste. Gilt nur mit Features.DefaultAccount.</summary>
    public string? DefaultMailAccount { get; set; }

    /// <summary>Konten, die abgerufen werden und im Mailbereich erscheinen (ohne deaktivierte).</summary>
    public List<MailAccount> ActiveMailAccounts() =>
        // [feature:mailaccountoff]
        MailAccounts.Where(a => !a.Off).ToList();
        // [feature:mailaccountoff:else]
        // MailAccounts;
        // [/feature:mailaccountoff]

    /// <summary>Kennungen der deaktivierten Konten (leer, wenn keines deaktiviert ist).</summary>
    public HashSet<string> OffMailAccountIds() =>
        // [feature:mailaccountoff]
        MailAccounts.Where(a => a.Off).Select(a => a.Id).ToHashSet();
        // [feature:mailaccountoff:else]
        // [];
        // [/feature:mailaccountoff]

    /// <summary>Das Standard-Mailkonto: das gewählte (Features.DefaultAccount), sonst das erste - jeweils unter den aktiven Konten.
    /// Null ohne (aktive) Konten.</summary>
    public MailAccount? DefaultAccount()
    {
        var active = ActiveMailAccounts();
        return (Features.On(Features.DefaultAccount) ? active.FirstOrDefault(a => a.Id == DefaultMailAccount) : null) ?? active.FirstOrDefault();
    }

    /// <summary>Aktive Konten mit dem Standardkonto zuerst, sonst in gespeicherter Reihenfolge.</summary>
    public IEnumerable<MailAccount> AccountsDefaultFirst()
    {
        var active = ActiveMailAccounts();
        var d = DefaultAccount();
        return d == null ? active : active.Where(a => a == d).Concat(active.Where(a => a != d));
    }

    /// <summary>Ist das Konto das Standardkonto? Nur mit Features.DefaultAccount, sonst immer false (Web und App nehmen dann das erste).</summary>
    public bool IsDefault(MailAccount a) => Features.On(Features.DefaultAccount) && DefaultAccount() == a;
    public List<MailRule> Rules { get; set; } = new();
    /// <summary>Weiterleitungs- und Umleitungsziele mit Bestätigung (Kennung ruleforward). Null: noch nie eingerichtet -
    /// dann gelten alle Ziele, die schon in Regeln stehen, als bestätigt (ForwardTargets.Ensure).</summary>
    public List<ForwardTarget>? ForwardTargets { get; set; }
    /// <summary>Kennung ruleforward: Kontoadressen, die beim ersten Abgleich schon eingetragen waren, und von der Verwaltung
    /// eingerichtete (kleingeschrieben). Null: noch nicht festgehalten - dann gelten alle Kontoadressen als eigene.</summary>
    public List<string>? OwnAddresses { get; set; }
    /// <summary>Kennung ruleforward: Kann der SMTP-Server des Kontos 8BITMIME? (Konto-Id → ja/nein, beim Umleiten oder per Abfrage ermittelt.)
    /// Ohne 8BITMIME kodiert der Versand 8-Bit-Teile um, die DKIM-Signatur des Absenders passt dann nicht mehr.</summary>
    public Dictionary<string, bool>? Smtp8BitMime { get; set; }
    /// <summary>Null: noch nie eingerichtet - dann die Vorgaben. Leere Liste: bewusst keine.</summary>
    public List<MailCategory>? Categories { get; set; }
    public SpamSettings Spam { get; set; } = new();
    /// <summary>Prio-Posteingang: neue Mails im Posteingang nach Relevant/Sonstige einordnen (Mail/Focus.cs).</summary>
    public bool FocusedInbox { get; set; } = true;
    public NotiziSettings Notizi { get; set; } = new();
    /// <summary>Rezept-Scan: Seiten, die die Regeln nicht verstehen, liest die KI (nur der erkannte Text geht an sie).</summary>
    public bool RecipeScanAi { get; set; }
    /// <summary>system | light | dark</summary>
    public string Theme { get; set; } = "system";
    /// <summary>IANA-Zone fuer Termine.</summary>
    public string TimeZone { get; set; } = "Europe/Berlin";
    /// <summary>Gelesen markieren nach so vielen Sekunden im Lesebereich; -1: nie automatisch.</summary>
    public int MarkReadDelay { get; set; } = 2;
    /// <summary>Kennung attsave: Hauptknopf am Mail-Anhang: "ablage" (in die eigene Ablage) oder "browser" (Download des Browsers).</summary>
    public string AttachSaveTarget { get; set; } = "ablage";
    /// <summary>Kennung attsave: Standardordner der Ablage für Anhänge (leer: beim ersten Speichern fragen).</summary>
    public string? AttachSaveFolder { get; set; }
    /// <summary>Kennung attsave: Vor jedem Speichern in die Ablage nach dem Ordner fragen.</summary>
    public bool AttachSaveAsk { get; set; }
    /// <summary>Beim Oeffnen eines Mailordners: none | first (neueste) | last (zuletzt gewaehlte, sonst neueste).</summary>
    public string OpenOnFolder { get; set; } = "last";
    /// <summary>Ansicht Fotos (Web und App): Bilder in diesen Ordnern und darunter nicht zeigen (Pfade wie in der Dateiablage).</summary>
    public List<string> PhotoExcludes { get; set; } = new();
    /// <summary>„Zuletzt verwendet“ geleert: geänderte Dateien erscheinen erst wieder, wenn sie danach geändert werden (Kennung recentclear).</summary>
    public DateTime? RecentClearedAt { get; set; }
    /// <summary>Galerie: Sterne, Titel, Beschreibung, Stichwörter, Markierung, Farbe in die Fotos schreiben (XMP im JPEG, Sidecar bei RAW).
    /// Aus (Vorgabe): nur in der eigenen Datenbank (Gallery/PhotoMarks.cs), Dateien bleiben unverändert.</summary>
    public bool PhotoWriteXmp { get; set; }
    // [feature:lenscorr]
    /// <summary>Objektivkorrektur: neue eigene Fotos (Ablage, Galerie-Ordner), auf die eine Regel passt, bekommen sie beim ersten Einlesen.
    /// null: noch nicht gewählt, dann gilt die Vorgabe des Servers (Gallery/LensProfiles.cs, AutoNewDefault).</summary>
    public bool? LensAutoNew { get; set; }
    // [/feature:lenscorr]
    /// <summary>„In Ablage sichern“: Zielordner, Ordnung darunter, schon Vorhandenes überspringen, Hinweis gesehen (Gallery/GallerySave.cs).</summary>
    public string SaveFolder { get; set; } = "Uploads";
    public string SaveOrder { get; set; } = "source-month";
    public bool SaveSkipKnown { get; set; } = true;
    public bool SaveHintSeen { get; set; }
    /// <summary>Absender (adresse@x.de) oder Domains (@x.de), deren Bilder aus dem Netz immer geladen werden.</summary>
    public List<string> TrustedImageSenders { get; set; } = new();
    public List<SearchFolder> SearchFolders { get; set; } = new();
    /// <summary>Pakete, Fluege, Hotels, Reservierungen aus Mails in den Kalender "E-Mail-Ankündigungen".</summary>
    public bool SmartCalendar { get; set; } = true;
    /// <summary>Smart Inbox (Mail/SmartInbox.cs): Hauptschalter fuer Prio-Posteingang, Termine aus Mails und Kategorien.</summary>
    public bool SmartInbox { get; set; } = true;
    /// <summary>Neue Mails bekommen lernende Kategorien automatisch (Mail/SmartInbox.cs).</summary>
    public bool SmartCategories { get; set; } = true;
    /// <summary>In den Junk-Ordner verschoben: von der Verteilerliste abmelden (Mail/AutoUnsubscribe.cs). Standard aus.</summary>
    public bool AutoUnsubscribe { get; set; }
    /// <summary>Alte Smart Inbox (vor den lernenden Kategorien) - nur noch für die Übernahme gelesen.</summary>
    public List<string> SmartHidden { get; set; } = new();
    public List<DmOffice.Mail.SmartCategory> SmartCustom { get; set; } = new();
    /// <summary>Die alten Smart-Kategorien sind in die Kategorien übernommen (SmartInbox.Migrate).</summary>
    public bool CategoriesMigrated { get; set; }

    /// <summary>Was die Smart Inbox fuer ein Konto tut: Hauptschalter, die Funktion selbst und „Gilt für“ beim Konto.</summary>
    public bool FocusOn(MailAccount a) => SmartInbox && FocusedInbox && a.FocusedInbox;
    public bool CalendarOn(MailAccount a) => SmartInbox && SmartCalendar && a.FocusedInbox;
    public bool CategoriesOn(MailAccount a) => SmartInbox && SmartCategories && a.FocusedInbox;
    public bool UnsubscribeOn(MailAccount a) => SmartInbox && AutoUnsubscribe && a.FocusedInbox;
    /// <summary>Kalender fuer angenommene Einladungen. Null: der erste Kalender fuer Termine.</summary>
    public long? InviteCalendar { get; set; }
    /// <summary>Volltextsuche in Anhaengen und Dateien, auf Wunsch mit OCR (Search/TextIndex.cs). Standard aus.</summary>
    public Search.TextIndexSettings TextIndex { get; set; } = new();
}
