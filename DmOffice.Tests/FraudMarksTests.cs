using System.Security.Cryptography;
using System.Text;
using DmOffice.Core;
using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Kennung fraudshare: Welche Merkmale aus einer Mail entstehen - und welche nicht. Dazu die Prüfwerte aus dem Protokoll.</summary>
public class FraudMarksTests
{
    private static FraudMarks.Own Own(string[]? domains = null, string[]? phones = null, string[]? names = null) =>
        new((domains ?? []).ToHashSet(), (phones ?? []).ToHashSet(), (names ?? []).ToHashSet());

    private static MimeMessage Mail(string text, string from = "info@beispiel-betrug.example", string? html = null, string subject = "Wichtig", string to = "Dora Muster <dora@mailbox.example>",
        params (string Name, string Type, byte[] Data, bool Inline)[] files)
    {
        var m = new MimeMessage();
        m.From.Add(MailboxAddress.Parse(from));
        m.To.Add(MailboxAddress.Parse(to));
        m.Subject = subject;
        var b = new BodyBuilder { TextBody = html == null ? text : null, HtmlBody = html };
        foreach (var f in files)
        {
            var part = (MimePart)(f.Inline ? b.LinkedResources.Add(f.Name, f.Data, ContentType.Parse(f.Type)) : b.Attachments.Add(f.Name, f.Data, ContentType.Parse(f.Type)));
            if (f.Inline) { part.ContentId = "bild@x"; part.ContentDisposition = new ContentDisposition(ContentDisposition.Inline); }
        }
        m.Body = b.ToMessageBody();
        var ms = new MemoryStream(); m.WriteTo(ms); ms.Position = 0;
        return MimeMessage.Load(ms);
    }

    private static List<string> Of(MimeMessage m, string kind, FraudMarks.Own? own = null) => FraudMarks.Of(m, own ?? FraudMarks.Own.None).Where(x => x.Kind == kind).Select(x => x.Hash).ToList();
    private static string H(string kind, string value) => FraudMarks.Hash(kind, value);

    [Fact]
    public void Pruefwerte_des_Protokolls()
    {
        Assert.Equal("fb84d9ba185adf632d1bddb08d4ede6d", H("sender", "beispiel-betrug.example"));
        Assert.Equal("4e1c58b9d9070c019682be93c6e026b2", H("phone", "+4930123456789"));
        Assert.Equal(["fb84d9ba185adf632d1bddb08d4ede6d"], Of(Mail("Hallo"), "sender"));
        Assert.Equal(["4e1c58b9d9070c019682be93c6e026b2"], Of(Mail("Rufen Sie an: 030 123456789"), "phone"));
    }

    [Fact]
    public void Absender_nur_registrierbare_Domain_und_nie_Freemail_eigene_oder_grosse_Dienste()
    {
        Assert.Equal([H("sender", "betrug.example")], Of(Mail("x", "a@mail.konto.BETRUG.example"), "sender"));
        foreach (var from in new[] { "wer@gmail.com", "wer@gmx.de", "wer@web.de", "wer@paypal.com", "wer@bounce.sendgrid.net", "wer@facebookmail.com", "wer@localhost", "wer@nas.local", "wer@[192.168.1.4]" })
            Assert.Empty(Of(Mail("x", from), "sender"));
        Assert.Empty(Of(Mail("x", "chef@firma.example"), "sender", Own(domains: ["firma.example"])));
    }

    [Fact]
    public void Links_je_Domain_einmal_hoechstens_20_ohne_Ausnahmen()
    {
        var html = "<a href='https://konto.boese-seite.example/a'>1</a><a href='http://www.boese-seite.example/b?mail=dora@mailbox.example'>2</a><a href='https://bit.ly/x'>3</a>"
            + "<a href='https://www.google.com/x'>4</a><a href='https://list-manage.com/x'>5</a><a href='https://meine.eigene.example/x'>6</a><a href='mailto:wer@andere.example'>7</a>"
            + "<a href='https://192.0.2.7/x'>8</a><a href='https://jemand.github.io/x'>9</a><a href='https://münchen-bank.example/x'>10</a><a href='http://nas.fritz.box/'>11</a>";
        Assert.Equal(new[] { H("link", "boese-seite.example"), H("link", "xn--mnchen-bank-thb.example") }.Order(), Of(Mail("", html: html), "link", Own(domains: ["eigene.example"])).Order());
        Assert.Equal(20, Of(Mail("", html: string.Concat(Enumerable.Range(1, 30).Select(i => $"<a href='https://seite{i}.example/'>x</a>"))), "link").Count);
        // Reiner Text
        Assert.Equal([H("link", "nur-text.example")], Of(Mail("Siehe https://nur-text.example/pfad."), "link"));
    }

