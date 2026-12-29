using DmOffice.Core;
using DmOffice.Mail;
using DmOffice.Pim;
using MimeKit;

namespace DmOffice.Tests;

public class SmartMailTests
{
    private static readonly TimeZoneInfo Berlin = DmOffice.Dav.Ics.Zone("Europe/Berlin")!;
    // Mittwoch, 21.10.2026, 9:00 Berlin
    private static readonly DateTime Now = new(2026, 10, 21, 7, 0, 0, DateTimeKind.Utc);

    private static MimeMessage Mail(string from, string fromName, string subject, string? html = null, string? text = null, DateTime? date = null)
    {
        var m = new MimeMessage();
        m.From.Add(new MailboxAddress(fromName, from));
        m.To.Add(new MailboxAddress("Alex", "alex@beispiel.de"));
        m.Subject = subject;
        m.Date = date ?? Now;
        var b = new BodyBuilder { HtmlBody = html, TextBody = text };
        m.Body = b.ToMessageBody();
        return m;
    }

    [Fact]
    public void Schema_Paket_Flug_Hotel()
    {
        var html = """
            <html><head><script type="application/ld+json">
            [{"@context":"http://schema.org","@type":"ParcelDelivery","expectedArrivalFrom":"2026-10-23T10:00:00+02:00","expectedArrivalUntil":"2026-10-23T14:00:00+02:00",
              "carrier":{"@type":"Organization","name":"DHL"},"trackingNumber":"JJD000390012345678","partOfOrder":{"@type":"Order","orderNumber":"302-1","merchant":{"@type":"Organization","name":"Elektro Sommer"}}},
             {"@context":"http://schema.org","@type":"FlightReservation","reservationNumber":"XB12CD","reservationFor":{"@type":"Flight","flightNumber":"123","airline":{"@type":"Airline","name":"Lufthansa","iataCode":"LH"},
              "departureAirport":{"@type":"Airport","name":"Frankfurt","iataCode":"FRA"},"departureTime":"2026-11-05T08:30:00+01:00","arrivalAirport":{"@type":"Airport","name":"Berlin","iataCode":"BER"},"arrivalTime":"2026-11-05T09:40:00+01:00"}},
             {"@context":"http://schema.org","@type":"LodgingReservation","reservationNumber":"H-77","reservationFor":{"@type":"LodgingBusiness","name":"Hotel Am See","address":{"streetAddress":"Seeweg 1","addressLocality":"Berlin"}},
              "checkinDate":"2026-11-05","checkoutDate":"2026-11-07"}]
            </script></head><body>Ihre Bestellung</body></html>
            """;
        var items = SmartMail.Extract(Mail("shop@sommer.example", "Shop", "Bestellung", html), Berlin, Now);
        Assert.Equal(new[] { "parcel", "flight", "hotel" }, items.Select(i => i.Kind));
        var p = items[0];
        Assert.Equal("📦 Paket von Elektro Sommer", p.Title);
        Assert.False(p.AllDay);
        Assert.Equal(new DateTime(2026, 10, 23, 8, 0, 0, DateTimeKind.Utc), p.Start);
        Assert.Equal("✈ Flug LH123 FRA → BER", items[1].Title);
        Assert.True(items[2].AllDay);
        Assert.Equal(new DateTime(2026, 11, 7), items[2].End);
    }

    [Fact]
    public void DHL_mit_Zeitfenster_heute()
    {
        var it = SmartMail.Extract(Mail("noreply@dhl.de", "DHL Paket", "Ihre Sendung kommt heute",
            text: "Hallo Alex, Ihre Sendung 00340434161234567890 kommt heute zwischen 10:30 und 13:30 Uhr."), Berlin, Now).Single();
        Assert.False(it.AllDay);
        Assert.Equal(new DateTime(2026, 10, 21, 8, 30, 0, DateTimeKind.Utc), it.Start);
        Assert.Equal(new DateTime(2026, 10, 21, 11, 30, 0, DateTimeKind.Utc), it.End);
        Assert.Equal("parcel:00340434161234567890", it.Key);
    }

