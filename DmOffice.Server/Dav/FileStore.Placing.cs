using DmOffice.Core;

namespace DmOffice.Dav;

public static partial class FileStore
{
    /// <summary>Eine Datei, die gleich an einem neuen Ort liegt.</summary>
    /// <param name="From">Was es bisher davon gibt: die Datei am alten Ort oder die, die ersetzt wird; null: sie kommt dazu.</param>
    /// <param name="Meta">Pfad der Datei mit demselben Inhalt, deren Aufnahmedaten auch am neuen Ort gelten; null: noch nicht gelesen.</param>
    /// <param name="Elsewhere">Der Inhalt lag schon anderswo beim Besitzer (Tresor, Mail, DMS), er kommt nicht neu dazu.</param>
    /// <param name="Whole">Kommt mit seinem ganzen Ordner: Was am neuen Ort lag, ist danach weg.</param>
    /// <param name="Gone">Keine neue Datei, sondern eine, die an diesem Ort wegfällt.</param>
    /// <param name="Content">Der neue Inhalt, wenn er schon feststeht, aber noch in keiner Datei der Ablage liegt.</param>
    public sealed record Placed(FileEntry? From, FileEntry To, string? Meta, bool Elsewhere = false, bool Whole = false, bool Gone = false, Func<Stream?>? Content = null);

    private static readonly AsyncLocal<Action<UserDb, IReadOnlyList<Placed>>?> Placing = new();

    /// <summary>
    /// In diesem Ablauf prüfen, was in der Ablage einen neuen Ort bekommt (hochgeladen, abgelegt, verschoben, kopiert, aus dem Papierkorb
    /// zurückgeholt), bevor es dort liegt. Wirft <paramref name="check"/>, bleibt alles, wie es ist. Hintergrundläufe, die in diesem
    /// Ablauf beginnen, erben die Prüfung. Wird eine Datei am selben Ort überschrieben, zählt das nicht; wer eine andere an ihre Stelle
    /// setzt, meldet das selbst (<see cref="GuardPlacing"/>).
    /// </summary>
    public static IDisposable CheckPlacing(Action<UserDb, IReadOnlyList<Placed>> check)
    {
        var before = Placing.Value;
        Placing.Value = check;
        return new ReleasePlacing(before);
    }

    /// <summary>In diesem Ablauf nicht prüfen: was gleich geschrieben wird, ist schon geprüft.</summary>
    internal static IDisposable WithoutPlacingCheck()
    {
        var before = Placing.Value;
        Placing.Value = null;
        return new ReleasePlacing(before);
    }

    private sealed class ReleasePlacing(Action<UserDb, IReadOnlyList<Placed>>? before) : IDisposable { public void Dispose() => Placing.Value = before; }

    /// <summary>Prüfung dieses Ablaufs, falls es eine gibt - auch vorab, bevor ein Hintergrundlauf beginnt.</summary>
    internal static void GuardPlacing(UserDb db, Func<IEnumerable<Placed>> items)
    {
        if (Placing.Value is { } check && items().ToList() is { Count: > 0 } list) check(db, list);
    }

    /// <summary>Gilt in diesem Ablauf eine Prüfung (Notfallsitzung)?</summary>
    internal static bool PlacingChecked => Placing.Value != null;

    /// <summary>Vor dem Ablegen eines Inhalts, der schon anderswo beim Besitzer lag, auch bevor Ordner dafür entstehen.</summary>
    internal static void GuardElsewhere(UserDb db, string path, string? mime) =>
        GuardPlacing(db, () => [NewAt(path, mime) with { Elsewhere = true }]);

    /// <summary>Eine Datei, die es am Ort noch nicht gibt; sonst mit <paramref name="replaces"/> die, an deren Stelle sie kommt.</summary>
    internal static Placed NewAt(string path, string? mime, DateTime? modified = null, FileEntry? replaces = null) =>
        new(replaces, new FileEntry(path, false, 0, "", mime is null or "" or "application/octet-stream" ? DavServer.Mime(path) : mime,
            DateTime.UtcNow, modified?.ToUniversalTime() ?? DateTime.UtcNow), null);

