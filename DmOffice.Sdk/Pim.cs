using Microsoft.AspNetCore.Http;

namespace DmOffice.Sdk;

// Kennung pimext (2.3): Kalender und Aufgaben für Plugins (K1-K7 aus dem Konzept „Projekte als Plugin“). Alle Dienste über DI;
// ältere Kerne bieten sie nicht an - über GetService holen. Grundsatz: Ein Plugin kommt über diese Dienste nie weiter als der
// Benutzer, für den es handelt; die Rechte prüft der Kern.

/// <summary>
/// Ein Kalender oder eine Aufgabenliste, wie ein Benutzer sie sieht. Id: wie in der Oberfläche (eigene positiv, mit ihm geteilte
/// negativ). OwnerId/OwnerCollection: Besitzer und Kennung in dessen Daten (für eigene gleich Id). Components: „VEVENT“, „VTODO“.
/// CanWrite: eigene (außer abonnierte) oder mit Bearbeitungsrecht geteilte. ShowOnly: nur gezeigt - ansehen ja, nie exportieren
/// oder kopieren. ClaimedBy: Schlüssel des Plugins, das die Liste beansprucht (<see cref="IListClaimer"/>), sonst null.
/// </summary>
public sealed record PimCollection(long Id, string OwnerId, long OwnerCollection, string Name, string? Color, string? Description,
    IReadOnlyList<string> Components, bool Own, bool CanWrite, bool ShowOnly, long SyncToken, string? ClaimedBy);

/// <summary>Ein Termin oder eine Aufgabe als iCalendar-Text (VCALENDAR), so wie gespeichert. Etag wie bei CalDAV.</summary>
public sealed record PimItem(string Uri, string? Uid, string Component, string Etag, string Data);

/// <summary>
/// K1: Kalender und Aufgabenlisten für Plugins - dieselben Prüfungen, ETags und Sync-Tokens wie Weboberfläche und CalDAV; jede
/// Änderung geht als Ereignis an die <see cref="IPimListener"/> (außer an den Absender selbst). Source: Schlüssel des Plugins.
/// Bei einer Anfrage die Variante mit HttpContext nehmen; die mit userId nur für Arbeit im Hintergrund oder im Auftrag des
/// Besitzers einer Liste, den das Plugin selbst festgehalten hat - nie eine Kennung aus der Anfrage durchreichen.
/// </summary>
public interface IPim
{
    IPimSession For(HttpContext http, string source);
    IPimSession For(string userId, string source);
}

/// <summary>
/// Sicht eines Benutzers auf seine und mit ihm geteilte Kalender und Listen (ohne Tagebücher). Unbekannte oder nicht sichtbare
/// Kennungen: KeyNotFoundException; ohne Recht: UnauthorizedAccessException; ETag passt nicht: InvalidOperationException
/// („precondition“).
/// </summary>
public interface IPimSession
{
    string UserId { get; }
    /// <summary>Zeitzone des Benutzers.</summary>
    TimeZoneInfo Zone { get; }
    /// <summary>Eigene und mit dem Benutzer geteilte Kalender und Listen.</summary>
    IReadOnlyList<PimCollection> Collections();
    /// <summary>Eine Sammlung nach Kennung (wie in der Oberfläche); null, wenn der Benutzer sie nicht sieht.</summary>
    PimCollection? Collection(long id);
    /// <summary>Neue eigene Sammlung (components: „VTODO“, „VEVENT“ oder „VEVENT,VTODO“).</summary>
    PimCollection CreateCollection(string name, string? color, string? description, string components = "VTODO");
    /// <summary>Name, Farbe, Beschreibung einer eigenen Sammlung; null lässt den Wert.</summary>
    void UpdateCollection(long id, string? name, string? color, string? description);
    /// <summary>Eigene Sammlung samt Inhalt und Freigabe löschen; die letzte bleibt (ArgumentException).</summary>
    void DeleteCollection(long id);
    /// <summary>Inhalt einer Sammlung; component: nur „VTODO“ bzw. „VEVENT“.</summary>
    IReadOnlyList<PimItem> Items(long id, string? component = null);
    PimItem? Item(long id, string uri);
    /// <summary>Anlegen oder ersetzen (ifMatch: nur bei diesem ETag; ifNoneMatch „*“: nur neu). Gibt den neuen ETag.</summary>
    string Put(long id, string uri, string data, string? ifMatch = null, string? ifNoneMatch = null);
    /// <summary>Löschen; false, wenn es den Eintrag nicht gab.</summary>
    bool Delete(long id, string uri, string? ifMatch = null);
    /// <summary>Freier Name für einen neuen Eintrag (.ics).</summary>
    string NewUri();
}

/// <summary>
/// K3: Änderung an einem Kalender oder einer Liste - aus Weboberfläche, App, CalDAV, Pukki oder einem Plugin. OwnerId/Collection:
/// Besitzer und Kennung in dessen Daten. Uri: geänderter Eintrag (null: unbekannt oder mehrere). CollectionDeleted: die Sammlung
/// ist weg. ActorId: wer geändert hat (null im Hintergrund). Source: Plugin, das über <see cref="IPim"/> geschrieben hat, sonst null.
/// </summary>
public sealed record PimChange(string OwnerId, long Collection, string? Uri, bool CollectionDeleted, string? ActorId, string? Source);

