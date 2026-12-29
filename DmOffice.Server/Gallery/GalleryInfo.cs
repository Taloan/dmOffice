using System.Text;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Storage;

namespace DmOffice.Gallery;

/// <summary>
/// Titel, Beschreibung (Bildunterschrift), Bewertung, Stichwörter und Farbe aus der Galerie in die Fotos schreiben - über
/// <see cref="PhotoMeta"/>: JPEG in die Datei, RAW in die Sidecar-Datei daneben. Der Index bekommt den neuen Stand sofort, die Datei
/// schreibt der Hintergrund. Die Markierung (P/X/U) bleibt wie bei Lightroom Classic nur in dmOffice (<see cref="PhotoMarks"/>).
/// </summary>
public static class GalleryInfo
{
    /// <summary>Was sich ändern soll; null = bleibt. Leerer Text und Bewertung 0 entfernen die Angabe.</summary>
    /// <summary>Pick: Markierung (1 ausgewählt, -1 abgelehnt, 0 ohne); Label: Farbe (red, yellow, green, blue, purple; leer = keine).</summary>
    public sealed record Body(List<string> Items, string? Title, string? Description, int? Rating, List<string>? AddKeywords = null, List<string>? RemoveKeywords = null,
        double? Lat = null, double? Lon = null, int? Pick = null, string? Label = null);
    public sealed record Failure(string Id, string Name, string Error);

    /// <summary>Je Anfrage höchstens so viele - die Web-Galerie schickt größere Auswahlen in Teilen (mit Fortschritt).</summary>
    public const int MaxItems = 50;

