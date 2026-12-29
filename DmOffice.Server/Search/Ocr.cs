using DmOffice.Core;
using System.Diagnostics;

namespace DmOffice.Search;

/// <summary>
/// Texterkennung ueber Programme im Container, jeweils als eigener Prozess mit niedriger Prioritaet und Zeitgrenze:
/// tesseract (Apache-2.0) erkennt Text in Bildern, pdftoppm (Poppler) rendert Seiten gescannter PDFs als Bild,
/// heif-dec/heif-convert (libheif) macht aus HEIC ein PNG. Absturz oder Haenger eines Werkzeugs trifft so nie den Server.
/// Fehlt tesseract (etwa lokal unter Windows), ist die OCR nicht verfuegbar - der Schalter wird ausgegraut.
/// </summary>
public static class Ocr
{
    /// <summary>Meldung, wenn Poppler eine PDF-Seite nicht lesen kann (sein englischer Fehlertext hilft der Person nicht).</summary>
    public const string Unreadable = "Die PDF-Datei ist beschädigt oder lässt sich nicht lesen.";
    /// <summary>Dasselbe fuer HEIC-Bilder.</summary>
    public const string UnreadableImage = "Das Bild ist beschädigt oder lässt sich nicht lesen.";
    /// <summary>TessData: Ordner der Sprachdaten, wenn Tesseract sie nicht selbst findet (TESSDATA_PREFIX für jeden Aufruf).</summary>
    public sealed record Tools(string? Tesseract, string? PdfToPpm, string? Heif, string Languages, string? Reason, string? TessData = null)
    {
        public bool Available => Tesseract != null && Reason == null;
    }

    private static Lazy<Tools> Found = new(Detect);

    /// <summary>Was im Container vorhanden ist (einmal ermittelt, neu nach <see cref="Refresh"/>).</summary>
    public static Tools Current => Found.Value;

    /// <summary>Werkzeuge beim nächsten Zugriff neu suchen - etwa nachdem dmOffice Desktop die Texterkennung eingerichtet hat.</summary>
    public static void Refresh() => Found = new(Detect);

    /// <summary>Umgebung für einen Aufruf von tesseract: ein Faden (die Warteschlange begrenzt die Parallelität selbst), Sprachdaten.</summary>
    public static Dictionary<string, string> TesseractEnv(Tools tools)
    {
        var env = new Dictionary<string, string> { ["OMP_THREAD_LIMIT"] = "1" };
        if (tools.TessData != null) env["TESSDATA_PREFIX"] = tools.TessData;
        return env;
    }

    public static bool Available => Current.Available;

    /// <summary>Gewuenschte Sprachen; nur die vorhandenen werden genutzt.</summary>
    private static readonly string[] Wanted = { "deu", "eng" };

    private static Tools Detect()
    {
        var tesseract = Find("tesseract");
        string? tessdata = null;
        var pdf = Find("pdftoppm");
        // Windows (dmOffice Desktop): libheif gibt es dort nicht als Programm, ImageMagick liest HEIC mit derselben Aufrufform (Eingabe, Ausgabe)
        var heif = Find("heif-dec") ?? Find("heif-convert") ?? (OperatingSystem.IsWindows() ? Find("magick") : null);
        if (tesseract == null) return new(null, pdf, heif, "", "Tesseract ist auf diesem Server nicht installiert.");
        try
        {
            var (code, output, _) = Run(tesseract, new[] { "--list-langs" }, TesseractEnv(new(tesseract, null, null, "", null, tessdata)), TimeSpan.FromSeconds(20));
            var langs = output.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToHashSet();
            var use = Wanted.Where(langs.Contains).ToList();
            if (code != 0 || use.Count == 0) return new(null, pdf, heif, "", "Tesseract hat keine Sprachdaten für Deutsch oder Englisch.");
            return new(tesseract, pdf, heif, string.Join("+", use), null, tessdata);
        }
        catch (Exception ex) { return new(null, pdf, heif, "", "Tesseract lässt sich nicht starten: " + ex.Message); }
    }

    /// <summary>Programm im PATH suchen (unter Windows auch mit .exe).</summary>
    internal static string? Find(string name)
    {
        var path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var dir in path.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
            foreach (var candidate in OperatingSystem.IsWindows() ? new[] { name + ".exe", name } : new[] { name })
            {
                try
                {
                    var full = Path.Combine(dir.Trim('"'), candidate);
                    if (File.Exists(full)) return full;
                }
                catch { /* ungueltiger Eintrag im PATH */ }
            }
        return null;
    }

