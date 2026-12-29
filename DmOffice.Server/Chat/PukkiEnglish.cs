using System.Globalization;
using System.Text.RegularExpressions;
using DmOffice.Core;
using DmOffice.Pim;

namespace DmOffice.Chat;

/// <summary>
/// Pukki auf Englisch (Version 2.3, Schalter pukkien): Ein Benutzer mit englischer Oberfläche schreibt Pukki englisch und
/// bekommt englische Antworten und Knöpfe. Pukkis Regeln bleiben die deutschen: Englische Sätze werden an wenigen Stellen in
/// die Form gebracht, die Pukki versteht (ganze Fragen und Befehle, Datum und Uhrzeit), seine Antworten auf dem Weg in den
/// Chat übersetzt. Deutsche Benutzer gehen an allem hier vorbei.
/// </summary>
public static partial class Pukki
{
    private const RegexOptions Ci = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
    private static readonly CultureInfo EnGb = CultureInfo.GetCultureInfo("en-GB");

    /// <summary>Spricht Pukki gerade Englisch - und ist das schon eingeschaltet?</summary>
    internal static bool EnglishOn => SpeaksEnglish && Features.On(Features.PukkiEnglish);

    // ---------------- Eingabe ----------------

    private const string End = @"[\s?!.]*$";
    private const string DayEn = @"today|tomorrow|the day after tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|this week|next week|the weekend|this weekend";

    /// <summary>Englische Tageswörter für Fragen in Pukkis Wörter (Datum und Uhrzeit erkennt PukkiParse).</summary>
    private static string DayDe(string en) => en.ToLowerInvariant() switch
    {
        "today" => "heute", "tomorrow" => "morgen", "the day after tomorrow" => "übermorgen",
        "this week" => "diese woche", "next week" => "nächste woche", "the weekend" or "this weekend" => "am wochenende",
        var d => "am " + d,
    };

    /// <summary>Ganze englische Sätze, die Pukki in deutscher Form kennt: Fragen, Timer, Erinnerungen, Korrekturen, Ja und Nein.</summary>
    private static readonly (Regex Rx, Func<Match, string> To)[] InputRules =
    [
        // Ja, Nein, Arten
        (new(@"^(?:yes|yeah|yep|yup|sure|ok(?:ay)?,?\s+yes|yes please|please do|go ahead|do it)" + End, Ci), _ => "ja"),
        (new(@"^(?:no|nope|no thanks|no thank you|not now|don'?t|cancel|forget it|never ?mind)" + End, Ci), _ => "nein"),
        (new(@"^(?:as\s+an?\s+|an?\s+|make it an?\s+)?(task|event|appointment|note)" + End, Ci), m => m.Groups[1].Value.ToLowerInvariant() switch { "task" => "als aufgabe", "note" => "als notiz", _ => "als termin" }),
        // Hilfe und wer Pukki ist
        (new(@"^(?:what can you do|what do you do|how does this work|how do you work|show me what you can do|commands)" + End, Ci), _ => "hilfe"),
        // Aufgaben
        (new(@"^(?:what(?:'s| is| are)?|which|show(?: me)?|list)\s+(?:are\s+)?(?:my\s+|the\s+|all\s+)?(?:open\s+)?(?:tasks|to-?dos)(?:\s+(?:are|do i have|have i got))?(?:\s+(?:still\s+)?(?:open|left|pending))?" + End, Ci), _ => "welche aufgaben sind offen?"),
        (new(@"^(?:my\s+)?(?:open\s+)?(?:tasks|to-?dos)" + End, Ci), _ => "welche aufgaben sind offen?"),
        (new(@"^what\s+(?:do|should|must)\s+i\s+(?:still\s+)?(?:have\s+to\s+)?(?:do|get done)(?:\s+(?<d>" + DayEn + @"))?" + End, Ci), m => m.Groups["d"].Success ? $"was muss ich {DayDe(m.Groups["d"].Value)} erledigen?" : "welche aufgaben sind offen?"),
        (new(@"^(?:what(?:'s| is)|which tasks are|anything)\s+overdue" + End, Ci), _ => "was ist überfällig?"),
        (new(@"^(?:overdue tasks|what have i forgotten|did i forget anything)" + End, Ci), _ => "was ist überfällig?"),
        (new(@"^(?:which|what)\s+tasks\s+(?:are\s+)?due\s+(?:on\s+)?(?<d>" + DayEn + @")" + End, Ci), m => $"welche aufgaben sind {DayDe(m.Groups["d"].Value)} fällig?"),
        (new(@"^(?:what(?:'s| is)\s+due|tasks\s+(?:due\s+)?(?:for\s+)?)\s*(?:on\s+)?(?<d>" + DayEn + @")" + End, Ci), m => $"welche aufgaben sind {DayDe(m.Groups["d"].Value)} fällig?"),
        // Einkaufsliste
        (new(@"^(?:what(?:'s| is)\s+on|show(?: me)?|open|read(?: me)?)\s+(?:the|my|our)\s+(?:shopping\s+)?list" + End, Ci), _ => "was steht auf der einkaufsliste?"),
        (new(@"^(?:(?:the|my|our)\s+)?shopping list" + End, Ci), _ => "was steht auf der einkaufsliste?"),
        (new(@"^what\s+do\s+(?:we|i)\s+need(?:\s+to\s+buy)?" + End, Ci), _ => "was steht auf der einkaufsliste?"),
        (new(@"^(?:is|are)\s+(?<i>.+?)\s+(?:already\s+)?on\s+(?:the|my|our)\s+(?:shopping\s+)?list" + End, Ci), m => $"steht {m.Groups["i"].Value} auf der einkaufsliste?"),
        (new(@"^(?:do\s+we|do\s+i)\s+(?:still\s+)?need\s+(?<i>.+?)" + End, Ci), m => $"brauchen wir {m.Groups["i"].Value}?"),
        (new(@"^(?:please\s+)?(?:add|put|write)\s+(?<i>.+?)\s+(?:on|to)\s+(?:the|my|our)\s+shopping\s+list" + End, Ci), m => $"schreib {m.Groups["i"].Value} auf die einkaufsliste"),
        (new(@"^(?:please\s+)?(?:add|put|write)\s+(?<i>.+?)\s+(?:on|to)\s+(?:the|my|our)\s+list" + End, Ci), m => $"schreib {m.Groups["i"].Value} auf die liste"),
        (new(@"^(?:please\s+)?(?:remove|delete|cross off|take)\s+(?<i>.+?)\s+(?:off|from)\s+(?:the|my|our)\s+(?:shopping\s+)?list" + End, Ci), m => $"streich {m.Groups["i"].Value} von der liste"),
        (new(@"^(?:i(?:'ve| have)?\s+|we(?:'ve| have)?\s+)?(?:bought|got)\s+(?<i>.+?)" + End, Ci), m => $"{m.Groups["i"].Value} gekauft"),
        (new(@"^(?<i>.+?)\s+(?:is\s+|are\s+)?(?:bought|done|finished|completed|ticked off)" + End, Ci), m => $"{m.Groups["i"].Value} erledigt"),
        (new(@"^(?:mark|tick off|check off)\s+(?<i>.+?)(?:\s+as\s+done)?" + End, Ci), m => $"{m.Groups["i"].Value} erledigt"),
        (new(@"^(?:we(?:'re| are)|i(?:'m| am))\s+out\s+of\s+(?<i>.+?)" + End, Ci), m => $"wir brauchen {m.Groups["i"].Value}"),
        // Termine
        (new(@"^(?:what(?:'s| is)|when(?:'s| is))\s+my\s+next\s+(?:appointment|event|meeting)" + End, Ci), _ => "was ist mein nächster termin?"),
        (new(@"^(?:what(?:'s| is)\s+next|what(?:'s| is) left today|what else is on today)" + End, Ci), _ => "was steht heute noch an?"),
        (new(@"^when\s+(?:is|was|are|do i have|have i got)\s+(?:the|my|our)?\s*(?:next\s+)?(?<q>.+?)" + End, Ci), m => $"wann ist {m.Groups["q"].Value}?"),
        (new(@"^where\s+is\s+(?:the|my|our)?\s*(?:next\s+)?(?<q>.+?)" + End, Ci), m => $"wo ist {m.Groups["q"].Value}?"),
        (new(@"^(?:is\s+there\s+anything|do\s+i\s+have\s+anything|am\s+i\s+free|am\s+i\s+busy)\s+(?<d>" + DayEn + @")?\s*at\s+(?<t>\d{1,2}(?::\d{2})?\s*(?:am|pm)?)" + End, Ci),
            m => $"hab ich {(m.Groups["d"].Success ? DayDe(m.Groups["d"].Value) + " " : "")}um {m.Groups["t"].Value} zeit?"),
        // Essen
        (new(@"^what(?:'s| is)\s+for\s+(?<m>breakfast|lunch|dinner)(?:\s+(?<d>" + DayEn + @"))?" + End, Ci),
            m => $"was gibt es {(m.Groups["d"].Success ? DayDe(m.Groups["d"].Value) : "heute")} zum {MealDe(m.Groups["m"].Value)}?"),
        (new(@"^what\s+(?:are\s+we|am\s+i)\s+(?:having|eating)(?:\s+(?<d>" + DayEn + @"))?" + End, Ci),
            m => $"was gibt es {(m.Groups["d"].Success ? DayDe(m.Groups["d"].Value) : "heute")} zu essen?"),
        (new(@"^(?<m>breakfast|lunch|dinner)\s+(?<rest>.+)$", Ci), m => MealDe(m.Groups["m"].Value).ToLowerInvariant() + " " + m.Groups["rest"].Value),
        // Notizen, Kontakte, Geburtstage
        (new(@"^(?:show(?: me)?|what are|list)?\s*(?:my\s+)?(?:latest\s+|recent\s+|last\s+)?notes" + End, Ci), _ => "meine letzten notizen"),
        (new(@"^(?:what(?:'s| is)\s+)?(?<w>.+?)'s\s+(?:phone\s+number|number|phone|mobile|e-?mail(?: address)?|address)" + End, Ci), m => $"nummer von {m.Groups["w"].Value}"),
        (new(@"^(?:what(?:'s| is)\s+the\s+)?(?:phone\s+number|number|e-?mail(?: address)?|address)\s+(?:of|for)\s+(?<w>.+?)" + End, Ci), m => $"nummer von {m.Groups["w"].Value}"),
        (new(@"^when\s+is\s+(?<w>.+?)'s\s+birthday" + End, Ci), m => $"wann hat {m.Groups["w"].Value} geburtstag?"),
        (new(@"^(?:whose|who has (?:a|their))\s+birthday(?:\s+is)?\s+(?<d>" + DayEn + @")" + End, Ci), m => $"wer hat {DayDe(m.Groups["d"].Value)} geburtstag?"),
        // Timer
        (new(@"^(?:set\s+(?:a\s+)?)?(?<n>[\p{L}\-]+\s+)?timer\s+(?:for\s+)?(?<d>\d+|an?|one|half an?)\s*(?<u>minutes?|mins?|hours?|hrs?|h|m)?" + End, Ci), m => TimerDe(m)),
        (new(@"^(?:which|what)\s+timers?\s+(?:are\s+)?(?:running|set|on)|^(?:my\s+)?timers" + End, Ci), _ => "welche timer laufen?"),
        (new(@"^how\s+(?:long|much time)\s+(?:is\s+)?left(?:\s+on\s+the\s+timer)?" + End, Ci), _ => "welche timer laufen?"),
        (new(@"^(?:cancel|stop|delete)\s+(?:the\s+|all\s+(?:the\s+)?)?(?<n>.+?\s+)?timers?" + End, Ci), m => (m.Value.Contains("all", StringComparison.OrdinalIgnoreCase) ? "alle timer" : m.Groups["n"].Success ? "timer " + m.Groups["n"].Value.Trim() : "timer") + " abbrechen"),
        (new(@"^(?:extend|add)\s+(?:the\s+)?timer\s+(?:by\s+)?(?<m>\d+)\s*(?:minutes?|mins?)" + End, Ci), m => $"timer um {m.Groups["m"].Value} minuten verlängern"),
        (new(@"^add\s+(?<m>\d+)\s*(?:minutes?|mins?)\s+to\s+(?:the\s+)?timer" + End, Ci), m => $"timer um {m.Groups["m"].Value} minuten verlängern"),
        // Erinnerungen
        (new(@"^(?:which|what)\s+reminders\s+(?:do\s+i\s+have|are\s+there|are\s+set)|^(?:show\s+(?:me\s+)?)?(?:my\s+)?reminders" + End, Ci), _ => "welche erinnerungen habe ich?"),
        (new(@"^(?:delete|cancel|remove)\s+(?:the\s+)?reminder\s+(?:for\s+|about\s+)?(?<n>.+?)" + End, Ci), m => $"erinnerung {m.Groups["n"].Value} löschen"),
        (new(@"^(?:move|change)\s+(?:the\s+)?reminder\s+(?:for\s+|about\s+)?(?<n>.+?)\s+to\s+(?<t>.+?)" + End, Ci), m => $"erinnerung {m.Groups["n"].Value} auf {m.Groups["t"].Value} verschieben"),
        (new(@"^(?:remind me\s+)?again\s+in\s+(?<x>.+?)" + End, Ci), m => $"in {m.Groups["x"].Value} noch mal"),
        // Korrekturen: „make it 4pm“, „move it to Friday“
        (new(@"^(?:no,?\s+)?(?:make\s+it|change\s+it\s+to|change\s+the\s+time\s+to)\s+(?<x>.+?)" + End, Ci), m => $"mach {m.Groups["x"].Value} draus"),
        (new(@"^(?:no,?\s+)?(?:move|push|shift|reschedule)\s+(?:it|that|this)\s+(?:to\s+)?(?<x>.+?)" + End, Ci), m => $"verschieb auf {m.Groups["x"].Value}"),
        (new(@"^(?:delete|remove)\s+(?:it|that|this)" + End, Ci), _ => "rückgängig"),
        // Datum und Uhrzeit
        (new(@"^(?:what(?:'s| is)\s+(?:the\s+)?date(?:\s+today)?|what\s+day\s+is\s+(?:it|today)(?:\s+today)?)" + End, Ci), _ => "welcher tag ist heute?"),
        (new(@"^what\s+day\s+is\s+(?:it\s+)?tomorrow" + End, Ci), _ => "welcher tag ist morgen?"),
        (new(@"^(?:what(?:'s| is)\s+the\s+)?(?:week number|calendar week)" + End, Ci), _ => "welche kalenderwoche?"),
        (new(@"^what\s+week\s+is\s+it" + End, Ci), _ => "welche kalenderwoche?"),
        // Überblick
        (new(@"^what(?:'s| is)\s+on\s+(?<d>this week|next week|the weekend|this weekend)" + End, Ci), m => $"was steht {DayDe(m.Groups["d"].Value)} an?"),
        (new(@"^(?:what(?:'s| is)|what do i have)\s+(?:on\s+)?(?<d>this week|next week|the weekend|this weekend)" + End, Ci), m => $"was steht {DayDe(m.Groups["d"].Value)} an?"),
        // Kleine Worte
        (new(@"^(?:good\s+)?night" + End, Ci), _ => "gute nacht"),
        (new(@"^(?:i(?:'m| am)\s+(?:so\s+|really\s+|very\s+)?tired)" + End, Ci), _ => "ich bin müde"),
        (new(@"^(?:i(?:'m| am)\s+(?:fine|good|great|ok(?:ay)?)|fine|good|great|not bad|all good)(?:,?\s*(?:thanks|thank you))?(?:,?\s*(?:and you|you))?" + End, Ci), m => "gut" + (Regex.IsMatch(m.Value, "you", Ci) ? ", und dir?" : "")),
        (new(@"^(?:i(?:'m| am)\s+)?(?:not (?:so |too )?(?:good|great)|bad|so-so|meh)" + End, Ci), _ => "nicht so gut"),
        (new(@"^(?:i(?:'m| am)\s+)?(?:so\s+)?(?:stressed|overwhelmed)" + End, Ci), _ => "ich bin gestresst"),
        (new(@"^(?:i(?:'m| am)\s+)?(?:sick|ill|not feeling well)" + End, Ci), _ => "ich bin krank"),
        (new(@"^(?:i(?:'m| am)\s+)?(?:so\s+)?(?:hungry)" + End, Ci), _ => "ich habe hunger"),
        (new(@"^(?:i(?:'m| am)\s+)?(?:so\s+)?(?:bored)" + End, Ci), _ => "mir ist langweilig"),
        (new(@"^(?:i(?:'m| am)\s+)?(?:so\s+)?(?:sad|lonely|down)" + End, Ci), _ => "ich bin traurig"),
        (new(@"^(?:i(?:'m| am)\s+)?(?:so\s+)?(?:happy|glad)" + End, Ci), _ => "ich bin glücklich"),
        (new(@"^(?:what(?:'s| is)\s+)?today'?s date" + End, Ci), _ => "welcher tag ist heute?"),
        (new(@"^(?:what(?:'s| is)\s+)?(?<a>-?\d+(?:\.\d+)?)\s*(?<op>plus|minus|times|divided by|\+|-|\*|x|/)\s*(?<b>-?\d+(?:\.\d+)?)" + End, Ci),
            m => $"was ist {m.Groups["a"].Value} {m.Groups["op"].Value.ToLowerInvariant() switch { "plus" or "+" => "+", "minus" or "-" => "-", "times" or "*" or "x" => "mal", _ => "durch" }} {m.Groups["b"].Value}?"),
        (new(@"^(?:what(?:'s| is)\s+)?(?<p>\d+(?:\.\d+)?)\s*(?:%|percent)\s+of\s+(?<b>\d+(?:\.\d+)?)" + End, Ci), m => $"{m.Groups["p"].Value} % von {m.Groups["b"].Value}"),
        (new(@"^(?:what(?:'s| is)\s+)?(?:the\s+)?square root of\s+(?<a>\d+(?:\.\d+)?)" + End, Ci), m => $"wurzel aus {m.Groups["a"].Value}"),
        (new(@"^(?:sorry|oops|my bad|my mistake|typo)" + End, Ci), _ => "sorry"),
        (new(@"^(?:are you there|test|testing)" + End, Ci), _ => "test"),
        (new(@"^(?:you(?:'re| are)\s+(?:so\s+|really\s+)?(?:great|awesome|smart|clever|the best|helpful|cool|nice|amazing))" + End, Ci), _ => "du bist toll"),
        (new(@"^(?:you(?:'re| are)\s+(?:so\s+|really\s+)?(?:stupid|useless|dumb|bad|annoying))" + End, Ci), _ => "du bist doof"),
        (new(@"^(?:what\s+should\s+i\s+(?:eat|cook))(?:\s+(?<d>today|tomorrow))?" + End, Ci), m => $"was gibt es {(m.Groups["d"].Success ? DayDe(m.Groups["d"].Value) : "heute")} zu essen?"),
        (new(@"^(?:bye|goodbye|see you|see ya|later|talk later|cu)" + End, Ci), _ => "tschüss"),
        (new(@"^(?:what\s+are\s+you|introduce\s+yourself)" + End, Ci), _ => "wer bist du"),
        (new(@"^(?:what\s+is\s+my\s+name|who\s+am\s+i|do you know me)" + End, Ci), _ => "wer bin ich"),
    ];

