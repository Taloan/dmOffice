using DmOffice.Core;
using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Entwurf behält Bilder aus dem Zitat, angehängte Mails und die Wahl „als Freigabelink“ (MailDraftParts).</summary>
public class MailDraftPartsTests
{
    private const string Img = "<img alt=\"x\" src=\"/api/mail/a%201/part?folder=INBOX%2FTest&amp;uid=7&amp;index=1\" width=\"20\">";

    private static Task<MimePart?> Load(string account, string folder, uint uid, int index) => Task.FromResult(
        (account, folder, uid, index) == ("a 1", "INBOX/Test", 7u, 1)
            ? new MimePart("image", "png") { Content = new MimeContent(new MemoryStream([1, 2, 3])), FileName = "logo.png" } : null);

    [Fact]
    public async Task Bild_im_Zitat_steht_im_Entwurf_als_Daten()
    {
        var html = await MailDraftParts.EmbedPartImages($"<p>A</p>{Img}<p>B</p>", null, Load);
        Assert.Equal("<p>A</p><img alt=\"x\" src=\"data:image/png;base64,AQID\" width=\"20\"><p>B</p>", html);
    }

    [Fact]
    public async Task Bild_im_Zitat_geht_als_Teil_der_Mail_hinaus()
    {
        var parts = new List<MimePart>();
        var html = await MailDraftParts.EmbedPartImages(Img + Img, parts, Load);
        var part = Assert.Single(parts);
        Assert.Equal(2, html.Split($"cid:{part.ContentId}").Length - 1);
        var m = MailCompose.Build(new MailAccount { Email = "anna@beispiel.de" }, new MailCompose.Draft { To = "x@example.org", Html = html }, [], parts);
        Assert.Contains(m.BodyParts.OfType<MimePart>(), p => p.ContentId == part.ContentId && !p.IsAttachment);
    }

    [Fact]
    public async Task Fremdes_und_Fehlendes_bleibt_stehen()
    {
        foreach (var html in new[] { Img.Replace("uid=7", "uid=8"), "<img src=\"https://example.org/a.png\">", "<p>/api/mail/a/part?uid=7</p>" })
            Assert.Equal(html, await MailDraftParts.EmbedPartImages(html, null, Load));
    }

    [Fact]
    public void Angehaengte_Mail_bleibt_ueber_mehrere_Speichervorgaenge()
    {
        var account = new MailAccount { Email = "anna@beispiel.de" };
        var inner = new MimeMessage { Subject = "Innen", Body = new TextPart("plain") { Text = "Hallo" } };
        inner.From.Add(new MailboxAddress("B", "b@example.org"));
        using var raw = new MemoryStream();
        inner.WriteTo(raw);
        var data = raw.ToArray();
        for (var i = 0; i < 2; i++)
        {
            var m = MailCompose.Build(account, new MailCompose.Draft { To = "x@example.org", Html = "<p>x</p>" }, [("Innen.eml", "message/rfc822", data), ("a.txt", "text/plain", [65])]);
            using var stored = new MemoryStream();
            m.WriteTo(stored);
            stored.Position = 0;
            var back = MimeMessage.Load(stored);
            var part = Assert.Single(MailCompose.MailParts(back));
            Assert.Equal("Innen.eml", MailCompose.MailPartName(part));
            Assert.Equal("a.txt", Assert.Single(MailCompose.Parts(back)).FileName);
            data = MailCompose.Decode(part);
            Assert.Equal("Innen", MimeMessage.Load(new MemoryStream(data)).Subject);
        }
    }

    [Fact]
    public void Wahl_als_Freigabelink_haengt_an_der_Kennung()
    {
        var dir = Directory.CreateTempSubdirectory("dmdraftlinks");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        MailDraftParts.KeepLinks(db, "<k@beispiel.de>", new MailCompose.Draft { LinkPaths = ["Ordner/a.zip"], LinkUploads = ["b.zip"] });
        var links = MailDraftParts.LinksOf(db, "k@beispiel.de")!;
        Assert.Equal("a.zip", Assert.Single(links.Paths).Name);
        Assert.Equal(["b.zip"], links.Uploads);
        MailDraftParts.KeepLinks(db, "k@beispiel.de", new MailCompose.Draft());
        Assert.Null(MailDraftParts.LinksOf(db, "k@beispiel.de"));
    }

}
