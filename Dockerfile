# Node baut die Oberflaeche, das SDK den Server, eine eigene Stufe stellt die Plugins zusammen (plugins/README.md), das
# Laufzeit-Image traegt nur das Ergebnis.
# Die Oberflaeche liegt als wwwroot im Server. Alles Weitere (Daten, Schluessel) unter /data.
FROM node:25-alpine@sha256:bdf2cca6fe3dabd014ea60163eca3f0f7015fbd5c7ee1b0e9ccb4ced6eb02ef4 AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
# Liste der Open-Source-Bibliotheken (public/third-party.json): npm-Teil frisch aus node_modules, der Rest wie eingecheckt
COPY tools/lizenzen/ /tools/lizenzen/
# vite.config.ts schreibt nach ../DmOffice.Server/wwwroot
RUN npm run build
# Web-Teile der Plugins (plugins/<key>/web/src) einzeln, mit React und Fluent aus dem Kern; ohne Plugins geschieht nichts
COPY plugins/ /plugins/
RUN node build-plugins.mjs --root /plugins

FROM mcr.microsoft.com/dotnet/sdk:11.0@sha256:2794448a07118a6eaf00f29ab5d2bf44928517ce5ff86505a63a69230374f599 AS build
WORKDIR /src
COPY vendor/Notizi.Core/Notizi.Core.csproj vendor/Notizi.Core/
COPY DmOffice.Sdk/DmOffice.Sdk.csproj DmOffice.Sdk/
COPY DmOffice.Cryptomator/DmOffice.Cryptomator.csproj DmOffice.Cryptomator/
COPY DmOffice.Server/DmOffice.Server.csproj DmOffice.Server/
RUN dotnet restore DmOffice.Server/DmOffice.Server.csproj
COPY vendor/ vendor/
COPY DmOffice.Sdk/ DmOffice.Sdk/
COPY DmOffice.Cryptomator/ DmOffice.Cryptomator/
COPY DmOffice.Server/ DmOffice.Server/
COPY --from=web /DmOffice.Server/wwwroot DmOffice.Server/wwwroot
# ohne Debugsymbole: keine Dateipfade des Bau-Rechners im Image.
# Native Bibliotheken (SQLCipher, SkiaSharp, PDFium) kommen fuer alle Plattformen mit (~550 MB) - im Image nur
# glibc-Linux auf x64/arm64/arm, und keine Debugsymbole der Pakete (libSkiaSharp.pdb allein ~90 MB)
RUN dotnet publish DmOffice.Server/DmOffice.Server.csproj -c Release -o /app --no-restore -p:DebugType=none -p:DebugSymbols=false \
 && find /app/runtimes -mindepth 1 -maxdepth 1 ! -name linux-x64 ! -name linux-arm64 ! -name linux-arm -exec rm -rf {} + \
 && find /app -name '*.pdb' -delete
