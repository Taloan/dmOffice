using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Core.Cryptomator;
using DmOffice.Dav;
using Microsoft.Data.Sqlite;

namespace DmOffice
{
    /// <summary>
    /// Ist ein Tresor im Cryptomator-Format leer (Schalter tresorempty)? Gesperrt lässt sich das nicht mehr feststellen: Tagebücher und Dokumente
    /// stehen nur in seiner verschlüsselten Datenbank. Darum hält der Server es fest, sobald die Datenbank zurückgeschrieben ist, spätestens beim Schließen.
    /// <para>Der Vermerk nennt genau die verschlüsselten Einträge unter dmVAULT samt ETag, an denen „leer“ festgestellt wurde, geprüft an der Datenbank,
    /// wie sie dort liegt. Jedes Zurückschreiben und jede Änderung von außen ergibt andere Einträge oder einen anderen ETag; der Vermerk passt dann
    /// nicht mehr und gilt nicht. Was daneben noch zählt (Arbeitskopie, Eingang, Einstellungen), prüft erst, wer ihn auswertet.</para>
    /// </summary>
    public static class TresorEmpty
    {
        internal const string Key = "tresor.empty";
        /// <summary>Statt der Einträge: beim letzten Zurückschreiben stand etwas darin.</summary>
        internal const string Used = "no";

        private const string RestoredKey = "tresor.restored";
        /// <summary>So lange lässt sich eine Datenbank nach dem Zurückholen noch einmal aus einem neueren Stand ersetzen (DbRescue).</summary>
        private static string Until => (DateTime.UtcNow + DbRescue.RepairHold).ToString("o");

        /// <summary>
        /// Die Benutzerdatenbank kommt aus einem früheren Stand oder ist unvollständig: Der Vermerk ist dann so alt wie die Einträge, zu denen er passt,
        /// und neuere Inhalte des Tresors können noch da sein. Dafür braucht es seine Schlüssel.
        /// </summary>
        internal static void Restored(SqliteConnection conn)
        {
            UserDb.Exec(conn, "DELETE FROM kv WHERE key = $k", ("$k", Key));
            UserDb.Exec(conn, "INSERT INTO kv(key,value) VALUES($k,$v) ON CONFLICT(key) DO UPDATE SET value=$v", ("$k", RestoredKey), ("$v", Until));
        }

        internal static void Restored(UserDb udb) { udb.Set(Key, null); udb.Set(RestoredKey, Until); }

        /// <summary>Können zu diesem Konto neuere Inhalte gehören, als die Datenbank kennt? Solange gilt kein Tresor als leer.</summary>
        internal static bool Unsettled(UserDb udb) =>
            FileStore.BlobsHeld(udb)
            || DateTime.TryParse(udb.Get(RestoredKey), null, System.Globalization.DateTimeStyles.RoundtripKind, out var until) && until > DateTime.UtcNow
            // Wiederhergestellt, der Storage Extender ist noch nicht durchgesehen
            || Tresor.Paths is { } p && File.Exists(Path.Combine(p.Root, S3Mirror.KnownFolder, udb.UserId + ".json"));

        /// <summary>
        /// Nach dem Zurückschreiben: festhalten, ob der Tresor leer ist. Fehler stören das Schließen nicht; ein früherer Vermerk bleibt
        /// dann stehen, denn er gilt ohnehin nur für die Einträge, die er nennt.
        /// </summary>
        internal static void Note(string userId, TresorDb db, byte[] key)
        {
            if (!Features.On(Features.TresorEmpty) || Tresor.UserDbOf is not { } dbOf || db.Files.Storage is not CryptomatorTresorStorage storage) return;
            try
            {
                var udb = dbOf(userId);
                // Erst das Günstige: Ein benutzter Tresor verrät sich an seinen Einträgen oder Tabellen
                var known = OwnEntries(udb, storage.Vault);
                if (known != null) using (var conn = db.OpenAnyway()) if (!EmptyDb(conn)) known = null;
                var note = known == null ? Used : JsonSerializer.Serialize(known);
                if (udb.Get(Key) == note) return;
                if (known != null && !EmptyStored(userId, storage.Vault, key)) return;
                // Während der Prüfung geändert: Dann gilt sie nicht
                if (known != null && !Same(known, udb)) return;
                udb.Set(Key, note);
            }
            catch (Exception e) when (e is not OutOfMemoryException) { /* unbekannt: wie ohne Vermerk */ }
        }

        /// <summary>Vermerkte Einträge, wenn dmVAULT noch genau diese enthält; sonst null.</summary>
        internal static Dictionary<string, string?>? Noted(UserDb udb)
        {
            if (udb.Get(Key) is not { Length: > 0 } note || note == Used) return null;
            var known = JsonSerializer.Deserialize<Dictionary<string, string?>>(note);
            return known is { Count: > 0 } && Same(known, udb) ? known : null;
        }

