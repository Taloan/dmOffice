namespace DmOffice.Core;

/// <summary>Ein Konto oder Team, dessen Datenbank sich gerade nicht öffnen lässt.</summary>
public sealed record ClosedAccount(string Id, string Name);

/// <summary>Dateien eines solchen Kontos bleiben an diesem Ort liegen, bis seine Datenbank wieder zu öffnen ist und alles geholt ist.</summary>
public sealed class HeldAccount
{
    public string UserId { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>Der Storage Extender von damals samt Zugangsdaten - eingepackt wie die aktuellen.</summary>
    public FormerTarget At { get; set; } = new();
}

/// <summary>
/// Der Admin hat den Storage Extender ausgeschaltet oder umgestellt, obwohl sich Datenbanken nicht öffnen ließen: Ihre Dateien liegen
/// vielleicht nur dort, und niemand kann es nachsehen. dmOffice merkt sich deshalb Konto und Ort, löscht dort nichts von ihnen und holt
/// die Dateien, sobald sich die Datenbank wieder öffnen lässt (S3Mirror.HeldAsync, beim Öffnen einer Datei sofort).
/// </summary>
public static class HeldAccounts
{
    public static bool SamePlace(FormerTarget a, FormerTarget b) => FormerTargets.PlaceOf(a) == FormerTargets.PlaceOf(b);

    public static bool Has(ServerSettings s, string userId) => s.HeldAccounts.Any(h => h.UserId == userId);

    public static void Add(ServerSettings s, IEnumerable<ClosedAccount> accounts, FormerTarget at)
    {
        foreach (var a in accounts)
        {
            s.HeldAccounts.RemoveAll(h => h.UserId == a.Id && SamePlace(h.At, at));
            s.HeldAccounts.Add(new HeldAccount { UserId = a.Id, Name = a.Name, At = at });
        }
    }

    /// <summary>Zugangsdaten dieses Orts ausdrücklich gelöscht: auch hier vergessen. Die Dateien bleiben; neu eingetragen, geht es weiter.</summary>
    public static void DropSecrets(ServerSettings s, FormerTarget at)
    {
        foreach (var h in s.HeldAccounts.Where(h => SamePlace(h.At, at))) h.At.Secret = h.At.WebDavPassword = null;
    }

    /// <summary>
    /// Gehört dieser Schlüssel zu einem solchen Konto? Zählt an jedem Ort, denn derselbe Speicher kann unter mehreren Angaben eingetragen
    /// sein. Die Kennung ist einmalig und immer ein ganzer Ordnername.
    /// </summary>
    public static bool Covers(ServerSettings s, string key) => s.HeldAccounts.Count > 0 && key.Split('/').SkipLast(1).Any(part => Has(s, part));

    /// <summary>Namen der Konten, deren Dateien an diesem Ort noch gebraucht werden.</summary>
    public static List<string> NamesAt(ServerSettings s, FormerTarget f) =>
        s.HeldAccounts.Where(h => FormerTargets.Overlap(FormerTargets.PlaceOf(h.At), FormerTargets.PlaceOf(f))).Select(h => h.Name).Distinct().ToList();
}
