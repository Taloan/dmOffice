using System.Security.Cryptography;
using System.Text;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Office;
using Microsoft.Extensions.Logging.Abstractions;

namespace DmOffice.Tests;

/// <summary>Bedingtes Eintragen eines schon geschriebenen Blobs (ONLYOFFICE-Ergebnis): der erwartete Stand gilt beim Schreiben.</summary>
public class FileStoreIfMatchTests
{
    private static UserDb NewDb() =>
        new(Path.Combine(Directory.CreateTempSubdirectory("dmifmatch").FullName, "u.db"), RandomNumberGenerator.GetBytes(32), "ifm-" + Guid.NewGuid().ToString("N"));

    private static byte[] B(string s) => Encoding.UTF8.GetBytes(s);

    [Fact]
    public void PutBlob_mit_passendem_Stand_schreibt()
    {
        var db = NewDb();
        FileStore.EnsureDir(db, "a");
        var (etag, _) = FileStore.Put(db, "a/plan.docx", B("eins"), null);
        var (now, created) = FileStore.PutBlob(db, "a/plan.docx", db.Blobs.Write(B("zwei")), null, ifMatch: etag);
        Assert.False(created);
        Assert.NotEqual(etag, now);
        Assert.Equal(B("zwei"), FileStore.Data(db, "a/plan.docx"));
    }

    [Fact]
    public void PutBlob_mit_anderem_Stand_laesst_Datei_und_Blob_stehen()
    {
        var db = NewDb();
        FileStore.EnsureDir(db, "a");
        var (read, _) = FileStore.Put(db, "a/plan.docx", B("eins"), null);
        // Inzwischen anderswo geändert
        FileStore.Put(db, "a/plan.docx", B("von woanders"), null);
        var blob = db.Blobs.Write(B("aus dem Editor"));
        Assert.Throws<DmOffice.Pim.PreconditionFailedException>(() => FileStore.PutBlob(db, "a/plan.docx", blob, null, ifMatch: read));
        Assert.Equal(B("von woanders"), FileStore.Data(db, "a/plan.docx"));
        // Der Blob bleibt für die Konfliktkopie erhalten
        var copy = OnlyOffice.SaveConflictCopy(db, "a/plan.docx", blob, null, NullLogger.Instance);
        Assert.Equal("a/plan (Konflikt).docx", copy);
        Assert.Equal(B("aus dem Editor"), FileStore.Data(db, copy));
        Assert.Equal(B("von woanders"), FileStore.Data(db, "a/plan.docx"));
    }

    [Fact]
    public void PutBlob_ohne_Bedingung_wie_bisher()
    {
        var db = NewDb();
        FileStore.EnsureDir(db, "a");
        FileStore.Put(db, "a/x.txt", B("eins"), null);
        FileStore.PutBlob(db, "a/x.txt", db.Blobs.Write(B("zwei")), null);
        Assert.Equal(B("zwei"), FileStore.Data(db, "a/x.txt"));
    }
}
