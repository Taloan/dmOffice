#!/bin/sh
# Dateien aus dem Core-Backup holen, im laufenden Container: docker exec dmoffice restore ls anna:/Verträge
# Liest Einstellungen und Schlüssel des Servers nur, startet keine Dienste. Läuft als derselbe Benutzer wie dmOffice,
# damit geholte Dateien ihm gehören (Zielordner muss für ihn beschreibbar sein). Anleitung: docs/wiederherstellen.de.md
set -e
APP_UID="${DMOFFICE_UID:-1654}"
APP_GID="${DMOFFICE_GID:-1654}"
if [ "$(id -u)" = "0" ] && [ "${DMOFFICE_RUN_AS_ROOT:-0}" != "1" ]; then
  # Zusatzgruppen wie beim Start des Servers: nur, wenn die Kennung im Image angelegt ist; fremde Kennungen wie 99 laufen nur mit ihrer Gruppe
  if getent passwd "$APP_UID" >/dev/null 2>&1; then GROUPS_OPT=--init-groups; else GROUPS_OPT=--clear-groups; fi
  exec setpriv --reuid="$APP_UID" --regid="$APP_GID" "$GROUPS_OPT" --no-new-privs dotnet /app/DmOffice.Server.dll restore-tool "$@"
fi
exec dotnet /app/DmOffice.Server.dll restore-tool "$@"
