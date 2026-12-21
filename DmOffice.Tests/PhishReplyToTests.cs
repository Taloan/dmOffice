using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Schalter phishreplyto (2.3.2): Antwortadresse mit anderer Domain als der Absender. Anlass: gefälschte Behördenmail
/// von info@absender.example, Antworten an andere-domain.example.</summary>
public class PhishReplyToTests
{
    private static readonly PhishCheck.Context Ctx = new()
    {
        OwnHosts = ["mx.example.org", "example.org"],
        OwnAddresses = ["empfaenger@example.org"],
        Extended = true,
        ReplyTo = true,
    };

    private static MimeMessage Mail(string from, string? replyTo, string auth = "mx.example.org; dmarc=none header.from=x", bool list = false)
    {
        var m = new MimeMessage();
        m.From.Add(new MailboxAddress("Behörde", from));
        if (replyTo != null) m.ReplyTo.Add(new MailboxAddress("", replyTo));
        m.To.Add(new MailboxAddress("", "empfaenger@example.org"));
        m.Subject = "Ladung";
        m.Body = new TextPart("plain") { Text = "Sehr geehrte Damen und Herren, bitte melden Sie sich umgehend." };
        m.Headers.Add("Authentication-Results", auth);
        if (list) m.Headers.Add(HeaderId.ListUnsubscribe, "<https://news.example/abmelden>");
        return m;
    }

    [Fact]
    public void Andere_Antwortdomain_gibt_Hinweis()
    {
        var f = PhishCheck.Analyze(Mail("info@absender.example", "antwort@andere-domain.example"), Ctx);
        var r = Assert.Single(f, x => x.Kind == "replyto");
        Assert.False(r.Strong);
        Assert.Equal("absender.example", r.Domain);
        Assert.Equal("andere-domain.example", r.Target);
    }

    [Fact]
    public void Ohne_Schalter_kein_Hinweis() =>
        Assert.DoesNotContain(PhishCheck.Analyze(Mail("info@absender.example", "antwort@andere-domain.example"), new PhishCheck.Context
        {
            OwnHosts = Ctx.OwnHosts, OwnAddresses = Ctx.OwnAddresses, Extended = true,
        }), x => x.Kind == "replyto");

    [Theory]
    [InlineData("info@absender.example", null)]                         // keine Antwortadresse
    [InlineData("info@absender.example", "service@absender.example")]           // gleiche Domain
    [InlineData("info@shop.absender.example", "hilfe@kontakt.absender.example")] // Subdomains derselben Domain
    [InlineData("info@absender.example", "empfaenger@example.org")]     // eigene Adresse
    public void Kein_Hinweis(string from, string? reply) =>
        Assert.DoesNotContain(PhishCheck.Analyze(Mail(from, reply), Ctx), x => x.Kind == "replyto");

    [Fact]
    public void Bekannter_Absender_kein_Hinweis() =>
        Assert.DoesNotContain(PhishCheck.Analyze(Mail("info@absender.example", "antwort@andere-domain.example"), new PhishCheck.Context
        {
            OwnHosts = Ctx.OwnHosts, OwnAddresses = Ctx.OwnAddresses, Extended = true, ReplyTo = true, KnownSender = true,
        }), x => x.Kind == "replyto");

    [Fact]
    public void Newsletter_mit_bestaetigter_Domain_kein_Hinweis() =>
        Assert.DoesNotContain(PhishCheck.Analyze(Mail("news@shop.example", "support@helpdesk.example",
            "mx.example.org; dkim=pass header.d=shop.example; dmarc=pass header.from=shop.example", list: true), Ctx), x => x.Kind == "replyto");
}
