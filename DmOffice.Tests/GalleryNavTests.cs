using DmOffice.Core;
using DmOffice.Gallery;

namespace DmOffice.Tests;

/// <summary>„Zuletzt hinzugefügt“ der Galerie-Ordner (Kennung gallerynav): vorhandene Einträge mit der Änderungszeit der Datei, neue mit dem Zeitpunkt des Einlesens.</summary>
public class GalleryNavTests
{
    [Fact]
    public void Hinzugefuegt_vorhandene_mit_Dateizeit_neue_mit_jetzt()
    {
        var dir = Directory.CreateTempSubdirectory("dmgalnav");
        try
        {
            var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
            // Stand vor dem Schalter: Tabelle mit einem Eintrag, ohne Zeitpunkt des Hinzufügens
            db.Exec(@"CREATE TABLE gallery_ext(
                source TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, modified INTEGER NOT NULL, mime TEXT,
                taken INTEGER, camera TEXT, lens TEXT, focal REAL, aperture REAL, exposure REAL, iso INTEGER, width INTEGER, height INTEGER,
                duration REAL, rating INTEGER, title TEXT, keywords TEXT, thumb BLOB, big BLOB, PRIMARY KEY(source, path))");
            db.Exec("INSERT INTO gallery_ext(source, path, size, modified, mime) VALUES ('s', 'alt.jpg', 1, 1600000000000, 'image/jpeg')");

            var before = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var added = GalleryFolders.AddedTimes(db);
            Assert.Equal(1600000000000, added["s/alt.jpg"]);

            db.Exec("INSERT INTO gallery_ext(source, path, size, modified, mime, stage) VALUES ('s', 'neu.jpg', 1, 1500000000000, 'image/jpeg', 0)");
            added = GalleryFolders.AddedTimes(db);
            Assert.InRange(added["s/neu.jpg"], before - 1000, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + 1000);

            // Geänderte Datei (neu eingelesen): der erste Zeitpunkt bleibt
            db.Exec("UPDATE gallery_ext SET modified = 1700000000000 WHERE path = 'alt.jpg'");
            Assert.Equal(1600000000000, GalleryFolders.AddedTimes(db)["s/alt.jpg"]);

            // Entfernt: Zeitpunkt weg
            db.Exec("DELETE FROM gallery_ext WHERE path = 'neu.jpg'");
            Assert.False(GalleryFolders.AddedTimes(db).ContainsKey("s/neu.jpg"));
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            try { dir.Delete(true); } catch (IOException) { }
        }
    }
}
