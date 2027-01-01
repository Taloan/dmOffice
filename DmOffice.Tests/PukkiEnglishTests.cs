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
        // Zehn Tage voraus: nie „tomorrow“ oder „the day after tomorrow“, das Jahr steht nur dabei, wenn es ein anderes ist.
        var day = DateTime.Today.AddDays(10);
        var date = day.ToString("d MMMM", System.Globalization.CultureInfo.GetCultureInfo("en-GB"));
        var r = En("ben", $"appointment on {date} 10:00 car service");
        English(r);
        Assert.Contains($"{date}{(day.Year == DateTime.Today.Year ? "" : " " + day.Year)}, 10:00", r.Text);
    }

    [Fact]
    public void Termin_naechste_Woche_liegt_in_der_naechsten_Woche()
    {
        var r = En("ben", "task next week tidy garage");
        English(r);
        Assert.Contains("Tidy garage – due ", r.Text);
        Assert.DoesNotContain("next week", r.Text);
    }

    [Theory]
    [InlineData("task book a table for next Friday", "Book a table – due ")]
    [InlineData("add a task to clean the car on Sunday", "Noted: Clean the car – due ")]
    [InlineData("remind me on Saturday to book a table", "Book a table – due ")]
    [InlineData("dinner with Tom on Saturday at 7pm", "19:00 🎭 Dinner with Tom")]
    [InlineData("is anything overdue?", "overdue")]
    [InlineData("tell me a joke", "😄")]
    [InlineData("when is the next public holiday?", "The next public holiday throughout Germany: ")]
    [InlineData("is tomorrow a public holiday?", "omorrow is")]
    [InlineData("how long until christmas?", "Christmas Eve is ")]
    [InlineData("when is easter?", "Easter Sunday is ")]
    [InlineData("when is my next appointment?", "")]
    [InlineData("do I have mail?", "mail account")]
    [InlineData("call the dentist and cancel my contract?", "")]
    [InlineData("cancel the dentist appointment", "I can't cancel appointments")]
    [InlineData("move the dentist to 4pm", "?")]
    [InlineData("search for quantum physics", "I can't find anything")]
    [InlineData("0815", "I can't do anything with “0815”")]
    public void Fragen_und_Auftraege_ohne_deutsche_Reste(string text, string expected)
    {
        var r = En("anna", text);
        English(r);
        Assert.Contains(expected, r.Text);
    }

    /// <summary>Nahe Tage nennt Pukki beim Namen („tomorrow“), deshalb ein Monat mit sicherem Abstand.</summary>
    [Fact]
    public void Zeitraum_nennt_beide_Tage()
    {
        var month = DateTime.Today.AddMonths(3).ToString("MMMM", System.Globalization.CultureInfo.InvariantCulture);
        var r = En("anna", $"holiday from 3 to 10 {month}");
        English(r);
        Assert.Contains(" to ", r.Text);
        Assert.Contains($"3 {month}", r.Text);
        Assert.Contains($"10 {month}", r.Text);
    }

    [Theory]
    [InlineData("tomorrow dinner party at 8pm", "Dinner party", "20:00")]
    [InlineData("tomorrow lunch meeting at 1pm", "Lunch meeting", "13:00")]
    [InlineData("tomorrow lunch break with Tom at 12:30", "Lunch break with Tom", "12:30")]
    [InlineData("tomorrow dinner reservation at 7pm", "Dinner reservation", "19:00")]
    [InlineData("tomorrow dinner pizza with Tom at 7pm", "Dinner pizza with Tom", "19:00")]
    [InlineData("dinner party tomorrow at 8pm", "Dinner party", "20:00")]
    [InlineData("move house to Berlin on Saturday 10am", "Move house to Berlin", "10:00")]
    [InlineData("add an event to my calendar tomorrow 3pm dentist", " Dentist – ", "15:00")]
    [InlineData("add an event dentist tomorrow 3pm to my calendar", " Dentist – ", "15:00")]
    [InlineData("make an appointment with the dentist tomorrow 3pm", " Dentist – ", "15:00")]
    public void Verabredungen_und_Vorhaben_mit_Uhrzeit_werden_Termine(string text, string title, string time)
    {
        var r = En("anna", text);
        English(r);
        Assert.StartsWith("Added: ", r.Text);
        Assert.Contains(title, r.Text);
        Assert.Contains(time, r.Text);
    }

    [Theory]
    [InlineData("move car to garage tomorrow 5pm", "Noted: Move car to garage – due tomorrow 17:00")]
    [InlineData("cancel my gym membership tomorrow", "Noted: Cancel my gym membership – due ")]
    [InlineData("cancel the newspaper subscription by Friday", "Noted: Cancel the newspaper subscription – due ")]
    [InlineData("cancel the dentist appointment tomorrow", "I can't cancel appointments")]
    [InlineData("cancel the meeting tomorrow", "I can't cancel appointments")]
    [InlineData("move the dentist to next Friday", "change")]
    [InlineData("move the meeting from Monday to Tuesday at 4pm", "change")]
    [InlineData("add a task to my Personal list: call Tom", "Noted: Call Tom – ")]
    [InlineData("add a task to my list: call Tom", "Noted: Call Tom – ")]
    [InlineData("add a task call Tom to my Personal list", "Noted: Call Tom – ")]
    [InlineData("add a task to my shopping list: milk", "shopping list")]
    [InlineData("make a note of the wifi password 1234", "“the wifi password 1234”")]
    public void Vorhaben_ohne_Uhrzeit(string text, string expected)
    {
        var r = En("ben", text);
        English(r);
        Assert.Contains(expected, r.Text, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void Aufgabe_mit_vorangestellter_Liste_landet_dort()
    {
        PimStore.CreateCollection(_fx.Space("dora").Db, PimStore.Calendar, "garden-" + Guid.NewGuid().ToString("N")[..6], "Garden", null, "VTODO");
        PimStore.CreateCollection(_fx.Space("dora").Db, PimStore.Calendar, "club-" + Guid.NewGuid().ToString("N")[..6], "Club", null, "VEVENT");
        var r = En("dora", "add a task to my Garden list: water the roses");
        Assert.Contains("Water the roses", r.Text);
        Assert.Contains("“Garden”", r.Text);
        var e = En("dora", "add an event to my Club calendar tomorrow 3pm training");
        Assert.Contains(" Training – ", e.Text);
        Assert.Contains("“Club”", e.Text);
    }

    [Theory]
    [InlineData("cancel the last one")]
    [InlineData("cancel the last entry")]
    public void Letzten_Eintrag_zuruecknehmen(string text)
    {
        Assert.StartsWith("Noted: ", En("cleo", "task sharpen the pencils").Text);
        var r = En("cleo", text);
        English(r);
        Assert.StartsWith("Undone: ", r.Text);
        Assert.Contains("Sharpen the pencils", r.Text);
    }

    [Fact]
    public void Gericht_kommt_in_den_Essensplan_die_Verabredung_in_den_Kalender()
    {
        var db = _fx.Space("cleo").Db;
        PimStore.EnsureDefaults(db);
        var plan = PimStore.CreateCollection(db, PimStore.Calendar, "meal-" + Guid.NewGuid().ToString("N")[..6], "Food", null, "VEVENT");
        CalendarKinds.Set(db, plan.Id, CalendarKinds.Meal);
        Assert.Contains("“Food”", En("cleo", "tomorrow dinner lasagne").Text);
        Assert.Contains("“Food”", En("cleo", "tomorrow dinner pasta with tomatoes").Text);
        foreach (var text in new[] { "tomorrow dinner party at 8pm", "dinner party tomorrow at 8pm", "tomorrow lunch meeting at 1pm" })
            Assert.DoesNotContain("“Food”", En("cleo", text).Text);
    }

    [Fact]
    public void Zeitraum_in_Tagen_gilt_in_jedem_Monat()
    {
        var en = System.Globalization.CultureInfo.GetCultureInfo("en-GB");
        using (Pukki.InEnglish())
            for (var month = 1; month <= 12; month++)
            {
                var name = en.DateTimeFormat.GetMonthName(month);
                foreach (var text in new[] { $"workshop from 9 to 11 {name}", $"workshop from 9 {name} to 11 {name}", $"workshop 9-11 {name}", $"workshop from 9 to 11 {name} 2031" })
                {
                    var w = PukkiParse.Parse(text, new DateTime(2030, 1, 2, 12, 0, 0));
                    var year = text.EndsWith("2031") ? 2031 : 2030;
                    Assert.Equal((text, new DateOnly(year, month, 9), new DateOnly(year, month, 11), null, "workshop"), (text, w.Date!.Value, w.Until!.Value, w.Start, w.Title));
                }
            }
        var r = En("anna", "holiday from 9 to 11 May");
        English(r);
        Assert.Contains("9 May", r.Text);
        Assert.Contains("11 May", r.Text);
        Assert.StartsWith("Added: ", r.Text);
        using (Pukki.InEnglish()) Assert.Equal("room 3 may be free", PukkiParse.Parse("room 3 may be free", DateTime.Now).Title);
    }

    /// <summary>Einladungen innerhalb von dmOffice und Antworten der Vorsorge schreibt Pukki ohne eigene Fassung je Sprache.</summary>
    [Theory]
    [InlineData("Anna lädt dich ein: „Grillen“ – Montag, 4. März 2030, 10:00–11:00 Uhr, Küche.", "Anna invites you: “Grillen” – Monday, 4 March 2030, 10:00–11:00, Küche.")]
    [InlineData("Anna hat die Einladung zu „Chor“ geändert: ab Montag, 4. März 2030, 10:00–11:00 Uhr (Serie).", "Anna has changed the invitation to “Chor”: from Monday, 4 March 2030, 10:00–11:00 (series).")]
    [InlineData("Anna hat „Chor“ geändert: Montag, 4. März bis Mittwoch, 6. März 2030. Dein Kalender ist schon angepasst.", "Anna has changed “Chor”: Monday, 4 March to Wednesday, 6 March 2030. Your calendar has already been updated.")]
    [InlineData("Anna hat „Chor“ abgesagt. Der Termin ist aus deinem Kalender heraus.", "Anna has cancelled “Chor”. The event has been removed from your calendar.")]
    [InlineData("Anna hat dich aus „Chor“ ausgeladen. Steht der Termin noch in deinem Kalender, kannst du ihn dort löschen.", "Anna has withdrawn your invitation to “Chor”. If the event is still in your calendar, you can delete it there.")]
    [InlineData("Anna hat „Chor“ am Montag, 4. März abgesagt. Die anderen Termine der Serie bleiben.", "Anna has cancelled “Chor” on Monday, 4 March. The other events in the series remain.")]
    [InlineData("Mit Vorbehalt zugesagt – „Chor“ steht in deinem Kalender „Persönlich“. Anna weiß Bescheid.", "Tentatively accepted – “Chor” is in your calendar “Personal”. Anna has been told.")]
    [InlineData("Ben hat mit Vorbehalt zugesagt: „Chor“.", "Ben has tentatively accepted: “Chor”.")]
    public void Einladungen_auf_Englisch(string de, string en) => Assert.Equal(en, Pukki.EnglishText(de));

    /// <summary>Antworten mit Namen, Artikeln und Tagen darin.</summary>
    [Theory]
    [InlineData("Auf der Einkaufsliste „Einkauf“: Käse. Brot und Eier stehen schon auf der Einkaufsliste „Einkauf“.", "On the shopping list “Shopping”: Käse. Brot und Eier are already on the shopping list “Shopping”.")]
    [InlineData("Ja, Milch steht auf der Einkaufsliste „Einkauf“.", "Yes, Milch is on the shopping list “Shopping”.")]
    [InlineData("Nein, Käse steht nicht auf der Einkaufsliste. Soll ich Käse aufschreiben?", "No, Käse is not on the shopping list. Should I add Käse?")]
    [InlineData("Okay, ich habe Tomaten auf die Einkaufsliste „Einkauf“ gesetzt.", "Okay, I've put Tomaten on the shopping list “Shopping”.")]
    [InlineData("Weil ich nicht in den Kühlschrank schauen kann. Milch steht aber auf keiner Einkaufsliste. Soll ich Milch draufsetzen?", "Because I can't look there. Milch is not on any shopping list. Should I add Milch?")]
    [InlineData("Alle Zutaten für „Pfannkuchen“ stehen schon auf der Einkaufsliste „Einkauf“.", "All ingredients for “Pfannkuchen” are already on the shopping list “Shopping”.")]
    [InlineData("Okay, ich erinnere dich am Montag, 28.12., um 18:30 Uhr.", "Okay, I'll remind you on Monday, 28 December, at 18:30.")]
    [InlineData("Zurückgenommen: Termin „Friseur“.", "Undone: event “Friseur”.")]
    [InlineData("Hier sind die Kontaktdaten:\nHilde Berger\n030 123456", "Here are the contact details:\nHilde Berger\n030 123456")]
    [InlineData("Laut Essensplan gibt es morgen Spaghetti.", "According to the meal plan, it's Spaghetti tomorrow.")]
    [InlineData("Muttertag ist am Sonntag, 9. Mai 2027 – noch 136 Tage.", "Mother's Day is on Sunday, 9 May 2027 – 136 days to go.")]
    [InlineData("Eingetragen: 0,3 l getrunken. Heute bisher 1,5 l – dein Ziel von 1,5 l ist geschafft 💧.", "Added: 0.3 l of water. Today so far: 1.5 l – you've reached your goal of 1.5 l 💧.")]
    [InlineData("Heute kamen 3 Mails, 2 davon ungelesen:", "3 mails came in today, 2 unread:")]
    [InlineData("📔 Heute vor 2 Jahren: „Am See“", "📔 2 years ago today: “Am See”")]
    public void Antworten_mit_wechselnden_Teilen(string de, string en)
    {
        using (Pukki.InEnglish())
        {
            Assert.Equal(en, Pukki.EnglishText(de));
            // Zweimal übersetzt (Antwort, dann beim Schreiben in den Chat) ändert nichts mehr
            Assert.Equal(en, Pukki.EnglishText(en));
        }
    }

    /// <summary>
    /// Geht die festen Sätze in Pukkis Quelltext durch: Jeder braucht eine englische Fassung. Sätze mit L(…) und Muster zum
    /// Erkennen der Eingabe zählen nicht; Bruchstücke, die erst mit einem zweiten Teil ein Satz werden, stehen in Parts.
    /// </summary>
    [Fact]
    public void Jeder_feste_Satz_hat_eine_englische_Fassung()
    {
        string[] parts = ["Morgens schicke ich dir", " zu essen?", "oder eine andere Fachkraft.", "Die Telefonseelsorge ist rund", "Bitte sprich mit deiner Hausärztin", "! Was kann ich für dich tun?", "– das ist"];
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null && !Directory.Exists(Path.Combine(dir.FullName, "DmOffice.Server", "Chat"))) dir = dir.Parent;
        Assert.NotNull(dir);
        var german = new Regex(@"\b(der|die|das|den|dem|ist|nicht|kein\w*|ich|du|dir|mir|für|auf|mit|schon|heute|morgen)\b|„|[äöüß]", RegexOptions.IgnoreCase);
        var open = new List<string>();
        var seen = 0;
        using (Pukki.InEnglish())
            foreach (var file in Directory.GetFiles(Path.Combine(dir!.FullName, "DmOffice.Server", "Chat"), "Pukki*.cs"))
            {
                // Die KI-Anweisungen, Wortlisten und die Übersetzung selbst sind keine Antworten
                if (Regex.IsMatch(Path.GetFileName(file), "^Pukki(Ai|English|EnglishMore|Locale|Parse|Words|Arts)\\.cs$")) continue;
                foreach (var line in File.ReadLines(file))
                {
                    if (Regex.IsMatch(line, @"^\s*//|Regex|Rx\b|throw new|log\.")) continue;
                    foreach (Match m in Regex.Matches(line, @"(?<l>L\()?(?<![\w@$])""(?<t>(?:[^""\\]|\\.)*)"""))
                    {
                        var text = m.Groups["t"].Value;
                        if (m.Groups["l"].Success || text.Contains('\\') || text.Split(' ').Length < 3 || !Regex.IsMatch(text, @"[.!?🙂😊👍🎉😄☕😴]$") || !german.IsMatch(text)) continue;
                        if (parts.Any(p => text.StartsWith(p, StringComparison.Ordinal))) continue;
                        seen++;
                        var en = Regex.Replace(Pukki.EnglishText(text), "“[^”]*”", "“”");
                        if (german.IsMatch(en)) open.Add(Path.GetFileName(file) + ": " + text);
                    }
                }
            }
        Assert.True(seen > 100, "Zu wenige Sätze gefunden: " + seen);
        Assert.True(open.Count == 0, "Ohne englische Fassung (PukkiEnglishMore.cs):\n" + string.Join("\n", open));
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
