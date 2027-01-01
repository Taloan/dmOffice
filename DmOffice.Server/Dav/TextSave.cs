// [feature:textedit]
using DmOffice.Core;
using DmOffice.Office;
using Microsoft.AspNetCore.Mvc;

namespace DmOffice.Dav;

/// <summary>
/// Textdatei aus dem Texteditor speichern: PUT /api/files/text?path=…&amp;sitting=…&amp;explicit=0|1 mit If-Match, Inhalt als Bytes.
/// Anders als /api/files/save nimmt dieser Weg die Bytes, wie der Editor sie kodiert hat (UTF-8 mit und ohne BOM, UTF-16, Windows-1252),
/// samt den Zeilenenden der Datei: Der Server ändert daran nichts. Rechte, Ort, Kontingent und Versionen wie /api/files/save; automatisches
/// Speichern einer Bearbeitung wird zu wenigen Versionen gebündelt (<see cref="AutoSaves"/>). Angelegt wird hier nichts.
/// Antworten: 200 mit dem neuen ETag, 400 eigenes Format von dmOffice, 403 kein Schreibrecht, 404 keine solche Datei, 409 inzwischen
/// geändert, 413 zu groß, 423 in einem anderen Editor oder Programm geöffnet, schreibgeschützt oder Tresor zu, 428 ohne If-Match, 507 kein Platz.
/// </summary>
public static class TextSave
{
    /// <summary>Größte Datei; der Editor öffnet bis 20 MB zum Bearbeiten (web/src/textedit/bytes.ts), beim Schreiben darf sie etwas wachsen.</summary>
    internal const int MaxBytes = 32 * 1024 * 1024;

    /// <summary>Endungen, die das Fenster von dmOffice Drive im Texteditor öffnet: dieselben wie in web/src/textedit/kinds.ts
    /// (web/tests/textedit.test.ts vergleicht beide Listen).</summary>
    internal static readonly string[] Extensions =
    [
        ".adoc", ".asm", ".atom", ".bas", ".bash", ".bat", ".bib", ".c", ".cbl", ".cc", ".cfg", ".cjs", ".clj", ".cljc", ".cljs", ".cls", ".cmake",
        ".cmd", ".cob", ".coffee", ".conf", ".config", ".cpp", ".cr", ".cs", ".csproj", ".css", ".csv", ".csx", ".cts", ".cxx", ".d", ".dart",
        ".desktop", ".diff", ".dockerfile", ".dpr", ".dtd", ".edn", ".el", ".elm", ".erl", ".f", ".f90", ".f95", ".for", ".frag", ".fs", ".fsi",
        ".fsproj", ".fsx", ".gemspec", ".geojson", ".glsl", ".go", ".gpx", ".gradle", ".groovy", ".h", ".hh", ".hpp", ".hrl", ".hs", ".htm", ".html",
        ".http", ".hx", ".hxx", ".ics", ".inf", ".ini", ".ino", ".j2", ".jade", ".java", ".jinja", ".jinja2", ".jl", ".js", ".json", ".json5",
        ".jsonc", ".jsonl", ".jsx", ".kml", ".ksh", ".kt", ".kts", ".less", ".lisp", ".log", ".lpr", ".lsp", ".lst", ".ltx", ".lua", ".m", ".mak",
        ".map", ".markdown", ".md", ".mdown", ".mjs", ".mk", ".mkd", ".ml", ".mli", ".mm", ".mts", ".ndjson", ".nfo", ".nginx", ".nsh", ".nsi",
        ".nuspec", ".pas", ".patch", ".php", ".phtml", ".pl", ".plist", ".pm", ".properties", ".props", ".proto", ".ps1", ".psd1", ".psm1", ".pug",
        ".py", ".pyi", ".pyw", ".r", ".rake", ".rb", ".reg", ".rest", ".resx", ".rq", ".rs", ".rss", ".rst", ".s", ".sass", ".sc", ".scala", ".scm",
        ".scss", ".sh", ".sieve", ".slnx", ".sparql", ".sql", ".srt", ".ss", ".sty", ".styl", ".sv", ".svg", ".swift", ".targets", ".tcl", ".tex",
        ".text", ".textile", ".toml", ".ts", ".tsv", ".tsx", ".ttl", ".txt", ".url", ".v", ".vb", ".vbproj", ".vbs", ".vcf", ".vert", ".vhd", ".vhdl",
        ".vtt", ".vue", ".wast", ".wat", ".webmanifest", ".wsdl", ".xaml", ".xhtml", ".xml", ".xsd", ".xsl", ".xslt", ".yaml", ".yml", ".zsh",
    ];

    /// <summary>Ganze Dateinamen, die der Texteditor öffnet (klein geschrieben): Dateien ohne Endung und solche, deren Name mehr sagt als die Endung.</summary>
    internal static readonly string[] Names =
    [
        ".babelrc", ".bash_aliases", ".bash_profile", ".bashrc", ".clang-format", ".dockerignore", ".editorconfig", ".env", ".eslintrc",
        ".gitattributes", ".gitconfig", ".gitignore", ".gitmodules", ".npmignore", ".npmrc", ".profile", ".zshrc", "authors", "cargo.lock",
        "changelog", "cmakelists.txt", "copying", "dockerfile", "gemfile", "gnumakefile", "hosts", "install", "jenkinsfile", "jsconfig.json",
        "licence", "license", "makefile", "news", "nginx.conf", "notice", "pipfile", "rakefile", "readme", "todo", "tsconfig.json",
    ];

