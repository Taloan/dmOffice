using DmOffice.Household;

namespace DmOffice.Tests;

/// <summary>Haushaltskasse (Kennung household): Kassenbon lesen. Bontexte ausgedacht, im Aufbau wie Netto bzw. Lidl.</summary>
public class HouseholdReceiptTests
{
    // Netto-Aufbau: Menge über dem Artikel, A = 19 %, B = 7 %, Steuertabelle erst nach dem Zahlungsbeleg
    private const string NettoBon = """
                         Netto
                    Marken-Discount
          12345 Musterstadt, Beispielweg 1
                 WWW.NETTO-ONLINE.DE
                                               EUR
        Sonnenbraeu Hell 20x0,5L             12,49 A
        MW-Pfand 3,10 EUR                     3,10*A
              3 x           1,29
        Testkekse Vanille 200g                3,87 B
              2 x           0,25
        Leergut 0,25 EUR EW                   0,50*A
        Frischmilch 1,5% 1L                   1,09 B
        Spuelmittel Zitrone 500ml             1,45 A
        0.20€ Rabatt                         -0,20
        Birnen lose                           1,05 B
          0,700 kg x  1,50 EUR/kg
        Mehrwegleergut 19%                   -2,40 A
        SUMME [9]                            20,95
                                        ----------
        SUMME          €                     20,95
        Kartenzahlung EUR                    20,95
        Terminal-ID : 12345678
        EUR 20,95
                 MWST    BRUTTO    NETTO
        A  19%   2,39     14,94    12,55
        B   7%   0,39      6,01     5,62
        Basis Punkte auf 20,95 €                 9
        Summe                                    9
        Datum 03.10.26 10:15 Uhr
        """;

    private const string LidlBon = """
                          LIDL
                    Lidl sagt Danke
          Musterstrasse 5, 12345 Musterstadt
                                               EUR
        Haferflocken kernig                   0,89 A
        Bananen                               1,23 A
          0,824 kg x 1,49 EUR/kg
        Joghurt Natur                         1,38 A
          2 x 0,69
        Pfand 0,25                            0,25 B
        Spuelmaschinentabs                    3,99 B
        Preisvorteil                         -0,50 B
        Pfandrueckgabe                       -0,75 B
        ---------------------------------------------
        zu zahlen                             6,49
        Bar                                  10,00
        Rueckgeld                             3,51
        MWST%    MWST  +  Netto  =  Brutto
        A  7 %   0,23     3,27       3,50
        B 19 %   0,48     2,51       2,99
        Summe    0,71     5,78       6,49
        03.10.26 10:15   Filiale 1234
        """;

    private static ReceiptResult Parse(string text) => ReceiptParser.Parse(ReceiptParser.FromText(text));

    [Fact]
    public void Netto_Positionen_Menge_darueber_Pfand_Rabatt_Gewicht()
    {
        var r = Parse(NettoBon);
        Assert.Equal("Netto", r.Merchant);
        Assert.Equal("2026-10-03", r.Date);
        Assert.Equal(2095, r.Total);
        Assert.Equal("card", r.Payment);
        Assert.True(r.SumFound);
        Assert.Equal(19, r.Rates["A"]);
        Assert.Equal(7, r.Rates["B"]);
        Assert.Equal(1494, r.Gross["A"]);

        Assert.Equal(9, r.Items.Count);
        Assert.Equal(r.Total, r.Items.Sum(i => i.Amount));
        Assert.DoesNotContain(r.Items, i => i.Unsure);

        var kekse = r.Items.Single(i => i.Name.StartsWith("Testkekse"));
        Assert.Equal(3, kekse.Qty);
        Assert.Equal(129, kekse.Price);
        Assert.Equal(7, kekse.Rate);
        Assert.False(kekse.Calc);
        var leergut = r.Items.Single(i => i.Name.StartsWith("Leergut"));
        Assert.Equal("deposit", leergut.Kind);
        Assert.Equal(2, leergut.Qty);
        Assert.Equal(19, leergut.Rate);
        Assert.Equal("deposit", r.Items.Single(i => i.Name.StartsWith("MW-Pfand")).Kind);
        var rueck = r.Items.Single(i => i.Name.StartsWith("Mehrwegleergut"));
        Assert.Equal("deposit", rueck.Kind);
        Assert.Equal(-240, rueck.Amount);
        var rabatt = r.Items.Single(i => i.Name.Contains("Rabatt"));
        Assert.Equal("discount", rabatt.Kind);
        Assert.Equal(-20, rabatt.Amount);
        Assert.Equal("A", rabatt.Tax);
        var birnen = r.Items.Single(i => i.Name == "Birnen lose");
        Assert.Equal("kg", birnen.Unit);
        Assert.Equal(0.7m, birnen.Qty);
        Assert.Equal(150, birnen.Price);
        Assert.Equal(105, birnen.Amount);
        // Nichts nach der SUMME (Bonuspunkte, „Summe 9“) als Position
        Assert.DoesNotContain(r.Items, i => i.Name.Contains("Punkte"));
    }

