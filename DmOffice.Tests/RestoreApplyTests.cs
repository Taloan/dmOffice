using DmOffice.Core;

namespace DmOffice.Tests;

/// <summary>Ein wiederhergestellter Stand kommt beim Start an seinen Platz. Bricht das mittendrin ab, setzt der nächste Start
/// es fort: Was schon an seinem Platz liegt, gehört zum Stand und bleibt.</summary>
public class RestoreApplyTests
{
    private static void Write(string root, string rel, string text)
    {
        var f = Path.Combine(root, rel);
        Directory.CreateDirectory(Path.GetDirectoryName(f)!);
        File.WriteAllText(f, text);
    }

    [Fact]
    public void Abgebrochenes_Einspielen_laesst_sich_fortsetzen_und_behaelt_schon_abgelegte_Datenbanken()
    {
        var root = Directory.CreateTempSubdirectory("dmapply").FullName;
        try
        {
            var paths = new DataPaths(root);
            var pending = Path.Combine(root, S3Backup.PendingFolder);
            Write(pending, "backup.json", "{}");
            Write(pending, "chat.db", "Chat aus dem Stand");
            Write(pending, "albums.db", "Alben aus dem Stand");
            Write(pending, ConfigSeal.FileName, "Siegel aus dem Stand");
            Write(pending, Path.Combine("plugins", "lager.db"), "Plugin aus dem Stand");
            Write(pending, Path.Combine("users", "u1.db"), "Benutzer aus dem Stand");
            // Reste der leeren Ersteinrichtung: Der Stand kennt sie nicht, ihre Schlüssel werden ersetzt
            Write(root, "spam.db", "Rest");
            Write(root, "chat.db", "leer");
            Write(root, Path.Combine("plugins", "alt.db"), "Rest");
            // Das Ziel der Benutzerdatenbank ist belegt: Das Einspielen scheitert, nachdem die Dateien der obersten Ebene schon liegen
            Directory.CreateDirectory(Path.Combine(root, "users", "u1.db"));

            Assert.ThrowsAny<Exception>(() => S3Backup.ApplyPending(paths));
            Assert.Equal("Chat aus dem Stand", File.ReadAllText(Path.Combine(root, "chat.db")));
            Assert.True(File.Exists(Path.Combine(pending, "backup.json")));

            // Nächster Start, das Hindernis ist weg
            Directory.Delete(Path.Combine(root, "users", "u1.db"));
            Assert.True(S3Backup.ApplyPending(paths) > 0);

            Assert.Equal("Chat aus dem Stand", File.ReadAllText(Path.Combine(root, "chat.db")));
            Assert.Equal("Alben aus dem Stand", File.ReadAllText(Path.Combine(root, "albums.db")));
            Assert.Equal("Siegel aus dem Stand", File.ReadAllText(Path.Combine(root, ConfigSeal.FileName)));
            Assert.Equal("Plugin aus dem Stand", File.ReadAllText(Path.Combine(root, "plugins", "lager.db")));
            Assert.Equal("Benutzer aus dem Stand", File.ReadAllText(Path.Combine(root, "users", "u1.db")));
            Assert.False(File.Exists(Path.Combine(root, "spam.db")));
            Assert.False(File.Exists(Path.Combine(root, "plugins", "alt.db")));
            // Der Wartebereich ist leer geräumt, seine Inhaltsliste liegt nicht im Datenverzeichnis
            Assert.False(Directory.Exists(pending));
            Assert.False(File.Exists(Path.Combine(root, S3Backup.PendingList)));
            Assert.True(File.Exists(Path.Combine(root, S3Mirror.RestoreFlag)));
            Assert.Equal(0, S3Backup.ApplyPending(paths));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void Stand_ohne_Siegel_entfernt_das_Siegel_der_Ersteinrichtung()
    {
        var root = Directory.CreateTempSubdirectory("dmapply").FullName;
        try
        {
            var pending = Path.Combine(root, S3Backup.PendingFolder);
            Write(pending, "backup.json", "{}");
            Write(pending, "users.json", "[]");
            Write(root, ConfigSeal.FileName, "Siegel der Ersteinrichtung");
            Assert.Equal(1, S3Backup.ApplyPending(new DataPaths(root)));
            Assert.False(File.Exists(Path.Combine(root, ConfigSeal.FileName)));
            Assert.True(File.Exists(Path.Combine(root, "users.json")));
        }
        finally { Directory.Delete(root, recursive: true); }
    }
}
