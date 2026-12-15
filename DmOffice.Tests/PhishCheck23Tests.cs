using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Betrugsprüfung 2.3 (Schalter phish23): Behörde oder Marke von fremder Domain, Logo einer Marke, Weiterleitungsdienste,
/// Lockangebot mit Frist und Datenabfrage, versteckter Fülltext. Ohne Schalter (Extended = false) gilt das alte Verhalten.</summary>
public class PhishCheck23Tests
{
    private static readonly PhishCheck.Context Old = new()
    {
        KnownDomains = new HashSet<string> { "paypal.com", "firma-mueller.de" },
        OwnHosts = ["mx.example.org", "example.org"],
        OwnAddresses = ["empfaenger@example.org"],
    };
    private static readonly PhishCheck.Context New = new()
    {
        KnownDomains = Old.KnownDomains, OwnHosts = Old.OwnHosts, OwnAddresses = Old.OwnAddresses, Extended = true,
    };
    private static readonly PhishCheck.Context NewKnown = new()
    {
        KnownDomains = Old.KnownDomains, OwnHosts = Old.OwnHosts, OwnAddresses = Old.OwnAddresses, Extended = true, KnownSender = true,
    };

    private static MimeMessage Fixture() =>
        MimeMessage.Load(Path.Combine(AppContext.BaseDirectory, "Fixtures", "phish", "elster-erstattung.eml"));

    private static MimeMessage Mail(string name, string from, string html, params (string Name, string Value)[] headers)
    {
        var m = new MimeMessage();
        m.From.Add(new MailboxAddress(name, from));
        m.To.Add(new MailboxAddress("", "empfaenger@example.org"));
        m.Subject = "Test";
        m.Body = new TextPart("html") { Text = html };
        foreach (var (n, v) in headers) m.Headers.Add(n, v);
        return m;
    }

    private const string NoDmarc = "mx.example.org; dkim=pass header.d=versand.example; dmarc=none header.from=versand.example";
    private const string DmarcPass = "mx.example.org; dkim=pass header.d=versand.example; dmarc=pass header.from=versand.example";

    private static string Filler(int n) => string.Concat(Enumerable.Repeat("<p>&nbsp;</p>\n", n));
    private const string Tail = "<p>Scopri la nuova collezione di primavera nella nostra profumeria. Note fresche di agrumi, fiori bianchi " +
        "e legno di sandalo accompagnano le tue giornate. Un campione omaggio con ogni acquisto superiore a 40 euro.</p>" +
        "<p>Hai ricevuto questa email perché sei iscritto alla newsletter della profumeria. Puoi cancellare l'iscrizione in qualsiasi momento.</p>";

    private static bool Warns(List<PhishCheck.Finding> f) => f.Any(x => x.Strong) || f.Count >= 2;

    // ---------------- Testfall aus der Praxis ----------------

    [Fact]
    public void Elster_Erstattung_warnt_mit_Schalter()
    {
        var f = PhishCheck.Analyze(Fixture(), New);
        Assert.True(Warns(f));
        var imp = Assert.Single(f, x => x.Kind == "impersonate");
        Assert.True(imp.Strong);
        Assert.Equal("beriaults.com", imp.Domain);
        Assert.Contains(f, x => x.Kind == "redirect" && x.Target == "share.google");
        Assert.Contains(f, x => x.Kind == "lure");
        Assert.Contains(f, x => x.Kind == "filler");
        Assert.Contains(f, x => x.Kind == "newsender");
    }

    [Fact]
    public void Elster_Erstattung_ohne_Schalter_wie_bisher()
    {
        // Bisheriges Ergebnis: kein Merkmal - genau die Lücke, die phish23 schließt
        Assert.Empty(PhishCheck.Analyze(Fixture(), Old));
    }

    // ---------------- Behörde oder Marke von fremder Domain ----------------

    [Fact]
    public void Marke_im_Absendernamen_von_fremder_Domain_ist_stark()
    {
        var m = Mail("PayPal Service", "info@versand.example", "<p>Hallo</p>", ("Authentication-Results", NoDmarc));
        var f = Assert.Single(PhishCheck.Analyze(m, New));
        Assert.Equal("impersonate", f.Kind);
        Assert.Equal("name", f.Detail);
        Assert.Equal("PayPal", f.Like);
        Assert.True(f.Strong);
        Assert.Empty(PhishCheck.Analyze(m, Old));
    }