    /// <summary>Text in einem Bild erkennen (PNG, JPG, TIFF, BMP, GIF, WebP; HEIC ueber libheif).</summary>
    public static string Image(byte[] data, string ext, TimeSpan timeout, CancellationToken ct)
    {
        var tools = Current;
        if (!tools.Available) throw new InvalidOperationException(tools.Reason ?? "Keine Texterkennung.");
        var dir = TempDir();
        try
        {
            var file = Path.Combine(dir, "bild" + ext);
            File.WriteAllBytes(file, data);
            if (ext is ".heic" or ".heif")
            {
                if (tools.Heif == null) throw new NotSupportedException("HEIC lässt sich auf diesem Server nicht lesen.");
                var png = Path.Combine(dir, "bild.png");
                var (code, _, err) = ConvertHeif(tools.Heif, data, file, png, dir, timeout, ct);
                if (code != 0 || !File.Exists(png)) throw new InvalidOperationException(UnreadableImage);
                file = png;
            }
            return Tesseract(file, timeout, ct);
        }
        finally { Clean(dir); }
    }

    /// <summary>Gescanntes PDF: Seiten als Bild rendern (pdftoppm) und einzeln erkennen.</summary>
    public static string Pdf(byte[] data, int pages, TimeSpan timeoutPerPage, int maxChars, CancellationToken ct)
    {
        var tools = Current;
        if (!tools.Available) throw new InvalidOperationException(tools.Reason ?? "Keine Texterkennung.");
        if (tools.PdfToPpm == null) throw new NotSupportedException("pdftoppm fehlt – gescannte PDFs lassen sich nicht lesen.");
        var dir = TempDir();
        try
        {
            var file = Path.Combine(dir, "doc.pdf");
            File.WriteAllBytes(file, data);
            var text = new System.Text.StringBuilder();
            // Seite fuer Seite: nie mehr als ein Bild auf der Platte, und bei genug Text ist Schluss
            for (int page = 1; page <= pages && text.Length < maxChars; page++)
            {
                ct.ThrowIfCancellationRequested();
                var prefix = Path.Combine(dir, "seite");
                // 200 dpi in Graustufen: gut genug fuer Tesseract, klein genug fuer den Speicher
                var (code, _, err) = Run(tools.PdfToPpm, new[] { "-r", "200", "-gray", "-png", "-f", page.ToString(), "-l", page.ToString(), "-singlefile", file, prefix },
                    null, timeoutPerPage, ct);
                var png = prefix + ".png";
                if (code != 0 || !File.Exists(png))
                {
                    if (page == 1) throw new InvalidOperationException(Unreadable);  // Einzelheiten von Poppler (englisch) sagen der Person nichts
                    break;
                }
                text.AppendLine(Tesseract(png, timeoutPerPage, ct));
                File.Delete(png);
            }
            return text.ToString();
        }
        finally { Clean(dir); }
    }

    /// <summary>
    /// Bild als TSV (je Wort Block, Absatz, Zeile, Position, Hoehe, Text) - fuer den Rezept-Scan, der Spalten und Schriftgroesse braucht.
    /// Das Bild muss aufrecht und in einem Format sein, das tesseract liest (PNG, JPG).
    /// </summary>
    /// <param name="dpi">Auflösung des Bilds, wenn sie bekannt ist (0 = Tesseract schätzt). Falsch geschätzt gehen in Tabellen Zellen verloren.</param>
    public static string ImageTsv(byte[] data, string ext, TimeSpan timeout, CancellationToken ct, string psm = "3", int dpi = 0)
    {
        var tools = Current;
        if (!tools.Available) throw new InvalidOperationException(tools.Reason ?? "Keine Texterkennung.");
        var dir = TempDir();
        try
        {
            var file = Path.Combine(dir, "bild" + ext);
            File.WriteAllBytes(file, data);
            return Tesseract(file, timeout, ct, "tsv", psm, dpi);
        }
        finally { Clean(dir); }
    }

    /// <summary>HEIC/HEIF als PNG (libheif); NotSupportedException, wenn das Werkzeug fehlt.</summary>
    public static byte[] HeifToPng(byte[] data, TimeSpan timeout, CancellationToken ct)
    {
        var heif = Current.Heif ?? throw new NotSupportedException("HEIC lässt sich auf diesem Server nicht lesen.");
        var dir = TempDir();
        try
        {
            var file = Path.Combine(dir, "bild.heic");
            var png = Path.Combine(dir, "bild.png");
            File.WriteAllBytes(file, data);
            var (code, _, err) = ConvertHeif(heif, data, file, png, dir, timeout, ct);
            if (code != 0 || !File.Exists(png)) throw new InvalidOperationException(UnreadableImage);
            return File.ReadAllBytes(png);
        }
        finally { Clean(dir); }
    }