    private static string MealDe(string en) => en.ToLowerInvariant() switch { "breakfast" => "Frühstück", "lunch" => "Mittagessen", _ => "Abendessen" };

    private static string TimerDe(Match m)
    {
        var d = m.Groups["d"].Value.ToLowerInvariant();
        var unit = m.Groups["u"].Value.ToLowerInvariant();
        var hours = unit.StartsWith('h');
        var amount = d.StartsWith("half") ? (hours || unit.Length == 0 ? "30" : "1") : d is "a" or "an" or "one" ? "1" : d;
        if (d.StartsWith("half") && (hours || unit.Length == 0)) hours = false;
        var name = m.Groups["n"].Success ? m.Groups["n"].Value.Trim() : "";
        if (name.Equals("a", StringComparison.OrdinalIgnoreCase) || name.Equals("the", StringComparison.OrdinalIgnoreCase)) name = "";
        return (name.Length > 0 ? name + "-" : "") + "timer " + amount + (hours ? " stunden" : " minuten");
    }

    /// <summary>Englischen Satz in die Form bringen, die Pukki kennt - sonst unverändert (Termine, Aufgaben: das Datum macht PukkiParse).</summary>
    internal static string EnglishInput(string t)
    {
        var s = t.Trim();
        // Anrede vorweg bleibt (Lead): „Hi Pukki, what's on tomorrow?“ - der Rest wird umgeschrieben
        var lead = Regex.Match(s, @"^(?<l>(?:(?:hi|hello|hey|good morning|good evening|morning|thanks|thank you)\b[\s,!.]*)?(?:pukki\b[\s,!.]*)?)(?<r>.*)$", Ci | RegexOptions.Singleline);
        var prefix = lead.Groups["l"].Value;
        var rest = lead.Groups["r"].Value;
        if (rest.Length == 0) return s;
        rest = Regex.Replace(rest, @"^(?:please|can you|could you|would you)\s+(?=(?:show|tell|list|read|add|put|write|remove|delete|set|cancel|stop|move|make)\b)", "", Ci);
        rest = Regex.Replace(rest, @"^tell me\s+", "", Ci);
        if (EnglishInputMore(rest) is { } more) return prefix + more;
        foreach (var (rx, to) in InputRules)
        {
            var m = rx.Match(rest);
            if (m.Success) return prefix + to(m);
        }
        return s;
    }

