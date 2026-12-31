# dmOffice on Synology and QNAP

*[Deutsche Version](nas.de.md)*

> **Not tested on a device yet.** We have neither a Synology nor a QNAP device available, so unfortunately we could not test
> this installation. The steps follow the documentation of the two vendors. That makes your feedback all the more welcome: did
> the installation work, how well did it go, and what could be better? Send us a ticket
> in our [support area](https://help.dmoffice.de/support). Please include the model and the DSM, QTS or QuTS hero version. Leave
> out the master key and the setup code.

dmOffice runs on the NAS as a container. You need a folder for the data, a master key and the compose file for
[Synology](../nas/synology/docker-compose.yml) or [QNAP](../nas/qnap/docker-compose.yml).

## Requirements

| | Synology | QNAP |
|---|---|---|
| Processor | Intel or AMD (64-bit) | Intel or AMD (64-bit) |
| System | DSM 7.2 or later | QTS or QuTS hero with Container Station 3 |
| App | **Container Manager** from the Package Center | **Container Station** from the App Center |

The image is available for Intel and AMD processors only (`linux/amd64`). It does not run on models with an ARM processor.

## Create the master key

The master key protects the databases. A new installation does not start without it. Let a password manager generate it: 64
characters, letters and digits only. On a computer with OpenSSL this command does the same:

```sh
openssl rand -hex 32
```

**If the master key is lost, the data is lost.** Keep it outside the NAS, for example in the password manager.

## Synology

### 1. Create the folder

1. Install **Container Manager** from the Package Center.
2. In File Station, open the shared folder `docker`. If it does not exist, create it under *Control Panel* → *Shared Folder*.
3. Create the folder `dmoffice` in it, and the folder `data` inside `dmoffice`.

### 2. Create the project

1. Open **Container Manager** → *Project* → *Create*.
2. **Project Name:** `dmoffice`
3. **Path:** the folder `docker/dmoffice`
4. **Source:** create a `docker-compose.yml` with the editor and paste this text. It is also available as a
   [ready-made file](../nas/synology/docker-compose.yml).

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

5. Put your master key between the quotation marks and adjust the time zone. If the shared folder `docker` is on another
   volume, change `/volume1` accordingly.
6. The web portal via Web Station is not needed. Finish the wizard with *Done* and start the project.

### 3. Read the setup code

Open *Container* → `dmoffice` → *Details* → *Log*. Continue with [First start](#first-start).

## QNAP

### 1. Create the folder

1. Install **Container Station** from the App Center.
2. In File Station, open the shared folder `Container`. If it does not exist, use another shared folder and change the path in
   the compose file.
3. Create the folder `dmoffice` in it, and the folder `data` inside `dmoffice`.

### 2. Create the application

1. Open **Container Station** → *Applications* → *Create*.
2. **Application name:** `dmoffice`
3. Paste this text into the field for the Docker Compose YAML. It is also available as a
   [ready-made file](../nas/qnap/docker-compose.yml).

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

4. Put your master key between the quotation marks and adjust the time zone.
5. Check the text with *Validate*, then click *Create*.

### 3. Read the setup code

Open *Applications* → `dmoffice` → *Logs*. Continue with [First start](#first-start).

## First start

1. Look for the line with the setup code in the log. The log is in German:

   ```
   Ersteinrichtung: Zum Anlegen des Verwaltungskontos diesen Code eingeben: <setup code>
   ```

2. Open `http://<address-of-the-NAS>:8480/` in the browser.
3. Enter the setup code and create the admin account.

Until the admin account exists, every start creates a new code. The last one in the log is valid.

## Access via HTTPS

In the home network `http://` is enough for the browser. Phones on the move, Windows Explorer and installing dmOffice as an app
in the browser need HTTPS. Both systems include a reverse proxy for this. The vendors describe how to set it up:

- Synology: [Reverse proxy](https://kb.synology.com/en-global/DSM/help/DSM/AdminCenter/system_login_portal_advanced?version=7),
  [Certificate](https://kb.synology.com/en-global/DSM/help/DSM/AdminCenter/connection_certificate?version=7)
- QNAP: [Reverse proxy](https://docs.qnap.com/operating-system/qts/5.1.x/en-us/configuring-reverse-proxy-rule-settings-0CE50167.html),
  [Certificate](https://www.qnap.com/en/how-to/faq/article/how-do-i-install-a-lets-encrypt-ssl-certificate-for-a-custom-ddns-domain-in-qts)

Then confirm the reverse proxy in dmOffice under *Admin* → *Security* → *Reverse proxies*. Only then does dmOffice show addresses
with `https://` under *Settings* → *Devices & sync*. Confirm only your own proxy.

## Updating

Back up the folder `data` before updating. Stop dmOffice first.

**Synology**

1. *Project* → `dmoffice` → *Action* → *Stop*
2. *Action* → *Clean*. This removes the container and the old image. Your data stays in the folder `data`.
3. *Action* → *Build* downloads the current image, *Action* → *Start* starts dmOffice.

Do not use *Delete*. According to Synology it also deletes the data of the project.

**QNAP**

1. *Images* → `ghcr.io/taloan/dmoffice` → *Pull*
2. *Applications* → `dmoffice` → menu next to *Edit* → *Recreate* → *Update*

What dmOffice does with the data during an update is described in [Updating](updating.md).

## Backup

- The folder `data` contains everything dmOffice stores. Stop dmOffice before copying it.
- On Synology the `docker-compose.yml` with the master key is in the folder `dmoffice`, next to `data`. Copy only `data` if the
  backup should not contain the key.
- A copy on the same NAS does not help if the NAS fails. dmOffice can keep its data in a second place itself:
  [Storage and backup](storage-and-backup.md). How to get it back: [Restoring](restore.md).

## If something does not work

| Problem | Solution |
|---|---|
| The container stops right after starting | Read the log. If the master key is missing, dmOffice names the variable `DMOFFICE_MASTER_KEY`. |
| `exec format error` in the log | The NAS has an ARM processor. The image does not run on it. |
| The path does not exist (`bind mount failed`, `bind source path does not exist`) | Create the folder `data` and compare the path in the compose file with the folder on the NAS. |
| `Permission denied` for `/data` | At the first start the folder is handed over to the user ID 1654. Check in the NAS permissions whether this user may write to `data`. |
| Port 8480 is in use | Change the first number in `"8480:8080"`, for example to `"8490:8080"`. |
| *Devices & sync* shows `http://` addresses despite HTTPS | Check under *Admin* → *Security* → *Reverse proxies* whether the proxy of the NAS still needs to be confirmed. |
| “Wrong setup code” | After a restart a new code applies. Use the last one in the log. |

Vendor documentation: [Container Manager: Project](https://kb.synology.com/en-global/DSM/help/ContainerManager/docker_project?version=7),
[How to use Container Station 3](https://www.qnap.com/en/how-to/tutorial/article/how-to-use-container-station-3)