    [Fact]
    public void Lidl_Menge_darunter_Steuertabelle_andersherum_Bar()
    {
        var r = Parse(LidlBon);
        Assert.Equal("Lidl", r.Merchant);
        Assert.Equal(649, r.Total);
        Assert.Equal("cash", r.Payment);
        Assert.Equal(7, r.Rates["A"]);
        Assert.Equal(19, r.Rates["B"]);
        Assert.Equal(7, r.Items.Count);
        Assert.Equal(649, r.Items.Sum(i => i.Amount));
        var joghurt = r.Items.Single(i => i.Name == "Joghurt Natur");
        Assert.Equal(2, joghurt.Qty);
        Assert.Equal(69, joghurt.Price);
        Assert.Equal(7, joghurt.Rate);
        var bananen = r.Items.Single(i => i.Name == "Bananen");
        Assert.Equal(0.824m, bananen.Qty);
        Assert.Equal("kg", bananen.Unit);
        Assert.False(bananen.Calc);
        Assert.Equal("deposit", r.Items.Single(i => i.Name == "Pfandrueckgabe").Kind);
        Assert.Equal(-75, r.Items.Single(i => i.Name == "Pfandrueckgabe").Amount);
        Assert.Equal("discount", r.Items.Single(i => i.Name == "Preisvorteil").Kind);
        Assert.Equal(19, r.Items.Single(i => i.Name == "Spuelmaschinentabs").Rate);
    }

    [Fact]
    public void Abgeschnittene_Cent_werden_nur_ergaenzt_wo_eindeutig()
    {
        // Cent am rechten Rand abgeschnitten, Buchstaben verlesen (N statt A, D statt B)
        var bon = NettoBon
            .Replace("Testkekse Vanille 200g                3,87 B", "Testkekse Vanille 200g                3,8( D")
            .Replace("Frischmilch 1,5% 1L                   1,09 B", "Frischmilch 1,5% 1L                   1,0( D")
            .Replace("Sonnenbraeu Hell 20x0,5L             12,49 A", "Sonnenbraeu Hell 20x0,5L             12,49 N");
        var r = Parse(bon);
        var kekse = r.Items.Single(i => i.Name.StartsWith("Testkekse"));
        Assert.Equal(387, kekse.Amount);          // 3 x 1,29
        Assert.True(kekse.Calc);
        Assert.Equal("B", kekse.Tax);
        var milch = r.Items.Single(i => i.Name.StartsWith("Frischmilch"));
        Assert.Equal(109, milch.Amount);          // Brutto B minus Rest, passt zu „1,0…“
        Assert.True(milch.Calc);
        Assert.False(milch.Unsure);
        Assert.Equal("A", r.Items[0].Tax);
        Assert.Equal(2095, r.Items.Sum(i => i.Amount));
    }

    // Englische Rechnung: Währungszeichen vorn, Punkt als Dezimaltrenner, Tausendertrennzeichen Komma (ausgedacht)
    private const string EnglishInvoice = """
        Example Electronics Ltd
        Invoice
        Espresso Machine Deluxe          €549.00
        Milk Frother                      €39.90
        Descaler Tablets                  €12.50
        Discount                          -€10.00
        Total                            €591.40
        Paid by card                     €591.40
        """;

    [Fact]
    public void Englische_Rechnung_Waehrungszeichen_vorn_Punkt_als_Dezimaltrenner()
    {
        var r = Parse(EnglishInvoice);
        Assert.Equal(59140, r.Total);
        Assert.True(r.SumFound);
        var maschine = r.Items.Single(i => i.Name.StartsWith("Espresso"));
        Assert.Equal(54900, maschine.Amount);
        Assert.Equal(3990, r.Items.Single(i => i.Name.StartsWith("Milk")).Amount);
        Assert.Equal(-1000, r.Items.Single(i => i.Name.StartsWith("Discount")).Amount);
        Assert.Equal(r.Total, r.Items.Sum(i => i.Amount));
        Assert.DoesNotContain(r.Items, i => i.Unsure);
        // Einzelwörter
        Assert.Equal((54900L, false), ReceiptParser.Money("€549.00"));
        Assert.Equal((154900L, false), ReceiptParser.Money("€1,549.00"));
        Assert.Equal((154900L, false), ReceiptParser.Money("1.549,00"));
        Assert.Equal((-1000L, false), ReceiptParser.Money("-€10.00"));
        Assert.Equal((-1000L, false), ReceiptParser.Money("€-10.00"));
    }

