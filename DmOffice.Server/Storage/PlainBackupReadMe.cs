using System.Globalization;
using System.Text;
using DmOffice.Core;

namespace DmOffice.Storage;

/// <summary>Die LIESMICH.txt (README.txt) im Ziel des Datenexports: was das ist, wie es aufgebaut ist, womit man was öffnet, was fehlt.
/// Deutsch und Englisch in einer Datei - im Notfall soll sie jeder ohne dmOffice verstehen.</summary>
public static class PlainBackupReadMe
{
    public static string Text(UserSpace space, PlainBackupSettings s, DateTime startedUtc, IServiceProvider? services = null)
    {
        var local = TimeZoneInfo.ConvertTimeFromUtc(startedUtc, space.Zone);
        var L = PlainLang.For(s.Lang);
        var on = PlainBackupAreas.Available(space, services).Where(s.Areas.Contains).ToHashSet();
        string Area(string key, string de, string en) => on.Contains(key) ? $"  {de} / {en}\n" : "";
        var keep = s.TrashDays == 0 ? "nie entfernt" : $"nach {s.TrashDays} Tagen entfernt";
        var keepEn = s.TrashDays == 0 ? "never removed" : $"removed after {s.TrashDays} days";
        var sb = new StringBuilder();
        var noChatDe = on.Contains(PlainBackup.Chat) ? "" : "Chat, "; // [feature:exportfull]
        var noChatEn = on.Contains(PlainBackup.Chat) ? "" : "chat, "; // [feature:exportfull]
        sb.Append($"""
            Datenexport aus dmOffice
            ================================

            Person: {space.User.DisplayName} ({space.User.Login})
            Zuletzt exportiert: {local.ToString("dd.MM.yyyy HH:mm", CultureInfo.InvariantCulture)} ({space.Zone.Id})

            Diese Ordner sind eine lesbare Kopie der Daten aus dmOffice. Sie lassen sich ohne dmOffice öffnen.
            Die Kopie wird nur geschrieben: Änderungen hier kommen nicht nach dmOffice zurück.

            Enthalten:

            """);
        sb.Append(Area(PlainBackup.Files, $"{L.Files}/ – Dateien der Ablage im Original, in ihrer Ordnerstruktur (auch Fotos der Galerie)", $"{L.Files}/ – stored files as originals, in their folders (including gallery photos)"));
        sb.Append(Area(PlainBackup.Gallery, $"{L.Gallery}/{L.Albums} – Alben mit den Pfaden der Fotos", $"{L.Gallery}/{L.Albums} – albums with the paths of their photos"));
        sb.Append(Area(PlainBackup.Calendar, $"{L.Calendar}/*.ics – je Kalender eine Datei, in jedes Kalenderprogramm importierbar", $"{L.Calendar}/*.ics – one file per calendar, importable into any calendar app"));
        sb.Append(Area(PlainBackup.Tasks, $"{L.Tasks}/*.ics – je Aufgabenliste eine Datei", $"{L.Tasks}/*.ics – one file per task list"));
        sb.Append(Area(PlainBackup.Contacts, $"{L.Contacts}/*.vcf – je Adressbuch eine Datei mit allen Kontakten", $"{L.Contacts}/*.vcf – one file per address book"));
        sb.Append(Area(PlainBackup.Notes, $"{L.Notes}/*.md – je Notiz eine Markdown-Datei, Bilder und Anhänge im Ordner „…{L.Attachments}“", $"{L.Notes}/*.md – one Markdown file per note, images and attachments in the folder \"…{L.Attachments}\""));
        // [feature:dmsfieldsexport]
        var fields = Features.On(Features.DmsFieldsExport);
        var fieldsDe = fields ? ", Rolle" + (Features.On(Features.DmsFields) ? ", eigene Felder" : "") : "";
        var fieldsEn = fields ? " including role" + (Features.On(Features.DmsFields) ? " and custom fields" : "") : "";
        // [feature:dmsfieldsexport:else]
        // var fieldsDe = "";
        // var fieldsEn = "";
        // [/feature:dmsfieldsexport]
        sb.Append(Area(PlainBackup.Dms, $"{L.Dms}/{L.DmsList}.csv und .json – Titel, Datum, Korrespondent, Typ, Tags{fieldsDe} je Dokument; die Dokumente selbst unter {L.Files}/, getrennt gehaltene Originale unter {L.Dms}/{L.Originals}/", $"{L.Dms}/{L.DmsList}.csv and .json – metadata per document{fieldsEn}; the documents are under {L.Files}/, separately kept originals under {L.Dms}/{L.Originals}/"));
        // [feature:journal]
        sb.Append(Area(PlainBackup.Journal, $"{L.Journal}/<Tagebuch>/<Jahr>/*.md – je Eintrag eine Markdown-Datei; Fotos, Videos und Sprachaufnahmen daneben im Ordner Media/", $"{L.Journal}/<journal>/<year>/*.md – one Markdown file per entry; photos, videos and voice recordings next to it in Media/"));
        // [/feature:journal]
        // [feature:exportmore]
        // [feature:household]
        sb.Append(Area(PlainBackup.Household, $"{L.Household}/<Haushalt>/ – Buchungen, Belege und, soweit vorhanden, Inventar der Haushalte, in denen du Mitglied bist", $"{L.Household}/<household>/ – entries, receipts and, where present, the inventory of the households you are a member of"));
        // [/feature:household]
        sb.Append(Area(PlainBackup.Audio, $"{L.Audio}/*.m3u8 – Wiedergabelisten (ohne die Musikdateien)", $"{L.Audio}/*.m3u8 – playlists (without the music files)"));
        // [feature:headlines]
        sb.Append(Area(PlainBackup.Headlines, $"{L.Headlines}/*.opml – abonnierte Quellen", $"{L.Headlines}/*.opml – subscribed sources"));
        // [/feature:headlines]
        // [/feature:exportmore]
        // [feature:exportfull]
        sb.Append(Area(PlainBackup.Chat, "Chat/*.md – je Unterhaltung eine Markdown-Datei mit dem Verlauf; Anhänge sind nur mit Namen genannt", "Chat/*.md – one Markdown file per conversation with its history; attachments are named only"));
        sb.Append(Area(PlainBackup.Prefs, "Settings/*.json – Signaturen, Textbausteine und Regeln für Mail sowie eigene Foto-Filter", "Settings/*.json – signatures, text snippets and rules for mail, and your own photo filters"));
        sb.Append(Area(PlainBackup.Files, "Metadata/Files.json – Tags, Kategorien und Favoriten der Dateien (Pfade wie in diesem Export)", "Metadata/Files.json – tags, categories and favorites of the files (paths as in this export)"));
        sb.Append(Area(PlainBackup.Gallery, $"{L.Gallery}/Photos.json – Sterne, Titel, Beschreibung, Schlagwörter, Markierung, Favorit und Bearbeitung je Foto", $"{L.Gallery}/Photos.json – stars, title, description, keywords, label, favorite and edit settings per photo"));
        sb.Append(Area(PlainBackup.Calendar, $"{L.Calendar}/Calendars.json – Farben, Beschreibungen, Erinnerungen und Abos der Kalender", $"{L.Calendar}/Calendars.json – colors, descriptions, reminders and subscriptions of the calendars"));
        sb.Append(Area(PlainBackup.Tasks, $"{L.Tasks}/Lists.json – Farben, Listenart und Board der Aufgabenlisten", $"{L.Tasks}/Lists.json – colors, list type and board of the task lists"));
        sb.Append(Area(PlainBackup.Contacts, $"{L.Contacts}/AddressBooks.json – Namen und Beschreibungen der Adressbücher", $"{L.Contacts}/AddressBooks.json – names and descriptions of the address books"));
        sb.Append(Area(PlainBackup.Notes, $"{L.Notes}/Folders.json – Ordner der Notizen, auch leere; die Farbe einer Notiz steht in ihrer Kopfzeile", $"{L.Notes}/Folders.json – folders of the notes, including empty ones; the color of a note is in its header"));
        sb.Append(Area(PlainBackup.Dms, $"{L.Dms}/Lists.json – Dokumentlisten und Felddefinitionen", $"{L.Dms}/Lists.json – document lists and field definitions"));
        // [feature:exportfull:else]
        // var noChatDe = "Chat, ";
        // var noChatEn = "chat, ";
        // [/feature:exportfull]
        sb.Append($"""

            Öffnen:
              .ics → Kalenderprogramm (Outlook, Thunderbird, Google Kalender, Apple Kalender)
              .vcf → Adressbuch (Kontakte-App, Outlook, Thunderbird)
              .md  → Texteditor oder Markdown-Programm
              .csv → Tabellenkalkulation (Excel, LibreOffice); Trennzeichen Semikolon
              .json → Texteditor

            """);
        // [feature:exportmore]
        if (on.Contains(PlainBackup.Audio)) sb.Append("  .m3u8 → Abspielprogramm (z. B. VLC)\n");
        // [feature:headlines]
        if (on.Contains(PlainBackup.Headlines)) sb.Append("  .opml → Feed-Programm (Import)\n");
        // [/feature:headlines]
        // [/feature:exportmore]
        // Tresor: nur erwähnt, wo es ihn gibt
        var vaultDe = $" Der Tresor ist nur enthalten, wenn er als Cryptomator-Ordner unter\n{L.Files}/ liegt (dann verschlüsselt, zu öffnen mit Cryptomator und dem Tresor-Passwort).";
        var vaultEn = $" The vault is only\nincluded if it lies under {L.Files}/ as a Cryptomator folder (encrypted; open it with Cryptomator and the vault password).";
        sb.Append($"""
            Der versteckte Ordner .trash:
              Was in dmOffice gelöscht wurde, bleibt hier zunächst erhalten – mit derselben Ordnerstruktur.
              {(s.Versions ? "Auch ältere Versionen geänderter Dateien liegen dort (höchstens eine je Tag, bei Kalendern, Kontakten und Listen eine je Woche).\n  " : "")}Liegt dort schon etwas mit gleichem Namen, steht das Datum im Namen, z. B. „Rechnung (2026-10-31).pdf“.
              Einträge in .trash werden {keep}.
              Versteckte Ordner muss man im Dateimanager eventuell erst einblenden.

            Nicht enthalten: E-Mails (liegen beim Mailanbieter), externe Ordner, frühere Versionen und Papierkorb aus
            dmOffice, {noChatDe}Passwörter und Schlüssel.{vaultDe}

            Alles auf dem eigenen Rechner: diesen Zielordner mit dem Programm des Anbieters (z. B. pCloud Drive) oder einem
            WebDAV-Programm auf den PC synchronisieren.

            ---

            Data export from dmOffice. Last export: {local.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture)}.
            These folders are a readable copy of the data in dmOffice and can be opened without dmOffice. The copy is
            write-only: changes made here do not go back to dmOffice. The hidden folder .trash keeps deleted items
            {(s.Versions ? "and older versions of changed files " : "")}with the same folder structure; names get the date if needed. Items in .trash are {keepEn}.
            Not included: e-mail, external folders, previous versions and trash in dmOffice, {noChatEn}passwords and keys.{vaultEn}
            To have everything on your own computer, sync this target folder to your PC.

            """);
        return sb.ToString();
    }
}
