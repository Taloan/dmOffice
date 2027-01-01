using System.Text.Json;
using System.Text.RegularExpressions;

namespace DmOffice.Core;

/// <summary>
/// Release-Liste: welche Bereiche und Funktionen in dieser Version freigeschaltet sind. features.json (neben der Assembly)
/// nennt je Kennung die Version, ab der sie gilt, oder „aus“ (in keiner Version); release.txt die Version dieses Stands.
/// Kennungen, die nicht in der Liste stehen, gelten immer. Testserver schalten mit DMOFFICE_FEATURES mehr oder weniger
/// frei: „all“ (alles), eine Versionsnummer wie „2.1“ (alles, was laut features.json bis dahin gilt) oder eine Liste wie
/// „+journal,-pgp“ - auch gemischt: „2.1,+journal“.
/// Nicht Freigeschaltetes ist nur inaktiv: Die Pfade der API antworten mit 404, Web und App blenden es aus
/// (/api/auth/state: featuresOff), Hintergrundarbeit und Querverbindungen fragen <see cref="On"/>.
/// Dazu die Hauptschalter der Module (<see cref="Modules"/>): Was der Admin ausschaltet (ServerSettings.ModulesOff), gilt
/// genauso als aus.
/// </summary>
public static class Features
{
    public const string Emergency = "emergency", Catchall = "catchall",
        MailExpiry = "mailexpiry", MailMove = "mailmove", Oidc = "oidc", Sftp = "sftp", Pgp = "pgp", PgpDecrypt = "pgpdecrypt", PgpEncrypt = "pgpencrypt", FileCategories = "filecats", VirusScan = "clamav", Vault = "vault",
        ImportProfiles = "importprofiles", Audio = "audio", Gallery = "gallery", Notes = "notes", Tasks = "tasks", Office = "office",
        Dms = "dms", DmsFolders = "dmsfolders", DmsHide = "dmshide", DmsYear = "dmsyear", DmsSave = "dmssave", DmsAmount = "dmsamount", DmsRelearn = "dmsrelearn", AutoUnsubscribe = "autounsub",                 DefaultAccount = "defaultaccount", GalleryDupes = "galdupes", DmsMark = "dmsmark", DmsRework = "dmsrework", SaveToAblage = "ablagesave", UnifiedPick = "unifiedpick", DmsPlace = "dmsplace", DmsAiCheck = "dmsaicheck",
        CalendarSearch = "calsearch", ExtenderUsage = "extenderusage", RecentClear = "recentclear", FolderViews = "folderviews", NavTop = "navtop", TreeAuto = "treeauto", BackupCron = "backupcron", AddressBar = "addressbar", FolderProps = "folderprops", FKeys = "fkeys", ExportCron = "exportcron", SelectPattern = "selectpattern", CopyPath = "copypath", MailPlain = "mailplain", MailPreview = "mailpreview", DarkSwap = "darkswap", LimeAccent = "limeaccent", EnhanceButton = "enhancebtn", AiPhotos = "aiphotos", MailSearchHistory = "mailsearchhist", JunkRead = "junkread", AttachSave = "attsave", MosaicWeb = "mosaicweb", BulkRename = "bulkrename", F1Help = "f1help", DualPane = "dualpane", TypeAhead = "typeahead", FolderTabs = "foldertabs", DmsRoleName = "dmsrolename", MailTrackers = "mailtrackers", CalClip = "calclip", DmsHistory = "dmshistory", FilterPick = "filterpick", DialogTabs = "dialogtabs", UserLock = "userlock", MailPaneSize = "mailpanesize", ContextAll = "ctxall", DmsMerge = "dmsmerge", DmsKeys = "dmskeys", DmsFields = "dmsfields", GalleryUnread = "galunread", JobControl = "jobcontrol", NavGroups = "navgroups", DmsCopy = "dmscopy", DmsTreePick = "dmstreepick", NotesVersions = "notesversions", ExtTable = "exttable", TaskClip = "taskclip", PeopleSelect = "peoplesel", UndoAll = "undoall", ProxyTrust = "proxytrust", ToolIsolation = "tooliso", LinkHandler = "linkhandler", PickXmp = "pickxmp", MountDrivers = "mountdrivers", TileModes = "tilemodes", TileBar = "tilebar", QuickCollection = "quickcoll", Relink = "relink", PhishTrust = "phishtrust", TiffPreview = "tiffpreview", Plugins = "plugins", PluginRequires = "pluginreq", SyslogFile = "syslogfile", CalRemind = "calremind", CalRemDefault = "calremdefault", CalBulkRemind = "calbulkremind", CalRemTask = "calremtask", CalRemShared = "calremshared", UnifiedFav = "unifiedfav", SimilarMail = "similarmail", ContextGroups = "ctxgroups", AdminRibbon = "adminribbon", SaveMode = "savemode", RailSeparators = "railsep", MailDms = "maildms", RuleTabs = "ruletabs", RuleForward = "ruleforward", MailOwnAccounts = "mailownaccounts", MailServer = "mailserver", SpamStalwart = "spamstalwart", JunkRecheck = "junkrecheck",
        // Nur die App fragt sie ab (Galerie: P/X/U filtern, Markierung und Farbe für mehrere Fotos, RAW aus Galerie-Ordnern; externe Ordner)
        AppPick = "apppick", AppMarkMany = "appmarkmany", AppRaw = "appraw", AppExternal = "appext", AppUploadNet = "appuploadnet", AppTileRating = "tilerating", AppGalleryMosaic = "galmosaic";

