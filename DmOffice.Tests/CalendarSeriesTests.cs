using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Pim;

namespace DmOffice.Tests;

/// <summary>Änderungen an der ganzen Serie, vorgenommen an einem ihrer Vorkommen: Beginn, Regel und Ausnahmen bleiben erhalten.</summary>
public class CalendarSeriesTests
{
    private readonly UserSpace _space;
    private readonly long _cal;

    public CalendarSeriesTests()
    {
        var dir = Directory.CreateTempSubdirectory("dmserie");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        PimStore.EnsureDefaults(db);
        // Zeitzone: Vorgabe Europe/Berlin
        _space = new UserSpace(new UserRecord { Login = "t" }, db);
        _cal = PimStore.Collections(db, PimStore.Calendar).First().Id;
    }

    /// <summary>Montags 10:00 Berliner Zeit ab 4. Januar 2027</summary>
    private string Weekly(string rule = "FREQ=WEEKLY;COUNT=6") => Save(new EventInput
    {
        Title = "Serie", Location = "Büro", Start = "2027-01-04T09:00:00Z", End = "2027-01-04T10:00:00Z", RRule = rule,
    });

    private string Save(EventInput input)
    {
        input.Calendar = _cal;
        return CalendarModel.SaveEvent(_space, input).Split('/', 2)[1];
    }

    /// <summary>Das Vorkommen vom 18. Januar einzeln: eine Stunde später, anderer Ort</summary>
    private void MoveThird(string uri) => Save(new EventInput
    {
        Uri = uri, Title = "Serie", Location = "Lokal", Start = "2027-01-18T10:00:00Z", End = "2027-01-18T11:30:00Z",
        Scope = "instance", Instance = "2027-01-18T09:00:00Z",
    });