    [Theory]
    [InlineData("Tel.: +49 (0)30 1234567", "+49301234567")]
    [InlineData("Telefon 0049 30 1234567", "+49301234567")]
    [InlineData("Hotline 030/1234567", "+49301234567")]
    [InlineData("Anruf unter 0171-2345678 genügt", "+491712345678")]
    [InlineData("WhatsApp: +44 20 7946 0958", "+442079460958")]
    [InlineData("Handy 01712345678", "+491712345678")]
    [InlineData("Telefonnummer: 030 1234567", "+49301234567")]
    public void Telefonnummern_international(string text, string expected) => Assert.Equal([expected], FraudMarks.Phones(text));

    [Theory]
    [InlineData("Termin am 01.02.2026 um 10:30 Uhr")]
    [InlineData("Termin am 01.02.2026 - 03.04.2026")]
    [InlineData("Zeitraum 2026-01-02 bis 2026-02-03")]
    [InlineData("IBAN DE02 1203 0000 0000 2020 51")]
    [InlineData("IBAN: DE02120300000000202051")]
    [InlineData("Bestellnummer 0123 4567 8901")]
    [InlineData("Auftrag: 0305123456")]
    [InlineData("Rechnung Nr. 0098 7654321")]
    [InlineData("Sendungsnummer: 00340434161094000000")]
    [InlineData("Betrag 0,50 Euro, 1.234.567,00 Euro")]
    [InlineData("Kurz: 0800 12")]
    [InlineData("PLZ 01067 Dresden")]
    public void Datum_IBAN_und_Vorgangsnummern_sind_keine_Telefonnummern(string text) => Assert.Empty(FraudMarks.Phones(text));

    [Fact]
    public void Eigene_Nummern_und_mehr_als_fuenf_fallen_weg()
    {
        Assert.Empty(Of(Mail("Tel. 030 1234567"), "phone", Own(phones: ["+49301234567"])));
        Assert.Equal(5, Of(Mail(string.Join("\n", Enumerable.Range(1, 9).Select(i => $"Tel. 030 123456{i}"))), "phone").Count);
        // Nummern in Links zählen nicht, tel:-Links schon
        Assert.Equal([H("phone", "+49309876543")], Of(Mail("", html: "<p>Hallo</p><a href='https://x.example/030-1234567'>x</a><a href='tel:+49309876543'>Jetzt anrufen</a>"), "phone"));
    }

    private const string Scam = "Ihr Konto wurde vorübergehend eingeschränkt, weil bei einer Prüfung ungewöhnliche Zugriffe aufgefallen sind. Bitte bestätigen Sie Ihre Angaben innerhalb von zwei Tagen, "
        + "sonst wird der Zugang dauerhaft gesperrt und eine Gebühr berechnet.";

    [Fact]
    public void Text_gibt_bei_jedem_Empfaenger_dieselben_zwoelf_Abschnitte()
    {
        var a = Of(Mail("Hallo Dora Muster,\n\n" + Scam + "\nVorgang 8812345"), "text", Own(names: ["dora", "muster"]));
        var b = Of(Mail("Hallo Ben Beispiel,\n\n" + Scam + "\nVorgang 1187654", to: "Ben Beispiel <ben@mailbox.example>"), "text");
        Assert.Equal(12, a.Count);
        Assert.Equal(a, b);
        // Vier Wörter, klein, je ein Leerzeichen
        var words = System.Text.RegularExpressions.Regex.Matches(("hallo " + Scam).ToLowerInvariant(), @"\p{L}+").Select(x => x.Value).Where(x => x.Length > 1).ToList();
        var expected = Enumerable.Range(0, words.Count - 3).Select(i => H("text", string.Join(' ', words.Skip(i).Take(4)))).Distinct().Order(StringComparer.Ordinal).Take(12).ToList();
        Assert.Equal(expected, a);
        // Zu kurz: keine Abschnitte
        Assert.Empty(Of(Mail("Kommst du heute?"), "text"));
    }

