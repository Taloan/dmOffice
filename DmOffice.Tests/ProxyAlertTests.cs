using DmOffice.Chat;
using DmOffice.Core;
using Microsoft.Extensions.DependencyInjection;

namespace DmOffice.Tests;

/// <summary>Kennung proxyalert: Administratoren erfahren von einem nicht bestätigten Reverse-Proxy im eigenen Netz, einmal je Woche.</summary>
[Collection("server")]
public class ProxyAlertTests(FilesServerFixture fx) : IClassFixture<FilesServerFixture>
{
    private static readonly DateTime Now = new(2026, 12, 27, 12, 0, 0, DateTimeKind.Utc);
    private static ProxyConfirm.Entry E(string ip, string state = ProxyConfirm.Seen, long hits = 50, int minutes = 1) => new(ip, state, Now.AddDays(-1), Now.AddMinutes(-minutes), hits, "office.example.org", null, null);

    [Fact]
    public void Nur_haeufige_unbestaetigte_Absender_im_eigenen_Netz()
    {
        var open = ProxyAlert.Open([E("192.168.1.5"), E("fd00::5"), E("192.168.1.6", ProxyConfirm.Confirmed), E("192.168.1.7", hits: 3), E("192.168.1.8", minutes: 120), E("203.0.113.9"), E("127.0.0.1")], Now);
        Assert.Equal(["192.168.1.5", "fd00::5"], open.Select(x => x.Address));
    }

    [Fact]
    public void Meldet_einmal_je_Woche_bis_zur_Bestaetigung()
    {
        var sp = fx.Factory.Services;
        var alert = sp.GetRequiredService<ProxyAlert>();
        var before = ProxyConfirm.Shared;
        var users = sp.GetRequiredService<UserStore>();
        var admin = users.All().First();
        var was = admin.IsAdmin;
        users.Update(admin.Id, u => u.IsAdmin = true);
        var file = Path.Combine(Path.GetTempPath(), Guid.NewGuid() + ".json");
        try
        {
            var list = ProxyConfirm.Shared = new ProxyConfirm(file, []);
            void Traffic(DateTime at) { for (var i = 0; i < ProxyAlert.MinHits; i++) list.Trusted(System.Net.IPAddress.Parse("192.168.77.5"), "office.example.org", at); }
            Assert.Equal(0, alert.Check(Now));
            Traffic(Now);
            Assert.Equal(1, alert.Check(Now));
            Assert.Equal(0, alert.Check(Now.AddMinutes(5)));
            Traffic(Now.AddDays(8));
            Assert.Equal(1, alert.Check(Now.AddDays(8)));
            list.Confirm("192.168.77.5", "admin");
            Traffic(Now.AddDays(20));
            Assert.Equal(0, alert.Check(Now.AddDays(20)));
            Assert.NotNull(Pukki.RoomOf(sp.GetRequiredService<ChatStore>(), admin.Id));
        }
        finally { users.Update(admin.Id, u => u.IsAdmin = was); ProxyConfirm.Shared = before; File.Delete(file); }
    }
}