    private List<EventDto> Events(int year = 2027) => CalendarModel.Events(_space,
        new DateTime(year, 1, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(year + 1, 1, 1, 0, 0, 0, DateTimeKind.Utc), [_cal]);

    private string[] Starts() => Events().Select(e => e.Start).ToArray();

    private Component Master(string uri) => Ics.Parse(PimStore.Object(_space.Db, _cal, uri)!.Data).First(r => r.Name == "VCALENDAR")
        .Of("VEVENT").First(e => e.Get("RECURRENCE-ID") == null);

    /// <summary>So schickt die Oberfläche ein geladenes Vorkommen zurück</summary>
    private static EventInput Loaded(EventDto e, bool instance = true) => new()
    {
        Uri = e.Uri, Etag = e.Etag, Title = e.Title, Location = e.Location, Description = e.Description, Start = e.Start, End = e.End, AllDay = e.AllDay,
        Reminder = e.Reminder, Busy = e.Busy, Categories = e.Categories, Instance = instance ? e.RecurrenceId : null,
    };

    private static string[] Mondays(int from, int count, string time) =>
        Enumerable.Range(from, count).Select(i => new DateTime(2027, 1, 4).AddDays(7 * i).ToString("yyyy-MM-dd") + "T" + time + "Z").ToArray();

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Frei_an_einem_spaeteren_Vorkommen_laesst_Beginn_und_Ausnahmen_der_Serie(bool instance)
    {
        var uri = Weekly();
        CalendarModel.DeleteEvent(_space, _cal, uri, "2027-01-11T09:00:00Z");
        var before = Starts();
        var input = Loaded(Events().Last(), instance);
        input.Busy = false;
        Save(input);

        Assert.Equal(5, before.Length);
        Assert.Equal(before, Starts());
        Assert.All(Events(), e => Assert.False(e.Busy));
        Assert.Equal("20270104T100000", Master(uri).Get("DTSTART")!.Value);
        Assert.Equal("FREQ=WEEKLY;COUNT=6", Master(uri).Get("RRULE")!.Value);
        Assert.Equal("20270111T100000", Master(uri).Get("EXDATE")!.Value);
    }

    [Fact]
    public void In_anderen_Kalender_verschieben_nimmt_alle_Vorkommen_mit()
    {
        Weekly();
        var before = Starts();
        var target = PimStore.CreateCollection(_space.Db, PimStore.Calendar, "zweiter", "Zweiter", null, "VEVENT").Id;
        var input = Loaded(Events()[3], instance: false);
        input.MoveTo = target;
        Save(input);
        Assert.Empty(Events());
        Assert.Equal(before, CalendarModel.Events(_space, new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2028, 1, 1, 0, 0, 0, DateTimeKind.Utc), [target])
            .Select(e => e.Start).ToArray());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Verschieben_an_einem_spaeteren_Vorkommen_verschiebt_alle_um_dasselbe(bool instance)
    {
        Weekly();
        var input = Loaded(Events()[4], instance);
        (input.Start, input.End) = ("2027-02-01T11:00:00Z", "2027-02-01T12:00:00Z");
        Save(input);
        Assert.Equal(Mondays(0, 6, "11:00:00"), Starts());
    }

    [Fact]
    public void Verschieben_ueber_die_Zeitumstellung_behaelt_die_Uhrzeit_der_Serie()
    {
        var uri = Weekly("FREQ=WEEKLY");
        // Montag, 22. März (Winterzeit) auf Montag, 29. März (Sommerzeit), beide 10 Uhr
        Save(new EventInput
        {
            Uri = uri, Title = "Serie", Location = "Büro", Start = "2027-03-29T08:00:00Z", End = "2027-03-29T09:00:00Z", Instance = "2027-03-22T09:00:00Z",
        });
        Assert.Equal("20270111T100000", Master(uri).Get("DTSTART")!.Value);
    }

    [Fact]
    public void Unveraenderte_Zeiten_behalten_ihre_Form()
    {
        PimStore.Put(_space.Db, PimStore.Find(_space.Db, _cal)!, "utc.ics", "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:u1\r\nDTSTART:20270104T090000Z\r\n"
            + "DURATION:PT1H\r\nRRULE:FREQ=WEEKLY;COUNT=40\r\nSUMMARY:Serie\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n", zone: _space.Zone);
        var before = Starts();
        var input = Loaded(Events()[30]);
        input.Busy = false;
        Save(input);
        Assert.Equal("20270104T090000Z", Master("utc.ics").Get("DTSTART")!.Value);
        Assert.Equal("PT1H", Master("utc.ics").Get("DURATION")!.Value);
        Assert.Equal(before, Starts());
    }

    [Fact]
    public void Ganztaegige_Serie_behaelt_ihren_Beginn()
    {
        var uri = Save(new EventInput { Title = "Müll", Start = "2027-01-04", End = "2027-01-05", AllDay = true, RRule = "FREQ=WEEKLY;COUNT=5" });
        foreach (var instance in new[] { true, false })
        {
            var input = Loaded(Events()[3], instance);
            input.Title = "Restmüll";
            Save(input);
            Assert.Equal(new[] { "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01" }, Starts());
        }
        // Einen Tag weiter gezogen
        var moved = Loaded(Events()[3]);
        (moved.Start, moved.End) = ("2027-01-26", "2027-01-27");
        Save(moved);
        Assert.Equal(new[] { "2027-01-05", "2027-01-12", "2027-01-19", "2027-01-26", "2027-02-02" }, Starts());
        Assert.Equal("20270105", Master(uri).Get("DTSTART")!.Value);
    }

    [Fact]
    public void Einzeln_geaendertes_Vorkommen_nennt_die_Regel_der_Serie()
    {
        MoveThird(Weekly());
        var over = Events().Single(e => e.Location == "Lokal");
        Assert.Equal("FREQ=WEEKLY;COUNT=6", over.RRule);
        Assert.Equal("2027-01-18T09:00:00Z", over.RecurrenceId);
    }

    [Fact]
    public void Ganztaegig_gemachtes_Vorkommen_behaelt_seinen_Platz_in_der_Serie()
    {
        var uri = Weekly();
        Save(new EventInput { Uri = uri, Title = "Ausflug", Start = "2027-01-18", End = "2027-01-19", AllDay = true, Scope = "instance", Instance = "2027-01-18T09:00:00Z" });
        var over = Events().Single(e => e.AllDay);
        Assert.Equal("2027-01-18T09:00:00Z", over.RecurrenceId);
        // Noch einmal einzeln, dann mit der ganzen Serie gespeichert: keine doppelten Vorkommen, die Serie behält ihre Uhrzeit
        var once = Loaded(over);
        once.Scope = "instance";
        Save(once);
        var all = Loaded(Events().Single(e => e.AllDay));
        all.Busy = false;
        Save(all);
        Assert.Equal(6, Events().Count);
        Assert.Equal("20270104T100000", Master(uri).Get("DTSTART")!.Value);
        Assert.Single(Events(), e => e.AllDay);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Ganze_Serie_an_einem_geaenderten_Vorkommen_uebernimmt_nur_die_Aenderung(bool instance)
    {
        var uri = Weekly();
        MoveThird(uri);
        var before = Starts();
        var input = Loaded(Events().Single(e => e.Location == "Lokal"), instance);
        input.Title = "Neuer Titel";
        // Das Vorkommen hat keine eigene Regel, ein leerer Wert von dort beendet die Serie nicht
        if (instance) input.RRule = "";
        Save(input);

        Assert.Equal(before, Starts());
        Assert.Equal("FREQ=WEEKLY;COUNT=6", Master(uri).Get("RRULE")!.Value);
        Assert.All(Events(), e => Assert.Equal("Neuer Titel", e.Title));
        Assert.Equal("Büro", Master(uri).Text("LOCATION"));
        Assert.Equal("20270104T110000", Master(uri).Get("DTEND")!.Value);
        Assert.Equal("Lokal", Events().Single(e => e.RecurrenceId == "2027-01-18T09:00:00Z").Location);
    }

    [Fact]
    public void Ziehen_eines_geaenderten_Vorkommens_verschiebt_die_Serie_nur_um_den_Zug()
    {
        var uri = Weekly();
        MoveThird(uri);
        var input = Loaded(Events().Single(e => e.Location == "Lokal"));
        (input.Start, input.End) = ("2027-01-18T12:00:00Z", "2027-01-18T13:30:00Z");
        Save(input);

        var starts = Mondays(0, 6, "11:00:00");
        starts[2] = "2027-01-18T12:00:00Z";
        Assert.Equal(starts, Starts());
        Assert.Equal("Büro", Master(uri).Text("LOCATION"));
        Assert.Equal("20270104T130000", Master(uri).Get("DTEND")!.Value);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void Ausdruecklich_entfernte_Wiederholung_macht_einen_Einzeltermin(bool changedOccurrence)
    {
        var uri = Weekly();
        if (changedOccurrence) MoveThird(uri);
        var input = Loaded(Events()[2]);
        input.RRule = "";
        input.DropRule = changedOccurrence;
        Save(input);
        Assert.Null(Master(uri).Get("RRULE"));
        Assert.Equal("20270104T100000", Master(uri).Get("DTSTART")!.Value);
    }

    [Fact]
    public void Nicht_zuordenbare_Zeit_laesst_die_Serie_unveraendert()
    {
        var uri = Weekly("FREQ=WEEKLY;COUNT=2");
        var before = PimStore.Object(_space.Db, _cal, uri)!.Data;
        Assert.Throws<ArgumentException>(() => Save(new EventInput { Uri = uri, Title = "Serie", Start = "2040-01-04T09:00:00Z", End = "2040-01-04T10:00:00Z" }));
        Assert.Equal(before, PimStore.Object(_space.Db, _cal, uri)!.Data);
    }

    private string Import(string lines, string more = "")
    {
        const string uri = "import.ics";
        PimStore.Put(_space.Db, PimStore.Find(_space.Db, _cal)!, uri, "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:u1\r\nSUMMARY:S\r\n" + lines.Replace("|", "\r\n")
            + "\r\nEND:VEVENT\r\n" + more.Replace("|", "\r\n") + "END:VCALENDAR\r\n", zone: _space.Zone);
        return uri;
    }

    private static string Changed(string rid, string start, string end, string title = "Sonder") =>
        $"BEGIN:VEVENT|UID:u1|SUMMARY:{title}|RECURRENCE-ID{rid}|DTSTART{start}|DTEND{end}|END:VEVENT|";

    /// <summary>Ganze Serie an diesem Vorkommen um so viel verschieben</summary>
    private void Drag(EventDto e, TimeSpan by)
    {
        var input = Loaded(e);
        string Move(string t) => e.AllDay ? CalendarModel.ParseIso(t, out _).Add(by).ToString("yyyy-MM-dd") : CalendarModel.ParseIso(t, out _).Add(by).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'");
        (input.Start, input.End) = (Move(e.Start), Move(e.End));
        Save(input);
    }

    [Fact]
    public void Gewoehnliches_Vorkommen_ueberschreibt_kein_dorthin_verschobenes()
    {
        var uri = Weekly("FREQ=WEEKLY;COUNT=4");
        Save(new EventInput
        {
            Uri = uri, Title = "Serie", Location = "Lokal", Description = "wichtig", Start = "2027-01-18T09:00:00Z", End = "2027-01-18T10:30:00Z",
            Scope = "instance", Instance = "2027-01-11T09:00:00Z",
        });
        foreach (var named in new[] { true, false })
        {
            var input = Loaded(Events().Single(e => e.RecurrenceId == "2027-01-18T09:00:00Z"), named);
            input.Busy = false;
            Save(input);
            Assert.Equal(4, Events().Count);
            var moved = Events().Single(e => e.RecurrenceId == "2027-01-11T09:00:00Z");
            Assert.Equal(("Lokal", "wichtig", "2027-01-18T10:30:00Z"), (moved.Location, moved.Description, moved.End));
        }
        Assert.False(Events().First().Busy);
    }

    [Fact]
    public void Serie_mit_Wochentag_wandert_samt_abgesagten_und_geaenderten_Vorkommen()
    {
        var uri = Weekly("FREQ=WEEKLY;BYDAY=MO;COUNT=5");
        CalendarModel.DeleteEvent(_space, _cal, uri, "2027-01-11T09:00:00Z");
        MoveThird(uri);
        Drag(Events().Last(), TimeSpan.FromDays(1));
        Assert.Equal("FREQ=WEEKLY;BYDAY=TU;COUNT=5", Master(uri).Get("RRULE")!.Value);
        // 12.01. bleibt abgesagt, das einzeln geänderte behält seine Zeit
        Assert.Equal(new[] { "2027-01-05T09:00:00Z", "2027-01-18T10:00:00Z", "2027-01-26T09:00:00Z", "2027-02-02T09:00:00Z" }, Starts());
        Assert.Equal("2027-01-19T09:00:00Z", Events().Single(e => e.Location == "Lokal").RecurrenceId);
    }

    [Fact]
    public void Die_unveraendert_mitgeschickte_Regel_wandert_ebenso()
    {
        var uri = Weekly("FREQ=WEEKLY;BYDAY=MO;COUNT=3");
        var input = Loaded(Events()[0]);
        input.RRule = "FREQ=WEEKLY;BYDAY=MO;COUNT=3";
        (input.Start, input.End) = ("2027-01-06T09:00:00Z", "2027-01-06T10:00:00Z");
        Save(input);
        Assert.Equal(new[] { "2027-01-06T09:00:00Z", "2027-01-13T09:00:00Z", "2027-01-20T09:00:00Z" }, Starts());
        Assert.Equal("FREQ=WEEKLY;BYDAY=WE;COUNT=3", Master(uri).Get("RRULE")!.Value);
    }

    /// <summary>
    /// Mehrere Wochentage: Steht der neue Tag schon in der Regel, bleibt sie, und abgesagte und geänderte Vorkommen behalten ihren Tag.
    /// Nur das erste Vorkommen bestimmt den Beginn.
    /// </summary>
    [Theory]
    [InlineData("2026-12-23", 0, 5, "2026-12-28 2026-12-29 2026-12-30")] // Mi → Mo: „erst ab Montag“
    [InlineData("2026-12-23", 0, -2, "2026-12-21 2026-12-22 2026-12-23")] // Mi → Mo davor
    [InlineData("2026-12-23", 1, 1, "2026-12-23 2026-12-24 2026-12-25")] // Do → Fr: Der Versatz führte den Beginn sonst auf Do
    [InlineData("2026-12-25", 1, 1, "2026-12-25 2026-12-28 2026-12-29")] // Mo → Di: Der Versatz führte den Beginn sonst auf Sa
    public void Mehrere_Wochentage_bleiben_wenn_der_neue_Tag_dazugehoert(string begin, int index, int days, string first)
    {
        const string rule = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
        var uri = Save(new EventInput { Title = "Tabletten", Start = begin + "T06:00:00Z", End = begin + "T06:15:00Z", RRule = rule });
        List<EventDto> All() => CalendarModel.Events(_space, new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2027, 1, 31, 0, 0, 0, DateTimeKind.Utc), [_cal]);
        CalendarModel.DeleteEvent(_space, _cal, uri, "2027-01-05T06:00:00Z");
        Save(new EventInput { Uri = uri, Title = "Sonder", Start = "2027-01-07T12:00:00Z", End = "2027-01-07T12:15:00Z", Scope = "instance", Instance = "2027-01-07T06:00:00Z" });
        Drag(All()[index], new TimeSpan(days, 1, 0, 0));

        Assert.Equal(rule, Master(uri).Get("RRULE")!.Value);
        Assert.Equal(first.Split(' '), All().Take(3).Select(e => e.Start[..10]));
        Assert.All(All(), e => Assert.False(CalendarModel.ParseIso(e.Start, out _).DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday));
        Assert.All(All().Where(e => e.Title != "Sonder"), e => Assert.EndsWith("T07:00:00Z", e.Start));
        Assert.DoesNotContain(All(), e => e.Start.StartsWith("2027-01-05"));
        var over = Assert.Single(All(), e => e.Start.StartsWith("2027-01-07"));
        Assert.Equal(("Sonder", "2027-01-07T07:00:00Z"), (over.Title, over.RecurrenceId));
    }

    [Theory]
    [InlineData("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=20270115T090000Z", -1, 3)] // Freitag → Montag nach dem Ende
    [InlineData("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=5", 0, 0.0)]
    [InlineData("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=6", 2, 9)] // Montag → Mittwoch der Woche ohne Termine
    [InlineData("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=6", 1, 5)]
    [InlineData("FREQ=WEEKLY;BYDAY=MO,TH;COUNT=6", 3, 2)] // Donnerstag → Samstag: dreht sich
    [InlineData("FREQ=MONTHLY;BYDAY=1MO;COUNT=6", 1, 1)]
    [InlineData("FREQ=MONTHLY;BYDAY=1MO;COUNT=6", 3, -3)]
    [InlineData("FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1;INTERVAL=2;COUNT=6", 2, 17)]
    [InlineData("FREQ=MONTHLY;BYMONTHDAY=4;COUNT=6", 2, 27)]
    [InlineData("FREQ=MONTHLY;BYMONTHDAY=4;COUNT=6", 2, 28)]
    [InlineData("FREQ=MONTHLY;COUNT=6", 3, -4)]
    [InlineData("FREQ=YEARLY;COUNT=3", 1, 40)]
    [InlineData("FREQ=YEARLY;BYMONTH=1;BYDAY=1MO;COUNT=3", 1, 5)]
    public void Das_gezogene_Vorkommen_steht_wo_es_abgelegt_wurde(string rule, int index, double days)
    {
        List<EventDto> All() => CalendarModel.Events(_space, new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2031, 1, 1, 0, 0, 0, DateTimeKind.Utc), [_cal]);
        var uri = Weekly(rule);
        var before = All();
        var dragged = before[index < 0 ? before.Count + index : index];
        var stored = PimStore.Object(_space.Db, _cal, uri)!.Data;
        try { Drag(dragged, TimeSpan.FromDays(days)); }
        catch (ArgumentException e)
        {
            // Nicht übertragbar: gemeldet und nichts geändert
            Assert.Equal((SeriesMove.NotMovable, stored), (e.Message, PimStore.Object(_space.Db, _cal, uri)!.Data));
            Assert.Contains("UNTIL", rule);
            return;
        }
        var target = CalendarModel.ParseIso(dragged.Start, out _).AddDays(days).ToString("yyyy-MM-dd");
        Assert.Contains(target, All().Select(e => e.Start[..10]));
        Assert.Equal(before.Count, All().Count);
        Assert.Equal(before.Count, All().Select(e => e.Start).Distinct().Count());
    }

    [Theory]
    [InlineData("FREQ=MONTHLY;BYDAY=1MO", "2027-06-07T08:00:00Z", 1, 1, "FREQ=MONTHLY;BYDAY=1TU", "2027-06-01 2027-07-06 2027-08-03")]
    [InlineData("FREQ=MONTHLY;BYMONTHDAY=30", "2027-04-30T08:00:00Z", 1, 2, "FREQ=MONTHLY;BYMONTHDAY=1", "2027-05-01 2027-06-01 2027-07-01")]
    // Der April hat keinen 31.: Die Serie beginnt am nächsten
    [InlineData("FREQ=MONTHLY;BYMONTHDAY=30", "2027-04-30T08:00:00Z", 1, 1, "FREQ=MONTHLY;BYMONTHDAY=31", "2027-05-31 2027-07-31 2027-08-31")]
    public void Monatlich_zaehlt_der_Platz_des_gezogenen_Vorkommens(string rule, string start, int index, int days, string expected, string dates)
    {
        var uri = Save(new EventInput { Title = "S", Start = start, End = start.Replace("T08", "T09"), RRule = rule });
        Drag(Events()[index], TimeSpan.FromDays(days));
        Assert.Equal(expected, Master(uri).Get("RRULE")!.Value);
        Assert.Equal(dates.Split(' '), Starts().Take(3).Select(x => x[..10]));
    }

    [Fact]
    public void Eine_angezeigte_Regel_wird_nicht_umgeschrieben_sondern_abgelehnt()
    {
        var uri = Weekly("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=7");
        var before = PimStore.Object(_space.Db, _cal, uri)!.Data;
        var input = Loaded(Events()[0]);
        input.KeepRule = true;
        (input.Start, input.End) = ("2027-01-09T09:00:00Z", "2027-01-09T10:00:00Z"); // Samstag
        Assert.Equal(SeriesMove.NotMovable, Assert.Throws<ArgumentException>(() => Save(input)).Message);
        Assert.Equal(before, PimStore.Object(_space.Db, _cal, uri)!.Data);
        (input.Start, input.End) = ("2027-01-06T09:00:00Z", "2027-01-06T10:00:00Z");
        Save(input);
        Assert.Equal("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=7", Master(uri).Get("RRULE")!.Value);
        Assert.Equal("2027-01-06T09:00:00Z", Starts()[0]);
    }

    [Fact]
    public void Die_mit_dem_Tag_gewaehlte_Regel_nimmt_abgesagte_mit()
    {
        var uri = Weekly("FREQ=MONTHLY;BYMONTHDAY=4");
        CalendarModel.DeleteEvent(_space, _cal, uri, "2027-02-04T09:00:00Z");
        var input = Loaded(Events()[1]); // 4. März
        (input.Start, input.End, input.RRule) = ("2027-03-07T09:00:00Z", "2027-03-07T10:00:00Z", "FREQ=MONTHLY;BYMONTHDAY=7");
        Save(input);
        Assert.Equal(new[] { "2027-01-07", "2027-03-07", "2027-04-07" }, Starts().Take(3).Select(x => x[..10]));
    }

    [Theory]
    [InlineData("FREQ=YEARLY", "2027-01-18")]
    [InlineData("FREQ=MONTHLY;BYMONTHDAY=18", "2027-01-18")]
    [InlineData("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", "2027-01-04")]
    public void Eine_neu_gewaehlte_Regel_trifft_das_bearbeitete_Vorkommen(string rule, string first)
    {
        var uri = Weekly("FREQ=WEEKLY;BYDAY=MO");
        var input = Loaded(Events()[2]); // 18. Januar
        input.RRule = rule;
        Save(input);
        Assert.Equal(rule, Master(uri).Get("RRULE")!.Value);
        Assert.Equal(first, Starts()[0][..10]);
        Assert.Contains("2027-01-18T09:00:00Z", Starts());
    }

    /// <summary>Jedes Vorkommen wandert um dieselben Tage bzw. auf den neuen Tag im Monat; die Zahl bleibt.</summary>
    [Theory]
    [InlineData("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=7", 1, "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=7", "2027-01-05 2027-01-06 2027-01-07 2027-01-08 2027-01-11 2027-01-12 2027-01-13")]
    [InlineData("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=7", 5, "FREQ=WEEKLY;BYDAY=SA,SU,MO,TU,WE;COUNT=7", "2027-01-09 2027-01-10 2027-01-11 2027-01-12 2027-01-13 2027-01-16 2027-01-17")]
    [InlineData("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;COUNT=4", 1, "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,MO;COUNT=4;WKST=TU", "2027-01-05 2027-01-11 2027-01-19 2027-01-25")]
    [InlineData("FREQ=DAILY;COUNT=3", 2, "FREQ=DAILY;COUNT=3", "2027-01-06 2027-01-07 2027-01-08")]
    [InlineData("FREQ=MONTHLY;BYMONTHDAY=4;COUNT=3", 3, "FREQ=MONTHLY;BYMONTHDAY=7;COUNT=3", "2027-01-07 2027-02-07 2027-03-07")]
    [InlineData("FREQ=MONTHLY;BYMONTHDAY=4;COUNT=3", -5, "FREQ=MONTHLY;BYMONTHDAY=30;COUNT=3", "2026-12-30 2027-01-30 2027-03-30")]
    [InlineData("FREQ=MONTHLY;BYDAY=1MO;COUNT=3", 8, "FREQ=MONTHLY;BYDAY=2TU;COUNT=3", "2027-01-12 2027-02-09 2027-03-09")]
    [InlineData("FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1;COUNT=2", 22, "FREQ=MONTHLY;BYDAY=TU;BYSETPOS=4;COUNT=2", "2027-01-26 2027-02-23")]
    [InlineData("FREQ=YEARLY;COUNT=2", 1, "FREQ=YEARLY;COUNT=2", "2027-01-05 2028-01-05")]
    [InlineData("FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=4;COUNT=2", 30, "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=3;COUNT=2", "2027-02-03 2028-02-03")]
    public void Die_Regel_wandert_mit_dem_Tag(string rule, int days, string expected, string dates)
    {
        var uri = Weekly(rule);
        Drag(Events().First(), TimeSpan.FromDays(days));
        Assert.Equal(expected, Master(uri).Get("RRULE")!.Value);
        Assert.Equal(dates.Split(' '), CalendarModel.Events(_space, new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2029, 1, 1, 0, 0, 0, DateTimeKind.Utc), [_cal])
            .Select(e => e.Start[..10]).ToArray());
    }

