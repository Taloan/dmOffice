using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Dav;
using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Mail-Anhang und Quelltext speichern (Kennung attsave): Ordner der Ablage und des Tresors, gleicher Name, gesperrte Orte.</summary>
[Collection("server")]
public class AttachSaveTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public AttachSaveTests(ChatFixture fx)
    {
        _fx = fx;
        Tresor.ArgonMemory = 1024; Tresor.ScryptCost = 1024;
        Tresor.ArgonIterations = 1;
    }

    [Fact]
    public async Task Anhang_und_Quelltext_landen_im_gewaehlten_Ordner()
    {
        var space = _fx.Space("ben");
        space.UpdateSettings(s => s.MailAccounts.Add(new MailAccount { Id = "acc-ben", Name = "Privat", Email = "ben@mailbox.example" }));
        var db = space.Db;
        MailStore.ReplaceFolders(db, "acc-ben", new() { ("INBOX", "Posteingang", "/", "inbox", true) });
        var m = new MimeMessage { Subject = "Rechnung" };
        m.From.Add(new MailboxAddress("Shop", "info@shop.example"));
        m.To.Add(new MailboxAddress("Ben", "ben@mailbox.example"));
        var b = new BodyBuilder { TextBody = "Anbei" };
        b.Attachments.Add("rechnung.pdf", "%PDF-1.4 test"u8.ToArray(), new ContentType("application", "pdf"));
        m.Body = b.ToMessageBody();
        var ms = new MemoryStream(); m.WriteTo(ms);
        db.Exec(@"INSERT INTO mail(account,folder,uid,message_id,subject,from_name,from_addr,recipients,date,size,seen,flagged,has_att,cached)
                  VALUES('acc-ben','INBOX',1,$id,'Rechnung','Shop','info@shop.example','{}',$d,10,0,0,1,1)",
            ("$id", m.MessageId), ("$d", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
        MailStore.StoreRaw(db, "acc-ben", "INBOX", 1, ms.ToArray(), m);
        var index = MailCompose.Parts(m).FindIndex(p => p.FileName == "rechnung.pdf");

        var c = _fx.As("ben");
        async Task<string> Save(string what, string dir)
        {
            var r = await c.PostAsJsonAsync($"/api/mail/acc-ben/{what}/save", new { folder = "INBOX", uid = 1, index, dir });
            var body = await r.Content.ReadAsStringAsync();
            Assert.True(r.IsSuccessStatusCode, $"{(int)r.StatusCode}: {body}");
            return JsonDocument.Parse(body).RootElement.GetProperty("path").GetString()!;
        }
        Assert.Equal("Post/rechnung.pdf", await Save("part", "Post"));
        Assert.Equal("Post/rechnung (2).pdf", await Save("part", "Post"));
        Assert.Equal("Post/mail-1.eml", await Save("source", "Post"));
        Assert.Equal("rechnung.pdf", await Save("part", ""));

        // Ordner im Tresor: verschlüsselt dort, nichts in der Ablage
        var setup = await c.PostAsJsonAsync("/api/tresor/setup", new { password = "tresor-pass-1", name = "Testhandy" });
        Assert.True(setup.IsSuccessStatusCode, await setup.Content.ReadAsStringAsync());
        Assert.Equal("tresor:/Post/rechnung.pdf", await Save("part", "tresor:/Post"));
        Assert.Equal("tresor:/Post/rechnung (2).pdf", await Save("part", "tresor:/Post"));
        Assert.Equal("tresor:/mail-1.eml", await Save("source", "tresor:"));
        Assert.Null(db.Scalar("SELECT 1 FROM files WHERE path LIKE 'tresor:%'"));
        await c.PostAsync("/api/tresor/close", null);
        Assert.Equal((HttpStatusCode)423, (await c.PostAsJsonAsync("/api/mail/acc-ben/part/save", new { folder = "INBOX", uid = 1, index, dir = "tresor:/Post" })).StatusCode);

        // Systemordner bleiben zu
        Assert.Equal(HttpStatusCode.NotFound, (await c.PostAsJsonAsync("/api/mail/acc-ben/part/save", new { folder = "INBOX", uid = 1, index, dir = FileStore.SystemVault + "/x" })).StatusCode);
    }
}
