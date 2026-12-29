using System.Text.RegularExpressions;

namespace DmOffice.Chat;

/// <summary>
/// Pukki auf Englisch, zweiter Teil: Gespräch, Feiertage, Grenzen, Mails, Tagebuch, Zeitumstellung. Ohne einen Eintrag hier
/// (oder in PukkiEnglish.cs) bliebe die Antwort deutsch - PukkiEnglishTests geht dafür alle festen Sätze durch.
/// </summary>
public static partial class Pukki
{
    /// <summary>Eigene Klasse, damit die Tabellen fertig sind, bevor PukkiEnglish.cs seine Regeln baut.</summary>
    private static class More
    {
        /// <summary>Wochentage und Monate stehen in Antworten zu Feiertagen ausgeschrieben („Freitag, 25. Dezember“).</summary>
        internal static readonly string[] DeMonths = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
        internal static readonly string[] EnMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

        internal static readonly Dictionary<string, string> HolidaysEn = new(StringComparer.Ordinal)
        {
            ["Neujahr"] = "New Year's Day", ["Heilige Drei Könige"] = "Epiphany", ["Valentinstag"] = "Valentine's Day", ["Rosenmontag"] = "Rose Monday",
            ["Karfreitag"] = "Good Friday", ["Ostersonntag"] = "Easter Sunday", ["Ostermontag"] = "Easter Monday", ["Tag der Arbeit"] = "Labour Day",
            ["Muttertag"] = "Mother's Day", ["Christi Himmelfahrt"] = "Ascension Day", ["Pfingstsonntag"] = "Whit Sunday", ["Pfingstmontag"] = "Whit Monday",
            ["Fronleichnam"] = "Corpus Christi", ["Tag der Deutschen Einheit"] = "German Unity Day", ["Nationalfeiertag in Österreich"] = "Austrian National Day",
            ["Halloween"] = "Halloween", ["Reformationstag"] = "Reformation Day", ["Allerheiligen"] = "All Saints' Day", ["Erster Advent"] = "First Sunday of Advent",
            ["Nikolaus"] = "St Nicholas' Day", ["Heiligabend"] = "Christmas Eve", ["1. Weihnachtstag"] = "Christmas Day", ["2. Weihnachtstag"] = "Boxing Day",
            ["Silvester"] = "New Year's Eve",
        };

        /// <summary>Englische Namen, wie man nach ihnen fragt, in Pukkis Wörter.</summary>
        internal static readonly (string Rx, string De)[] HolidayAsk =
        [
            (@"christmas(?: eve)?|xmas", "weihnachten"), (@"new year'?s eve", "silvester"), (@"new year(?:'?s(?: day)?)?", "neujahr"), (@"good friday", "karfreitag"),
            (@"easter monday", "ostermontag"), (@"easter(?: sunday)?", "ostern"), (@"whit monday", "pfingstmontag"), (@"whitsun|pentecost|whit sunday", "pfingsten"),
            (@"ascension day", "himmelfahrt"), (@"mother'?s day", "muttertag"), (@"valentine'?s day", "valentinstag"), (@"halloween", "halloween"),
            (@"labou?r day", "tag der arbeit"), (@"german unity day", "tag der deutschen einheit"), (@"st\.? nicholas'?(?: day)?", "nikolaus"), (@"(?:the\s+)?weekend", "wochenende"),
        ];

        internal static readonly Regex HolidayAskRx = new(@"^(?:when\s+is|how\s+(?:long|many\s+days)(?:\s+is\s+it)?(?:\s+(?:until|till|to))?|(?:how\s+many\s+)?days\s+(?:until|till|to))\s+(?<h>.+?)" + End, Ci);
    }

    /// <summary>Weitere englische Eingaben - null: keine davon. Läuft vor den Regeln in PukkiEnglish.cs.</summary>
    private static string? EnglishInputMore(string t)
    {
        Match M(string pattern) => Regex.Match(t, pattern + End, Ci);
        if (M(@"^(?:(?:a|another|any)\s+)?(?:good\s+)?jokes?(?:\s+please)?|^(?:do\s+you\s+)?know\s+(?:a|any)\s+(?:good\s+)?jokes?").Success) return "erzähl einen witz";
        if (M(@"^(?:when\s+is|what(?:'s|\s+is))\s+the\s+next\s+(?:public\s+|bank\s+|national\s+)?holiday").Success) return "wann ist der nächste feiertag?";
        if (M(@"^is\s+(?<d>" + DayEn + @")\s+a\s+(?:public\s+|bank\s+|national\s+)?holiday") is { Success: true } hd) return $"ist {DayDe(hd.Groups["d"].Value)} ein feiertag?";
        if (More.HolidayAskRx.Match(t) is { Success: true } ask)
            foreach (var (rx, de) in More.HolidayAsk)
                if (Regex.IsMatch(ask.Groups["h"].Value, "^(?:" + rx + ")$", Ci)) return "wie lange noch bis " + de + "?";
        if (M(@"^(?:is|are)\s+(?:there\s+)?(?:anything|any\s+tasks?)\s+overdue|^am\s+i\s+behind\s+on\s+anything").Success) return "was ist überfällig?";
        if (EnglishAdd(t) is { } add) return add;
        // „tomorrow dinner lasagne“ gehört in den Essensplan, „tomorrow dinner party at 8pm“ und „dinner with Tom“ sind Verabredungen
        if (Regex.Match(t, @"^(?<d>today|tomorrow)\s+(?<m>breakfast|lunch|dinner)\s+(?<b>.+)$", Ci) is { Success: true } meal && !Company(meal.Groups["b"].Value) && Time(t).Start == null)
            return $"{MealDe(meal.Groups["m"].Value).ToLowerInvariant()} {DayDe(meal.Groups["d"].Value)} {meal.Groups["b"].Value}";
        if (Regex.Match(t, @"^(?:breakfast|lunch|dinner)\s+(?<b>.+)$", Ci) is { Success: true } own && Company(own.Groups["b"].Value)) return t;
        // „cancel the last one“ meint, was Pukki gerade eingetragen hat
        if (M(@"^cancel\s+(?:(?:the|my|that)\s+last(?:\s+(?:one|entry|thing|item))?|the\s+last\s+(?:appointment|meeting|event|task|note))").Success) return "rückgängig";
        // Bestehende Termine verschieben oder absagen kann Pukki nicht - nicht stattdessen einen neuen anlegen. „Move house to
        // Berlin on Saturday“ ist dagegen ein Vorhaben: Hinter „to“ muss allein ein Tag oder eine Uhrzeit stehen.
        if (M(@"^(?:move|reschedule|postpone)\s+(?!(?:it|that|this|the\s+reminder|reminder)\b).+\s+to\s+(?<w>.+?)") is { Success: true } move && OnlyTime(move.Groups["w"].Value)) return "verschieb das";
        if (Regex.Match(t, @"^cancel\s+(?:the|my)\s+(?!.*\b(?:timers?|reminders?)\b)(?:(?<e>appointment|meeting|event)\b.*|(?<q>.+?)(?:\s+(?<e>appointment|meeting|event)\b.*)?)$", Ci) is { Success: true } cancel)
        {
            // „cancel my gym membership tomorrow“, „… by Friday“: mit Tag ist es etwas zum Erledigen
            if (!cancel.Groups["e"].Success && Time(t).Date != null) return "task " + t;
            return $"sag den {(cancel.Groups["q"].Success ? cancel.Groups["q"].Value.TrimEnd('?', '!', '.', ' ') : "termin")} ab";
        }
        return null;
    }

