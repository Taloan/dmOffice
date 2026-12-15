namespace DmOffice.Household;

/// <summary>
/// Auswertung eines Zeitraums: Haushaltssaldo (Einzahlungen und Einnahmen des Haushalts minus seine Ausgaben), Kosten nach Kategorie,
/// Händler und Monat, Pfand-Saldo. Kosten: nur vom Haushalt bezahlte Ausgaben oder (all) alle erfassten Ausgaben, auch die von
/// Mitgliedern selbst bezahlten. Buchungen zwischen Mitgliedern berühren den Haushaltssaldo nicht.
/// </summary>
public static class HouseholdReport
{
    public sealed record Slice(string? Key, long Amount, int Count);
    public sealed record Month(string Key, long Costs, long In, long Out);

    public static object Build(HouseholdStore store, HhHousehold h, string? from, string? to, bool all)
    {
        var entries = store.Entries(h.Id, from, to);
        var costs = entries.Where(e => e.Kind == "expense" && (all || e.Payer.IsHousehold)).ToList();
        var byCategory = new Dictionary<string, (long Amount, int Count)>();
        long pfandPaid = 0, pfandBack = 0;
        void Add(string? cat, long amount)
        {
            var k = cat ?? "";
            byCategory[k] = byCategory.TryGetValue(k, out var x) ? (x.Amount + amount, x.Count + 1) : (amount, 1);
        }
        foreach (var e in costs)
        {
            long rest = e.Amount;
            foreach (var it in e.Items)
            {
                rest -= it.Amount;
                if (it.Kind == "deposit") { if (it.Amount >= 0) pfandPaid += it.Amount; else pfandBack -= it.Amount; continue; }
                Add(it.Category, it.Amount);
            }
            // Ohne Positionen (oder was die Positionen nicht abdecken): Kategorie der Buchung
            if (rest != 0 || e.Items.Count == 0) Add(e.Category, rest);
        }
        var months = entries.GroupBy(e => e.Date[..7]).OrderBy(g => g.Key).Select(g => new Month(g.Key,
            g.Where(e => e.Kind == "expense" && (all || e.Payer.IsHousehold)).Sum(e => e.Amount),
            g.Where(e => e.Effect > 0).Sum(e => e.Effect), g.Where(e => e.Effect < 0).Sum(e => -e.Effect))).ToList();
        var startBalance = from != null ? store.Entries(h.Id, null, null).Where(e => string.CompareOrdinal(e.Date, from) < 0).Sum(e => e.Effect) : 0;
        return new
        {
            from, to, scope = all ? "all" : "household",
            costs = costs.Sum(e => e.Amount),
            count = costs.Count,
            // Ausgaben, die ein Mitglied selbst bezahlt hat (erfasst, belasten den Haushaltssaldo nicht)
            paidByMembers = entries.Where(e => e.Kind == "expense" && e.Payer.Type == HhParty.Member).Sum(e => e.Amount),
            deposits = entries.Where(e => e.Kind == "transfer" && e.Payee.IsHousehold).Sum(e => e.Amount),
            payouts = entries.Where(e => e.Kind == "transfer" && e.Payer.IsHousehold).Sum(e => e.Amount),
            income = entries.Where(e => e.Kind == "income" && e.Payee.IsHousehold).Sum(e => e.Amount),
            startBalance,
            change = entries.Sum(e => e.Effect),
            balance = startBalance + entries.Sum(e => e.Effect),
            pfand = new { paid = pfandPaid, back = pfandBack, saldo = pfandPaid - pfandBack },
            byCategory = byCategory.Select(kv => new Slice(kv.Key.Length == 0 ? null : kv.Key, kv.Value.Amount, kv.Value.Count)).OrderByDescending(s => s.Amount).ToList(),
            // Einnahmen des Haushalts nach Kategorie
            byIncome = entries.Where(e => e.Kind == "income" && e.Payee.IsHousehold).GroupBy(e => e.Category ?? "")
                .Select(g => new Slice(g.Key.Length == 0 ? null : g.Key, g.Sum(e => e.Amount), g.Count())).OrderByDescending(s => s.Amount).ToList(),
            byMerchant = costs.GroupBy(e => e.Party ?? "").Select(g => new Slice(g.Key.Length == 0 ? null : g.Key, g.Sum(e => e.Amount), g.Count()))
                .OrderByDescending(s => s.Amount).ToList(),
            months,
        };
    }
}
