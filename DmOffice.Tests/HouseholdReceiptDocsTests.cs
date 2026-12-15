using DmOffice.Dms;
using DmOffice.Household;
using UglyToad.PdfPig.Content;
using UglyToad.PdfPig.Core;
using UglyToad.PdfPig.Fonts.Standard14Fonts;
using UglyToad.PdfPig.Writer;

namespace DmOffice.Tests;

/// <summary>Haushalt (household): Belege ohne Texterkennung – Textebene der PDF, E-Rechnung, Rechnung ohne Positionen (docs/haushalt-luecken.md C1–C3).</summary>
public class HouseholdReceiptDocsTests
{
    /// <summary>PDF mit Textebene; „|“ trennt die rechte Spalte (Betrag), wie bei Online-Bons und Rechnungen.</summary>
    private static byte[] TextPdf(params string[] lines)
    {
        var builder = new PdfDocumentBuilder();
        var font = builder.AddStandard14Font(Standard14Font.Helvetica);
        var page = builder.AddPage(PageSize.A4);
        double y = 780;
        foreach (var line in lines)
        {
            var parts = line.Split('|');
            if (parts[0].Length > 0) page.AddText(parts[0], 10, new PdfPoint(40, y), font);
            if (parts.Length > 1) page.AddText(parts[1], 10, new PdfPoint(420, y), font);
            y -= 14;
        }
        return builder.Build();
    }

    [Fact]
    public void Bon_als_PDF_mit_Text_wird_ohne_Texterkennung_gelesen()
    {
        var pdf = TextPdf("Baeckerei Korn", "Musterweg 3, 12345 Musterstadt", "Datum 14.11.2026", "Broetchen|1,60 B", "Kaffee|2,40 B", "SUMME|4,00", "Bar|4,00");
        var scan = HouseholdApi.Scan(pdf, CancellationToken.None);
        var r = scan.Result;
        Assert.Equal(("receipt", "text"), (r.Kind, r.Source));
        Assert.Equal(("Baeckerei Korn", "2026-11-14", 400L), (r.Merchant, r.Date, r.Total));
        Assert.Equal(["Broetchen", "Kaffee"], r.Items.Select(i => i.Name).ToArray());
        Assert.Equal([160L, 240L], r.Items.Select(i => i.Amount ?? 0).ToArray());
        Assert.Empty(scan.Crops);
    }

    [Fact]
    public void Rechnung_ohne_Positionen_Betrag_Datum_Absender()
    {
        var pdf = TextPdf(
            "Funknetz Beispiel GmbH - Postfach 10 - 40000 Musterstadt",
            "Max Mustermann",
            "Beispielweg 1",
            "12345 Musterstadt",
            "Kundennummer 123456789",
            "Rechnungsnummer: 2026-11-0042",
            "Rechnungsdatum 05.11.2026",
            "Ihre Rechnung fuer November",
            "Mobilfunk Grundgebuehr 01.11. - 30.11.|29,99",
            "Datenpaket|10,00",
            "Rabatt|-5,00",
            "Summe netto|29,40",
            "Umsatzsteuer 19 %|5,59",
            "Rechnungsbetrag|34,99 EUR",
            "Der Betrag wird am 12.11.2026 von Ihrem Konto abgebucht.");
        var r = HouseholdApi.Scan(pdf, CancellationToken.None).Result;
        Assert.Equal(("invoice", "text"), (r.Kind, r.Source));
        Assert.Equal(("Funknetz Beispiel GmbH", "2026-11-05", 3499L, "2026-11-0042"), (r.Merchant, r.Date, r.Total, r.Number));
        Assert.Empty(r.Items);
    }

    [Fact]
    public void Gastronomie_mit_Rechnungsnummer_und_stimmiger_Summe_bleibt_Bon()
    {
        var pdf = TextPdf("Gasthaus Linde", "Rechnungsnr. 4711", "Datum 20.11.2026", "Schnitzel|14,50", "Apfelschorle|3,20", "SUMME|17,70", "Karte|17,70");
        var r = HouseholdApi.Scan(pdf, CancellationToken.None).Result;
        Assert.Equal("receipt", r.Kind);
        Assert.Equal(1770, r.Total);
        Assert.Equal(2, r.Items.Count);
    }

    [Fact]
    public void Tausenderpunkt_und_Monatsname()
    {
        var lines = ReceiptParser.FromText("Moebelhaus Beispiel AG\nRechnungsdatum: 3. Oktober 2026\nKundennummer 42\nGesamtbetrag 1.249,90 EUR");
        var r = ReceiptDocs.Invoice(lines, "text");
        Assert.Equal(("Moebelhaus Beispiel AG", "2026-10-03", 124990L), (r.Merchant, r.Date, r.Total));
    }


    [Fact]
    public void PDF_ohne_Text_ist_nicht_brauchbar()
    {
        var builder = new PdfDocumentBuilder();
        builder.AddPage(PageSize.A4);
        Assert.False(ReceiptDocs.Usable(ReceiptDocs.PdfLines(builder.Build(), 4, out _, out var total)));
        Assert.Equal(1, total);
    }
}