    /// <summary>Ausdrücklich genannte Liste: „task call Tom on my Work list“, „add tidy garage to Home“, „Work: send report“.</summary>
    private static Reply? EnglishCommand(Ctx c, string t)
    {
        // Mit „task/add …“ vorweg reicht der Name, sonst muss „list“ dahinter stehen („… go to work“ bleibt ein Termin)
        var m = Regex.Match(t, @"^(?<cmd>(?:task|todo|to-do|add|put|write)\s+)?(?<body>.+?)\s+(?:on|to|in|into)\s+(?:the\s+|my\s+|our\s+)?(?<list>[\p{L}\d][\p{L}\d \-]*?)(?<suffix>\s+list)?" + End, Ci);
        if (m.Success && (m.Groups["cmd"].Success || m.Groups["suffix"].Success)
            && !Regex.IsMatch(m.Groups["list"].Value, @"^shopping$", Ci)
            && FindTarget(c, "task", m.Groups["list"].Value) is { } to) return Do(c.Services, c.Space, c.Mem, "task", m.Groups["body"].Value, c.Now, to);
        // „appointment tomorrow 3pm dentist on my Work calendar“ (EnglishAdd); gibt es den Kalender nicht, nennt die Antwort den üblichen
        var e = Regex.Match(t, @"^appointment\s+(?<body>.+?)\s+(?:on|to|in|into)\s+(?:the|my|our)\s+(?<cal>[\p{L}\d][\p{L}\d \-]*?)\s+calendar" + End, Ci);
        if (e.Success) return Do(c.Services, c.Space, c.Mem, "event", e.Groups["body"].Value, c.Now, FindTarget(c, "event", e.Groups["cal"].Value));
        var p = Regex.Match(t, @"^(?<list>[\p{L}\d][\p{L}\d \-]{0,30}?)\s*:\s+(?<body>.+)$", Ci | RegexOptions.Singleline);
        if (p.Success && FindTarget(c, "task", p.Groups["list"].Value) is { } to2) return Do(c.Services, c.Space, c.Mem, "task", p.Groups["body"].Value, c.Now, to2);
        return null;
    }

    /// <summary>Liste oder Kalender mit diesem Namen („Personal“ ist die Standardliste „Persönlich“).</summary>
    private static Target? FindTarget(Ctx c, string kind, string name)
    {
        name = name.Trim();
        if (name.Length == 0) return null;
        var all = Targets(c.Services, c.Space, kind);
        bool Is(string a) => string.Equals(a, name, StringComparison.CurrentCultureIgnoreCase);
        return all.FirstOrDefault(x => Is(x.Coll.Name)) ?? all.FirstOrDefault(x => x.Coll.Uri == "personal" && Is("personal"));
    }

    // ---------------- Ausgabe ----------------

    /// <summary>Pukkis Antwort auf Englisch: Text und Knöpfe.</summary>
    internal static Reply InEnglishReply(Reply r) =>
        r with { Text = EnglishText(r.Text), Actions = r.Actions?.Select(a => a with { Label = EnglishLabel(a.Label) }).ToList() };

    /// <summary>Für ChatStore.Post: Pukki schreibt in den Chat - auf Englisch, wenn die Person Englisch spricht.</summary>
    public static (string? Text, IReadOnlyList<ChatAction>? Actions) EnglishPost(string? text, IReadOnlyList<ChatAction>? actions) =>
        (text == null ? null : EnglishText(text), actions?.Select(a => a with { Label = EnglishLabel(a.Label) }).ToList());

    private static readonly Dictionary<string, string> Labels = new(StringComparer.Ordinal)
    {
        ["Ja"] = "Yes", ["Nein"] = "No", ["Rückgängig"] = "Undo", ["Als Aufgabe"] = "As task", ["Als Termin"] = "As event", ["Als Notiz"] = "As note",
        ["Auf die Einkaufsliste"] = "To shopping list", ["In den Essensplan"] = "To meal plan", ["Anderer Kalender …"] = "Other calendar …",
        ["Andere Liste …"] = "Other list …", ["Anderer Essensplan …"] = "Other meal plan …", ["Andere Zeit"] = "Different time",
        ["Andere Zeit …"] = "Different time …", ["Ich erkläre es"] = "Let me explain", ["In 10 Minuten"] = "In 10 minutes", ["In 1 Stunde"] = "In 1 hour",
        ["Morgen"] = "Tomorrow", ["1 Stunde vorher"] = "1 hour before", ["1 Tag vorher"] = "1 day before", ["2 Tage vorher"] = "2 days before",
        ["15 Minuten vorher"] = "15 minutes before", ["30 Minuten vorher"] = "30 minutes before", ["Am Morgen"] = "In the morning",
        ["Keine Erinnerung"] = "No reminder", ["Mein Termin"] = "My event", ["Von jemand anderem"] = "Someone else's",
        ["Als Notiz speichern"] = "Save as note", ["Als Rezept speichern"] = "Save as recipe", ["Zutaten auf die Einkaufsliste"] = "Ingredients to shopping list",
        ["Erlauben"] = "Allow", ["Nicht erlauben"] = "Don't allow", ["Alle"] = "All", ["Persönlich"] = "Personal", ["Einkauf"] = "Shopping",
        ["Mein Tagebuch"] = "My journal", ["Zusagen"] = "Accept", ["Mit Vorbehalt"] = "Tentative", ["Absagen"] = "Decline", ["Alle abbrechen"] = "Cancel all", ["Alle löschen"] = "Delete all",
    };

    private static readonly (Regex Rx, string To)[] LabelRules =
    [
        (new(@"^Ja, (.+)$"), "Yes, $1"),
        (new(@"^Nein, (.+)$"), "No, $1"),
        (new(@"^(.+) \(Persönlich\)$"), "$1 (Personal)"),
        (new(@"^(\d+) Minuten vorher$"), "$1 minutes before"),
        (new(@"^(\d+) Stunden vorher$"), "$1 hours before"),
        (new(@"^(\d+) Tage vorher$"), "$1 days before"),
        (new(@"^(.+) abbrechen$"), "Cancel $1"),
        (new(@"^(.+) löschen$"), "Delete $1"),
        (new(@"^Timer ohne Namen$"), "Unnamed timer"),
    ];

    internal static string EnglishLabel(string label)
    {
        if (Labels.TryGetValue(label, out var en)) return en;
        foreach (var (rx, to) in LabelRules)
            if (rx.IsMatch(label)) { label = rx.Replace(label, to); break; }
        return Quotes(Regex.Replace(label, @"^Timer „(.+)“", "Timer “$1”"));
    }

    private static readonly string[] DeDays = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
    private const string DeDay = "Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag";

    private static string DayEnName(string de) => ((DayOfWeek)((Array.IndexOf(DeDays, Cap(de.ToLowerInvariant())) + 1) % 7)).ToString();

    /// <summary>„Freitag, 24.10.“ → „Friday, 24 October“ (mit Jahr: „… 2027“).</summary>
    private static string DateEn(Match m)
    {
        var day = DayEnName(m.Groups["wd"].Value);
        if (!int.TryParse(m.Groups["d"].Value, out var d) || !int.TryParse(m.Groups["m"].Value, out var mo) || mo is < 1 or > 12) return m.Value;
        var month = CultureInfo.GetCultureInfo("en-GB").DateTimeFormat.GetMonthName(mo);
        return $"{(m.Groups["am"].Success ? "on " : "")}{day}, {d} {month}{(m.Groups["y"].Success && m.Groups["y"].Value.Length > 0 ? " " + m.Groups["y"].Value : "")}";
    }

