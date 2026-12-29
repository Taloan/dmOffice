using System.IO.Compression;
using System.Text;
using DmOffice.Search;
using UglyToad.PdfPig.Filters;
using UglyToad.PdfPig.Tokens;

namespace DmOffice.Tests;

/// <summary>
/// PDF lesen: Ein Datenstrom, der entpackt viel größer ist als die Datei, wird nicht entpackt. Die PDFs entstehen im Test
/// von Hand, mit einer Standardschrift und ohne Fremddaten.
/// </summary>
public class PdfGuardTests
{
    private const string Text = "BT /F1 12 Tf 72 720 Td (Rechnung Nummer 4711 vom Januar, Betrag 119 Euro) Tj ET\n";

    private static byte[] Latin(string s) => Encoding.Latin1.GetBytes(s);

    /// <summary>Mit zlib gepackt; <paramref name="fill"/> Leerzeichen hinter dem Anfang, ohne sie im Test je am Stück zu halten.</summary>
    private static byte[] Deflated(byte[] start, long fill = 0)
    {
        var packed = new MemoryStream();
        using (var z = new ZLibStream(packed, CompressionLevel.Optimal, leaveOpen: true))
        {
            z.Write(start);
            var spaces = Enumerable.Repeat((byte)' ', 1024 * 1024).ToArray();
            for (; fill > 0; fill -= spaces.Length) z.Write(spaces, 0, (int)Math.Min(fill, spaces.Length));
        }
        return packed.ToArray();
    }

    /// <summary>PDF aus Objekten (Nummer = Stelle + 1), mit richtiger Querverweistabelle.</summary>
    private static byte[] Pdf(params (string Dict, byte[]? Stream)[] objects)
    {
        var pdf = new MemoryStream();
        void Write(string s) => pdf.Write(Latin(s));
        Write("%PDF-1.5\n");
        var offsets = new List<long>();
        for (var i = 0; i < objects.Length; i++)
        {
            offsets.Add(pdf.Position);
            var (dict, stream) = objects[i];
            if (stream == null) Write($"{i + 1} 0 obj\n<< {dict} >>\nendobj\n");
            else
            {
                Write($"{i + 1} 0 obj\n<< {dict} /Length {stream.Length} >>\nstream\n");
                pdf.Write(stream);
                Write("\nendstream\nendobj\n");
            }
        }
        var xref = pdf.Position;
        Write($"xref\n0 {objects.Length + 1}\n0000000000 65535 f \n");
        foreach (var o in offsets) Write($"{o:D10} 00000 n \n");
        Write($"trailer\n<< /Size {objects.Length + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n");
        return pdf.ToArray();
    }

    /// <summary>Eine Seite je Inhalt; jeder Inhalt mit eigener Filterangabe.</summary>
    private static byte[] Pages(params (string Filter, byte[] Content)[] contents)
    {
        var objects = new List<(string, byte[]?)>
        {
            ("/Type /Catalog /Pages 2 0 R", null),
            ($"/Type /Pages /Count {contents.Length} /Kids [{string.Join(" ", contents.Select((_, i) => $"{4 + 2 * i} 0 R"))}]", null),
            ("/Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding", null),
        };
        for (var i = 0; i < contents.Length; i++)
        {
            objects.Add(($"/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {5 + 2 * i} 0 R", null));
            objects.Add((contents[i].Filter, contents[i].Content));
        }
        return Pdf(objects.ToArray());
    }

    private static Extracted Read(byte[] pdf, out long allocated)
    {
        var before = GC.GetAllocatedBytesForCurrentThread();
        var result = TextExtract.Extract(pdf, "anhang.pdf", "application/pdf", ocr: false);
        allocated = GC.GetAllocatedBytesForCurrentThread() - before;
        return result;
    }

    [Fact]
    public void Gewoehnliche_PDF_wird_gelesen_wie_bisher()
    {
        var plain = Read(Pages(("", Latin(Text))), out _);
        Assert.Equal(("ok", "text", null), (plain.Status, plain.Method, plain.Note));
        Assert.Contains("Rechnung Nummer 4711", plain.Text);

        // Gepackt und mit einigen Megabyte Inhalt: weit unter der Grenze
        var packed = Read(Pages(("/Filter /FlateDecode", Deflated(Latin(Text), 4 * 1024 * 1024))), out _);
        Assert.Equal(("ok", null), (packed.Status, packed.Note));
        Assert.Contains("Betrag 119 Euro", packed.Text);
    }