    // Kennungen späterer Versionen je auf eigener Zeile: tools/release-strip.mjs entfernt sie beim Release-Schnitt samt Zeile
    public const string MailSnippets = "mailsnippets"; // [feature:mailsnippets]
    public const string LensCorr = "lenscorr"; // [feature:lenscorr]
    public const string LensLib = "lenslib"; // [feature:lenslib]
    public const string AdminClean = "adminclean"; // [feature:adminclean]
    public const string EditFull = "editfull"; // [feature:editfull]
    public const string ImportSubfolders = "importsub"; // [feature:importsub]
    public const string PhotoExport = "photoexport"; // [feature:photoexport]
    public const string GalleryMedium = "galmedium"; // [feature:galmedium]
    public const string MailAccountOff = "mailaccountoff"; // [feature:mailaccountoff]
    public const string CatchallDomains = "catchalldomains"; // [feature:catchalldomains]
    public const string MailSignatures = "mailsignatures"; // [feature:mailsignatures]
    public const string MailToColumn = "mailtocolumn"; // [feature:mailtocolumn]
    public const string NoteImages = "noteimg"; // [feature:noteimg]
    public const string MailAvatarFilter = "mailavatarfilter"; // [feature:mailavatarfilter]
    public const string MailThreads = "mailthreads"; // [feature:mailthreads]
    /// <summary>Antworten mit den Anhängen der Ursprungsmail (2.4): die Mail gilt als beantwortet, nicht als weitergeleitet (Mail/MailApi.cs, web/src/mail/Compose.tsx).</summary>
    public const string MailReplyAtt = "mailreplyatt"; // [feature:mailreplyatt]
    public const string MailPrefetch = "mailprefetch"; // [feature:mailprefetch]
    public const string MailPush = "mailpush"; // [feature:mailpush]
    public const string MasterKeyRequired = "masterkeyreq"; // [feature:masterkeyreq]
    public const string GallerySharedSkip = "galsharedskip"; // [feature:galsharedskip]
    public const string ConfigSeal = "cfgseal"; // [feature:cfgseal]
    public const string MailAiReply = "mailaireply"; // [feature:mailaireply]
    public const string DmsTresorPlace = "dmstresorplace"; // [feature:dmstresorplace]
    /// <summary>Notiz-Ordner per Ziehen umsortieren: oberer oder unterer Rand eines Ordners ordnet davor oder danach ein, die Mitte macht ihn zum Unterordner.</summary>
    public const string NoteFolderOrder = "notefolderorder"; // [feature:notefolderorder]
    /// <summary>Sanctum wie die Ablage bedienen (gelbe Ordner, Einzelklick) und Bereichsschloss in Tresor und Sanctum; DMS-Hinweis ohne Schloss.</summary>
    public const string FilesAlign = "filesalign"; // [feature:filesalign]
    public const string Journal = "journal"; // [feature:journal]
    /// <summary>Kalender und Aufgaben für Plugins (IPim, Ereignisse, Liste beanspruchen, ISharing, Meldungen, Abwesenheit).</summary>
    public const string PimExt = "pimext"; // [feature:pimext]
    public const string Household = "household"; // [feature:household]
    /// <summary>Beim Schließen des Tresors festhalten, ob er leer ist (2.4, TresorEmpty.cs): Gesperrt lässt es sich später nicht mehr feststellen.</summary>
    public const string TresorEmpty = "tresorempty"; // [feature:tresorempty]
    public const string Retouch = "retouch"; // [feature:retouch]
    public const string PhotoProcess = "photoprocess"; // [feature:photoprocess]
    public const string CropFocal = "cropfocal"; // [feature:cropfocal]
    public const string HhSeries = "hhseries"; // [feature:hhseries]
    /// <summary>Stapel aus JPG und RAW: Bearbeiten öffnet das RAW (Photo-Engine mit RAW), ein bearbeitetes RAW bestimmt Vorschau und Kennzeichen des Stapels.</summary>
    public const string RawStack = "rawstack"; // [feature:rawstack]
    /// <summary>Galerie: Im Stapel aus JPG und RAW steht das RAW vorn (Name, Details, Bild); Teilen, Chat und Alben nehmen weiter das JPG.</summary>
    public const string RawFront = "rawfront"; // [feature:rawfront]
    /// <summary>DMS: interne Ablageprofile als geschützter Bereich .dms/<Id>, nach außen „[DMS] Profilname“, nur lesbar (docs/dms-ablage-konzept.md).</summary>
    public const string DmsInternal = "dmsinternal"; // [feature:dmsinternal]
    public const string HouseholdDouble = "hhdouble"; // [feature:hhdouble]
    public const string HouseholdItems = "hhitems"; // [feature:hhitems]
    /// <summary>Haushalt-Ordner: Belege unter Household/Receipts (statt Receipts), Ordner Household unter Dateien ausblendbar.</summary>
    public const string HouseholdFolder = "hhfolder"; // [feature:hhfolder]
    public const string HouseholdAiAdmin = "hhaiadmin"; // [feature:hhaiadmin]
    public const string HouseholdItemsAi = "hhitemsai"; // [feature:hhitemsai]
    public const string EmergencyGrant = "emergrant"; // [feature:emergrant]
    public const string EmergencyAlarm = "emeralarm"; // [feature:emeralarm]
    public const string JunkLock = "junklock"; // [feature:junklock]
    public const string JunkSource = "junksource"; // [feature:junksource]
    // [feature:maildiscard]
    /// <summary>Beim Schreiben: Knopf „Verwerfen“ löscht den gespeicherten Entwurf und schließt (Mail/MailApi.cs, web/src/mail/Compose.tsx).</summary>
    public const string MailDiscard = "maildiscard";
    // [/feature:maildiscard]
    // [feature:mailsigdefault]
    /// <summary>Neue Mailkonten beginnen mit einer Standardsignatur (Mail/MailSignatures.cs, web/src/settings/AccountsSettings.tsx).</summary>
    public const string MailSignatureDefault = "mailsigdefault";
    // [/feature:mailsigdefault]
    // [feature:phish23]
    /// <summary>Betrugsprüfung 2.3: Behörde oder Marke im Absendernamen, Kurzlinks, Lockangebot mit Frist, versteckter Fülltext (Mail/PhishCheck.cs).</summary>
    public const string Phish23 = "phish23";
    // [/feature:phish23]
    // [feature:phishreplyto]
    /// <summary>Kennung phishreplyto (2.3.2): Warnhinweis, wenn Antworten an eine andere Domain als die des Absenders gehen (Mail/PhishCheck.cs).</summary>
    public const string PhishReplyTo = "phishreplyto";
    // [/feature:phishreplyto]
    // [feature:spamsrvscore]
    /// <summary>Kennung spamsrvscore (2.3.2): Ab 10 Punkten des eigenen Mailservers gilt eine Mail mindestens als unsicher, auch wenn der Server sie durchgelassen hat (Mail/SpamSignals.cs).</summary>
    public const string SpamServerScore = "spamsrvscore";
    // [/feature:spamsrvscore]
    // [feature:notefolderlabel]
    /// <summary>Kennung notefolderlabel (2.3.2): Ordner der Notiz auf der Karte in ordnerübergreifenden Ansichten und im Editorkopf; ein Klick öffnet ihn (web/src/notes/NotesView.tsx).</summary>
    public const string NoteFolderLabel = "notefolderlabel";
    // [/feature:notefolderlabel]
    // [feature:smarthold]
    /// <summary>Kennung smarthold (2.4): kein automatischer Kalendereintrag aus Mails, die als unsicher eingestuft sind (Mail/SmartMail.cs).</summary>
    public const string SmartHold = "smarthold";
    // [/feature:smarthold]
    // [feature:mailtoself]
    /// <summary>Kennung mailtoself (2.4): Hinweis, wenn eine Mail in „An“ nur an die Absenderadresse selbst gerichtet ist (Mail/PhishCheck.cs).</summary>
    public const string MailToSelf = "mailtoself";
    // [/feature:mailtoself]
    // [feature:fraudshare]
    /// <summary>Kennung fraudshare (2.4): „dmOffice Fraud &amp; Junk Prevention“, freiwilliges gemeinsames Wissen über Junk und Phishing aller Installationen (Mail/FraudShare.cs).</summary>
    public const string FraudShare = "fraudshare";
    // [/feature:fraudshare]
    // [feature:fraudpairs]
    /// <summary>Kennung fraudpairs (2.4): Positivliste dazu: bestätigte Verbindungen von Absenderdomain und Linkziel lösen keinen Betrugshinweis mehr aus (Mail/FraudPairs.cs).</summary>
    public const string FraudPairs = "fraudpairs";
    // [/feature:fraudpairs]
    // [feature:fraudbox]
    /// <summary>Kennung fraudbox (2.4): Kasten über der Mail, wie viele andere dmOffice-Benutzer Mails mit gleichen Merkmalen gemeldet haben (Mail/FraudShare.List.cs).</summary>
    public const string FraudBox = "fraudbox";
    // [/feature:fraudbox]
    // [feature:ribbongroups]
    /// <summary>Kennung ribbongroups (2.4): Menüband mit benannten Gruppen, großen und kleinen Befehlen und Anpassung je Bereich (web/src/shell/RibbonGroups.tsx).</summary>
    public const string RibbonGroups = "ribbongroups";
    // [/feature:ribbongroups]
    // [feature:cellformat]
    /// <summary>Kennung cellformat (2.5): „Zellen formatieren“ in der Tabelle: Formatcodes wie in Excel, weitere Linienarten mit Farbe, Diagonalen, Blocksatz, hoch- und tiefgestellt (web/src/office/numberCode.ts, cellFormat.ts).</summary>
    public const string CellFormat = "cellformat";
    // [/feature:cellformat]
    // [feature:tableformat]
    /// <summary>Kennung tableformat (2.5): Tabellen mit Vorlagen, Summenzeile, eigenem Filter und berechneten Spalten, dazu Zellvorlagen (web/src/office/tabOps.ts, tableLook.ts, cellStyles.ts).</summary>
    public const string TableFormat = "tableformat";
    // [/feature:tableformat]
    public const string PukkiEnglish = "pukkien"; // [feature:pukkien]
    // [feature:pukkiday]
    /// <summary>Kennung pukkiday (2.5): Pukkis Tagesübersicht am Morgen als Karte mit Wetter, Terminen, Aufgaben zum Abhaken, Schlagzeilen und Tagebuch von vor einem Jahr (Chat/PukkiDay.cs, web/src/chat/PukkiDay.tsx, App ui/PukkiDayCard.kt).</summary>
    public const string PukkiDay = "pukkiday";
    // [/feature:pukkiday]
    public const string DmsReclass = "dmsreclass"; // [feature:dmsreclass]
    public const string TresorReset = "tresorreset"; // [feature:tresorreset]
    public const string JournalBookFull = "journalbookfull"; // [feature:journalbookfull]
    public const string PlaceSearch = "placesearch"; // [feature:placesearch]
    // [feature:journalnav]
    /// <summary>Tagebuch: linke Spalte mit Tagebüchern, Schlagwörtern, Stimmung, Orten und gespeicherten Suchen (/api/journal/facets, Filter „place“).</summary>
    public const string JournalNav = "journalnav";
    // [/feature:journalnav]
    // [feature:journalswipe]
    /// <summary>App: im Eintrag unterhalb der Fotos zum älteren oder neueren Eintrag wischen.</summary>
    public const string JournalSwipe = "journalswipe";
    // [/feature:journalswipe]
    public const string MailSource = "mailsource"; // [feature:mailsource]
    public const string AttPreview = "attpreview"; // [feature:attpreview]
    public const string MailDarkText = "maildarktext"; // [feature:maildarktext]
    public const string ExportMore = "exportmore"; // [feature:exportmore]
    public const string GateKeeper = "gatekeeper"; // [feature:gatekeeper]
    public const string Headlines = "headlines"; // [feature:headlines]
    // [feature:galexclctx]
    /// <summary>Kennung galexclctx (2.4): Ordner per Rechtsklick aus der Galerie ausschließen, auch Unterordner von Galerie-Ordnern („ext:Quelle/Pfad“ in den Foto-Ausnahmen).</summary>
    public const string GalleryExcludeContext = "galexclctx";
    // [/feature:galexclctx]
    // [feature:headviews]
    /// <summary>Kennung headviews (2.3): Schlagzeilen zusätzlich als Kacheln, Große Zeilen und Nach Themen (web/src/headlines/HeadlineViews.tsx), Rubrik aus dem Feed.</summary>
    public const string HeadViews = "headviews";
    // [/feature:headviews]
    public const string DiaryRecallThumbs = "diaryrecallthumbs"; // [feature:diaryrecallthumbs]
    public const string GkStats = "gkstats"; // [feature:gkstats]
    public const string ShareChat = "sharechat"; // [feature:sharechat]
    public const string PhotoDbFirst = "photodbfirst"; // [feature:photodbfirst]
    public const string ProxyConfirm = "proxyconfirm"; // [feature:proxyconfirm]
    public const string SftpTrust = "sftptrust"; // [feature:sftptrust]
    public const string PublicUrl = "publicurl"; // [feature:publicurl]
    public const string UploadLimit = "uploadlimit"; // [feature:uploadlimit]
    public const string MigrationProgress = "migrationprogress"; // [feature:migrationprogress]

