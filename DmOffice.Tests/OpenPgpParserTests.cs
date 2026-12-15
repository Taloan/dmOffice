using System.Text;
using DmOffice.Mail;
using MimeKit;

namespace DmOffice.Tests;

/// <summary>Eigene Klasse ohne weitere OpenPGP-Aufrufe: Einzeln ausgeführt entspricht sie einem frisch gestarteten Server.</summary>
public class OpenPgpParserTests
{
    [Fact]
    public void Signierte_Mail_wird_nach_dem_Start_als_signiert_erkannt()
    {
        const string raw = "From: a@example.org\r\nTo: b@example.org\r\nSubject: x\r\nMIME-Version: 1.0\r\n" +
            "Content-Type: multipart/signed; boundary=s; protocol=\"application/pgp-signature\"; micalg=pgp-sha256\r\n\r\n" +
            "--s\r\nContent-Type: text/plain\r\n\r\nHallo\r\n--s\r\nContent-Type: application/pgp-signature\r\n\r\nx\r\n--s--\r\n";
        Assert.Equal("mime", OpenPgpMail.Hint(MimeMessage.Load(new MemoryStream(Encoding.ASCII.GetBytes(raw)))));
    }
}
