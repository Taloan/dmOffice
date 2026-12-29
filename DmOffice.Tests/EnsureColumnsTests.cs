using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Gallery;
using DmOffice.Mail;

namespace DmOffice.Tests;

/// <summary>
/// Tabellen, die beim ersten Gebrauch entstehen und später Spalten dazubekamen: Gleichzeitige erste Aufrufe dürfen sich nicht in die Quere
/// kommen („duplicate column name“) und sich nicht mit den Schreibtransaktionen verklemmen.
/// </summary>
public class EnsureColumnsTests
{
    private const int Threads = 8, Rounds = 3;

    private static UserDb NewDb() => new(Path.Combine(Directory.CreateTempSubdirectory("dmensure").FullName, "u.db"), new byte[32], "t");

    /// <summary>Mehrere Fäden rufen auf einer frischen Datenbank zugleich auf; keiner darf scheitern.</summary>
    private static void Race(Action<UserDb> ensure, Action<UserDb>? before = null)
    {
        for (var round = 0; round < Rounds; round++)
        {
            var db = NewDb();
            before?.Invoke(db);
            using var start = new Barrier(Threads);
            var errors = new System.Collections.Concurrent.ConcurrentBag<Exception>();
            var threads = Enumerable.Range(0, Threads).Select(_ => new Thread(() =>
            {
                start.SignalAndWait();
                try { ensure(db); } catch (Exception e) { errors.Add(e); }
            })).ToList();
            foreach (var t in threads) t.Start();
            foreach (var t in threads) t.Join();
            Assert.True(errors.IsEmpty, errors.FirstOrDefault()?.ToString());
        }
    }

    [Fact]
    public void Galerie_Ordner_gleichzeitig() => Race(GalleryFolders.Ensure);

    [Fact]
    public void Aufnahmedaten_gleichzeitig() => Race(FileMeta.Ensure);

    [Fact]
    public void Aliase_gleichzeitig() => Race(CatchallAliases.Ensure);

    [Fact]
    public void Schluessel_gleichzeitig() => Race(OpenPgpKeys.Ensure);



    [Fact]
    public void Waehrend_einer_Schreibtransaktion_keine_Verklemmung()
    {
        var db = NewDb();
        Task other;
        using (var w = db.BeginWrite())
        {
            UserDb.Exec(w.Conn, "INSERT INTO kv(key, value) VALUES('probe', '1')");
            // Ohne den Ablauf dieser Transaktion, wie eine andere Anfrage
            using (ExecutionContext.SuppressFlow()) other = Task.Run(() => { FileMeta.Ensure(db); GalleryFolders.Ensure(db); });
            Assert.False(other.Wait(300)); // wartet, bis hier festgeschrieben ist
            w.Commit();
        }
        Assert.True(other.Wait(TimeSpan.FromSeconds(20)));
        Assert.Equal("1", db.Get("probe"));
    }

    [Fact]
    public void Im_Ablauf_der_die_Schreiber_anhaelt_geht_es_weiter()
    {
        var db = NewDb();
        var watch = System.Diagnostics.Stopwatch.StartNew();
        using (db.HoldWrites())
        {
            GalleryFolders.Ensure(db);
            FileMeta.Ensure(db);
            db.AddColumns("file_meta", ("probe", "TEXT NULL"));
        }
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(20), watch.Elapsed.ToString());
        Assert.Contains("probe", db.Query("PRAGMA table_info(file_meta)", r => r.GetString(1)));
        // Die Sperre ist wieder frei
        using var w = db.BeginWrite();
        w.Commit();
    }
}
