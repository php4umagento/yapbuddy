import type { deviceProfiles } from "../db/schema.js";
import { pickSpeak } from "../voice/speakLang.js";

type History = (typeof deviceProfiles.$inferSelect)["history"];
type Phrases = {
  request: RegExp;
  all: RegExp;
  last: RegExp;
  topic: RegExp;
  confirm: RegExp;
  question: { all: string; last: string; topic: string };
  instruction: string;
  cancelled: string;
  empty: string;
  done: string;
};

const phrases: Record<"en" | "pl" | "fr" | "es" | "hi", Phrases> = {
  en: {
    request: /^(?:(?:can|could|would) you )?(?:please )?(?:forget|delete|erase)(?: (.*))?$/,
    all: /^(?:everything(?: (?:you (?:know|remember) )?about me)?|all(?: my| our)? (?:memories|chats|conversations)|my entire history)$/,
    last: /^(?:(?:the|our|my) )?last (?:conversation|exchange|chat|turn|message)$|^what i just said$/,
    topic: /^(?:everything about |about |that )?(?:my )?(.+)$/,
    confirm: /^(?:confirm deletion|yes delete (?:it|them))$/,
    question: {
      all: "Permanently delete all saved conversations on this device?",
      last: "Permanently delete your last message and my reply?",
      topic: "Permanently delete every saved exchange on this device that contains those words?",
    },
    instruction: "Say confirm deletion within one minute, or say cancel.",
    cancelled: "Nothing deleted. You can tell me what to forget again.",
    empty: "I couldn't find a matching exchange on this device. Nothing was deleted.",
    done: "Deleted the requested conversations from this device's memory.",
  },
  pl: {
    request: /^(?:proszę )?(?:zapomnij|usuń|wymaż)(?: (.*))?$/,
    all: /^(?:wszystko|wszystko o mnie|wszystkie (?:rozmowy|wspomnienia)|całą historię)$/,
    last: /^(?:(?:naszą|moją) )?ostatnią (?:rozmowę|wiadomość|wymianę)$/,
    topic: /^(?:wszystko o |o |że )?(.+)$/,
    confirm: /^(?:potwierdzam usunięcie|tak usuń)$/,
    question: {
      all: "Czy trwale usunąć wszystkie rozmowy zapisane na tym urządzeniu?",
      last: "Czy trwale usunąć twoją ostatnią wiadomość i moją odpowiedź?",
      topic: "Czy trwale usunąć z tego urządzenia wszystkie wypowiedzi z tymi słowami wraz z odpowiedziami?",
    },
    instruction: "W ciągu minuty powiedz potwierdzam usunięcie lub anuluj.",
    cancelled: "Nic nie usunięto. Możesz spróbować ponownie.",
    empty: "Nie ma takiej rozmowy na tym urządzeniu. Nic nie usunięto.",
    done: "Usunięto wskazane rozmowy z pamięci tego urządzenia.",
  },
  fr: {
    request: /^(?:oublie|efface|supprime)(?: (.*))?$/,
    all: /^(?:tout|tout sur moi|toutes (?:les|nos|mes) conversations)$/,
    last: /^(?:(?:la|notre|ma) dernière conversation|(?:le|mon) dernier message)$/,
    topic: /^(?:tout sur |que )?(.+)$/,
    confirm: /^je confirme la suppression$/,
    question: {
      all: "Supprimer définitivement toutes les conversations de cet appareil ?",
      last: "Supprimer définitivement ton dernier message et ma réponse ?",
      topic: "Supprimer définitivement de cet appareil tous les échanges contenant ces mots ?",
    },
    instruction: "Dans la minute, dis je confirme la suppression ou annule.",
    cancelled: "Rien de supprimé. Tu peux réessayer.",
    empty: "Aucun échange correspondant sur cet appareil. Rien de supprimé.",
    done: "Les échanges demandés ont été supprimés de la mémoire de cet appareil.",
  },
  es: {
    request: /^(?:olvida|borra|elimina)(?: (.*))?$/,
    all: /^(?:todo|todo sobre mí|todas (?:las|nuestras|mis) conversaciones)$/,
    last: /^(?:(?:la|nuestra|mi) última conversación|(?:el|mi) último mensaje)$/,
    topic: /^(?:todo sobre |que )?(.+)$/,
    confirm: /^confirmo la eliminación$/,
    question: {
      all: "¿Eliminar para siempre todas las conversaciones de este dispositivo?",
      last: "¿Eliminar para siempre tu último mensaje y mi respuesta?",
      topic: "¿Eliminar para siempre de este dispositivo todos los intercambios que contienen esas palabras?",
    },
    instruction: "En un minuto, di confirmo la eliminación o cancela.",
    cancelled: "No se borró nada. Puedes intentarlo otra vez.",
    empty: "No encontré esas palabras en este dispositivo. No se borró nada.",
    done: "Borré los intercambios solicitados de la memoria de este dispositivo.",
  },
  hi: {
    request: /^(.*) (?:भूल जाओ|मिटा दो|हटा दो)$/,
    all: /^(?:सब|सब कुछ|सारी बातें|सारी बातचीत)$/,
    last: /^(?:हमारी |मेरी )?(?:पिछली|आखिरी|आख़िरी) (?:बातचीत|बात)$/,
    topic: /^(.+?)(?: के बारे में)?$/,
    confirm: /^मिटाने की पुष्टि करता हूँ$|^मिटाने की पुष्टि करती हूँ$|^हाँ मिटा दो$/,
    question: {
      all: "क्या इस डिवाइस की सारी बातचीत हमेशा के लिए मिटा दूँ?",
      last: "क्या आपका पिछला संदेश और मेरा जवाब हमेशा के लिए मिटा दूँ?",
      topic: "क्या इस डिवाइस से इन शब्दों वाली सभी बातचीत हमेशा के लिए मिटा दूँ?",
    },
    instruction: "एक मिनट में कहें हाँ मिटा दो या रद्द करो।",
    cancelled: "कुछ नहीं मिटाया। फिर से कोशिश कर सकते हैं।",
    empty: "इस डिवाइस पर ऐसी बातचीत नहीं मिली। कुछ नहीं मिटाया।",
    done: "चुनी हुई बातचीत इस डिवाइस की मेमोरी से मिटा दी है।",
  },
};

