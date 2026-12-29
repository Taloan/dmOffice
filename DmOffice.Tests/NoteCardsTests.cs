// [feature:notecards]
using DmOffice.Notes;
using Xunit;

namespace DmOffice.Tests;

/// <summary>Kartenvorschau: jeder Absatz und jeder Listenpunkt eine Zeile, Aufgaben mit ☐/☑, Titelzeile weggelassen.</summary>
public class NoteCardsTests
{
    [Fact]
    public void Absaetze_und_Listenpunkte_getrennt()
    {
        var n = new NoteRow { Html = "<h1>Besprechung</h1><p>Teilnehmer: Anna</p><ul><li>Zeitplan</li><li>Offene Punkte</li></ul><ol><li>Eins</li><li>Zwei</li></ol><ul><li>☐ Brot</li><li>☑ Milch</li></ul>" };
        Assert.Equal("Teilnehmer: Anna\n• Zeitplan\n• Offene Punkte\n1. Eins\n2. Zwei\n☐ Brot\n☑ Milch", NotesApi.CardPreview(n));
    }

    [Fact]
    public void Eigener_Titel_laesst_erste_Zeile_stehen()
    {
        var n = new NoteRow { CustomTitle = "Einkauf", Html = "<p>Erste</p><p>Zweite</p>" };
        Assert.Equal("Erste\nZweite", NotesApi.CardPreview(n));
    }
}
// [/feature:notecards]
