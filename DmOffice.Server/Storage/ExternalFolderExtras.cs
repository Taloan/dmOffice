// [feature:filecmds]
using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http.Headers;
using DmOffice.Core;
using DmOffice.Dav;
using Microsoft.AspNetCore.Http.Features;

namespace DmOffice.Storage;

/// <summary>
/// Eigenschaften eines Ordners und ZIP-Download für externe Ordner (Kennung filecmds), wie in „Meine Dateien“ (FilesApi /props, /zip).
/// Fremde Speicher (WebDAV, OneDrive, SFTP) können langsam sein: Zählen und Zusammenstellen haben eine Obergrenze an Einträgen und
/// an Zeit. Die Eigenschaften melden dann „partial“, das ZIP lehnt ab, statt unvollständig zu werden.
/// </summary>
public static class ExternalFolderExtras
{
    /// <summary>Höchstens so viele Einträge werden gezählt bzw. ins ZIP genommen.</summary>
    internal static int MaxEntries = 200_000;
    /// <summary>So lange darf das Durchgehen dauern (Eigenschaften: danach Teilergebnis; ZIP: danach Ablehnung).</summary>
    internal static TimeSpan MaxTime = TimeSpan.FromSeconds(30);

    internal sealed record Tally(long Files, long Folders, long Bytes, DateTime? Modified, bool Partial);
    internal sealed record Walked(List<(string Path, DriverEntry Entry)> Items, bool Partial);

    /// <summary>Alle Einträge unter <paramref name="root"/> (ohne ihn selbst), mit Grenze an Anzahl und Zeit.</summary>
    internal static async Task<Walked> WalkAsync(IStorageDriver d, string root, CancellationToken ct)
    {
        var watch = Stopwatch.StartNew();
        var items = new List<(string, DriverEntry)>();
        var todo = new Queue<string>();
        todo.Enqueue(root);
        while (todo.Count > 0)
        {
            ct.ThrowIfCancellationRequested();
            if (items.Count >= MaxEntries || watch.Elapsed > MaxTime) return new(items, true);
            var dir = todo.Dequeue();
            foreach (var e in await d.ListAsync(dir, ct))
            {
                var p = dir.Length == 0 ? e.Name : dir + "/" + e.Name;
                items.Add((p, e));
                if (e.IsDir) todo.Enqueue(p);
            }
        }
        return new(items, false);
    }

    internal static Tally Count(Walked w)
    {
        long files = 0, folders = 0, bytes = 0;
        DateTime? last = null;
        foreach (var (_, e) in w.Items)
        {
            if (e.IsDir) folders++; else { files++; bytes += Math.Max(0, e.Size); }
            if (e.Modified.Year >= 1980 && (last == null || e.Modified > last)) last = e.Modified;
        }
        return new(files, folders, bytes, last, w.Partial);
    }

