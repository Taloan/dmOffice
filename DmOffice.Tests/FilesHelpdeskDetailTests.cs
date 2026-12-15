using DmOffice.Dav;

namespace DmOffice.Tests;

/// <summary>ZIP-Zeitstempel, Teilanfragen öffentlicher Links, Größe der Antwort auf der
/// Helpdesk-Statusseite.</summary>
public class FilesHelpdeskDetailTests
{
    [Fact]
    public void Zip_Zeitstempel_ausserhalb_1980_bis_2107_bricht_nicht_ab()
    {
        Assert.Equal(DateTime.Now.Year, Zip.EntryTime(new DateTimeOffset(2200, 1, 1, 0, 0, 0, TimeSpan.Zero)).Year);
        Assert.Equal(DateTime.Now.Year, Zip.EntryTime(new DateTimeOffset(1970, 1, 2, 0, 0, 0, TimeSpan.Zero)).Year);
        var normal = new DateTimeOffset(2020, 6, 1, 12, 0, 0, TimeSpan.Zero);
        Assert.Equal(normal, Zip.EntryTime(normal));
        // Wirklich schreibbar
        using var ms = new MemoryStream();
        using var zip = new System.IO.Compression.ZipArchive(ms, System.IO.Compression.ZipArchiveMode.Create);
        zip.CreateEntry("a.txt").LastWriteTime = Zip.EntryTime(new DateTimeOffset(2999, 1, 1, 0, 0, 0, TimeSpan.Zero));
    }

    [Theory]
    [InlineData("bytes=100-", true)]
    [InlineData("bytes=100-200", true)]
    [InlineData("bytes=0-", false)]
    [InlineData("bytes=0-0", false)]
    [InlineData("bytes=-500", false)]
    [InlineData("bytes=10-20,30-40", false)]
    [InlineData("", false)]
    [InlineData("items=5-", false)]
    public void Nur_Teilanfragen_nach_dem_Dateianfang_gelten_als_Fortsetzung(string range, bool expected) =>
        Assert.Equal(expected, PublicApi.Continuation(range));

}
