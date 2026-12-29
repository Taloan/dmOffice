// [feature:mailreplyatt]
using DmOffice.Core;
using DmOffice.Mail;

namespace DmOffice.Tests;

/// <summary>Antwort mit Anhängen (Kennung mailreplyatt): die Ursprungsmail gilt als beantwortet, nicht als weitergeleitet.</summary>
[Collection("server")]
public class MailReplyAttTests
{
    private static MailCompose.Draft Reply(bool withReply) => new()
    {
        ForwardFolder = "INBOX", ForwardUid = 7, ForwardAttachments = [0, 1],
        ReplyFolder = withReply ? "INBOX" : null, ReplyUid = withReply ? 7u : null,
    };

    [Fact]
    public void Antwort_mit_Anhaengen_ist_nur_beantwortet()
    {
        var before = Features.InReleaseOff.ToList();
        try
        {
            Features.Set(before.Where(x => x != Features.MailReplyAtt));
            Assert.False(MailApi.MarksForwarded(Reply(true)));
            Assert.True(MailApi.MarksForwarded(Reply(false)));
            Assert.False(MailApi.MarksForwarded(new MailCompose.Draft { ReplyFolder = "INBOX", ReplyUid = 7 }));
        }
        finally { Features.Set(before); }
    }

    [Fact]
    public void Ausgeschaltet_bleibt_es_wie_bisher()
    {
        var before = Features.InReleaseOff.ToList();
        try
        {
            Features.Set(before.Where(x => x != Features.MailReplyAtt).Append(Features.MailReplyAtt));
            Assert.True(MailApi.MarksForwarded(Reply(true)));
        }
        finally { Features.Set(before); }
    }

    [Fact]
    public void Urspruengliches_Konto_gilt_fuer_Anhaenge_und_Kennzeichen()
    {
        var before = Features.InReleaseOff.ToList();
        try
        {
            Features.Set(before.Where(x => x != Features.MailReplyAtt));
            var dir = Directory.CreateTempSubdirectory("dmreplyatt");
            var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
            var space = new UserSpace(new UserRecord { Login = "t", Id = "u" + Guid.NewGuid().ToString("N")[..6] }, db);
            MailAccount original = new() { Email = "a@example.org", ImapHost = "imap.example.org" }, source = new() { Email = "b@example.org", ImapHost = "imap.example.org" };
            space.UpdateSettings(s => { s.MailAccounts.Add(original); s.MailAccounts.Add(source); });
            Assert.Equal(original.Id, MailApi.OriginalOf(space, source, new MailCompose.Draft { OriginalAccount = original.Id }).Id);
            Assert.Equal(source.Id, MailApi.OriginalOf(space, source, new MailCompose.Draft()).Id);
            Assert.Equal(source.Id, MailApi.OriginalOf(space, source, new MailCompose.Draft { OriginalAccount = "gibts-nicht" }).Id);
        }
        finally { Features.Set(before); }
    }
}
// [/feature:mailreplyatt]