    [Fact]
    public void Strom_der_entpackt_ueber_der_Grenze_liegt_wird_nicht_entpackt()
    {
        var pdf = Pages(("/Filter /FlateDecode", Deflated(Latin(Text), PdfGuard.MaxStream + 8 * 1024 * 1024)));
        Assert.True(pdf.Length < 200_000, $"{pdf.Length} Byte");

        var result = Read(pdf, out var allocated);
        Assert.Equal("skipped", result.Status);
        Assert.Equal(PdfGuard.Note, result.Note);
        Assert.Equal("", result.Text);
        // Gezählt wird, ohne den Inhalt zu behalten
        Assert.True(allocated < 16 * 1024 * 1024, $"{allocated / 1024 / 1024} MB angefordert");
    }

    [Fact]
    public void Mehrfach_gepackter_Strom_wird_auf_jeder_Stufe_gezaehlt()
    {
        // Zweimal gepackt: innen 40 MB, außen wenige hundert Byte
        var inner = Deflated(Latin(Text), PdfGuard.MaxStream + 8 * 1024 * 1024);
        var pdf = Pages(("/Filter [/FlateDecode /FlateDecode]", Deflated(inner)));
        Assert.True(pdf.Length < 20_000, $"{pdf.Length} Byte");

        var result = Read(pdf, out var allocated);
        Assert.Equal(("skipped", PdfGuard.Note), (result.Status, result.Note));
        Assert.True(allocated < 16 * 1024 * 1024, $"{allocated / 1024 / 1024} MB angefordert");
    }

    [Fact]
    public void Text_vor_dem_zu_grossen_Strom_bleibt_erhalten()
    {
        var pdf = Pages(("", Latin(Text)), ("/Filter /FlateDecode", Deflated(Latin(Text.Replace("4711", "9999")), PdfGuard.MaxStream + 1024 * 1024)));
        var result = Read(pdf, out _);
        Assert.Equal("ok", result.Status);
        Assert.Contains("Rechnung Nummer 4711", result.Text);
        Assert.DoesNotContain("9999", result.Text);
        Assert.StartsWith(PdfGuard.Note, result.Note);
    }

    [Fact]
    public void Viele_Stroeme_zusammen_haben_ein_Budget_je_Datei()
    {
        // Jeder Strom für sich ist klein genug, zusammen sind sie es nicht
        var guard = new PdfGuard(maxStream: 1024 * 1024, maxTotal: 2 * 1024 * 1024 + 512 * 1024);
        var flate = guard.GetNamedFilters([NameToken.FlateDecode])[0];
        var packed = Deflated([], 1024 * 1024);
        var none = new DictionaryToken(new Dictionary<NameToken, IToken>());
        Assert.Equal(1024 * 1024, flate.Decode(packed, none, guard, 0).Length);
        Assert.Equal(1024 * 1024, flate.Decode(packed, none, guard, 0).Length);
        Assert.False(guard.Exceeded);
        Assert.Throws<PdfTooLargeException>(() => flate.Decode(packed, none, guard, 0));
        Assert.True(guard.Exceeded);
        // Danach wird auch Kleines nicht mehr entpackt
        Assert.Throws<PdfTooLargeException>(() => flate.Decode(Deflated(Latin("klein")), none, guard, 0));
    }

    [Fact]
    public void Bilddaten_werden_beim_Lesen_von_Text_nicht_entpackt_und_zaehlen_nicht()
    {
        // Ein Bild von 48 Megapixel neben dem Text: Der Text kommt, das Bild bleibt gepackt
        var image = Deflated([], 8000L * 6000);
        var pdf = Pdf(
            ("/Type /Catalog /Pages 2 0 R", null),
            ("/Type /Pages /Count 1 /Kids [4 0 R]", null),
            ("/Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding", null),
            ("/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> /XObject << /Im1 6 0 R >> >> /Contents 5 0 R", null),
            ("", Latin(Text + "q 500 0 0 400 40 100 cm /Im1 Do Q\n")),
            ("/Type /XObject /Subtype /Image /Width 8000 /Height 6000 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode", image));
        var result = Read(pdf, out var allocated);
        Assert.Equal(("ok", null), (result.Status, result.Note));
        Assert.Contains("Rechnung Nummer 4711", result.Text);
        Assert.True(allocated < 16 * 1024 * 1024, $"{allocated / 1024 / 1024} MB angefordert");

        var guard = new PdfGuard();
        var none = new DictionaryToken(new Dictionary<NameToken, IToken>());
        foreach (var name in new[] { NameToken.CcittfaxDecode, NameToken.Jbig2Decode, NameToken.DctDecode, NameToken.JpxDecode })
        {
            var filter = guard.GetNamedFilters([name])[0];
            Assert.False(filter.IsSupported);
            Assert.Throws<NotSupportedException>(() => filter.Decode(new byte[] { 1, 2, 3 }, none, guard, 0));
        }
        Assert.False(guard.Exceeded);
    }

