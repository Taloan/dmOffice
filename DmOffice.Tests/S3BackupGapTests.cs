using System.Text.Json;
using DmOffice.Core;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace DmOffice.Tests;

/// <summary>
/// Core-Backup, wenn eine Datenbank im Stand fehlt: Der Stand merkt sich für sie keine Inhalte am Ziel, damit diese nach einer
/// Wiederherstellung gerettet werden. Und eine Datenbank fehlt nur dann im Stand, wenn sie selbst beschädigt ist: Eine Störung
/// drumherum beendet den Lauf.
/// </summary>
[Collection("server")]
public class S3BackupGapTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public S3BackupGapTests(ChatFixture fx) => _fx = fx;

    private S3Backup NewBackup()
    {
        var services = _fx.Factory.Services;
        return new S3Backup(services.GetRequiredService<DataPaths>(), services.GetRequiredService<Vault>(), services.GetRequiredService<UserStore>(),
            services.GetRequiredService<ServerConfig>(), services, NullLogger<S3Backup>.Instance);
    }

    [Fact]
    public void Fehlt_eine_Datenbank_im_Stand_gilt_keiner_ihrer_Inhalte_am_Ziel_als_bekannt()
    {
        var paths = _fx.Factory.Services.GetRequiredService<DataPaths>();
        _fx.Space("anna").Db.Set("probe", "1");
        _fx.Space("dora").Db.Set("probe", "1");
        var stage = Directory.CreateTempSubdirectory("dmstage").FullName;
        try
        {
            S3BackupDamagedTests.Damage(paths.UserDb(_fx.Id("dora")));
            var missing = NewBackup().Snapshot(stage, DateTime.UtcNow, _ => ["inhalt-1", "inhalt-2"]);
            Assert.Equal(["dora"], missing);
            List<string> Known(string login) =>
                JsonSerializer.Deserialize<List<string>>(File.ReadAllText(Path.Combine(stage, S3Mirror.KnownFolder, _fx.Id(login) + ".json")))!;
            // Wer im Stand ist: alles, was jetzt am Ziel liegt, ist bekannt
            Assert.Equal(["inhalt-1", "inhalt-2"], Known("anna"));
            // Wer fehlt: nichts ist bekannt, nach einer Wiederherstellung wird jeder Inhalt am Ziel gerettet
            Assert.Empty(Known("dora"));
            Assert.False(File.Exists(Path.Combine(stage, "users", _fx.Id("dora") + ".db")));
        }
        finally { SqliteConnection.ClearAllPools(); Directory.Delete(stage, recursive: true); }
    }

    /// <summary>Solange das Retten nach einer Wiederherstellung nicht durch ist, führt ein neuer Stand als bekannt nur, was die Liste oder die Datenbank kennt.</summary>
    [Theory]
    [InlineData(".json", "[\"inhalt-1\"]", new[] { "inhalt-1" })]
    [InlineData(".json.bad", "", new string[0])]
    [InlineData(".left.json", "[\"inhalt-2\"]", new[] { "inhalt-1", "inhalt-3" })]
    [InlineData(".left.json", "[", new string[0])]
    public void Noch_nicht_Gerettetes_gilt_im_Stand_nicht_als_bekannt(string list, string text, string[] known)
    {
        var folder = Path.Combine(_fx.Factory.Services.GetRequiredService<DataPaths>().Root, S3Mirror.KnownFolder);
        var stage = Directory.CreateTempSubdirectory("dmstage").FullName;
        var db = _fx.Space("ben").Db;
        try
        {
            DmOffice.Dav.FileStore.Put(db, "verwiesen.txt", "verwiesen"u8.ToArray(), "text/plain");
            var blob = db.Query("SELECT blob FROM files WHERE path='verwiesen.txt'", r => r.GetString(0)).Single();
            Directory.CreateDirectory(folder);
            File.WriteAllText(Path.Combine(folder, _fx.Id("ben") + list), text);
            NewBackup().Snapshot(stage, DateTime.UtcNow, _ => ["inhalt-1", "inhalt-2", "inhalt-3", blob]);
            Assert.Equal([.. known, blob], JsonSerializer.Deserialize<List<string>>(File.ReadAllText(Path.Combine(stage, S3Mirror.KnownFolder, _fx.Id("ben") + ".json")))!);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            Directory.Delete(stage, recursive: true);
            if (Directory.Exists(folder)) Directory.Delete(folder, recursive: true);
        }
    }

    [Fact]
    public void Ohne_Storage_Extender_entsteht_keine_Liste()
    {
        var stage = Directory.CreateTempSubdirectory("dmstage").FullName;
        try
        {
            NewBackup().Snapshot(stage, DateTime.UtcNow);
            Assert.False(Directory.Exists(Path.Combine(stage, S3Mirror.KnownFolder)));
        }
        finally { SqliteConnection.ClearAllPools(); Directory.Delete(stage, recursive: true); }
    }

    [Fact]
    public void Scheitert_die_Kopie_und_laesst_sich_die_Datenbank_nicht_pruefen_endet_der_Lauf()
    {
        var dir = Directory.CreateTempSubdirectory("dmcopy").FullName;
        try
        {
            var missing = new List<string>();
            // Die Prüfung kann die Datenbank nicht öffnen: Das sagt nichts über ihren Zustand
            var unreachable = new SqliteConnectionStringBuilder { DataSource = Path.Combine(dir, "gibt-es-nicht", "x.db"), Mode = SqliteOpenMode.ReadWrite, Pooling = false }.ToString();
            var full = Assert.Throws<SqliteException>(() => NewBackup().TryCopy("probe", Path.Combine(dir, "kopie.db"),
                () => throw new SqliteException("database or disk is full", 13), missing, () => unreachable));
            Assert.Equal(13, full.SqliteErrorCode);
            Assert.Empty(missing);

            // Meldet SQLite die Datenbank selbst als beschädigt, fehlt sie im Stand, und der Lauf geht weiter
            Assert.False(NewBackup().TryCopy("probe", Path.Combine(dir, "kopie.db"),
                () => throw new SqliteException("database disk image is malformed", 11), missing, () => unreachable));
            Assert.Equal(["probe"], missing);
        }
        finally { SqliteConnection.ClearAllPools(); Directory.Delete(dir, recursive: true); }
    }
}