    private static PukkiParse.When Time(string s) => PukkiParse.Parse(s, DateTime.Now);

    /// <summary>Steht da nur ein Tag oder eine Uhrzeit („4pm“, „next Friday“, „the 14th“)?</summary>
    private static bool OnlyTime(string s) => Regex.IsMatch(s, @"^(?:(?:the\s+)?\d{1,2}(?::\d{2}|st|nd|rd|th)?|later|another\s+(?:day|time))$", Ci)
        || Time(s) is { Title.Length: 0 } w && (w.Date != null || w.Start != null);

    /// <summary>Hinter „breakfast/lunch/dinner“: eine Verabredung statt eines Gerichts („party“, „with Tom“, „at Luigi's“) - „pasta with tomatoes“ bleibt ein Gericht.</summary>
    private static bool Company(string rest) =>
        Regex.IsMatch(rest, @"\b(?:party|meeting|date|break|reservation|booking|appointment|invitation|event|call)\b|^with\b|\bat\b|\bwith\s+(?:my|our|mum|mom|dad|grandma|grandpa|friends|family|colleagues|(?-i:(?:the\s+)?\p{Lu}))", Ci);

    /// <summary>
    /// „add a task to clean the car on Sunday“ - ohne das stünde „Add a task to“ im Titel. Eine genannte Liste oder ein Kalender
    /// („to my Work list: …“, „… to my calendar“) kommt in die Form, die EnglishCommand kennt; „my calendar“ allein ist der übliche.
    /// </summary>
    private static string? EnglishAdd(string t)
    {
        const string Place = @"(?:to|on|in|into)\s+(?:the|my|our)\s+(?:(?<p>[\p{L}\d][\p{L}\d \-]*?)\s+)?(?<c>list|calendar)";
        var m = Regex.Match(t, @"^(?:add|create|make|new)\s+(?:me\s+)?(?:an?\s+|the\s+)?(?:new\s+)?(?<k>task|to-?do|appointment|event|note)\b(?<b>.+)$", Ci | RegexOptions.Singleline);
        if (!m.Success) return null;
        var kind = m.Groups["k"].Value.ToLowerInvariant() switch { "appointment" or "event" => "appointment", "note" => "note", _ => "task" };
        var body = m.Groups["b"].Value;
        var place = kind == "note" ? Match.Empty : Regex.Match(body, @"^\s+" + Place + @"\b\s*[:,]?\s*(?=\S)", Ci);
        if (kind != "note" && !place.Success) place = Regex.Match(body, @"(?<=\S)\s+" + Place + End, Ci);
        if (place.Success) body = body.Remove(place.Index, place.Length);
        body = Regex.Replace(body, @"^\s*:\s*|^\s+(?:to|for|about|called|named|with|of|that)\s+|^\s+", "", Ci);
        if (body.Length == 0) return null;
        var name = place.Success ? place.Groups["p"].Value : "";
        if (Regex.IsMatch(name, "^(?:to-?do|tasks?)$", Ci)) name = "";
        if (name.Equals("shopping", StringComparison.OrdinalIgnoreCase)) return $"schreib {body} auf die einkaufsliste";
        return $"{kind} {body}{(name.Length > 0 ? $" on my {name} {place.Groups["c"].Value.ToLowerInvariant()}" : "")}";
    }

