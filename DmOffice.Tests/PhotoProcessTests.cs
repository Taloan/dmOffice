using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;

namespace DmOffice.Tests;

// [feature:photoprocess]
/// <summary>
/// Fassung der Entwicklung (Kennung photoprocess): Sie steht flach an den Reglerwerten („proc“), fehlt bei allem, was schon
/// bearbeitet ist, und die Engine rechnet Fassung 2 nur, solange die Kennung gilt.
/// </summary>
public class PhotoProcessTests
{
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    private static T With<T>(bool on, Func<T> run)
    {
        var before = Features.Off.ToList();
        Features.Set(on ? before.Where(x => x != Features.PhotoProcess) : before.Append(Features.PhotoProcess).Distinct());
        try { return run(); } finally { Features.Set(before); }
    }

    [Fact]
    public void Gespeicherte_Werte_ohne_Angabe_bleiben_Fassung_1_und_ihr_Fingerabdruck_bleibt()
    {
        const string stored = """{"exposure":0.4,"contrast":10,"highlights":-30,"shadows":25,"whites":0,"blacks":0,"temperature":0,"tint":0,"vibrance":8,"saturation":0,"dehaze":0,"clarity":0}""";
        var v = JsonSerializer.Deserialize<PhotoAdjust.Values>(stored, Web)!;
        Assert.Equal(1, v.Process);
        Assert.Equal(1, v.Clamped().Process);
        // Nichts kommt hinzu: dieselbe Bearbeitung ergibt denselben Text und damit denselben Fingerabdruck wie zuvor
        Assert.Equal(stored, JsonSerializer.Serialize(v.Clamped(), Web));
        var edit = new PhotoEdits.Edit(0, null, v.Clamped(), "hand", 0);
        Assert.NotEqual(PhotoEdits.Fingerprint(edit), PhotoEdits.Fingerprint(edit with { Adjust = v.Clamped().WithProcess(2) }));
        Assert.Equal(PhotoEdits.Fingerprint(edit), PhotoEdits.Fingerprint(edit with { Adjust = v.Clamped().WithProcess(2).WithProcess(1) }));
    }

    [Fact]
    public void Angabe_uebersteht_Begrenzen_und_Speichern_und_ist_kein_Regler()
    {
        var v = JsonSerializer.Deserialize<PhotoAdjust.Values>("""{"shadows":200,"proc":2,"hsl_s_red":-20}""", Web)!.Clamped();
        Assert.Equal(2, v.Process);
        Assert.Equal(60, v.Shadows);
        Assert.Contains("\"proc\":2", JsonSerializer.Serialize(v, Web));
        Assert.Equal(2, JsonSerializer.Deserialize<PhotoAdjust.Values>(JsonSerializer.Serialize(v, Web), Web)!.Process);
        // Nur die Angabe, kein Regler bewegt: gilt als unverändert
        Assert.True(JsonSerializer.Deserialize<PhotoAdjust.Values>("""{"proc":2}""", Web)!.Clamped().IsNeutral);
        // Alles andere als 2 (auch ein skalierter Wert einer älteren Oberfläche) ist Fassung 1 und wird nicht gespeichert
        foreach (var odd in new[] { "1", "1.4", "0", "\"2\"", "true", "null" })
        {
            var o = JsonSerializer.Deserialize<PhotoAdjust.Values>("{\"shadows\":10,\"proc\":" + odd + "}", Web)!.Clamped();
            Assert.Equal(1, o.Process);
            Assert.DoesNotContain("proc", JsonSerializer.Serialize(o, Web));
        }
        Assert.Equal(1, v.WithProcess(1).Process);
        Assert.Equal(-20, v.WithProcess(1).Hsl('s', "red"));
    }