    [Fact]
    public void Zwei_unlesbare_Betraege_bleiben_unsicher()
    {
        var bon = NettoBon
            .Replace("Frischmilch 1,5% 1L                   1,09 B", "Frischmilch 1,5% 1L")
            .Replace("Birnen lose                           1,05 B\n  0,700 kg x  1,50 EUR/kg", "Birnen lose                           1,0")
            .Replace("A  19%   2,39     14,94    12,55", "")
            .Replace("B   7%   0,39      6,01     5,62", "");
        var r = Parse(bon);
        var open = r.Items.Where(i => i.Unsure).Select(i => i.Name).ToList();
        Assert.Equal(["Frischmilch 1,5% 1L", "Birnen lose"], open);
        Assert.Null(r.Items.Single(i => i.Name.StartsWith("Frischmilch")).Amount);
        // Ohne Steuertabelle kein Satz
        Assert.All(r.Items, i => Assert.Null(i.Rate));
    }

    [Fact]
    public void Steuersatz_aus_Brutto_und_Netto_wenn_Prozent_verlesen()
    {
        var bon = NettoBon.Replace("A  19%   2,39", "N  IARZ  2,39").Replace("B   7%   0,39", "8  7S   0,39");
        var r = Parse(bon);
        Assert.Equal(19, r.Rates["A"]);
        Assert.Equal(7, r.Rates["B"]);
    }

    [Fact]
    public void Summe_aus_Zahlungszeilen_wenn_Summenzeile_ohne_Betrag()
    {
        var bon = NettoBon.Replace("SUMME [9]                            20,95", "SUMME [9]").Replace("SUMME          €                     20,95", "SUNNE          €                     20,9");
        var r = Parse(bon);
        Assert.Equal(2095, r.Total);
    }

    [Fact]
    public void Ohne_Summe_kein_Ende_und_kein_Betrag()
    {
        var r = Parse("Kiosk Muster\nZeitung                      2,50\nKaffee                       1,80");
        Assert.False(r.SumFound);
        Assert.Null(r.Total);
        Assert.Equal(2, r.Items.Count);
    }

    [Fact]
    public void Summe_netto_ist_kein_Haendler_Netto()
    {
        var bon = "Baeckerei Korn\nMusterweg 3, 12345 Musterstadt\nBroetchen 4x                  1,60\nKaffee                        2,40\nSUMME                         4,00\nBar                           4,00\nSumme netto 3,74 MwSt 7% 0,26";
        var r = Parse(bon);
        Assert.Equal("Baeckerei Korn", r.Merchant);
        Assert.Equal(400, r.Total);
    }

    [Fact]
    public void Zweiseitig_ohne_lesbare_Summe_Steuertabelle_und_TSE_sind_keine_Positionen()
    {
        var bon = """
            Kiosk Muster
            Zeitung                      2,50
            Seite 1 von 2
            Kaffee                       1,80
            MwSt  Netto  Brutto
            A 19%  0,40  2,10  2,50
            TSE-Signatur 1234 5,00
            Seite 2 von 2
            """;
        var r = Parse(bon);
        Assert.False(r.SumFound);
        Assert.Equal(["Zeitung", "Kaffee"], r.Items.Select(i => i.Name).ToArray());
    }

    /// <summary>PNG nur mit Kopf (Breite, Höhe) und leerem Inhalt.</summary>
    private static byte[] PngHeader(int w, int h)
    {
        static uint Crc(byte[] b)
        {
            uint c = 0xFFFFFFFF;
            foreach (var x in b) { c ^= x; for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320 ^ (c >> 1) : c >> 1; }
            return ~c;
        }
        static void Chunk(List<byte> o, string type, byte[] data)
        {
            o.AddRange(BitConverter.GetBytes(System.Buffers.Binary.BinaryPrimitives.ReverseEndianness((uint)data.Length)));
            var td = System.Text.Encoding.ASCII.GetBytes(type).Concat(data).ToArray();
            o.AddRange(td);
            o.AddRange(BitConverter.GetBytes(System.Buffers.Binary.BinaryPrimitives.ReverseEndianness(Crc(td))));
        }
        var ihdr = new byte[13];
        System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(ihdr.AsSpan(0), w);
        System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(ihdr.AsSpan(4), h);
        ihdr[8] = 8; ihdr[9] = 0;
        var o = new List<byte> { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A };
        Chunk(o, "IHDR", ihdr);
        using (var z = new MemoryStream()) { using (var zs = new System.IO.Compression.ZLibStream(z, System.IO.Compression.CompressionLevel.Fastest)) zs.Write(new byte[w + 1]); Chunk(o, "IDAT", z.ToArray()); }
        Chunk(o, "IEND", []);
        return o.ToArray();
    }