    /// <param name="shown">Notfallsitzung: Fotos, die ein geteiltes Smart-Album dieser Alben erst durch die neuen Angaben zeigte, bleiben, wie sie sind.</param>
    public static async Task<List<Failure>> WriteAsync(UserSpace space, ServerConfig config, Body body, CancellationToken ct, AlbumStore? shown = null)
    {
        if (body.Items is not { Count: > 0 and <= MaxItems }) throw new ArgumentException($"Ein bis {MaxItems} Fotos je Anfrage.");
        // Ort von Hand (Atlas): ersetzt einen vorhandenen
        if ((body.Lat == null) != (body.Lon == null) || body.Lat is < -90 or > 90 || body.Lon is < -180 or > 180) throw new ArgumentException("Ungültige Koordinaten.");
        var fields = new PhotoMeta.Fields(body.Lat is { } la ? Math.Round(la, 6) : null, body.Lon is { } lo ? Math.Round(lo, 6) : null, body.Rating, body.Title?.Trim(),
            body.Description?.Trim(), body.AddKeywords, body.RemoveKeywords, body.Pick is int p ? Math.Sign(p) : null, body.Label?.Trim().ToLowerInvariant());
        if (fields.Label != null && !PhotoMeta.IsLabel(fields.Label)) throw new ArgumentException("Unbekannte Farbe.");
        if (!fields.HasXmpOnly && !fields.HasGps) throw new ArgumentException("Nichts zu ändern.");
        if ((body.AddKeywords?.Count ?? 0) + (body.RemoveKeywords?.Count ?? 0) > 200 || (body.AddKeywords ?? []).Any(k => k.Length > 200))
            throw new ArgumentException("Zu viele oder zu lange Tags.");
        if (body.Rating is < 0 or > 5) throw new ArgumentException("Bewertung 0 bis 5.");
        if (body.Title?.Length > 500 || body.Description?.Length > 4000) throw new ArgumentException("Der Text ist zu lang.");
        var failed = new List<Failure>();
        var items = body.Items.Distinct().ToList();
        var db = space.Db;
        if (shown != null && AlbumApi.ShownWouldGrow(space, config, shown, items, fields) is { Count: > 0 } grows)
        {
            failed.AddRange(grows.Select(id => new Failure(id, id[(id.LastIndexOf('/') + 1)..], DmOffice.Emergency.EmergencyApi.NoIntoShownAlbum)));
            items = items.Where(id => !grows.Contains(id)).ToList();
            if (items.Count == 0) return failed;
        }

        // Formate, in die dmOffice nicht schreibt (PNG, GIF, HEIC …): Markierung, Sterne, Farbe, Titel und Tags nur in dmOffice merken,
        // wie ohne „Angaben in die Fotos schreiben“ - statt mit einem Fehler abzubrechen. Nur der Ort braucht die Datei.
        var noFile = items.Where(id => id[(id.LastIndexOf('/') + 1)..] is var n && !PhotoMeta.CanWrite(n)
            && DmOffice.Dav.Thumbs.KindOf(n, null) is DmOffice.Dav.Thumbs.Kind.Image or DmOffice.Dav.Thumbs.Kind.Video).ToList();
        if (noFile.Count > 0)
        {
            var dbOnly = fields with { Lat = null, Lon = null };
            if (dbOnly.HasXmpOnly) foreach (var id in noFile) PhotoMarks.Set(db, id, dbOnly, null);
            if (fields.HasGps)
                foreach (var id in noFile) failed.Add(new Failure(id, id[(id.LastIndexOf('/') + 1)..], "In dieses Dateiformat schreibt dmOffice keinen Ort (nur JPEG und RAW)."));
            items = items.Except(noFile).ToList();
            if (items.Count == 0) return failed;
        }

        // Markierung (P/X/U): mit „Angaben in die Fotos schreiben“ (Kennung pickxmp) als xmpDM:pick in die Datei wie die übrigen Angaben -
        // eine bisher nur in dmOffice gemerkte Markierung fällt dann weg, sonst ginge sie dem Wert aus der Datei vor. Sonst nur in dmOffice.
        var pickToFile = Features.On(Features.PickXmp) && space.Settings.PhotoWriteXmp && !Demo.Enabled;
        var rest = fields;
        if (fields.Pick != null && !pickToFile)
        {
            foreach (var id in items) PhotoMarks.Set(db, id, new PhotoMeta.Fields(Pick: fields.Pick), null);
            rest = fields with { Pick = null };
        }
        else if (fields.Pick != null)
        {
            PhotoMarks.Ensure(db);
            foreach (var id in items) db.Exec("UPDATE photo_marks SET pick = NULL WHERE key = $k", ("$k", id));
        }
        // Angaben nur in der Datenbank (Einstellungen → Galerie); der Ort geht weiter in die Datei (Verorten).
        // Demo: nie in Dateien schreiben - ein gemeinsames Konto, Eingaben von Fremden gehören nicht in Dateien
        if ((!space.Settings.PhotoWriteXmp || Demo.Enabled) && rest.HasXmpOnly)
        {
            foreach (var id in items) PhotoMarks.Set(db, id, rest with { Lat = null, Lon = null }, null);
            rest = new PhotoMeta.Fields(rest.Lat, rest.Lon);
        }
        if (!rest.HasXmpOnly && !rest.HasGps) return failed;

        // Sofort in den Index (Galerie und Details zeigen es gleich), die Datei schreibt der Hintergrund nacheinander - ein großes
        // JPEG neu zu schreiben dauert Sekunden, schnell hintereinander gesetzte Angaben würden sich sonst gegenseitig überholen
        // [feature:photodbfirst]
        // Datenbank zuerst: Angaben sofort als „noch nicht in der Datei“ vermerken, der Hintergrund schreibt sie (PhotoPending);
        // nur der Ort geht weiter den bisherigen Weg
        var dbFirst = PhotoPending.Active(space) && rest.HasXmpOnly;
        var gpsOnly = new PhotoMeta.Fields(rest.Lat, rest.Lon);
        // [/feature:photodbfirst]
        var write = new List<string>();
        foreach (var id in items)
        {
            var name = id[(id.LastIndexOf('/') + 1)..];
            try
            {
                if (!PhotoMeta.CanWrite(name)) throw new NotSupportedException("In dieses Dateiformat schreibt dmOffice nichts (nur JPEG und RAW).");
                if (!id.StartsWith("ext:", StringComparison.Ordinal) && SharedFiles.Foreign(space.Db, id))
                    throw new UnauthorizedAccessException("Fotos anderer lassen sich hier nicht ändern.");
                // RAW im Galerie-Ordner ohne XMP-Dateien: die Angaben stünden nirgends, wo die Galerie sie liest
                if (id.StartsWith("ext:", StringComparison.Ordinal) && PhotoMeta.UsesSidecar(name) && !GalleryFolders.Resolve(space, config, id[4..]).Source.Sidecars)
                    throw new InvalidOperationException("XMP-Dateien sind für diesen externen Galerie-Ordner ausgeschaltet - bei RAW-Fotos stehen die Angaben dort.");
                // [feature:photodbfirst]
                if (dbFirst)
                {
                    PhotoPending.Note(space, config, id, rest);
                    if (rest.HasGps) { IndexNow(space, config, id, gpsOnly); write.Add(id); }
                    continue;
                }
                // [/feature:photodbfirst]
                IndexNow(space, config, id, rest);
                write.Add(id);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                failed.Add(new Failure(id, name, e.Message));
            }
        }
        // Demo: nur Index (der Ort gilt bis zum nächsten Zurücksetzen), keine Datei
        // [feature:photodbfirst]
        if (dbFirst)
        {
            if (write.Count > 0) Later(space, () => WriteFilesAsync(space, config, write, gpsOnly));
            PhotoPending.Request(space, config);
            return failed;
        }
        // [/feature:photodbfirst]
        if (write.Count > 0 && !Demo.Enabled) Later(space, () => WriteFilesAsync(space, config, write, rest));
        return failed;
    }

