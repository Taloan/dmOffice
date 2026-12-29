using DmOffice.Core;
using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Postausgang: verzoegert/geplant senden, zurueckrufen, nichts doppelt.</summary>
public class MailQueueTests
{
    private static (UserDb Db, MimeMessage Message) Setup()
    {
        var dir = Directory.CreateTempSubdirectory("dmqueue");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        var m = new MimeMessage();
        m.From.Add(new MailboxAddress("Ich", "ich@beispiel.de"));
        m.To.Add(new MailboxAddress("Anna", "anna@example.org"));
        m.Subject = "Hallo";
        m.Body = new TextPart("plain") { Text = "Hallo Anna" };
        return (db, m);
    }

    [Fact]
    public void Wartet_bis_zur_Zeit_und_geht_nur_einmal_raus()
    {
        var (db, m) = Setup();
        var now = DateTime.UtcNow;
        var id = MailQueue.Add(db, "a", "a", new MailCompose.Draft { Subject = "Hallo" }, m, now.AddSeconds(10));
        Assert.Equal(1, MailQueue.Count(db));
        Assert.Empty(MailQueue.TakeDue(db, now));

        var due = MailQueue.TakeDue(db, now.AddSeconds(11));
        var item = Assert.Single(due);
        Assert.Equal("Hallo", item.Message.Subject);
        Assert.False(string.IsNullOrEmpty(item.Message.MessageId));
        // Schon reserviert: kein zweites Mal, und Zurueckrufen geht nicht mehr
        Assert.Empty(MailQueue.TakeDue(db, now.AddSeconds(20)));
        Assert.False(MailQueue.Cancel(db, id));

        MailQueue.Done(db, id);
        Assert.Equal(0, MailQueue.Count(db));
    }

    [Fact]
    public async Task Gleichzeitig_abgelegt_bekommt_jede_Mail_ihre_eigene_Kennung()
    {
        var (db, _) = Setup();
        MimeMessage Of(string subject)
        {
            var m = new MimeMessage { Subject = subject, Body = new TextPart("plain") { Text = subject } };
            m.From.Add(new MailboxAddress("Ich", "ich@beispiel.de")); m.To.Add(new MailboxAddress("Anna", "anna@example.org"));
            return m;
        }
        MailQueue.Add(db, "a", "a", new MailCompose.Draft(), Of("erste"), DateTime.UtcNow.AddDays(1));
        var made = new System.Collections.Concurrent.ConcurrentBag<(long Id, string Subject)>();
        await Task.WhenAll(Enumerable.Range(0, 8).Select(w => Task.Run(() =>
        {
            for (var i = 0; i < 25; i++) made.Add((MailQueue.Add(db, "a", "a", new MailCompose.Draft(), Of($"{w}/{i}"), DateTime.UtcNow.AddDays(1)), $"{w}/{i}"));
        })));
        var rows = db.Query("SELECT id, subject FROM mail_queue", r => (r.GetInt64(0), r.GetString(1))).ToDictionary(x => x.Item1, x => x.Item2);
        Assert.Equal(200, made.Select(x => x.Id).Distinct().Count());
        Assert.All(made, x => Assert.Equal(x.Subject, rows[x.Id]));
    }

    /// <summary>UserDb.Exec und UserDb.Scalar öffnen je eine eigene Verbindung: last_insert_rowid() und MAX(id) im nächsten Aufruf nennen dann einen
    /// fremden Eintrag oder 0. Die Kennung kommt aus „INSERT … RETURNING id“ oder aus derselben Verbindung (UserDb.Query(conn, …)).</summary>
    [Fact]
    public void Kennung_eines_neuen_Eintrags_nie_ueber_eine_zweite_Verbindung()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root != null && !Directory.Exists(Path.Combine(root.FullName, "DmOffice.Server"))) root = root.Parent;
        Assert.NotNull(root);
        var hits = Directory.EnumerateFiles(Path.Combine(root.FullName, "DmOffice.Server"), "*.cs", SearchOption.AllDirectories)
            .Where(f => !f.Split(Path.DirectorySeparatorChar).Any(p => p is "obj" or "bin"))
            .SelectMany(f => File.ReadLines(f).Select((l, i) => (Line: l, At: Path.GetFileName(f) + ":" + (i + 1))))
            // t.Scalar: Transaktion eines Moduls, dieselbe Verbindung
            .Where(x => System.Text.RegularExpressions.Regex.IsMatch(x.Line, @"(?<!\bt)\.Scalar\(""SELECT (last_insert_rowid\(\)|MAX\(id\) FROM \w+"")")).Select(x => x.At).ToList();
        Assert.Empty(hits);
    }

    [Fact]
    public void Zurueckrufen_und_neu_planen()
    {
        var (db, m) = Setup();
        var now = DateTime.UtcNow;
        var a = MailQueue.Add(db, "a", "a", new MailCompose.Draft(), m, now.AddSeconds(10));
        Assert.True(MailQueue.Cancel(db, a));
        Assert.Equal(0, MailQueue.Count(db));

        var b = MailQueue.Add(db, "a", "a", new MailCompose.Draft(), m, now.AddDays(1));
        Assert.True(MailQueue.Reschedule(db, b, now));
        Assert.Single(MailQueue.TakeDue(db, now.AddSeconds(1)));
    }

    [Fact]
    public void Fehler_wird_wiederholt_und_nach_Neustart_nicht_doppelt_gesendet()
    {
        var (db, m) = Setup();
        var now = DateTime.UtcNow;
        var id = MailQueue.Add(db, "a", "a", new MailCompose.Draft(), m, now);
        Assert.Single(MailQueue.TakeDue(db, now));
        MailQueue.Failed(db, id, "SMTP weg", 1);
        Assert.Empty(MailQueue.TakeDue(db, now.AddSeconds(30)));   // erst nach einer Minute wieder
        Assert.Single(MailQueue.TakeDue(db, now.AddMinutes(2)));
        MailQueue.Failed(db, id, "SMTP weg", 3);
        Assert.Equal("failed", MailQueue.List(db).Single().State);

        // Haengt eine beim Neustart im Versand, wird sie nicht still erneut gesendet
        var other = MailQueue.Add(db, "a", "a", new MailCompose.Draft(), m, now);
        Assert.Single(MailQueue.TakeDue(db, now));
        MailQueue.RecoverStuck(db);
        Assert.All(MailQueue.List(db), r => Assert.Equal("failed", r.State));
        Assert.True(MailQueue.Cancel(db, other));
    }

    [Fact]
    public void Herausnehmen_fuer_die_Entwuerfe()
    {
        var (db, m) = Setup();
        var id = MailQueue.Add(db, "a", "a", new MailCompose.Draft { Subject = "Hallo" }, m, DateTime.UtcNow.AddHours(1));
        var item = MailQueue.Take(db, id);
        Assert.NotNull(item);
        Assert.Equal(0, MailQueue.Count(db));
        Assert.Null(MailQueue.Take(db, id));
        MailQueue.Restore(db, item!);
        Assert.Equal(1, MailQueue.Count(db));
    }
}