    // ---------------- Zählen ohne Entpacken ----------------

    /// <summary>LZW, wie es in PDF steht: Nummern ab 9 Bit, höchstwertiges Bit zuerst, früher Wechsel der Breite.</summary>
    private static byte[] Lzw(byte[] data)
    {
        var bytes = new MemoryStream();
        int acc = 0, have = 0, width = 9, next = 258;
        void Put(int code)
        {
            acc = acc << width | code; have += width;
            while (have >= 8) { bytes.WriteByte((byte)(acc >> (have - 8))); have -= 8; acc &= (1 << have) - 1; }
        }
        void Width() => width = next >= 2048 ? 12 : next >= 1024 ? 11 : next >= 512 ? 10 : 9;
        var table = new Dictionary<(int, byte), int>();
        Put(256);
        var current = -1;
        foreach (var b in data)
        {
            if (current < 0) { current = b; continue; }
            if (table.TryGetValue((current, b), out var known)) { current = known; continue; }
            Put(current);
            table[(current, b)] = next++;
            Width();
            current = b;
            // Tabelle fast voll: neu beginnen; das angefangene Byte ist dann die erste Nummer der neuen Tabelle
            if (next >= 4000) { Put(256); table.Clear(); next = 258; width = 9; }
        }
        if (current >= 0) { Put(current); next++; Width(); }
        Put(257);
        if (have > 0) bytes.WriteByte((byte)(acc << (8 - have)));
        return bytes.ToArray();
    }

    [Fact]
    public void Gezaehlte_Laenge_stimmt_mit_dem_ueberein_was_die_Bibliothek_entpackt()
    {
        var none = new DictionaryToken(new Dictionary<NameToken, IToken>());
        var all = DefaultFilterProvider.Instance;
        var samples = new[]
        {
            Latin(string.Concat(Enumerable.Range(0, 4000).Select(i => $"Zeile {i}: {Text}"))),
            Enumerable.Repeat((byte)'a', 3_000_000).ToArray(),
            Latin("kurz"),
        };
        foreach (var sample in samples)
        {
            var flate = Deflated(sample);
            Assert.Equal(sample.Length, all.GetNamedFilters([NameToken.FlateDecode])[0].Decode(flate, none, all, 0).Length);
            Assert.Equal(sample.Length, PdfGuard.FlateLength(flate, long.MaxValue - 1));

            var lzw = Lzw(sample);
            Assert.Equal(sample, all.GetNamedFilters([NameToken.LzwDecode])[0].Decode(lzw, none, all, 0).ToArray());
            Assert.Equal(sample.Length, PdfGuard.LzwLength(lzw, 1, long.MaxValue - 1));
        }

        // Lauflängen: 2 gleiche Byte, dann 3 einzelne, dann Ende
        byte[] runs = [255, (byte)'x', 2, (byte)'a', (byte)'b', (byte)'c', 128];
        Assert.Equal(5, all.GetNamedFilters([NameToken.RunLengthDecode])[0].Decode(runs, none, all, 0).Length);
        Assert.Equal(5, PdfGuard.RunLength(runs));

        // Das Zählen hört auf, sobald die Grenze überschritten ist
        var big = Deflated([], 64L * 1024 * 1024);
        Assert.InRange(PdfGuard.FlateLength(big, 1_000_000), 1_000_001, 1_100_000);
        Assert.InRange(PdfGuard.LzwLength(Lzw(samples[1]), 1, 100_000), 100_001, 110_000);
    }

    [Fact]
    public void LZW_Strom_ueber_der_Grenze_wird_nicht_entpackt()
    {
        var guard = new PdfGuard(maxStream: 1_000_000, maxTotal: 10_000_000);
        var lzw = guard.GetNamedFilters([NameToken.LzwDecode])[0];
        var none = new DictionaryToken(new Dictionary<NameToken, IToken>());
        Assert.Equal(900_000, lzw.Decode(Lzw(Enumerable.Repeat((byte)'a', 900_000).ToArray()), none, guard, 0).Length);
        Assert.Throws<PdfTooLargeException>(() => lzw.Decode(Lzw(Enumerable.Repeat((byte)'a', 3_000_000).ToArray()), none, guard, 0));
        Assert.True(guard.Exceeded);
    }
}