    [Fact]
    public void Abgeschaltete_Objektivkorrektur_sagt_der_Engine_beim_RAW_Bescheid()
    {
        var raw = new FileMeta.Row("foto.nef", null, "Kamera", "Unbekanntes Objektiv", 21, 2.8, 0.02, 2500, null, null, 6000, 4000, null, 1, null, null);
        var jpg = new FileMeta.Row("foto.jpg", null, "Kamera", "Unbekanntes Objektiv", 21, 2.8, 0.02, 2500, null, null, 6000, 4000, null, 1, null, null);
        System.Text.Json.Nodes.JsonObject? Block(bool on, DmOffice.Gallery.LensSettings? s, FileMeta.Row m) => With(on, () => DmOffice.Gallery.LensProfiles.Block(s, m));
        foreach (var s in new DmOffice.Gallery.LensSettings[] { new(Off: true), new(Profile: "-") })
        {
            Assert.False((bool)Block(true, s, raw)!["camera"]!);
            Assert.Null(Block(false, s, raw)); // Fassung 1 kennt die Korrektur nach dem Kamerabild nicht
            Assert.Null(Block(true, s, jpg));
        }
        // Von Hand nachgestellt: die Korrektur nach dem Kamerabild bleibt, „Ohne Profil“ schaltet auch sie ab
        Assert.True((bool)Block(true, new(ManualDistortion: 10), raw)!["camera"]!);
        Assert.False((bool)Block(true, new(Profile: "-", ManualDistortion: 10), raw)!["camera"]!);
        Assert.Null(Block(true, null, raw));
    }

    [Fact]
    public void Engine_rechnet_Fassung_2_nur_solange_die_Kennung_gilt()
    {
        Assert.Equal(2, With(true, () => PhotoEngine.ProcessFor(2)));
        Assert.Equal(1, With(true, () => PhotoEngine.ProcessFor(1)));
        Assert.Equal(1, With(true, () => PhotoEngine.ProcessFor(0)));
        Assert.Equal(1, With(false, () => PhotoEngine.ProcessFor(2)));
    }

    [Fact]
    public void Ausgeschaltet_zaehlt_die_Angabe_nicht_beim_Fingerabdruck()
    {
        var v = JsonSerializer.Deserialize<PhotoAdjust.Values>("""{"shadows":30,"proc":2}""", Web)!.Clamped();
        var two = new PhotoEdits.Edit(0, null, v, "hand", 0);
        var one = two with { Adjust = v.WithProcess(1) };
        // Eingeschaltet sind es zwei verschiedene Bilder; ausgeschaltet rechnet beides Fassung 1 - gemerkte Vorschaubilder der Fassung 2 gelten dann nicht mehr
        Assert.NotEqual(With(true, () => PhotoEdits.Fingerprint(one)), With(true, () => PhotoEdits.Fingerprint(two)));
        Assert.Equal(With(false, () => PhotoEdits.Fingerprint(one)), With(false, () => PhotoEdits.Fingerprint(two)));
        Assert.Equal(With(true, () => PhotoEdits.Fingerprint(one)), With(false, () => PhotoEdits.Fingerprint(one)));
        Assert.Equal(1, With(false, () => v.Effective().Process));
        Assert.Equal(2, With(true, () => v.Effective().Process));
    }

    [Fact]
    public void Ausgeschaltet_gespeichert_bleibt_die_Fassung_am_Foto()
    {
        var db = new UserDb(Path.Combine(Directory.CreateTempSubdirectory("photoproc").FullName, "u.db"), new byte[32], "t");
        var v = JsonSerializer.Deserialize<PhotoAdjust.Values>("""{"shadows":30,"proc":2}""", Web)!;
        With(false, () => { PhotoEdits.Set(db, "f:1", new PhotoEdits.Edit(90, null, v, "hand", 0)); return 0; });
        // Gerechnet wird ausgeschaltet Fassung 1, gemerkt bleibt 2: Eingeschaltet sieht das Foto wieder aus wie bearbeitet
        var back = PhotoEdits.Get(db, "f:1")!;
        Assert.Equal(2, back.Adjust!.Process);
        Assert.Equal(1, With(false, () => back.Adjust.Effective().Process));
        Assert.Equal(2, With(true, () => back.Adjust.Effective().Process));
    }

    [Fact]
    public void Vorschlag_gilt_fuer_die_Fassung_die_die_Engine_nennt()
    {
        static int Of(string json) { using var d = JsonDocument.Parse(json); return PhotoEngine.ProcessOf(d.RootElement); }
        Assert.Equal(2, Of("""{"process":2,"global":{}}"""));
        // Eine ältere Engine kennt die Angabe nicht und liefert Werte für Fassung 1
        Assert.Equal(1, Of("""{"global":{}}"""));
        Assert.Equal(1, Of("""{"process":1}"""));
        Assert.Equal(1, Of("""{"process":"2"}"""));
    }

    [Fact]
    public void Kommt_mit_2_4()
    {
        var list = JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "features.json")))!;
        Assert.Equal("2.4", list[Features.PhotoProcess]);
    }
}
// [/feature:photoprocess]
