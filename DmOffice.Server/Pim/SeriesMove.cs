using DmOffice.Dav;

namespace DmOffice.Pim;

/// <summary>
/// Eine Serie als Ganzes verschieben: Wohin die Wiederholungsregel, ihr Ende (UNTIL), ihr Beginn und jedes einzelne Vorkommen wandern,
/// wenn ein Vorkommen an einen anderen Platz gelegt wird. Gerechnet wird in der Ortszeit der Serie. Regeln, die sich auf den neuen Tag oder die neue Uhrzeit nicht übertragen
/// lassen, lehnt <see cref="Rule"/> ab - sonst bliebe die Regel am alten Tag, und abgesagte oder geänderte Vorkommen fänden ihren Platz nicht mehr.
/// </summary>
internal sealed class SeriesMove
{
    public const string NotMovable = "Die Wiederholung dieser Serie lässt sich nicht auf einen anderen Tag oder eine andere Uhrzeit übertragen. Die Serie bleibt unverändert. Im Termin kannst du eine neue Wiederholung wählen.";

    private static readonly string[] Weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

    private readonly DateTime _begin, _from, _to;
    private readonly bool _kindChanged, _toAllDay, _over, _keep;
    private readonly TimeZoneInfo _fromZone, _toZone;
    private readonly int _months;
    /// <summary>Um so viele Tage wandert jedes Vorkommen. 0 auch dann, wenn die Regel stehen bleibt, weil sie den neuen Tag schon enthält.</summary>
    private int _days;
    /// <summary>Die Regel mit mehreren Wochentagen bleibt, wie sie ist: Sie enthält den neuen Tag schon.</summary>
    private bool _stays;
    /// <summary>Monatlich und jährlich ohne n-ten Wochentag: so viele Monate liegen zwischen zwei Vorkommen; sonst 0.</summary>
    private int _monthStep;
    /// <summary>Monatlich und jährlich: das Vorkommen der bisherigen und der neuen Regel in einem Monat.</summary>
    private Func<int, int, DateTime?>? _was, _will;

    /// <param name="begin">Bisheriger Beginn der Serie in ihrer Ortszeit (ganztägig: Mitternacht).</param>
    /// <param name="from">Bisheriger Platz des bearbeiteten Vorkommens als Ortszeit der Serie.</param>
    /// <param name="to">Sein neuer Platz als Ortszeit der Serie.</param>
    /// <param name="fromZone">Zone, in der begin und from gelten; ganztägig UTC.</param>
    /// <param name="over">Das bearbeitete Vorkommen ist einzeln geändert: Es behält seinen Platz und wird nicht zum Beginn der Serie.</param>
    /// <param name="keep">Der Benutzer hat die Regel vor sich: Sie wird nicht umgeschrieben, sondern das Verschieben abgelehnt.</param>
    public SeriesMove(DateTime begin, DateTime from, bool fromAllDay, TimeZoneInfo fromZone, DateTime to, bool toAllDay, TimeZoneInfo toZone, bool over, bool keep)
    {
        (_begin, _from, _to, _fromZone, _toZone, _toAllDay, _over, _keep) = (begin, from, to, fromZone, toZone, toAllDay, over, keep);
        _kindChanged = fromAllDay != toAllDay;
        _days = (to.Date - from.Date).Days;
        _months = (to.Year - from.Year) * 12 + to.Month - from.Month;
    }

    /// <summary>Wohin ein Vorkommen der Serie wandert (Ortszeit der Serie).</summary>
    public DateTime Map(DateTime wall)
    {
        if (!_kindChanged && !OnRule(wall)) return wall + Shift;
        var time = _kindChanged ? _to.TimeOfDay : wall.TimeOfDay - _from.TimeOfDay + _to.TimeOfDay;
        return Day(wall) + time;
    }

    private TimeSpan Shift => TimeSpan.FromDays(_days) + (_to.TimeOfDay - _from.TimeOfDay);

    /// <summary>Der neue Beginn der Serie, nach <see cref="Rule"/>. Er liegt auf einem Tag der Regel.</summary>
    public DateTime Begin()
    {
        // „Erst ab Montag“: Das erste Vorkommen bestimmt den Beginn, spätere lassen ihn stehen
        if (_stays && !_over && _begin == _from) return _to;
        if (_monthStep == 0) return Map(_begin);
        // Hat der Monat den Tag nicht (31. im April), gilt der nächste, der ihn hat
        var month = new DateTime(_begin.Year, _begin.Month, 1).AddMonths(_months);
        for (int i = 0; i < 100 && _to.Day > DateTime.DaysInMonth(month.Year, month.Month); i++) month = month.AddMonths(_monthStep);
        if (_to.Day > DateTime.DaysInMonth(month.Year, month.Month)) throw new ArgumentException(NotMovable);
        return month.AddDays(_to.Day - 1) + Map(_begin).TimeOfDay;
    }