        private static bool Same(Dictionary<string, string?> known, UserDb udb)
        {
            if (FileStore.Get(udb, FileStore.SystemVault) is not { IsDir: true } || !known.TryGetValue(FileStore.SystemVault, out var root) || root != null) return false;
            var now = FileStore.Descendants(udb, FileStore.SystemVault, known.Count);
            return now.Count == known.Count - 1 && now.All(e => known.TryGetValue(e.Path, out var etag) && etag == (e.IsDir ? null : e.Etag));
        }

        /// <summary>Die Datenbank, wie sie im Cryptomator-Tresor liegt - nicht die Arbeitskopie, die sich inzwischen geändert haben könnte.</summary>
        private static bool EmptyStored(string userId, CryptomatorVault vault, byte[] key)
        {
            if (vault.DirIdOf("/" + TresorFileStore.Internal) == null || vault.CipherFileOf(Tresor.DbInVault) == null) return false;
            var copy = Path.Combine(Tresor.WorkDir(userId), "tresor.db.check");
            try
            {
                using (var from = vault.OpenRead(Tresor.DbInVault))
                using (var to = File.Create(copy)) from.CopyTo(to);
                var dbKey = HKDF.DeriveKey(HashAlgorithmName.SHA256, key, 32, [], Encoding.ASCII.GetBytes("tresor-db"));
                using var conn = new SqliteConnection(new SqliteConnectionStringBuilder(UserDb.ConnectionStringOf(copy, dbKey)) { Pooling = false }.ToString());
                conn.Open();
                return EmptyDb(conn);
            }
            finally { foreach (var side in new[] { "", "-wal", "-shm", "-journal" }) if (File.Exists(copy + side)) File.Delete(copy + side); }
        }

        // ---------------- Datenbank ----------------

        internal static string Quote(string name) => "\"" + name.Replace("\"", "\"\"") + "\"";

        /// <summary>Reine Zähler ohne Inhalt: Stand der Gesichter, Schemastand der Plugins. Was dahinter liegt, steht in eigenen Tabellen; ein Tresor
        /// aus 2.0 hat sie auch dann, wenn diese Version sie nicht mehr anlegt.</summary>
        private static readonly string[] Counters = ["faces_ver", "plugin_schema"];

        /// <summary>
        /// Keine Tabelle enthält mehr als eine eben angelegte Tresor-Datenbank, auch keine unbekannte (Plugins, spätere Versionen).
        /// Hilfstabellen der Volltextsuche zählen nicht selbst, sondern die Suchtabelle.
        /// </summary>
        internal static bool EmptyDb(SqliteConnection conn)
        {
            var filled = Filled(conn);
            filled.ExceptWith(Counters);
            // Einziger Schlüssel ohne eigenen Inhalt: zuletzt beschriebenes Tagebuch. Gibt es eins, steht es in seiner Tabelle
            if (filled.Remove("kv") && UserDb.Query(conn, "SELECT 1 FROM kv WHERE key <> 'journal.last' LIMIT 1", r => 0).Count > 0) return false;
            if (filled.Count == 0) return true;
            var start = StartRows(conn);
            // Erst nur zählen: Inhalte liest der Vergleich höchstens so viele, wie es Startwerte gibt
            foreach (var t in filled)
                if (!start.TryGetValue(t, out var rows) || UserDb.Query(conn, $"SELECT 1 FROM {Quote(t)} LIMIT {rows.Count + 1}", r => 0).Count > rows.Count) return false;
            return filled.All(t => start[t].SequenceEqual(Rows(conn, t), StringComparer.Ordinal));
        }

        /// <summary>Tabellen mit mindestens einer Zeile.</summary>
        private static HashSet<string> Filled(SqliteConnection conn) =>
            UserDb.Query(conn, "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'", r => r.GetString(0))
                .Where(t => UserDb.Query(conn, $"SELECT 1 FROM {Quote(t)} LIMIT 1", r => 0).Count > 0).ToHashSet(StringComparer.Ordinal);

        private static List<string> Rows(SqliteConnection conn, string table) =>
            UserDb.Query(conn, $"SELECT * FROM {Quote(table)}", r => string.Join('\n', Enumerable.Range(0, r.FieldCount)
                    .Select(i => r.GetName(i) + "=" + (r.IsDBNull(i) ? "" : r.GetValue(i) is byte[] b ? "x" + Convert.ToHexString(b) : Convert.ToString(r.GetValue(i), System.Globalization.CultureInfo.InvariantCulture)))
                    .Order(StringComparer.Ordinal)))
                .Order(StringComparer.Ordinal).ToList();

        /// <summary>Startwerte je Stand der Plugins: Ein neuer Schemaschritt kann eigene mitbringen.</summary>
        private static readonly ConcurrentDictionary<string, Dictionary<string, List<string>>> Starts = new();

