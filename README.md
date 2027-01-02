# dmOffice

[Deutsch](README.de.md) · **English**

## Website: <https://dmoffice.de/en/>

Features, guides, downloads and news · German: <https://dmoffice.de> · **Source code and issues:** here on GitHub

> ## 🎉 New in 2.5
> - **Spreadsheets** with formulas, charts and PivotTables, right in your file storage
> - **Documents** with table of contents, footnotes, comments and tracked changes
> - **Word, Excel and OpenDocument** files can be converted and saved
> - **PDF editor:** annotate, fill in forms, arrange pages, redact
> - **Text editor** with syntax highlighting
> - **The day at a glance:** weather, appointments, tasks and headlines on one card in the chat
> - **Choose where documents go:** you can pick the folder when downloading from Documents
>
> **Update the server first, then the app.** Make a copy of the appdata folder before updating. New installations need `DMOFFICE_MASTER_KEY`. [Release notes](https://github.com/Taloan/dmOffice/releases/tag/v2.5.0) · [Download the Android app](https://github.com/Taloan/dmOffice/releases/latest/download/dmOffice.apk)

dmOffice (<https://dmoffice.de/en/>) is a self-hosted office suite in the browser: mail, calendar, contacts, tasks, notes and files – plus a server of its own. Everything lives in one container, with one encrypted database per user.

| Area | What it does |
|---|---|
| **Mail** | IMAP/SMTP, any number of accounts. With local storage, each account keeps *everything* or the last *N months*, complete with attachments, in the database. Full-text search (`from:`, `to:`, `subject:`) across all folders and accounts, rules (move, copy, forward, flag, delete), categories, snooze, and a learning junk filter (SpamBayes). Drag and drop onto folders, familiar keyboard shortcuts, remote images blocked, drafts |
| **Fraud & Junk Prevention** | Participating dmOffice installations warn each other about junk and phishing. Checksums are shared, and the check runs on your own server. Voluntary and disabled at first | <!-- [feature:fraudshare] -->
| **Calendar** | Day, work week, week, month and list views; recurring events (this one / whole series), reminders, several coloured calendars, invitations by email with replies, calendar subscriptions (`webcal://`), `.ics` import/export. Calendars can be shared with other users, and a calendar of type *Meal plan* gets a weekly planner |
| **Contacts** | Address books, photos, address suggestions while writing, `.vcf` import/export |
| **Tasks** | My Day, Important, Planned and lists – stored as VTODO, so they also show up in any tasks app on your phone. Lists can be shared with other users |
| **Notes** | The notes from **notizi**, through its end-to-end encrypted sync folder; dmOffice is one more device, like your phone. Note folders can be shared with other users |
| **Files** | Your own file storage in the browser and over WebDAV: previews, full-text search (with text recognition for scans and photos), recycle bin, previous versions, folders shared with other users, and share links (view, upload-only drop box, password, expiry). You can keep working on content from Word, Excel and LibreOffice right in dmOffice, without an additional office server |
| **Office** | Create and edit spreadsheets and documents in the browser, without an additional office server: formulas, charts, PivotTables, comments, tracked changes. Word, Excel and OpenDocument files can be converted and saved, and PDFs can be annotated and rearranged | <!-- [feature:dmtable] -->
| **Chat** | Conversations and groups, voice messages, location, links to files, notes and events, push notifications. **Pukki**, the assistant, turns plain sentences into events, tasks, shopping items and meal plans, sends a morning overview, reminders and timers; an AI service is optional |
| **Gallery** | Timeline of your photos and of server folders, filters, RAW files, map, albums and share links, ratings, flags and colour labels; non-destructive photo editing |
| **Music** | Your own music folders: play, covers, search, playlists – in the browser and in the app |
| **Documents (DMS)** | Scan inboxes, text recognition, document types, correspondents, roles and versions |
| **Journal** | Entries with photos, videos, voice recordings, mood, tags, place and weather; timeline, calendar, book view and *On this day*; import from Diarium, export as ZIP |
| **Household** | Household budget with categories, recurring bookings and receipts; inventory with photos, locations and receipts |
| **Headlines** | News from your own list of feeds, in several views, with a reading view in dmOffice |
| **Emergency access** | Emergency packages give chosen users access to chosen folders or the whole account after a waiting period without objection |
| **GateKeeper** | Ad and tracker filter for phone apps: the Android app routes the apps you choose through your server |
| **Android app** | Calendar (with meal plan and drag to move), tasks and shopping lists, mail, contacts, notes and files on your phone, with home screen widgets, offline files, checklists you can tick off without a connection, automatic photo upload and “free up space” |
| **Server** | Its own **CalDAV**, **CardDAV** and **WebDAV** service with **app passwords** – no extra cloud server needed. Compatible with DAVx⁵, Thunderbird, Apple Calendar/Contacts, the Windows Explorer and Nextcloud desktop/mobile clients |
| **Security** | Multiple users, one **encrypted database** per user (SQLCipher), every stored file encrypted on its own, two-factor sign-in (TOTP) with recovery codes. Security audit performed |
| **Appearance** | Light, dark, or follow the system; German and English interface; installable as a PWA |
| **Vault** | A separately encrypted area per person, opened with its own password or a passkey, for files and notes databases |

**Manual with screenshots:** [English](docs/manual.md) · [Deutsch](docs/handbuch.md) · More guides and news: <https://dmoffice.de/en/>

![dmOffice](docs/img/en/mail.png)

## Layout

```
DmOffice.Server/        ASP.NET Core (net10.0) – API, background services, DAV server
  Core/                 users, master key, encrypted per-user database, 2FA
  Mail/                 IMAP sync, local storage, search, rules, spam filter, sending
  Pim/                  calendars, tasks, contacts (storage and web API), sharing, subscriptions
  Dav/                  CalDAV/CardDAV/WebDAV (RFC 4918, 4791, 6352, 6578), files, links
  Notes/                notizi sync (Notizi.Core) over the built-in WebDAV
  Office/               WOPI and ONLYOFFICE integration for editing in the browser
  Search/               full-text index and text recognition (OCR)
web/                    React + Fluent UI 9, FullCalendar
vendor/Notizi.Core/     copy from notizi – tools/notizi-core-holen.ps1 updates it
DmOffice.Tests/         tests, including notizi as a second device over HTTP
unraid/dmoffice.xml     Unraid template (Community Applications), icon dmoffice.png
ca_profile.xml          Community Applications profile
.github/workflows/      builds the image to ghcr.io/taloan/dmoffice and the Android APK
.gitea/workflows/       builds the image into the registry of a self-hosted Gitea
```

### Configuration

dmOffice is configured with environment variables. Only the master key is really needed.

| Variable | Meaning |
|---|---|
| `DMOFFICE_MASTER_KEY` | Master key that wraps the database keys, e.g. from `openssl rand -hex 32`. See [Data and keys](#data-and-keys) |
| `DMOFFICE_DATA` | Data directory. Default `/data` in the image (`data` next to the program on Windows) |
| `DMOFFICE_BLOBS` | Optional: store the contents of the file storage here instead of in `<data>/blobs` (e.g. a separate volume on the array). Back it up together with the data directory |
| `DMOFFICE_MS_CLIENT_ID` | Optional: client ID of your own Microsoft app registration for Outlook.com/Hotmail/Live accounts; empty uses the built-in registration, `off` disables Microsoft sign-in. See [Microsoft accounts](#outlookcom-hotmail-and-live) |
| `DMOFFICE_TRUSTED_PROXIES` | Optional: comma-separated networks (CIDR) whose `X-Forwarded-*` headers are trusted, e.g. `203.0.113.0/24,2001:db8::/32`. Proxies confirmed by an administrator in the administration and the local machine are always trusted, even without the variable |
| `DMOFFICE_PUBLIC_URL` | Optional: public address of the server, e.g. `https://office.example.org`, for links that others open (newsletter unsubscribe links, share links, confirmation mails, invitations). Takes precedence over the setting under Admin → System → Public address. Default: the address dmOffice is opened at | <!-- [feature:publicurl] -->
| `DMOFFICE_ANON_LIMIT` | Optional: rising limit for requests **without** login, per address (IPv6 per /64). Default: 300 at once, then 240 per minute; whoever exceeds it is blocked for 30 s, and every further violation doubles the block (up to 1 hour). Logged-in requests are never limited. A number sets the requests per minute, `off` turns the limit off |
| `DMOFFICE_INDEX_THREADS` | Optional: parallelism of the full-text indexer and text recognition (1–8). Default 1, or 2 with four or more cores |
| `DMOFFICE_FCM_CREDENTIALS` | Optional: path to a Firebase service-account key for push notifications to the Android app (default `<data>/keys/fcm.json`). |
| `DMOFFICE_DAV_LOG` | `1` logs CalDAV/CardDAV requests for troubleshooting (not the file storage, no passwords) |
| `TZ` | Time zone of the container (logs) |

The container listens on port **8080** (`ASPNETCORE_URLS`) and keeps its data in the volume `/data`. The version shown in the interface is set by the image (`DMOFFICE_VERSION`).

### Data and keys

```
/data/users.json        login names, password hashes, wrapped database keys, 2FA
/data/users/<id>.db     SQLCipher – everything of one user: settings, mail with attachments,
                        calendars, contacts, notes, app passwords (hashes only), names of the files
/data/blobs/<id>/       contents of the file storage (files, versions, recycle bin, thumbnails), each file
                        encrypted on its own with AES-GCM, key derived from the database's; with DMOFFICE_BLOBS
                        it can live elsewhere (e.g. its own volume on the array)
/data/keys/             keys for the sign-in cookie (and optionally fcm.json)
/data/master.key        only if DMOFFICE_MASTER_KEY is not set
/data/*.json            server settings, shares, share links
```

<!-- [feature:masterkeyreq] -->
Each user database has its own random key. These keys are wrapped with the **master key**, which comes from the environment variable `DMOFFICE_MASTER_KEY`; in Unraid it is stored masked in the template on the USB flash drive, not in `appdata`. Anyone who copies `appdata` cannot read anything with it. A new installation does not start without the variable; the log says what to set. Older installations that keep the key as `master.key` in the data directory keep running, and the admin area warns. If you set the variable later, the next start re-wraps all keys. The old file stays in place: it is only needed to restore a backup from before the switch. The admin area offers it for download and then removes it.
<!-- [feature:masterkeyreq:else] -->
<!-- Each user database has its own random key. These keys are wrapped with the **master key**, which comes from the environment variable `DMOFFICE_MASTER_KEY`; in Unraid it is stored masked in the template on the USB flash drive, not in `appdata`. Anyone who copies `appdata` cannot read anything with it. If the variable is missing, dmOffice creates `master.key` in the data directory and warns in the admin area. If you set the variable later, the next start re-wraps all keys. The old file stays in place: it is only needed to restore a backup from before the switch. The admin area offers it for download and then removes it. -->
<!-- [/feature:masterkeyreq] -->

Older installations kept file contents inside the database. After an update dmOffice moves them to `blobs/` in the background (interruptible; a restart continues). The space in the database is only released by *Settings* → *Storage & statistics* → *Compact database* – nothing starts that by itself. Before every data change dmOffice checks the free space and backs up the databases itself (`pre-update/`); if there is not enough space it changes nothing and says in the administration how much is missing. Details and the way back: [Updating](docs/updating.md). An image of the whole data directory is still the best insurance.

**Losing the master key means losing the data.** Keep it safe and separate.

## Unraid

GitHub Actions builds the image on every push to `master` as `ghcr.io/taloan/dmoffice:latest` (a tag `v1.2.3` additionally produces `:1.2.3` and `:1.2`).

1. **Template** – search for `dmOffice` under *Apps* (Community Applications). Without Community Applications, copy [`dmoffice.xml`](https://github.com/Taloan/unraid-templates/blob/main/dmoffice.xml) from [Taloan/unraid-templates](https://github.com/Taloan/unraid-templates) to the USB flash drive as `config/plugins/dockerMan/templates-user/my-dmoffice.xml`, then *Docker* → *Add Container* → *Template* `dmOffice`.
2. **Install** – set `DMOFFICE_MASTER_KEY` (`openssl rand -hex 32`), choose a port (default 8080), *Apply*.
3. **Set up** – open `http://<unraid>:8080/`: the first visit creates the admin account. It asks for the setup code from the container log (line “Ersteinrichtung”).

With plain Docker, `compose.yaml` does the same: put `DMOFFICE_MASTER_KEY` in a `.env` file and run `docker compose up -d`.

### Synology and QNAP

On a NAS from Synology or QNAP, dmOffice runs in Container Manager or Container Station: [step by step](docs/nas.md), with ready-made templates for [Synology](nas/synology/docker-compose.yml) and [QNAP](nas/qnap/docker-compose.yml). We could not test this on a device yet, feedback is welcome in our [support area](https://help.dmoffice.de/support).

### Image from your own Gitea

`.gitea/workflows/docker.yml` builds the same image into the container registry of a Gitea on the same server. Docker pulls it via `127.0.0.1`, because a registry without https is only accepted on localhost.

1. **Repository** – create it in Gitea and enable Actions (*Settings* → *Actions*).
2. **Runner** – an `act_runner` with the label `ubuntu-latest:docker://docker:cli` and the host's Docker socket.
3. **Token** – in the repository under *Settings* → *Actions* → *Secrets* create `REGISTRY_TOKEN` (an access token with `write:package`).
4. **Build** – push to `master` or *Actions* → `docker` → *Run*. The package `dmoffice` then appears under *Packages*.
5. **Template** – as above, but enter `127.0.0.1:<gitea-port>/<owner>/dmoffice:latest` as *Repository*.

### Reachable from outside

Phones on the move and the Windows Explorer need HTTPS. The easiest way is your existing reverse proxy (Nginx Proxy Manager, SWAG, Traefik) in front of dmOffice's port. dmOffice evaluates `X-Forwarded-Proto` and `X-Forwarded-Host`, so the addresses under *Settings* → *Devices & sync* are correct. For automatic discovery dmOffice redirects `/.well-known/caldav` and `/.well-known/carddav` itself.

### Install as a PWA

dmOffice is an installable web app (PWA): on Windows, macOS, Linux, Android and iOS it then runs in its own window with its own icon. In dmOffice use *Settings* → *General* → *Install as PWA* (Chrome, Edge, Android); on iPhone/iPad use Safari’s *Share* → *Add to Home Screen*. HTTPS (or `localhost`) is required. Static files are kept on the device afterwards, while mail and events always come fresh from the server; without a connection a notice appears. After an update the app offers “Reload”. The icons are drawn by `python tools/pwa-icons.py`.

### Android app

The native Android app (Android 8 and newer) is published as a signed APK in the [GitHub releases](https://github.com/Taloan/dmOffice/releases) (`dmOffice.apk`) and updates itself from there. In dmOffice, *Settings* → *Account* → *Devices & sync* → *Pair phone app* shows a QR code that sets up the app. Step by step: [Setting up the Android app](https://help.dmoffice.de/guide-android-app-setup).

## Outlook.com, Hotmail and Live

Personal Microsoft accounts (`outlook.com`, `hotmail.*`, `live.*`, `msn.com`) no longer accept a password for IMAP and SMTP, only OAuth2. dmOffice ships with an app registration of its own for this (“dm Mailsuite” – that is the name on Microsoft’s consent page), so there is nothing to set up.

If you prefer your own registration (for example in a company), create it in the [Entra portal](https://entra.microsoft.com) under *App registrations*: account types *Accounts in any organizational directory and personal Microsoft accounts*, no redirect URI, and under *Authentication* set **Allow public client flows** to *Yes*. The name must not contain Microsoft trademarks such as “Office” or “Outlook”. Then set the *Application (client) ID* as `DMOFFICE_MS_CLIENT_ID` (Unraid: advanced view of the template; Docker Compose: `.env`) and restart dmOffice. `DMOFFICE_MS_CLIENT_ID=off` turns Microsoft sign-in off completely.

After that, *Settings* → *Account* → *Add account* recognises the address and shows **Sign in with Microsoft**: copy the code, open `microsoft.com/link`, enter the code, sign in and allow access. dmOffice waits, checks IMAP and SMTP and creates the account. The refresh token is kept in the user’s encrypted database, like the passwords of other accounts. If it expires (for example after a password change at Microsoft), go to the account and choose **Sign in again**.

## Connecting devices

In dmOffice, create an **app password** per device under *Settings* → *Account* → *Devices & sync*. The addresses are listed there too.

| Program | Setting |
|---|---|
| Android (DAVx⁵) | “Login with URL and user name”, URL `https://<host>/dav/` |
| iPhone/iPad | Settings → Calendar → Accounts → Other → CalDAV; server: the host name only. CardDAV the same way |
| Thunderbird | Calendar: CalDAV address; address book: CardDAV address |
| Windows Explorer / Finder | Network drive or “Connect to server”: `https://<host>/dav/files/<login>/` |
| notizi | Settings → Sync → Connection → WebDAV, address `…/dav/files/<login>/notizisync/` |

The Nextcloud desktop and mobile clients work against `/remote.php/dav/` and `/remote.php/webdav/`; see [docs/nextcloud-clients.md](docs/nextcloud-clients.md).

### Moving from Nextcloud

1. In Nextcloud, download every calendar as `.ics` and every address book as `.vcf`.
2. In dmOffice, use *Import* from the menu of the collection in the calendar or in the contacts.
3. Switch notizi on every device to the new WebDAV address. The first device creates the sync folder anew (or upload the `notizisync` folder from Nextcloud under *Files* beforehand). In dmOffice, enter the E2EE password under *Settings* → *Notes* and choose the database.

## More documentation

| Topic | English | Deutsch |
|---|---|---|
| Manual | [docs/manual.md](docs/manual.md) | [docs/handbuch.md](docs/handbuch.md) |
| Installing on Synology and QNAP | [docs/nas.md](docs/nas.md) | [docs/nas.de.md](docs/nas.de.md) |
| Connecting an office server as well (Collabora, ONLYOFFICE, Euro-Office) | [docs/office.md](docs/office.md) | [docs/office.de.md](docs/office.de.md) |
| Sharing calendars and task lists | [docs/shared-calendars.md](docs/shared-calendars.md) | [docs/geteilte-kalender.md](docs/geteilte-kalender.md) |
| Sharing note folders | [docs/shared-notes.md](docs/shared-notes.md) | [docs/geteilte-notizen.md](docs/geteilte-notizen.md) |
| Sharing file folders | [docs/shared-folders.md](docs/shared-folders.md) | [docs/geteilte-ordner.md](docs/geteilte-ordner.md) |
| External folders | [docs/external-folders.md](docs/external-folders.md) | [docs/externe-ordner.md](docs/externe-ordner.md) |
| Storage Extender and core backup | [docs/storage-and-backup.md](docs/storage-and-backup.md) | [docs/speicher-und-sicherung.md](docs/speicher-und-sicherung.md) |
| Restoring and restore-tool | [docs/restore.md](docs/restore.md) | [docs/restore.de.md](docs/restore.de.md) |
| Checksums and duplicates | [docs/duplicates.md](docs/duplicates.md) | [docs/duplikate.md](docs/duplikate.md) |
| Catch-all aliases | [docs/catch-all-aliases.md](docs/catch-all-aliases.md) | [docs/catchall-aliase.md](docs/catchall-aliase.md) |
| Nextcloud clients | [docs/nextcloud-clients.md](docs/nextcloud-clients.md) | [docs/nextcloud-clients.de.md](docs/nextcloud-clients.de.md) |
| Connecting notizi | [docs/connecting-notizi.md](docs/connecting-notizi.md) | [docs/notizi-verbinden.md](docs/notizi-verbinden.md) |
| Web push | [docs/web-push.md](docs/web-push.md) | [docs/web-push.de.md](docs/web-push.de.md) |
| Photos: info, location, editing | [docs/photos.md](docs/photos.md) | [docs/galerie-fotos.md](docs/galerie-fotos.md) |
| Music library | [docs/music-library.md](docs/music-library.md) | [docs/audiothek.md](docs/audiothek.md) |
| Android app | [help.dmoffice.de](https://help.dmoffice.de/guide-android-app-setup) | [hilfe.dmoffice.de](https://hilfe.dmoffice.de/anleitung-android-app-einrichten) |

## Development

```bash
dotnet run --project DmOffice.Server
```

```bash
cd web && npm install && npm run dev
```

Vite runs on port 5173 and forwards `/api` and `/dav` to the server on 5099 (`dmOffice.code-workspace` sets the port and the data directory). Without `DMOFFICE_DATA`, the data lives under `bin/…/data`.

Tests:

```bash
dotnet test
```

`NotiziInteropTests` run against a running server when `DMOFFICE_IT_URL`, `DMOFFICE_IT_USER`, `DMOFFICE_IT_TOKEN` and `DMOFFICE_IT_E2EE` are set. `DevSeed` creates sample mail (`DMOFFICE_SEED`, `DMOFFICE_SEED_USER`). The screenshots in the documentation are produced by `tools/docs/make.sh [de|en]` from an empty database with made-up sample data (needs Edge or Chrome). On Windows the data path must be short: native SQLite fails on paths longer than 260 characters.

Contributions are welcome – see [CONTRIBUTING.md](CONTRIBUTING.md).

## Limitations

- The interface edits recurrences as Daily, Weekdays, Weekly, Every two weeks, Monthly or Yearly. Other rules created in other programs are preserved and displayed.
- Notes: paragraphs and lists can be edited. Tables, images and code blocks stay unchanged, as on the phone. notizi on the PC would otherwise not accept the version.
- vCard groups (`item1.EMAIL` with Apple’s `X-ABLabel`) lose their label when edited in the browser. The value is kept.
- Locks (WebDAV LOCK) are acknowledged but not enforced. Writing is atomic anyway.
<!-- [feature:dmtable] -->
- You no longer need an additional office server: dmOffice converts Word and Excel files for editing, and you can save them as Word or Excel files again in dmOffice. To edit the original Word, Excel and PowerPoint files directly, you can still connect an office server (Collabora Online, ONLYOFFICE Docs or Euro-Office).
<!-- [feature:dmtable:else] -->
<!-- - Editing office documents in the browser needs a separate office server (Collabora Online or ONLYOFFICE Docs); without one, the file storage works as before. -->
<!-- [/feature:dmtable] -->

## License

Copyright (C) 2026 Taloan

dmOffice is free software: it is licensed under the **GNU Affero General Public License, version 3** ([LICENSE](LICENSE)). You may use, modify and share dmOffice. Anyone who offers a modified version as a network service must make its source code available to its users under the AGPL as well. dmOffice is provided without any warranty.

`vendor/Notizi.Core` comes from notizi by the same author and is included here under the AGPL-3.0 as well. The third-party libraries (MIT, Apache-2.0, ISC, BSD) and their licenses are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md); all are compatible with the AGPL-3.0.

[![As seen on Open Source Alternatives](https://www.opensourcealternatives.to/badge-osa.svg)](https://www.opensourcealternatives.to)