    /// <summary>Textdatei nach Name oder Endung (für das Fenster von dmOffice Drive); leer, solange der Schalter aus ist.</summary>
    public static bool Is(string? path)
    {
        if (path == null || !Features.On(Features.TextEdit)) return false;
        var name = path[(path.LastIndexOf('/') + 1)..].ToLowerInvariant();
        var dot = name.LastIndexOf('.');
        return Names.Contains(name) || dot > 0 && Extensions.Contains(name[dot..]);
    }

    /// <summary>Eigene Formate haben eigene Wege mit eigener Prüfung; als Rohtext werden sie nicht überschrieben. Nur für vereinheitlichte Pfade:
    /// „x.dmdoc/“ meint dieselbe Datei.</summary>
    private static bool Own(string path) => path.EndsWith(".dmdoc", StringComparison.OrdinalIgnoreCase) || path.EndsWith(".dmtable", StringComparison.OrdinalIgnoreCase)
        ;

    internal static void Map(RouteGroupBuilder api) =>
        api.MapPut("/text", SaveAsync).WithMetadata(new RequestSizeLimitAttribute(MaxBytes + 64 * 1024));

    // Meldungen stehen als error = "…" im Aufruf: So findet sie die Prüfung der Übersetzungen (web/tests/serverMessages.test.ts)
    private static IResult TooBig() => Results.Json(new { error = "Die Datei ist für den Texteditor zu groß (höchstens 32 MB).", code = "too_big" }, statusCode: 413);
    private static IResult NoText() => Results.Json(new { error = "Diese Datei lässt sich nicht als Text speichern.", code = "type" }, statusCode: 400);
    private static IResult Changed() => Results.Json(new { error = "Die Datei wurde inzwischen geändert.", conflict = true }, statusCode: 409);

    private static async Task<IResult> SaveAsync(HttpContext http, CancellationToken ct)
    {
        if (!Features.On(Features.TextEdit)) return Results.NotFound();
        var query = http.Request.Query;
        var path = query["path"].ToString();
        if (path.Length is 0 or > 2048 || Own(FileStore.Normalize(path))) return NoText();
        var ifMatch = http.Request.Headers.IfMatch.ToString().Trim();
        if (ifMatch.Length is 0 or > 200 || ifMatch == "*") return Results.Json(new { error = "Der Stand der Datei fehlt.", code = "precondition_required" }, statusCode: 428);
        if (http.Request.ContentLength > MaxBytes) return TooBig();
        byte[] data;
        try { data = await ReadLimit.ReadAllAsync(http.Request.Body, MaxBytes, ct, http.Request.ContentLength ?? 0); }
        catch (ReadLimit.TooLargeException) { return TooBig(); }

        // Tresor: verschlüsselt speichern, nie über die Dateiablage (dort ohne Versionen, der Stand ist die Änderungszeit)
        if (TresorPaths.Is(path)) return await TresorPaths.SaveText(http, path, data, ifMatch.Trim('"'), false, ct);
        if (CryptomatorPaths.Is(path)) return await CryptomatorPaths.SaveText(http, path, data, ifMatch.Trim('"'), false, ct);

        if (!ifMatch.StartsWith('"')) ifMatch = "\"" + ifMatch + "\"";
        // Rechte und Ort wie /api/files/save: eigener Ordner, geteilter Ordner oder Teamspeicher beim Besitzer
        var loc = FilesApi.Loc(http, path).Creatable();
        // Der Pfad beim Besitzer: Eine geteilte Datei kann hier anders heißen
        if (Own(loc.Path)) return NoText();
        var db = loc.Db;
        if (FileStore.Get(db, loc.Path) is not { IsDir: false } now) throw new KeyNotFoundException("Nicht gefunden.");
        if (WopiLocks.Current(db.UserId, now.FileId) != null) return Results.Json(new { error = "Die Datei ist gerade in einem anderen Editor geöffnet.", code = "locked" }, statusCode: 423);
        try
        {
            var me = http.Space().User.Id;
            var sitting = query["sitting"].ToString();
            var mime = now.Mime ?? DavServer.Mime(loc.Path);
            var etag = sitting.Length is > 0 and <= 64 && sitting.All(char.IsAsciiLetterOrDigit)
                ? AutoSaves.PutText(db, loc.Path, data, mime, new EditorSave(me + ":" + sitting, [me], query["explicit"] == "1"), ifMatch).Etag
                : FileStore.Put(db, loc.Path, data, mime, ifMatch: ifMatch).Etag;
            if (!loc.Shared) FileStore.Used(db, now.FileId);
            return Results.Ok(new { path = loc.Show(loc.Path), etag });
        }
        catch (Pim.PreconditionFailedException)
        {
            return Changed();
        }
        // Ebenso: Ein anderes Programm hält die Datei, oder sie trägt das Attribut „schreibgeschützt“. Geschrieben ist nichts
        catch (Exception x) when (x is UnauthorizedAccessException || x is IOException && (x.HResult & 0xFFFF) is 32 or 33)
        {
            return Results.Json(new { error = "Die Datei ist in einem anderen Programm geöffnet oder schreibgeschützt.", code = "locked" }, statusCode: 423);
        }
        catch (QuotaExceededException ex) { return Results.Json(new { error = loc.Shared ? $"Beim Besitzer ist kein Platz mehr frei. {ex.Message}" : ex.Message }, statusCode: 507); }
    }
}
// [/feature:textedit]