    [Theory]
    [InlineData("FREQ=MONTHLY;BYMONTHDAY=4,20", 1, 0)]
    [InlineData("FREQ=MONTHLY;BYMONTHDAY=-28", 1, 0)]
    [InlineData("FREQ=WEEKLY;BYDAY=MO;BYMONTH=1,2", 1, 0)]
    [InlineData("FREQ=DAILY;BYHOUR=10,15", 0, 1)]
    public void Nicht_uebertragbare_Regel_laesst_die_Serie_unveraendert(string rule, int days, int hours)
    {
        var uri = Weekly(rule);
        var before = PimStore.Object(_space.Db, _cal, uri)!.Data;
        var error = Assert.Throws<ArgumentException>(() => Drag(Events().First(), new TimeSpan(days, hours, 0, 0)));
        Assert.Equal(SeriesMove.NotMovable, error.Message);
        Assert.Equal(before, PimStore.Object(_space.Db, _cal, uri)!.Data);
    }

    [Fact]
    public void Monatliche_Serie_ueber_das_Monatsende_behaelt_abgesagte_und_geaenderte()
    {
        var uri = Save(new EventInput { Title = "S", Start = "2027-01-30T09:00:00Z", End = "2027-01-30T10:00:00Z", RRule = "FREQ=MONTHLY;BYMONTHDAY=30;UNTIL=20270730T080000Z" });
        CalendarModel.DeleteEvent(_space, _cal, uri, "2027-04-30T08:00:00Z");
        Save(new EventInput { Uri = uri, Title = "Sonder", Start = "2027-05-30T12:00:00Z", End = "2027-05-30T13:00:00Z", Scope = "instance", Instance = "2027-05-30T08:00:00Z" });
        Assert.Equal(5, Events().Count); // Januar, März, Mai, Juni, Juli
        Drag(Events().First(), TimeSpan.FromDays(3));
        Assert.Equal(new[] { "2027-02-02", "2027-03-02", "2027-04-02", "2027-05-30", "2027-07-02", "2027-08-02" }, Starts().Select(x => x[..10]).ToArray());
        Assert.Equal("2027-06-02T08:00:00Z", Events().Single(e => e.Title == "Sonder").RecurrenceId);
    }