    /// <summary>Feste Sätze - ganze Antworten.</summary>
    private static readonly Dictionary<string, string> Sentences = new(StringComparer.Ordinal)
    {
        [Help] = HelpEnglish,
        [HelpEn] = HelpEnglish,
        ["Hallo! " + Help] = "Hello! " + HelpEnglish,
        ["Hello! " + HelpEn] = "Hello! " + HelpEnglish,
        ["Ja? Ich bin da – schreib mir einfach, was ansteht."] = "Yes? I'm here – just tell me what's coming up.",
        ["Gut, dann lasse ich das."] = "Okay, I'll leave it.",
        ["Okay."] = "Okay.",
        ["Gern geschehen!"] = "You're welcome!",
        ["Gute Nacht! Schlaf gut – ich passe auf deine Termine auf."] = "Good night! Sleep well – I'll keep an eye on your events.",
        ["Bis bald! Ich bin da, wenn du mich brauchst."] = "See you soon! I'm here when you need me.",
        ["Mir geht's gut, danke der Nachfrage! Ich passe auf deine Termine auf."] = "I'm fine, thanks for asking! I'm keeping an eye on your events.",
        ["Mir geht's gut, danke! Ich passe auf deine Termine auf. Und dir?"] = "I'm fine, thanks! I'm keeping an eye on your events. And you?",
        ["Das freut mich! 😊"] = "Glad to hear it! 😊",
        ["Das freut mich! 😊 Mir geht's auch gut, danke!"] = "Glad to hear it! 😊 I'm fine too, thanks!",
        ["Oh, das tut mir leid. Wenn ich dir etwas abnehmen kann – Termine, Aufgaben oder den Einkauf –, schreib es mir einfach."] = "Oh, I'm sorry. If I can take something off your plate – events, tasks or shopping – just tell me.",
        ["Ich bin Pukki, dein Assistent in dmOffice. Ich trage Termine ein, notiere Aufgaben und Notizen, führe die Einkaufsliste und schaue für dich nach, was ansteht. Was ich alles kann, zeige ich dir, wenn du „Hilfe“ schreibst."] =
            "I'm Pukki, your assistant in dmOffice. I add events, note tasks and notes, keep the shopping list and look up what's coming up for you. Write “help” to see everything I can do.",
        ["Ich wurde für dmOffice gebaut – ganz ohne KI, nur mit Regeln und einem Wortschatz. Alles, was du mir schreibst, bleibt bei dir auf dem Server."] =
            "I was built for dmOffice – without AI, just rules and a vocabulary. Everything you write to me stays on your server.",
        ["Nein, ich bin keine KI – und auch kein Mensch. Ich verstehe einfache Sätze mit festen Regeln und einem Wortschatz. Dafür bleibt alles bei dir auf dem Server."] =
            "No, I'm not an AI – and not a human either. I understand simple sentences with fixed rules and a vocabulary. In return, everything stays on your server.",
        ["Ich bin noch ganz jung – und lerne jeden Tag dazu."] = "I'm still very young – and learn something new every day.",
        ["Ich wohne hier auf deinem dmOffice-Server – ganz in der Nähe deiner Termine."] = "I live here on your dmOffice server – right next to your events.",
        ["Gefühle habe ich keine – aber wenn ich dir helfen kann, ist für mich ein guter Tag."] = "I don't have feelings – but when I can help you, it's a good day for me.",
        ["Ich bin rund um die Uhr für dich da und passe auf deine Termine auf. 🙂"] = "I'm here for you around the clock and keep an eye on your events. 🙂",
        ["Guten Appetit! 😊"] = "Enjoy your meal! 😊",
        ["Kein Problem – lass dir Zeit. Schreib mir einfach, wenn du weißt, was ich tun soll."] = "No problem – take your time. Just write when you know what I should do.",
        ["Kein Problem! 🙂"] = "No problem! 🙂",
        ["Das ist lieb von dir! Ich mag dich auch – und kümmere mich gern um deine Termine."] = "That's sweet of you! I like you too – and I'm happy to look after your events.",
        ["Schade, dass ich dir gerade nicht helfen konnte. Ich lerne noch – sag mir ruhig noch einmal, was du brauchst, gern mit anderen Worten."] =
            "Sorry I couldn't help just now. I'm still learning – feel free to tell me again what you need, in other words if you like.",
        ["Danke, das freut mich!"] = "Thanks, that's nice to hear!",
        ["Oh je! Kann ich dir irgendwie helfen?"] = "Oh dear! Can I help you somehow?",
        ["Dann gönn dir eine Pause – ich passe solange auf deine Termine auf."] = "Then take a break – I'll keep an eye on your events meanwhile.",
        ["Wie wäre es mit einem Spaziergang, einem Buch oder einem Anruf bei jemandem, den du magst? Oder wir räumen zusammen auf – frag mich „Welche Aufgaben sind offen?“."] =
            "How about a walk, a book or a call to someone you like? Or we tidy up together – ask me “Which tasks are open?”.",
        ["Atme einmal tief durch. Schreib mir, was ansteht – ich notiere es, dann geht eins nach dem anderen."] = "Take a deep breath. Tell me what's coming up – I'll note it, then one thing after another.",
        ["Gute Besserung! Ruh dich aus. Wenn du wissen willst, welche Termine du absagen musst, frag mich „Was steht heute an?“."] =
            "Get well soon! Take a rest. If you want to know which events to cancel, ask me “What's on today?”.",
        ["Dann trink ein großes Glas Wasser! 💧"] = "Then drink a big glass of water! 💧",
        ["Das freut mich für dich! 😊"] = "I'm happy for you! 😊",
        ["Dann trink genug Wasser! 💧"] = "Then drink enough water! 💧",
        ["Entschuldige, das war wohl nicht klar. Frag mich zum Beispiel „Was steht heute an?“ oder schreib „Hilfe“."] = "Sorry, that wasn't clear. Ask me, for example, “What's on today?” or write “help”.",
        ["Kein Problem – schreib mir einfach, wenn dir etwas einfällt."] = "No problem – just write when something comes to mind.",
        ["Lass dir ruhig Zeit. 🙂"] = "Take your time. 🙂",
        ["Ja, wirklich! 🙂"] = "Yes, really! 🙂",
        ["Ich bin da und höre zu! 👋"] = "I'm here and listening! 👋",
        ["Finde ich auch! 😊"] = "I think so too! 😊",
        ["Oh, was ist los? Kann ich dir helfen?"] = "Oh, what's wrong? Can I help you?",
        ["👋 Hallo! Was kann ich für dich tun?"] = "👋 Hello! What can I do for you?",
        ["🙂 Schreib mir einfach, was ansteht – oder „Hilfe“, dann zeige ich dir, was ich kann."] = "🙂 Just tell me what's coming up – or write “help” to see what I can do.",
        ["Das Wetter kenne ich leider nicht – ich schaue nicht ins Internet. Ein Blick aus dem Fenster oder in eine Wetter-App hilft dir da besser."] =
            "I don't know the weather – I don't look things up on the internet. A look out of the window or at a weather app will help you better.",
        ["Das kann ich leider nicht – ich schaue nicht ins Internet und steuere keine Geräte. Ich kümmere mich um deine Termine, Aufgaben, Notizen, die Einkaufsliste und den Essensplan."] =
            "I can't do that – I don't look things up on the internet or control devices. I look after your events, tasks, notes, the shopping list and the meal plan.",
        ["Dabei kann ich dir leider nicht helfen – ich kümmere mich um deine Termine, Aufgaben, Notizen, die Einkaufsliste und den Essensplan."] =
            "I can't help with that – I look after your events, tasks, notes, the shopping list and the meal plan.",
        ["Ein paar Sätze verstehe ich auch auf Englisch, zum Beispiel „tomorrow 3pm dentist“ – antworten tue ich auf Deutsch."] = "Yes, I speak English. Write “help” to see what I can do.",
        ["Das liegt in der Vergangenheit – das trage ich nicht von mir aus ein. Soll es trotzdem in den Kalender, schreib „termin“ davor."] =
            "That's in the past – I don't add it on my own. If it should go into the calendar anyway, write “appointment” in front of it.",
        ["Verstehe. 🙂 Wenn ich mir das merken soll, schreib „notiz“ davor – oder sag mir, was ich für dich tun kann."] =
            "I see. 🙂 If I should remember that, write “note” in front of it – or tell me what I can do for you.",
        ["Was soll auf die Einkaufsliste? Zum Beispiel: Milch, 6 Eier, Brot"] = "What should go on the shopping list? For example: milk, 6 eggs, bread",
        ["Da gibt es gerade nichts zurückzunehmen."] = "There's nothing to undo right now.",
        ["Das ist schon erledigt."] = "That's already done.",
        ["Dieser Knopf ist zu alt – sag mir einfach noch einmal, was du möchtest."] = "This button is too old – just tell me again what you'd like.",
        ["Heute ist nichts mehr offen. 👍"] = "Nothing left open today. 👍",
        ["Welche ist erledigt?"] = "Which one is done?",
        ["Überfällig ist nichts – sehr gut!"] = "Nothing is overdue – very good!",
        ["Du hast keine offenen Aufgaben. 🎉"] = "You have no open tasks. 🎉",
        ["Es läuft gerade kein Timer."] = "No timer is running right now.",
        ["Es läuft gerade kein Timer. Zum Starten: Timer auf 20 Minuten."] = "No timer is running right now. To start one: timer 20 minutes.",
        ["Um wie viel? Zum Beispiel: Timer um 5 Minuten verlängern."] = "By how much? For example: extend timer by 5 minutes.",
        ["Ein Timer geht bis 24 Stunden. Für länger trag lieber einen Termin ein."] = "A timer can run up to 24 hours. For longer, better add an event.",
        ["Wie lange? Zum Beispiel: Timer auf 20 Minuten."] = "How long? For example: timer 20 minutes.",
        ["Welchen Timer soll ich abbrechen?"] = "Which timer should I cancel?",
        ["Welchen Timer soll ich ändern?"] = "Which timer should I change?",
        ["Du hast gerade keine Erinnerung."] = "You have no reminders right now.",
        ["Du hast gerade keine Erinnerung. Zum Anlegen: Erinnere mich morgen um 9 an den Müll."] = "You have no reminders right now. To add one: remind me tomorrow at 9 to take out the bin.",
        ["Woran soll ich dich erinnern? Zum Beispiel: Erinnere mich morgen um 9 an den Müll."] = "What should I remind you about? For example: remind me tomorrow at 9 to take out the bin.",
        ["Die Zeit ist schon vorbei – sag mir eine spätere, zum Beispiel: in 20 Minuten."] = "That time has already passed – tell me a later one, for example: in 20 minutes.",
        ["Die Zeit ist schon vorbei – sag mir eine spätere."] = "That time has already passed – tell me a later one.",
        ["Die Zeit ist schon vorbei – sag mir eine spätere, zum Beispiel: in 20 Minuten noch mal."] = "That time has already passed – tell me a later one, for example: again in 20 minutes.",
        ["Was soll ich speichern? Schreib zum Beispiel: notiz Ideen für den Urlaub"] = "What should I save? Write, for example: note holiday ideas",
        ["Du hast noch keine Notizen. Schreib mir zum Beispiel „notiz Ideen für den Urlaub“."] = "You don't have any notes yet. Write, for example, “note holiday ideas”.",
        ["In deinem Kalender steht kein kommender Termin."] = "There is no upcoming event in your calendar.",
        ["Das weiß ich leider nicht."] = "I'm afraid I don't know.",
        ["Weil ich nicht in deine Vorräte schauen kann."] = "Because I can't look into your supplies.",
        ["Welchen Artikel meinst du? Frag zum Beispiel: Ist Milch auf der Liste?"] = "Which item do you mean? Ask, for example: Is milk on the list?",
        ["Du hast noch keine Einkaufsliste. Schreib mir einfach, was du brauchst – zum Beispiel „Milch und Brot“ –, dann lege ich eine an."] =
            "You don't have a shopping list yet. Just tell me what you need – for example “milk and bread” – and I'll create one.",
        ["Für welches Gericht? Frag mich zum Beispiel: Habe ich alles für die Lasagne am Samstag?"] = "For which dish? Ask me, for example: Do I have everything for the lasagne on Saturday?",
        ["Möchtest du noch etwas auf die Einkaufsliste?"] = "Anything else for the shopping list?",
        ["Im Rezept finde ich keine Zutaten."] = "I can't find any ingredients in the recipe.",
        ["Tut mir leid. Was war falsch?"] = "I'm sorry. What was wrong?",
        ["Danke für die Rückmeldung – ich habe es mir notiert. Magst du sagen, was du erwartet hättest?"] = "Thanks for the feedback – I've noted it. Would you like to tell me what you expected?",
        ["Diese Gruppe hat noch keine Gruppen-Liste – wer die Gruppe verwaltet, richtet sie im Gruppenmenü ein."] = "This group has no group list yet – whoever manages the group can set it up in the group menu.",
        ["Diese Gruppe hat noch keinen Gruppen-Kalender – wer die Gruppe verwaltet, richtet ihn im Gruppenmenü ein."] = "This group has no group calendar yet – whoever manages the group can set it up in the group menu.",
        ["Die Gruppen-Liste gibt es nicht mehr."] = "The group list no longer exists.",
        ["Den Gruppen-Kalender gibt es nicht mehr."] = "The group calendar no longer exists.",
        ["Was gibt es denn? Zum Beispiel: abendessen Spaghetti"] = "What's on the menu? For example: dinner spaghetti",
        ["In welchen Essensplan?"] = "Which meal plan?",
        ["Wohin stattdessen?"] = "Where instead?",
        ["Das war schon weg."] = "That was already gone.",
        ["Pong! 🏓"] = "Pong! 🏓",
        ["Das ist mir zu groß zum Rechnen."] = "That's too big for me to calculate.",
        ["Durch null kann man nicht teilen – das kann nicht einmal ich. 🙂"] = "You can't divide by zero – not even I can. 🙂",
        ["Schlau bin ich nicht besonders – aber fleißig. Ich verstehe einfache Sätze und lerne immer mehr dazu."] = "I'm not especially clever – but hard-working. I understand simple sentences and keep learning.",
        ["Weil ich nicht ins Internet schaue – ich weiß nur, was in deinem dmOffice steht."] = "Because I don't look things up on the internet – I only know what's in your dmOffice.",
        ["Du hast noch keinen Essensplan. Lege unter Kalender einen Kalender an und stelle als Art „Essensplan“ ein – dann kannst du mir zum Beispiel „abendessen Spaghetti“ schreiben."] =
            "You don't have a meal plan yet. Create a calendar under Calendar and set its type to “Meal plan” – then you can write me, for example, “dinner spaghetti”.",
        ["Du hast noch keinen Essensplan. Lege unter Kalender einen Kalender an und stelle als Art „Essensplan“ ein – dann trage ich Mahlzeiten dort ein."] =
            "You don't have a meal plan yet. Create a calendar under Calendar and set its type to “Meal plan” – then I'll add meals there.",
        ["An welchen Termin soll ich dich erinnern? Frag mich zum Beispiel erst: Wann ist das Konzert?"] = "Which event should I remind you of? First ask me, for example: When is the concert?",
        ["42 – sagt man. Ich würde sagen: gute Zeit mit den Menschen, die dir wichtig sind."] = "42 – so they say. I'd say: good time with the people who matter to you.",
    };