    // ---------------- Index sofort, Dateien im Hintergrund ----------------

    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, Task> Chains = new();

    /// <summary>Was für diesen Benutzer noch in Dateien geschrieben wird (Tests warten darauf).</summary>
    public static Task Pending(string userId) => Chains.TryGetValue(userId, out var t) ? t : Task.CompletedTask;
    public static Task AllPending() => Task.WhenAll(Chains.Values);

    internal static void Later(UserSpace space, Func<Task> work)
    {
        lock (Chains)
        {
            var prev = Chains.TryGetValue(space.User.Id, out var t) ? t : Task.CompletedTask;
            Chains[space.User.Id] = prev.ContinueWith(_ => work(), TaskScheduler.Default).Unwrap();
        }
    }

    /// <summary>Neuen Stand gleich in den Index: eigene Fotos in file_meta, Galerie-Ordner in gallery_ext.</summary>
    private static void IndexNow(UserSpace space, ServerConfig config, string id, PhotoMeta.Fields f)
    {
        if (id.StartsWith("ext:", StringComparison.Ordinal))
        {
            var (src, rel) = GalleryFolders.Resolve(space, config, id[4..]);
            GalleryFolders.SetInfo(space.Db, src.Id, rel, f);
            if (f.HasGps) GalleryFolders.SetGps(space.Db, src.Id, rel, f.Lat, f.Lon);
            return;
        }
        var db = space.Db;
        FileMeta.Ensure(db);
        string? keywords = null;
        if (f.HasKeywords)
        {
            var old = db.Scalar("SELECT keywords FROM file_meta WHERE path = $p", ("$p", id)) as string;
            var list = f.KeywordsFrom((old ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries));
            keywords = list.Count > 0 ? string.Join("\n", list) : null;
        }
        db.Exec(@"UPDATE file_meta SET rating = CASE WHEN $sr THEN $r ELSE rating END, title = CASE WHEN $st THEN $t ELSE title END,
                description = CASE WHEN $sd THEN $d ELSE description END, keywords = CASE WHEN $sk THEN $k ELSE keywords END,
                label = CASE WHEN $sl THEN $l ELSE label END, lat = CASE WHEN $sg THEN $la ELSE lat END, lon = CASE WHEN $sg THEN $lo ELSE lon END,
                pick = CASE WHEN $sp THEN $pk ELSE pick END
                WHERE path = $p",
            ("$sr", f.Rating != null), ("$r", f.Rating is > 0 ? f.Rating : null), ("$st", f.Title != null), ("$t", string.IsNullOrWhiteSpace(f.Title) ? null : f.Title.Trim()),
            ("$sd", f.Description != null), ("$d", string.IsNullOrWhiteSpace(f.Description) ? null : f.Description.Trim()), ("$sk", f.HasKeywords), ("$k", keywords),
            ("$sl", f.Label != null), ("$l", string.IsNullOrEmpty(f.Label) ? null : f.Label), ("$sg", f.HasGps), ("$la", f.Lat), ("$lo", f.Lon), ("$sp", f.Pick != null), ("$pk", f.Pick is int pk && pk != 0 ? Math.Sign(pk) : null), ("$p", id));
    }

