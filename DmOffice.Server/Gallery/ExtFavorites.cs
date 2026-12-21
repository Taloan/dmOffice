using DmOffice.Core;

namespace DmOffice.Gallery;

/// <summary>
/// Favoriten für Fotos und Videos aus Galerie-Ordnern (Kennung galextfav). Diese Dateien haben keinen Eintrag in der Ablage,
/// deshalb merkt sich dmOffice den Favoriten in der eigenen Datenbank, Schlüssel wie in der Galerie: „ext:Quelle/Pfad“.
/// Der Eintrag bleibt, auch wenn der Galerie-Ordner gerade nicht erreichbar ist.
/// </summary>
public static class ExtFavorites
{
    private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<UserDb, object> Ensured = new();

    private static void Ensure(UserDb db)
    {
        if (Ensured.TryGetValue(db, out _)) return;
        db.Exec("CREATE TABLE IF NOT EXISTS gallery_ext_fav(key TEXT PRIMARY KEY) WITHOUT ROWID");
        Ensured.AddOrUpdate(db, true);
    }

    public static bool IsExt(string path) => path.StartsWith("ext:", StringComparison.Ordinal);

    /// <summary>Favorit setzen oder entfernen; das Foto muss in einem sichtbaren Galerie-Ordner liegen.</summary>
    public static void Set(UserSpace space, ServerConfig config, string key, bool on)
    {
        var (src, path) = GalleryFolders.Resolve(space, config, key[4..]);
        GalleryFolders.Ensure(space.Db);
        if (on && space.Db.Scalar("SELECT 1 FROM gallery_ext WHERE source = $s AND path = $p", ("$s", src.Id), ("$p", path)) == null)
            throw new KeyNotFoundException("Nicht gefunden.");
        Ensure(space.Db);
        var k = "ext:" + src.Id + "/" + path;
        if (on) space.Db.Exec("INSERT OR IGNORE INTO gallery_ext_fav(key) VALUES($k)", ("$k", k));
        else space.Db.Exec("DELETE FROM gallery_ext_fav WHERE key = $k", ("$k", k));
        space.Db.Set("gallery_ext.fav", (Convert.ToInt64(space.Db.Get("gallery_ext.fav") ?? "0") + 1).ToString());
        GalleryList.Forget(space.User.Id);
        GalleryTimeline.Forget(space.User.Id);
    }

    /// <summary>Alle gemerkten Favoriten („ext:Quelle/Pfad“).</summary>
    public static HashSet<string> All(UserDb db)
    {
        Ensure(db);
        return db.Query("SELECT key FROM gallery_ext_fav", r => r.GetString(0)).ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>Stand für das ETag der Galerie.</summary>
    public static string Tag(UserDb db) => db.Get("gallery_ext.fav") ?? "0";
}