    /// <summary>
    /// Eine neu gewählte Regel, an einem späteren Vorkommen gesetzt: der erste Tag ab dem Beginn der Serie, der zu ihr passt - sonst
    /// gälte „jährlich am 5. März“ am Tag des Beginns. Regeln, die das Auswahlfeld nicht anbietet, lassen den Beginn stehen.
    /// </summary>
    /// <param name="to">Das bearbeitete Vorkommen: Es liegt auf der gewählten Regel.</param>
    public static DateTime FirstDay(string rule, DateTime begin, DateTime to)
    {
        var parts = rule.ToUpperInvariant().Split(';', StringSplitOptions.RemoveEmptyEntries).Select(p => p.Split('=', 2))
            .Where(p => p.Length == 2).GroupBy(p => p[0]).ToDictionary(g => g.Key, g => g.First()[1]);
        if (parts.Keys.Any(k => k is not ("FREQ" or "INTERVAL" or "BYDAY" or "BYMONTHDAY" or "COUNT" or "UNTIL" or "WKST"))) return begin;
        var interval = parts.TryGetValue("INTERVAL", out var n) && int.TryParse(n, out var i) && i > 0 ? i : 1;
        var months = parts["FREQ"] == "MONTHLY" ? interval : 12 * interval;
        parts.TryGetValue("BYDAY", out var byDay);
        Func<DateTime, bool>? fits = parts["FREQ"] switch
        {
            "WEEKLY" => d => (byDay == null ? d.DayOfWeek == to.DayOfWeek : byDay.Split(',').Contains(Weekdays[(int)d.DayOfWeek]))
                && Weeks(d, to, parts.GetValueOrDefault("WKST")) % interval == 0,
            "MONTHLY" or "YEARLY" when byDay == null && parts.GetValueOrDefault("BYMONTHDAY", to.Day.ToString()) == to.Day.ToString() =>
                d => d.Day == to.Day && ((to.Year - d.Year) * 12 + to.Month - d.Month) % months == 0,
            _ => null,
        };
        if (fits == null) return begin;
        var day = begin.Date;
        while (day < to.Date && !fits(day)) day = day.AddDays(1);
        return day + begin.TimeOfDay;
    }

    /// <summary>So viele Kalenderwochen liegen zwischen zwei Tagen.</summary>
    private static int Weeks(DateTime from, DateTime to, string? weekStart)
    {
        var first = Math.Max(0, Array.IndexOf(Weekdays, weekStart?.ToUpperInvariant() ?? "MO"));
        DateTime Week(DateTime d) => d.Date.AddDays(-(((int)d.DayOfWeek - first + 7) % 7));
        return (Week(to) - Week(from)).Days / 7;
    }

    private bool OnRule(DateTime wall) => _was != null && _was(wall.Year, wall.Month) == wall.Date;

    private DateTime Day(DateTime wall)
    {
        if (!OnRule(wall)) return wall.Date.AddDays(_days);
        var month = new DateTime(wall.Year, wall.Month, 1).AddMonths(_months);
        return _will!(month.Year, month.Month) ?? wall.Date.AddDays(_days);
    }