    /// <summary>Satzbausteine in der Reihenfolge, in der sie greifen sollen (lange vor kurzen).</summary>
    private static readonly (Regex Rx, MatchEvaluator To)[] TextRules = BuildRules();

    private static (Regex, MatchEvaluator)[] BuildRules()
    {
        var list = new List<(Regex, MatchEvaluator)>();
        void R(string pattern, string to) => list.Add((new Regex(pattern, RegexOptions.Multiline | RegexOptions.CultureInvariant), m => m.Result(to)));
        void F(string pattern, MatchEvaluator to) => list.Add((new Regex(pattern, RegexOptions.Multiline | RegexOptions.CultureInvariant), to));
        const string Q = @"„(.+?)“";
        foreach (var (de, en) in MoreSentences()) Sentences[de] = en;
        MoreRules(R, F);

        // Anfang mit Gruß (Lead, Talk)
        R(@"^(Guten Morgen|Guten Abend|Guten Tag|Hallo|Servus|Moin|Grüß Gott|Grüezi)! Was kann ich für dich tun\? Schreib einfach, was ansteht – zum Beispiel „morgen 15 Uhr Zahnarzt“ oder „Milch und Brot“\.",
            "${1}! What can I do for you? Just tell me what's coming up – for example “tomorrow 3pm dentist” or “milk and bread”.");
        R(@"^Guten Morgen! ", "Good morning! ");
        R(@"^Guten Abend! ", "Good evening! ");
        R(@"^Guten Appetit! ", "Enjoy your meal! ");
        R(@"^Hallo! ", "Hello! ");
        R(@"^Freut mich, (.+?)! Ich bin Pukki\.", "Nice to meet you, $1! I'm Pukki.");
        R(@"^Du bist (.+?)\. 🙂$", "You're $1. 🙂");

        // Fehler und Knöpfe
        R(@"^Das hat nicht geklappt: (.+)$", "That didn't work: $1");
        R(@"^Erledigt: (.+?) ✓$", "Done: $1 ✓");
        R(Q + @" war schon erledigt\.", "“$1” was already done.");
        R(@"^Als Rezept gespeichert: " + Q + @"\.", "Saved as recipe: “$1”.");
        R(@"^Als Notiz gespeichert: " + Q + @"\.", "Saved as note: “$1”.");

        // Einkauf
        R(@"Auf der Einkaufsliste " + Q + @": (.+?)\.(?= |$)", "On the shopping list “$1”: $2.");
        R(@"^(.+?) (?:steht|stehen) schon auf der Einkaufsliste " + Q + @"\.", "$1 already on the shopping list “$2”.");
        R(@"Ich finde " + Q + @" in der Vorschlagsliste – das hast du schon einmal gekauft\. Soll ich stattdessen " + Q + @" auf die Einkaufsliste setzen\?",
            "I found “$1” in the suggestions – you've bought it before. Should I put “$2” on the shopping list instead?");
        R(@"Meinst du " + Q + @"\? Soll ich stattdessen " + Q + @" auf die Einkaufsliste setzen\?", "Do you mean “$1”? Should I put “$2” on the shopping list instead?");
        R(@"^Die Einkaufsliste " + Q + @" ist leer\.", "The shopping list “$1” is empty.");
        R(@"^Auf der Einkaufsliste " + Q + @" steht:$", "On the shopping list “$1”:");
        R(@"^… und (\d+) weitere$", "… and $1 more");
        R(@"^Abgehakt: (.+?)\.", "Ticked off: $1.");
        R(@" (.+?) finde ich nicht\.$", " I can't find $1.");
        R(@"^(.+?) finde ich weder auf der Einkaufsliste noch bei deinen offenen Aufgaben\.", "I can't find $1 on the shopping list or in your open tasks.");
        R(@"^Ja, (.+?) (?:steht|stehen) (auf|in) (.+?)\.$", "Yes, $1 — $3.");
        R(@"^Ja, das steht alles drauf: (.+)\.$", "Yes, it's all on there: $1.");
        R(@"Soll ich die fehlenden Zutaten auf die Einkaufsliste setzen\?", "Should I put the missing ingredients on the shopping list?");
        R(@" Soll ich (.+?) aufschreiben\?$", " Should I add $1?");
        R(@"^(.+?) (?:steht|stehen) nicht auf der Einkaufsliste\.", "$1 is not on the shopping list.");
        R(@"Weil ich nicht (.+?) schauen kann\. ", "Because I can't look there. ");
        R(@"auf der Einkaufsliste " + Q, "on the shopping list “$1”");
        R(@"auf keiner Einkaufsliste( mehr)?", "on no shopping list");
        R(@"Einkaufsliste", "shopping list");

        // Termine
        F(@"^Eingetragen: (täglich|wöchentlich|monatlich|jährlich|werktags|regelmäßig|alle zwei Wochen|jeden zweiten \w+|jeden \w+|alle \w+ \w+)( um (\d{1,2}:\d{2}))? (.+?), erstmals (.+?) – im Kalender " + Q + @"(.*?)\.$",
            m => $"Added: {m.Groups[4].Value}, {RepeatEn(m.Groups[1].Value)}{(m.Groups[3].Success ? " at " + m.Groups[3].Value : "")}, first {DayTextEn(m.Groups[5].Value, true)} – in calendar “{m.Groups[6].Value}”{m.Groups[7].Value}.");
        R(@"^(Eingetragen|Geändert): ", "${1}: ");
        R(@"– im Kalender " + Q, "– in calendar “$1”");
        R(@" Ich erinnere dich um (\d{1,2}:\d{2}) Uhr\.", " I'll remind you at $1.");
        R(@" Ich erinnere dich am Morgen\.", " I'll remind you in the morning.");
        R(@" Erinnerungen sind bei dir ausgeschaltet – einschalten kannst du sie unter Einstellungen → Chat\.", " Your reminders are switched off – you can turn them on under Settings → Chat.");
        R(@"^Nächste Woche$|^Nächste Woche:", "Next week:");
        R(@"^In den nächsten sieben Tagen", "In the next seven days");
        R(@"^Am Wochenende", "At the weekend");
        R(@" ist nichts eingetragen\.$", " nothing is planned.");
        R(@"^Für (.+?) ist nichts eingetragen\.$", "Nothing planned for $1.");
        R(@"^(.+?) um (\d{1,2}:\d{2}) Uhr ist nichts eingetragen\.", "$1 at $2 nothing is planned.");
        R(@"^(.+?) um (\d{1,2}:\d{2}) Uhr steht schon etwas an: ", "$1 at $2 there's already something: ");
        R(@"^(.+?) (?:steht|stand) nichts im Kalender\.", "Nothing in the calendar $1.");
        R(@"^Dazu finde ich (.+?) nichts im Kalender\. Das (?:steht|stand) an:", "I can't find anything about that $1. This is what's on:");
        R(@"^Einen weiteren Termin zu " + Q + @" finde ich nicht\.", "I can't find another event for “$1”.");
        R(@"^Zu " + Q + @" finde ich keinen Termin – weder in den letzten zwölf Monaten noch im kommenden Jahr\.", "I can't find an event for “$1” – neither in the last twelve months nor in the coming year.");
        R(@"^Einen vergangenen Termin zu " + Q + @" finde ich nicht – der nächste ist " + Q + " (.+?)\\.", "I can't find a past event for “$1” – the next one is “$2” $3.");
        R(@"^Zuletzt war " + Q + @" (.+?)\.", "“$1” was last $2.");
        R(@" Der nächste Termin ist (.+?)\.", " The next one is $1.");
        R(@"^" + Q + @" ist (.+?)\.$", "“$1” is $2.");
        R(@"^" + Q + @" war (.+?)\.$", "“$1” was $2.");
        R(@"^Danach: ", "After that: ");
        R(@"Der Kalender " + Q + @" ist ein geteilter Kalender\. Ist das dein Termin oder der von jemand anderem\?", "The calendar “$1” is a shared calendar. Is this your event or someone else's?");
        R(@"Für den Termin ist noch keine Erinnerung eingestellt\. Soll ich dich vorher erinnern\?", "There's no reminder for this event yet. Should I remind you beforehand?");
        R(@"^Den Termin " + Q + @" darf ich nicht ändern – der Kalender ist für dich nur lesbar\. Eine Erinnerung stellst du dir am besten selbst ein\.",
            "I can't change the event “$1” – the calendar is read-only for you. Best set a reminder yourself.");
        R(@"^Okay, ich erinnere dich (.+?) vorher an " + Q + @"\.", "Okay, I'll remind you $1 before “$2”.");
        R(@"^Ort: (.+)$", "Place: $1");
        R(@"^Mit: (.+)$", "With: $1");
        R(@"^Ja, (.+?): (.+)\.$", "Yes, $1: $2.");
        R(@"^Ja, (.+?) gibt es (.+)\.$", "Yes, $1 there's $2.");
        R(@"^(.+?) steht noch nichts im Essensplan\.", "Nothing in the meal plan $1 yet.");

        // Aufgaben
        R(@"^Notiert: ", "Noted: ");
        R(@"^Geändert: ", "Changed: ");
        R(@" – fällig ", " – due ");
        R(@" – für dich", " – for you");
        R(@" – zugewiesen an ", " – assigned to ");
        // Vor der allgemeinen Regel „– in „…“.“: danach passen diese ganzen Sätze nicht mehr
        R(@"^(.+?) hat dir die Aufgabe " + Q + @" zugewiesen – in " + Q + @"\.", "$1 assigned you the task “$2” – in “$3”.");
        R(@"– in " + Q + @"\.", "– in “$1”.");
        R(@" Wiederholen kann ich Aufgaben noch nicht – ich habe sie einmal notiert\.", " I can't repeat tasks yet – I've added it once.");
        R(@"^Offene Aufgaben:$", "Open tasks:");
        R(@"^Überfällig:$", "Overdue:");
        R(@"^(.+?) ist keine Aufgabe fällig\.", "No task due $1.");
        R(@" Offen sind insgesamt (\d+) – frag mich „Welche Aufgaben sind offen\?“\.", " $1 are open in total – ask me “Which tasks are open?”.");
        R(@"^(.+?) zu erledigen:$", "To do $1:");
        R(@" \(überfällig\)", " (overdue)");
        R(@"^Fällig:$", "Due:");
        R(@"^Fällig (.+?):$", "Due $1:");
        R(@"^(.+?) kann ich nur in einer Gruppe etwas zuweisen – dort gibt es eine gemeinsame Liste\. Hier lege ich Aufgaben nur für dich an\.",
            "I can only assign something to $1 in a group – there's a shared list there. Here I only add tasks for you.");
        R(@"^(.+?) sieht die Liste " + Q + @" nicht – zuweisen kann ich nur an (.+)\.", "$1 can't see the list “$2” – I can only assign to $3.");
        R(@"^Offen auf " + Q + @":$", "Open on “$1”:");
        R(@"^Auf der Liste " + Q + @" ist nichts offen\.", "Nothing is open on the list “$1”.");
        R(@"^(.+?) im Kalender " + Q + @":$", "$1 in calendar “$2”:");
        R(@"^Dazu finde ich (.+?) nichts – das steht im Kalender " + Q + @":$", "I can't find anything about that $1 – this is in calendar “$2”:");
        R(@"^(.+?) steht nichts im Kalender " + Q + @"\.", "Nothing in calendar “$2” $1.");

        // Rückfragen
        R(@"^Soll ich " + Q + @" für (.+?) als Termin eintragen\?", "Should I add “$1” as an event for $2?");
        R(@"^Soll ich " + Q + @" als Aufgabe notieren\?", "Should I add “$1” as a task?");
        R(@"^Soll ich das als Notiz anlegen\?", "Should I save that as a note?");
        R(@"^Wann ist " + Q + @"\? Schreib mir zum Beispiel „morgen 15 Uhr“ – oder ich notiere es ohne Termin als Aufgabe\.", "When is “$1”? For example: “tomorrow 3pm” – or I'll add it as a task without a date.");
        R(@"^Meinst du (.+?)\?$", "Do you mean $1?");
        F(@"^Welche Erinnerung soll ich (löschen|verschieben)\?", m => $"Which reminder should I {(m.Groups[1].Value == "löschen" ? "delete" : "move")}?");

        // Zurücknehmen
        R(@"^Zurückgenommen: ", "Undone: ");
        R(@"^Wieder offen: ", "Open again: ");

        // Timer
        R(@"^⏰ Der Timer " + Q + @" ist abgelaufen \((.+?)\)\.", "⏰ The timer “$1” is done ($2).");
        R(@"^⏰ Der Timer ist abgelaufen \((.+?)\)\.", "⏰ The timer is done ($1).");
        R(@"^Timer " + Q + @" läuft: (.+?)\. Ich melde mich, wenn er abgelaufen ist\.", "Timer “$1” is running: $2. I'll let you know when it's done.");
        R(@"^Timer läuft: (.+?)\. Ich melde mich, wenn er abgelaufen ist\.", "Timer is running: $1. I'll let you know when it's done.");
        R(@"^Timer " + Q + @" läuft (?:jetzt )?noch (.+?)\.", "Timer “$1” has $2 left.");
        R(@"^Timer läuft (?:jetzt )?noch (.+?)\.", "Timer has $1 left.");
        R(@"^Laufende Timer:$", "Running timers:");
        R(@"^• Timer " + Q + @" – noch (.+)$", "• Timer “$1” – $2 left");
        R(@"^• Timer – noch (.+)$", "• Timer – $1 left");
        R(@"^Timer " + Q + @" ist abgebrochen\.", "Timer “$1” is cancelled.");
        R(@"^Timer ist abgebrochen\.", "Timer is cancelled.");
        R(@"^Alle (\d+) Timer sind abgebrochen\.", "All $1 timers are cancelled.");
        R(@"^Einen Timer " + Q + @" finde ich nicht\. ", "I can't find a timer “$1”. ");
        R(@"^Dann wäre (.+?) schon abgelaufen – er läuft noch (.+?)\.", "Then $1 would already be done – it has $2 left.");
        R(@"Timer ohne Namen", "unnamed timer");

        // Erinnerungen
        F(@"^Okay, ich erinnere dich (.+?) an " + Q + @"\. Sie steht als Aufgabe in " + Q + @"\.", m => $"Okay, I'll remind you {WhenEn(m.Groups[1].Value)} about “{m.Groups[2].Value}”. It's a task in “{m.Groups[3].Value}”.");
        F(@"^Okay, ich erinnere dich (.+?) noch einmal an " + Q + @"\.", m => $"Okay, I'll remind you about “{m.Groups[2].Value}” again {WhenEn(m.Groups[1].Value)}.");
        F(@"^Ich erinnere dich jetzt (.+?) an " + Q + @"\.", m => $"I'll now remind you {WhenEn(m.Groups[1].Value)} about “{m.Groups[2].Value}”.");
        R(@"^Wann soll ich dich noch einmal an " + Q + @" erinnern\?", "When should I remind you about “$1” again?");
        F(@"^Erinnerung: (.+?) – (.+?)( \(noch einmal\)| \(in (.+?)\))?$", m => $"Reminder: {m.Groups[1].Value} – {WhenEn(m.Groups[2].Value)}{(m.Groups[3].Value == " (noch einmal)" ? " (again)" : m.Groups[4].Success ? $" (in {DurationEn(m.Groups[4].Value)})" : "")}");
        F(@"^Deine Erinnerung: " + Q + @" – (.+)\.$", m => $"Your reminder: “{m.Groups[1].Value}” – {WhenEn(m.Groups[2].Value)}.");
        R(@"^Deine Erinnerungen:$", "Your reminders:");
        F(@"^• (.+?) – ((?:heute|morgen|übermorgen|am |\w+tag).*? um \d{1,2}:\d{2} Uhr)$", m => $"• {m.Groups[1].Value} – {WhenEn(m.Groups[2].Value)}");
        R(@"^Die Erinnerung " + Q + @" ist gelöscht\.", "The reminder “$1” is deleted.");
        R(@"^Alle (\d+) Erinnerungen sind gelöscht\.", "All $1 reminders are deleted.");
        R(@"^Eine Erinnerung " + Q + @" finde ich nicht\. ", "I can't find a reminder “$1”. ");
        R(@"^Auf wann\? Zum Beispiel: Erinnerung " + Q + @" auf 10 Uhr verschieben\.", "To when? For example: move reminder “$1” to 10am.");

        // Kontakte, Geburtstage, Notizen, Essen
        R(@"^Deine letzten Notizen:$", "Your latest notes:");
        R(@"^Für (.+?) ist keine Adresse hinterlegt\.", "There's no address for $1.");
        R(@" Das habe ich:$", " This is what I have:");
        R(@"^Zu " + Q + @" finde ich keinen Kontakt\.", "I can't find a contact for “$1”.");
        R(@"Kontaktdaten zu " + Q + @" finde ich leider keine\.", "I can't find contact details for “$1”.");
        R(@"^Den Geburtstag von (.+?) finde ich weder in deinen Kontakten noch im Kalender\.", "I can't find $1's birthday in your contacts or the calendar.");
        R(@"^(.+?) hat niemand Geburtstag – jedenfalls steht nichts in deinen Kontakten oder im Kalender\.", "No birthdays $1 – at least nothing in your contacts or the calendar.");
        R(@"^(.+?) (?:hat|haben) Geburtstag:$", "Birthdays $1:");
        R(@"^(.+?) hat (.+?) Geburtstag und wird (\d+)", "$1's birthday is $2, turning $3");
        R(@"^(.+?) hat (.+?) Geburtstag", "$1's birthday is $2");
        R(@" – heute!$", " – today!");
        R(@" – in (\d+) Tagen\.$", " – in $1 days.");
        R(@"^Im Essensplan " + Q + @": ", "In meal plan “$1”: ");
        R(@"^Im Essensplan:$", "In the meal plan:");
        R(@"^(.+?) im Essensplan:$", "$1 in the meal plan:");
        R(@"^Zum (.+?) steht (.+?) noch nichts im Essensplan\.", "Nothing in the meal plan for $1 $2 yet.");
        R(@"^Für (.+?) steht noch nichts im Essensplan\.", "Nothing in the meal plan for $1 yet.");
        R(@" Schreib mir zum Beispiel " + Q + @", dann trage ich es ein\.", " Write me, for example, “$1”, and I'll add it.");
        R(@"\bFrühstück\b", "Breakfast");
        R(@"\bMittagessen\b", "Lunch");
        R(@"\bAbendessen\b", "Dinner");
        R(@"^In deinen Notizen habe ich ein Rezept: " + Q + @"\.", "I have a recipe in your notes: “$1”.");
        R(@"^In deinen Notizen habe ich (\d+) Rezepte:", "I have $1 recipes in your notes:");

        // Uhrzeit, Datum, Rechnen
        R(@"^Es ist (\d{1,2}:\d{2}) Uhr\.$", "It's $1.");
        F(@"^(Heute|Morgen|Übermorgen) ist (\w+), der (\d{1,2})\. (\w+) (\d{4})\.$", m =>
        {
            var which = m.Groups[1].Value switch { "Heute" => "Today", "Morgen" => "Tomorrow", _ => "The day after tomorrow" };
            return DateTime.TryParse($"{m.Groups[3].Value}. {m.Groups[4].Value} {m.Groups[5].Value}", CultureInfo.GetCultureInfo("de-DE"), DateTimeStyles.None, out var dt)
                ? $"{which} is {dt.ToString("dddd, d MMMM yyyy", EnGb)}." : m.Value;
        });
        R(@"^Wir haben Kalenderwoche (\d+)\.", "It's calendar week $1.");
        R(@"^Nächste Woche ist Kalenderwoche (\d+)\.", "Next week is calendar week $1.");
        R(@"^Wir haben das Jahr (\d+)\.", "It's $1.");
        R(@"^(.+?) % von (.+?) sind (.+?)\.$", "$1 % of $2 is $3.");
        R(@"^Die Wurzel aus (.+?) ist (.+?)\.$", "The square root of $1 is $2.");

        // Tage und Zeiten in Sätzen
        F(@"\b(?<am>am )?(?<wd>" + DeDay + @"), (?<d>\d{1,2})\.(?<m>\d{1,2})\.(?<y>\d{4})?", DateEn);
        F(@"(?<=\s|^)(?<am>am )?(?<wd>" + DeDay + @")(?=[\s,.:;!?)]|$)", m => (m.Groups["am"].Success ? "on " : "") + DayEnName(m.Groups["wd"].Value));
        R(@"\bum (\d{1,2}:\d{2}) Uhr\b", "at $1");
        R(@"\b(\d{1,2}:\d{2}) Uhr\b", "$1");
        R(@"\bum (\d{1,2}:\d{2})\b", "at $1");
        R(@"(?<=[\s(]|^)übermorgen\b", "the day after tomorrow");
        R(@"(?<=[\s(]|^)Übermorgen\b", "The day after tomorrow");
        R(@"(?<=[\s(]|^)heute\b", "today");
        R(@"(?<=[\s(]|^)Heute\b", "Today");
        R(@"(?<=[\s(]|^)morgen\b", "tomorrow");
        R(@"(?<=[\s(]|^)Morgen\b(?=[,: ]|$)", "Tomorrow");
        R(@"(?<=[\s(]|^)gestern\b", "yesterday");
        R(@"\(ganztägig\)", "(all day)");
        R(@"\bganztägig\b", "all day");
        R(@"(\d+) Std\. (\d+) Min\.", "$1 h $2 min");
        R(@"(\d+) Minuten\b", "$1 minutes");
        R(@"\b1 Minute\b", "1 minute");
        R(@"(\d+) Stunden\b", "$1 hours");
        R(@"\b1 Stunde\b", "1 hour");
        R(@"weniger als 1 minute", "less than 1 minute");
        R(@"(\d+) und (\d+) (minutes|hours)", "$1 and $2 $3");
        R(@" und (?=[^ ]+$)", " and ");
        // Antworten zu einem Termin (PukkiRead)
        R(@"Ich habe im Kalender („[^“]*“) einen Eintrag zu („[^“]*“) gefunden: ", "I found an entry for $2 in calendar $1: ");
        R(@"^Für („[^“]*“) (.+) ist kein Ort eingetragen\.", "No location is set for $1 $2.");
        R(@"^Für („[^“]*“) (.+) sind keine Teilnehmer eingetragen\.", "No participants are set for $1 $2.");
        R(@"^Bei („[^“]*“) (.+) sind dabei: ", "Taking part in $1 $2: ");
        R(@"^Zu („[^“]*“) steht kein kommender Termin im Kalender\. Zuletzt war ", "There's no upcoming event for $1 in the calendar. The last one was ");
        R(@" – Ort: ", " – location: ");
        R(@" \(Ort: ", " (location: ");
        R(@" Außerdem dabei: ", " Also taking part: ");
        R(@"(?m)^Danach: ", "After that: ");
        R(@"[„“](Persönlich)[“”]", "“Personal”");
        R(@"[„“](Einkauf)[“”]", "“Shopping”");
        R(@"[„“](Mein Tagebuch)[“”]", "“My journal”");
        R(@"\(Persönlich\)", "(Personal)");
        return [.. list];
    }

