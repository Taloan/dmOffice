using System.Net.Http.Json;
using System.Text.Json;
using DmOffice.Core;
using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Erscheint eine Mail nur als Text, weil ihr Aufbau zu umfangreich ist, erfährt es die Oberfläche und weist darauf hin.</summary>
[Collection("server")]
public class MailTextOnlyTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public MailTextOnlyTests(ChatFixture fx) => _fx = fx;

    [Fact]
    public async Task Oberflaeche_erfaehrt_dass_nur_der_Text_erscheint()
    {
        const string acc = "acc-nurtext";
        var space = _fx.Space("dora");
        space.UpdateSettings(s => s.MailAccounts.Add(new MailAccount { Id = acc, Name = "Nur Text", Email = "dora@mailbox.example" }));
        var db = space.Db;
        MailStore.ReplaceFolders(db, acc, new() { ("INBOX", "Posteingang", "/", "inbox", true) });
        void Put(uint uid, MimeEntity body)
        {
            var m = new MimeMessage { Subject = "Test", Body = body };
            m.From.Add(new MailboxAddress("Shop", "info@shop.example"));
            m.To.Add(new MailboxAddress("Dora", "dora@mailbox.example"));
            using var ms = new MemoryStream();
            m.WriteTo(ms);
            db.Exec(@"INSERT INTO mail(account,folder,uid,message_id,subject,from_name,from_addr,recipients,date,size,seen,flagged,has_att,cached)
                      VALUES($a,'INBOX',$u,$id,'Test','Shop','info@shop.example','{}',$d,10,0,0,0,1)",
                ("$a", acc), ("$u", (long)uid), ("$id", m.MessageId), ("$d", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
            MailStore.StoreRaw(db, acc, "INBOX", uid, ms.ToArray(), m);
        }
        // Der Aufbau dieser Mail ließ sich schon einmal nicht in der Zeit lesen; dasselbe gilt für den Inhalt der reinen Textmail
        var complex = "<p>Vorweg</p>" + string.Concat(Enumerable.Repeat("<div>", 40_000)) + "innen <b>drin</b>";
        Assert.True(MailHtml.Sanitize(complex, false, _ => null, budget: TimeSpan.FromMilliseconds(200)).TextOnly);
        var words = string.Concat(Enumerable.Repeat("Zeile ", 100));
        Assert.True(MailHtml.Sanitize(MailHtml.FromText(words), false, _ => null, budget: TimeSpan.Zero).TextOnly);
        Put(1, new TextPart("html") { Text = complex });
        Put(2, new TextPart("html") { Text = "<p>Gewöhnlich mit <b>Gestaltung</b></p>" });
        Put(3, new TextPart("plain") { Text = words });

        var http = _fx.As("dora");
        Task<JsonElement> Open(int uid) => http.GetFromJsonAsync<JsonElement>($"/api/mail/{acc}/message?folder=INBOX&uid={uid}");
        var first = await Open(1);
        Assert.True(first.GetProperty("textOnly").GetBoolean());
        Assert.Contains("innen drin", first.GetProperty("html").GetString());
        var second = await Open(2);
        Assert.False(second.GetProperty("textOnly").GetBoolean());
        Assert.Contains("<b>Gestaltung</b>", second.GetProperty("html").GetString());
        // Einer reinen Textmail fehlt nichts, sie bekommt keinen Hinweis
        Assert.False((await Open(3)).GetProperty("textOnly").GetBoolean());
    }
}
