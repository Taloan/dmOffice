using DmOffice.Chat;
using DmOffice.Core;

namespace DmOffice.Household;

/// <summary>
/// KI im Haushalt (Kennung hhaiadmin): serverweite Einstellung der Verwaltung, Vorgabe deaktiviert. Jede KI-Nutzung im Haushalt braucht
/// diese Einstellung und zusätzlich die KI-Freigabe des Benutzers (<see cref="PukkiAi.Allowed"/>). Ohne Kennung zählt nur die Freigabe.
/// </summary>
public static class HouseholdAiAdmin
{
    public record Body(bool Ai);

    public static bool Enabled(ServerConfig config) => !Features.On(Features.HouseholdAiAdmin) || config.Current.HouseholdAi;

    public static bool Allowed(ServerConfig config, UserRecord? user) => Enabled(config) && PukkiAi.Allowed(config, user);

    internal static void Map(IEndpointRouteBuilder app)
    {
        var admin = app.MapGroup("/api/admin/household").RequireAuthorization("admin");
        admin.MapGet("", (ServerConfig config) => Results.Ok(new { ai = config.Current.HouseholdAi }));
        admin.MapPut("", (Body body, ServerConfig config) =>
        {
            config.Update(c => c.HouseholdAi = body.Ai);
            return Results.Ok(new { ai = body.Ai });
        });
    }
}
