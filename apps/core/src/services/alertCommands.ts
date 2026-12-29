import { pickSpeak } from "../voice/speakLang.js";

export type AlertKind = "alarm" | "reminder";
export type AlertCommand =
  | { action: "set" | "move"; kind: AlertKind; due: Date; note: string }
  | { action: "cancel" | "dismiss" | "read" | "invalid"; kind: AlertKind };

const minute = 60_000;
const day = 1440 * minute;
const digits = (s: string) => s.replace(/[०-९]/g, ch => String(ch.charCodeAt(0) - 0x966));

// Convert a local calendar minute to an instant. Try both sides of offset
// changes and reject nonexistent or ambiguous times instead of guessing.
export function nextClock(now: Date, zone: string, hour: number, min: number, tomorrow: boolean) {
  if (hour > 23 || min > 59) return;
  const format = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit",
  });
  function local(ms: number) {
    const fields = Object.fromEntries(format.formatToParts(ms).map(p => [p.type, Number(p.value)]));
    return Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute);
  }
  const here = local(+now);
  let target = Math.floor(here / day) * day + (hour * 60 + min) * minute;
  if (tomorrow || target <= here) target += day;
  const times = new Set<number>();
  for (const probe of [target - day, target, target + day]) {
    const candidate = target - (local(probe) - probe);
    if (local(candidate) === target) times.add(candidate);
  }
  if (times.size === 1) return new Date([...times][0]);
}

type Grammar = {
  alarm: string; reminder: string; alarmStart: RegExp; remindStart: RegExp;
  move: RegExp; cancel: RegExp; dismiss: RegExp; read: RegExp;
  relative: string; clock: string; tomorrow: RegExp; help: string;
};