# Server-Teile der Plugins (plugins/<key>/server/*.csproj, Verweis nur auf DmOffice.Sdk) je nach /pluginbins/<key>
COPY plugins/ plugins/
RUN for p in plugins/*/server/*.csproj; do [ -f "$p" ] || continue; k=$(basename "$(dirname "$(dirname "$p")")"); \
      dotnet publish "$p" -c Release -o "/pluginbins/$k" -p:DebugType=none -p:DebugSymbols=false || exit 1; done; mkdir -p /pluginbins

# Plugins zusammenstellen und siegeln (tools/plugins/assemble.mjs). Der private Schluessel kommt nur als Geheimnis
# (docker build --secret id=plugin_key,src=…) und liegt nie im Image; ohne ihn bleiben die Plugins ungesiegelt und der Kern laedt sie nicht.
FROM node:25-alpine@sha256:bdf2cca6fe3dabd014ea60163eca3f0f7015fbd5c7ee1b0e9ccb4ced6eb02ef4 AS plugins
COPY tools/plugins/ /tools/plugins/
COPY --from=web /plugins /plugins
COPY --from=build /pluginbins /pluginbins
RUN --mount=type=secret,id=plugin_key,required=false \
    node /tools/plugins/assemble.mjs /plugins /pluginbins /out $([ -s /run/secrets/plugin_key ] && echo /run/secrets/plugin_key)

FROM mcr.microsoft.com/dotnet/aspnet:11.0@sha256:ca396ece3f2a2e62c7a03f1d7d710b8bc7e8c9dea5597d091178d9f5bfca13f0
# Versionsnummer fuer die Anzeige (Ordnerbereich, Verwaltung) - beim Bauen gesetzt
ARG VERSION=dev
ENV DMOFFICE_VERSION=$VERSION
LABEL org.opencontainers.image.title="dmOffice" \
      org.opencontainers.image.source="https://github.com/Taloan/dmOffice" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.description="Mail, calendar, contacts, tasks, notes and files - with its own CalDAV/CardDAV/WebDAV server, encrypted per user."
# Paketquelle wählbar: der GitHub-Build nimmt den Azure-Spiegel, weil archive.ubuntu.com von dort zeitweise nicht antwortet (11.11.2026).
# Leer = Vorgabe des Basis-Images.
ARG APT_MIRROR=
RUN if [ -n "$APT_MIRROR" ]; then \
      for f in /etc/apt/sources.list /etc/apt/sources.list.d/*.sources; do [ -f "$f" ] && sed -i -e "s|http://archive.ubuntu.com/ubuntu|$APT_MIRROR|g" -e "s|http://security.ubuntu.com/ubuntu|$APT_MIRROR|g" "$f"; done; \
    fi
# Volltextsuche mit Texterkennung (DmOffice.Server/Search/Ocr.cs), alles lokal: tesseract (Apache-2.0) mit
# Deutsch und Englisch (tessdata_fast), pdftoppm (Poppler, GPL) rendert gescannte PDF-Seiten, heif-dec (libheif,
# LGPL) liest HEIC-Fotos, Ghostscript (AGPL) macht die durchsuchbaren PDFs vom DMS zu PDF/A, DejaVu-Schriften setzen
# Mails als PDF. Eigene Programme, als Prozess aufgerufen. Fehlen sie, ist nur der OCR-Schalter aus (ohne Ghostscript: PDF ohne /A).
RUN apt-get update \
 && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-deu tesseract-ocr-eng poppler-utils libheif-examples ghostscript fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
# Photo-Engine (photo-engine/): RAW-Entwicklung und Bearbeitungsvorschläge. Eigener Python-Prozess, startet beim ersten Auftrag
# (DmOffice.Server/Dav/PhotoEngineProcess.cs). Pakete in fester Version, die Lizenzdateien bleiben in der venv.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv \
 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/photo-engine/venv
COPY photo-engine/requirements-docker.txt /opt/photo-engine/
RUN /opt/photo-engine/venv/bin/pip install --no-cache-dir --no-compile -r /opt/photo-engine/requirements-docker.txt \
 && /opt/photo-engine/venv/bin/pip uninstall -y pip
COPY photo-engine/engine /opt/photo-engine/engine
COPY photo-engine/models /opt/photo-engine/models
ENV PHOTO_ENGINE_HOME=/opt/photo-engine
WORKDIR /app
COPY --from=build /app .
# Plugins neben dem Programm (PluginHost.Root); geladen nur mit der Kennung plugins
COPY --from=plugins /out ./plugins/
# Lizenz (AGPL-3.0) und Lizenzhinweise der fremden Bestandteile
COPY LICENSE THIRD-PARTY-NOTICES.md ./
# Android-App desselben Stands (Version 2, vom Build-Ablauf abgelegt; sonst leer): /app/dmoffice.apk
COPY app-apk/ ./apk/
ENV ASPNETCORE_URLS=http://+:8080 \
    DMOFFICE_DATA=/data \
    TZ=Europe/Berlin
# Start ohne Root-Rechte (docker-entrypoint.sh): übergibt /data einmalig dem Benutzer app und startet dmOffice als dieser
COPY docker-entrypoint.sh /usr/local/bin/dmoffice-start
RUN sed -i 's/\r$//' /usr/local/bin/dmoffice-start && chmod 755 /usr/local/bin/dmoffice-start
# Dateien aus dem Core-Backup holen: docker exec dmoffice restore … (docker-restore.sh)
COPY docker-restore.sh /usr/local/bin/restore
RUN sed -i 's/\r$//' /usr/local/bin/restore && chmod 755 /usr/local/bin/restore
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/dmoffice-start"]
