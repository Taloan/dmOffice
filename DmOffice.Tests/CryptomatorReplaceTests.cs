using DmOffice.Core.Cryptomator;

namespace DmOffice.Tests;

/// <summary>
/// Schreiben und Ersetzen im Cryptomator-Tresor, wenn der Speicher zwischendurch versagt: Das Alte bleibt, bis das Neue
/// lesbar an seinem Platz liegt, und Angefangenes bleibt nicht zurück.
/// </summary>
public class CryptomatorReplaceTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "cm-rep-" + Guid.NewGuid().ToString("N"));
    private readonly Masterkey _key = Masterkey.Generate();
    private readonly FaultyFiles _files;
    private readonly CryptomatorVault _vault;

    public CryptomatorReplaceTests()
    {
        _files = new FaultyFiles(new DiskVaultFiles(_dir));
        _vault = CryptomatorVault.Create(_files, _key, "pw", 1024, ownsKey: false);
    }

    public void Dispose()
    {
        _key.Dispose();
        if (Directory.Exists(_dir)) Directory.Delete(_dir, recursive: true);
    }

    /// <summary>Ordner auf der Platte, dessen n-ter Aufruf einer Art scheitert.</summary>
    private sealed class FaultyFiles(IVaultFiles inner) : IVaultFiles
    {
        public int FailMove, FailDelete, FailWrite;
        /// <summary>Der n-te Aufruf wird ausgeführt, meldet aber einen Fehler (die Antwort ging verloren).</summary>
        public int LostMove;
        /// <summary>Ab dem n-ten Umbenennen geht keines mehr.</summary>
        public int NoMoveFrom;
        private int _moves;
        private static void Count(ref int left) { if (left > 0 && --left == 0) throw new IOException("weg"); }
        public bool FileExists(string rel) => inner.FileExists(rel);
        public bool DirExists(string rel) => inner.DirExists(rel);
        public byte[] ReadAll(string rel) => inner.ReadAll(rel);
        public Stream OpenRead(string rel) => inner.OpenRead(rel);
        public async Task WriteAsync(string rel, Stream data, CancellationToken ct = default)
        {
            Count(ref FailWrite);
            await inner.WriteAsync(rel, data, ct);
        }
        public void CreateDir(string rel) => inner.CreateDir(rel);
        public List<(string Name, bool IsDir, long Size, DateTime Modified)> List(string rel) => inner.List(rel);
        public void Delete(string rel) { Count(ref FailDelete); inner.Delete(rel); }
        public void Move(string from, string to)
        {
            if (NoMoveFrom > 0 && ++_moves >= NoMoveFrom) throw new IOException("weg");
            Count(ref FailMove);
            inner.Move(from, to);
            Count(ref LostMove);
        }
    }

    private static MemoryStream Text(string s) => new(System.Text.Encoding.UTF8.GetBytes(s));
    private string Read(string path) { using var r = new StreamReader(_vault.OpenRead(path)); return r.ReadToEnd(); }
    private List<string> Names(string path = "") => _vault.List(path).Select(e => e.Name).Order(StringComparer.Ordinal).ToList();
    private int Stored() => Directory.EnumerateFileSystemEntries(_dir, "*", SearchOption.AllDirectories).Count();

    private async Task Folders()
    {
        _vault.CreateDirectory("/Akten");
        await _vault.WriteAsync("/Akten/alt.txt", Text("alt"));
        _vault.CreateDirectory("/Neu");
        await _vault.WriteAsync("/Neu/neu.txt", Text("neu"));
    }

    [Fact]
    public async Task Tausch_gibt_dem_Neuen_den_Platz_und_entfernt_das_Alte_ganz()
    {
        await Folders();
        CryptomatorPaths.Swap(_vault, "Neu", "Akten", "Akten");
        Assert.Equal(["Akten"], Names());
        Assert.Equal(["neu.txt"], Names("/Akten"));
        _vault.Delete("/Akten");
        // Nur noch die leeren Oberordner der beiden Inhaltsordner, keine Datei
        Assert.Equal(3, Directory.EnumerateFiles(_dir, "*", SearchOption.AllDirectories).Count());
    }

    /// <summary>1. Altes beiseite, 2. Neues an den Platz, dann Löschen: Gleich, welcher Schritt scheitert, beide Ordner sind unverändert.</summary>
    [Theory]
    [InlineData(1, 0)]
    [InlineData(2, 0)]
    [InlineData(0, 1)]
    public async Task Scheitert_der_Tausch_ist_alles_wie_vorher(int move, int delete)
    {
        await Folders();
        (_files.FailMove, _files.FailDelete) = (move, delete);
        Assert.Throws<IOException>(() => CryptomatorPaths.Swap(_vault, "Neu", "Akten", "Akten"));
        Assert.Equal(["Akten", "Neu"], Names());
        Assert.Equal("alt", Read("/Akten/alt.txt"));
        Assert.Equal("neu", Read("/Neu/neu.txt"));
    }

    /// <summary>Der Speicher hat umbenannt, seine Antwort kam nicht an: Der Tausch gilt, nichts bleibt unter einem Zwischennamen.</summary>
    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    public async Task Verlorene_Antwort_beim_Umbenennen_haelt_den_Tausch_nicht_auf(int move)
    {
        await Folders();
        _files.LostMove = move;
        CryptomatorPaths.Swap(_vault, "Neu", "Akten", "Akten");
        Assert.Equal(["Akten"], Names());
        Assert.Equal("neu", Read("/Akten/neu.txt"));
    }

    /// <summary>Lässt sich auch das Alte nicht zurückbenennen, nennt der Fehler seinen Namen.</summary>
    [Fact]
    public async Task Gelingt_die_Ruecknahme_nicht_nennt_der_Fehler_den_Namen_des_Alten()
    {
        await Folders();
        _files.NoMoveFrom = 2;
        var e = Assert.Throws<IOException>(() => CryptomatorPaths.Swap(_vault, "Neu", "Akten", "Akten"));
        Assert.EndsWith("liegt daneben unter dem Namen: Akten (2)", e.Message);
        Assert.Equal("alt", Read("/Akten (2)/alt.txt"));
        Assert.Equal("neu", Read("/Neu/neu.txt"));
    }

    /// <summary>Der alte Eintrag ist schon entfernt, erst sein Inhalt lässt sich nicht löschen: Das Neue behält den Platz.</summary>
    [Fact]
    public async Task Bleibt_nur_Inhalt_des_Alten_liegen_gilt_der_Tausch()
    {
        await Folders();
        _files.FailDelete = 2;
        CryptomatorPaths.Swap(_vault, "Neu", "Akten", "Akten");
        Assert.Equal(["Akten"], Names());
        Assert.Equal("neu", Read("/Akten/neu.txt"));
    }

    /// <summary>Halb angelegte Ordner und Dateien mit langem Namen zeigt die Auflistung nicht - sie müssen gleich wieder weg.</summary>
    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    public async Task Halb_Angelegtes_bleibt_nicht_liegen(int write)
    {
        var lang = new string('l', 200);
        _vault.CreateDirectory("/Akten");
        var before = Stored();
        _files.FailWrite = write;
        Assert.Throws<IOException>(() => _vault.CreateDirectory("/Akten/" + lang));
        Assert.Empty(Names("/Akten"));
        if (write < 3) // 1. name.c9s, 2. Inhalt
        {
            _files.FailWrite = write;
            await Assert.ThrowsAsync<IOException>(() => _vault.WriteAsync("/Akten/" + lang, Text("x")));
        }
        Assert.Equal(before, Directory.EnumerateFiles(_dir, "*", SearchOption.AllDirectories).Count()
            + Directory.EnumerateDirectories(_dir, "*", SearchOption.AllDirectories).Count(d => Path.GetFileName(d).Length != 2 || Directory.EnumerateFileSystemEntries(d).Any()));
    }
}