    [Fact]
    public void Scan_liest_auch_Ordner_der_Catchall_Aliase()
    {
        var dir = Directory.CreateTempSubdirectory("dmsmart");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        var space = new UserSpace(new UserRecord { Login = "t" }, db);
        var acc = new MailAccount { Id = "a", Email = "ich@x.de", ImapHost = "imap.x.de" };
        space.UpdateSettings(s => s.MailAccounts.Add(acc));
        MailStore.ReplaceFolders(db, "a", [("INBOX", "INBOX", "/", "inbox", true), ("x_de", "x_de", "/", null, true), ("x_de/shop", "shop", "/", null, true)]);
        CatchallAliases.Save(db, new CatchallAliases.Config { Domains = ["x.de"], Account = "a" }, space.Settings.MailAccounts);
        var alias = CatchallAliases.Create(db, CatchallAliases.Load(db), "shop", "x.de", null);
        CatchallAliases.SetFolder(db, alias.Address, "x_de/shop");
        // Mail an den Alias liegt direkt in dessen Ordner, nicht im Posteingang
        var m = Mail("noreply@dhl.de", "DHL Paket", "Ihre Sendung kommt heute",
            text: "Hallo, Ihre Sendung 00340434161234567890 kommt heute zwischen 10:30 und 13:30 Uhr.", date: DateTime.UtcNow);
        m.MessageId = "alias-1@x.de";
        db.Exec("INSERT INTO mail(account,folder,uid,message_id,subject,from_name,from_addr,date,size) VALUES('a','x_de/shop',1,$m,'s','DHL','noreply@dhl.de',$d,100)",
            ("$m", m.MessageId), ("$d", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
        using var ms = new MemoryStream();
        m.WriteTo(ms);
        MailStore.StoreRaw(db, "a", "x_de/shop", 1, ms.ToArray(), m);

        Assert.Equal(1, SmartMail.Scan(space, acc));
    }

    // [feature:smarthold]
    private static (UserSpace Space, MailAccount Account) Inbox()
    {
        var dir = Directory.CreateTempSubdirectory("dmsmart");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        var space = new UserSpace(new UserRecord { Login = "t" }, db);
        var acc = new MailAccount { Id = "a", Email = "ich@x.de", ImapHost = "imap.x.de" };
        space.UpdateSettings(s => s.MailAccounts.Add(acc));
        MailStore.ReplaceFolders(db, "a", [("INBOX", "INBOX", "/", "inbox", true)]);
        return (space, acc);
    }

    private static MimeMessage Parcel(UserSpace space, uint uid, string text = "", double? spam = null, uint? number = null)
    {
        var m = Mail("noreply@dhl.de", "DHL Paket", "Ihre Sendung kommt heute",
            html: $"<p>Hallo, Ihre Sendung 0034043416123456789{number ?? uid} kommt heute zwischen 10:30 und 13:30 Uhr.</p>{text}", date: DateTime.UtcNow);
        m.MessageId = $"paket-{uid}@x.de";
        space.Db.Exec("INSERT INTO mail(account,folder,uid,message_id,subject,from_name,from_addr,date,size) VALUES('a','INBOX',$u,$m,'s','DHL','noreply@dhl.de',$d,100)",
            ("$u", (long)uid), ("$m", m.MessageId), ("$d", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
        using var ms = new MemoryStream();
        m.WriteTo(ms);
        MailStore.StoreRaw(space.Db, "a", "INBOX", uid, ms.ToArray(), m);
        if (spam is double s) MailStore.SetSpamScore(space.Db, "a", "INBOX", uid, s);
        return m;
    }

    private static int Entries(UserSpace space) => PimStore.Objects(space.Db, SmartMail.CalendarFor(space.Db).Id).Count();

    [Fact]
    public void Unsicher_kein_Eintrag_bis_Kein_Junk()
    {
        var (space, acc) = Inbox();
        Parcel(space, 1, spam: 0.85);
        Parcel(space, 2, spam: 0.1);
        Assert.Equal(1, SmartMail.Scan(space, acc)); // nur die unauffällige
        Assert.Equal(0, SmartMail.Scan(space, acc)); // zurückgehalten, nicht bei jedem Abgleich neu geprüft
        Assert.Equal(0, SmartMail.Confirmed(space)); // immer noch unsicher
        Assert.Equal(1, Entries(space));
        MailStore.SetSpamScore(space.Db, "a", "INBOX", 1, 0); // „Kein Junk“
        Assert.Equal(1, SmartMail.Confirmed(space));
        Assert.Equal(2, Entries(space));
        Assert.Equal(0, SmartMail.Confirmed(space));
    }

    [Fact]
    public void Betrugshinweis_kein_Eintrag_bis_Kein_Betrug()
    {
        var (space, acc) = Inbox();
        // Angezeigt wird die Bank, der Link führt woandershin
        var m = Parcel(space, 1, "<p><a href=\"https://konto.boese.example/login\">www.sparkasse.de</a></p>", spam: 0.1);
        Assert.NotEmpty(PhishCheck.Check(space, acc, m));
        Assert.Equal(0, SmartMail.Scan(space, acc));
        Assert.Equal(0, Entries(space));
        PhishDismissed.Mark(space.Db, MailVirus.KeyOf(m, "a", "INBOX", 1)); // „Kein Betrug“
        Assert.Equal(1, SmartMail.Confirmed(space));
        Assert.Equal(1, Entries(space));
    }

    [Fact]
    public void Kein_Betrug_gibt_Junk_und_Virenfund_nicht_frei()
    {
        var (space, acc) = Inbox();
        var junk = Parcel(space, 1, spam: 0.97);
        var virus = Parcel(space, 2, spam: 0.1);
        MailVirus.Mark(space.Db, MailVirus.KeyOf(virus, "a", "INBOX", 2), "EICAR");
        Assert.Equal(0, SmartMail.Scan(space, acc));
        PhishDismissed.Mark(space.Db, MailVirus.KeyOf(junk, "a", "INBOX", 1));
        PhishDismissed.Mark(space.Db, MailVirus.KeyOf(virus, "a", "INBOX", 2));
        Assert.Equal(0, SmartMail.Confirmed(space));
        Assert.Equal(0, Entries(space));
    }

    [Fact]
    public void Rueckgaengig_nimmt_den_durch_die_Bestaetigung_entstandenen_Eintrag_zurueck()
    {
        var (space, acc) = Inbox();
        Parcel(space, 1, spam: 0.85);
        Parcel(space, 2, spam: 0.1);
        SmartMail.Scan(space, acc);
        MailStore.SetSpamScore(space.Db, "a", "INBOX", 1, 0);
        Assert.Equal(1, SmartMail.Confirmed(space));
        // Der Eintrag der anderen Mail entstand ohne Bestätigung
        Assert.Equal(0, SmartMail.Unconfirmed(space, "a", ["paket-2@x.de"]));
        MailStore.SetSpamScore(space.Db, "a", "INBOX", 1, 0.85);
        Assert.Equal(1, SmartMail.Unconfirmed(space, "a", ["paket-1@x.de"]));
        Assert.Equal(1, Entries(space));
        Assert.Equal(0, SmartMail.Scan(space, acc));
        Assert.Equal(0, SmartMail.Unconfirmed(space, "a", ["paket-1@x.de"]));
        // Wieder bestätigt: Der Eintrag kommt wieder
        MailStore.SetSpamScore(space.Db, "a", "INBOX", 1, 0);
        Assert.Equal(1, SmartMail.Confirmed(space));
        Assert.Equal(2, Entries(space));
    }

    [Fact]
    public void Rueckgaengig_laesst_geaenderte_und_aeltere_Eintraege_stehen()
    {
        var (space, acc) = Inbox();
        var coll = SmartMail.CalendarFor(space.Db);
        // Vom Benutzer geändert: bleibt, auch nach einer weiteren Bestätigung
        Parcel(space, 1, spam: 0.85);
        SmartMail.Scan(space, acc);
        MailStore.SetSpamScore(space.Db, "a", "INBOX", 1, 0);
        SmartMail.Confirmed(space);
        var mine = Assert.Single(PimStore.Objects(space.Db, coll.Id));
        PimStore.Put(space.Db, coll, mine.Uri, mine.Data.Replace("SUMMARY:", "SUMMARY:Mein "));
        Assert.Equal(0, SmartMail.Unconfirmed(space, "a", ["paket-1@x.de"]));
        SmartMail.Confirmed(space);
        Assert.Contains("SUMMARY:Mein ", Assert.Single(PimStore.Objects(space.Db, coll.Id)).Data);

        // Der Eintrag stammte aus einer anderen Mail zur selben Sendung: danach steht wieder deren Fassung da
        Parcel(space, 2, spam: 0.1);
        SmartMail.Scan(space, acc);
        var before = PimStore.Objects(space.Db, coll.Id).Single(o => o.Uri != mine.Uri);
        space.Db.Exec("UPDATE objects SET data=$d WHERE id=$i", ("$i", before.Id), // die frühere Mail kam gestern
            ("$d", System.Text.RegularExpressions.Regex.Replace(before.Data, @"X-DM-MAIL-DATE:\d{8}", "X-DM-MAIL-DATE:" + DateTime.UtcNow.AddDays(-1).ToString("yyyyMMdd"))));
        before = PimStore.Object(space.Db, coll.Id, before.Uri)!;
        Parcel(space, 3, spam: 0.85, number: 2);
        SmartMail.Scan(space, acc);
        MailStore.SetSpamScore(space.Db, "a", "INBOX", 3, 0);
        SmartMail.Confirmed(space);
        Assert.Contains("paket-3", PimStore.Object(space.Db, coll.Id, before.Uri)!.Data.Replace("\r\n ", ""));
        Assert.Equal(1, SmartMail.Unconfirmed(space, "a", ["paket-3@x.de"]));
        Assert.Equal(before.Data, PimStore.Object(space.Db, coll.Id, before.Uri)!.Data);
    }

    [Theory, InlineData(false), InlineData(true)]
    public void Mehrere_Termine_einer_Mail_Rueckgaengig_und_wieder_bestaetigt(bool deleted)
    {
        var (space, acc) = Inbox();
        var coll = SmartMail.CalendarFor(space.Db);
        string Flight(string number, int days) => $$$"""
            <script type="application/ld+json">{"@context":"http://schema.org","@type":"FlightReservation","reservationNumber":"XB12CD","reservationFor":{"@type":"Flight","flightNumber":"{{{number}}}","airline":{"@type":"Airline","name":"Lufthansa","iataCode":"LH"},
            "departureAirport":{"@type":"Airport","name":"Frankfurt","iataCode":"FRA"},"departureTime":"{{{DateTime.UtcNow.AddDays(days):yyyy-MM-dd}}}T08:30:00Z","arrivalAirport":{"@type":"Airport","name":"Berlin","iataCode":"BER"},"arrivalTime":"{{{DateTime.UtcNow.AddDays(days):yyyy-MM-dd}}}T09:40:00Z"}}</script>
            """;
        var m = Mail("info@reise.example", "Reise", "Buchung", html: $"<html><head>{Flight("123", 5)}{Flight("456", 9)}</head><body>Buchung</body></html>", date: DateTime.UtcNow);
        m.MessageId = "reise-1@x.de";
        space.Db.Exec("INSERT INTO mail(account,folder,uid,message_id,subject,from_name,from_addr,date,size) VALUES('a','INBOX',1,$m,'s','Reise','info@reise.example',$d,100)",
            ("$m", m.MessageId), ("$d", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
        using var ms = new MemoryStream();
        m.WriteTo(ms);
        MailStore.StoreRaw(space.Db, "a", "INBOX", 1, ms.ToArray(), m);
        MailStore.SetSpamScore(space.Db, "a", "INBOX", 1, 0.85);
        SmartMail.Scan(space, acc);
        Assert.Equal(0, Entries(space));

        void Confirm(double score = 0) { MailStore.SetSpamScore(space.Db, "a", "INBOX", 1, score); SmartMail.Confirmed(space); }
        Confirm();
        Assert.Equal(2, Entries(space));
        // Den Hinflug hat der Benutzer geändert oder gelöscht: Nur der Rückflug geht und kommt wieder, auch beim zweiten Mal
        var mine = PimStore.Objects(space.Db, coll.Id).Single(o => o.Data.Contains("LH123"));
        if (deleted) PimStore.Delete(space.Db, coll, mine.Uri);
        else PimStore.Put(space.Db, coll, mine.Uri, mine.Data.Replace("SUMMARY:", "SUMMARY:Mein "));
        var kept = deleted ? 0 : 1;
        for (var i = 0; i < 2; i++)
        {
            Assert.Equal(1, SmartMail.Unconfirmed(space, "a", ["reise-1@x.de"]));
            Assert.Equal(kept, Entries(space));
            Confirm(0.85); // noch unsicher: bleibt zurückgehalten
            Assert.Equal(kept, Entries(space));
            Confirm();
            Assert.Equal(kept + 1, Entries(space));
            Assert.Equal(kept, PimStore.Objects(space.Db, coll.Id).Count(o => o.Data.Contains("SUMMARY:Mein ")));
        }
    }

    [Fact]
    public void Aus_Junk_bestaetigt_entsteht_der_Eintrag_erst_im_Posteingang_und_laesst_sich_zuruecknehmen()
    {
        var (space, acc) = Inbox();
        SmartMail.Release(space, "a", "paket-1@x.de");
        Parcel(space, 1, spam: 0);
        Assert.Equal(1, SmartMail.Scan(space, acc));
        Assert.Equal(1, SmartMail.Unconfirmed(space, "a", ["paket-1@x.de"]));
        Assert.Equal(0, Entries(space));
    }

    // [/feature:smarthold]
    [Fact]
    public void Amazon_ueber_Alias_mit_Datum()
    {
        // Weitergeleitet ueber einen Wegwerf-Alias: Absenderadresse fremd, "DHL"/"Amazon" in Name und Betreff
        var it = SmartMail.Extract(Mail("amazon.de@alias.example", "DHL Zustell-Update - dhl.de", "Ihre Amazon Sendung kommt am Freitag",
            text: "Voraussichtliche Zustellung: Freitag, 23. Oktober"), Berlin, Now).Single();
        Assert.True(it.AllDay);
        Assert.Equal(new DateTime(2026, 10, 23), it.Start.Date);
        Assert.Contains("Amazon", it.Title);
    }

    [Fact]
    public void Zugestellt_und_normale_Mails_ignorieren()
    {
        Assert.Empty(SmartMail.Extract(Mail("noreply@dhl.de", "DHL", "Ihre Sendung wurde zugestellt", text: "Zugestellt am 20.10."), Berlin, Now));
        Assert.Empty(SmartMail.Extract(Mail("jana@example.org", "Jana", "Lieferung Getränke am Samstag", text: "Kommt morgen um 10"), Berlin, Now));
    }

    [Fact]
    public void Eintragen_ersetzt_gleiche_Sendung()
    {
        var dir = Directory.CreateTempSubdirectory("dmsmart");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        var space = new UserSpace(new UserRecord { Login = "t" }, db);
        var a = new SmartItem("parcel", "parcel:123", "📦 Paket (DHL)", new DateTime(2026, 10, 22), new DateTime(2026, 10, 23), true, null, null);
        var cal = SmartMail.Upsert(space, a, null);
        SmartMail.Upsert(space, a with { Start = new DateTime(2026, 10, 24), End = new DateTime(2026, 10, 25) }, null);
        var objs = PimStore.Objects(db, cal);
        Assert.Single(objs);
        Assert.Contains("20261024", objs[0].Data);
        Assert.True(SmartMail.InCalendar(db, a));
    }

    [Fact]
    public void Mehrere_Mails_zur_selben_Bestellung_ein_Termin()
    {
        // Amazon über SimpleLogin: „Versandt“, dann „In Zustellung“ mit Zeitfenster - beide mit Bestellnummer
        MimeMessage Amazon(string subject, string text, DateTime date) =>
            Mail("shipment-tracking_at_amazon_de_abcdef@simplelogin.co", "Amazon.de - shipment-tracking at amazon.de", subject, text: text, date: date);
        var shipped = SmartMail.Extract(Amazon("Versandt: „CREAPROOF® Creatin Monohydrat…“", "Bestellnr. 302-1234567-7654321\nLieferung voraussichtlich am 22.10.", Now.AddHours(-20)), Berlin, Now).Single();
        var today = SmartMail.Extract(Amazon("In Zustellung: „CREAPROOF® Creatin Monohydrat…“", "Bestellnr. 302-1234567-7654321\nZustellung heute zwischen 15:15 und 17:15", Now), Berlin, Now).Single();
        Assert.Equal(shipped.Key, today.Key);
        Assert.Equal("parcel:order:302-1234567-7654321", today.Key);
        // Ohne Bestellnummer: Betreff ohne Status-Vorspann
        Assert.Equal(SmartMail.Topic("Versandt: „CREAPROOF®“"), SmartMail.Topic("Zustellung heute: „CREAPROOF®“"));
        Assert.Equal("ihre sendung kommt morgen", SmartMail.Topic("WG: Ihre Sendung kommt morgen"));
        // „Zugestellt: …“ legt nichts an
        Assert.Empty(SmartMail.Extract(Amazon("Zugestellt: „CREAPROOF® Creatin Monohydrat…“", "Bestellnr. 302-1234567-7654321\nIhre Lieferung von heute", Now), Berlin, Now));

        // Der Abruf trägt die neueste Mail zuerst ein - die ältere überschreibt das Zeitfenster nicht
        var dir = Directory.CreateTempSubdirectory("dmsmartorder");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        var space = new UserSpace(new UserRecord { Login = "t" }, db);
        var cal = SmartMail.Upsert(space, today, null, Now);
        SmartMail.Upsert(space, shipped, null, Now.AddHours(-20));
        var obj = Assert.Single(PimStore.Objects(db, cal));
        Assert.Contains("T131500Z", obj.Data);   // 15:15 Berlin
        // Von Hand eingetragen (ohne Mail-Datum): wird übernommen
        SmartMail.Upsert(space, shipped, null);
        Assert.DoesNotContain("T131500Z", Assert.Single(PimStore.Objects(db, cal)).Data);
    }

    [Fact]
    public void Frueher_doppelt_angelegte_Pakete_werden_zusammengelegt()
    {
        var dir = Directory.CreateTempSubdirectory("dmsmartdedupe");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        var space = new UserSpace(new UserRecord { Login = "t" }, db);
        // So hat der alte Schlüssel (Zusteller + ganzer Betreff) drei Termine angelegt
        SmartItem Old(string subject, DateTime start, DateTime end, bool allDay) =>
            new("parcel", "parcel:Amazon:" + subject.ToLowerInvariant(), "📦 Paket (Amazon)", start, end, allDay, null, "Aus der Mail: " + subject);
        var cal = SmartMail.Upsert(space, Old("Versandt: „CREAPROOF®“", new DateTime(2026, 10, 27), new DateTime(2026, 10, 28), true), null);
        SmartMail.Upsert(space, Old("Bestellt: „CREAPROOF®“", new DateTime(2026, 10, 27), new DateTime(2026, 10, 28), true), null);
        SmartMail.Upsert(space, Old("In Zustellung: „CREAPROOF®“", new DateTime(2026, 10, 27, 13, 15, 0, DateTimeKind.Utc), new DateTime(2026, 10, 27, 15, 15, 0, DateTimeKind.Utc), false), null);
        SmartMail.Upsert(space, Old("Versandt: „Kaffeebohnen“", new DateTime(2026, 10, 28), new DateTime(2026, 10, 29), true), null);
        Assert.Equal(4, PimStore.Objects(db, cal).Count);
        Assert.Equal(2, SmartMail.Dedupe(db));
        var left = PimStore.Objects(db, cal);
        Assert.Equal(2, left.Count);
        Assert.Contains(left, o => o.Data.Contains("T131500Z"));   // das mit Zeitfenster bleibt
        Assert.Equal(0, SmartMail.Dedupe(db));                      // nur einmal
    }

    [Fact]
    public void Alter_Kalendername_wird_umbenannt()
    {
        var dir = Directory.CreateTempSubdirectory("dmsmartname");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        var cal = SmartMail.CalendarFor(db);
        Assert.Equal("E-Mail-Ankündigungen", cal.Name);
        PimStore.UpdateCollection(db, cal.Id, "Lieferungen & Reisen", null, null);
        Assert.Equal("E-Mail-Ankündigungen", SmartMail.CalendarFor(db).Name);
        // Selbst gewaehlte Namen bleiben
        PimStore.UpdateCollection(db, cal.Id, "Pakete", null, null);
        Assert.Equal("Pakete", SmartMail.CalendarFor(db).Name);
    }

    [Fact]
    public void JsonLd_Bloecke_linear_gefunden()
    {
        var html = "<p>x</p><script>var a=1;</script><SCRIPT type=\"application/ld+json\">{\"@type\":\"Order\"}</SCRIPT>"
            + "<script type='application/ld+json'>[1]</script>";
        Assert.Equal(["{\"@type\":\"Order\"}", "[1]"], SmartMail.JsonLdBlocks(html).ToList());

        // Viele offene Bloecke ohne Ende: sofort fertig statt quadratisch
        var many = string.Concat(Enumerable.Repeat("<script type=\"application/ld+json\">", 200_000));
        var sw = System.Diagnostics.Stopwatch.StartNew();
        Assert.Empty(SmartMail.JsonLdBlocks(many));
        Assert.True(sw.ElapsedMilliseconds < 2000, $"{sw.ElapsedMilliseconds} ms");
    }
}