    private static string RepeatEn(string de) => de switch
    {
        "täglich" => "daily", "wöchentlich" => "weekly", "monatlich" => "monthly", "jährlich" => "yearly", "werktags" => "on weekdays",
        "alle zwei Wochen" => "every two weeks", "regelmäßig" => "repeating",
        _ when de.StartsWith("jeden zweiten ") => "every other " + DayEnName(de[14..]),
        _ when de.StartsWith("jeden ") && DeDays.Contains(de[6..]) => "every " + DayEnName(de[6..]),
        _ when de.StartsWith("alle ") => "every " + de[5..].ToLowerInvariant().Replace("tage", "days").Replace("wochen", "weeks").Replace("monate", "months").Replace("jahre", "years")
            .Replace("zwei", "two").Replace("drei", "three").Replace("vier", "four"),
        _ => "repeating",
    };

    /// <summary>„morgen um 9:00 Uhr“, „am Freitag, 4.12. um 9:00 Uhr“ → „tomorrow at 9:00“, „on Friday, 4 December at 9:00“.</summary>
    private static string WhenEn(string de) => EnglishText(de, sentences: false);

    private static string DayTextEn(string de, bool on) => EnglishText((on && Regex.IsMatch(de, "^(" + DeDay + ")") ? "am " : "") + de, sentences: false);

