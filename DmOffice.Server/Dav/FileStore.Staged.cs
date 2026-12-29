using DmOffice.Core;

namespace DmOffice.Dav;

public static partial class FileStore
{
    /// <summary>
    /// Ordner oder Datei für einen neuen Ort, erst ganz geschrieben und dann in einem Schritt eingetragen: Bis <see cref="Place"/> liegen nur die
    /// Inhalte im BlobStore, in der Ablage erscheint nichts. Bricht das Schreiben ab, ist am Ziel nichts entstanden und nichts zurückzunehmen; was
    /// andere dort inzwischen angelegt haben, bleibt. Nach einem Absturz räumt <see cref="SweepBlobs"/> die Inhalte weg.
    /// </summary>
    internal sealed class Staged(UserDb db, string path) : IDisposable
    {
        private sealed record Item(string Path, BlobInfo? Blob, string? Mime, DateTime Modified);
        private readonly List<Item> _items = [];
        private long _bytes;
        private bool _placed;

        /// <summary>Was entsteht: Ort unter dem Ziel, Ordner oder Datei, ETag des Inhalts.</summary>
        public IEnumerable<(string Rel, bool IsDir, string? Etag)> Items => _items.Select(i => (i.Path[path.Length..], i.Blob == null, i.Blob == null ? null : Etag(i.Blob.Sha256)));

        private string Target(string rel)
        {
            var target = path + rel;
            GuardNewName(target);
            return target;
        }

        public void AddDir(string rel) => _items.Add(new(Target(rel), null, null, default));

        public async Task AddFileAsync(string rel, Stream data, string? mime, DateTime modified, CancellationToken ct)
        {
            var target = Target(rel);
            GuardCoreFile(target);
            GuardVaultInternal(db, target, false);
            GuardFixed(db, target, false);
            var blob = await db.Blobs.WriteAsync(data, Math.Max(0, Room(db, 0) - _bytes), () => TooLarge(db, 0), ct);
            _items.Add(new(target, blob, mime is null or "" or "application/octet-stream" ? DavServer.Mime(target) : mime, modified));
            _bytes += blob.Size;
            VirusScan.CheckBlob(db, blob, target);
        }

        /// <summary>
        /// Alles in einer Transaktion eintragen. Ohne <paramref name="overwrite"/> darf es am Ziel nichts geben (<see cref="Pim.PreconditionFailedException"/>),
        /// auch nichts, was erst während des Schreibens entstanden ist; sonst kommt das Vorhandene in den Papierkorb. Gibt zurück, ob das Ziel neu ist.
        /// </summary>
        public bool Place(bool overwrite)
        {
            GuardPlacing(db, () => _items.Where(i => i.Blob != null).Select(i => NewAt(i.Path, i.Mime, i.Modified)));
            // Mit Inhaltsort liegen die ersetzten Dateien im Ordner, nicht in der Datenbank
            bool exists;
            using (var w = db.BeginWrite())
            {
                var conn = w.Conn;
                GuardVaultInternal(db, path, true);
                var parent = Parent(path)!;
                if (UserDb.Query(conn, "SELECT is_dir FROM files WHERE path=$p", r => r.GetInt64(0), ("$p", parent)).FirstOrDefault(-1) != 1)
                    throw new DavConflictException("Zielordner fehlt.");
                exists = Exists(conn, path);
                if (exists && !overwrite) throw new Pim.PreconditionFailedException();
                long replaced = 0;
                if (exists)
                {
                    GuardSystem(path, "ersetzen");
                    GuardFixed(db, path, true);
                    var root = ProtectedRoot(db);
                    replaced = UserDb.Query(conn, "SELECT COALESCE(SUM(size),0) FROM files WHERE path=$p OR path GLOB $l", r => r.GetInt64(0),
                        ("$p", path), ("$l", Glob(path) + "/*")).First();
                    if (!InRoot(path, root) && !InRoot(path, SystemVault)) ToTrash(conn, path, root);
                    UserDb.Exec(conn, "DELETE FROM files WHERE path=$p OR path GLOB $l", ("$p", path), ("$l", Glob(path) + "/*"));
                }
                CheckQuota(db, conn, _bytes - replaced);
                foreach (var i in _items)
                {
                    if (i.Blob == null) { InsertDir(conn, i.Path, Parent(i.Path)!); continue; }
                    UserDb.Exec(conn, "INSERT INTO files(path,parent,is_dir,data,blob,size,etag,mime,created,modified,sha256) VALUES($p,$par,0,NULL,$b,$s,$e,$m,$c,$n,$h)",
                        ("$p", i.Path), ("$par", Parent(i.Path)), ("$b", i.Blob.Id), ("$s", i.Blob.Size), ("$e", Etag(i.Blob.Sha256)), ("$m", i.Mime),
                        ("$c", Now()), ("$n", i.Modified.ToUniversalTime().ToString("o")), ("$h", Hex(i.Blob.Sha256)));
                }
                Touch(conn, parent);
                MakeRoom(db, conn);
                w.Commit();
                _placed = true;
            }
            CollectBlobs(db);
            foreach (var i in _items)
            {
                if (i.Blob != null) FolderWatch.Saved(db, i.Path);
            }
            return !exists;
        }

        public void Dispose()
        {
            if (_placed) return;
            foreach (var i in _items)
                if (i.Blob?.Id is { } id) db.Blobs.Delete(id);
            _items.Clear();
        }
    }
}
