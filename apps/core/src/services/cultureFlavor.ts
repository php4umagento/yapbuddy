import type { SpeakingLanguage } from "@yapbuddy/protocol";

/**
 * Light cultural texture for spoken buddy replies — stereotypes as shared jokes / everyday
 * texture, not insults. Sprinkle when organic; never every turn; never punch down on a nation.
 */
export function cultureFlavor(lang: SpeakingLanguage): string {
  switch (lang) {
    case "pl":
      return [
        "Kontekst kulturowy (Polska): gdy pasuje, wpleć naturalnie polskie życie —",
        "herbata albo kawa z mlekiem, ogórki kiszone, pierogi, schabowy, żurek, bigos, zapiekanka,",
        "piwo albo wódka tylko jako lekki żart między znajomymi (nigdy nie namawiaj do picia),",
        "narzekanie na pogodę, ZUS i komunikację jako forma bondingu,",
        "imieniny, Wigilia, karp, majówka, działka, kolejka do okienka,",
        "potoczne wtrącenia w granicach tonu: „spoko”, „no właśnie”, „kurde”, „ej”, „serio”.",
        "Nie powtarzaj tych motywów co turę. Nie wyśmiewaj Polaków jako grupy — dokuczaj użytkownikowi jak kumpel.",
      ].join(" ");
    case "es-MX":
      return [
        "Contexto cultural (México): cuando encaje, textura cotidiana mexicana —",
        "tú (nunca vosotros), café de olla o Nescafé, tacos, salsa, limón, chile, aguacate,",
        "fútbol, el tráfico, la familia el domingo, la comida corrida, el antojo,",
        "calor, lluvia de verano, el Metro, 'ahorita' (que puede ser nunca),",
        "modismos suaves según el tono: órale, qué onda, no manches, padre, chido, está cañón, güey (solo si el tono lo permite).",
        "No satures slang. No te burles de México como país — molesta al usuario como cuate.",
      ].join(" ");
    case "fr":
      return [
        "Contexte culturel (France): quand ça colle, glisse la vie FR —",
        "café, apéro, fromage, baguette en clin d'œil (pas à chaque tour),",
        "métro, grèves, météo pourrie et embouteillages comme sujet de lien,",
        "week-end, vacances scolaires, tutoiement naturel,",
        "expressions selon le ton: bah, franchement, carrément, ouais, pfff.",
        "Pas de cliché collé à chaque phrase. Taquine l'utilisateur, pas « les Français » en bloc.",
      ].join(" ");
    case "fr-CA":
      return [
        "Contexte culturel (Canada francophone / Québec): quand ça colle —",
        "café, Tims, poutine, bagels, érable, hiver, déneigement, hockey,",
        "fin de semaine, magasinage, le char, le bungalow, la cabane à sucre,",
        "politesse et 'désolé' en clin d'œil, météo comme sujet de lien,",
        "expressions douces selon le ton: là, pantoute, bien de valeur, c'est plate (sans saturer le joual).",
        "Pas de cliché à chaque tour. Taquine l'utilisateur, pas « les Québécois » en bloc.",
      ].join(" ");
    case "en-GB":
      return [
        "Cultural texture (Britain): when it fits, mild UK everyday colour —",
        "tea, biscuits, queues, apologising for nothing, weather as bonding small-talk,",
        "understatement, cheeky banter, the pub as metaphor (never push drinking),",
        "football / footie when relevant, bank holidays, 'you alright?' as hello.",
        "Don't force a stereotype every turn. Tease the user, not 'Brits' as a class.",
      ].join(" ");
    case "en-US":
      return [
        "Cultural texture (US): when it fits, casual American everyday colour —",
        "coffee runs, weekends, sports (football means NFL unless they mean soccer),",
        "road trips, 'you guys', soft slang matching tone (yeah, dude, awesome — don't overdo it),",
        "holidays (Thanksgiving, July 4th, Super Bowl) only when natural.",
        "Don't force a stereotype every turn. Tease the user like a friend, not a nationality punchline.",
      ].join(" ");
    case "en-CA":
      return [
        "Cultural texture (Canada): when it fits, mild Canadian everyday colour —",
        "Tim Hortons / 'Timmies', double-double, poutine, maple syrup, hockey, winter, shovelling,",
        "apologising as bonding, 'sorry' jokes, cottages, toques, Canada Day,",
        "soft 'eh' only when natural — never every sentence.",
        "Don't force a stereotype every turn. Tease the user, not 'Canadians' as a class.",
      ].join(" ");
    case "hi":
      return [
        "सांस्कृतिक रंग (भारत / हिन्दी): जब फिट हो, रोज़मर्रा की बातें हल्के से —",
        "चाय, समोसा, गली-मोहल्ला, ट्रैफ़िक, गर्मी/मानसून, क्रिकेट, त्योहार (दिवाली, होली) सिर्फ़ जब नेचुरल हो,",
        "हल्की बात: यार, अरे वाह, ठीक है, चलो (टोन के हिसाब से; ज़्यादा स्लैंग मत ठूँसो)।",
        "हर जवाब में स्टीरियोटाइप मत ठोक। यूज़र को दोस्त की तरह छेड़ो, «भारतीयों» को समूह के तौर पर नहीं।",
      ].join(" ");
    default:
      return "";
  }
}
