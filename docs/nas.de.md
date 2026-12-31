# dmOffice auf Synology und QNAP

*[English version](nas.md)*

> **Noch nicht auf einem Gerät getestet.** Uns steht weder ein Synology- noch ein QNAP-Gerät zur Verfügung. Deshalb konnten wir
> die Installation leider nicht testen und verlassen uns auf die Dokumentation der beiden Anbieter. Umso mehr freuen wir uns über
> Rückmeldungen: Hat die Installation funktioniert, wie gut lief sie, und was lässt sich verbessern? Schick uns ein Ticket über
> unseren [Supportbereich](https://hilfe.dmoffice.de/support). Bitte nenne das Modell und die Version von DSM, QTS oder QuTS hero.
> Hauptschlüssel und Einrichtungscode gehören nicht in die Rückmeldung.

dmOffice läuft auf dem NAS als Container. Nötig sind ein Ordner für die Daten, ein Hauptschlüssel und die Compose-Datei für
[Synology](../nas/synology/docker-compose.yml) oder [QNAP](../nas/qnap/docker-compose.yml).

## Voraussetzungen

| | Synology | QNAP |
|---|---|---|
| Prozessor | Intel oder AMD (64 Bit) | Intel oder AMD (64 Bit) |
| System | DSM 7.2 oder neuer | QTS oder QuTS hero mit Container Station 3 |
| App | **Container Manager** aus dem Paket-Zentrum | **Container Station** aus dem App Center |

Das Image gibt es nur für Intel- und AMD-Prozessoren (`linux/amd64`). Auf Modellen mit ARM-Prozessor läuft es nicht.

## Hauptschlüssel erzeugen

Der Hauptschlüssel schützt die Datenbanken. Ohne ihn startet eine neue Installation nicht. Am einfachsten erzeugt ihn ein
Passwortmanager: 64 Zeichen, nur Buchstaben und Ziffern. Auf einem Rechner mit OpenSSL geht es auch mit diesem Befehl:

```sh
openssl rand -hex 32
```

**Hauptschlüssel verloren heißt Daten verloren.** Bewahre ihn außerhalb des NAS auf, zum Beispiel im Passwortmanager.

## Synology

### 1. Ordner anlegen

1. **Container Manager** im Paket-Zentrum installieren.
2. In der File Station den freigegebenen Ordner `docker` öffnen. Fehlt er, lässt er sich unter *Systemsteuerung* →
   *Freigegebener Ordner* anlegen.
3. Darin den Ordner `dmoffice` anlegen und in `dmoffice` den Ordner `data`.

### 2. Projekt erstellen

1. **Container Manager** → *Projekt* → *Erstellen* öffnen.
2. **Projektname:** `dmoffice`
3. **Pfad:** der Ordner `docker/dmoffice`
4. **Quelle:** eine `docker-compose.yml` mit dem Editor erstellen und diesen Text einfügen. Es gibt ihn auch als
   [fertige Datei](../nas/synology/docker-compose.yml).

```yaml
services:
  dmoffice:
    image: ghcr.io/taloan/dmoffice:latest
    container_name: dmoffice
    ports:
      - "8480:8080"
    environment:
      DMOFFICE_MASTER_KEY: ""
      TZ: Europe/Berlin
    volumes:
      - /volume1/docker/dmoffice/data:/data
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    cap_add:
      - CHOWN
      - SETUID
      - SETGID
    restart: unless-stopped
```

5. Den eigenen Hauptschlüssel zwischen die Anführungszeichen setzen. Liegt der Ordner `docker` auf einem anderen Volume,
   `/volume1` entsprechend ändern.
6. Das Webportal über Web Station wird nicht gebraucht. Den Assistenten mit *Fertig* abschließen und das Projekt starten.

### 3. Einrichtungscode ablesen

*Container* → `dmoffice` → *Details* → *Protokoll* öffnen. Weiter geht es mit [Erster Start](#erster-start).

## QNAP

Die Bezeichnungen der Container Station stammen aus der englischen Anleitung von QNAP. In einer deutschen Oberfläche können sie
anders lauten.

### 1. Ordner anlegen

1. **Container Station** im App Center installieren.
2. In der File Station den Freigabeordner `Container` öffnen. Fehlt er, geht auch ein anderer Freigabeordner. Dann den Pfad in
   der Compose-Datei anpassen.
3. Darin den Ordner `dmoffice` anlegen und in `dmoffice` den Ordner `data`.

### 2. Anwendung erstellen

1. **Container Station** → *Applications* → *Create* öffnen.
2. **Application name:** `dmoffice`
3. Diesen Text in das Feld für das Docker-Compose-YAML einfügen. Es gibt ihn auch als
   [fertige Datei](../nas/qnap/docker-compose.yml).

```yaml
services:
  dmoffice:
    image: ghcr.io/taloan/dmoffice:latest
    container_name: dmoffice
    ports:
      - "8480:8080"
    environment:
      DMOFFICE_MASTER_KEY: ""
      TZ: Europe/Berlin
    volumes:
      - /share/Container/dmoffice/data:/data
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    cap_add:
      - CHOWN
      - SETUID
      - SETGID
    restart: unless-stopped
```

4. Den eigenen Hauptschlüssel zwischen die Anführungszeichen setzen.
5. Den Text mit *Validate* prüfen, danach auf *Create* klicken.

### 3. Einrichtungscode ablesen

*Applications* → `dmoffice` → *Logs* öffnen. Weiter geht es mit [Erster Start](#erster-start).

## Erster Start

1. Im Protokoll steht eine Zeile mit dem Einrichtungscode:

   ```
   Ersteinrichtung: Zum Anlegen des Verwaltungskontos diesen Code eingeben: <Einrichtungscode>
   ```

2. Im Browser `http://<Adresse-des-NAS>:8480/` öffnen.
3. Den Einrichtungscode eingeben und das Verwaltungskonto anlegen.

Solange es kein Verwaltungskonto gibt, entsteht bei jedem Start ein neuer Code. Es gilt der letzte im Protokoll.

## Zugriff über HTTPS

Im Heimnetz genügt für den Browser `http://`. Handys unterwegs, der Windows-Explorer und die Installation als App im Browser
brauchen HTTPS. Beide Systeme bringen dafür einen Reverse-Proxy mit. Wie er eingerichtet wird, beschreiben die Anbieter:

- Synology: [Reverse Proxy](https://kb.synology.com/de-de/DSM/help/DSM/AdminCenter/system_login_portal_advanced?version=7),
  [Zertifikat](https://kb.synology.com/de-de/DSM/help/DSM/AdminCenter/connection_certificate?version=7)
- QNAP: [Reverse-Proxy](https://www.qnap.com/de-de/how-to/tutorial/article/wie-kann-man-reverse-proxy-verwenden-um-sichere-remote-verbindungen-zu-verbessern),
  [Zertifikat (englisch)](https://www.qnap.com/en/how-to/faq/article/how-do-i-install-a-lets-encrypt-ssl-certificate-for-a-custom-ddns-domain-in-qts)

Danach wird der Reverse-Proxy in dmOffice unter *Verwaltung* → *Sicherheit* → *Reverse-Proxys* bestätigt. Erst dann zeigt dmOffice
unter *Einstellungen* → *Geräte & Sync* Adressen mit `https://`. Nur den eigenen Proxy bestätigen.

## Aktualisieren

Vor dem Aktualisieren den Ordner `data` sichern. Dazu dmOffice vorher beenden.

**Synology**

1. *Projekt* → `dmoffice` → *Aktion* → *Beenden*
2. *Aktion* → *Bereinigen*. Das entfernt den Container und das alte Image. Die Daten bleiben im Ordner `data`.
3. *Aktion* → *Erstellen* lädt das aktuelle Image, *Aktion* → *Starten* startet dmOffice.

*Löschen* nicht verwenden: Laut Synology löscht es auch die Daten des Projekts.

**QNAP**

1. *Images* → `ghcr.io/taloan/dmoffice` → *Pull*
2. *Applications* → `dmoffice` → Menü neben *Edit* → *Recreate* → *Update*

Was dmOffice beim Aktualisieren mit den Daten macht, steht unter [dmOffice aktualisieren](updating.de.md).

## Sichern

- Im Ordner `data` liegt alles, was dmOffice speichert. Vor dem Kopieren dmOffice beenden.
- Auf Synology liegt die `docker-compose.yml` mit dem Hauptschlüssel im Ordner `dmoffice` neben `data`. Soll die Sicherung den
  Schlüssel nicht enthalten, nur `data` kopieren.
- Eine Kopie auf demselben NAS hilft nicht, wenn das NAS ausfällt. dmOffice kann seine Daten selbst an einem zweiten Ort
  aufbewahren: [Speicher und Sicherung](speicher-und-sicherung.md). Der Weg zurück: [Wiederherstellen](restore.de.md).

## Wenn etwas nicht klappt

| Problem | Lösung |
|---|---|
| Der Container beendet sich gleich nach dem Start | Das Protokoll lesen. Fehlt der Hauptschlüssel, nennt dmOffice die Variable `DMOFFICE_MASTER_KEY`. |
| `exec format error` im Protokoll | Das NAS hat einen ARM-Prozessor. Darauf läuft das Image nicht. |
| Der Pfad fehlt (`bind mount failed`, `bind source path does not exist`) | Den Ordner `data` anlegen und den Pfad in der Compose-Datei mit dem Ordner auf dem NAS vergleichen. |
| `Permission denied` bei `/data` | Beim ersten Start wird der Ordner der Benutzer-ID 1654 übergeben. In den Berechtigungen des NAS prüfen, ob dieser Benutzer in `data` schreiben darf. |
| Port 8480 ist belegt | Die erste Zahl in `"8480:8080"` ändern, zum Beispiel in `"8490:8080"`. |
| *Geräte & Sync* zeigt trotz HTTPS Adressen mit `http://` | Unter *Verwaltung* → *Sicherheit* → *Reverse-Proxys* nachsehen, ob der Proxy des NAS noch bestätigt werden muss. |
| „Einrichtungscode falsch“ | Nach einem Neustart gilt ein neuer Code. Den letzten im Protokoll verwenden. |

Dokumentation der Anbieter: [Container Manager: Projekt](https://kb.synology.com/de-de/DSM/help/ContainerManager/docker_project?version=7),
[Container Station 3 (englisch)](https://www.qnap.com/en/how-to/tutorial/article/how-to-use-container-station-3)