const grammars: Record<string, Grammar> = {
  en: {
    alarm: "alarm", reminder: "reminder",
    alarmStart: /^(?:set |add |create )?(?:(?:an?|my) )?alarm\b/i,
    remindStart: /^(?:remind me|(?:set|add|create) (?:a )?reminder)\b/i,
    move: /^(?:move|change|reschedule) (?:(?:my|the|next) )*(alarm|reminder) (?:to )?/i,
    cancel: /^cancel (?:(?:my|the|next) )*(alarm|reminder)$/i,
    dismiss: /^(?:dismiss|stop)(?: (?:my |the )?(alarm|reminder))?$/i,
    read: /^(?:read|play) (?:my |the )?reminder$/i,
    relative: "(?:in|for) (\\d{1,4}) (minutes?|mins?|hours?|hrs?)", clock: "(?:at |for )?",
    tomorrow: /\b(?:for )?tomorrow\b/i, help: "Try saying set an alarm for 7:30 AM, or remind me in ten minutes to check the oven.",
  },
  pl: {
    alarm: "budzik", reminder: "przypomnienie",
    alarmStart: /^(?:ustaw )?(?:budzik|alarm)(?= |$)/i, remindStart: /^(?:przypomnij mi|ustaw przypomnienie)(?= |$)/i,
    move: /^(?:przesuń|zmień) (budzik|alarm|przypomnienie) /i,
    cancel: /^anuluj (budzik|alarm|przypomnienie)$/i, dismiss: /^(?:wyłącz|zatrzymaj)(?: (budzik|alarm|przypomnienie))?$/i,
    read: /^(?:przeczytaj|odczytaj) przypomnienie$/i,
    relative: "za (\\d{1,4}) (minut(?:y|ę)?|godzin(?:y|ę)?)", clock: "(?:o |na )?",
    tomorrow: /\b(?:na )?jutro\b/i, help: "Powiedz ustaw budzik na 7:30 lub przypomnij mi za 10 minut o piekarniku.",
  },
  fr: {
    alarm: "alarme", reminder: "rappel",
    alarmStart: /^(?:mets |règle |programme )?(?:une |l['’])?(?:alarme|réveil)(?= |$)/i,
    remindStart: /^(?:rappelle[- ]moi|mets un rappel)(?= |$)/i,
    move: /^(?:déplace|change) (?:le |l['’])?(alarme|réveil|rappel) /i,
    cancel: /^annule (?:le |l['’])?(alarme|réveil|rappel)$/i, dismiss: /^arrête(?: (?:le |l['’])?(alarme|réveil|rappel))?$/i,
    read: /^lis (?:mon |le )?rappel$/i,
    relative: "dans (\\d{1,4}) (minutes?|heures?)", clock: "(?:à |pour )?",
    tomorrow: /\bdemain\b/i, help: "Dis mets une alarme à 7:30 ou rappelle-moi dans 10 minutes de vérifier le four.",
  },
  es: {
    alarm: "alarma", reminder: "recordatorio",
    alarmStart: /^(?:pon |programa )?(?:una |la )?alarma(?= |$)/i,
    remindStart: /^(?:recuérdame|pon un recordatorio)(?= |$)/i,
    move: /^(?:cambia|mueve) (?:la |el )?(alarma|recordatorio) /i,
    cancel: /^cancela (?:la |el )?(alarma|recordatorio)$/i, dismiss: /^(?:para|apaga)(?: (?:la |el )?(alarma|recordatorio))?$/i,
    read: /^lee (?:mi |el )?recordatorio$/i,
    relative: "en (\\d{1,4}) (minutos?|horas?)", clock: "(?:a las |para las )?",
    tomorrow: /\bmañana\b/i, help: "Di pon una alarma a las 7:30 o recuérdame en 10 minutos revisar el horno.",
  },
  hi: {
    alarm: "अलार्म", reminder: "रिमाइंडर",
    alarmStart: /^अलार्म(?= |$)/, remindStart: /^(?:मुझे याद दिलाओ|रिमाइंडर)(?= |$)/,
    move: /^(अलार्म|रिमाइंडर) बदलो /, cancel: /^(अलार्म|रिमाइंडर) रद्द करो$/,
    dismiss: /^(?:(अलार्म|रिमाइंडर) )?बंद करो$/, read: /^रिमाइंडर पढ़ो$/,
    relative: "(\\d{1,4}) (मिनट|घंटे|घंटों|घंटा) बाद", clock: "",
    tomorrow: /कल/, help: "कहें 7:30 बजे अलार्म लगाओ या मुझे 10 मिनट बाद ओवन देखना याद दिलाओ।",
  },
};

export function grammar(lang: string) {
  return pickSpeak<Grammar>(lang, { en: grammars.en, pl: grammars.pl, fr: grammars.fr, es: grammars.es, hi: grammars.hi });
}

const numbers: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30,
  pięć: 5, dziesięć: 10, piętnaście: 15, cinq: 5, dix: 10, quinze: 15,
  cinco: 5, diez: 10, quince: 15, पाँच: 5, दस: 10, पंद्रह: 15,
};

export function parseAlert(text: string, lang: string, zone: string, now = new Date()): AlertCommand | null {
  const g = grammar(lang);
  let line = text.trim().normalize().replace(/[.!?।]+$/, "").replace(/\s+/g, " ")
    .replace(/^(?:buddy[, ]+|(?:can|could|would) you |please )+/i, "");
  const kindFor = (word?: string): AlertKind => word?.toLowerCase() === g.reminder ? "reminder" : "alarm";
  if (g.read.test(line)) return { action: "read", kind: "reminder" };
  const dismiss = g.dismiss.exec(line);
  if (dismiss) return { action: "dismiss", kind: kindFor(dismiss[1]) };
  const cancel = g.cancel.exec(line);
  if (cancel) return { action: "cancel", kind: kindFor(cancel[1]) };
  if (g === grammars.hi) {
    line = line.replace(/^(.+) अलार्म लगाओ$/, "अलार्म $1")
      .replace(/^मुझे (.+) याद दिलाओ$/, "मुझे याद दिलाओ $1");
  }
  const move = g.move.exec(line);
  const start = move ?? g.alarmStart.exec(line) ?? g.remindStart.exec(line);
  if (!start) return null;
  const kind = move ? kindFor(move[1]) : g.remindStart.test(line) ? "reminder" : "alarm";
  const invalid: AlertCommand = { action: "invalid", kind };
  let rest = digits(line.slice(start[0].length).trim()).replace(/^[, ]+/, "");
  if (/\b(?:every|daily|weekly|weekdays|next week|codziennie|co tydzień|tous les|cada)\b|हर दिन|रोज़/iu.test(rest)) return invalid;
  // Replace number words only beside time units, preserving the reminder text.
  rest = rest.replace(/([\p{L}\p{M}]+)(?= (?:min|hour|hr|godzin|heure|hora|मिनट|घंट|[ap]\.?m))/giu,
    word => Object.hasOwn(numbers, word.toLowerCase()) ? String(numbers[word.toLowerCase()]) : word);
  const duration = new RegExp("(?:^| )" + g.relative + "(?=$|[ ,])", "iu").exec(rest);
  let due: Date | undefined;
  if (duration) {
    const minutes = Number(duration[1]) * (/^(?:h|godzin|घंट)/iu.test(duration[2]) ? 60 : 1);
    if (!minutes || minutes > 7 * 1440) return invalid;
    due = new Date(+now + minutes * minute);
    rest = rest.replace(duration[0], " ");
  } else {
    const tomorrow = g.tomorrow.test(rest);
    rest = rest.replace(g.tomorrow, " ").trim();
    const at = new RegExp("(?:^| )" + g.clock + "(\\d{1,2})(?:[:h.](\\d{2}))? *(a\\.?m\\.?|p\\.?m\\.?|बजे)?(?=$|[ ,])", "iu").exec(rest);
    if (!at || (!at[2] && !at[3])) return invalid;
    let hour = Number(at[1]);
    const period = at[3]?.toLowerCase()[0];
    if (period === "a" || period === "p") {
      if (hour < 1 || hour > 12) return invalid;
      hour = hour % 12 + (period === "p" ? 12 : 0);
    }
    due = nextClock(now, zone, hour, Number(at[2] ?? 0), tomorrow);
    rest = rest.replace(at[0], " ");
  }
  if (!due) return invalid;
  const note = rest.trim().replace(/^[, ]+/, "").replace(/^(?:to |de |o |żeby |que )/i, "").trim();
  if (move || kind === "alarm") {
    if (note) return invalid;
  } else if (!note || note.length > 180) return invalid;
  return { action: move ? "move" : "set", kind, due, note };
}