    [Theory]
    [InlineData("DTSTART:20270308T090000Z|DTEND:20270308T100000Z", ":20270405T090000Z", ":20270412T090000Z")]
    [InlineData("DTSTART;TZID=America/New_York:20270308T050000|DURATION:PT1H", ";TZID=America/New_York:20270405T050000", ";TZID=America/New_York:20270412T050000")]
    public void Laengere_Dauer_behaelt_die_Zeitform_der_Serie(string start, string exdate, string rid)
    {
        var uri = Import(start + "|RRULE:FREQ=WEEKLY;COUNT=6|EXDATE" + exdate, Changed(rid, ":20270412T120000Z", ":20270412T130000Z"));
        var before = Starts();
        Assert.Equal(5, before.Length);
        var input = Loaded(Events()[0]);
        input.End = CalendarModel.ParseIso(input.End, out _).AddHours(1).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'");
        Save(input);
        Assert.Equal(before, Starts());
        Assert.Equal(TimeSpan.FromHours(2), CalendarModel.ParseIso(Events()[1].End, out _) - CalendarModel.ParseIso(Events()[1].Start, out _));
        Assert.Equal(start.Split('|')[0], "DTSTART" + (Master(uri).Get("DTSTART")!.Param("TZID") is { } z ? ";TZID=" + z : "") + ":" + Master(uri).Get("DTSTART")!.Value);
        // Verschieben bleibt ebenfalls in der Zone der Serie
        Drag(Events()[0], TimeSpan.FromHours(1));
        Assert.Equal(5, Events().Count);
        Assert.Equal(before[1][..11] + CalendarModel.ParseIso(before[1], out _).AddHours(1).ToString("HH:mm"), Events()[1].Start[..16]);
    }