    private static async Task WriteFilesAsync(UserSpace space, ServerConfig config, List<string> ids, PhotoMeta.Fields fields)
    {
        var drivers = new Dictionary<string, (IStorageDriver Driver, bool ReadOnly)>();
        try
        {
            foreach (var id in ids)
            {
                var name = id[(id.LastIndexOf('/') + 1)..];
                try
                {
                    if (id.StartsWith("ext:", StringComparison.Ordinal)) await ExtAsync(space, config, drivers, id, fields, CancellationToken.None);
                    else Own(space, id, fields);
                }
                catch (Exception e)
                {
                    // Die Datei hat den neuen Stand nicht: die Angaben (ohne Ort) nur in der Datenbank merken wie bei „Angaben in die Fotos
                    // schreiben“ aus - sonst überschriebe das nächste Einlesen der Datei den Index, und abgelehnte Fotos kämen zurück
                    try { KeepInDb(space, config, id, fields); }
                    catch (Exception k) when (k is not OutOfMemoryException) { }
                    // In der Aktivität sichtbar
                    Activity.Start(space.User.Id, Activity.PhotoWrite, name).Fail(name + ": " + (e is Pim.PreconditionFailedException ? "Die Datei wurde inzwischen geändert." : e.Message));
                }
            }
        }
        finally { foreach (var d in drivers.Values) d.Driver.Dispose(); }
    }

    /// <summary>
    /// Schreiben ins Foto gescheitert: Sterne, Titel, Beschreibung, Stichwörter, Markierung und Farbe in <see cref="PhotoMarks"/> - sie gehen
    /// beim Lesen dem Wert aus der Datei vor. Stichwörter vom Stand des Index aus (er hat die Änderung schon), damit die aus der Datei bleiben.
    /// </summary>
    private static void KeepInDb(UserSpace space, ServerConfig config, string id, PhotoMeta.Fields fields)
    {
        var f = fields with { Lat = null, Lon = null };
        if (!f.HasXmpOnly) return;
        string? current = null;
        if (f.HasKeywords)
        {
            if (id.StartsWith("ext:", StringComparison.Ordinal))
            {
                var (src, rel) = GalleryFolders.Resolve(space, config, id[4..]);
                current = space.Db.Scalar("SELECT keywords FROM gallery_ext WHERE source = $s AND path = $p", ("$s", src.Id), ("$p", rel)) as string;
            }
            else current = space.Db.Scalar("SELECT keywords FROM file_meta WHERE path = $p", ("$p", id)) as string;
        }
        PhotoMarks.Set(space.Db, id, f, current);
    }

    /// <summary>Eigenes Foto in der Ablage (mit ETag: hat es sich inzwischen geändert, wird nichts überschrieben).</summary>
    private static void Own(UserSpace space, string path, PhotoMeta.Fields fields)
    {
        var db = space.Db;
        if (SharedFiles.Foreign(db, path))
            throw new UnauthorizedAccessException("Fotos anderer lassen sich hier nicht ändern.");
        var f = FileStore.Get(db, path) is { IsDir: false } x ? x : throw new KeyNotFoundException("Die Datei gibt es nicht mehr.");
        if (PhotoMeta.IsJpeg(f.Name))
        {
            var data = FileStore.Data(db, f.Path) ?? throw new KeyNotFoundException("Die Datei gibt es nicht mehr.");
            FileStore.Put(db, f.Path, PhotoMeta.WriteJpeg(data, fields), f.Mime, ifMatch: f.Etag);
        }
        else
        {
            var sc = FileMeta.SidecarOf(db, f.Path);
            var old = sc != null ? FileStore.Get(db, sc) : null;
            if (old is { Size: > Sidecar.MaxBytes }) throw new IOException("Die Sidecar-Datei ist ungewöhnlich groß.");
            var text = old != null && FileStore.Data(db, old.Path) is { } b ? Encoding.UTF8.GetString(b) : null;
            var dir = FileStore.Parent(f.Path) ?? "";
            var target = sc ?? (dir.Length == 0 ? "" : dir + "/") + Path.GetFileNameWithoutExtension(f.Name) + ".xmp";
            using var _ = FileStore.WithoutPlacingCheck(); // die neuen Angaben sind schon geprüft
            FileStore.Put(db, target, Encoding.UTF8.GetBytes(PhotoMeta.WriteXmp(text, fields, packet: text == null)), "application/rdf+xml",
                ifMatch: old?.Etag, ifNoneMatch: old == null ? "*" : null);
        }
        FileMeta.Refresh(space, f.Path);
    }