    /// <summary>
    /// Zusatzmodule, die der Admin serverweit aus- und einschaltet (Reihenfolge wie in der Leiste). Die Grundausstattung
    /// (Mail, Kalender, Kontakte, Aufgaben, Notizen, Dateien, Galerie, Chat) ist nicht abschaltbar - andere Bereiche bauen
    /// darauf auf. Früher gespeicherte Schalter dafür zählen nicht mehr (SetModulesOff).
    /// </summary>
    public static readonly string[] Modules = [
        Journal, // [feature:journal]
        Audio, Dms,
        Household, // [feature:household]
        Headlines, // [feature:headlines]
        Emergency, // [feature:modgroups]
    ];

    /// <summary>
    /// Bereiche, die ein Profil ausblenden kann. Sie stehen nicht in features.json (chat mit 2.0)
    /// und gelten darum auf jedem Server; Web und App fragen sie wie andere Kennungen ab.
    /// </summary>
    public const string Extender = "extender", Backup = "backup", UserAdmin = "usermgmt", Sharing = "sharing", SecurityCenter = "securitycenter",
        PublicLinks = "publiclinks", ServerMounts = "servermounts", Chat = "chat", MobileApp = "mobileapp",
        FileArea = "filearea", ServerUpdates = "serverupdates";
    // [feature:helplinks]
    /// <summary>Kennung helplinks (2.4): Menü „Hilfe“ und F1 führen zu hilfe.dmoffice.de bzw. help.dmoffice.de, dazu der Eintrag „Support“ (web/src/shell/Help.tsx).</summary>
    public const string HelpLinks = "helplinks";
    // [/feature:helplinks]
    // [feature:dmsdownload]
    /// <summary>Kennung dmsdownload (2.5): „Herunterladen“ im DMS speichert wie ein Mail-Anhang (gleiche Einstellung, web/src/dms/DocSave.tsx).</summary>
    public const string DmsDownload = "dmsdownload";
    // [/feature:dmsdownload]
    // [feature:dmsfieldsexport]
    /// <summary>Kennung dmsfieldsexport (2.4): eigene Felder der DMS-Dokumente im Datenexport (DMS/Dokumente.csv und .json, Storage/PlainBackupAreas.cs); setzt dmsfields voraus.</summary>
    public const string DmsFieldsExport = "dmsfieldsexport";
    // [/feature:dmsfieldsexport]
    // [feature:exportfull]
    /// <summary>Kennung exportfull (2.4): der Datenexport enthält alle Benutzerdaten der Module (Storage/PlainBackupFull.cs, docs/datenexport-bestand.md).</summary>
    public const string ExportFull = "exportfull";
    // [/feature:exportfull]
    // [feature:dmtable]
    /// <summary>Kennung dmtable (2.5): eigene Tabellen (.dmtable) bearbeiten, auch gemeinsam (Dav/CoEdit.cs, web/src/office, docs/office-gemeinsam.md).</summary>
    public const string DmTable = "dmtable";
    // [/feature:dmtable]
    // [feature:contactsearch]
    /// <summary>Kennung contactsearch (2.3.2): Die Kontaktsuche findet auch Notiz, Spitzname, Position, Abteilung und Anschrift (contacts/ContactsView.tsx).</summary>
    public const string ContactSearch = "contactsearch";
    // [/feature:contactsearch]
    // [feature:contacttags]
    /// <summary>Kennung contacttags (2.4): Tags (vCard CATEGORIES) für Kontakte bearbeiten, anzeigen und durchsuchen (contacts/ContactsView.tsx).</summary>
    public const string ContactTags = "contacttags";
    // [/feature:contacttags]
    // [feature:notecards]
    /// <summary>Kennung notecards (2.4): Kartenansicht im Notizen-Modul (notes/NotesView.tsx, Vorschau über NotesApi.CardPreview).</summary>
    public const string NoteCards = "notecards";
    // [/feature:notecards]
    // [feature:notetables]
    /// <summary>Kennung notetables (2.4): Tabellen im Notizeditor der Weboberfläche einfügen und bearbeiten, Tags-Knopf in der Leiste (Notes/NotesApi.cs, web/src/notes/NotesView.tsx).</summary>
    public const string NoteTables = "notetables";
    // [/feature:notetables]
    // [feature:noteparity]
    /// <summary>Kennung noteparity (2.4): Notizeditor der Weboberfläche mit denselben Funktionen wie die Haftnotiz (Datumsmakro, Auto-Listen, Suchen, Kürzel; web/src/notes/noteParity.tsx).</summary>
    public const string NoteParity = "noteparity";
    // [/feature:noteparity]
    // [feature:tablelinks]
    /// <summary>Kennung tablelinks (2.5): Zellen der Tabelle können einen Link tragen (http, https, mailto, tel oder Ziel in der Tabelle); Excel-Dateien behalten ihre Links beim Lesen und Schreiben.</summary>
    public const string TableLinks = "tablelinks";
    // [/feature:tablelinks]
    // [feature:xlsxprint]
    /// <summary>Kennung xlsxprint (2.5): Excel-Dateien behalten Druckeinstellungen (Druckbereich, Wiederholungszeilen, Seiteneinrichtung, Ränder, Kopf- und Fußzeilen, Seitenumbrüche) und Gliederungen; in der Tabelle lassen sich Gruppen zu- und aufklappen, bilden und aufheben.</summary>
    public const string XlsxPrint = "xlsxprint";
    // [/feature:xlsxprint]
    // [feature:officeribbon]
    /// <summary>Kennung officeribbon (2.5): gemeinsames Menüband der Office-Editoren mit gleichen Reitern, Gruppen und gleicher Reihenfolge der Befehle (web/src/office/ribbon).</summary>
    public const string OfficeRibbon = "officeribbon";
    // [/feature:officeribbon]
    // [feature:pdfedit]
    /// <summary>Kennung pdfedit (2.5): PDF-Editor im Browser (web/src/pdf): Text markieren, kopieren und suchen, Anmerkungen und Formularfelder in der Datei speichern, Seiten drehen, löschen, umsortieren, anhängen und herauslösen, Drucken.</summary>
    public const string PdfEdit = "pdfedit";
    // [/feature:pdfedit]
    // [feature:odf]
    /// <summary>Kennung odf (2.5): Tabellen (.ods) und Dokumente (.odt) im OpenDocument-Format öffnen, bearbeiten und speichern (LibreOffice und andere).</summary>
    public const string Odf = "odf";
    // [/feature:odf]
    // [feature:officepw]
    /// <summary>Kennung officepw (2.5): Passwortgeschützte Word-, Excel- und OpenDocument-Dateien (.docx, .xlsx, .odt, .ods) lassen sich öffnen und bleiben beim Speichern geschützt; Passwort lässt sich festlegen, ändern und entfernen (web/src/office/pw/).</summary>
    public const string Officepw = "officepw";
    // [/feature:officepw]
    // [feature:officeprint]
    /// <summary>Kennung officeprint (2.5): Tabellen drucken mit Druckvorschau (aktuelles Blatt, alle Blätter, markierter Bereich; Papier, Ausrichtung, Anpassen an die Seite; Druckbereich, Drucktitel, Umbrüche, Kopf- und Fußzeilen aus der Datei) und Strg+P; Dokumente drucken ohne Umbruchlinie (web/src/office/PrintDialog.tsx).</summary>
    public const string Officeprint = "officeprint";
    // [/feature:officeprint]
    // [feature:pdfview]
    /// <summary>Kennung pdfview (2.5): PDF-Editor Ansicht: Zoomstufen, Seitennavigation, Einzel- und Doppelseite, Ansicht drehen, Seitenleiste mit Lesezeichen (bearbeiten und speichern), Anmerkungen und Dateianhängen, Links folgen.</summary>
    public const string PdfView = "pdfview";
    // [/feature:pdfview]
    // [feature:pdfannot2]
    /// <summary>Kennung pdfannot2 (2.5): PDF-Editor: Formen (Linie, Pfeil, Rechteck, Ellipse, Vieleck), Radiergummi, Stempel, Unterschrift und Kürzel, Text hinzufügen, Bild einfügen, Anmerkungen einbetten und ausblenden.</summary>
    public const string PdfAnnot2 = "pdfannot2";
    // [/feature:pdfannot2]
    // [feature:pdfpages2]
    /// <summary>Kennung pdfpages2 (2.5): PDF-Editor Dokumentaufbau: leere Seite einfügen, Seiten aus anderen PDFs einfügen/ersetzen/duplizieren, Aufteilen, Zusammenführen, Zuschneiden, Seitengröße, Wasserzeichen, Hintergrund, Kopf-/Fußzeilen und Seitenzahlen.</summary>
    public const string PdfPages2 = "pdfpages2";
    // [/feature:pdfpages2]
    // [feature:pdfprotect]
    /// <summary>Kennung pdfprotect (2.5): PDF-Editor Schutz: Text und Bereiche schwärzen (Inhalt wird entfernt), Dokument bereinigen, Passwort zum Öffnen setzen, ändern und entfernen, Eigenschaften.</summary>
    public const string PdfProtect = "pdfprotect";
    // [/feature:pdfprotect]
    // [feature:pdfarchive]
    /// <summary>Kennung pdfarchive (2.5): PDF-Editor öffnet als PDF/A gekennzeichnete und digital signierte PDFs zunächst nur zum Ansehen; „Bearbeiten“ im Hinweis schaltet um (web/src/pdf/archive.ts).</summary>
    public const string PdfArchive = "pdfarchive";
    // [/feature:pdfarchive]
    // [feature:pdfconvert]
    /// <summary>Kennung pdfconvert (2.5): PDF-Editor Umwandeln: Texterkennung für gescannte Seiten (Server: Dav/PdfOcrApi.cs), Seiten gerade ausrichten, Datei verkleinern, PDF aus Bildern und Seiten als Bilder, Umwandeln in ein dmOffice-Dokument, zwei PDFs vergleichen.</summary>
    public const string PdfConvert = "pdfconvert";
    // [/feature:pdfconvert]
    // [feature:tablepivot]
    /// <summary>Kennung tablepivot (2.5): PivotTable in der Tabelle (Reiter Daten). Fasst eine Liste nach Zeilen und optional Spalten zusammen (Summe, Anzahl, Mittelwert, Minimum, Maximum); das Ergebnis besteht aus Formeln mit Überlauf auf einem neuen Blatt und bleibt so ohne Aktualisieren auf dem Stand der Liste, auch in Excel (web/src/office/pivot.ts, PivotDialog.tsx).</summary>
    public const string TablePivot = "tablepivot";
    // [/feature:tablepivot]
    // [feature:tablecellmove]
    /// <summary>Kennung tablecellmove (2.5): markierte Zellen am Rand der Auswahl greifen und verschieben, mit Strg kopieren (office/TableGrid.tsx).</summary>
    public const string TableCellMove = "tablecellmove";
    // [/feature:tablecellmove]
    // [feature:contacttree]
    /// <summary>Kennung contacttree (2.4): Strukturbaum unter den Adressbüchern, gliedert die Kontakte nach Tags, Ort, Firma, Land und Anfangsbuchstabe (contacts/ContactTree.tsx).</summary>
    public const string ContactTree = "contacttree";
    // [/feature:contacttree]
    // [feature:editpreview]
    /// <summary>Kennung editpreview (2.4): der Foto-Editor zeigt ein unbearbeitetes Foto sofort mit dem Bild aus dem Betrachter, bis seine
    /// eigene Vorschau geladen ist (web/src/files/PhotoEditor.tsx).</summary>
    public const string EditPreview = "editpreview";
    // [/feature:editpreview]
    public const string GalleryNav = "gallerynav"; // [feature:gallerynav]
    // [feature:extbigpreview]
    /// <summary>Kennung extbigpreview (2.3.2): Große Vorschau für Bilder in eingebundenen Ordnern; liegt das Bild in einem Galerie-Ordner,
    /// dieselbe wie in der Galerie (Storage/ExternalFolders.cs).</summary>
    public const string ExtBigPreview = "extbigpreview";
    // [/feature:extbigpreview]
    // [feature:tablecharts]
    /// <summary>Kennung tablecharts (2.5): Diagramme in der Tabelle, auch im xlsx-Format (web/src/office/charts.ts, ChartDialog.tsx, xlsx/charts.ts).</summary>
    public const string TableCharts = "tablecharts";
    // [/feature:tablecharts]
    // [feature:tablesmartart]
    /// <summary>Kennung tablesmartart (2.5): SmartArt in der Tabelle, im xlsx-Format als Formengruppe (web/src/office/smartart.ts, SmartArtDialog.tsx, xlsx/smartart.ts).</summary>
    public const string TableSmartArt = "tablesmartart";
    // [/feature:tablesmartart]
    // [feature:dochead]
    /// <summary>Kennung dochead (2.5): Kopf- und Fußzeile mit Seitenzahl im Dokument, auch in Word (web/src/office/doc/setup.ts).</summary>
    public const string DocHead = "dochead";
    // [/feature:dochead]
    // [feature:docpage]
    /// <summary>Kennung docpage (2.5): Seite einrichten (Format, Ausrichtung, Ränder) im Dokument, auch in Word (web/src/office/doc/setup.ts).</summary>
    public const string DocPageSetup = "docpage";
    // [/feature:docpage]
    // [feature:doctoc]
    /// <summary>Kennung doctoc (2.5): Inhaltsverzeichnis aus den Überschriften, auch als Feld in Word (web/src/office/doc/toc.ts).</summary>
    public const string DocToc = "doctoc";
    // [/feature:doctoc]
    // [feature:docfootnote]
    /// <summary>Kennung docfootnote (2.5): Fußnoten im Dokument, auch in Word (web/src/office/doc/notes.ts).</summary>
    public const string DocFootnote = "docfootnote";
    // [/feature:docfootnote]
    // [feature:doccomments]
    /// <summary>Kennung doccomments (2.5): Kommentare mit Antworten im Dokument, auch in Word (web/src/office/doc/remarks.ts).</summary>
    public const string DocComments = "doccomments";
    // [/feature:doccomments]
    // [feature:doclevels]
    /// <summary>Kennung doclevels (2.5): Mehrstufige Nummerierung von Listen und Überschriften, auch in Word (web/src/office/doc/levels.ts).</summary>
    public const string DocLevels = "doclevels";
    // [/feature:doclevels]
    // [feature:docchart]
    /// <summary>Kennung docchart (2.5): Diagramme und SmartArt im Dokument, in Word als Bild (web/src/office/doc/figures.ts).</summary>
    public const string DocChart = "docchart";
    // [/feature:docchart]
    // [feature:doctrack]
    /// <summary>Kennung doctrack (2.5): nachverfolgte Änderungen im Dokument, auch aus und nach Word (web/src/office/doc/trackChanges.ts).</summary>
    public const string DocTrack = "doctrack";
    // [/feature:doctrack]
    // [feature:textedit]
    /// <summary>Kennung textedit (2.5): Texteditor für Textdateien aller Art in der Ablage, mit Hervorhebung der Sprache; speichert die Bytes in der Kodierung und mit den Zeilenenden der Datei (Dav/TextSave.cs, web/src/textedit, docs/texteditor-konzept.md). Braucht dmtable.</summary>
    public const string TextEdit = "textedit";
    // [/feature:textedit]
    // [feature:galextfav]
    /// <summary>Kennung galextfav (2.3.2): Favoriten auch für Fotos und Videos aus Galerie-Ordnern (Gallery/ExtFavorites.cs).</summary>
    public const string GalExtFav = "galextfav";
    // [/feature:galextfav]
    // [feature:searchbots]
    /// <summary>Kennung searchbots (2.4): Suchmaschinen sperrt das Security Center nicht von selbst (Core/SearchBots.cs).</summary>
    public const string SearchBots = "searchbots";
    // [/feature:searchbots]
    // [feature:trapplus]
    /// <summary>Kennung trapplus (2.4): Falle auch für POST auf Seiten der Oberfläche und für Zugangsdateien unter /p/… (Core/SecurityCenter.cs).</summary>
    public const string TrapPlus = "trapplus";
    // [/feature:trapplus]
    // [feature:proxyalert]
    /// <summary>Kennung proxyalert (2.4): Hinweis an die Administratoren auf einen nicht bestätigten Reverse-Proxy (Core/ProxyAlert.cs).</summary>
    public const string ProxyAlert = "proxyalert";
    // [/feature:proxyalert]
    // [feature:proxystrict]
    /// <summary>Kennung proxystrict (2.4): ohne DMOFFICE_TRUSTED_PROXIES gelten nur diese Maschine und das Standard-Gateway als Proxy;
    /// bestätigte Reverse-Proxys (Verwaltung → Sicherheit) gelten zusätzlich zu DMOFFICE_TRUSTED_PROXIES (Core/ProxyTrust.cs, Core/ProxyConfirm.cs).</summary>
    public const string ProxyStrict = "proxystrict";
    // [/feature:proxystrict]
    // [feature:filecmds]
    /// <summary>Kennung filecmds (2.4): gemeinsame Datei- und Ordnerbefehle in „Meine Dateien“ und externen Ordnern; Eigenschaften und ZIP
    /// für externe Ordner (Storage/ExternalFolderExtras.cs).</summary>
    public const string FileCmds = "filecmds";
    // [/feature:filecmds]


