using System.Text.RegularExpressions;
using DmOffice.Chat;
using DmOffice.Pim;

namespace DmOffice.Tests;

/// <summary>Pukki auf Englisch (pukkien): englische Eingaben mit Tagen und Uhrzeiten, Antworten und Knöpfe auf Englisch; Deutsch bleibt, wie es ist.</summary>
[Collection("server")]
public class PukkiEnglishTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public PukkiEnglishTests(ChatFixture fx) => _fx = fx;

    private static readonly Regex German = new(@"\b(der|die|das|und|ist|im|nicht|Kalender|fällig|Eingetragen|Notiert|Rückgängig|Einkaufsliste|Erinnerung|morgen|heute|Uhr|Persönlich|Einkauf)\b|„");

    private Pukki.Reply En(string login, string text)
    {
        using (Pukki.InEnglish()) return Pukki.Answer(_fx.Factory.Services, _fx.Space(login), text);
    }

    private static void English(Pukki.Reply r)
    {
        Assert.False(German.IsMatch(r.Text), r.Text);
        foreach (var a in r.Actions ?? []) Assert.False(German.IsMatch(a.Label), a.Label);
    }

    [Fact]
    public void Aufgabe_mit_Wochentag_behaelt_den_Tag_und_einen_sauberen_Titel()
    {
        var r = En("cleo", "task book a table for Saturday");
        English(r);
        Assert.Contains("Book a table – due ", r.Text);
        Assert.DoesNotContain(" for ", r.Text);
        Assert.Contains("“Personal”", r.Text);
        Assert.Equal("Undo", Assert.Single(r.Actions!).Label);
    }

    [Fact]
    public void Aufgabe_landet_in_der_genannten_Liste()
    {
        var space = _fx.Space("dora");
        PimStore.CreateCollection(space.Db, PimStore.Calendar, "work-" + Guid.NewGuid().ToString("N")[..6], "Work", null, "VTODO");
        var r = En("dora", "task call Tom on my Work list");
        English(r);
        Assert.Contains("Call Tom", r.Text);
        Assert.Contains("“Work”", r.Text);
        var s = En("dora", "Work: send report");
        Assert.Contains("“Work”", s.Text);
    }

    [Theory]
    [InlineData("appointment Saturday 10am hairdresser", "10:00 Hairdresser")]
    [InlineData("dentist next Tuesday at 3pm", "Tuesday")]
    [InlineData("meeting the day after tomorrow at 14:00", "14:00")]
    [InlineData("remind me tomorrow at 9 to call mum", "tomorrow at 09:00")]
    [InlineData("every Monday 6pm football training", "18:00")]
    [InlineData("milk, eggs and bread", "shopping list")]
    [InlineData("what's on tomorrow?", "")]
    [InlineData("which tasks are open?", "")]
    [InlineData("timer 10 minutes", "10 minutes")]
    [InlineData("help", "appointment tomorrow 3pm dentist")]
    [InlineData("hello", "")]
    public void Englische_Eingaben_bekommen_englische_Antworten(string text, string expected)
    {
        var r = En("ben", text);
        English(r);
        // Montags ist „next Tuesday“ morgen: Pukki sagt dann zu Recht „tomorrow“
        if (expected == "Tuesday" && DateTime.Today.DayOfWeek == DayOfWeek.Monday) expected = "tomorrow";
        Assert.Contains(expected, r.Text);
    }

    [Fact]
    public void Termin_mit_Datum_nennt_das_Datum()
    {
        // Zehn Tage voraus: nie „tomorrow“ oder „the day after tomorrow“, nie ein anderes Jahr in der Antwort.
        var day = DateTime.Today.AddDays(10);
        var date = day.ToString("d MMMM", System.Globalization.CultureInfo.GetCultureInfo("en-GB"));
        var r = En("ben", $"appointment on {date} 10:00 car service");
        English(r);
        Assert.Contains($"{date}, 10:00", r.Text);
    }

    [Fact]
    public void Termin_naechste_Woche_liegt_in_der_naechsten_Woche()
    {
        var r = En("ben", "task next week tidy garage");
        English(r);
        Assert.Contains("Tidy garage – due ", r.Text);
        Assert.DoesNotContain("next week", r.Text);
    }

    [Fact]
    public void Deutsch_bleibt_wie_bisher()
    {
        var space = _fx.Space("anna");
        var r = Pukki.Answer(_fx.Factory.Services, space, "termin Samstag 10 Uhr Friseur");
        Assert.StartsWith("Eingetragen: ", r.Text);
        Assert.Contains("10:00 Friseur – im Kalender „Persönlich“", r.Text);
        Assert.Equal("Rückgängig", Assert.Single(r.Actions!).Label);
    }

    /// <summary>Benachrichtigung über einen Termin (WebPushWatcher): Datum, Uhrzeit und Vorlauf auf Englisch.</summary>
    [Theory]
    [InlineData("heute 09:00 (in 15 Minuten)", "today 09:00 (in 15 minutes)")]
    [InlineData("morgen 10:30 (in 1 Std. 30 Min.)", "tomorrow 10:30 (in 1 h 30 min)")]
    [InlineData("heute (ganztägig)", "today (all day)")]
    [InlineData("übermorgen 08:00 (in 2 Stunden)", "the day after tomorrow 08:00 (in 2 hours)")]
    public void Terminhinweis_auf_Englisch(string de, string en) => Assert.Equal(en, Pukki.EnglishText(de, sentences: false));

    [Fact]
    public void Uebersetzen_ist_wiederholbar()
    {
        using (Pukki.InEnglish())
        {
            var once = Pukki.EnglishText("Eingetragen: Samstag, 5.12., 10:00 Friseur – im Kalender „Persönlich“.");
            Assert.Equal(once, Pukki.EnglishText(once));
            Assert.Contains("“Personal”", once);
        }
    }

    [Fact]
    public void Begruessung_ohne_Hinweis_auf_deutsche_Antworten()
    {
        using (Pukki.InEnglish())
        {
            var hello = Pukki.EnglishText("Hello! " + Pukki.HelpEn);
            Assert.StartsWith("Hello! ", hello);
            Assert.DoesNotContain("still in German", hello);
        }
    }
}