    /// <summary>Ist das HEIC-Werkzeug ImageMagick (Windows, dmOffice Desktop) statt libheif?</summary>
    internal static bool IsMagick(string tool) => Path.GetFileNameWithoutExtension(tool).Equals("magick", StringComparison.OrdinalIgnoreCase);

    /// <summary>Richtlinie für ImageMagick (Search/magick-policy.xml): nur HEIC/HEIF lesen, PNG/JPEG schreiben, Grenzen für Speicher und Bildgröße.</summary>
    internal static readonly Lazy<string> MagickPolicy = new(() =>
    {
        using var s = typeof(Ocr).Assembly.GetManifestResourceStream("DmOffice.Search.magick-policy.xml")
            ?? throw new InvalidOperationException("magick-policy.xml fehlt im Programm.");
        using var r = new StreamReader(s);
        return r.ReadToEnd();
    });

    /// <summary>
    /// HEIC/HEIF nach PNG oder JPEG (nach der Endung von output). libheif bekommt Eingabe und Ausgabe wie bisher. ImageMagick
    /// erkennt das Format sonst am Inhalt und läse eine falsch benannte Datei mit einem anderen Decoder: deshalb nur echte
    /// HEIF-Daten (<see cref="IsHeif"/>), Format fest vorgegeben (heic:, png:/jpeg:) und die eigene Richtlinie aus dem Arbeitsordner
    /// (MAGICK_CONFIGURE_PATH), die alle anderen Formate, Delegates und @-Dateiangaben sperrt.
    /// </summary>
    internal static (int Code, string Output, string Error) ConvertHeif(string tool, byte[] data, string input, string output, string workDir,
        TimeSpan timeout, CancellationToken ct)
    {
        if (!IsMagick(tool)) return Run(tool, new[] { input, output }, null, timeout, ct);
        if (!IsHeif(data)) return (1, "", "kein HEIF-Bild");
        File.WriteAllText(Path.Combine(workDir, "policy.xml"), MagickPolicy.Value);
        var env = new Dictionary<string, string> { ["MAGICK_CONFIGURE_PATH"] = workDir, ["MAGICK_TEMPORARY_PATH"] = workDir };
        var format = output.EndsWith(".png", StringComparison.OrdinalIgnoreCase) ? "png:" : "jpeg:";
        return Run(tool, new[] { "heic:" + input, format + output }, env, timeout, ct);
    }

    /// <summary>Beginnt die Datei wie ein HEIC/HEIF-Bild (ISO-Box „ftyp“ mit heic, heix, mif1 …)?</summary>
    public static bool IsHeif(byte[] d) =>
        d.Length > 12 && d[4] == 'f' && d[5] == 't' && d[6] == 'y' && d[7] == 'p'
        && System.Text.Encoding.ASCII.GetString(d, 8, 4) is "heic" or "heix" or "hevc" or "hevx" or "heim" or "heis" or "mif1" or "msf1" or "heif";

    /// <summary>PDF-Seiten als PNG (200 dpi), hoechstens so viele Seiten - fuer den Rezept-Scan.</summary>
    public static List<byte[]> PdfPages(byte[] data, int pages, TimeSpan timeoutPerPage, CancellationToken ct)
    {
        var tools = Current;
        if (tools.PdfToPpm == null) throw new NotSupportedException("pdftoppm fehlt – PDFs lassen sich nicht lesen.");
        var dir = TempDir();
        try
        {
            var file = Path.Combine(dir, "doc.pdf");
            File.WriteAllBytes(file, data);
            var result = new List<byte[]>();
            for (int page = 1; page <= pages; page++)
            {
                ct.ThrowIfCancellationRequested();
                var prefix = Path.Combine(dir, "seite");
                var (code, _, err) = Run(tools.PdfToPpm, new[] { "-r", "200", "-png", "-f", page.ToString(), "-l", page.ToString(), "-singlefile", file, prefix },
                    null, timeoutPerPage, ct);
                var png = prefix + ".png";
                if (code != 0 || !File.Exists(png))
                {
                    if (page == 1) throw new InvalidOperationException(Unreadable);  // Einzelheiten von Poppler (englisch) sagen der Person nichts
                    break;
                }
                result.Add(File.ReadAllBytes(png));
                File.Delete(png);
            }
            return result;
        }
        finally { Clean(dir); }
    }

