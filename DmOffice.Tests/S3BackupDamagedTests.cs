using System.Security.Cryptography;
using DmOffice.Core;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace DmOffice.Tests;

/// <summary>Core-Backup mit einer unlesbaren Benutzerdatenbank: Alle anderen werden gesichert, der Stand nennt die fehlende,
/// der Lauf meldet sie, und die älteren Stände mit ihrer heilen Fassung bleiben am Ziel.</summary>
[Collection("server")]
public class S3BackupDamagedTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public S3BackupDamagedTests(ChatFixture fx) => _fx = fx;

    /// <summary>Alles hinter der ersten Seite überschreiben: Die Datei lässt sich öffnen, aber nicht mehr lesen.</summary>
    internal static void Damage(string file)
    {
        SqliteConnection.ClearAllPools();
        foreach (var side in new[] { file + "-wal", file + "-shm" }) if (File.Exists(side)) File.Delete(side);
        using var f = new FileStream(file, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite);
        Assert.True(f.Length > 8192, "Die Datenbank ist zu klein für die Probe");
        var junk = RandomNumberGenerator.GetBytes((int)(f.Length - 4096));
        f.Position = 4096;
        f.Write(junk);
    }

    /// <summary>Ein Dienst, der an der Datenbank eines Kontos scheitert, hielte sonst den ganzen Server an.</summary>
    [Fact]
    public async Task Unlesbare_Benutzerdatenbank_beendet_den_Notizen_Abgleich_nicht()
    {
        var services = _fx.Factory.Services;
        var users = services.GetRequiredService<UserStore>();
        var paths = services.GetRequiredService<DataPaths>();
        var ben = _fx.Id("ben");
        _fx.Space("ben").Db.Set("probe", "1");
        var spaces = new Spaces(users, paths);
        spaces.Get(ben);
        var whole = Path.Combine(Path.GetTempPath(), "dmnotes-" + Guid.NewGuid().ToString("N"));
        S3Backup.Vacuum(UserDb.ConnectionStringOf(paths.UserDb(ben), users.DbKey(users.ById(ben)!)), whole);
        var sync = new DmOffice.Notes.NotesSync(spaces, NullLogger<DmOffice.Notes.NotesSync>.Instance);
        try
        {
            Damage(paths.UserDb(ben));
            await sync.StartAsync(CancellationToken.None);
            await Task.WhenAny(sync.ExecuteTask!, Task.Delay(7000));
            Assert.False(sync.ExecuteTask!.IsCompleted);
        }
        finally
        {
            try { await sync.StopAsync(CancellationToken.None); } catch (Exception e) when (e is SqliteException or OperationCanceledException) { }
            SqliteConnection.ClearAllPools();
            foreach (var side in new[] { "-wal", "-shm" }) File.Delete(paths.UserDb(ben) + side);
            File.Move(whole, paths.UserDb(ben), overwrite: true);
        }
    }

    [Fact]
    public async Task Unlesbare_Benutzerdatenbank_haelt_die_Sicherung_der_anderen_nicht_auf()
    {
        var services = _fx.Factory.Services;
        var paths = services.GetRequiredService<DataPaths>();
        var vault = services.GetRequiredService<Vault>();
        var users = services.GetRequiredService<UserStore>();
        var config = services.GetRequiredService<ServerConfig>();
        _fx.Space("anna").Db.Set("probe", "1");
        _fx.Space("dora").Db.Set("probe", "1");
        config.Update(s => s.S3BackupKeepCount = 1);
        var backup = new S3Backup(paths, vault, users, config, services, NullLogger<S3Backup>.Instance);
        var root = Directory.CreateTempSubdirectory("dms3d").FullName;
        var remote = new S3MirrorTests.FolderRemote(root);
        var target = Directory.CreateTempSubdirectory("dmrestore").FullName;
        try
        {
            // Zwei heile Läufe: Es bleibt ein Stand, wie eingestellt
            await backup.RunAsync(remote, CancellationToken.None);
            await Task.Delay(1100);
            await backup.RunAsync(remote, CancellationToken.None);
            Assert.Null(backup.Status.LastError);
            Assert.False(S3Backup.Incomplete(backup.Status));
            var good = Assert.Single(await S3Backup.ListAsync(remote, config.Current.S3Prefix, CancellationToken.None));

            Damage(paths.UserDb(_fx.Id("dora")));
            await Task.Delay(1100);
            await backup.RunAsync(remote, CancellationToken.None);

            // Der Lauf nennt die fehlende Datenbank, hat aber einen Stand abgelegt
            Assert.Contains("dora", backup.Status.LastError);
            // Unvollständig, nicht gescheitert; die Namen stehen am Ende, davor der feste Text mit seiner Übersetzung
            Assert.True(S3Backup.Incomplete(backup.Status));
            Assert.Equal(S3Backup.GapText + ": dora", backup.Status.LastError);
            Assert.False(S3Backup.Incomplete(backup.Status with { LastError = "Ziel nicht erreichbar: x" }));
            var stands = await S3Backup.ListAsync(remote, config.Current.S3Prefix, CancellationToken.None);
            Assert.Equal(2, stands.Count);
            Assert.Equal(stands[0].Name, backup.Status.LastName);
            // Der Stand mit Doras heiler Datenbank bleibt, obwohl nur einer aufbewahrt werden soll
            Assert.Contains(stands, s => s.Name == good.Name);

            var manifest = await S3Backup.RestoreAsync(new DataPaths(target), vault, remote, stands[0], CancellationToken.None);
            Assert.Contains(manifest.Users, u => u.Login == "anna");
            Assert.DoesNotContain(manifest.Users, u => u.Login == "dora");
            Assert.Equal(["dora"], manifest.Missing);
            var pending = Path.Combine(target, S3Backup.PendingFolder);
            Assert.True(File.Exists(Path.Combine(pending, "users", _fx.Id("anna") + ".db")));
            Assert.False(File.Exists(Path.Combine(pending, "users", _fx.Id("dora") + ".db")));
            Assert.True(File.Exists(Path.Combine(pending, "chat.db")));
        }
        finally { SqliteConnection.ClearAllPools(); Directory.Delete(root, recursive: true); Directory.Delete(target, recursive: true); }
    }

    /// <summary>Solange eine Datenbank beschädigt ist, entstehen Stände ohne sie. Nach der Reparatur, bei der etwas verloren ging,
    /// ist der letzte Stand mit der heilen Datenbank der einzige Weg zurück.</summary>
    [Fact]
    public async Task Unvollstaendige_Staende_verdraengen_den_letzten_heilen_nicht()
    {
        var services = _fx.Factory.Services;
        var paths = services.GetRequiredService<DataPaths>();
        var users = services.GetRequiredService<UserStore>();
        var config = services.GetRequiredService<ServerConfig>();
        var cleo = _fx.Id("cleo");
        _fx.Space("cleo").Db.Set("probe", "1");
        config.Update(s => s.S3BackupKeepCount = 2);
        var backup = new S3Backup(paths, services.GetRequiredService<Vault>(), users, config, services, NullLogger<S3Backup>.Instance);
        var root = Directory.CreateTempSubdirectory("dms3g").FullName;
        var remote = new S3MirrorTests.FolderRemote(root);
        var whole = Path.Combine(root, "..", "dmcleo-" + Guid.NewGuid().ToString("N"));
        S3Backup.Vacuum(UserDb.ConnectionStringOf(paths.UserDb(cleo), users.DbKey(users.ById(cleo)!)), whole);
        async Task<List<S3Backup.Stand>> Run()
        {
            await Task.Delay(1100); // die Namen der Stände zählen Sekunden
            await backup.RunAsync(remote, CancellationToken.None);
            return await S3Backup.ListAsync(remote, config.Current.S3Prefix, CancellationToken.None);
        }
        try
        {
            var good = Assert.Single(await Run());
            Damage(paths.UserDb(cleo));
            for (var i = 0; i < 3; i++) await Run();
            Assert.True(S3Backup.Incomplete(backup.Status));

            // Repariert, aber nicht alles war zu lesen
            SqliteConnection.ClearAllPools();
            foreach (var side in new[] { "-wal", "-shm" }) File.Delete(paths.UserDb(cleo) + side);
            File.Copy(whole, paths.UserDb(cleo), overwrite: true);
            S3Backup.KeepBeforeRepair(paths, DateTime.UtcNow, DbRescue.RepairHold);

            var after = await Run();
            Assert.Null(backup.Status.LastError);
            Assert.Contains(after, s => s.Name == good.Name);
            Assert.Equal(4, after.Count); // zwei vollständige, zwei unvollständige
            Assert.Equal(2, Directory.EnumerateFiles(root, "*" + S3Backup.GapMark, SearchOption.AllDirectories).Count());
            // Auch wenn genug neue vollständige da sind
            await Run();
            Assert.Contains(await Run(), s => s.Name == good.Name);
            // Nach der Frist gilt wieder die eingestellte Zahl
            File.Delete(Path.Combine(paths.Root, S3Backup.RepairsFile));
            Assert.DoesNotContain(await Run(), s => s.Name == good.Name);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            foreach (var side in new[] { "-wal", "-shm" }) File.Delete(paths.UserDb(cleo) + side);
            File.Move(whole, paths.UserDb(cleo), overwrite: true);
            File.Delete(Path.Combine(paths.Root, S3Backup.RepairsFile));
            Directory.Delete(root, recursive: true);
        }
    }
}