    /// <summary>
    /// Foto im Galerie-Ordner. Gibt es eine Sidecar-Datei, die die Galerie liest (RAW immer, JPEG wenn eine da ist), kommt alles dort
    /// hinein - sonst ins JPEG selbst (im Hintergrund geschrieben wie aus dem Editor).
    /// </summary>
    private static async Task ExtAsync(UserSpace space, ServerConfig config, Dictionary<string, (IStorageDriver Driver, bool ReadOnly)> drivers,
        string id, PhotoMeta.Fields fields, CancellationToken ct)
    {
        var (src, rel) = GalleryFolders.Resolve(space, config, id[4..]);
        if (!drivers.TryGetValue(src.Id, out var o)) drivers[src.Id] = o = ExternalFolders.Open(space, config, src.Mount);
        if (o.ReadOnly) throw new UnauthorizedAccessException("Dieser Ordner ist nur zum Lesen eingebunden.");
        var driver = o.Driver;
        var dir = StoragePath.Parent(rel);
        var name = rel[(rel.LastIndexOf('/') + 1)..];
        var raw = PhotoMeta.UsesSidecar(name);
        if (raw && !src.Sidecars) throw new InvalidOperationException("XMP-Dateien sind für diesen externen Galerie-Ordner ausgeschaltet - bei RAW-Fotos stehen die Angaben dort.");

        var entries = await driver.ListAsync(dir, ct);
        var names = entries.Where(e => !e.IsDir).Select(e => e.Name).ToList();
        var have = src.Sidecars ? Sidecar.For(name, names.Where(Sidecar.Is).GroupBy(Sidecar.Key).ToDictionary(g => g.Key, g => g.First())) : null;
        if (raw || have != null)
        {
            var scName = have ?? PhotoMeta.SidecarName(name, names);
            var path = StoragePath.Join(dir, scName);
            string? text = null;
            if (entries.FirstOrDefault(e => !e.IsDir && e.Name == scName) is { } old)
            {
                if (old.Size > Sidecar.MaxBytes) throw new IOException("Die Sidecar-Datei ist ungewöhnlich groß.");
                await using var s = await driver.OpenReadAsync(path, ct);
                // Die Größe nennt das Ziel - gelesen wird höchstens die Grenze
                using var r = new StreamReader(new MemoryStream(await DmOffice.Core.ReadLimit.ReadAllAsync(s, Sidecar.MaxBytes, ct)), Encoding.UTF8);
                text = await r.ReadToEndAsync(ct);
            }
            var result = Encoding.UTF8.GetBytes(PhotoMeta.WriteXmp(text, fields, packet: text == null));
            await driver.WriteAsync(path, new MemoryStream(result), ct);
            // Mit dem neuen Stand der Sidecar-Datei eintragen - das nächste Einlesen überspringt sie dann
            var st = await driver.StatAsync(path, ct);
            var stamp = st is { IsDir: false } && st.Size == result.Length ? GalleryFolders.SidecarStamp(st with { Name = scName }) : -1;
            GalleryFolders.ApplySidecar(space.Db, src.Id, rel, Sidecar.Read(result), stamp);
            return;
        }

        var data = await PhotoWork.GetAsync(space, config, id, ct);
        var jpeg = PhotoMeta.WriteJpeg(data, fields);
        if (PhotoWork.Ready) PhotoWork.WriteLater(space, src.Id, rel, rel, jpeg);
        else
        {
            await driver.WriteAsync(rel, new MemoryStream(jpeg), ct);
            var st = await driver.StatAsync(rel, ct);
            GalleryFolders.Written(space, config, src, rel, jpeg, st is { IsDir: false } s1 && s1.Size == jpeg.Length ? s1.Modified : DateTime.UtcNow);
        }
        GalleryFolders.SetInfo(space.Db, src.Id, rel, fields);
        if (fields.HasGps) GalleryFolders.SetGps(space.Db, src.Id, rel, fields.Lat, fields.Lon);
    }
}