    /// <summary>Ausschnitt einer Seite (PNG) erkennen: ein Textblock, keine Spalten- und Seitenaufteilung (psm 6).</summary>
    public static string Region(byte[] png, TimeSpan timeout, CancellationToken ct)
    {
        var tools = Current;
        if (!tools.Available) throw new InvalidOperationException(tools.Reason ?? "Keine Texterkennung.");
        var dir = TempDir();
        try
        {
            var file = Path.Combine(dir, "ausschnitt.png");
            File.WriteAllBytes(file, png);
            return Tesseract(file, timeout, ct, psm: "6");
        }
        finally { Clean(dir); }
    }

    private static string Tesseract(string file, TimeSpan timeout, CancellationToken ct, string? format = null, string psm = "3", int dpi = 0)
    {
        var tools = Current;
        var env = TesseractEnv(tools);
        var args = TesseractArgs(file, tools.Languages, format, psm, dpi);
        var (code, output, err) = Run(tools.Tesseract!, args, env, timeout, ct);
        if (code != 0) throw new InvalidOperationException("Tesseract: " + Short(err));
        return output;
    }

    /// <summary>Aufruf von tesseract; das Ausgabeformat steht am Ende.</summary>
    internal static List<string> TesseractArgs(string file, string languages, string? format, string psm, int dpi)
    {
        var args = new List<string> { file, "stdout", "-l", languages, "--psm", psm };
        if (dpi > 0) args.AddRange(["--dpi", dpi.ToString(System.Globalization.CultureInfo.InvariantCulture)]);
        if (format != null) args.Add(format);
        return args;
    }

    private static string Short(string s) => s.Length > 300 ? s[..300] : s.Trim();

    internal static string TempDir()
    {
        return WorkDir.Create("ocr");
    }

    internal static void Clean(string dir) => WorkDir.Delete(dir);

    private const string PrLimit = "/usr/bin/prlimit";

    /// <summary>So viel Fehlerausgabe wird behalten; der Rest wird gelesen (sonst stockt das Werkzeug) und verworfen.</summary>
    internal const int ErrorMost = 64 * 1024;

    /// <summary>Programm ausfuehren: niedrige Prioritaet, Speichergrenze, Ausgabe einsammeln, nach der Zeitgrenze beenden.</summary>
    /// <param name="most">Höchste Ausgabe in Bytes: Darüber wird das Werkzeug beendet und <see cref="InvalidDataException"/> geworfen.
    /// Eine präparierte Datei kann sonst mit wenigen KB beliebig viel Ausgabe im Speicher des Servers erzeugen.</param>
    internal static (int Code, string Output, string Error) Run(string exe, IEnumerable<string> args, IDictionary<string, string>? env,
        TimeSpan timeout, CancellationToken ct = default, long most = long.MaxValue)
    {
        using var p = Start(exe, args, env, piped: false);
        using var output = new MemoryStream();
        using var error = new MemoryStream();
        var read = Collect(p, p.StandardOutput.BaseStream, output, most, stop: true, ct);
        var err = Collect(p, p.StandardError.BaseStream, error, ErrorMost, stop: false, ct);
        Finish(p, exe, timeout, ct, read, err);
        return (p.ExitCode, Text(output), Text(error));
    }

    private static string Text(MemoryStream s) => System.Text.Encoding.UTF8.GetString(s.GetBuffer(), 0, (int)s.Length);

    /// <summary>Ausgabe bis zur Grenze behalten. Darüber: mit <paramref name="stop"/> das Werkzeug beenden (false zurück), sonst weiterlesen und verwerfen.</summary>
    private static async Task<bool> Collect(Process p, Stream from, MemoryStream to, long most, bool stop, CancellationToken ct)
    {
        var buffer = new byte[81920];
        int n;
        while ((n = await from.ReadAsync(buffer, ct).ConfigureAwait(false)) > 0)
        {
            var keep = (int)Math.Min(n, most - to.Length);
            to.Write(buffer, 0, keep);
            if (keep == n || !stop) continue;
            try { p.Kill(true); } catch { /* schon weg */ }
            return false;
        }
        return true;
    }

    /// <summary>Auf das Werkzeug und seine Leitungen warten; auch nach Frist oder Abbruch bleibt kein Leser unbeobachtet zurück.</summary>
    private static void Finish(Process p, string exe, TimeSpan timeout, CancellationToken ct, Task<bool> read, params Task[] others)
    {
        try { Wait(p, exe, timeout, ct); }
        catch
        {
            foreach (var t in others.Append(read)) _ = t.ContinueWith(x => x.Exception, TaskContinuationOptions.OnlyOnFaulted);
            throw;
        }
        foreach (var t in others) t.GetAwaiter().GetResult();
        if (!read.GetAwaiter().GetResult()) throw new InvalidDataException($"{Path.GetFileName(exe)} gab mehr aus als erlaubt.");
    }

