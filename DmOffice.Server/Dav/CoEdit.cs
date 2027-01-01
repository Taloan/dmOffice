// [feature:dmtable]
using System.Collections.Concurrent;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using DmOffice.Core;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;

namespace DmOffice.Dav;

/// <summary>
/// Gemeinsames Bearbeiten von Dateien in Einzelschritten (<c>/api/files/coedit</c>, docs/office-gemeinsam.md). Der Server versteht die
/// Schritte nicht: Er nummeriert sie, verwahrt sie in der Datenbank des Besitzers und verteilt sie. Schlüssel ist die Datei-Id, so bleibt
/// alles beim Umbenennen und Verschieben zusammen. Die Datei selbst schreibt ein Gerät, zusammen mit der Nummer des Stands.
/// </summary>
public static class CoEdit
{
    /// <summary>Wie der Texteditor (/api/files/save).</summary>
    public const int MaxText = 20 * 1024 * 1024;
    /// <summary>Eine Sendung. Schritte teilt das Gerät schon viel früher auf; nur ein Bild geht am Stück mit dem Schritt, der es einfügt.</summary>
    public const int MaxStep = 16 * 1024 * 1024;
    /// <summary>Höchstens so viel, bis die Datei wieder geschrieben sein muss.</summary>
    internal const int MaxOpenSteps = 5000;
    internal const long MaxOpenBytes = 20 * 1024 * 1024;
    /// <summary>Höchstens so viel je Antwort; der Rest kommt mit der nächsten.</summary>
    private const int MaxAnswer = 4 * 1024 * 1024;
    /// <summary>Geschriebene Schritte bleiben für Geräte, die kurz fort waren; die Kennungen gegen doppeltes Ausführen ebenso lange.</summary>
    private const int KeepSteps = 2000;
    private const long KeepBytes = 8 * 1024 * 1024;
    private static readonly TimeSpan KeepFor = TimeSpan.FromDays(7);
    /// <summary>So oft prüft eine wartende Anfrage Rechte und Datei, auch ohne neue Schritte.</summary>
    private static readonly TimeSpan Check = TimeSpan.FromSeconds(2);
    private static readonly TimeSpan Absent = TimeSpan.FromSeconds(45);
    private const int MaxPeople = 100, MaxPerUser = 10, MaxSelection = 500;

    public record StepBody(long Id, string? Session, long Base, string? Key, string? Data);
    public record SaveBody(long Id, string? Session, long Seq, string? Text, bool Explicit = false, string? Public = null);
    public record ResolveBody(long Id, string? Session, string? Etag, string? Keep, string? Text, string? Public = null);
    public record PresenceBody(long Id, string? Client, string? Sel, bool Leave = false);

    private sealed record Row(string Session, string Format, long Base, string BaseEtag, long? Next, string? NextEtag, long Head);
    private sealed record Place(FileLoc Loc, FileEntry File, UserSpace Me, bool Write)
    {
        public UserDb Db => Loc.Db;
        public long Key => File.FileId;
    }

    // ---------------- Schnittstelle ----------------

    public static void Map(WebApplication app)
    {
        var api = app.MapGroup("/api/files/coedit").RequireAuthorization();

        // Öffnen: Inhalt der Datei, Nummer dazu und alle Schritte seither. key: noch unbestätigte Sendung, known sagt, ob sie ankam.
        api.MapGet("/open", (string? path, long? id, string? format, string? key, HttpContext http) =>
        {
            if (format is not { Length: > 0 and <= 40 }) return Results.BadRequest(new { error = "format" });
            return Open(id is { } known ? At(http, known) : AtPath(http, path), format, key);
        });

        api.MapPost("/steps", (StepBody body, HttpContext http) => Append(At(http, body.Id), body)).WithMetadata(new RequestSizeLimitAttribute(MaxStep * 2L));

        api.MapGet("/wait", async (long id, string? session, long since, string? tag, string? client, int? timeout, HttpContext http) =>
        {
            try { return await WaitAsync(http, id, session, since, tag, client, timeout); }
            catch (OperationCanceledException) when (http.RequestAborted.IsCancellationRequested) { return Results.Empty; }
        });


        api.MapPost("/save", (SaveBody body, HttpContext http) => Save(At(http, body.Id), body)).WithMetadata(new RequestSizeLimitAttribute(MaxText * 2L));

        // Die Datei wurde von außen geändert, und der Benutzer hat entschieden: „file“ nimmt die geänderte Datei, „shared“ schreibt den gemeinsamen Stand
        api.MapPost("/resolve", (ResolveBody body, HttpContext http) => Resolve(At(http, body.Id), body)).WithMetadata(new RequestSizeLimitAttribute(MaxText * 2L));

        // Auswahl und Anwesenheit: nur im Arbeitsspeicher
        api.MapPost("/presence", (PresenceBody body, HttpContext http) =>
        {
            var p = At(http, body.Id);
            if (body.Client is not { Length: > 0 and <= 32 } || body.Sel?.Length > MaxSelection) return Results.BadRequest(new { error = "client" });
            var room = RoomOf(p);
            if (body.Leave) room.Leave(p.Me.User.Id, body.Client);
            else room.Enter(p.Me.User.Id, p.Me.User.DisplayName, body.Client, body.Sel);
            return Results.Ok(new { ok = true });
        }).WithMetadata(new RequestSizeLimitAttribute(16 * 1024));
    }