    // [feature:modgroups]
    /// <summary>Kennung modgroups (2.3): Verwaltung → Module (Standard/Business/Community); der Notfallzugang wird schaltbar.</summary>
    public const string ModGroups = "modgroups";
    /// <summary>Hauptschalter, die es in dieser Version gibt (der Notfallzugang nur mit modgroups). Mit modgroups sind
    /// Audiothek und Tagebuch immer aktiv (nichts einzustellen, kein Grund zum Abschalten).</summary>
    public static bool Switchable(string id) => Modules.Contains(id)
        && (InRelease(ModGroups)
        ? id is not (Audio or Journal)
        : id != Emergency);
    // [/feature:modgroups]

    /// <summary>Angezeigte Version: die höchste, deren Funktionen alle freigeschaltet sind (Testserver mit DMOFFICE_FEATURES
    /// zeigen so 2.1 statt 2.0). Steht vor _off, weil Load beides setzt.</summary>
    public static string Shown { get; private set; } = "";
    /// <summary>Darüber hinaus freigeschaltete Funktionen späterer Versionen oder solche, die in keiner Version gelten („aus“)</summary>
    public static IReadOnlyList<string> ShownExtra { get; private set; } = [];

    // Alle Kennungen aus features.json (für „requires“ der Plugins); vor _off, weil Load es setzt
    private static HashSet<string> _known = [];
    private static HashSet<string> _off = Load();
    // Vom Admin ausgeschaltete Module (ServerSettings.ModulesOff), gesetzt in Use und bei jeder Änderung der Einstellungen
    private static HashSet<string> _modulesOff = new();