    [Theory]
    [InlineData("20270125T090000Z", 1, "20270125T100000Z")]
    [InlineData("20270125T090000Z", 24, "20270126T090000Z")]
    public void Das_Ende_der_Wiederholung_wandert_mit(string until, int hours, string expected)
    {
        var uri = Weekly("FREQ=WEEKLY;UNTIL=" + until);
        Assert.Equal(4, Events().Count);
        Drag(Events()[1], TimeSpan.FromHours(hours));
        Assert.Equal(4, Events().Count);
        Assert.Equal("FREQ=WEEKLY;UNTIL=" + expected, Master(uri).Get("RRULE")!.Value);
    }

    [Fact]
    public void Wechsel_zwischen_Uhrzeit_und_ganztaegig_behaelt_abgesagte_und_geaenderte()
    {
        var uri = Weekly("FREQ=WEEKLY;BYDAY=MO;UNTIL=20270125T090000Z");
        CalendarModel.DeleteEvent(_space, _cal, uri, "2027-01-11T09:00:00Z");
        Save(new EventInput { Uri = uri, Title = "Sonder", Start = "2027-01-18T13:00:00Z", End = "2027-01-18T14:00:00Z", Scope = "instance", Instance = "2027-01-18T09:00:00Z" });
        var input = Loaded(Events()[0]);
        (input.Start, input.End, input.AllDay) = ("2027-01-04", "2027-01-05", true);
        Save(input);
        Assert.Equal(new[] { "2027-01-04", "2027-01-18T13:00:00Z", "2027-01-25" }, Starts());
        Assert.Equal("FREQ=WEEKLY;BYDAY=MO;UNTIL=20270125", Master(uri).Get("RRULE")!.Value);

        input = Loaded(Events()[0]);
        (input.Start, input.End, input.AllDay) = ("2027-01-04T07:00:00Z", "2027-01-04T08:00:00Z", false);
        Save(input);
        Assert.Equal(new[] { "2027-01-04T07:00:00Z", "2027-01-18T13:00:00Z", "2027-01-25T07:00:00Z" }, Starts());
        Assert.Equal("2027-01-18T07:00:00Z", Events()[1].RecurrenceId);
    }