    /// <summary>
    /// Die Regel am neuen Platz. Wöchentlich drehen sich die Wochentage mit - außer mehrere Wochentage enthalten den neuen Tag schon:
    /// „Jeden Werktag“ bleibt von Montag bis Freitag. Monatlich und jährlich gilt der neue Tag im Monat (auch „zweiter Montag“ →
    /// „dritter Dienstag“). Danach bildet <see cref="Map"/> auch monatliche Vorkommen richtig ab.
    /// </summary>
    public string Rule(string rule)
    {
        var parts = rule.Split(';', StringSplitOptions.RemoveEmptyEntries).Select(p => p.Split('=', 2))
            .Where(p => p.Length == 2).Select(p => (Key: p[0].Trim().ToUpperInvariant(), Value: p[1].Trim())).ToList();
        string? Get(string key) => parts.Where(p => p.Key == key).Select(p => p.Value).FirstOrDefault();
        void Set(string key, string? value)
        {
            // Vor den Augen des Benutzers wechselt nur das Ende der Wiederholung
            if (_keep && key != "UNTIL" && value != Get(key)) throw new ArgumentException(NotMovable);
            var at = parts.FindIndex(p => p.Key == key);
            if (value == null) { if (at >= 0) parts.RemoveAt(at); }
            else if (at >= 0) parts[at] = (key, value);
            else parts.Add((key, value));
        }

        var freq = Get("FREQ")?.ToUpperInvariant();
        var subDaily = freq is "HOURLY" or "MINUTELY" or "SECONDLY";
        // Uhrzeit in der Regel: nur, wenn sie genau die des Beginns nennt
        foreach (var (key, was, will) in new[] { ("BYHOUR", _from.Hour, _to.Hour), ("BYMINUTE", _from.Minute, _to.Minute), ("BYSECOND", _from.Second, _to.Second) })
        {
            if (Get(key) is not { } value || (was == will && !_kindChanged)) continue;
            if (value != was.ToString() && value != was.ToString("00")) throw new ArgumentException(NotMovable);
            Set(key, _toAllDay ? null : will.ToString());
        }
        if (subDaily && _kindChanged) throw new ArgumentException(NotMovable);

        if (_days != 0)
        {
            if (Get("BYWEEKNO") != null || Get("BYYEARDAY") != null) throw new ArgumentException(NotMovable);
            if (freq is "MONTHLY" or "YEARLY") MoveInMonth(freq, Get, Set);
            else
            {
                if (Get("BYMONTH") != null || Get("BYMONTHDAY") != null || Get("BYSETPOS") != null) throw new ArgumentException(NotMovable);
                if (Get("BYDAY") is { } days)
                {
                    // Stündlich und öfter: Mit der Uhrzeit wechselte ein Teil der Vorkommen den Tag, ein anderer nicht
                    if (subDaily && _from.TimeOfDay != _to.TimeOfDay) throw new ArgumentException(NotMovable);
                    var old = days.Split(',').Select(d => d.Trim().ToUpperInvariant()).Distinct().ToList();
                    if (old.Count > 1 && old.Contains(Weekdays[(int)_to.DayOfWeek]))
                    {
                        _stays = true;
                        // Alle zwei Wochen und mehr: In eine Woche ohne Termine gelegt, wandern die Wochen, nicht die Wochentage
                        _days = freq == "WEEKLY" && int.TryParse(Get("INTERVAL"), out var weeks) && weeks > 1 ? Weeks(_from, _to, Get("WKST")) % weeks * 7 : 0;
                    }
                    else
                    {
                        var list = days.Split(',').Select(d => Turn(d.Trim())).ToList();
                        Set("BYDAY", string.Join(",", list));
                        // Alle zwei Wochen und mehr: Welche Tage zusammengehören, hängt am Wochenbeginn - er dreht sich mit
                        if (freq == "WEEKLY" && Get("INTERVAL") is { } n && n != "1" && (list.Count > 1 || Get("WKST") != null)) Set("WKST", Turn(Get("WKST") ?? "MO"));
                    }
                }
            }
        }
        if (Get("UNTIL") is { } until) Set("UNTIL", Until(until, freq is "MONTHLY" or "YEARLY"));
        return string.Join(";", parts.Select(p => p.Key + "=" + p.Value));
    }

    private string Turn(string day)
    {
        var at = Array.IndexOf(Weekdays, day.ToUpperInvariant());
        if (at < 0) throw new ArgumentException(NotMovable);
        return Weekdays[((at + _days) % 7 + 7) % 7];
    }