function words(value: string) {
  return value.normalize().toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

export function forgetLanguage(lang: string) {
  return pickSpeak<Phrases>(lang, phrases);
}

// The confirmation must begin after the prompt was sent. A queued recording
// from before the prompt or a late response must never authorize erasure.
export function inConfirmationWindow(readyAt: number, holdAt: number | undefined, now: number) {
  return holdAt !== undefined && holdAt > readyAt && holdAt <= now && now - readyAt <= 60_000;
}

export function confirmsForget(lang: string, transcript: string) {
  return !/[?？]/.test(transcript) && forgetLanguage(lang).confirm.test(words(transcript));
}

export function planForget(lang: string, transcript: string, history: History) {
  const copy = forgetLanguage(lang);
  const normalized = words(transcript).replace(/^(?:hey )?(?:buddy|yapbuddy) /, "");
  const request = copy.request.exec(normalized);
  if (!request) return null;
  const target = request[1] ?? "";
  const scope = copy.all.test(target) ? "all" : copy.last.test(target) ? "last" : "topic";
  const topic = copy.topic.exec(target)?.[1];
  // Remove complete user/assistant pairs, even when only the reply matches.
  const removeIndices: number[] = [];
  for (let i = 0; i < history.length; i += 2) {
    const pair = history.slice(i, i + 2);
    const remove = scope === "all" || (scope === "last" ? i + 2 >= history.length :
      topic && pair.some(m => (" " + words(m.content) + " ").includes(" " + topic + " ")));
    if (remove) removeIndices.push(i, i + 1);
  }
  if (!removeIndices.length) return { prompt: copy.empty };
  return { prompt: copy.question[scope] + " " + copy.instruction, removeIndices };
}