    [Fact]
    public void Zitat_der_eigenen_Nachricht_zaehlt_nicht()
    {
        const string own = "Hier meine private Nachricht mit vielen Wörtern über unseren Urlaub in den Bergen und die Kinder, Telefon 030 7654321, siehe https://mein-verein.example/";
        var without = FraudMarks.Of(Mail(Scam, subject: "Re: Urlaub"), FraudMarks.Own.None);
        foreach (var quote in new[] {
            "\n\nAm 20.12.2026 um 10:00 schrieb Dora Muster <dora@mailbox.example>:\n> " + own,
            "\n\n-----Ursprüngliche Nachricht-----\nVon: Dora\n" + own,
            "\n\nVon: Dora Muster\nGesendet: Montag, 21. Dezember 2026\nAn: Shop\n" + own })
            Assert.Equal(without, FraudMarks.Of(Mail(Scam + quote, subject: "Re: Urlaub"), FraudMarks.Own.None));
        var html = FraudMarks.Of(Mail("", html: $"<p>{Scam}</p><blockquote>{own} <a href='https://mein-verein.example/'>x</a></blockquote>", subject: "AW: Urlaub"), FraudMarks.Own.None);
        Assert.Equal(without, html);
        // Ohne Antwort-Betreff ist „Von: … Gesendet: …“ Teil des Betrugs
        Assert.Contains(H("link", "mein-verein.example"), Of(Mail(Scam + "\n\n-----Ursprüngliche Nachricht-----\n" + own), "link"));
    }

    [Fact]
    public void Anhaenge_ab_1_KB_ohne_eingebettete_Bilder_hoechstens_zehn()
    {
        var big = Enumerable.Repeat((byte)65, 2000).ToArray();
        var m = Mail("Anbei", files: [("rechnung.zip", "application/zip", big, false), ("klein.pdf", "application/pdf", new byte[500], false)]);
        Assert.Equal([H("file", Convert.ToHexString(SHA256.HashData(big)).ToLowerInvariant())], Of(m, "file"));
        Assert.Empty(Of(Mail("", html: "<img src='cid:bild@x'>", files: [("logo.png", "image/png", big, true)]), "file"));
        var many = Enumerable.Range(1, 14).Select(i => ($"a{i}.bin", "application/octet-stream", Enumerable.Repeat((byte)i, 1500).ToArray(), false)).ToArray();
        Assert.Equal(10, Of(Mail("Anbei", files: many), "file").Count);
    }

    [Fact]
    public void Nur_Art_und_Pruefsumme()
    {
        var marks = FraudMarks.Of(Mail(Scam + " Tel. 030 1234567 https://boese.example/"), FraudMarks.Own.None);
        Assert.All(marks, x => { Assert.Contains(x.Kind, FraudMarks.Kinds); Assert.Matches("^[0-9a-f]{32}$", x.Hash); });
        Assert.Equal(["link", "phone", "sender", "text"], marks.Select(x => x.Kind).Distinct().Order());
    }

    // ---------------- Protokoll ----------------

    private const string TestSpki = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEWBeO5i7bzbt+N48XTUk54zRrxTmgdrW68ahj0BdfQQsTwbhYHgk6+nLqOyyWPECXBQvXth9mj0M/abKTqLDvig==";