    // ---------------- Ort und Rechte (bei jeder Anfrage neu) ----------------

    private static Place AtPath(HttpContext http, string? path)
    {
        if (TresorPaths.Is(path) || CryptomatorPaths.Is(path)) throw new KeyNotFoundException();
        var loc = FilesApi.Loc(http, path);
        if (loc.Virtual || FileStore.Get(loc.Db, loc.Path) is not { IsDir: false } f) throw new KeyNotFoundException();
        return Of(http, loc, f);
    }

    /// <summary>Die Id, wie der Benutzer sie sieht: enthält bei geteilten Ordnern die Freigabe. Ohne Freigabe oder im Papierkorb: 404.</summary>
    private static Place At(HttpContext http, long id)
    {
        if (SharedFiles.ById(http, id) is not { } x || x.File.IsDir || x.Loc.Protected(x.Loc.Path)) throw new KeyNotFoundException();
        return Of(http, x.Loc, x.File);
    }

    private static Place Of(HttpContext http, FileLoc loc, FileEntry f)
    {
        var write = true;
        try { loc.Writable(); } catch (UnauthorizedAccessException) { write = false; }
        return new Place(loc, f, http.Space(), write);
    }

    // ---------------- Datenbank ----------------

    private static void Ensure(SqliteConnection c)
    {
        UserDb.Exec(c, "CREATE TABLE IF NOT EXISTS coedit (fileid INTEGER PRIMARY KEY, session TEXT NOT NULL, format TEXT NOT NULL, base INTEGER NOT NULL, "
            + "base_etag TEXT NOT NULL, copy BLOB, next INTEGER, next_etag TEXT, next_copy BLOB, head INTEGER NOT NULL)");
        UserDb.Exec(c, "CREATE TABLE IF NOT EXISTS coedit_steps (fileid INTEGER NOT NULL, seq INTEGER NOT NULL, user TEXT NOT NULL, key TEXT NOT NULL, "
            + "data TEXT, size INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (fileid, seq), UNIQUE (fileid, user, key)) WITHOUT ROWID");
    }

    private static Row? Load(SqliteConnection c, long file) =>
        UserDb.Query(c, "SELECT session, format, base, base_etag, next, next_etag, head FROM coedit WHERE fileid=$f",
            r => new Row(r.GetString(0), r.GetString(1), r.GetInt64(2), r.GetString(3), r.IsDBNull(4) ? null : r.GetInt64(4), r.IsDBNull(5) ? null : r.GetString(5), r.GetInt64(6)),
            ("$f", file)).FirstOrDefault();

    private static string? EtagNow(SqliteConnection c, long file) =>
        UserDb.Query(c, "SELECT etag FROM files WHERE fileid=$f AND is_dir=0", r => r.GetString(0), ("$f", file)).FirstOrDefault();

    /// <summary>
    /// Stand der Sitzung zum Inhalt der Datei. Vor dem Schreiben der Datei wird vorgemerkt, welcher Stand sie danach ist (next). Bricht der
    /// Server dazwischen ab, zeigt der ETag (Prüfsumme des Inhalts), ob die Datei schon geschrieben war.
    /// </summary>
    private static Row? Settled(SqliteConnection c, long file, string etag)
    {
        var row = Load(c, file);
        if (row is not { Next: { } next } || row.NextEtag != etag || next < row.Base || (etag == row.BaseEtag && next == row.Base)) return row;
        UserDb.Exec(c, "UPDATE coedit SET base=next, base_etag=next_etag, copy=CASE WHEN head>next THEN next_copy END, next=NULL, next_etag=NULL, next_copy=NULL WHERE fileid=$f", ("$f", file));
        Trim(c, file, next);
        return Load(c, file);
    }