    [Fact]
    public void Riesige_Bilder_werden_nicht_vollstaendig_gelesen()
    {
        var ex = Assert.Throws<InvalidOperationException>(() => ReceiptImage.Prepare(PngHeader(30000, 30000)));
        Assert.Contains("zu groß", ex.Message);
        // Normale Größe: wie bisher
        using var bmp = new SkiaSharp.SKBitmap(600, 900);
        using (var canvas = new SkiaSharp.SKCanvas(bmp)) canvas.Clear(SkiaSharp.SKColors.White);
        using var png = bmp.Encode(SkiaSharp.SKEncodedImageFormat.Png, 100);
        Assert.NotNull(ReceiptImage.Prepare(png.ToArray()));
    }

    /// <summary>Bonstreifen mit Zeilen aus dunklen Balken auf grauem Untergrund, um [deg] Grad gedreht.</summary>
    private static ReceiptImage.Gray TiltedReceipt(float deg)
    {
        using var bmp = new SkiaSharp.SKBitmap(1500, 2000);
        using (var c = new SkiaSharp.SKCanvas(bmp))
        {
            c.Clear(new SkiaSharp.SKColor(70, 70, 80));
            c.RotateDegrees(deg, 750, 1000);
            using var white = new SkiaSharp.SKPaint { Color = SkiaSharp.SKColors.White };
            using var ink = new SkiaSharp.SKPaint { Color = SkiaSharp.SKColors.Black };
            c.DrawRect(450, 150, 600, 1700, white);
            var rnd = new Random(7);
            for (int y = 200; y < 1800; y += 30)
            {
                // Name links, Preis rechts, mit Lücken wie bei Buchstaben
                for (int x = 480; x < 480 + rnd.Next(150, 330); x += 12) c.DrawRect(x, y, 9, 14, ink);
                for (int x = 960; x < 1020; x += 12) c.DrawRect(x, y, 9, 14, ink);
            }
        }
        return ReceiptImage.ToGray(bmp);
    }

    [Theory]
    [InlineData(0f)]
    [InlineData(8f)]
    [InlineData(-14f)]
    public void Schraeg_fotografierter_Bon_wird_geradegerueckt(float deg)
    {
        var g = TiltedReceipt(deg);
        Assert.InRange(ReceiptImage.Angle(g), deg - 1, deg + 1);
        // Nach dem Drehen liegen die Zeilen waagrecht
        Assert.InRange(ReceiptImage.Angle(ReceiptImage.Rotate(g, ReceiptImage.Angle(g))), -1, 1);
    }

    [Fact]
    public void Viel_Kopf_ueber_der_Anschrift_ergibt_keine_Positionen()
    {
        // Coupon mit QR-Code und Logo über dem Bon: verlesene Zeilen, teils mit Zahlen
        var r = Parse("""
            eos ; fe 7s
            CHeU/Uapjawue/ap 2,50
            eRe N
            Sa 1,0 ee
            jetzt 5 sparen 0,99
            Ga
            Bs 8
            ji Ee 1,49
            ae ee
            sr; 3,1
            NEtLLO
            Marken-Discount
            72189 Musterstadt, Beispielstr. 2
            WWW.NETTO-ONLINE.DE
                                    ror EUR
            BE Blumenkohl 1 kg          2,39 B
            Beste Ernte Broccoli 1kg    2,39 B
             5 x      1,19
            GL H-Milch 3,5% 1L          5,95 B
            SUMME [8]                  10,73
            Kartenzahlung EUR          10,73
            """);
        Assert.Equal(["BE Blumenkohl 1 kg", "Beste Ernte Broccoli 1kg", "GL H-Milch 3,5% 1L"], r.Items.Select(i => i.Name));
        Assert.Equal(1073, r.Total);
    }

    [Fact]
    public void Viel_Kopf_ohne_Spaltenkopf_endet_an_der_Anschrift()
    {
        var r = Parse(string.Join("\n", Enumerable.Range(1, 14).Select(i => $"x{i} Ee {i},49"))
            + "\n72189 Musterstadt, Beispielstr. 2\nWWW.NETTO-ONLINE.DE\nBE Blumenkohl 1 kg   2,39 B\nSUMME   2,39\n");
        Assert.Equal(["BE Blumenkohl 1 kg"], r.Items.Select(i => i.Name));
    }
}