    /// <summary>Vor dem Schreiben an <paramref name="path"/>: prüfen, wenn dort noch nichts liegt. Eine Sidecar-Datei zählt auch
    /// überschrieben: ihr Inhalt gibt dem Foto daneben andere Angaben.</summary>
    private static void GuardNew(UserDb db, string path, string? mime, DateTime? modified = null) =>
        GuardPlacing(db, () => Get(db, path) == null || Gallery.Sidecar.Is(path) ? [NewAt(path, mime, modified)] : []);

    /// <summary>Vor dem Zurückholen einer früheren Version: Ihr Inhalt kommt an die Stelle des jetzigen, mit seinen Angaben.</summary>
    private static void GuardVersion(UserDb db, FileEntry f, long id) =>
        GuardPlacing(db, () => [NewAt(f.Path, f.Mime, null, f) with { Content = () => OpenVersion(db, f.FileId, id) }]);

    /// <summary>Vor dem Löschen: Ohne seine Sidecar-Datei gelten für ein Foto wieder die Angaben in ihm selbst.</summary>
    private static void GuardGone(UserDb db, string path) => GuardPlacing(db, () => Gallery.Sidecar.Is(path) ? [GoneFrom(path)] : []);

    /// <summary>Vor dem Löschen einer Auswahl, für alles zusammen: Ein Foto, das mitgeht, braucht seine Sidecar-Datei nicht mehr.</summary>
    internal static void GuardGone(UserDb db, IReadOnlyCollection<string> paths) => GuardPlacing(db, () => paths.Any(Gallery.Sidecar.Is) ? paths.Select(GoneFrom) : []);

    private static Placed GoneFrom(string path) => NewAt(path, null) with { Gone = true };

    /// <summary>Vor dem Verschieben oder Kopieren: jede Datei darunter. Die Wurzel bekommt dabei die Zeit von jetzt, eine Kopie überall.</summary>
    internal static void GuardMove(UserDb db, string from, string to, bool copy, string? skip) => GuardPlacing(db, () =>
        db.Query($"SELECT {Columns} FROM files WHERE is_dir=0 AND (path=$p OR path GLOB $l)", Read, ("$p", from), ("$l", Glob(from) + "/*"))
            .Where(f => skip == null || !InRoot(f.Path, skip))
            .Select(f => new Placed(copy ? null : f, f with { Path = to + f.Path[from.Length..], Modified = copy || f.Path == from ? DateTime.UtcNow : f.Modified }, f.Path, Whole: f.Path != from))
            // Eine einzelne Sidecar-Datei fehlt dem Foto am alten Ort
            .Concat(!copy && Gallery.Sidecar.Is(from) ? [GoneFrom(from)] : []));

    /// <summary>Vor dem Zurückholen aus dem Papierkorb: jede Datei des Eintrags dort, wo sie wieder liegen wird.</summary>
    private static void GuardRestore(UserDb db, long id) => GuardPlacing(db, () =>
    {
        if (db.Scalar("SELECT path FROM file_trash WHERE id=$i", ("$i", id)) is not string path) return [];
        // Liegt auf dem Weg inzwischen eine Datei, kommt der Eintrag daneben (wie in Restore)
        var dir = "";
        foreach (var part in Parent(path)!.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            var next = dir.Length == 0 ? part : dir + "/" + part;
            if (Get(db, next) is { IsDir: false }) break;
            dir = next;
        }
        var target = (dir.Length == 0 ? "" : dir + "/") + path[(path.LastIndexOf('/') + 1)..];
        return db.Query("SELECT rel, mime, modified FROM file_trash_items WHERE trash_id=$i AND is_dir=0",
            r => NewAt(r.GetString(0) is { Length: > 0 } rel ? target + "/" + rel : target, r.IsDBNull(1) ? null : r.GetString(1), Time(r.GetString(2))), ("$i", id));
    });
}