    private static string DurationEn(string de) => EnglishText(de, sentences: false);

    /// <summary>Text auf Englisch: erst ganze Sätze, dann Bausteine; zum Schluss Anführungszeichen. Englisches bleibt, wie es ist.</summary>
    internal static string EnglishText(string text, bool sentences = true)
    {
        if (string.IsNullOrEmpty(text)) return text;
        if (sentences && Sentences.TryGetValue(text, out var whole)) return whole;
        // Ganze Sätze auch als Teil (Begrüßung davor, Hinweis danach)
        if (sentences)
            foreach (var (de, en) in Sentences)
                if (de.Length > 30 && text.Contains(de, StringComparison.Ordinal)) text = text.Replace(de, en, StringComparison.Ordinal);
        foreach (var (rx, to) in TextRules) text = rx.Replace(text, to);
        return Quotes(text);
    }

    private static string Quotes(string s) => Regex.Replace(s, "„(.*?)“", "“$1”");

    /// <summary>Hilfe auf Englisch - was Pukki englisch versteht.</summary>
    private const string HelpEnglish =
        "I'm Pukki. Here's what I can do:\n" +
        "• appointment tomorrow 3pm dentist – I add it to your calendar (also “every Monday 6pm football training”)\n" +
        "• task buy a birthday present (with a day if you like: task taxes by Friday; with a list: task call Tom on my Work list) – goes to your tasks\n" +
        "• note holiday ideas – I create a note\n" +
        "• milk, 6 eggs and bread – goes on the shopping list\n" +
        "• dinner spaghetti (with a day if you like: dinner tomorrow pizza) – goes into your meal plan\n" +
        "• remind me tomorrow at 9 to take out the bin – goes into your list as a task, I'll let you know on time; also “Which reminders do I have?”\n" +
        "• timer 20 minutes – I'll let you know when it's done; also “Which timers are running?”, “Cancel timer”\n" +
        "• Questions like “What's on tomorrow?”, “What's on the shopping list?”, “Which tasks are open?”, “When is the dentist?” or “What's for dinner today?”\n" +
        "If something isn't right, just write “no” or, for example, “make it 4pm”.\n" +
        "In the morning I send you the daily overview and remind you of events – set this up under Settings → Chat.";
}

public static partial class PukkiParse
{
    private const RegexOptions Ci = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;

    private static readonly Dictionary<string, int> EnNumbers = new(StringComparer.OrdinalIgnoreCase)
    {
        ["a"] = 1, ["an"] = 1, ["one"] = 1, ["two"] = 2, ["three"] = 3, ["four"] = 4, ["five"] = 5, ["six"] = 6, ["seven"] = 7, ["eight"] = 8,
        ["nine"] = 9, ["ten"] = 10, ["eleven"] = 11, ["twelve"] = 12, ["fourteen"] = 14, ["fifteen"] = 15, ["twenty"] = 20, ["thirty"] = 30,
    };
    private const string EnNum = @"\d{1,2}|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|fifteen|twenty|thirty";
    private const string EnDay = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";

    private static int EnN(string w) => int.TryParse(w, out var n) ? n : EnNumbers.TryGetValue(w, out var m) ? m : 0;

    private static string DeDayOf(string en) => Days[Array.IndexOf(DaysEn, en.ToLowerInvariant().TrimEnd('s'))];

    /// <summary>„3pm“, „7 tonight“, „half past 2“ → Stunde im 24-Stunden-Format.</summary>
    private static string H24(string h, string? min, string? ampm, bool evening = false)
    {
        var hh = int.Parse(h, CultureInfo.InvariantCulture);
        var pm = ampm != null && ampm.StartsWith("p", StringComparison.OrdinalIgnoreCase);
        var am = ampm != null && ampm.StartsWith("a", StringComparison.OrdinalIgnoreCase);
        if (hh <= 12 && (pm || evening && hh < 12 && hh >= 1)) hh = hh % 12 + 12;
        else if (am && hh == 12) hh = 0;
        return $"{hh}:{(string.IsNullOrEmpty(min) ? "00" : min)}";
    }