    [Fact]
    public void Unterschrift_und_Arbeitsnachweis_wie_im_Protokoll()
    {
        var spki = Convert.FromBase64String(TestSpki);
        using var key = ECDsa.Create();
        key.ImportSubjectPublicKeyInfo(spki, out _);
        Assert.Equal("ea1fa95fb81e94f59845f654107878f9", FraudClient.IdOf(key));
        Assert.Equal(9512318, FraudClient.Proof(spki, 1797940800, 22));
        var register = Encoding.UTF8.GetBytes("{\"v\":1,\"key\":\"" + TestSpki + "\",\"at\":1797940800,\"proof\":9512318}");
        var text = FraudClient.SignedText("dmoffice-fraud-register-v1", 1797940800, register);
        Assert.Equal("dmoffice-fraud-register-v1\n1797940800\n8356b4e71edb064ea1f4133d438c4b458bbe757572460eb73508a5b21a4ae643", text);
        Assert.True(key.VerifyData(Encoding.UTF8.GetBytes(text), Convert.FromBase64String("3/j6hnZCFHHIf/Stos47YQenZ2Eqz70DVMUEIdox8mHNT5mbWEllbUUUdYyKSLBMYF3gtIS+V0MExRx73m2bDw=="), HashAlgorithmName.SHA256));
        var report = FraudClient.Body([new("sender", "fb84d9ba185adf632d1bddb08d4ede6d", new(1, 6, 0)), new("phone", "4e1c58b9d9070c019682be93c6e026b2", new(2, 0, 1))]);
        Assert.Equal("""{"v":1,"items":[{"k":"sender","h":"fb84d9ba185adf632d1bddb08d4ede6d","junk":1,"phishing":6,"good":0},{"k":"phone","h":"4e1c58b9d9070c019682be93c6e026b2","junk":2,"phishing":0,"good":1}]}""", Encoding.UTF8.GetString(report));
        text = FraudClient.SignedText("dmoffice-fraud-report-v1", 1797940860, report);
        Assert.Equal("dmoffice-fraud-report-v1\n1797940860\ne17eef61e2a9448dc3114e445e6892237b48654a46d5fbedd2f782365853b6c2", text);
        Assert.True(key.VerifyData(Encoding.UTF8.GetBytes(text), Convert.FromBase64String("JIVUoNviQT6ZMsJaKnsuS3LbMjSo+zv3krODboHSXOX0dTEZh23WnBk23UYV+bOgmb60kWeF6ex5RfHNmkWpDg=="), HashAlgorithmName.SHA256));
    }

    [Fact]
    public void Nur_https_ausser_auf_demselben_Rechner()
    {
        Assert.Equal("https://cloud.dmoffice.de", FraudClient.Normalize(null));
        Assert.Equal("https://dienst.example", FraudClient.Normalize("https://dienst.example/pfad"));
        Assert.Equal("http://127.0.0.1:5999", FraudClient.Normalize("http://127.0.0.1:5999"));
        Assert.Null(FraudClient.Normalize("http://dienst.example"));
        Assert.Null(FraudClient.Normalize("http://192.168.1.5"));
        Assert.Null(FraudClient.Normalize("ftp://dienst.example"));
    }

    [Fact]
    public void Unstimmiger_Bestand_wird_abgelehnt()
    {
        var e = new string('a', 32); var h = new string('b', 32);
        FraudClient.Changes? P(string json, string? epoch = null, long? since = null) => FraudClient.Parse(Encoding.UTF8.GetBytes(json), epoch, since);
        Assert.NotNull(P($$"""{"v":1,"epoch":"{{e}}","version":4,"from":0,"full":true,"set":[["sender","{{h}}","junk",1]],"del":[]}"""));
        Assert.Equal(10001, P($$"""{"v":1,"epoch":"{{e}}","version":4,"from":0,"full":true,"set":[["sender","{{h}}","junk",10001]],"del":[]}""")!.Set.Single().Count);
        Assert.NotNull(P($$"""{"v":1,"epoch":"{{e}}","version":4,"from":3,"set":[],"del":[["sender","{{h}}"]]}""", e, 3));
        // Andere Version, andere Epoche, falsche Art, Klasse, Zahl, Prüfsumme
        Assert.Null(P($$"""{"v":1,"epoch":"{{e}}","version":4,"from":2,"set":[],"del":[]}""", e, 3));
        Assert.Null(P($$"""{"v":1,"epoch":"{{h}}","version":4,"from":3,"set":[],"del":[]}""", e, 3));
        Assert.Null(P($$"""{"v":2,"epoch":"{{e}}","version":4,"from":0,"full":true,"set":[],"del":[]}"""));
        foreach (var bad in new[] { $"[\"mail\",\"{h}\",\"junk\",1]", $"[\"sender\",\"{h}\",\"good\",1]", $"[\"sender\",\"{h}\",\"junk\",0]", $"[\"sender\",\"{h}\",\"junk\",1.5]", "[\"sender\",\"x\",\"junk\",1]", $"[\"sender\",\"{h}\",\"junk\"]", "7" })
            Assert.Null(P($$"""{"v":1,"epoch":"{{e}}","version":4,"from":0,"full":true,"set":[{{bad}}],"del":[]}"""));
    }
}
