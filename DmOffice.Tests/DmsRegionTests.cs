using DmOffice.Dms;

namespace DmOffice.Tests;

/// <summary>Text in einem Rahmen auf der Seite (Feld aus dem Dokument übernehmen): nur die Wörter im Bereich, Zeile für Zeile.</summary>
public class DmsRegionTests
{
    // A4: 595 x 842 Punkt; Zeilen bei y = 760, 738,4 und 716,8 (Ursprung unten links)
    private static readonly byte[] Pdf = Samples.Pdf(12, "Meldebescheinigung zur Sozialversicherung", "gemaess Par. 25 DEUEV", "Datum: 27.01.2026");

    private static double Y(double pt) => 1 - pt / 842;

    [Fact]
    public void Nur_die_Zeile_im_Rahmen()
    {
        Assert.Equal("Meldebescheinigung zur Sozialversicherung", DmsRegion.FromTextLayer(Pdf, 0, 0, Y(775), 1, Y(752)));
        Assert.Equal("Datum: 27.01.2026", DmsRegion.FromTextLayer(Pdf, 0, 0, Y(730), 1, Y(705)));
    }

    [Fact]
    public void Mehrere_Zeilen_von_oben_nach_unten()
    {
        Assert.Equal("Meldebescheinigung zur Sozialversicherung\ngemaess Par. 25 DEUEV\nDatum: 27.01.2026", DmsRegion.FromTextLayer(Pdf, 0, 0, 0, 1, 1));
    }

    /// <summary>Wie die Textschicht einer Texterkennung: jeder Buchstabe einzeln gesetzt, ohne Leerzeichen dazwischen.</summary>
    private static byte[] Glyphs(params string[] lines)
    {
        var builder = new UglyToad.PdfPig.Writer.PdfDocumentBuilder();
        var font = builder.AddStandard14Font(UglyToad.PdfPig.Fonts.Standard14Fonts.Standard14Font.Helvetica);
        var page = builder.AddPage(UglyToad.PdfPig.Content.PageSize.A4);
        double y = 760;
        foreach (var line in lines)
        {
            double x = 40;
            foreach (var c in line)
            {
                // Wortabstand deutlich, zwischen den Buchstaben ein Hauch - wie bei einer Textschicht aus Texterkennung
                if (c == ' ') { x += 4; continue; }
                var letters = page.AddText(c.ToString(), 12, new UglyToad.PdfPig.Core.PdfPoint(x, y), font);
                x = letters[^1].EndBaseLine.X + 0.4;
            }
            y -= 21.6;
        }
        return builder.Build();
    }

    [Fact]
    public void Einzeln_gesetzte_Buchstaben_ergeben_Woerter()
    {
        var pdf = Glyphs("Fujifilm 18/1.4 R LM WR", "Seriennummer: 4AA00402");
        Assert.Equal("Fujifilm 18/1.4 R LM WR\nSeriennummer: 4AA00402", DmsRegion.FromTextLayer(pdf, 0, 0, 0, 1, 1));
    }

    [Fact]
    public void Leer_ohne_Text_im_Rahmen_oder_bei_falscher_Seite()
    {
        Assert.Equal("", DmsRegion.FromTextLayer(Pdf, 0, 0, Y(400), 1, Y(300)));
        Assert.Equal("", DmsRegion.FromTextLayer(Pdf, 3, 0, 0, 1, 1));
    }

    // [feature:attpreview]
    [Fact]
    public void Textschicht_Zeilen_von_oben_mit_Lage_in_Anteilen()
    {
        var page = Assert.Single(DmsRegion.Layer(Pdf, 10, default));
        Assert.Equal(595, page.W, 0);
        Assert.Equal(["Meldebescheinigung zur Sozialversicherung", "gemaess Par. 25 DEUEV", "Datum: 27.01.2026"],
            page.Lines.Select(l => Assert.Single(l).T));
        var first = page.Lines[0][0];
        Assert.InRange(first.Y + first.H, Y(765), Y(755));
        Assert.True(first.W > first.H);
        Assert.True(page.Lines[1][0].Y > first.Y);
    }

    [Fact]
    public void Textschicht_haelt_Spalten_getrennt_und_begrenzt_die_Seiten()
    {
        var builder = new UglyToad.PdfPig.Writer.PdfDocumentBuilder();
        var font = builder.AddStandard14Font(UglyToad.PdfPig.Fonts.Standard14Fonts.Standard14Font.Helvetica);
        for (var n = 0; n < 3; n++)
        {
            var p = builder.AddPage(UglyToad.PdfPig.Content.PageSize.A4);
            p.AddText("Nettobetrag Ware", 11, new UglyToad.PdfPig.Core.PdfPoint(40, 700), font);
            p.AddText("119,00 EUR", 11, new UglyToad.PdfPig.Core.PdfPoint(460, 700), font);
        }
        var pages = DmsRegion.Layer(builder.Build(), 2, default);
        Assert.Equal(2, pages.Count);
        Assert.Equal(["Nettobetrag Ware", "119,00 EUR"], Assert.Single(pages[0].Lines).Select(x => x.T));
        Assert.InRange(pages[0].Lines[0][1].X, 0.76, 0.79);
    }

    [Fact]
    public void Textschicht_liegt_auch_auf_gedrehten_Seiten_richtig()
    {
        // Hochformat mit /Rotate 90, Text gegen die Drehung gesetzt: angezeigt waagrecht, 40 Punkt von links, 100 von oben
        var page = Assert.Single(DmsRegion.Layer(Rotated("BT /F1 12 Tf 0 1 -1 0 100 40 Tm (Quer gedrehte Zeile) Tj ET"), 10, default));
        Assert.Equal(842, page.W, 0);
        Assert.Equal(595, page.H, 0);
        var span = Assert.Single(Assert.Single(page.Lines));
        Assert.Equal("Quer gedrehte Zeile", span.T);
        Assert.InRange(span.X, 40.0 / 842 - 0.01, 40.0 / 842 + 0.01);
        Assert.InRange(span.Y + span.H, 100.0 / 595 - 0.01, 100.0 / 595 + 0.01);
        Assert.True(span.W * page.W > span.H * page.H * 3);
    }

    private static byte[] Rotated(string content)
    {
        string[] objects =
        [
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 90 /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            $"<< /Length {content.Length} >>\nstream\n{content}\nendstream",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ];
        var pdf = new System.Text.StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var i = 0; i < objects.Length; i++) { offsets.Add(pdf.Length); pdf.Append($"{i + 1} 0 obj\n{objects[i]}\nendobj\n"); }
        var xref = pdf.Length;
        pdf.Append($"xref\n0 {objects.Length + 1}\n0000000000 65535 f \n");
        foreach (var o in offsets) pdf.Append($"{o:D10} 00000 n \n");
        pdf.Append($"trailer\n<< /Size {objects.Length + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF");
        return System.Text.Encoding.ASCII.GetBytes(pdf.ToString());
    }
    // [/feature:attpreview]
}