    [Fact]
    public void Marke_in_der_Grussformel_mit_DMARC_nur_schwach()
    {
        var m = Mail("Kundenservice", "info@versand.example", "<p>Guten Tag,</p><p>Ihr Konto wurde geprüft.</p><p>Ihr PayPal-Team</p>",
            ("Authentication-Results", DmarcPass));
        var f = Assert.Single(PhishCheck.Analyze(m, New));
        Assert.Equal("impersonate", f.Kind);
        Assert.Equal("footer", f.Detail);
        Assert.False(f.Strong);
    }

    [Fact]
    public void Marke_nur_im_Text_erwaehnt_ist_kein_Merkmal()
    {
        var m = Mail("Schuhhaus Beispiel", "news@versand.example",
            "<p>Neu im Shop: Jetzt bequem mit PayPal oder Amazon Pay bezahlen. Versand mit DHL.</p><p>Dein Team vom Schuhhaus Beispiel</p>",
            ("Authentication-Results", NoDmarc), ("List-Unsubscribe", "<https://versand.example/abmelden>"));
        Assert.Empty(PhishCheck.Analyze(m, New));
    }

    [Fact]
    public void Echte_Behoerdendomain_ist_kein_Merkmal()
    {
        Assert.Empty(PhishCheck.Analyze(Mail("ELSTER", "noreply@elster.de", "<p>Ihr Bescheid liegt vor.</p><p>Das ELSTER-Team</p>"), New));
        Assert.Empty(PhishCheck.Analyze(Mail("Bundesamt für Justiz", "poststelle@bfj.bund.de", "<p>Hallo</p>"), New));
        Assert.Empty(PhishCheck.Analyze(Mail("PayPal", "service@mail.paypal.de", "<p>Hallo</p>"), New));
    }

    [Fact]
    public void ELSTER_als_Firmenname_ist_kein_Merkmal()
    {
        Assert.Empty(PhishCheck.Analyze(Mail("Elster GmbH", "info@versand.example", "<p>Ihre Bestellung</p>"), New));
    }

    // ---------------- Logo einer Marke ----------------

    [Fact]
    public void Logo_einer_Marke_von_fremder_Domain_ist_stark()
    {
        var m = Mail("Kundenservice", "info@versand.example",
            "<p><img src=\"https://www.paypal.com/images/logo.png\"></p><p>Bei PayPal gibt es eine neue Nachricht für dich.</p>",
            ("Authentication-Results", NoDmarc));
        var f = Assert.Single(PhishCheck.Analyze(m, New));
        Assert.Equal("brandlogo", f.Kind);
        Assert.Equal("www.paypal.com", f.Target);
        Assert.True(f.Strong);
    }

    [Fact]
    public void Logo_im_Newsletter_oder_von_der_eigenen_Domain_ist_nicht_stark()
    {
        const string html = "<p><img src=\"https://www.paypal.com/images/logo.png\"></p><p>Bei PayPal gibt es eine neue Nachricht für dich.</p>";
        var news = PhishCheck.Analyze(Mail("Kundenservice", "info@versand.example", html,
            ("Authentication-Results", NoDmarc), ("List-Unsubscribe", "<https://versand.example/abmelden>")), New);
        Assert.False(Assert.Single(news).Strong);
        Assert.Empty(PhishCheck.Analyze(Mail("PayPal", "service@paypal.com", html), New));
    }

    // ---------------- Weiterleitungs- und Kurzlinkdienste ----------------

    [Fact]
    public void Kurzlink_verbirgt_das_Ziel()
    {
        var m = Mail("Versand", "info@versand.example", "<p><a href=\"https://bit.ly/3xYz\">Hier entlang</a></p>");
        var f = Assert.Single(PhishCheck.Analyze(m, New));
        Assert.Equal("redirect", f.Kind);
        Assert.Equal("bit.ly", f.Target);
        Assert.False(f.Strong);
        Assert.Empty(PhishCheck.Analyze(m, Old));
        Assert.Contains(PhishCheck.Analyze(Mail("Versand", "info@versand.example",
            "<p><a href=\"https://www.google.com/url?q=https://boese.example\">Hier</a></p>"), New), x => x.Kind == "redirect");
    }

    [Fact]
    public void Kurzlink_vom_bekannten_Absender_ist_kein_Merkmal()
    {
        var m = Mail("Versand", "info@versand.example", "<p><a href=\"https://bit.ly/3xYz\">Hier entlang</a></p>");
        Assert.Empty(PhishCheck.Analyze(m, NewKnown));
        Assert.Empty(PhishCheck.Analyze(Mail("Versand", "info@versand.example",
            "<p><a href=\"https://www.google.com/search?q=dmoffice\">Suche</a></p>"), New));
    }

    // ---------------- Lockangebot mit Frist und Datenabfrage ----------------

