using DmOffice.Core;
using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Schalter mailtoself (2.4): Die Mail ist in „An“ nur an die Absenderadresse selbst gerichtet, der Empfänger stand verdeckt in Bcc.</summary>
[Collection("server")]
public class MailToSelfTests
{
    private const string Sender = "rechnung@absender.test", Me = "empfaenger@example.org";

    private static PhishCheck.Context Ctx(bool on = true, bool known = false, Func<string, bool>? mine = null) => new()
    {
        OwnHosts = ["mx.example.org", "example.org"], OwnAddresses = [Me, "zweite@example.org"], Extended = true,
        ToSelf = on, KnownSender = known, Mine = mine ?? (_ => false),
    };

    private static MimeMessage Mail(string to = Sender, string from = Sender, string? cc = null, params (string Name, string Value)[] headers)
    {
        var m = new MimeMessage();
        m.From.Add(MailboxAddress.Parse(from));
        if (to.Length > 0) m.To.AddRange(InternetAddressList.Parse(to));
        if (cc != null) m.Cc.AddRange(InternetAddressList.Parse(cc));
        m.Subject = "Registrierung";
        m.Body = new TextPart("plain") { Text = "Guten Tag, anbei die Unterlagen." };
        m.Headers.Insert(0, "Delivered-To", Me);
        foreach (var (name, value) in headers) m.Headers.Add(name, value);
        return m;
    }

    private static bool Hint(MimeMessage m, PhishCheck.Context? ctx = null) => PhishCheck.Analyze(m, ctx ?? Ctx()).Any(f => f.Kind == "toself");

    [Fact]
    public void An_den_Absender_selbst_gibt_genau_einen_schwachen_Hinweis()
    {
        var f = Assert.Single(PhishCheck.Analyze(Mail(), Ctx()));
        Assert.Equal("toself", f.Kind);
        Assert.False(f.Strong);
        // Die Einstufung als Junk bleibt davon unberührt
        var r = SpamSignals.Of(Mail()) with { NotToMe = true };
        Assert.Equal((0.1, (string?)null), SpamSignals.Adjust(0.1, r, false, false, new SpamSettings()));
    }

    [Theory]
    [InlineData("RECHNUNG@Absender.Test", Sender)]                                  // Groß-/Kleinschreibung
    [InlineData("\"Kundenliste\" <rechnung@absender.test>", "Registrierung <rechnung@absender.test>")] // Anzeigename
    [InlineData("rechnung@absender.test, Rechnung@absender.test", Sender)]          // mehrere, alle der Absender
    [InlineData("Kunden: rechnung@absender.test;", Sender)]                         // Gruppe
    [InlineData("rechnung@absender.test (Kunden)", Sender)]                         // Kommentar
    [InlineData("info@xn--mller-kva.test", "info@müller.test")]                     // Umlautdomain, beide Schreibweisen
    public void Gleiche_Adresse_in_anderer_Schreibweise(string to, string from) => Assert.True(Hint(Mail(to, from)));

    [Theory]
    [InlineData("rechnung@absender.test, fremd@andere.test")]       // eine fremde Adresse
    [InlineData("fremd@andere.test")]                               // nur eine fremde
    [InlineData("rechnung+januar@absender.test")]                   // ob „+“ dasselbe Postfach meint, ist hier nicht bekannt
    [InlineData("rechnung@absender.test, empfaenger@example.org")]  // der Benutzer steht in An
    [InlineData("undisclosed-recipients:;")]
    [InlineData("Kunden: rechnung@absender.test, fremd@andere.test;")] // Gruppe mit einer fremden Adresse
    [InlineData("Kunden")]                                          // keine Adresse
    [InlineData("")]
    public void Kein_Hinweis_wegen_An(string to) => Assert.False(Hint(Mail(to)));

    [Fact]
    public void Benutzer_in_Cc_kein_Hinweis()
    {
        Assert.False(Hint(Mail(cc: "Zweite@example.org")));
        Assert.False(Hint(Mail(cc: "empfaenger+shop@example.org")));
        Assert.True(Hint(Mail(cc: "fremd@andere.test")));
    }

    [Fact]
    public void Bekannter_Absender_kein_Hinweis() => Assert.False(Hint(Mail(), Ctx(known: true)));

    [Fact]
    public void Eigene_Adresse_an_sich_selbst_kein_Hinweis()
    {
        Assert.False(Hint(Mail(Me, "Empfaenger@Example.org")));
        Assert.False(Hint(Mail("empfaenger+notiz@example.org", "empfaenger+notiz@example.org")));
        // Absenderalias und Catchall-Adresse gehören ebenfalls dem Benutzer
        Assert.False(Hint(Mail("shop@alias.test", "shop@alias.test"), Ctx(mine: a => a == "shop@alias.test")));
        Assert.False(Hint(Mail(cc: "shop@alias.test"), Ctx(mine: a => a == "shop@alias.test")));
    }

