#!/usr/bin/env bash
# Screenshots fuer docs/ neu erzeugen - mit eigener, leerer Datenbank und erfundenen Beispieldaten.
#   tools/docs/make.sh [de|en]
# Braucht: dotnet, node, Edge oder Chrome (BROWSER=/pfad/zu/msedge.exe), gebaute Oberflaeche (web: npm run build).
set -euo pipefail
cd "$(dirname "$0")"
LANG_UI="${1:-de}"
ROOT="$(cd ../.. && pwd)"
DATA="$PWD/.data"
PORT=5098
BASE="http://127.0.0.1:$PORT"
BROWSER="${BROWSER:-/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe}"
PASS="Doku-$(date +%s)-$RANDOM"
# Nur fuer diesen Lauf: ohne Hauptschluessel startet eine neue Installation nicht
export DMOFFICE_MASTER_KEY="doku-$(date +%s)-$RANDOM$RANDOM$RANDOM$RANDOM" DMOFFICE_SETUP_CODE=doku-setup
export DMOFFICE_VERSION="${DMOFFICE_VERSION:-$(cat "$ROOT/DmOffice.Server/release.txt")}"

[ -d node_modules ] || npm install --no-audit --no-fund
rm -rf "$DATA"
dotnet build "$ROOT/DmOffice.Server" -v q >/dev/null
dotnet build "$ROOT/DmOffice.Tests" -v q >/dev/null

start() {
  DMOFFICE_DATA="$DATA" ASPNETCORE_URLS="$BASE" dotnet run --project "$ROOT/DmOffice.Server" --no-build >"$DATA.log" 2>&1 &
  SERVER=$!
  for _ in $(seq 1 60); do curl -sf "$BASE/api/auth/state" >/dev/null && return; sleep 1; done
  echo "Server startet nicht, siehe $DATA.log"; exit 1
}
stop() { kill "$SERVER" 2>/dev/null || true; wait "$SERVER" 2>/dev/null || true; sleep 1; }
trap stop EXIT

start
curl -sf -X POST "$BASE/api/auth/setup" -H 'Content-Type: application/json' \
  -d "{\"code\":\"doku-setup\",\"login\":\"alex\",\"displayName\":\"Alex Berger\",\"password\":\"$PASS\"}" >/dev/null
stop
# Mails ohne IMAP-Server direkt in die Datenbank (Server dabei aus)
DMOFFICE_DOCS_SEED="$DATA" dotnet test "$ROOT/DmOffice.Tests" --no-build --filter "FullyQualifiedName~DocsSeed" -v q >/dev/null
start
node seed.mjs "$BASE" "$PASS"
node shots.mjs "$BASE" "$PASS" "$BROWSER" "$LANG_UI"
echo "Bilder in docs/img/$LANG_UI"