    private void MoveInMonth(string freq, Func<string, string?> get, Action<string, string?> set)
    {
        var yearly = freq == "YEARLY";
        string? byDay = get("BYDAY"), byMonthDay = get("BYMONTHDAY"), byMonth = get("BYMONTH"), pos = get("BYSETPOS");
        // Jährlich ohne Monat gälte ein Tag für jeden Monat bzw. jede Woche des Jahres
        var needsMonth = byDay != null || byMonthDay != null;
        if (byDay != null && byMonthDay != null || (yearly ? byMonth == null && needsMonth : byMonth != null)
            || byMonth != null && byMonth != _from.Month.ToString() && byMonth != _from.Month.ToString("00"))
            throw new ArgumentException(NotMovable);
        bool InYear(int month) => !yearly || month == _from.Month;
        int fromDay = _from.Day, toDay = _to.Day;
        if (byDay != null)
        {
            // „2MO“ bzw. „MO“ mit BYSETPOS=2: der zweite Montag, „-1FR“: der letzte Freitag
            var name = byDay.Length >= 2 ? byDay[^2..].ToUpperInvariant() : "";
            var number = byDay.Length > 2 ? byDay[..^2] : pos;
            if (byDay.Length > 2 && pos != null || Array.IndexOf(Weekdays, name) != (int)_from.DayOfWeek || !int.TryParse(number, out var n)
                || Nth(_from.Year, _from.Month, n, _from.DayOfWeek) != _from.Date) throw new ArgumentException(NotMovable);
            var last = toDay + 7 > DateTime.DaysInMonth(_to.Year, _to.Month);
            var m = last && (n == -1 || toDay > 28) ? -1 : (toDay - 1) / 7 + 1;
            var day = Weekdays[(int)_to.DayOfWeek];
            if (byDay.Length > 2) set("BYDAY", m + day);
            else { set("BYDAY", day); set("BYSETPOS", m.ToString()); }
            _was = (y, month) => InYear(month) ? Nth(y, month, n, _from.DayOfWeek) : null;
            _will = (y, month) => Nth(y, month, m, _to.DayOfWeek);
        }
        else
        {
            if (pos != null || byMonthDay != null && byMonthDay != fromDay.ToString() && byMonthDay != fromDay.ToString("00")) throw new ArgumentException(NotMovable);
            if (byMonthDay != null) set("BYMONTHDAY", toDay.ToString());
            DateTime In(int y, int month, int day) => new(y, month, Math.Min(day, DateTime.DaysInMonth(y, month)));
            _was = (y, month) => InYear(month) ? In(y, month, fromDay) : null;
            _will = (y, month) => In(y, month, toDay);
        }
        if (byMonth != null) set("BYMONTH", _to.Month.ToString());
        // Liegt der Beginn selbst nicht auf der Regel, bliebe er als zusätzlicher Termin stehen
        if (!OnRule(_begin)) throw new ArgumentException(NotMovable);
        if (byDay == null) _monthStep = (yearly ? 12 : 1) * (int.TryParse(get("INTERVAL"), out var step) && step > 0 ? step : 1);
    }

    private static DateTime? Nth(int year, int month, int n, DayOfWeek day)
    {
        if (n == 0) return null;
        var length = DateTime.DaysInMonth(year, month);
        var first = 1 + ((int)day - (int)new DateTime(year, month, 1).DayOfWeek + 7) % 7;
        var at = n > 0 ? first + 7 * (n - 1) : first + 7 * ((length - first) / 7) + 7 * (n + 1);
        return at < 1 || at > length ? null : new DateTime(year, month, at);
    }

    /// <summary>Das Ende der Regel wandert mit: Es bleiben dieselben Vorkommen davor und danach.</summary>
    private string Until(string value, bool monthly)
    {
        var p = new Prop("UNTIL", value);
        if (Ics.Time(p, _fromZone, out var dateOnly) is not DateTime utc) return value;
        var wall = dateOnly ? utc.Date : Wall(utc, _fromZone);
        DateTime moved;
        if (!_kindChanged && !(monthly && _was != null)) moved = dateOnly ? wall.AddDays(_days) : wall + Shift;
        else
        {
            // Der letzte Tag, an dem ein Vorkommen noch zählt
            var day = dateOnly || wall.TimeOfDay >= _from.TimeOfDay ? wall.Date : wall.Date.AddDays(-1);
            if (monthly && _was?.Invoke(day.Year, day.Month) is { } inMonth)
                day = day >= inMonth ? Day(inMonth) : Day(inMonth).AddDays(-1);
            else if (_days != 0) day = day.AddDays(_days);
            moved = day + _to.TimeOfDay;
        }
        if (_toAllDay || (dateOnly && !_kindChanged)) return Ics.Date(moved);
        return value.EndsWith('Z') || _kindChanged ? Ics.Utc(Ics.ToUtc(moved, _toZone)) : moved.ToString("yyyyMMdd'T'HHmmss", System.Globalization.CultureInfo.InvariantCulture);
    }

    public static DateTime Wall(DateTime utc, TimeZoneInfo tz) =>
        DateTime.SpecifyKind(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), tz), DateTimeKind.Unspecified);
}