    /// <summary>
    /// Englische Angaben zu Tag und Uhrzeit in die Wörter, die Parse kennt: „the day after tomorrow“ → „übermorgen“, „tonight at 7“
    /// → „heute um 19:00“, „every Monday“ → „jeden montag“, „in 3 days“ → „in 3 tagen“, „from 2 to 4pm“ → „um 14:00 bis 16:00“.
    /// Was keine Zeitangabe ist, bleibt stehen.
    /// </summary>
    internal static string EnglishTimes(string s)
    {
        string Re(string input, string pattern, MatchEvaluator to) => Regex.Replace(input, pattern, to, Ci);
        string Rs(string input, string pattern, string to) => Regex.Replace(input, pattern, to, Ci);
        s = " " + s + " ";
        // Ordnungszahlen: „3rd December“, „December 3rd“, „the 3rd of December“
        s = Rs(s, @"\b(\d{1,2})(?:st|nd|rd|th)\b", "$1");
        s = Rs(s, @"\bthe\s+(\d{1,2})\s+of\s+", "$1 ");
        s = Rs(s, @"\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})\b(?!:)(?:,?\s+(\d{4}))?",
            "$2 $1 $3");
        // „from 3 to 10 January“: Tage, keine Uhrzeiten; ein Jahr gilt für beide
        s = Re(s, @"\b(?:from\s+)?(\d{1,2})\s*(?:to|until|till|-|–)\s*(\d{1,2})\s+(january|february|march|april|may|june|july|august|september|october|november|december)\b(?:,?\s+(\d{4})\b)?", m =>
        {
            var month = m.Groups[3].Value + (m.Groups[4].Success ? " " + m.Groups[4].Value : "");
            return $"vom {m.Groups[1].Value} {month} bis {m.Groups[2].Value} {month}";
        });
        // Tageszeiten, die einen Tag nennen
        s = Rs(s, @"\b(?:the\s+)?day\s+after\s+tomorrow\b", "übermorgen");
        s = Rs(s, @"\b(?:the\s+)?day\s+before\s+yesterday\b", "vorgestern");
        s = Rs(s, @"\btomorrow\s+(?:night|evening)\b", "morgen abend");
        s = Rs(s, @"\btomorrow\s+morning\b", "morgen früh");
        s = Rs(s, @"\btomorrow\s+afternoon\b", "morgen nachmittag");
        s = Rs(s, @"\b(?:tonight|this\s+evening)\b", "heute abend");
        s = Rs(s, @"\bthis\s+morning\b", "heute früh");
        s = Rs(s, @"\bthis\s+afternoon\b", "heute nachmittag");
        s = Rs(s, @"\b(" + EnDay + @")\s+(night|evening)\b", "$1 abend");
        s = Rs(s, @"\b(" + EnDay + @")\s+morning\b", "$1 früh");
        s = Rs(s, @"\b(" + EnDay + @")\s+afternoon\b", "$1 nachmittag");
        s = Rs(s, @"\bin\s+the\s+(?:evening|night)\b", "abends");
        s = Rs(s, @"\bin\s+the\s+morning\b", "morgens");
        s = Rs(s, @"\bin\s+the\s+afternoon\b", "nachmittags");
        // Wiederholungen
        s = Re(s, @"\bevery\s+(other|second)\s+(" + EnDay + @")\b", m => "jeden zweiten " + DeDayOf(m.Groups[2].Value));
        s = Re(s, @"\bevery\s+(" + EnDay + @")\b", m => "jeden " + DeDayOf(m.Groups[1].Value));
        s = Re(s, @"\b(?:on\s+)?(" + EnDay + @")s\b", m => DeDayOf(m.Groups[1].Value) + "s");
        s = Rs(s, @"\bevery\s+(?:other|second)\s+week\b", "alle zwei wochen");
        s = Rs(s, @"\bevery\s+weekday\b", "werktags");
        s = Rs(s, @"\bon\s+weekdays\b", "werktags");
        s = Rs(s, @"\bevery\s+(?:day|morning|evening)\b", "täglich");
        s = Rs(s, @"\bevery\s+week\b", "wöchentlich");
        s = Rs(s, @"\bevery\s+month\b", "monatlich");
        s = Rs(s, @"\bevery\s+year\b", "jährlich");
        s = Re(s, @"\bevery\s+(two|three|four|2|3|4)\s+(days|weeks|months|years)\b", m =>
            $"alle {EnN(m.Groups[1].Value)} {m.Groups[2].Value.ToLowerInvariant() switch { "days" => "tage", "weeks" => "wochen", "months" => "monate", _ => "jahre" }}");
        // Wochen, Monate
        s = Re(s, @"\b(?:on\s+)?(" + EnDay + @")\s+(?:of\s+)?next\s+week\b|\bnext\s+week\s+(?:on\s+)?(" + EnDay + @")\b", m =>
            DeDayOf(m.Groups[1].Success ? m.Groups[1].Value : m.Groups[2].Value) + " nächste woche");
        s = Rs(s, @"\bnext\s+week\b", "montag nächste woche");
        s = Rs(s, @"\bnext\s+month\b", "in einem monat");
        s = Rs(s, @"\bnext\s+year\b", "in einem jahr");
        s = Re(s, @"\bin\s+(" + EnNum + @")\s+(days?|weeks?|months?|years?)\b", m =>
        {
            var n = EnN(m.Groups[1].Value);
            var u = m.Groups[2].Value.ToLowerInvariant();
            return $"in {n} " + (u.StartsWith("day") ? (n == 1 ? "tag" : "tagen") : u.StartsWith("week") ? (n == 1 ? "woche" : "wochen") : u.StartsWith("month") ? (n == 1 ? "monat" : "monaten") : (n == 1 ? "jahr" : "jahren"));
        });
        s = Rs(s, @"\bin\s+half\s+an\s+hour\b", "in einer halben stunde");
        s = Re(s, @"\bin\s+(" + EnNum + @")\s+(hours?|hrs?|minutes?|mins?)\b", m =>
        {
            var n = EnN(m.Groups[1].Value);
            return $"in {n} " + (m.Groups[2].Value.StartsWith("h", StringComparison.OrdinalIgnoreCase) ? "stunden" : "minuten");
        });
        s = Re(s, @"\bin\s+(" + EnNum + @")\s+and\s+a\s+half\s+hours?\b", m => $"in {EnN(m.Groups[1].Value)} und einer halben stunde");
        // Uhrzeiten
        var evening = Regex.IsMatch(s, @"\b(?:heute|morgen|\w+tag)\s+abend\b|\babends\b|\bnachmittag", Ci);
        s = Rs(s, @"\b(?:at\s+)?(?:noon|midday)\b", "um 12:00");
        s = Rs(s, @"\b(?:at\s+)?midnight\b", "um 0:00");
        s = Re(s, @"\b(?:at\s+)?half\s+past\s+(" + EnNum + @")\b", m => "um " + H24(EnN(m.Groups[1].Value).ToString(), "30", null, evening));
        s = Re(s, @"\b(?:at\s+)?(?:a\s+)?quarter\s+past\s+(" + EnNum + @")\b", m => "um " + H24(EnN(m.Groups[1].Value).ToString(), "15", null, evening));
        s = Re(s, @"\b(?:at\s+)?(?:a\s+)?quarter\s+to\s+(" + EnNum + @")\b", m => { var h = EnN(m.Groups[1].Value) - 1; if (h <= 0) h += 12; return "um " + H24(h.ToString(), "45", null, evening); });
        // Zeiträume: „from 2 to 4pm“, „between 9 and 11am“, „2-4pm“, „10am-12pm“
        s = Re(s, @"\b(?:from\s+|between\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*(?:to|until|till|-|–|and)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?=[\s,.!?]|$)", m =>
        {
            var endAmPm = m.Groups[6].Value;
            var startAmPm = m.Groups[3].Success ? m.Groups[3].Value : endAmPm;
            // „11 to 1pm“: Beginn am Vormittag
            if (!m.Groups[3].Success && endAmPm.StartsWith("p", StringComparison.OrdinalIgnoreCase) && int.Parse(m.Groups[1].Value) > int.Parse(m.Groups[4].Value) && int.Parse(m.Groups[1].Value) < 12) startAmPm = "am";
            return $"um {H24(m.Groups[1].Value, m.Groups[2].Value, startAmPm)} bis {H24(m.Groups[4].Value, m.Groups[5].Value, endAmPm)}";
        });
        s = Re(s, @"\b(?:from|between)\s+(\d{1,2})(?::(\d{2}))?\s+(?:to|until|till|and)\s+(\d{1,2})(?::(\d{2}))?(?=[\s,.!?]|$)", m =>
            $"um {H24(m.Groups[1].Value, m.Groups[2].Value, null, evening)} bis {H24(m.Groups[3].Value, m.Groups[4].Value, null, evening)}");
        s = Re(s, @"\b(?:until|till)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?=[\s,.!?]|$)", m => "bis " + H24(m.Groups[1].Value, m.Groups[2].Value, m.Groups[3].Value));
        s = Re(s, @"\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?=[\s,.!?]|$)", m => "um " + H24(m.Groups[1].Value, m.Groups[2].Value, m.Groups[3].Value));
        s = Re(s, @"\b(?:at\s+)?(\d{1,2})\s+o'?clock\b", m => "um " + H24(m.Groups[1].Value, null, null, evening));
        s = Re(s, @"\b(?:at\s+)?(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+o'?clock\b", m => "um " + H24(EnN(m.Groups[1].Value).ToString(), null, null, evening));
        s = Re(s, @"\bat\s+(\d{1,2})(?::(\d{2}))?(?=[\s,.!?]|$)", m => evening && !m.Groups[2].Success ? "um " + H24(m.Groups[1].Value, null, null, true) : "um " + m.Groups[1].Value + (m.Groups[2].Success ? ":" + m.Groups[2].Value : ""));
        s = Re(s, @"\b(?:until|till)\s+(\d{1,2})(?::(\d{2}))?(?=[\s,.!?]|$)", m => "bis " + m.Groups[1].Value + (m.Groups[2].Success ? ":" + m.Groups[2].Value : ""));
        // Tage mit Präposition: „on Saturday“, „for Saturday“, „by Friday“, „due Friday“
        s = Rs(s, @"\b(?:for|on|this|next|coming)\s+(?=(?:" + EnDay + @"|today|tomorrow|übermorgen)\b)", "");
        s = Rs(s, @"\bdue\s+(?:on\s+|by\s+)?(?=(?:" + EnDay + @"|today|tomorrow|übermorgen|\d{1,2}\s+\p{L}+)\b)", "by ");
        s = Rs(s, @"\b(?:on|for)\s+(?=\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b)", "am ");
        s = Rs(s, @"\b(?:on|for)\s+(?=\d{1,2}\.\d{1,2}\.)", "am ");
        s = Rs(s, @"\bfrom\s+(?=\d{1,2}\s+\p{L}+\s+(?:to|until|till)\s+\d)", "vom ");
        s = Rs(s, @"(?<=\d{1,2}\s+\p{L}+)\s+(?:to|until|till)\s+(?=\d{1,2}\s+\p{L}+)", " bis ");
        // englische Monatsnamen, die Parse nicht kennt - „may“ dort nicht, weil es auch „darf“ heißt („room 3 may be free“)
        s = Rs(s, @"\b(\d{1,2})\s+may\b(?!\s+(?:be|have|need|not|want|come|go|take|get|still|also)\b)", "$1 mai");
        s = Rs(s, @"\b(\d{1,2})\s+mar\b", "$1 march");
        s = Rs(s, @"\b(\d{1,2})\s+oct\b", "$1 october");
        s = Rs(s, @"\b(\d{1,2})\s+dec\b", "$1 december");
        return s.Trim();
    }

    /// <summary>Was vom Titel als Bindewort übrig bleibt: „for“, „on“, „at“ am Rand.</summary>
    internal static string EnglishTitle(string title)
    {
        var t = Regex.Replace(title, @"^(?:(?:on|at|for|from|to|this|next|every|in|due|until|till|the)\s+)+", "", Ci).Trim();
        t = Regex.Replace(t, @"(?:\s+(?:on|at|for|from|to|this|next|every|in|due|until|till|the|a|an))+$", "", Ci).Trim().Trim(',', '-', ':', '–').Trim();
        return t;
    }
}