    private static (string De, string En)[] MoreSentences() =>
    [
        // Einladungen innerhalb von dmOffice, Vorsorge, Notfallanfrage
        ("Diesen Termin gibt es nicht mehr.", "This event no longer exists."),
        ("Zu diesem Termin bist du nicht mehr eingeladen.", "You are no longer invited to this event."),
        ("Das geht nicht: In deinem Kalender gibt es schon einen anderen Termin mit derselben Kennung.", "That's not possible: your calendar already has another event with the same ID."),
        ("Gut, dann trage ich das als heute erledigt ein. Das genaue Datum kannst du im Coach unter „Hinweise“ ändern.", "Good, I'll mark that as done today. You can change the exact date in the Coach under “Insights”."),
        ("In Ordnung, ich frage in einem Monat noch einmal.", "All right, I'll ask again in a month."),
        ("Verstanden, danach frage ich nicht mehr. Im Coach unter „Hinweise“ kannst du es wieder einschalten.", "Understood, I won't ask about that again. You can switch it back on in the Coach under “Insights”."),
        ("Das kenne ich nicht.", "I don't know that one."),
        ("Danke – ich habe Bescheid gegeben, dass kein Notfall vorliegt.", "Thank you – I've let them know that there is no emergency."),

        // Gespräch
        ("Das tut mir leid. Magst du mit jemandem reden, der dir nahesteht? Wenn es dir sehr schlecht geht, hilft auch die Telefonseelsorge – rund um die Uhr in Deutschland unter 0800 111 0 111, in Österreich unter 142.",
            "I'm sorry to hear that. Would you like to talk to someone close to you? If you feel very low, a crisis line can help too – around the clock, in Germany on 0800 111 0 111, in Austria on 142."),
        ("Danke für den Wetterbericht! 🙂 Selbst nachschauen kann ich das Wetter leider nicht.", "Thanks for the weather report! 🙂 I'm afraid I can't look up the weather myself."),
        ("Oh! Dagegen hilft ein warmer Tee oder eine Jacke.", "Oh! A warm cup of tea or a jacket helps."),
        ("Dann gönn dir einen! ☕ Soll er auf die Einkaufsliste? Schreib einfach „Kaffee“.", "Then treat yourself to one! ☕ Should it go on the shopping list? Just write “coffee”."),
        ("Verstehe ich gut! 🍫 Soll sie auf die Einkaufsliste? Schreib einfach „Schokolade“.", "I know the feeling! 🍫 Should it go on the shopping list? Just write “chocolate”."),
        ("Eine Umarmung kann ich dir leider nicht geben – aber ich wünsche dir von Herzen eine! 🤗", "I'm afraid I can't give you a hug – but I hope you get one! 🤗"),
        ("Den hast du dir bestimmt verdient! Wenn du ihn planst, trage ich ihn gern ein – zum Beispiel „Urlaub vom 1.8. bis 14.8.“.",
            "You've certainly earned it! When you plan it, I'm happy to add it – for example “holiday from 1 August to 14 August”."),
        ("Dann gönn dir eine – ich passe solange auf alles auf.", "Then take one – I'll keep an eye on everything meanwhile."),
        ("Was macht ein Pirat am Computer? Er drückt die Enter-Taste. 😄", "Why did the calendar go to the party? It had a date. 😄"),
        ("Treffen sich zwei Kalender. Sagt der eine: „Meine Tage sind gezählt.“ 😄", "Two calendars meet. One says: “My days are numbered.” 😄"),
        ("Warum können Geister so schlecht lügen? Weil man durch sie hindurchsieht. 😄", "Why are ghosts such bad liars? Because you can see right through them. 😄"),
        ("Was ist orange und läuft durch den Wald? Eine Wanderine. 😄", "Why did the task never get lost? It was always on the list. 😄"),
        ("Was sagt die Null zur Acht? „Schicker Gürtel!“ 😄", "What did the zero say to the eight? “Nice belt!” 😄"),
        ("Was ist grün und klopft an die Tür? Ein Klopfsalat. 😄", "Why do bakers get up so early? They knead the time. 😄"),
        ("Ich wollte einen Witz über die Einkaufsliste erzählen – aber der stand nicht drauf. 😄", "I wanted to tell a joke about the shopping list – but it wasn't on there. 😄"),
        ("Warum nehmen Bienen nie Termine wahr? Sie haben schon genug zu summen. 😄", "Why do bees make poor assistants? They're always too buzzy. 😄"),
        ("Wann dein Feierabend ist, weiß ich leider nicht – aber ich drücke dir die Daumen, dass er bald kommt!", "I don't know when you finish work – but I'm keeping my fingers crossed that it's soon!"),
        ("Weil ich nicht ins Internet schaue und keine Geräte steuere – ich kümmere mich nur um das, was in deinem dmOffice steht.",
            "Because I don't look things up on the internet or control devices – I only look after what's in your dmOffice."),
        ("Weil ich nicht ins Internet schaue – ich weiß nur, was in deinem dmOffice steht: Termine, Aufgaben, Notizen, Kontakte, die Einkaufsliste und den Essensplan.",
            "Because I don't look things up on the internet – I only know what's in your dmOffice: events, tasks, notes, contacts, the shopping list and the meal plan."),
        ("Weil ich nur ein kleiner Assistent bin: Ich kümmere mich um Termine, Aufgaben, Notizen, die Einkaufsliste und den Essensplan.",
            "Because I'm only a small assistant: I look after events, tasks, notes, the shopping list and the meal plan."),
        ("Das kann ich leider nicht. Was ich kann, zeige ich dir, wenn du „Hilfe“ schreibst.", "I'm afraid I can't do that. Write “help” to see what I can do."),
        ("Das weiß ich leider nicht – ich schaue nicht ins Internet und bin kein Lexikon. Ich kenne mich mit deinen Terminen, Aufgaben, Notizen, der Einkaufsliste und dem Essensplan aus.",
            "I'm afraid I don't know – I don't look things up on the internet and I'm not an encyclopedia. I know my way around your events, tasks, notes, the shopping list and the meal plan."),
        ("Soll ich mir den Link als Notiz merken?", "Should I save the link as a note?"),
        ("Soll ich mir die E-Mail-Adresse als Notiz merken?", "Should I save the email address as a note?"),
        ("Soll ich mir die Telefonnummer als Notiz merken?", "Should I save the phone number as a note?"),
        ("Das sieht nach Quelltext aus – damit kann ich leider nichts anfangen.", "That looks like source code – I'm afraid I can't do anything with it."),
        ("Das habe ich leider nicht verstanden. Schreib mir zum Beispiel „morgen 15 Uhr Zahnarzt“, „Milch und Brot“ oder frag „Was steht heute an?“.",
            "I'm afraid I didn't understand that. Write, for example, “tomorrow 3pm dentist”, “milk and bread” or ask “What's on today?”."),
        ("Wie meinst du das? Frag mich gern noch einmal mit anderen Worten.", "What do you mean? Feel free to ask me again in other words."),

        // Rückfragen und Korrekturen
        ("Als was soll ich es anlegen – als Termin, als Aufgabe oder als Notiz?", "What should I save it as – an event, a task or a note?"),
        ("Wann denn? Schreib mir zum Beispiel „morgen 15 Uhr“.", "When? Write, for example, “tomorrow 3pm”."),
        ("Was denn? Schreib mir einfach, was auf die Liste soll.", "What is it? Just tell me what should go on the list."),
        ("Was soll auf die Liste? Zum Beispiel: aufgabe Steuer machen", "What should go on the list? For example: task do taxes"),
        ("Was soll in die Notiz? Zum Beispiel: notiz Ideen für den Urlaub", "What should go in the note? For example: note holiday ideas"),
        ("Wie heißt der Termin? Schreib mir einfach den Namen, zum Beispiel „Zahnarzt“.", "What's the event called? Just write the name, for example “dentist”."),
        ("Wie heißt der Termin? Zum Beispiel: termin morgen 15 Uhr Zahnarzt", "What's the event called? For example: appointment tomorrow 3pm dentist"),
        ("Wie lange vorher soll ich dich erinnern? Zum Beispiel „1 Stunde vorher“ oder „1 Tag vorher“.", "How long before should I remind you? For example “1 hour before” or “1 day before”."),
        ("Ich weiß gerade nicht, welchen Eintrag du meinst – umstellen kann ich nur, was ich gerade eben angelegt habe.", "I'm not sure which entry you mean – I can only change what I've just added."),
        ("Ich weiß gerade nicht, welchen Eintrag du meinst. Ändern kann ich nur, was ich gerade eben eingetragen habe – alles andere bitte direkt im Kalender.",
            "I'm not sure which entry you mean. I can only change what I've just added – please change everything else in the calendar itself."),
        ("Den Namen oder Ort kann ich noch nicht ändern. Schreib „nein“, dann nehme ich den Eintrag zurück, und schick ihn mir noch einmal richtig.",
            "I can't change the name or location yet. Write “no” and I'll undo the entry, then send it to me again the right way."),
        ("Was soll ich ändern? Zum Beispiel „mach 16 Uhr draus“ oder „nein, Donnerstag“.", "What should I change? For example “make it 4pm” or “no, Thursday”."),
        ("An welchen Termin soll ich dich erinnern? Zum Beispiel: Erinnere mich 2 Tage vorher ans Konzert.", "Which event should I remind you of? First ask me, for example: When is the concert?"),
        (" Zu einer bestimmten Uhrzeit erinnern kann ich dich nur mit Uhrzeit – schreib mir die Uhrzeit, dann mache ich eine Erinnerung daraus. Sonst steht es morgens in deinem Tagesüberblick.",
            " To remind you at a certain time I need the time – write it and I'll turn this into a reminder. Otherwise it's in your daily overview in the morning."),
        ("Bestehende Einträge löschen kann ich leider nicht – nur zurücknehmen, was ich gerade eben selbst angelegt habe. Alles andere bitte direkt im Kalender oder in der Liste.",
            "I'm afraid I can't delete existing entries – I can only undo what I've just added myself. Please delete everything else in the calendar or the list itself."),
        ("Schreib mir die richtige Zeit, zum Beispiel „mach 16 Uhr draus“ oder „verschieb auf Freitag“.", "Write me the right time, for example “make it 4pm” or “move it to Friday”."),
        ("Das ist schon zurückgenommen.", "That has already been undone."),
        ("Das lässt sich nicht mehr umziehen.", "That can no longer be moved."),
        ("Was hättest du erwartet? Schreib es mir einfach – ich lege es auf deine Lernliste.", "What did you expect? Just write it – I'll put it on your learning list."),
        ("Danke! Das steht jetzt auf deiner Lernliste (Einstellungen → Chat).", "Thanks! It's now on your learning list (Settings → Chat)."),
        ("Den Eintrag gibt es nicht mehr.", "The entry no longer exists."),
        ("Wonach soll ich suchen? Zum Beispiel: Was hatten wir zum Zahnarzt?", "What should I search for? For example: What did we have about the dentist?"),
        ("Tipp unten auf einen Eintrag, dann öffnet er sich.", "Tap an entry below to open it."),
        (" Meine Erinnerungen im Chat sind bei dir ausgeschaltet – einschalten kannst du sie unter Einstellungen → Chat.", " My reminders in the chat are switched off for you – you can turn them on under Settings → Chat."),
        ("Regionale Feiertage kenne ich nicht alle.", "I don't know every regional holiday."),
        ("Es ist schon Wochenende! 🎉", "It's already the weekend! 🎉"),
        ("Das ist heute!", "That's today!"),
        ("Das ist schon morgen.", "That's tomorrow."),

        // Zeitumstellung
        ("Heute Nacht wurde auf Winterzeit umgestellt – die Uhr ging eine Stunde zurück. Eine Stunde länger geschlafen 😴", "The clocks went back one hour last night (winter time). An extra hour of sleep 😴"),
        ("Heute Nacht wurde auf Sommerzeit umgestellt – die Uhr ging eine Stunde vor. Eine Stunde weniger Schlaf ☕", "The clocks went forward one hour last night (summer time). One hour less sleep ☕"),
        ("Heute Nacht wird auf Winterzeit umgestellt: Die Uhr geht eine Stunde zurück.", "The clocks go back one hour tonight (winter time)."),
        ("Heute Nacht wird auf Sommerzeit umgestellt: Die Uhr geht eine Stunde vor – eine Stunde weniger Schlaf.", "The clocks go forward one hour tonight (summer time) – one hour less sleep."),

        // Grenzen: Beschwerden, Medikamente, Notfall
        (PukkiGuard.Complaint, "I'm not the right one for this – I don't want to say anything about symptoms. Please ask a doctor or another professional. If you like, I'll add an appointment for you, for example with “appointment doctor tomorrow 9am”."),
        ("Das tut mir leid – Gute Besserung! ", "I'm sorry – get well soon! "),
        (PukkiGuard.Medication, "I don't give advice on medication – please ask your doctor or pharmacist."),
        (PukkiGuard.Emergency, "That sounds like an emergency. Please call 112 right away."),
        (PukkiGuard.EmergencyInfo, "If this is happening right now: please call 112 right away – the control centre will tell you on the phone what to do."),
        (" Wenn du nicht selbst anrufen kannst, bitte jemanden in deiner Nähe darum.", " If you can't call yourself, ask someone near you to do it."),
        (" Bleib bei der Person – die Leitstelle sagt dir am Telefon, was du tun kannst.", " Stay with the person – the control centre will tell you on the phone what you can do."),
        ("Es tut mir leid, dass es dir so schlecht geht. Bitte hol dir jetzt Hilfe: In akuter Gefahr wähle den Notruf 112. Die Telefonseelsorge ist rund um die Uhr für dich da – in Deutschland unter 0800 111 0 111, in Österreich unter 142.",
            "I'm so sorry you're feeling this bad. Please get help now: if you are in immediate danger, call 112. A crisis line is there for you around the clock – in Germany on 0800 111 0 111, in Austria on 142."),
        ("Danke, dass du mir das schreibst – das klingt, als ginge es dir mit dem Essen gerade nicht gut. Dabei bin ich nicht die richtige Hilfe. Bitte sprich mit deiner Hausärztin, deinem Hausarzt oder einer Beratungsstelle für Essstörungen – dort hilft man dir, ohne zu urteilen. Du musst das nicht allein schaffen.",
            "Thank you for telling me – it sounds as if eating is hard for you right now. I'm not the right help for this. Please talk to your doctor or an advice centre for eating disorders – they will help you without judging. You don't have to manage this alone."),
        ("Weil ich zu Beschwerden und Medikamenten bewusst nichts sage – das gehört zu Ärztin, Arzt oder Apotheke.", "Because I deliberately don't comment on symptoms and medication – that's for a doctor or pharmacist."),

        // Mails
        ("Du hast in dmOffice kein Mailkonto eingerichtet – da kann ich nichts nachschauen.", "You haven't set up a mail account in dmOffice – there's nothing I can look up."),
        ("Dafür müsste ich in deine Mails schauen. Darf ich das? Ausschalten kannst du es jederzeit unter Einstellungen → Chat.", "I'd have to look at your mail for that. May I? You can switch it off at any time under Settings → Chat."),
        ("Okay – deine Mails bleiben bei dir. Wenn du es dir anders überlegst: Einstellungen → Chat.", "Okay – your mail stays with you. If you change your mind: Settings → Chat."),
        ("Auf Wiedervorlage liegt gerade nichts – keine Mail ist zur Nachverfolgung markiert oder zurückgestellt.", "Nothing to follow up right now – no mail is flagged for follow-up or snoozed."),
        ("Heute ist noch keine Mail gekommen.", "No mail has come in today."),
        ("Im Posteingang ist alles gelesen. 👍", "Everything in the inbox has been read. 👍"),

        // Tagebuch
        ("Was soll ich ins Tagebuch schreiben?", "What should I write in the journal?"),
        ("Okay – vielleicht morgen. Gute Nacht!", "Okay – maybe tomorrow. Good night!"),
        ("Erzähl es mir – ich schreibe es in dein Tagebuch.", "Tell me – I'll write it in your journal."),

        // Trinken und Wochenvorhaben
        ("Die Menge passt nicht – eintragen lassen sich 10 ml bis 3 l auf einmal.", "That amount doesn't work – you can log 10 ml to 3 l at a time."),
        ("Für diese Woche hast du dir nichts vorgenommen. Ich frage sonntags im Wochenrückblick danach.", "You haven't set yourself a goal for this week. I ask about it on Sundays in the weekly review."),
        ("Okay, dann ohne festes Vorhaben. Nächsten Sonntag gibt es wieder den Rückblick.", "Okay, then no fixed goal. The next review is on Sunday."),
        (" Im nächsten Wochenrückblick schauen wir, wie es lief.", " We'll see how it went in the next weekly review."),

        // Einladungen
        ("Diesen Termin gibt es nicht mehr.", "This event no longer exists."),
        ("Zu diesem Termin bist du nicht mehr eingeladen.", "You're no longer invited to this event."),
        ("Das geht nicht: In deinem Kalender gibt es schon einen anderen Termin mit derselben Kennung.", "That's not possible: there is already another event with the same ID in your calendar."),
    ];