    [Fact]
    public void Schwebende_Zeit_gilt_in_der_Zone_des_Benutzers()
    {
        var uri = Import("DTSTART:20270104T100000|DTEND:20270104T110000|RRULE:FREQ=WEEKLY;COUNT=4");
        Assert.Equal(Mondays(0, 4, "09:00:00"), Starts());
        var once = Loaded(Events()[2]);
        (once.Title, once.Scope) = ("Einzeln", "instance");
        Save(once);
        Assert.Equal(4, Events().Count);
        Assert.Equal("Einzeln", Events()[2].Title);
        CalendarModel.DeleteEvent(_space, _cal, uri, Events()[1].RecurrenceId);
        Assert.Equal(3, Events().Count);
        Drag(Events()[0], TimeSpan.FromHours(1));
        Assert.Equal("20270104T110000", Master(uri).Get("DTSTART")!.Value);
        Assert.Null(Master(uri).Get("DTSTART")!.Param("TZID"));
        Assert.Equal(3, Events().Count);
    }

    [Fact]
    public void Entfernte_Wiederholung_macht_aus_geaenderten_Vorkommen_eigene_Termine()
    {
        var uri = Weekly();
        MoveThird(uri);
        var input = Loaded(Events()[0]);
        (input.RRule, input.DropRule) = ("", true);
        Save(input);
        Assert.Equal(new[] { "2027-01-04T09:00:00Z", "2027-01-18T10:00:00Z" }, Starts());
        var single = Events()[1];
        Assert.NotEqual(uri, single.Uri);
        Assert.NotEqual(Events()[0].Uid, single.Uid);
        var change = Loaded(single);
        change.Title = "Sonder neu";
        Save(change);
        Assert.Equal(new[] { "Serie", "Sonder neu" }, Events().Select(e => e.Title).ToArray());
    }

    [Fact]
    public void Mehrere_Termine_ohne_Wiederholung_in_einem_Objekt_bleiben_getrennt()
    {
        var uri = Import("RECURRENCE-ID:20270104T090000Z|DTSTART:20270104T090000Z|DTEND:20270104T100000Z", Changed(":20270118T090000Z", ":20270118T130000Z", ":20270118T140000Z"));
        Assert.Equal(2, Events().Select(e => e.Id).Distinct().Count());
        foreach (var named in new[] { true, false })
        {
            var input = Loaded(Events()[1], named);
            input.Location = "Lokal " + named;
            Save(input);
            Assert.Equal(new[] { null, "Lokal " + named }, Events().Select(e => e.Location).ToArray());
        }
        CalendarModel.DeleteEvent(_space, _cal, uri, Events()[1].RecurrenceId);
        Assert.Equal("S", Assert.Single(Events()).Title);
    }

    /// <summary>Haupttermin ohne Wiederholung und zwei Termine mit RECURRENCE-ID im selben Objekt.</summary>
    private string Beside() => Import("DTSTART:20270104T090000Z|DTEND:20270104T100000Z",
        Changed(":20270111T090000Z", ":20270111T130000Z", ":20270111T140000Z", "Zweiter") + Changed(":20270118T090000Z", ":20270118T130000Z", ":20270118T140000Z", "Dritter"));

    [Fact]
    public void Haupttermin_ohne_Wiederholung_loeschen_laesst_die_uebrigen_stehen()
    {
        var uri = Beside();
        Assert.Null(Events()[0].RecurrenceId);
        CalendarModel.DeleteEvent(_space, _cal, uri, null);
        Assert.Equal(new[] { "Zweiter", "Dritter" }, Events().Select(e => e.Title));
        CalendarModel.DeleteEvent(_space, _cal, uri, Events()[0].RecurrenceId);
        CalendarModel.DeleteEvent(_space, _cal, uri, Assert.Single(Events()).RecurrenceId);
        Assert.Empty(Events());
        // Eine Serie geht weiter als Ganzes
        var series = Weekly();
        MoveThird(series);
        CalendarModel.DeleteEvent(_space, _cal, series, null);
        Assert.Empty(Events());
    }