        /// <summary>Zeilen, die schon das Anlegen einer Tresor-Datenbank schreibt: an einer eigenen, leeren ermittelt.</summary>
        private static Dictionary<string, List<string>> StartRows(SqliteConnection mine)
        {
            var plugins = UserDb.Query(mine, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'plugin_schema'", r => 0).Count > 0
                ? string.Join('\n', Rows(mine, "plugin_schema")) : "";
            return Starts.GetOrAdd(plugins, _ =>
            {
                var dir = Directory.CreateTempSubdirectory("dmtresor");
                try
                {
                    using var db = new TresorDb(Path.Combine(dir.FullName, "start.db"), RandomNumberGenerator.GetBytes(32), Path.Combine(dir.FullName, "blobs"));
                    using var conn = db.Open();
                    return Filled(conn).ToDictionary(t => t, t => Rows(conn, t));
                }
                finally { try { dir.Delete(recursive: true); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
            });
        }

        /// <summary>
        /// Alles unter dmVAULT, wenn es nur die Grundausstattung und die eigene Ablage /.dmoffice ist; sonst null. Verglichen werden die verschlüsselten
        /// Einträge selbst: So fällt auch auf, was über WebDAV oder Cryptomator kam und noch nicht im Verzeichnis des Tresors steht, was sich nicht
        /// entschlüsseln lässt und was ein beiseitegelegter Tresor enthält.
        /// </summary>
        internal static Dictionary<string, string?>? OwnEntries(UserDb udb, CryptomatorVault vault)
        {
            const string root = FileStoreVaultFiles.DefaultRoot;
            HashSet<string> files = [root + "/" + VaultConfig.FileName, root + "/" + MasterkeyFile.FileName], dirs = [root, root + "/" + VaultNames.DataDir];
            void Dir(string rel) { for (var p = root + "/" + rel; p.Length > root.Length; p = p[..p.LastIndexOf('/')]) dirs.Add(p); }
            void Content(string id) { var d = VaultNames.DirPath(vault.Key, id); Dir(d); files.Add(root + "/" + d + "/" + VaultNames.DirIdBackup); }
            Content(VaultNames.RootDirId);
            const string own = "/" + TresorFileStore.Internal;
            if (vault.DirIdOf(own) is { } id)
            {
                var node = vault.NodeFor(own);
                Dir(node);
                files.Add(root + "/" + node + "/" + VaultNames.DirFile);
                Content(id);
                files.Add(root + "/" + vault.NodeFor(Tresor.DbInVault));
            }
            var all = new Dictionary<string, string?>(StringComparer.Ordinal);
            if (FileStore.Get(udb, FileStore.SystemVault) is not { IsDir: true }) return null;
            all[FileStore.SystemVault] = null;
            // Ein Eintrag mehr als die Grundausstattung genügt: Ein großer Tresor wird nicht ganz gelesen
            foreach (var e in FileStore.Descendants(udb, FileStore.SystemVault, files.Count + dirs.Count + 1))
            {
                if (!(e.IsDir ? dirs : files).Contains(e.Path)) return null;
                all[e.Path] = e.IsDir ? null : e.Etag;
            }
            return all;
        }

        /// <summary>
        /// Mehr als die Grundausstattung, ohne Schlüssel erkannt: Namen und Lage der Einträge sagen nichts, ihre Zahl und Art schon. Ein leerer Tresor
        /// hat zwei Ordner mit Inhalt (Wurzel und /.dmoffice), darin einen Unterordner und eine Datei, die Datenbank.
        /// </summary>
        internal static bool MoreThanOwn(UserDb udb)
        {
            const int own = 13;
            const string root = FileStoreVaultFiles.DefaultRoot, data = root + "/" + VaultNames.DataDir;
            var all = FileStore.Descendants(udb, FileStore.SystemVault, own + 1);
            if (all.Count > own) return true;
            int areas = 0, contents = 0, folders = 0, files = 0;
            // Was dmOffice für sich selbst angelegt hat, soweit schon vermerkt
            var mine = FileStore.VaultInternal(udb);
            foreach (var e in all)
            {
                if (e.IsDir ? e.Path is root or data : e.Path is root + "/" + VaultConfig.FileName or root + "/" + MasterkeyFile.FileName) continue;
                if (!e.Path.StartsWith(data + "/", StringComparison.Ordinal)) return true;
                var parts = e.Path[(data.Length + 1)..].Split('/');
                var node = parts.Length == 3 && parts[2] != VaultNames.DirIdBackup;
                if (node && (!parts[2].EndsWith(".c9r", StringComparison.Ordinal) || mine.Length > 0 && !mine.Contains(e.Path))) return true;
                switch (parts.Length, e.IsDir)
                {
                    case (1, true): areas++; break;
                    case (2, true): contents++; break;
                    case (3, true): folders++; break;
                    case (3, false): if (node) files++; break;
                    case (4, false) when parts[3] == VaultNames.DirFile: break;
                    default: return true;
                }
            }
            return areas > 2 || contents > 2 || folders > 1 || files > 1;
        }
    }
}