    /// <summary>
    /// Wie <see cref="Run"/>, aber Eingabe und Ausgabe laufen als Bytes über Standardeingabe und -ausgabe: Der Inhalt berührt keinen
    /// Datenträger (Dateien aus einem Tresor). <paramref name="most"/> wie bei <see cref="Run"/>.
    /// </summary>
    internal static (int Code, byte[] Output) RunPiped(string exe, IEnumerable<string> args, byte[] input, TimeSpan timeout, CancellationToken ct = default,
        long most = long.MaxValue)
    {
        using var p = Start(exe, args, null, piped: true);
        using var output = new MemoryStream();
        var read = Collect(p, p.StandardOutput.BaseStream, output, most, stop: true, ct);
        var error = Collect(p, p.StandardError.BaseStream, new MemoryStream(), 0, stop: false, ct);
        // Nebenher schreiben: Das Werkzeug kann schon ausgeben, bevor es alles gelesen hat
        var write = Feed(p, input);
        Finish(p, exe, timeout, ct, read, error, write);
        return (p.ExitCode, output.ToArray());
    }

    private static async Task Feed(Process p, byte[] input)
    {
        // Endet das Werkzeug vor dem Ende der Eingabe, ist die Leitung zu - es zählt dann sein Rückgabewert
        try { await p.StandardInput.BaseStream.WriteAsync(input).ConfigureAwait(false); }
        catch (IOException) { }
        try { p.StandardInput.Close(); }
        catch (IOException) { }
    }

    private static Process Start(string exe, IEnumerable<string> args, IDictionary<string, string>? env, bool piped)
    {
        // Unter Linux mit Speichergrenze (prlimit aus util-linux): die Werkzeuge lesen Dateien von aussen (Mailanhaenge,
        // Uploads). Eine riesige PDF-Seite oder ein praepariertes Bild soll nur das Werkzeug beenden, nicht den Container.
        var limited = OperatingSystem.IsLinux() && File.Exists(PrLimit);
        var psi = new ProcessStartInfo(limited ? PrLimit : exe)
        {
            RedirectStandardInput = piped,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
            StandardOutputEncoding = System.Text.Encoding.UTF8,
        };
        if (limited)
        {
            psi.ArgumentList.Add("--as=" + (2L * 1024 * 1024 * 1024));
            // Kein Speicherabbild: Bricht das Werkzeug ab (etwa an der Speichergrenze), stünde der Inhalt der Datei sonst auf dem Datenträger
            psi.ArgumentList.Add("--core=0");
            psi.ArgumentList.Add("--");
            psi.ArgumentList.Add(exe);
        }
        foreach (var a in args) psi.ArgumentList.Add(a);
        // Die Werkzeuge verarbeiten fremde Dateien: keine Geheimnisse des Servers (Hauptschlüssel, Zugangsdaten) in ihrer Umgebung
        foreach (var k in psi.Environment.Keys.ToList())
            if (k.StartsWith("DMOFFICE_", StringComparison.OrdinalIgnoreCase) || k.Contains("KEY", StringComparison.OrdinalIgnoreCase)
                || k.Contains("SECRET", StringComparison.OrdinalIgnoreCase) || k.Contains("PASSWORD", StringComparison.OrdinalIgnoreCase)
                || k.Contains("TOKEN", StringComparison.OrdinalIgnoreCase))
                psi.Environment.Remove(k);
        if (env != null) foreach (var (k, v) in env) psi.Environment[k] = v;
        var p = Process.Start(psi) ?? throw new InvalidOperationException(exe + " startet nicht.");
        try { p.PriorityClass = ProcessPriorityClass.Idle; } catch { /* nicht ueberall erlaubt */ }
        return p;
    }

    /// <summary>Auf das Ende warten, nach der Zeitgrenze beenden.</summary>
    private static void Wait(Process p, string exe, TimeSpan timeout, CancellationToken ct)
    {
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(timeout);
            p.WaitForExitAsync(cts.Token).GetAwaiter().GetResult();
        }
        catch (OperationCanceledException)
        {
            try { p.Kill(true); } catch { /* schon weg */ }
            ct.ThrowIfCancellationRequested();
            throw new TimeoutException($"{Path.GetFileName(exe)} brauchte länger als {timeout.TotalSeconds:0} s.");
        }
    }
}