    /// <summary>Geschriebene Schritte kürzen: Inhalt nach Anzahl, Größe und Alter, die Zeile samt Kennung nach sieben Tagen.</summary>
    private static void Trim(SqliteConnection c, long file, long written)
    {
        var old = DateTimeOffset.UtcNow.Subtract(KeepFor).ToUnixTimeSeconds();
        UserDb.Exec(c, "DELETE FROM coedit_steps WHERE fileid=$f AND seq<=$b AND at<$o", ("$f", file), ("$b", written), ("$o", old));
        UserDb.Exec(c, "UPDATE coedit_steps SET data=NULL, size=0 WHERE fileid=$f AND seq<=$b AND data IS NOT NULL AND (seq<=$b-$k OR seq<=COALESCE("
            + "(SELECT MAX(seq) FROM (SELECT seq, SUM(size) OVER (ORDER BY seq DESC) AS total FROM coedit_steps WHERE fileid=$f AND seq<=$b) WHERE total>$m), -1))",
            ("$f", file), ("$b", written), ("$k", KeepSteps), ("$m", KeepBytes));
    }

    /// <summary>Neue Sitzung auf dem jetzigen Inhalt der Datei. Die Nummern laufen weiter, die Kennungen bleiben.</summary>
    private static Row Renew(SqliteConnection c, long file, string format, string etag)
    {
        UserDb.Exec(c, "UPDATE coedit_steps SET data=NULL, size=0 WHERE fileid=$f", ("$f", file));
        UserDb.Exec(c, "INSERT INTO coedit(fileid,session,format,base,base_etag,head) VALUES($f,$s,$m,0,$e,0) ON CONFLICT(fileid) DO UPDATE SET session=$s, format=$m, "
            + "base=head, base_etag=$e, copy=NULL, next=NULL, next_etag=NULL, next_copy=NULL",
            ("$f", file), ("$s", Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(8))), ("$m", format), ("$e", etag));
        return Load(c, file)!;
    }

    /// <summary>Schritte nach since, in Reihenfolge; null: ältere fehlen schon. mine: eigene Sendungen (nur an ihnen gilt die Kennung als Bestätigung).</summary>
    private static (List<object> Steps, long Last)? Since(SqliteConnection c, long file, long since, string me, long limit = MaxAnswer)
    {
        long size = 0, last = since;
        var list = new List<object>();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT seq, user, key, data FROM coedit_steps WHERE fileid=$f AND seq>$s ORDER BY seq";
        cmd.Parameters.AddWithValue("$f", file);
        cmd.Parameters.AddWithValue("$s", since);
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            if (r.IsDBNull(3) || r.GetInt64(0) != last + 1) return null;
            var data = r.GetString(3);
            if (list.Count > 0 && size + data.Length > limit) break;
            size += data.Length;
            last++;
            list.Add(new { seq = last, key = r.GetString(2), mine = r.GetString(1) == me, data });
        }
        return (list, last);
    }

    private static byte[] Pack(byte[] text)
    {
        using var m = new MemoryStream();
        using (var z = new BrotliStream(m, CompressionLevel.Fastest, true)) z.Write(text);
        return m.ToArray();
    }

    private static string Unpack(byte[] data)
    {
        using var z = new BrotliStream(new MemoryStream(data), CompressionMode.Decompress);
        using var m = new MemoryStream();
        z.CopyTo(m);
        return Text(m.ToArray());
    }

    private static string Text(byte[] b) => Encoding.UTF8.GetString(b.AsSpan().StartsWith("﻿"u8) ? b.AsSpan(3) : b);

    /// <summary>Inhalt zu genau diesem ETag, null: die Datei ist inzwischen eine andere.</summary>
    private static byte[]? Content(Place p, string etag)
    {
        for (var i = 0; i < 2; i++)
        {
            if (FileStore.ById(p.Db, p.Key) is not { } f || f.Etag != etag) return null;
            byte[]? data;
            try { data = FileStore.Data(p.Db, f.Path); } catch (Exception e) when (e is KeyNotFoundException or FileNotFoundException) { data = null; }
            // Unverändert vor und nach dem Lesen: Inhalt und ETag gehören zusammen
            if (data != null && FileStore.ById(p.Db, p.Key)?.Etag == etag) return data;
        }
        return null;
    }

    private static IResult Changed() => Results.Ok(new { state = "changed" });
    private static IResult TooLarge() => Results.Json(new { error = "Die Datei ist zu groß für das gemeinsame Bearbeiten." }, statusCode: 413);

    // ---------------- Öffnen ----------------

    // [feature:dmdoc]
    /// <summary>
    /// Wer ein Dokument nur ansehen darf, nimmt an der Sitzung nicht teil: In den Schritten und in der Auswahl der anderen stünden auch
    /// interne Spalten. Er bekommt den gespeicherten Stand ohne sie (DocPublic) und öffnet nach jedem Speichern neu.
    /// </summary>
    private static bool Reads(Place p) => !p.Write && DocPublic.For(p.Loc) && DocCopies.IsDoc(p.File.Name);
    private static string ReadSession(Place p, string etag) => "read-" + DocPublic.Tag(p.Db, etag).Trim('"');
    private static IResult Read(Place p)
    {
        using var s = DocPublic.Open(p.Db, p.File);
        using var m = new MemoryStream();
        s.CopyTo(m);
        return Results.Ok(new
        {
            state = "ok", id = p.Loc.Show(p.File).FileId, path = p.Loc.Show(p.File.Path), write = false, session = ReadSession(p, p.File.Etag), @base = 0L, head = 0L,
            etag = DocPublic.Tag(p.Db, p.File.Etag), text = Text(m.ToArray()), steps = Array.Empty<object>(), known = (long?)null,
        });
    }
    // [/feature:dmdoc]

    /// <summary>Schrittformat: Name und Nummer, wie die Oberflächen sie senden („dmtable/6“).</summary>
    private static readonly System.Text.RegularExpressions.Regex FormatName = new(@"^[a-z]{2,20}/[0-9]{1,4}$", System.Text.RegularExpressions.RegexOptions.CultureInvariant);

    /// <summary>Ist next eine höhere Nummer desselben Schrittformats („dmtable/1“ → „dmtable/6“)?</summary>
    private static bool Follows(string old, string next)
    {
        int a = old.LastIndexOf('/'), b = next.LastIndexOf('/');
        return a > 0 && a == b && old[..a] == next[..b] && int.TryParse(old[(a + 1)..], out var x) && int.TryParse(next[(b + 1)..], out var y) && y > x;
    }

    private static IResult Open(Place p, string format, string? key)
    {
        // Erst nach der Rechteprüfung: Fremde erfahren nur „gibt es nicht“
        if (!FormatName.IsMatch(format)) return Results.BadRequest(new { error = "format" });
        if (Reads(p)) return Read(p); // [feature:dmdoc]
        RoomOf(p).Begin(p.Me.User.Id);
        for (var i = 0; i < 5; i++)
        {
            string etag, session;
            Row row;
            (List<object> Steps, long Last) steps;
            long? known;
            byte[]? copy = null;
            using (var w = p.Db.BeginWrite())
            {
                var c = w.Conn;
                Ensure(c);
                etag = EtagNow(c, p.Key) ?? throw new KeyNotFoundException();
                var found = Settled(c, p.Key, etag);
                if (found == null)
                {
                    // Sitzungen endgültig gelöschter Dateien
                    foreach (var table in new[] { "coedit_steps", "coedit" })
                        UserDb.Exec(c, $"DELETE FROM {table} WHERE fileid NOT IN (SELECT fileid FROM files WHERE fileid IS NOT NULL) AND fileid NOT IN (SELECT fileid FROM file_trash_items WHERE fileid IS NOT NULL)");
                }
                // Nichts offen: Änderung von außen oder neues Format beginnt einfach eine neue Sitzung
                // Das Format stellt nur um, wer schreiben darf: Sonst sperrte ein Leser mit erfundenem Format alle anderen aus
                if (found == null || (found.Head == found.Base && (found.BaseEtag != etag || (p.Write && found.Format != format)))) found = Renew(c, p.Key, p.Write ? format : found?.Format ?? format, etag);
                if (found.Format != format)
                {
                    if (!p.Write || !Follows(found.Format, format)) return Results.Ok(new { state = "version" });
                    // Offene Schritte einer älteren Oberfläche liest die neuere weiter. Mit neuer Sitzung kommt von der älteren nichts mehr dazu
                    found = found with { Format = format, Session = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(8)) };
                    UserDb.Exec(c, "UPDATE coedit SET session=$s, format=$m WHERE fileid=$f", ("$s", found.Session), ("$m", format), ("$f", p.Key));
                }
                row = found;
                session = row.Session;
                if (Since(c, p.Key, row.Base, p.Me.User.Id, long.MaxValue) is not { } s) throw new InvalidOperationException("coedit");
                steps = s;
                known = key == null ? null : UserDb.Query(c, "SELECT seq FROM coedit_steps WHERE fileid=$f AND user=$u AND key=$k", r => (long?)r.GetInt64(0),
                    ("$f", p.Key), ("$u", p.Me.User.Id), ("$k", key)).FirstOrDefault();
                if (row.BaseEtag != etag) copy = UserDb.Query(c, "SELECT copy FROM coedit WHERE fileid=$f", r => r.IsDBNull(0) ? null : (byte[])r[0], ("$f", p.Key)).First();
                w.Commit();
            }
            string? text;
            if (row.BaseEtag != etag) text = copy == null ? null : Unpack(copy);
            else
            {
                if (p.File.Size > MaxText) return TooLarge();
                if (Content(p, etag) is not { } data) continue;
                if (data.Length > MaxText) return TooLarge();
                text = Text(data);
            }
            return Results.Ok(new
            {
                state = row.BaseEtag == etag ? "ok" : "changed",
                id = p.Loc.Show(p.File).FileId, path = p.Loc.Show(p.File.Path), write = p.Write, session, @base = row.Base, head = row.Head, etag, text, steps = steps.Steps, known,
            });
        }
        return Results.Json(new { error = "Die Datei ändert sich gerade." }, statusCode: 409);
    }

    // ---------------- Schritte ----------------

    private static IResult Append(Place p, StepBody b)
    {
        p.Loc.Writable();
        if (b.Key is not { Length: > 0 and <= 64 } || b.Data is not { Length: > 0 } || b.Session == null) return Results.BadRequest(new { error = "steps" });
        if (Encoding.UTF8.GetByteCount(b.Data) > MaxStep) return TooLarge();
        var me = p.Me.User.Id;
        (byte[] Data, string Etag)? copy = null;
        while (true)
        {
            long seq;
            string? missing = null;
            using (var w = p.Db.BeginWrite())
            {
                var c = w.Conn;
                Ensure(c);
                var etag = EtagNow(c, p.Key) ?? throw new KeyNotFoundException();
                var row = Settled(c, p.Key, etag);
                if (row == null || row.Session != b.Session || row.BaseEtag != etag || b.Base > row.Head) return Changed();
                // Schon da: Die Antwort ging verloren, nichts doppelt ausführen
                var done = UserDb.Query(c, "SELECT seq FROM coedit_steps WHERE fileid=$f AND user=$u AND key=$k", r => r.GetInt64(0), ("$f", p.Key), ("$u", me), ("$k", b.Key));
                if (done.Count > 0) { w.Commit(); return Results.Ok(new { state = "ok", seq = done[0] }); }
                if (b.Base < row.Head)
                {
                    // Erst die Schritte der anderen, dann passt das Gerät seine an und sendet neu
                    var since = Since(c, p.Key, b.Base, me);
                    w.Commit();
                    return since is { } s ? Results.Ok(new { state = "behind", steps = s.Steps }) : Changed();
                }
                var open = UserDb.Query(c, "SELECT COUNT(*), COALESCE(SUM(size),0) FROM coedit_steps WHERE fileid=$f AND seq>$b", r => (N: r.GetInt64(0), Size: r.GetInt64(1)), ("$f", p.Key), ("$b", row.Base))[0];
                if (open.N >= MaxOpenSteps || open.Size + b.Data.Length > MaxOpenBytes) { w.Commit(); return Results.Ok(new { state = "full" }); }
                // Ab dem ersten offenen Schritt liegt der Inhalt, auf dem er aufbaut, hier mit: Ändert jemand die Datei von außen, geht nichts verloren
                if (UserDb.Query(c, "SELECT copy IS NULL FROM coedit WHERE fileid=$f", r => r.GetBoolean(0), ("$f", p.Key))[0])
                {
                    if (copy?.Etag != etag) missing = etag;
                    else UserDb.Exec(c, "UPDATE coedit SET copy=$c WHERE fileid=$f", ("$c", copy.Value.Data), ("$f", p.Key));
                }
                seq = row.Head + 1;
                if (missing == null)
                {
                    UserDb.Exec(c, "INSERT INTO coedit_steps(fileid,seq,user,key,data,size,at) VALUES($f,$s,$u,$k,$d,$z,$t)", ("$f", p.Key), ("$s", seq), ("$u", me), ("$k", b.Key),
                        ("$d", b.Data), ("$z", b.Data.Length), ("$t", DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
                    UserDb.Exec(c, "UPDATE coedit SET head=$s WHERE fileid=$f", ("$s", seq), ("$f", p.Key));
                }
                w.Commit();
            }
            if (missing != null)
            {
                // Außerhalb der Schreibsperre lesen und packen, dann noch einmal prüfen
                if (Content(p, missing) is not { } data) return Changed();
                if (data.Length > MaxText) return TooLarge();
                copy = (Pack(data), missing);
                continue;
            }
            RoomOf(p).Wake();
            return Results.Ok(new { state = "ok", seq });
        }
    }

    // ---------------- Warten ----------------

    private static async Task<IResult> WaitAsync(HttpContext http, long id, string? session, long since, string? tag, string? client, int? timeout)
    {
        var until = DateTime.UtcNow.AddSeconds(Math.Clamp(timeout ?? 25, 0, 25));
        if (client is { Length: 0 or > 32 }) client = null;
        // Nur zu Beginn als anwesend melden: Hat sich das Fenster inzwischen abgemeldet (verborgen, geschlossen), trägt dieses Warten es nicht wieder ein
        var entered = false;
        while (true)
        {
            // Freigaben gelten je Anfrage als gemerkt: hier bei jedem Durchgang neu, entzogene Rechte wirken sofort
            http.Items.Remove(typeof(FileMount));
            var p = At(http, id);
            var room = RoomOf(p);
            if (client != null && !entered) { room.Enter(p.Me.User.Id, p.Me.User.DisplayName, client, null, keep: true); entered = true; }
            var wake = room.Signal();
            // [feature:dmdoc]
            if (Reads(p))
            {
                if (session != ReadSession(p, p.File.Etag)) return Changed();
                var at = p.Loc.Show(p.File.Path);
                var seen = $"{room.Version}.{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(at)))[..8]}";
                if (seen != tag || DateTime.UtcNow >= until)
                    return Results.Ok(new { state = "ok", steps = Array.Empty<object>(), head = 0L, @base = 0L, write = false, path = at, people = room.People(p.Me.User.Id, sel: false), tag = seen });
                await Task.WhenAny(wake, Task.Delay(Check, http.RequestAborted));
                http.RequestAborted.ThrowIfCancellationRequested();
                continue;
            }
            // [/feature:dmdoc]
            Row? row;
            (List<object> Steps, long Last)? steps;
            using (var c = p.Db.Open())
            {
                var etag = EtagNow(c, p.Key) ?? throw new KeyNotFoundException();
                row = Has(c) ? Load(c, p.Key) : null;
                if (row == null || row.Session != session || since > row.Head || (etag != row.BaseEtag && etag != row.NextEtag)) return Changed();
                steps = Since(c, p.Key, since, p.Me.User.Id);
            }
            if (steps is not { } s) return Changed();
            var path = p.Loc.Show(p.File.Path);
            var now = $"{row.Base}.{room.Version}.{(p.Write ? 1 : 0)}.{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(path)))[..8]}";
            if (s.Steps.Count > 0 || now != tag || DateTime.UtcNow >= until)
                return Results.Ok(new { state = "ok", steps = s.Steps, head = row.Head, @base = row.Base, write = p.Write, path, people = room.People(p.Me.User.Id), tag = now });
            await Task.WhenAny(wake, Task.Delay(Check, http.RequestAborted));
            http.RequestAborted.ThrowIfCancellationRequested();
        }
    }

    private static bool Has(SqliteConnection c) => UserDb.Query(c, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='coedit_steps'", r => 1).Count > 0;

    // ---------------- Datei schreiben ----------------

    /// <summary>Für Tests: Abbruch, nachdem die Datei geschrieben und bevor der Stand eingetragen ist.</summary>
    internal static Action? AfterWrite;

    private static IResult Save(Place p, SaveBody b)
    {
        p.Loc.Writable();
        if (b.Text is not { Length: > 0 } || b.Session == null) return Results.BadRequest(new { error = "text" });
        var data = Encoding.UTF8.GetBytes(b.Text);
        if (data.Length > MaxText) return TooLarge();
        // Nacheinander je Datei: Vormerkung und Schreiben gehören zusammen
        lock (RoomOf(p).Saving)
        {
            string etag;
            string[] users;
            var packed = Pack(data);
            using (var w = p.Db.BeginWrite())
            {
                var c = w.Conn;
                Ensure(c);
                etag = EtagNow(c, p.Key) ?? throw new KeyNotFoundException();
                var row = Settled(c, p.Key, etag);
                if (row == null || row.Session != b.Session || row.BaseEtag != etag || b.Seq > row.Head) return Changed();
                // Ein anderes Gerät hat diesen oder einen neueren Stand schon geschrieben
                if (b.Seq <= row.Base) { if (b.Explicit) AutoSaves.Closed(c, p.Key); w.Commit(); return Results.Ok(new { state = "ok", @base = row.Base, etag }); }
                users = UserDb.Query(c, "SELECT DISTINCT user FROM coedit_steps WHERE fileid=$f AND seq>$b AND seq<=$s", r => r.GetString(0), ("$f", p.Key), ("$b", row.Base), ("$s", b.Seq)).ToArray();
                UserDb.Exec(c, "UPDATE coedit SET next=$n, next_etag=$e, next_copy=$c WHERE fileid=$f", ("$n", b.Seq), ("$e", FileStore.EtagOf(data)), ("$c", packed), ("$f", p.Key));
                w.Commit();
            }
            string now;
            var path = FileStore.ById(p.Db, p.Key)?.Path ?? throw new KeyNotFoundException();
            DocPublic.Keep(p.Db, path, data, b.Public); // [feature:dmdoc]
            try { now = AutoSaves.Put(p.Db, path, data, new EditorSave(RoomOf(p).Sitting, users, b.Explicit), etag).Etag; }
            catch (Pim.PreconditionFailedException) { return Changed(); }
            AfterWrite?.Invoke();
            using (var w = p.Db.BeginWrite())
            {
                Settled(w.Conn, p.Key, now);
                w.Commit();
            }
            RoomOf(p).Wake();
            return Results.Ok(new { state = "ok", @base = b.Seq, etag = now });
        }
    }

    private static IResult Resolve(Place p, ResolveBody b)
    {
        p.Loc.Writable();
        if (b.Session == null || b.Etag == null || b.Keep is not ("file" or "shared") || (b.Keep == "shared" && b.Text is not { Length: > 0 })) return Results.BadRequest(new { error = "keep" });
        var data = b.Keep == "shared" ? Encoding.UTF8.GetBytes(b.Text!) : null;
        if (data?.Length > MaxText) return TooLarge();
        lock (RoomOf(p).Saving)
        {
            string format;
            using (var w = p.Db.BeginWrite())
            {
                Ensure(w.Conn);
                // Entschieden hat der Benutzer über genau diese Datei und diese Sitzung; ist eins davon inzwischen anders, muss er neu entscheiden
                var etag = EtagNow(w.Conn, p.Key) ?? throw new KeyNotFoundException();
                var row = Settled(w.Conn, p.Key, etag);
                if (row == null || row.Session != b.Session || etag != b.Etag) return Changed();
                // Die Datei ist unverändert: Es gibt nichts zu entscheiden, offene Schritte bleiben
                if (row.BaseEtag == etag && row.Head > row.Base) return Changed();
                format = row.Format;
                if (data == null) Renew(w.Conn, p.Key, format, etag);
                w.Commit();
            }
            if (data != null)
            {
                // Der bisherige Inhalt der Datei bleibt als frühere Version
                var path = FileStore.ById(p.Db, p.Key)?.Path ?? throw new KeyNotFoundException();
                string now;
                DocPublic.Keep(p.Db, path, data, b.Public); // [feature:dmdoc]
                try { now = AutoSaves.Put(p.Db, path, data, new EditorSave(RoomOf(p).Sitting, [p.Me.User.Id], true), b.Etag).Etag; }
                catch (Pim.PreconditionFailedException) { return Changed(); }
                using var w = p.Db.BeginWrite();
                if (EtagNow(w.Conn, p.Key) != now) return Changed();
                Renew(w.Conn, p.Key, format, now);
                w.Commit();
            }
        }
        RoomOf(p).Wake();
        return Results.Ok(new { state = "ok" });
    }

    // ---------------- Anwesenheit und Weckruf (nur im Arbeitsspeicher) ----------------

    private static readonly ConcurrentDictionary<(string, long), Room> Rooms = new();
    private static Room RoomOf(Place p)
    {
        // Leere Räume gelegentlich entfernen. Wer noch einen alten in der Hand hat, merkt neue Schritte nach zwei Sekunden selbst
        if (Rooms.Count > 500) foreach (var (k, r) in Rooms) if (r.Idle) Rooms.TryRemove(new(k, r));
        return Rooms.GetOrAdd((p.Loc.Space.User.Id, p.Key), _ => new Room());
    }

    private sealed class Room
    {
        private sealed class Person { public required string User, Client, Name; public string? Sel; public int Color; public DateTime Seen; }
        public readonly object Saving = new();
        private readonly List<Person> _people = [];
        private TaskCompletionSource _signal = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private DateTime _used = DateTime.UtcNow;
        private long _version = DateTime.UtcNow.Ticks;
        private string _sitting = Guid.NewGuid().ToString("N");

        /// <summary>Kennung dieser Bearbeitung, für das Bündeln der Versionen. Nach einem Neustart des Servers beginnt eine neue.</summary>
        public string Sitting { get { lock (_people) return _sitting; } }
        /// <summary>Jemand öffnet die Datei: neue Bearbeitung, außer ein anderer Benutzer ist gerade dabei.</summary>
        public void Begin(string user)
        {
            lock (_people)
            {
                Expire();
                if (_people.All(x => x.User == user)) _sitting = Guid.NewGuid().ToString("N");
                _used = DateTime.UtcNow;
            }
        }

        public long Version { get { lock (_people) { Expire(); return _version; } } }
        public bool Idle { get { lock (_people) { Expire(); return _people.Count == 0 && _used < DateTime.UtcNow - Absent; } } }
        public Task Signal() { lock (_people) { _used = DateTime.UtcNow; return _signal.Task; } }
        public void Wake()
        {
            TaskCompletionSource s;
            lock (_people) { s = _signal; _signal = new(TaskCreationOptions.RunContinuationsAsynchronously); }
            s.TrySetResult();
        }

        private void Expire() { if (_people.RemoveAll(x => x.Seen < DateTime.UtcNow - Absent) > 0) _version++; }

        /// <param name="keep">Nur anwesend, die Auswahl bleibt</param>
        public void Enter(string user, string name, string client, string? sel, bool keep = false)
        {
            lock (_people)
            {
                Expire();
                // Eine Kennung gehört dem Benutzer, der sie mitbringt: Ein anderer kann sie nicht überschreiben
                var x = _people.FirstOrDefault(x => x.User == user && x.Client == client);
                if (x == null)
                {
                    if (_people.Count >= MaxPeople || _people.Count(x => x.User == user) >= MaxPerUser) return;
                    var color = 0;
                    while (_people.Any(x => x.Color == color)) color++;
                    _people.Add(x = new Person { User = user, Client = client, Name = name, Color = color });
                }
                else if (keep || x.Sel == sel) { x.Seen = DateTime.UtcNow; return; }
                x.Seen = DateTime.UtcNow;
                x.Sel = sel;
                _version++;
            }
            Wake();
        }

        public void Leave(string user, string client)
        {
            lock (_people) { if (_people.RemoveAll(x => x.User == user && x.Client == client) == 0) return; _version++; }
            Wake();
        }

        /// <param name="sel">false: nur die Anwesenheit, ohne die Auswahl</param>
        public List<object> People(string me, bool sel = true)
        {
            lock (_people) return _people.Select(x => (object)new { client = x.Client, name = x.Name, color = x.Color, sel = sel ? x.Sel : null, me = x.User == me }).ToList();
        }
    }
}
// [/feature:dmtable]
