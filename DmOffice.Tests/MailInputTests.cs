using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using DmOffice.Core;
using DmOffice.Mail;

namespace DmOffice.Tests;

/// <summary>Eingaben im Mailbereich: Empfänger ohne vollständige Adresse, Kontotest bei nicht vertrauenswürdigem Zertifikat.</summary>
[Collection("server")]
public class MailInputTests
{
    [Theory]
    [InlineData("anna", "Adresse in An ungültig: anna")]
    [InlineData("ben@beispiel.de, anna", "Adresse in An ungültig: anna")]
    [InlineData("Anna <anna>", "Adresse in An ungültig: anna")]
    [InlineData("anna@", null)]
    public void Empfaenger_ohne_vollstaendige_Adresse_geht_nicht_hinaus(string to, string? text)
    {
        var ex = Assert.Throws<ArgumentException>(() => MailCompose.CheckRecipients(new MailCompose.Draft { To = to }));
        if (text != null) Assert.Equal(text, ex.Message);
        Assert.StartsWith("Adresse in Cc ungültig: ", Assert.Throws<ArgumentException>(() => MailCompose.CheckRecipients(new MailCompose.Draft { To = "x@beispiel.de", Cc = to })).Message);
    }

    [Fact]
    public void Vollstaendige_Adressen_gehen_durch() =>
        MailCompose.CheckRecipients(new MailCompose.Draft { To = "\"Größe, Anna\" <anna@beispiel.de>, ben@localhost", Cc = "", Bcc = "c@beispiel.de" });

    [Fact]
    public async Task Kontotest_nennt_das_Zertifikat_als_Grund()
    {
        using var key = RSA.Create(2048);
        using var made = new CertificateRequest("CN=anders.example", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)
            .CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1));
        using var cert = X509CertificateLoader.LoadPkcs12(made.Export(X509ContentType.Pfx), null);
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        var refused = ImapPool.Refused;
        ImapPool.Refused = (a, p) => p != port && refused(a, p);
        using var stop = new CancellationTokenSource();
        var serve = Task.Run(async () =>
        {
            while (true)
            {
                var client = await listener.AcceptTcpClientAsync(stop.Token);
                _ = Task.Run(async () =>
                {
                    using (client)
                    {
                        try { await using var tls = new SslStream(client.GetStream()); await tls.AuthenticateAsServerAsync(cert); await tls.ReadAsync(new byte[1]); }
                        catch (Exception e) when (e is IOException or System.Security.Authentication.AuthenticationException) { }
                    }
                });
            }
        });
        try
        {
            var r = await SettingsApi.TestConnection(new MailAccount
            {
                ImapHost = "127.0.0.1", ImapPort = port, ImapSecurity = Security.Ssl, ImapUser = "a", ImapPassword = "b",
                SmtpHost = "127.0.0.1", SmtpPort = port, SmtpSecurity = Security.Ssl, SmtpUser = "a", SmtpPassword = "b",
            }, CancellationToken.None);
            Assert.Equal("Das Zertifikat des Servers ist nicht vertrauenswürdig.", r["imap"]);
            Assert.Equal("Das Zertifikat des Servers ist nicht vertrauenswürdig.", r["smtp"]);
        }
        finally { ImapPool.Refused = refused; stop.Cancel(); listener.Stop(); await Assert.ThrowsAnyAsync<Exception>(() => serve); }
    }

    [Fact]
    public void Wurzel_der_Ablage_nennt_ihre_Zeit_in_UTC()
    {
        var dir = Directory.CreateTempSubdirectory("dmroot");
        var db = new UserDb(Path.Combine(dir.FullName, "u.db"), new byte[32], "t");
        var root = DmOffice.Dav.FileStore.Get(db, "")!;
        Assert.Equal(DateTimeKind.Utc, root.Created.Kind);
        Assert.True(Math.Abs((DateTime.UtcNow - root.Created).TotalMinutes) < 5);
    }
}
