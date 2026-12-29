using DmOffice.Chat;
using DmOffice.Core;
using DmOffice.Mail;
using DmOffice.Pim;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace DmOffice.Tests;

/// <summary>Während eine Datenbank repariert wird, ist sie für alle zu. Ein Hintergrunddienst, der darüber stolpert, risse sonst den ganzen Server mit.</summary>
[Collection("server")]
public class ServicesDuringRepairTests : IClassFixture<ChatFixture>
{
    private readonly ChatFixture _fx;
    public ServicesDuringRepairTests(ChatFixture fx) => _fx = fx;

    private T Get<T>() where T : notnull => _fx.Factory.Services.GetRequiredService<T>();

    [Fact]
    public async Task Microsoft_Abgleich_uebersteht_die_Reparatur_einer_Benutzerdatenbank()
    {
        var space = _fx.Space("ben");
        space.UpdateSettings(s => s.MailAccounts.Add(new MailAccount { Id = "ms", Email = "ben@outlook.example", Auth = MailAuth.Microsoft, GraphRefreshToken = "x" }));
        Assert.Contains(space.Settings.ActiveMailAccounts(), GraphCategories.Uses);
        var sync = new GraphSync(Get<Spaces>(), Get<MicrosoftOAuth>(), NullLogger<GraphSync>.Instance);
        try
        {
            using (DbDoor.Of(Get<DataPaths>().UserDb(_fx.Id("ben"))).Close(TimeSpan.FromSeconds(30), longer: true) ?? throw new TimeoutException())
            {
                Assert.Throws<UpdatePendingException>(() => Graph.All(space.Db));
                await sync.RoundAsync(CancellationToken.None); // holt ab
                await sync.RoundAsync(CancellationToken.None); // prüft nur, ob etwas wartet
            }
        }
        finally { space.UpdateSettings(s => s.MailAccounts.RemoveAll(a => a.Id == "ms")); }
    }

    /// <summary>Das Konto ist geöffnet, seine Einstellungen sind aber noch nicht gelesen: so nach dem Tausch der Datei, wenn gleich die nächste Reparatur folgt.</summary>
    [Fact]
    public async Task Mailabruf_und_Aufraeumen_ueberstehen_die_Reparatur_einer_Benutzerdatenbank()
    {
        var spaces = new Spaces(Get<UserStore>(), Get<DataPaths>());
        var space = spaces.Get(_fx.Id("ben"));
        using var pool = new ImapPool();
        using var sync = new MailSync(spaces, pool, NullLogger<MailSync>.Instance);
        using var cleanup = new MailCleanup(spaces, pool, sync, NullLogger<MailCleanup>.Instance);
        using (DbDoor.Of(Get<DataPaths>().UserDb(_fx.Id("ben"))).Close(TimeSpan.FromSeconds(30), longer: true) ?? throw new TimeoutException())
        {
            Assert.Throws<UpdatePendingException>(() => space.Settings);
            sync.Round(new(), CancellationToken.None);
            await cleanup.RoundAsync(CancellationToken.None);
        }
        Assert.NotNull(space.Settings);
        sync.Round(new(), CancellationToken.None);
    }

    [Fact]
    public async Task Chat_Meldungen_laufen_weiter_wenn_die_Browser_Abos_nicht_lesbar_sind()
    {
        var chat = Get<ChatStore>();
        var push = new ChatPush(chat, Get<Spaces>(), Get<UserStore>(), Get<Fcm>(), Get<WebPush>(), NullLogger<ChatPush>.Instance);
        await push.StartAsync(CancellationToken.None);
        try
        {
            using (DbDoor.Of(Path.Combine(Get<DataPaths>().Root, "push.db")).Close(TimeSpan.FromSeconds(30), longer: true) ?? throw new TimeoutException())
            {
                Assert.Throws<UpdatePendingException>(() => Get<WebPush>().Users());
                chat.Post(_fx.Id("anna"), chat.OpenDirect(_fx.Id("anna"), _fx.Id("ben")), "Hallo");
                await Task.WhenAny(push.ExecuteTask!, Task.Delay(2500));
                Assert.False(push.ExecuteTask!.IsCompleted);
            }
        }
        finally { await push.StopAsync(CancellationToken.None); }
    }
}