    /// <summary>Ist die Funktion in dieser Version freigeschaltet und (bei Modulen) vom Admin eingeschaltet?</summary>
    public static bool On(string id) => !_off.Contains(id) && !_modulesOff.Contains(id);

    /// <summary>Ist die Funktion in dieser Version freigeschaltet (Hauptschalter des Admins außer Acht)?</summary>
    public static bool InRelease(string id) => !_off.Contains(id);

    /// <summary>Steht die Kennung in features.json?</summary>
    public static bool Known(string id) => _known.Contains(id);

    /// <summary>
    /// Kennungen von Funktionen, die dieser Stand gar nicht enthält. Clients, die sie kennen (die App), blenden sie nur aus, wenn
    /// sie in <see cref="Off"/> stehen - darum meldet der Server sie immer als aus. Auf v2 leer; tools/release-strip.mjs trägt
    /// beim Release-Schnitt die entfernten Kennungen ein.
    /// </summary>
    internal static readonly string[] NotIncluded = ["faces", "helpdesk", "pluginreq", "license", "vereinpdf", "finbook", "vereinkasse", "coach", "finance", "finfiling", "zugferd", "finaccounts", "finassets", "einvoice", "finbankimport", "finbooking", "fints", "mailnudge", "fintsdebit", "webrich", "webimg", "webfetch", "webwp", "webpreview", "webmenu", "webblog", "webredirect", "webnav", "websearch", "webseo", "weblang", "webfonts", "webform", "webstats", "webhero", "webanchor", "websearchicon", "webdblclick", "webcode", "webpreviewkeep", "webpreviewtoggle", "webaddsort", "webtagsplit", "webimguse", "webmenulang", "webleaveask", "webconsent", "webstage", "webhosts", "webdownload", "webhuman", "webstatsext", "webgsc", "webtree", "webdrill", "webmultisel", "webupdfold", "webdash", "webbars", "webdaycmp", "webstatsconsent", "hdnoticket", "hdlook", "hdembed", "hdsuggest", "hdlayout", "hdeditlayout", "webhelpdesk", "hdnavbadge", "hdaddress", "mailownaccounts", "mailserver", "projects", "mailpw", "mailadminadd", "webspace", "webstyle", "fixedsender", "sanctum", "sanctumweblock", "sanctumarea", "tresorarea", "tresormigrate", "notresor", "sanctumintro", "dmdrive", "drivegallery", "driveshots", "passwords", "passwordssync", "passwordsext", "passwordssettings", "passwordsmodule", "loginalias", "drivewebedit", "drivejournal", "driveprefetch", "drivefolders", "driveopen", "driveteams", "dmfiletypes", "shotopenwith", "drivenotes", "notedetach", "drivefolderpairs", "drivenavbottom", "driveofficeopen", "drivepdfopen", "drivepptxopen", "drivedefaultapp", "drivetakeover", "notedbmove", "pptx", "drivetray", "driveareabuttons", "drivedeleteguard", "newlook", "taskboard", "mailboard", "teams", "teamfiles", "teamboards", "teamjoin", "pluginadmin", "teamacl", "teamshare", "teamactivity", "teamtemplates", "teamabsence", "teamprojects", "tasklinks", "tasktables", "taskcomments", "apptaskcomments", "catchalltidy", "sessionmaxage", "seclogplus", "apppwdevices", "docfields", "dockeep", "docpara", "docfonts", "docstyles", "doctables", "dochead2", "docnumbers", "docshapes", "docnotes", "docsection", "drivedrag", "mailsnippetsel", "mailblock", "recentfiles", "backupalerts", "dmslides", "slidespptx", "slidelock", "topdf", "docpdf", "tablexl", "officewait", "officelocal", "lanhttp", "sitehtml", "helpdeskoauth", "hdinline", "hdlist", "hdformlang", "eurexport", "fincustomers", "finetag", "finiban", "finrecfrom"];