    [Fact]
    public void Erstattung_mit_Frist_und_Bankverbindung_ist_ein_Merkmal()
    {
        var m = Mail("Service", "info@versand.example",
            "<p>Sie haben Anspruch auf eine Rückerstattung von 120 €. Bitte teilen Sie uns bis zum 11. Dezember Ihre Bankverbindung mit.</p>");
        var f = Assert.Single(PhishCheck.Analyze(m, New));
        Assert.Equal("lure", f.Kind);
        Assert.False(f.Strong);
    }

    [Fact]
    public void Erstattung_ohne_Datenabfrage_ist_kein_Merkmal()
    {
        Assert.Empty(PhishCheck.Analyze(Mail("Shop", "info@versand.example",
            "<p>Deine Rückerstattung über 19,90 € ist veranlasst und wird innerhalb von 5 Tagen gutgeschrieben.</p>"), New));
    }

    // ---------------- Versteckter Fülltext ----------------

    [Fact]
    public void Viele_Leerabsaetze_mit_Inhalt_dahinter_sind_ein_Merkmal()
    {
        var m = Mail("Shop", "info@versand.example", "<p>Hallo</p>" + Filler(40) + Tail);
        var f = Assert.Single(PhishCheck.Analyze(m, New));
        Assert.Equal("filler", f.Kind);
        Assert.Empty(PhishCheck.Analyze(m, Old));
    }

    [Fact]
    public void Wenige_Leerabsaetze_oder_nichts_dahinter_ist_kein_Merkmal()
    {
        Assert.Empty(PhishCheck.Analyze(Mail("Shop", "info@versand.example", "<p>Hallo</p>" + Filler(10) + Tail), New));
        Assert.Empty(PhishCheck.Analyze(Mail("Shop", "info@versand.example", "<p>Hallo</p>" + Filler(40) + "<p>Gruß</p>"), New));
    }

    [Fact]
    public void Text_hinter_dem_Leerblock_zaehlt_nicht_fuer_die_Marke()
    {
        // Steht die Marke nur im Tarntext, ist sie beim Lesen nicht zu sehen
        var m = Mail("Shop", "info@versand.example", "<p>Hallo</p>" + Filler(40) + Tail + "<p>Il tuo PayPal-Team</p>");
        Assert.DoesNotContain(PhishCheck.Analyze(m, New), x => x.Kind == "impersonate");
    }

    // ---------------- Erweiterte Anmelde- und Fristmuster ----------------

    [Fact]
    public void Link_zum_Aktualisieren_von_Daten_gilt_als_Anmeldelink()
    {
        var m = Mail("Shop", "info@versand.example", "<p><a href=\"https://versand.example/x\">Aktualisieren Sie Ihre Informationen</a></p>");
        Assert.Equal("newsender", Assert.Single(PhishCheck.Analyze(m, New)).Kind);
        Assert.Empty(PhishCheck.Analyze(m, Old));
    }

    [Fact]
    public void Stichtag_zaehlt_als_Frist_fuer_die_Sperre()
    {
        var m = Mail("Shop", "info@versand.example",
            "<p>Ihr Zugang wird gesperrt, wenn Sie nicht bis zum 11. Dezember handeln.</p><p><a href=\"https://versand.example/info\">Mehr</a></p>");
        Assert.Contains(PhishCheck.Analyze(m, New), x => x.Kind == "pressure");
        Assert.DoesNotContain(PhishCheck.Analyze(m, Old), x => x.Kind == "pressure");
    }

    // ---------------- Lernender Filter ----------------

    [Fact]
    public void Spamfilter_wertet_den_Tarntext_nicht_und_setzt_ein_Merkmal()
    {
        var m = Mail("Shop", "info@versand.example", "<p>Hallo Kundin</p>" + Filler(40) + Tail);
        Assert.True(SpamSignals.Of(m, phish23: true).HiddenFiller);
        Assert.False(SpamSignals.Of(m, phish23: false).HiddenFiller);
        var on = SpamFilter.Tokens(m, true);
        var off = SpamFilter.Tokens(m, false);
        Assert.Contains("sig:hidden-filler", on);
        Assert.DoesNotContain("sig:hidden-filler", off);
        Assert.DoesNotContain(on, t => t.Contains("profumeria"));
        Assert.Contains(off, t => t.Contains("profumeria"));
    }

    [Fact]
    public void Spamfilter_ohne_Leerblock_unveraendert()
    {
        var m = Mail("Shop", "info@versand.example", "<p>Hallo Kundin</p>" + Tail);
        Assert.False(SpamSignals.Of(m, phish23: true).HiddenFiller);
        Assert.Equal(SpamFilter.Tokens(m, false).OrderBy(x => x), SpamFilter.Tokens(m, true).OrderBy(x => x));
    }
}
