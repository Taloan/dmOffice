using DmOffice.Search;

namespace DmOffice.Tests;

/// <summary>
/// Aufruf der Werkzeuge für fremde Dateien (Poppler, Tesseract): begrenzte Ausgabe, Zeitgrenze, volle Leitungen, kein
/// Speicherabbild. Mit einfachen Programmen des Systems statt Poppler, damit es überall läuft.
/// </summary>
public class ToolProcessTests
{
    private static readonly bool Windows = OperatingSystem.IsWindows();

    private static (string Exe, string[] Args) Shell(string windows, string unix) =>
        Windows ? (Environment.GetEnvironmentVariable("ComSpec")!, ["/d", "/c", windows]) : ("/bin/sh", ["-c", unix]);

    private static (string Exe, string[] Args) Endless => Shell("for /L %i in (1,0,2) do @echo 0123456789012345678901234567890123456789", "exec yes");
    private static (string Exe, string[] Args) Sleeping => Windows ? (Path.Combine(Environment.SystemDirectory, "ping.exe"), ["-n", "60", "127.0.0.1"]) : ("/bin/sleep", ["60"]);

    /// <summary>Eine präparierte PDF lässt pdfinfo hunderte MB Titel drucken: An der Grenze ist Schluss, nicht erst nach der Frist.</summary>
    [Fact]
    public void Zu_viel_Ausgabe_beendet_das_Werkzeug()
    {
        var (exe, args) = Endless;
        var sw = System.Diagnostics.Stopwatch.StartNew();
        Assert.Throws<InvalidDataException>(() => Ocr.RunPiped(exe, args, [], TimeSpan.FromSeconds(60), most: 20_000));
        Assert.Throws<InvalidDataException>(() => Ocr.Run(exe, args, null, TimeSpan.FromSeconds(60), most: 20_000));
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(45), "Dauer: " + sw.Elapsed);
    }

    /// <summary>Viel Fehlerausgabe (beschädigte PDF) hält das Werkzeug nicht an; behalten wird nur der Anfang.</summary>
    [Fact]
    public void Viel_Fehlerausgabe_blockiert_nicht()
    {
        var (exe, args) = Shell("(for /L %i in (1,1,6000) do @echo 0123456789012345678901234567890123456789 1>&2) & echo fertig",
            "yes 0123456789012345678901234567890123456789 | head -n 6000 >&2; echo fertig");
        var (code, output, error) = Ocr.Run(exe, args, null, TimeSpan.FromSeconds(60));
        Assert.Equal(0, code);
        Assert.Equal("fertig", output.Trim());
        Assert.Equal(Ocr.ErrorMost, error.Length);
        Assert.Equal("fertig", System.Text.Encoding.UTF8.GetString(Ocr.RunPiped(exe, args, [], TimeSpan.FromSeconds(60)).Output).Trim());
    }

    /// <summary>Liest das Werkzeug die Eingabe nicht: Endet es, zählt sein Rückgabewert; hängt es, beendet es die Frist.</summary>
    [Fact]
    public void Ungelesene_Eingabe_haelt_nichts_auf()
    {
        var input = new byte[8 * 1024 * 1024];
        var (exe, args) = Shell("exit 3", "exit 3");
        Assert.Equal(3, Ocr.RunPiped(exe, args, input, TimeSpan.FromSeconds(30)).Code);

        (exe, args) = Sleeping;
        var sw = System.Diagnostics.Stopwatch.StartNew();
        Assert.Throws<TimeoutException>(() => Ocr.RunPiped(exe, args, input, TimeSpan.FromSeconds(1)));
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(20), "Dauer: " + sw.Elapsed);
    }

    /// <summary>Ein Abbruch an der Speichergrenze schriebe sonst den Inhalt der Datei als Speicherabbild auf den Datenträger.</summary>
    [Fact]
    public void Werkzeuge_schreiben_kein_Speicherabbild()
    {
        if (!OperatingSystem.IsLinux() || !File.Exists("/usr/bin/prlimit")) return; // Grenzen setzt prlimit, nur im Image
        Assert.Equal("0", Ocr.Run("/bin/sh", ["-c", "ulimit -c"], null, TimeSpan.FromSeconds(20)).Output.Trim());
    }
}