    /// <summary>Die nicht freigeschalteten, ausgeschalteten oder nicht enthaltenen Kennungen (für Web und App).</summary>
    public static IReadOnlyCollection<string> Off => _off.Union(_modulesOff).Union(NotIncluded).ToList();

    /// <summary>Nur für Tests: die nicht freigeschalteten Kennungen ohne die vom Admin ausgeschalteten Module.</summary>
    internal static IReadOnlyCollection<string> InReleaseOff => _off;

    /// <summary>Nur für Tests: Liste neu festlegen.</summary>
    internal static void Set(IEnumerable<string> off) => _off = off.ToHashSet();
    /// <summary>Nur für Tests: Kennungen als bekannt eintragen (z. B. ein Schalter, der in einem anderen Zweig angelegt wird).</summary>
    internal static void SetKnown(IEnumerable<string> ids) => _known = ids.ToHashSet();
    internal static IReadOnlyCollection<string> KnownIds => _known;

    /// <summary>Vom Admin ausgeschaltete Module übernehmen (unbekannte Kennungen zählen nicht).</summary>
    // [feature:modgroups]
    internal static void SetModulesOff(IEnumerable<string>? ids)
    {
        var off = (ids ?? []).Where(Switchable).ToHashSet();
        _modulesOff = off;
    }
    // [feature:modgroups:else]
    // internal static void SetModulesOff(IEnumerable<string>? ids) => _modulesOff = (ids ?? []).Where(Modules.Contains).ToHashSet();
    // [/feature:modgroups]

