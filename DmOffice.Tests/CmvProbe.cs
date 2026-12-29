using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice.Tests;

/// <summary>
/// Echter, von Cryptomator angelegter Tresor (Fixtures/cryptomator/reference) als Ordner in der Ablage einer Testperson -
/// ohne Docker, Datei für Datei wie ein Nextcloud-Client. Entsperrt wird er über /api/files/vault/unlock mit <see cref="Password"/>.
/// </summary>
internal static class CmvProbe
{
    public const string Password = "Pässwört ü 1";

    /// <summary>Den Referenz-Tresor unter <paramref name="root"/> in die Ablage legen (ein vorhandener Ordner dort wird ersetzt).</summary>
    public static void Put(UserDb db, string root)
    {
        if (FileStore.Get(db, root) != null) FileStore.Delete(db, root);
        var src = Path.Combine(AppContext.BaseDirectory, "Fixtures", "cryptomator", "reference");
        foreach (var d in Directory.EnumerateDirectories(src, "*", SearchOption.AllDirectories).Order())
            FileStore.EnsureDir(db, root + "/" + Path.GetRelativePath(src, d).Replace('\\', '/'));
        foreach (var f in Directory.EnumerateFiles(src, "*", SearchOption.AllDirectories))
            FileStore.Put(db, root + "/" + Path.GetRelativePath(src, f).Replace('\\', '/'), File.ReadAllBytes(f), "application/octet-stream");
    }
}