    /// <summary>Satzbausteine, die vor den allgemeinen in PukkiEnglish.cs greifen.</summary>
    private static void MoreRules(Action<string, string> r, Action<string, MatchEvaluator> f)
    {
        const string Q = @"„(.+?)“";
        // Artikel in Aufzählungen dürfen Punkte enthalten („1.5 l Milch“), aber kein Satzende
        const string Items = @"((?:[^.\n]|\.(?! |$))+?)";
        var months = string.Join("|", More.DeMonths);
        static string Are(string verb) => verb is "steht" or "ist" ? "is" : "are";
        static string Bare(string day) => Regex.Replace(day, "^[Aa]m ", "");

        // Ausgeschriebenes Datum: „am Freitag, 25. Dezember“
        f(@"\b(?<am>am )?(?<wd>" + DeDay + @"), (?<d>\d{1,2})\. (?<m>" + months + @")\b(?: (?<y>\d{4}))?", m =>
            $"{(m.Groups["am"].Success ? "on " : "")}{DayEnName(m.Groups["wd"].Value)}, {m.Groups["d"].Value} {More.EnMonths[Array.IndexOf(More.DeMonths, m.Groups["m"].Value)]}{(m.Groups["y"].Success ? " " + m.Groups["y"].Value : "")}");

        // Einladungen innerhalb von dmOffice (InternalInvites); das Datum ist hier schon englisch
        static string InviteWhen(string s) => Regex.Replace(Regex.Replace(Regex.Replace(Regex.Replace(s, "^ab ", "from "), @"(?<=\d{2}:\d{2}) Uhr\b", ""),
            @"(?<=^(?:from )?\w+, \d{1,2} \w+) bis ", " to "), @" \(Serie\)", " (series)");
        const string Gone = @"(?: (?<g>Der Termin ist aus deinem Kalender heraus\.)| Steht der Termin noch in deinem Kalender, kannst du ihn dort löschen\.)$";
        static string GoneEn(Match m) => m.Groups["g"].Success ? "The event has been removed from your calendar." : "If the event is still in your calendar, you can delete it there.";
        f(@"^(.+?) lädt dich ein: " + Q + @" – (.+)$", m => $"{m.Groups[1].Value} invites you: “{m.Groups[2].Value}” – {InviteWhen(m.Groups[3].Value)}");
        f(@"^(.+?) hat die Einladung zu " + Q + @" geändert: (.+)$", m => $"{m.Groups[1].Value} has changed the invitation to “{m.Groups[2].Value}”: {InviteWhen(m.Groups[3].Value)}");
        f(@"^(.+?) hat " + Q + @" geändert: (.+)\. Dein Kalender ist schon angepasst\.$", m => $"{m.Groups[1].Value} has changed “{m.Groups[2].Value}”: {InviteWhen(m.Groups[3].Value)}. Your calendar has already been updated.");
        f(@"^(.+?) hat dich aus " + Q + @" ausgeladen\." + Gone, m => $"{m.Groups[1].Value} has withdrawn your invitation to “{m.Groups[2].Value}”. {GoneEn(m)}");
        f(@"^(.+?) hat " + Q + @" abgesagt\." + Gone, m => $"{m.Groups[1].Value} has cancelled “{m.Groups[2].Value}”. {GoneEn(m)}");
        r(@"^(.+?) hat " + Q + @" (on .+?) abgesagt\. Die anderen Termine der Serie bleiben\.$", "$1 has cancelled “$2” $3. The other events in the series remain.");
        r(@"^Zugesagt – " + Q + @" steht in deinem Kalender " + Q + @"\. (.+) weiß Bescheid\.$", "Accepted – “$1” is in your calendar “$2”. $3 has been told.");
        r(@"^Mit Vorbehalt zugesagt – " + Q + @" steht in deinem Kalender " + Q + @"\. (.+) weiß Bescheid\.$", "Tentatively accepted – “$1” is in your calendar “$2”. $3 has been told.");
        r(@"^Abgesagt – (.+) weiß Bescheid\.$", "Declined – $1 has been told.");
        r(@"^(.+?) hat zugesagt: " + Q + @"\.$", "$1 has accepted: “$2”.");
        r(@"^(.+?) hat mit Vorbehalt zugesagt: " + Q + @"\.$", "$1 has tentatively accepted: “$2”.");
        r(@"^(.+?) hat abgesagt: " + Q + @"\.$", "$1 has declined: “$2”.");

        // Feiertage und „wie lange noch“
        var names = string.Join("|", More.HolidaysEn.Keys.Select(Regex.Escape));
        f(@"^(" + names + ") ist (.+?) – (das ist heute!|das ist schon morgen\\.|noch (\\d+) Tage\\.)$", m =>
            $"{More.HolidaysEn[m.Groups[1].Value]} is {m.Groups[2].Value}{(m.Groups[4].Success ? $" – {m.Groups[4].Value} days to go." : ".")}");
        f(@"^Ja, (.+?) ist (" + names + @")\.$", m => $"Yes, {Bare(m.Groups[1].Value)} is {More.HolidaysEn[m.Groups[2].Value]}.");
        f(@"^(.+?) ist kein bundesweiter Feiertag\.", m => $"{Bare(m.Groups[1].Value)} is not a public holiday throughout Germany.");
        f(@"^Der nächste bundesweite Feiertag: (" + names + @") (.+?)\. ", m => $"The next public holiday throughout Germany: {More.HolidaysEn[m.Groups[1].Value]}, {m.Groups[2].Value}. ");
        r(@"^Bis zum Wochenende sind es noch 1 Tage\.", "1 day until the weekend.");
        r(@"^Bis zum Wochenende sind es noch (\d+) Tage\.", "$1 days until the weekend.");
        r(@"^Bis (.+?) sind es noch (\d+) Tage\.", "$2 days until $1.");
        f(@"^Der (\d{1,2})\. (" + months + @") (\d{4}) ist schon vorbei\.", m => $"{m.Groups[1].Value} {More.EnMonths[Array.IndexOf(More.DeMonths, m.Groups[2].Value)]} {m.Groups[3].Value} has already passed.");

        // Gespräch
        r(@"^Freut mich, (.+?)! Ich bin Pukki\.", "Nice to meet you, $1! I'm Pukki.");
        r(@"^Gern! ", "Sure! ");
        r(@"^Danke! ", "Thanks! ");
        r(@"^Mit " + Q + @" kann ich leider nichts anfangen\. Schreib mir zum Beispiel „morgen 15 Uhr Zahnarzt“ oder frag „Was steht heute an\?“\.",
            "I'm afraid I can't do anything with “$1”. Write, for example, “tomorrow 3pm dentist” or ask “What's on today?”.");
        r(@"^(Grüß Gott|Grüezi|Servus|Moin)! Was kann ich für dich tun\? ", "Hello! What can I do for you? ");
        r(@"^Hier auf der Karte: ", "Here on the map: ");
        r(@"^Das ist schon ein Termin\.", "That's already an event.");
        r(@"^Das ist schon eine Aufgabe\.", "That's already a task.");
        r(@"^Das ist schon eine Notiz\.", "That's already a note.");
        r(@"^Das ist schon (?:ein|eine|auf|im) (.+?)\.$", "That's already done.");

        // Einkauf
        f(@"(?<=^|\. |! )(?!Alle Zutaten für „)" + Items + @" (steht|stehen) schon auf der Einkaufsliste " + Q + @"\.", m => $"{m.Groups[1].Value} {Are(m.Groups[2].Value)} already on the shopping list “{m.Groups[3].Value}”.");
        r(@"^Okay, ich habe (.+?) auf die Einkaufsliste " + Q + @" gesetzt\.", "Okay, I've put $1 on the shopping list “$2”.");
        r(@"^Okay, dann setze ich " + Q + @" auf die Einkaufsliste " + Q + @"\.", "Okay, then I'll put “$1” on the shopping list “$2”.");
        r(@"^" + Q + @" kenne ich noch nicht als Einkauf\. Soll ich es auf die Einkaufsliste setzen\?", "I don't know “$1” as a shopping item yet. Should I put it on the shopping list?");
        f(@"^Ja, (.+?) (steht|stehen) (auf [^.]+)\.$", m => $"Yes, {m.Groups[1].Value} {Are(m.Groups[2].Value)} {m.Groups[3].Value}.");
        f(@"^(Nein, )?" + Items + @" (steht|stehen) nicht auf der Einkaufsliste – du hast noch keine\.", m => $"{(m.Groups[1].Success ? "No, " : "")}{m.Groups[2].Value} {Are(m.Groups[3].Value)} not on the shopping list – you don't have one yet.");
        f(@"^" + Items + @" (steht|stehen) schon drauf\. Aber " + Items + @" (steht|stehen) nicht auf der Einkaufsliste( – du hast noch keine)?\.", m =>
            $"{m.Groups[1].Value} {Are(m.Groups[2].Value)} already on there. But {m.Groups[3].Value} {Are(m.Groups[4].Value)} not on the shopping list.");
        f(@"^Nein, " + Items + @" (steht|stehen) nicht auf der Einkaufsliste\.", m => $"No, {m.Groups[1].Value} {Are(m.Groups[2].Value)} not on the shopping list.");
        r(@"Soll ich sie (aufschreiben|draufsetzen)\?$", "Should I add them?");
        r(@"Soll ich (.+?) draufsetzen\?$", "Should I add $1?");
        r(@"^Weil ich nicht (.+?) schauen kann\. ", "Because I can't look there. ");
        f(@"(?<=\. )" + Items + @" (steht|stehen) (?:aber )?(noch offen )?(auf (?:der|den|keiner) .+?)\.(?= |$)", m => $"{m.Groups[1].Value} {Are(m.Groups[2].Value)} {(m.Groups[3].Success ? "still open " : "")}{m.Groups[4].Value}.");
        r(@"^Das weiß ich leider nicht\. ", "I'm afraid I don't know. ");
        r(@"auf keiner Einkaufsliste mehr", "no longer on any shopping list");
        r(@"auf keiner Einkaufsliste", "not on any shopping list");
        f(@"^Alle Zutaten für " + Q + @" stehen schon (auf .+?)\.$", m => $"All ingredients for “{m.Groups[1].Value}” are already {m.Groups[2].Value}.");
        r(@"^Von den Zutaten für " + Q + @" finde ich (.+?) not on any shopping list\.", "Of the ingredients for “$1”, I can't find $2 on any shopping list.");
        r(@"^Zu " + Q + @" ist leider keine Zutatenliste hinterlegt\.", "There's no list of ingredients for “$1”.");
        r(@"\bauf deinen Einkaufslisten\b", "on your shopping lists");
        r(@"\bauf den Einkaufslisten\b", "on the shopping lists");

        // Termine und Aufgaben
        r(@"^(Dann suche ich weiter …) ", "Then I'll keep looking … ");
        r(@"^Dein nächster Termin: ", "Your next event: ");
        r(@"^Okay, ich erinnere dich (heute|morgen|übermorgen|am .+?)( um \d{1,2}:\d{2} Uhr)?\.(?= |$)", "Okay, I'll remind you $1$2.");
        r(@"^Zu " + Q + @" finde ich keinen kommenden Termin\.", "I can't find an upcoming event for “$1”.");
        r(@"^" + Q + @" steht (.+?) im Kalender\.", "“$1” is in the calendar $2.");
        r(@"^" + Q + @" finde ich nicht bei dem, was heute fällig ist\. Welche ist erledigt\?", "I can't find “$1” in what's due today. Which one is done?");
        r(@"^Wann soll ich dich an " + Q + @" erinnern\? Schreib mir zum Beispiel „morgen um 9“\.", "When should I remind you about “$1”? For example: “tomorrow at 9”.");
        r(@"^Für (.+?) ist nichts eingetragen\.$", "Nothing planned for $1.");
        r(@" \(überfällig seit (.+?)\)", " (overdue since $1)");
        r(@"^In den nächsten 30 Tagen (?:hat|haben) Geburtstag:$", "Birthdays in the next 30 days:");
        r(@" \(wird (\d+)\)", " (turning $1)");
        r(@"^Laut Essensplan gibt es (.+?) (.+)\.$", "According to the meal plan, it's $2 $1.");
        r(@" \(📖 Rezept " + Q + @"\)", " (📖 recipe “$1”)");
        f(@"^Eingetragen: (\S+) l getrunken\. Heute bisher (\S+) l(.*)\.$", m =>
            $"Added: {Dot(m.Groups[1].Value)} l of water. Today so far: {Dot(m.Groups[2].Value)} l{Regex.Replace(Regex.Replace(m.Groups[3].Value, @", bis zum Ziel von (\S+) l fehlen noch (\S+) l", x => $", {Dot(x.Groups[2].Value)} l to go to your goal of {Dot(x.Groups[1].Value)} l"), @" – dein Ziel von (\S+) l ist geschafft 💧", x => $" – you've reached your goal of {Dot(x.Groups[1].Value)} l 💧")}.");
        r(@"^Eingetragen: ", "Added: ");
        f(@"^(Zurückgenommen: |Undone: )(.+)$", m => "Undone: " + Regex.Replace(m.Groups[2].Value, @"(Termin|Aufgabe|Notiz|Erinnerung an|Erinnerung) (?=„)", x =>
            x.Groups[1].Value switch { "Termin" => "event ", "Aufgabe" => "task ", "Notiz" => "note ", _ => "reminder " }));

        // Kontakte und Suche
        r(@"^Hier sind die Kontaktdaten:$", "Here are the contact details:");
        r(@"^(?:Das kann ich leider nicht für dich tun – )Mails oder Nachrichten schreiben kann ich nicht\.", "I'm afraid I can't do that for you – I can't write mails or messages.");
        r(@"^(?:Das kann ich leider nicht für dich tun – )Anrufen kann ich nicht\.", "I'm afraid I can't do that for you – I can't make calls.");
        r(@"^(?:Das kann ich leider nicht für dich tun – )Termine absagen oder Verträge kündigen kann ich nicht\.", "I'm afraid I can't do that for you – I can't cancel appointments or contracts.");
        r(@"^(?:Das kann ich leider nicht für dich tun – )Bezahlen oder Geld überweisen kann ich nicht\.", "I'm afraid I can't do that for you – I can't pay or transfer money.");
        r(@"^(?:Das kann ich leider nicht für dich tun – )Bestellen oder Buchen kann ich nicht\.", "I'm afraid I can't do that for you – I can't order or book things.");
        r(@"Soll ich dir " + Q + @" als Aufgabe notieren\?", "Should I add “$1” as a task?");
        r(@"Ich kann dir aber die Kontaktdaten nennen, die ich zu " + Q + @" finde:", "But I can give you the contact details I find for “$1”:");
        r(@"^Das habe ich zu " + Q + @":$", "This is what I have for “$1”:");
        r(@"^Zu " + Q + @" habe ich gefunden:$", "I found this for “$1”:");
        r(@"^Zu " + Q + @" finde ich nichts – weder in Terminen, Aufgaben, Notizen, Kontakten noch Dateien\.", "I can't find anything for “$1” – not in events, tasks, notes, contacts or files.");
        r(@"^📅 zuletzt ", "📅 last ");
        f(@"^(📅 (?:last )?)(Mo|Di|Mi|Do|Fr|Sa|So), (\d{1,2})\.(\d{1,2})\.(\d{4})?", m =>
            $"{m.Groups[1].Value}{m.Groups[2].Value switch { "Mo" => "Mon", "Di" => "Tue", "Mi" => "Wed", "Do" => "Thu", "Fr" => "Fri", "Sa" => "Sat", _ => "Sun" }}, {m.Groups[3].Value} {More.EnMonths[int.Parse(m.Groups[4].Value) - 1]}{(m.Groups[5].Success ? " " + m.Groups[5].Value : "")}");

        // Timer mit Namen im Satz
        r(@" Minuten verlängern$", " minutes longer");

        // Mails
        r(@"^Zur Nachverfolgung markiert \((\d+)\):$", "Flagged for follow-up ($1):");
        r(@"^Zurückgestellt \((\d+)\):$", "Snoozed ($1):");
        r(@"^(• .*) – kommt (.+?) wieder$", "$1 – back $2");
        r(@"\(ohne Betreff\)", "(no subject)");
        r(@"^Von " + Q + @" finde ich keine Mail\.", "I can't find any mail from “$1”.");
        r(@"^((?:Thanks! )?)Mails von (.+?) \((\d+), neueste zuerst\):$", "${1}Mail from $2 ($3, newest first):");
        r(@"^((?:Thanks! )?)Heute kam eine Mail(?:, (\d+) davon ungelesen)?:$", "${1}One mail came in today:");
        f(@"^((?:Thanks! )?)Heute kamen (\d+) Mails(?:, (\d+) davon ungelesen)?:$", m => $"{m.Groups[1].Value}{m.Groups[2].Value} mails came in today{(m.Groups[3].Success ? $", {m.Groups[3].Value} unread" : "")}:");
        f(@"^((?:Thanks! )?)Ungelesen im Posteingang: (\d+)(?:, die neuesten (\d+))?:$", m => $"{m.Groups[1].Value}Unread in the inbox: {m.Groups[2].Value}{(m.Groups[3].Success ? $", the latest {m.Groups[3].Value}" : "")}:");

        // Tagebuch, Wochenvorhaben, Überblick
        r(@"^Danke – ich habe es zum heutigen Eintrag in " + Q + @" geschrieben\. 📔", "Thanks – I've added it to today's entry in “$1”. 📔");
        r(@"^Danke – steht in deinem Tagebuch " + Q + @"\. 📔", "Thanks – it's in your journal “$1”. 📔");
        r(@"\[Eintrag öffnen\]", "[Open entry]");
        r(@"^Wie war dein Tag\?", "How was your day?");
        r(@" Heute stand an: (.+?)\. (?=Tell me|Erzähl)", " On today's schedule: $1. ");
        f(@"^📔 Heute (vor .+?)(: | gab es einen Tagebucheintrag – schau mal rein\.)", m => $"📔 {AgoEn(m.Groups[1].Value)} today{(m.Groups[2].Value == ": " ? ": " : " you wrote a journal entry – take a look.")}");
        r(@"^(?:Gut, d|D)ein Vorhaben für diese Woche: " + Q + @"\.", "Your goal for this week: “$1”.");
        r(@"^🌤 Wetter in (.+?): ", "🌤 Weather in $1: ");
        r(@"^🌤 Wetter: ", "🌤 Weather: ");
        r(@"^📰 Schlagzeilen:$", "📰 Headlines:");
    }

    /// <summary>„1,5“ → „1.5“.</summary>
    private static string Dot(string number) => number.Replace(',', '.');

    /// <summary>„vor einem Jahr“, „vor 3 Jahren“ → „One year ago“, „3 years ago“.</summary>
    private static string AgoEn(string de) => Regex.Match(de, @"\d+") is { Success: true } n ? n.Value + " years ago" : "One year ago";
}