    private static HashSet<string> Load()
    {
        var dir = AppContext.BaseDirectory;
        string release;
        Dictionary<string, string> list;
        try { release = File.ReadAllText(Path.Combine(dir, "release.txt")).Trim(); }
        catch (IOException) { release = ""; }
        try { list = JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(Path.Combine(dir, "features.json"))) ?? new(); }
        catch (Exception e) when (e is IOException or JsonException) { list = new(); }
        _known = list.Keys.ToHashSet();
        var off = Compute(release, list, Environment.GetEnvironmentVariable("DMOFFICE_FEATURES"));
        (Shown, var extra) = Display(release, list, off);
        ShownExtra = extra;
        // Demo-Server: einiges ist dort immer aus (Tresor, Importprofile)
        if (Demo.Enabled) off.UnionWith(Demo.FeaturesOff);
        // dmOffice Desktop: Einzelplatz ohne Bereiche für mehrere Benutzer, Server-Betrieb und Plugins
        return off;
    }

    /// <summary>Nicht freigeschaltet: Version der Kennung über der dieses Stands oder „aus“, dann DMOFFICE_FEATURES.</summary>
    internal static HashSet<string> Compute(string release, Dictionary<string, string> list, string? env)
    {
        var off = list.Where(kv => !Released(kv.Value, release)).Select(kv => kv.Key).ToHashSet();
        foreach (var part in (env ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (part.Equals("all", StringComparison.OrdinalIgnoreCase)) off.Clear();
            // Versionsnummer: verhalten wie diese Version (Testserver der nächsten Version)
            else if (char.IsDigit(part[0])) off.RemoveWhere(id => list.TryGetValue(id, out var since) && Released(since, part));
            else if (part.StartsWith('+')) off.Remove(part[1..]);
            else if (part.StartsWith('-')) off.Add(part[1..]);
        }
        return off;
    }

    /// <summary>Angezeigte Version und die Funktionen, die darüber hinaus freigeschaltet sind.</summary>
    internal static (string Shown, List<string> Extra) Display(string release, Dictionary<string, string> list, HashSet<string> off)
    {
        var shown = release;
        var later = list.Values.Where(v => Version.TryParse(v, out _) && !Released(v, release)).Distinct().OrderBy(Version.Parse);
        foreach (var v in later)
        {
            if (list.Where(kv => kv.Value == v).Any(kv => off.Contains(kv.Key))) break;
            shown = v;
        }
        var extra = list.Where(kv => !Released(kv.Value, shown) && !off.Contains(kv.Key)).Select(kv => kv.Key).Order().ToList();
        return (shown, extra);
    }

    private static bool Released(string since, string release) =>
        Version.TryParse(since, out var s) && Version.TryParse(release, out var r) && s <= r;

    // Pfade der API je Kennung - wer nicht freigeschaltet ist, bekommt 404
    private static readonly (Regex Path, string Id)[] Paths =
    [
        (new(@"^/api/journal(/|$)", RegexOptions.IgnoreCase), Journal), // [feature:journal]
        (new(@"^/api/household/(\d+/)?inventory(/|$)", RegexOptions.IgnoreCase), HouseholdItems), // [feature:hhitems]
        (new(@"^/api/household/\d+/inventory/(items/\d+/)?recognize(/|$)", RegexOptions.IgnoreCase), HouseholdItemsAi), // [feature:hhitemsai]
        // [feature:hhaiadmin]
        (new(@"^/api/admin/household(/|$)", RegexOptions.IgnoreCase), HouseholdAiAdmin),
        (new(@"^/api/admin/household(/|$)", RegexOptions.IgnoreCase), Household),
        // [/feature:hhaiadmin]
        (new(@"^/api/household(/|$)", RegexOptions.IgnoreCase), Household), // [feature:household]
        (new(@"^/api/(admin/)?gatekeeper(/|$)", RegexOptions.IgnoreCase), GateKeeper), // [feature:gatekeeper]
        (new(@"^/api/headlines(/|$)", RegexOptions.IgnoreCase), Headlines), // [feature:headlines]
        (new(@"^/api/admin/security/proxies(/|$)", RegexOptions.IgnoreCase), ProxyConfirm), // [feature:proxyconfirm]
        (new(@"^/api/admin/public-url(/|$)", RegexOptions.IgnoreCase), PublicUrl), // [feature:publicurl]
        (new(@"^/api/(sftp|auth/restore)/(host-key|trust-host)$", RegexOptions.IgnoreCase), SftpTrust), // [feature:sftptrust]
        // Plugin-Rahmen: Liste und Verwaltung (Routen der Plugins selbst sperrt PluginHost)
        (new(@"^/api/(admin/)?plugins(/|$)", RegexOptions.IgnoreCase), Plugins),
        (new(@"^/api/(auth|admin)/oidc(/|$)", RegexOptions.IgnoreCase), Oidc),
        (new(@"^/api/gallery/save(/|$)", RegexOptions.IgnoreCase), SaveToAblage),
        (new(@"^/api/settings/forward-targets(/|$)", RegexOptions.IgnoreCase), RuleForward),
        (new(@"^/forward-confirm(/|$)", RegexOptions.IgnoreCase), RuleForward),
        (new(@"^/api/(auth/)?emergency(/|$)", RegexOptions.IgnoreCase), Emergency),
        (new(@"^/n(/|$)", RegexOptions.IgnoreCase), Emergency),
        (new(@"^/api/mail/aliases(/|$)", RegexOptions.IgnoreCase), Catchall),
        (new(@"^/api/mail/aliases/(sites|reply-from|senders)$", RegexOptions.IgnoreCase), CatchallDomains), // [feature:catchalldomains]
        (new(@"^/api/mail/(expiries$|[^/]+/expire(/|$))", RegexOptions.IgnoreCase), MailExpiry),
        (new(@"^/api/mail/(pgp(/|$)|[^/]+/signature$)", RegexOptions.IgnoreCase), Pgp),
        (new(@"^/api/mail/snippets(/|$)", RegexOptions.IgnoreCase), MailSnippets), // [feature:mailsnippets]
        (new(@"^/api/mail/signatures(/|$)", RegexOptions.IgnoreCase), MailSignatures), // [feature:mailsignatures]
        (new(@"^/api/files/coedit(/|$)", RegexOptions.IgnoreCase), DmTable), // [feature:dmtable]
        (new(@"^/api/files/(categories|tags/items)(/|$)", RegexOptions.IgnoreCase), FileCategories),
        (new(@"^/api/admin/virus(/|$)", RegexOptions.IgnoreCase), VirusScan),
        // Systemprotokoll auf Dauer: frühere Tage aus <Daten>/logs
        (new(@"^/api/admin/log/days?(/|$)", RegexOptions.IgnoreCase), SyslogFile),
        (new(@"^/api/admin/users/[^/]+/(lock|unlock)$", RegexOptions.IgnoreCase), UserLock),
        (new(@"^/api/tresor(/|$)", RegexOptions.IgnoreCase), Vault),
        (new(@"^/api/gallery/imports(/|$)", RegexOptions.IgnoreCase), ImportProfiles),
        (new(@"^/api/gallery/lens(/|$)", RegexOptions.IgnoreCase), LensCorr), // [feature:lenscorr]
        (new(@"^/api/gallery/lens/lib(/|$)", RegexOptions.IgnoreCase), LensLib), // [feature:lenslib]
        (new(@"^/api/dms(/|$)", RegexOptions.IgnoreCase), Dms),
        (new(@"^/api/mail/[^/]+/to-dms$", RegexOptions.IgnoreCase), Dms),
        // Kontoumsätze aus Kontoauszügen, ohne Verbindung zur Bank
        // E-Rechnungen empfangen: Auswertung am DMS-Dokument und an Mail-Anhängen
        // Einträge zusammenführen
        (new(@"^/api/dms/lists/merge$", RegexOptions.IgnoreCase), DmsMerge),
        // Bankzugang per FinTS: Person und Verwaltung, wie FinTsApi.On()
        (new(@"^/api/notes/(vault/|databases/[^/]+/(tresor|out)$)", RegexOptions.IgnoreCase), Vault),
        (new(@"^/api/notes/(vault/[^/]+/)?-?\d+/versions(/|$)", RegexOptions.IgnoreCase), NotesVersions),
        // Einheitliches Rückgängig: Mails zurückverschieben, gelöschten Tagebuch-Eintrag wiederherstellen
        (new(@"^/api/mail/[^/]+/move-back$", RegexOptions.IgnoreCase), UndoAll),
        (new(@"^/api/journal/entries/\d+/[^/]+/restore$", RegexOptions.IgnoreCase), UndoAll),
        // Module (Hauptschalter des Admins). Ein Pfad kann zu mehreren Kennungen gehören - aus ist er, wenn eine davon aus ist.
        (new(@"^/api/audio(/|$)", RegexOptions.IgnoreCase), Audio),
        (new(@"^/api/gallery/export(/|$)", RegexOptions.IgnoreCase), PhotoExport), // [feature:photoexport]
        // Galerie: /api/gallery/info schreibt Bildangaben auch für die Dateien-Ansicht und bleibt erreichbar
        (new(@"^/api/(gallery(?!/info$)|public-album)(/|$)", RegexOptions.IgnoreCase), Gallery),
        (new(@"^/api/notes(/|$)", RegexOptions.IgnoreCase), Notes),
        (new(@"^/api/pim/(tasks|lists|list-people)(/|$)", RegexOptions.IgnoreCase), Tasks),
        // Eigene Schalter innerhalb von Teams: vor der allgemeinen Regel (gesperrt wird, sobald eine der zutreffenden Regeln aus ist)
        // Aufgaben: gelöschte direkt danach wiederherstellen („Rückgängig“)
        (new(@"^/api/pim/tasks/\d+/[^/]+/restore$", RegexOptions.IgnoreCase), TaskClip),
        // Office: nur die Editor-Anbindung - Öffnen und Herunterladen in den Dateien bleibt
        (new(@"^/(api/office|wopi|onlyoffice)(/|$)", RegexOptions.IgnoreCase), Office),
        // Bereiche, die nur ein Profil ausblendet (dmOffice Desktop); auf Servern gelten diese Kennungen immer
        (new(@"^/api/admin/storage/(test|sync|forget-other|restore|mode)$", RegexOptions.IgnoreCase), Extender),
        (new(@"^/api/admin/storage/(backup|files-backup|backups|profile|former)(/|$)", RegexOptions.IgnoreCase), Backup),
        (new(@"^/api/admin/users/[^/]+/(lock|unlock|reset-2fa)$", RegexOptions.IgnoreCase), UserAdmin),
        (new(@"^/api/files/(shares|shared)(/|$)", RegexOptions.IgnoreCase), Sharing),
        (new(@"^/api/pim/shares(/|$)", RegexOptions.IgnoreCase), Sharing),
        (new(@"^/api/notes/((shared|shares|single-shared)(/|$)|\d+/shares$)", RegexOptions.IgnoreCase), Sharing),
        (new(@"^/api/files/links(/|$)", RegexOptions.IgnoreCase), PublicLinks),
        (new(@"^/api/(public|public-album)/", RegexOptions.IgnoreCase), PublicLinks),
        (new(@"^/api/gallery/albums/\d+/links(/|$)", RegexOptions.IgnoreCase), PublicLinks),
        (new(@"^/api/admin/security(/|$)", RegexOptions.IgnoreCase), SecurityCenter),
        (new(@"^/api/admin/external/server(/|$)", RegexOptions.IgnoreCase), ServerMounts),
        (new(@"^/api/admin/update(/|$)", RegexOptions.IgnoreCase), ServerUpdates),
        (new(@"^/api/app/", RegexOptions.IgnoreCase), MobileApp),
        (new(@"^/api/pdf/", RegexOptions.IgnoreCase), PdfConvert), // [feature:pdfconvert]
    ];

    /// <summary>
    /// Wie <see cref="Paths"/>, aber nur für eine Methode: Lesen bleibt, Ändern ist mit der Kennung aus. Server-Mounts:
    /// Ohne die Kennung (dmOffice Desktop) zeigt die Verwaltung die Liste nicht; ändern lässt sie sich dann auch nicht über die API.
    /// </summary>
    private static readonly (string Method, Regex Path, string Id)[] MethodPaths =
    [
        ("PUT", new(@"^/api/admin/external/?$", RegexOptions.IgnoreCase), ServerMounts),
    ];

    /// <summary>Kennung, zu der ein Pfad der API gehört (oder null) - die erste passende.</summary>
    internal static string? OfPath(string path) => Paths.FirstOrDefault(p => p.Path.IsMatch(path)).Id;

    /// <summary>Gehört der Pfad (mit der Methode, falls angegeben) zu einer Kennung, die aus ist?</summary>
    internal static bool Blocked(string path, string? method = null)
    {
        return Paths.Any(p => !On(p.Id) && p.Path.IsMatch(path))
            || (method != null && MethodPaths.Any(p => !On(p.Id) && string.Equals(p.Method, method, StringComparison.OrdinalIgnoreCase) && p.Path.IsMatch(path)));
    }


    public static void Use(WebApplication app)
    {
        // Hauptschalter der Module aus den Einstellungen, auch nach jeder Änderung
        var config = app.Services.GetRequiredService<ServerConfig>();
        SetModulesOff(config.Current.ModulesOff);
        config.Changed += () => SetModulesOff(config.Current.ModulesOff);
        app.Use(async (ctx, next) =>
        {
            if ((_off.Count > 0 || _modulesOff.Count > 0) && Blocked(ctx.Request.Path.Value ?? "", ctx.Request.Method))
            {
                ctx.Response.StatusCode = StatusCodes.Status404NotFound;
                return;
            }
            await next();
        });
    }
}