/// <summary>
/// K3: Empfänger für <see cref="PimChange"/> (über DI anmelden, mehrere erlaubt). Kommt synchron nach dem Speichern; was länger als
/// ein paar Sekunden braucht, läuft im Hintergrund weiter, Fehler bleiben folgenlos (nur im Protokoll). Eigene Änderungen
/// (Source = Key) kommen nicht an. Der Empfänger prüft selbst, ob sein Plugin an ist, und hält sich kurz.
/// </summary>
public interface IPimListener
{
    /// <summary>Schlüssel des Plugins.</summary>
    string Key { get; }
    void Changed(PimChange change);
}

/// <summary>
/// K2: Ein Plugin beansprucht Listen (über DI anmelden): Aufgaben zeigt sie in einer eigenen Gruppe, der Teilen-Dialog verweist mit
/// <see cref="ShareHint"/> auf die Verwaltung im Plugin, Zuständig darf ein Platzhalter sein (<see cref="PimAssignee"/>).
/// <see cref="Claims"/> wird oft gefragt: schnell antworten, nicht werfen.
/// </summary>
public interface IListClaimer
{
    string Key { get; }
    /// <summary>Name der Gruppe in Aufgaben.</summary>
    LocalText Group { get; }
    /// <summary>Warum der normale Teilen-Dialog gesperrt ist und wo die Freigabe stattdessen entsteht.</summary>
    LocalText ShareHint { get; }
    /// <summary>Gehört die Liste (Kennung in den Daten des Besitzers) diesem Plugin?</summary>
    bool Claims(string ownerId, long collection);
}

/// <summary>K4: Zuständig (X-DM-ASSIGNEE) ist eine Benutzerkennung oder - nur in beanspruchten Listen - ein Platzhalter ohne Konto.</summary>
public static class PimAssignee
{
    public const string PlaceholderPrefix = "fn:";
    public static bool IsPlaceholder(string? who) => who is { Length: > 0 } && who.StartsWith(PlaceholderPrefix, StringComparison.Ordinal);
    /// <summary>Text des Platzhalters (ohne Präfix), sonst null.</summary>
    public static string? PlaceholderText(string? who) => IsPlaceholder(who) ? who![PlaceholderPrefix.Length..] : null;
    /// <summary>Platzhalter aus einem Text (gekürzt auf 80 Zeichen); leer: null.</summary>
    public static string? Placeholder(string? text) =>
        text?.Trim() is { Length: > 0 } t ? PlaceholderPrefix + t[..Math.Min(t.Length, 80)] : null;
}

/// <summary>Ein Mitglied einer Freigabe. Level: „share“ (bearbeiten), „send“ (nur lesen), „show“ (nur zeigen).</summary>
public sealed record ShareMember(string UserId, string Level);

/// <summary>K5: Freigaben eigener Kalender, Listen und Ordner setzen. Varianten wie bei <see cref="IPim"/>.</summary>
public interface ISharing
{
    ISharingSession For(HttpContext http);
    ISharingSession For(string userId);
}

/// <summary>Freigaben im Namen eines Benutzers - nur für seine eigenen Sammlungen und Ordner; Mitglieder nur Benutzer des Servers.</summary>
public interface ISharingSession
{
    IReadOnlyList<ShareMember> ListMembers(long collection);
    /// <summary>Mitglieder setzen (leer: Freigabe aufheben); readOnly: wer davon nur lesen darf.</summary>
    void ShareList(long collection, IEnumerable<string> members, IEnumerable<string>? readOnly = null);
    IReadOnlyList<ShareMember> FolderMembers(string path);
    /// <summary>Ordner der Dateiablage (Pfad wie in Dateien, etwa „Gruppen/Team A“).</summary>
    void ShareFolder(string path, IEnumerable<string> members, IEnumerable<string>? readOnly = null);
}

/// <summary>Verweis auf einen Termin oder eine Aufgabe (Besitzer, Kennung in dessen Daten, Name des Eintrags).</summary>
public sealed record PimItemRef(string OwnerId, long Collection, string Uri, string Title, bool Task = true);

/// <summary>
/// K6: Meldung an einen Benutzer über Pukki (Chat, Push aufs Handy, Web-Push). Verweise auf Einträge, die der Empfänger nicht
/// sieht, fallen weg.
/// </summary>
public interface IUserNotify
{
    /// <summary>Sprache, in der Pukki mit dem Benutzer spricht: „de“ oder „en“.</summary>
    string Language(string userId);
    void Notify(string userId, string text, IReadOnlyList<PimItemRef>? refs = null);
}

/// <summary>Zeitraum ganzer Tage: From einschließlich, To ausschließlich.</summary>
public sealed record DateSpan(DateOnly From, DateOnly To);

/// <summary>
/// K7: Abwesenheit. Lesen: nur Zeiträume ganztägiger, belegter Termine aus den eigenen Kalendern des Benutzers (ohne abonnierte,
/// verknüpfte und besondere), ohne Termindetails. Eintragen nur für sich selbst, als ganztägiger Termin im eigenen Kalender.
/// </summary>
public interface IAbsence
{
    IReadOnlyList<DateSpan> Spans(string userId, DateOnly from, DateOnly to);
    /// <summary>Für die angemeldete Person: ganztägig belegter Termin von from bis to (ausschließlich) im ersten eigenen Kalender.</summary>
    PimItemRef Add(HttpContext http, DateOnly from, DateOnly to, string title);
}