    /// <summary>Etwa nach Import oder Abgleich: dieselbe Serie in beiden Kalendern unter verschiedenen Namen.</summary>
    [Fact]
    public void Serie_verschieben_ersetzt_dieselbe_Serie_im_Zielkalender_auch_unter_anderem_Namen()
    {
        var uri = Weekly();
        var target = PimStore.Find(_space.Db, Second())!;
        var data = PimStore.Object(_space.Db, _cal, uri)!.Data;
        PimStore.Put(_space.Db, target, "anders.ics", data.Replace("SUMMARY:Serie", "SUMMARY:Früher"));

        Assert.Equal("anders.ics", CalendarModel.PutMoved(_space.Db, target, uri, data, TimeZoneInfo.Utc));
        var there = Assert.Single(PimStore.Objects(_space.Db, target.Id));
        Assert.Equal("anders.ics", there.Uri);
        Assert.Contains("SUMMARY:Serie", there.Data);
        Assert.Equal(6, In(_space, target.Id).Count);
    }

    [Theory]
    [InlineData(0, "S", "Zweiter Dritter")]
    [InlineData(1, "Zweiter", "S Dritter")]
    public void In_anderen_Kalender_geht_nur_der_gemeinte_Termin(int index, string moved, string rest)
    {
        Beside();
        var target = PimStore.CreateCollection(_space.Db, PimStore.Calendar, "zweiter", "Zweiter", null, "VEVENT").Id;
        var input = Loaded(Events()[index]);
        (input.MoveTo, input.Location) = (target, "Büro");
        Save(input);
        Assert.Equal(rest.Split(' '), Events().Select(e => e.Title));
        var there = Assert.Single(CalendarModel.Events(_space, new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2028, 1, 1, 0, 0, 0, DateTimeKind.Utc), [target]));
        Assert.Equal((moved, "Büro"), (there.Title, there.Location));
    }

    private static List<EventDto> In(UserSpace space, long cal) => CalendarModel.Events(space,
        new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2028, 1, 1, 0, 0, 0, DateTimeKind.Utc), [cal]);

    private long Second() => PimStore.CreateCollection(_space.Db, PimStore.Calendar, "zweiter", "Zweiter", null, "VEVENT").Id;

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void Nur_ein_Vorkommen_in_anderen_Kalender_laesst_die_Serie_stehen(bool instance)
    {
        var uri = Weekly();
        var target = Second();
        var input = Loaded(Events()[3], instance);
        (input.Scope, input.MoveTo, input.Description) = ("instance", target, "Nur dieses Mal");
        Save(input);

        Assert.Equal(Mondays(0, 3, "09:00:00").Concat(Mondays(4, 2, "09:00:00")), Starts());
        Assert.All(Events(), e => Assert.Null(e.Description));
        Assert.Equal("20270125T100000", Master(uri).Get("EXDATE")!.Value);
        Assert.Equal("FREQ=WEEKLY;COUNT=6", Master(uri).Get("RRULE")!.Value);
        var one = Assert.Single(In(_space, target));
        Assert.Equal(("2027-01-25T09:00:00Z", "2027-01-25T10:00:00Z", "Serie", "Nur dieses Mal"), (one.Start, one.End, one.Title, one.Description));
        Assert.False(one.Recurring);
        Assert.Null(one.RecurrenceId);
        Assert.NotEqual(Master(uri).Text("UID"), one.Uid);
        // Im Zielkalender liegt von der Serie nichts
        var data = Assert.Single(PimStore.Objects(_space.Db, target)).Data;
        Assert.DoesNotContain("RRULE:FREQ=WEEKLY", data);
        Assert.DoesNotContain("RECURRENCE-ID", data);
    }

    [Fact]
    public void Einzeln_geaendertes_Vorkommen_geht_mit_seinen_Abweichungen_in_den_anderen_Kalender()
    {
        var uri = Weekly();
        MoveThird(uri);
        var target = Second();
        var input = Loaded(Events().Single(e => e.Location == "Lokal"));
        (input.Scope, input.MoveTo) = ("instance", target);
        Save(input);

        Assert.Equal(Mondays(0, 2, "09:00:00").Concat(Mondays(3, 3, "09:00:00")), Starts());
        Assert.DoesNotContain("RECURRENCE-ID", PimStore.Object(_space.Db, _cal, uri)!.Data);
        var one = Assert.Single(In(_space, target));
        Assert.Equal(("2027-01-18T10:00:00Z", "2027-01-18T11:30:00Z", "Lokal"), (one.Start, one.End, one.Location));

        // Zurückgelegt steht er neben der Serie, ohne sie zu ersetzen
        var back = Loaded(one);
        (back.Calendar, back.MoveTo) = (target, _cal);
        CalendarModel.SaveEvent(_space, back);
        Assert.Equal(6, Events().Count);
        Assert.Empty(In(_space, target));
    }

    [Fact]
    public void Ein_Vorkommen_einer_ganztaegigen_Serie_in_anderen_Kalender_mit_neuem_Tag()
    {
        var uri = Save(new EventInput { Title = "Müll", Start = "2027-01-04", End = "2027-01-05", AllDay = true, RRule = "FREQ=WEEKLY;COUNT=3" });
        var target = Second();
        var input = Loaded(Events()[1]);
        (input.Scope, input.MoveTo, input.Start, input.End) = ("instance", target, "2027-01-12", "2027-01-13");
        Save(input);
        Assert.Equal(new[] { "2027-01-04", "2027-01-18" }, Starts());
        Assert.Equal("20270111", Master(uri).Get("EXDATE")!.Value);
        Assert.Equal("2027-01-12", Assert.Single(In(_space, target)).Start);
    }

    [Fact]
    public void Veralteter_Stand_legt_kein_Vorkommen_in_den_anderen_Kalender()
    {
        var uri = Weekly();
        var target = Second();
        var input = Loaded(Events()[1]);
        (input.Scope, input.MoveTo) = ("instance", target);
        MoveThird(uri);
        Assert.Throws<PreconditionFailedException>(() => Save(input));
        Assert.Empty(In(_space, target));
        Assert.Equal(6, Events().Count);
    }

    private static string[] TitlesIn(UserSpace space, long cal) => CalendarModel.Events(space,
        new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2028, 1, 1, 0, 0, 0, DateTimeKind.Utc), [cal]).Select(e => e.Title).ToArray();

    /// <summary>Den Termin mit diesem Titel in einen anderen Kalender legen</summary>
    private void MoveTo(long from, long to, string title)
    {
        var e = CalendarModel.Events(_space, new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2028, 1, 1, 0, 0, 0, DateTimeKind.Utc), [from]).First(e => e.Title == title);
        var input = Loaded(e);
        (input.Calendar, input.MoveTo) = (from, to);
        CalendarModel.SaveEvent(_space, input);
    }

    [Theory]
    [InlineData("S", "Zweiter", "Dritter")]
    [InlineData("Dritter", "Zweiter", "S")]
    public void Nacheinander_in_denselben_Kalender_verschoben_bleiben_alle_Termine(string first, string second, string third)
    {
        Beside();
        var target = PimStore.CreateCollection(_space.Db, PimStore.Calendar, "zweiter", "Zweiter", null, "VEVENT").Id;
        MoveTo(_cal, target, first);
        MoveTo(_cal, target, second);
        Assert.Equal(new[] { first, second }.Order(), TitlesIn(_space, target).Order());
        Assert.Equal(new[] { third }, TitlesIn(_space, _cal));
        MoveTo(_cal, target, third);
        Assert.Equal(new[] { "S", "Zweiter", "Dritter" }, TitlesIn(_space, target));
        Assert.Empty(TitlesIn(_space, _cal));
    }

    [Theory]
    [InlineData("S")]
    [InlineData("Zweiter")]
    public void Hin_und_zurueck_verschoben_bleiben_alle_Termine(string title)
    {
        var uri = Beside();
        var target = PimStore.CreateCollection(_space.Db, PimStore.Calendar, "zweiter", "Zweiter", null, "VEVENT").Id;
        MoveTo(_cal, target, title);
        MoveTo(target, _cal, title);
        Assert.Equal(new[] { "S", "Zweiter", "Dritter" }, TitlesIn(_space, _cal));
        Assert.Empty(TitlesIn(_space, target));
        Assert.Equal(uri, Assert.Single(PimStore.Objects(_space.Db, _cal)).Uri);
    }

    [Fact]
    public void Verschoben_neben_eine_Serie_mit_derselben_Kennung_bleibt_beides()
    {
        Beside();
        var target = PimStore.CreateCollection(_space.Db, PimStore.Calendar, "zweiter", "Zweiter", null, "VEVENT").Id;
        MoveTo(_cal, target, "S");
        // Im neuen Kalender wird aus dem Termin eine Serie
        var input = Loaded(CalendarModel.Events(_space, new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2028, 1, 1, 0, 0, 0, DateTimeKind.Utc), [target]).Single());
        (input.Calendar, input.RRule) = (target, "FREQ=WEEKLY;COUNT=3");
        CalendarModel.SaveEvent(_space, input);
        MoveTo(_cal, target, "Zweiter");
        Assert.Equal(new[] { "S", "S", "S", "Zweiter" }, TitlesIn(_space, target).Order());
        // Und die Serie zurück neben den letzten einzelnen
        MoveTo(target, _cal, "S");
        Assert.Equal(new[] { "Dritter", "S", "S", "S" }, TitlesIn(_space, _cal).Order());
        Assert.Equal(new[] { "Zweiter" }, TitlesIn(_space, target));
    }

    [Fact]
    public void Ein_anderer_Termin_gleichen_Namens_im_Zielkalender_bleibt()
    {
        var uri = Weekly("");
        var dest = PimStore.CreateCollection(_space.Db, PimStore.Calendar, "zweiter", "Zweiter", null, "VEVENT");
        PimStore.Put(_space.Db, dest, uri, "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:fremd\r\nSUMMARY:Fremd\r\nDTSTART:20270105T090000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
        MoveTo(_cal, dest.Id, "Serie");
        Assert.Equal(new[] { "Serie", "Fremd" }, TitlesIn(_space, dest.Id));
    }

    [Fact]
    public void Geht_ein_Termin_in_eine_andere_Datenbank_bleibt_der_Rest()
    {
        var uri = Beside();
        var (data, rest) = CalendarModel.PartFor(PimStore.Object(_space.Db, _cal, uri)!.Data, Loaded(Events()[0]), _space.Zone);
        Assert.Contains("SUMMARY:S\r\n", data);
        Assert.DoesNotContain("RECURRENCE-ID", data);
        Assert.Equal(new[] { "Zweiter", "Dritter" }, rest!.Of("VEVENT").Select(e => e.Text("SUMMARY")));
    }

    [Fact]
    public void Serie_ohne_ausrechenbare_Vorkommen_nennt_ihren_Beginn_als_Vorkommen()
    {
        // Suche: Die Serie endete vor mehr als fünf Jahren
        var uri = Weekly("FREQ=WEEKLY;COUNT=3");
        EventDto Hit() => Assert.Single(CalendarModel.Search(_space, [_cal], "Serie", new DateTime(2040, 1, 1, 0, 0, 0, DateTimeKind.Utc)));
        Assert.Equal("2027-01-04T09:00:00Z", Hit().RecurrenceId);
        CalendarModel.DeleteEvent(_space, _cal, uri, Hit().RecurrenceId);
        Assert.Equal(2, Events().Count);
        // Der Beginn ist jetzt abgesagt: Der Treffer steht für kein bestimmtes Vorkommen mehr
        Assert.Null(Hit().RecurrenceId);

        CalendarModel.DeleteEvent(_space, _cal, uri, null);
        Import("DTSTART:20270104T090000Z|DTEND:20270104T100000Z|RRULE:FREQ=SECONDLY");
        Assert.Equal("2027-01-04T09:00:00Z", Assert.Single(Events()).RecurrenceId);
    }
}