    public static void Map(RouteGroupBuilder api)
    {
        // Eigenschaften: Anzahl Dateien und Ordner, Größe, letzte Änderung darin (path leer: der ganze externe Ordner)
        api.MapGet("/props", async (string mount, string? path, HttpContext http, ServerConfig config, CancellationToken ct) =>
        {
            if (!Features.On(Features.FileCmds)) return Results.NotFound();
            var (d, _) = ExternalFolders.Open(http.Space(), config, mount);
            using (d)
            {
                var rel = StoragePath.Clean(path);
                var self = rel.Length == 0 ? null : await d.StatAsync(rel, ct);
                if (rel.Length > 0 && self is not { IsDir: true }) return Results.NotFound();
                var t = Count(await WalkAsync(d, rel, ct));
                return Results.Ok(new
                {
                    path = rel, files = t.Files, folders = t.Folders, bytes = t.Bytes, modified = t.Modified, partial = t.Partial,
                    created = (DateTime?)null, changed = self is { } s && s.Modified.Year >= 1980 ? s.Modified : (DateTime?)null,
                });
            }
        });

        // ZIP: Ordner und Dateien eines externen Ordners in einer Datei; Grenze wie in „Meine Dateien“ (Verwaltung → Dateien)
        api.MapMethods("/zip", ["GET", "POST"], async (HttpContext http, ServerConfig config) =>
        {
            if (!Features.On(Features.FileCmds)) return Results.NotFound();
            var src = http.Request.HasFormContentType ? (await http.Request.ReadFormAsync()).ToDictionary(x => x.Key, x => x.Value)
                : http.Request.Query.ToDictionary(x => x.Key, x => x.Value);
            var mount = src.TryGetValue("mount", out var m) ? m.ToString() : "";
            var paths = (src.TryGetValue("paths", out var ps) ? ps.Select(p => StoragePath.Clean(p)) : []).Where(p => p.Length > 0).Distinct().ToList();
            if (paths.Count == 0) throw new ArgumentException("Nichts ausgewählt.");
            var ct = http.RequestAborted;
            var (d, _) = ExternalFolders.Open(http.Space(), config, mount);
            using (d)
            {
                // Erst alles zusammenstellen: zu groß oder nicht vollständig erreichbar - dann gar nicht erst anfangen
                var entries = new List<(string Path, DriverEntry Entry)>();
                foreach (var p in paths)
                {
                    var st = await d.StatAsync(p, ct) ?? throw new KeyNotFoundException("Nicht gefunden.");
                    entries.Add((p, st));
                    if (!st.IsDir) continue;
                    var w = await WalkAsync(d, p, ct);
                    if (w.Partial) return Results.Json(new { error = "Der Ordner ist zu umfangreich für einen ZIP-Download." }, statusCode: 413);
                    entries.AddRange(w.Items);
                }
                var limit = FilesApi.ZipLimit(config);
                if (limit > 0 && entries.Where(e => !e.Entry.IsDir).Sum(e => Math.Max(0, e.Entry.Size)) > limit)
                    return Results.Json(new { error = $"Größer als die Grenze für ZIP-Downloads ({limit / 1024 / 1024} MB)." }, statusCode: 413);
                var baseDir = StoragePath.Clean(src.TryGetValue("base", out var b) ? b.ToString() : null);
                if (!paths.All(p => p.StartsWith(baseDir.Length == 0 ? "" : baseDir + "/", StringComparison.Ordinal))) baseDir = ParentOf(paths[0]);
                var name = src.TryGetValue("name", out var n) && n.ToString() is { Length: > 0 } nn ? nn : "Dateien";
                http.Response.ContentType = "application/zip";
                http.Response.Headers.ContentDisposition = new ContentDispositionHeaderValue("attachment") { FileNameStar = Path.GetFileNameWithoutExtension(name) + ".zip" }.ToString();
                http.Response.Headers["X-Content-Type-Options"] = "nosniff";
                if (http.Features.Get<IHttpBodyControlFeature>() is { } body) body.AllowSynchronousIO = true;
                await http.Response.StartAsync(ct);
                await using var buffered = new BufferedStream(http.Response.Body, 256 * 1024);
                using (var zip = new ZipArchive(buffered, ZipArchiveMode.Create, leaveOpen: true))
                {
                    foreach (var (p, e) in entries)
                    {
                        ct.ThrowIfCancellationRequested();
                        var inner = baseDir.Length == 0 ? p : p[(baseDir.Length + 1)..];
                        var when = Zip.EntryTime(e.Modified.ToLocalTime());
                        if (e.IsDir) { zip.CreateEntry(inner + "/").LastWriteTime = when; continue; }
                        var entry = zip.CreateEntry(inner, Zip.Packed.Contains(Path.GetExtension(e.Name).ToLowerInvariant()) ? CompressionLevel.NoCompression : CompressionLevel.Fastest);
                        entry.LastWriteTime = when;
                        using var target = entry.Open();
                        await using var source = await d.OpenReadAsync(p, ct);
                        source.CopyTo(target, 256 * 1024);
                    }
                }
                await buffered.FlushAsync(ct);
                return Results.Empty;
            }
        }).DisableAntiforgery();
    }

    private static string ParentOf(string p) => p.LastIndexOf('/') is var i and > 0 ? p[..i] : "";
}
// [/feature:filecmds]