    [Theory]
    [InlineData("List-Id", "Neuigkeiten <news.absender.test>")]
    [InlineData("List-Unsubscribe", "<https://absender.test/abmelden>")]
    [InlineData("Precedence", "bulk")]
    [InlineData("Precedence", "List")]
    [InlineData("Precedence", "junk")]
    [InlineData("List-Post", "<mailto:liste@absender.test>")]
    public void Newsletter_und_Verteiler_kein_Hinweis(string name, string value) => Assert.False(Hint(Mail(headers: (name, value))));

    [Fact]
    public void Schalter_aus_kein_Hinweis() => Assert.Empty(PhishCheck.Analyze(Mail(), Ctx(on: false)));

    [Fact]
    public void Weiterleitung()
    {
        // Alias-Dienst: Die Tarnadresse steht als Absender und Empfänger
        const string mask = "abc123@mozmail.com";
        Assert.False(Hint(Mail(mask, $"\"info@shop.test [via Relay]\" <{mask}>")));
        // Einfache Weiterleitung aus einem anderen Postfach: An und Von bleiben, wie der Absender sie gesetzt hat
        Assert.True(Hint(Mail(headers: ("X-Forwarded-To", Me))));
    }

    [Fact]
    public void Kostenloses_Postfach_mit_Firmennamen_nennt_den_Sachverhalt_nur_einmal()
    {
        var m = Mail("werbung@gmail.com", "Kundenservice <werbung@gmail.com>");
        var found = PhishCheck.Analyze(m, Ctx());
        var f = Assert.Single(found, x => x.Kind == "freemail-org");
        Assert.True(f.Strong);
        Assert.Null(f.Detail);
        Assert.Single(found, x => x.Kind == "toself");
        // Ohne den Schalter wie bisher, ebenso bei einer fremden Adresse in An
        Assert.Equal("not-to-me", Assert.Single(PhishCheck.Analyze(m, Ctx(on: false))).Detail);
        Assert.Equal("not-to-me", Assert.Single(PhishCheck.Analyze(Mail("fremd@andere.test", "Kundenservice <werbung@gmail.com>"), Ctx())).Detail);
    }

    [Fact]
    public void Mit_Benutzerdatenbank_Schalter_Kontakt_und_eigene_Aliase()
    {
        var before = Features.InReleaseOff.ToList();
        var dir = Directory.CreateTempSubdirectory("dmtoself");
        try
        {
            Features.Set(before.Except([Features.MailToSelf, Features.Catchall, "catchalldomains"]));
            var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
            var space = new UserSpace(new UserRecord { Login = "t" }, db);
            var account = new MailAccount { Id = "a", Email = Me, ImapHost = "mx.example.org" };
            space.UpdateSettings(s => s.MailAccounts.Add(account));
            string Kinds(MimeMessage m) => string.Join(",", PhishCheck.Check(space, account, m).Select(f => f.Kind));

            Assert.Equal("toself", Kinds(Mail()));
            Assert.Equal("", Kinds(Mail(Me, Me)));
            // Für sich allein hält der Hinweis nichts zurück (Termine aus Mails), mit einem weiteren Merkmal schon
            Assert.True(PhishCheck.Clean(space, account, Mail()));
            var both = Mail("werbung@gmail.com", "Kundenservice <werbung@gmail.com>");
            Assert.Equal("freemail-org,toself", Kinds(both));
            Assert.False(PhishCheck.Clean(space, account, both));

            Assert.Equal("toself", Kinds(Mail("ich@catchall.test", "ich@catchall.test")));
            CatchallAliases.Save(db, new CatchallAliases.Config { Account = "a", Domains = ["catchall.test"] }, space.Settings.MailAccounts);
            Assert.Equal("", Kinds(Mail("ich@catchall.test", "ich@catchall.test")));
            Assert.Equal("toself", Kinds(Mail(cc: "privat@eigene.test")));
            space.UpdateSettings(s => s.OwnAddresses = [Me, "privat@eigene.test"]);
            Assert.Equal("", Kinds(Mail(cc: "privat@eigene.test")));

            Features.Set(Features.InReleaseOff.Append(Features.MailToSelf));
            Assert.Equal("", Kinds(Mail()));
            Features.Set(Features.InReleaseOff.Except([Features.MailToSelf]));

            db.Exec("INSERT INTO contacts_fts(name, emails, org, phones) VALUES('Rechnung', $e, '', '')", ("$e", Sender));
            SafeSenders.Forget(db);
            Assert.Equal("", Kinds(Mail()));
        }
        finally
        {
            Features.Set(before);
            try { dir.Delete(true); } catch (IOException) { }
        }
    }
}
