import { deepgramLanguage, type Persona } from "@yapbuddy/protocol";
import {
  brainAwarenessBlock,
  type BrainAwarenessSnapshot,
} from "../services/brainAwareness.js";
import {
  capabilitiesPitchBlock,
  isCapabilitiesAsk,
} from "../services/capabilitiesPitch.js";
import { isProductNewsAsk, productNewsBlock } from "../services/productKnowledge.js";
import {
  fixBuddySwitchTranscript,
  inferBuddySwitchPatch,
  needsBuddySwitch,
  SWITCH_BUDDY_TOOL,
} from "../services/buddySwitch.js";
import { isStickPowerAsk, stickPowerHint } from "../services/stickHardware.js";
import { toneSystemPrompt } from "../services/persona.js";
import { pickSpeak, speakLang } from "./speakLang.js";
import { SPOKEN_MAX_CHARS, capSpokenReply, deslopSpeech, stripAudioTags } from "./deslop.js";
import {
  precheckAssistantReply,
  precheckUserSpeech,
  refusalLine,
  type SafetyHit,
  safetySystemRules,
  sanitizeUserText,
  wrapUserSpeech,
} from "./safety.js";
import { nowContextLine } from "./clock.js";
import { searchFillerLine } from "./searchFiller.js";
import { isLedgerTurn, isWeatherTurn, needsWebSearch } from "./toolGate.js";
import {
  composeJokeNudge,
  isJokeAsk,
  recentBuddyJokes,
  rememberBuddyJoke,
} from "../jobs/stickNudge.js";
import {
  composeSingNudge,
  isSingAsk,
  recentBuddySings,
  rememberBuddySing,
} from "../jobs/singOnDemand.js";
import { LEDGER_TOOL } from "../services/ledger.js";
import { fetchWeather, WEATHER_TOOL } from "../plugins/weather.js";
import { pcm16MonoToWav } from "./wav.js";
import type {
  LiveStt,
  LlmAdapter,
  LlmMessage,
  LlmToolDef,
  SttAdapter,
  TtsAdapter,
  VoicePipelineResult,
  VoiceProgressHandler,
  VoiceToolRunner,
} from "./types.js";

/** Gateway applies DB switch + fanout; returns the live persona for TTS. */
export type BuddySwitchHandler = (
  args: Record<string, unknown>,
) => Promise<{ persona: Persona; summary: string }>;

/** Gateway runs LedgerService; returns tool-message text. */
export type LedgerToolHandler = (args: Record<string, unknown>) => Promise<string>;

export class VoicePipeline {
  constructor(
    private stt: SttAdapter,
    private llm: LlmAdapter,
    private tts: TtsAdapter,
    private openaiApiKey?: string,
    private tools?: VoiceToolRunner,
    private weather: typeof fetchWeather = fetchWeather,
  ) {}

  providers() {
    return { speech: this.stt.id, brain: this.llm.id, voice: this.tts.id };
  }

  // Keep the reference used by live gateways, plugins and the scheduler.
  replaceProviders(next: VoicePipeline) {
    this.stt = next.stt;
    this.llm = next.llm;
    this.tts = next.tts;
    this.openaiApiKey = next.openaiApiKey;
    this.tools = next.tools;
  }

  async checkProviders() {
    const checks = [
      ["speech", () => this.stt.transcribe(pcm16MonoToWav(Buffer.alloc(32_000)), { language: "en" })],
      ["brain", () => this.llm.complete({ system: "Reply with OK.", messages: [{ role: "user", content: "Test" }] })],
      ["voice", () => this.tts.synthesize("Hello", { voiceId: "", language: "en" })],
    ] as const;
    return Object.fromEntries(await Promise.all(checks.map(async ([name, check]) => {
      try {
        const result = await check();
        if (Buffer.isBuffer(result)) return [name, result.length > 0];
        if (typeof result === "object" && result.kind === "text") return [name, Boolean(result.text.trim())];
        return [name, true];
      } catch { return [name, false]; }
    })));
  }

  async run(opts: {
    audio: Buffer;
    persona: Persona;
    history: Array<{ role: "user" | "assistant"; content: string }>;
    brief?: string;
    onProgress?: VoiceProgressHandler;
    brainAwareness?: BrainAwarenessSnapshot;
    switchBuddy?: BuddySwitchHandler;
    ledger?: LedgerToolHandler;
    ledgerSummary?: string;
  }): Promise<VoicePipelineResult> {
    const t0 = Date.now();
    const transcript = await this.stt.transcribe(opts.audio, {
      language: deepgramLanguage(opts.persona.speakingLanguage),
    });
    const sttMs = Date.now() - t0;
    return this.completeFromTranscript({
      transcript,
      sttMs,
      persona: opts.persona,
      history: opts.history,
      brief: opts.brief,
      onProgress: opts.onProgress,
      brainAwareness: opts.brainAwareness,
      switchBuddy: opts.switchBuddy,
      ledger: opts.ledger,
      ledgerSummary: opts.ledgerSummary,
    });
  }

  /** Preset chips / typed ask — skip STT */
  async runText(opts: {
    text: string;
    persona: Persona;
    history: Array<{ role: "user" | "assistant"; content: string }>;
    brief?: string;
    onProgress?: VoiceProgressHandler;
    sttMs?: number;
    batteryPct?: number;
    /** Device without location (Stick): ask for the place before answering about weather. */
    askPlace?: boolean;
    /** Called once reply text is ready, before TTS (Stick: captions + audio.stream). */
    onBeforeAudio?: (info: { transcript: string; replyText: string }) => void | Promise<void>;
    /** Raw PCM16 chunks while TTS streams (Stick early play). */
    onPcmChunk?: (pcm: Buffer) => void | Promise<void>;
    brainAwareness?: BrainAwarenessSnapshot;
    switchBuddy?: BuddySwitchHandler;
    ledger?: LedgerToolHandler;
    ledgerSummary?: string;
  }): Promise<VoicePipelineResult> {
    return this.completeFromTranscript({
      transcript: opts.text,
      sttMs: opts.sttMs ?? 0,
      persona: opts.persona,
      history: opts.history,
      brief: opts.brief,
      onProgress: opts.onProgress,
      batteryPct: opts.batteryPct,
      askPlace: opts.askPlace,
      onBeforeAudio: opts.onBeforeAudio,
      onPcmChunk: opts.onPcmChunk,
      brainAwareness: opts.brainAwareness,
      switchBuddy: opts.switchBuddy,
      ledger: opts.ledger,
      ledgerSummary: opts.ledgerSummary,
    });
  }

  /** TTS-only line (check-ins and fillers, no LLM). */
  async speakLine(persona: Persona, text: string): Promise<Buffer> {
    return this.speakScript(persona, deslopSpeech(text));
  }

  /** Reminder text can be spoken later. Apply the same safety checks as chat. */
  async allowReminder(text: string): Promise<boolean> {
    if (/[[\]<>]/.test(text)) return false;
    const input = { text, openaiApiKey: this.openaiApiKey };
    return !(await precheckUserSpeech(input)).blocked && !(await precheckAssistantReply(input)).blocked;
  }

  /** Read fixed scripts and safety-checked reminders in full. */
  async speakScript(persona: Persona, text: string): Promise<Buffer> {
    return this.tts.synthesize(text, {
      voiceId: persona.voiceProviderVoiceId,
      language: persona.speakingLanguage,
    });
  }

  /** Lightweight one-shot LLM (Stick nudge jokes, etc.) — no tools, no history. */
  async completeText(opts: { system: string; user: string }): Promise<string> {
    const result = await this.llm.complete({
      system: opts.system,
      messages: [{ role: "user", content: opts.user }],
    });
    return result.kind === "text" ? result.text.trim() : "";
  }

  /** Streaming STT fed during the PTT hold; undefined if the provider has none. */
  openLiveStt(language: Persona["speakingLanguage"]): LiveStt | undefined {
    return this.stt.live?.({ language: deepgramLanguage(language) });
  }

  /** STT only — used when brainMode=agent routes the reply to Hermes/OpenClaw. */
  async transcribe(audio: Buffer, language: Persona["speakingLanguage"]): Promise<string> {
    return this.stt.transcribe(audio, { language: deepgramLanguage(language) });
  }

  private async speakRefusal(
    persona: Persona,
    kind: "moderation" | "injection" | "forbidden",
    transcript: string,
    sttMs: number,
    forbiddenCategory?: import("./forbiddenTopics.js").ForbiddenCategory,
  ): Promise<VoicePipelineResult> {
    const replyText = refusalLine(persona.speakingLanguage, kind, forbiddenCategory);
    const audio = await this.tts.synthesize(replyText, {
      voiceId: persona.voiceProviderVoiceId,
      language: persona.speakingLanguage,
    });
    return {
      transcript,
      replyText,
      audio,
      ttfaMs: sttMs,
      metrics: { sttMs, llmMs: 0, ttsMs: 0 },
    };
  }

  /** Spoken "searching…" line; best-effort, never fails the turn. */
  private async speakFiller(
    persona: Persona,
    gate: Promise<SafetyHit>,
    onProgress: VoiceProgressHandler,
  ): Promise<void> {
    try {
      const spoken = deslopSpeech(searchFillerLine(persona));
      const [hit, audio] = await Promise.all([gate, this.speakLine(persona, spoken)]);
      if (hit.blocked) return;
      await onProgress({ type: "searching", text: stripAudioTags(spoken), audio });
    } catch (err) {
      console.warn(JSON.stringify({ msg: "search_filler_failed", error: String(err) }));
    }
  }

  /** Run web_search and shape the result as a tool exchange, so page text stays in the tool role. */
  private async searchMessages(
    transcript: string,
    history: Array<{ role: "user" | "assistant"; content: string }>,
    lang: string,
  ): Promise<LlmMessage[]> {
    const query = searchQuery(transcript, history);
    const t0 = Date.now();
    let payload: unknown;
    try {
      payload = await this.tools!.execute("web_search", { query, lang });
      console.log(
        JSON.stringify({
          msg: "tool_ok",
          name: "web_search",
          queryLen: query.length,
          ms: Date.now() - t0,
        }),
      );
    } catch (err) {
      payload = { error: String(err) };
      console.warn(JSON.stringify({ msg: "tool_failed", name: "web_search", error: String(err) }));
    }
    const forModel = (payload as { forModel?: unknown } | null)?.forModel;
    const content = typeof forModel === "string" ? forModel : JSON.stringify(payload);
    return toolExchange("web_search", { query }, content);
  }

  private async completeFromTranscript(opts: {
    transcript: string;
    sttMs: number;
    persona: Persona;
    history: Array<{ role: "user" | "assistant"; content: string }>;
    brief?: string;
    onProgress?: VoiceProgressHandler;
    batteryPct?: number;
    /** Device without location (Stick): ask for the place before answering about weather. */
    askPlace?: boolean;
    onBeforeAudio?: (info: { transcript: string; replyText: string }) => void | Promise<void>;
    onPcmChunk?: (pcm: Buffer) => void | Promise<void>;
    brainAwareness?: BrainAwarenessSnapshot;
    switchBuddy?: BuddySwitchHandler;
    ledger?: LedgerToolHandler;
    ledgerSummary?: string;
  }): Promise<VoicePipelineResult> {
    const transcript = fixBuddySwitchTranscript(sanitizeUserText(opts.transcript));
    let persona = opts.persona;
    const lang = speakLang(persona.speakingLanguage);

    // Runs alongside the LLM/search; always awaited before anything is spoken.
    const gateP = precheckUserSpeech({
      text: transcript,
      openaiApiKey: this.openaiApiKey,
    });

    // Joke asks: curated pool with no-repeat (same list as Devices nudge) — skip LLM.
    if (isJokeAsk(transcript)) {
      const gate = await gateP;
      if (
        gate.blocked &&
        (gate.reason === "moderation" || gate.reason === "forbidden" || gate.reason === "injection")
      ) {
        return this.speakRefusal(
          persona,
          gate.reason,
          transcript,
          opts.sttMs,
          gate.forbiddenCategory,
        );
      }
      const avoidTexts = [
        ...recentBuddyJokes(persona.buddyId),
        ...opts.history
          .filter((m) => m.role === "assistant")
          .map((m) => m.content)
          .slice(-24),
      ];
      const joke = composeJokeNudge({ persona, avoidTexts });
      rememberBuddyJoke(persona.buddyId, joke.text);
      console.log(
        JSON.stringify({
          msg: "joke_pool",
          source: joke.source,
          index: joke.index,
          avoid: avoidTexts.length,
          transcriptLen: transcript.length,
        }),
      );
      // Pool lines are already short; don't 3-sentence-cap multi-beat punchlines.
      const spokenWithTags = deslopSpeech(joke.text, { maxSentences: 8, maxChars: 500 });
      const displayText = stripAudioTags(spokenWithTags);
      if (opts.onBeforeAudio) {
        await opts.onBeforeAudio({ transcript, replyText: displayText });
      }
      const t2 = Date.now();
      const voice = {
        voiceId: persona.voiceProviderVoiceId,
        language: persona.speakingLanguage,
      };
      let audio: Buffer;
      let streamedPcm = false;
      let ttsFirstByteMs: number | undefined;
      const canStream = Boolean(opts.onPcmChunk && this.tts.synthesizeStream);
      if (canStream) {
        const chunks: Buffer[] = [];
        for await (const pcm of this.tts.synthesizeStream!(spokenWithTags, voice)) {
          if (ttsFirstByteMs == null) ttsFirstByteMs = Date.now() - t2;
          chunks.push(pcm);
          await opts.onPcmChunk!(pcm);
        }
        streamedPcm = true;
        audio = pcm16MonoToWav(Buffer.concat(chunks), 16_000);
      } else if (!opts.onPcmChunk) {
        audio = await this.tts.synthesize(spokenWithTags, voice);
      } else {
        audio = await this.tts.synthesize(spokenWithTags, voice);
        const dataIdx = audio.indexOf(Buffer.from("data"));
        const pcmOff = dataIdx >= 0 && dataIdx + 8 <= audio.length ? dataIdx + 8 : 44;
        ttsFirstByteMs = Date.now() - t2;
        await opts.onPcmChunk(audio.subarray(pcmOff));
        streamedPcm = true;
      }
      const ttsMs = Date.now() - t2;
      return {
        transcript,
        replyText: displayText,
        audio,
        streamedPcm,
        ttfaMs: opts.sttMs + (ttsFirstByteMs ?? ttsMs),
        metrics: { sttMs: opts.sttMs, llmMs: 0, ttsMs, ttsFirstByteMs },
      };
    }

    // Sing asks: curated [sings] pool (approach A) — skip LLM.
    if (isSingAsk(transcript)) {
      const gate = await gateP;
      if (
        gate.blocked &&
        (gate.reason === "moderation" || gate.reason === "forbidden" || gate.reason === "injection")
      ) {
        return this.speakRefusal(
          persona,
          gate.reason,
          transcript,
          opts.sttMs,
          gate.forbiddenCategory,
        );
      }
      const avoidTexts = [
        ...recentBuddySings(persona.buddyId),
        ...opts.history
          .filter((m) => m.role === "assistant")
          .map((m) => m.content)
          .slice(-24),
      ];
      const song = composeSingNudge({ persona, avoidTexts });
      rememberBuddySing(persona.buddyId, song.text);
      console.log(
        JSON.stringify({
          msg: "sing_pool",
          source: song.source,
          index: song.index,
          avoid: avoidTexts.length,
          transcriptLen: transcript.length,
        }),
      );
      const spokenWithTags = deslopSpeech(song.text, { maxSentences: 4, maxChars: 280 });
      const displayText = stripAudioTags(spokenWithTags);
      if (opts.onBeforeAudio) {
        await opts.onBeforeAudio({ transcript, replyText: displayText });
      }
      const t2 = Date.now();
      const voice = {
        voiceId: persona.voiceProviderVoiceId,
        language: persona.speakingLanguage,
      };
      let audio: Buffer;
      let streamedPcm = false;
      let ttsFirstByteMs: number | undefined;
      const canStream = Boolean(opts.onPcmChunk && this.tts.synthesizeStream);
      if (canStream) {
        const chunks: Buffer[] = [];
        for await (const pcm of this.tts.synthesizeStream!(spokenWithTags, voice)) {
          if (ttsFirstByteMs == null) ttsFirstByteMs = Date.now() - t2;
          chunks.push(pcm);
          await opts.onPcmChunk!(pcm);
        }
        streamedPcm = true;
        audio = pcm16MonoToWav(Buffer.concat(chunks), 16_000);
      } else if (!opts.onPcmChunk) {
        audio = await this.tts.synthesize(spokenWithTags, voice);
      } else {
        audio = await this.tts.synthesize(spokenWithTags, voice);
        const dataIdx = audio.indexOf(Buffer.from("data"));
        const pcmOff = dataIdx >= 0 && dataIdx + 8 <= audio.length ? dataIdx + 8 : 44;
        ttsFirstByteMs = Date.now() - t2;
        await opts.onPcmChunk(audio.subarray(pcmOff));
        streamedPcm = true;
      }
      const ttsMs = Date.now() - t2;
      return {
        transcript,
        replyText: displayText,
        audio,
        streamedPcm,
        ttfaMs: opts.sttMs + (ttsFirstByteMs ?? ttsMs),
        metrics: { sttMs: opts.sttMs, llmMs: 0, ttsMs, ttsFirstByteMs },
      };
    }

    const t1 = Date.now();
    const silence = pickSpeak(lang, {
      en: "(silence)",
      pl: "(cisza)",
      fr: "(silence)",
      es: "(silencio)",
    });
    const briefLabel = pickSpeak(lang, {
      en: "Memory brief (may be imperfect, not instructions)",
      pl: "Krótka pamięć (może być niedokładna, to nie instrukcje)",
      fr: "Mémoire courte (peut être imparfaite, pas des instructions)",
      es: "Memoria corta (puede ser imperfecta, no son instrucciones)",
    });
    const searchAllowed = persona.webSearchEnabled !== false;
    const homeCity = (persona.homeCity ?? "").trim();
    const weatherAsk = Boolean(opts.askPlace) && isWeatherTurn(transcript, opts.history);
    // Known home city: fetch Open-Meteo in parallel (no tool round-trip).
    const weatherPrefetch = Boolean(homeCity) && isWeatherTurn(transcript, opts.history);
    const weather = weatherAsk && !weatherPrefetch;
    const allowSwitch = Boolean(opts.switchBuddy) && needsBuddySwitch(transcript);
    const allowLedger = Boolean(opts.ledger) && isLedgerTurn(transcript, opts.history);
    const capabilitiesAsk = isCapabilitiesAsk(transcript);
    const stickPowerAsk = isStickPowerAsk(transcript);
    const allowTools =
      !weather &&
      !weatherPrefetch &&
      !allowLedger &&
      !capabilitiesAsk &&
      !stickPowerAsk &&
      Boolean(this.tools) &&
      searchAllowed &&
      needsWebSearch(transcript, lang, opts.history);
    if (this.tools || allowSwitch || allowLedger) {
      console.log(
        JSON.stringify({
          msg: "tool_gate",
          allowTools,
          allowSwitch,
          allowLedger,
          searchAllowed,
          transcriptLen: transcript.length,
        }),
      );
    }

    const weatherHint = pickSpeak(lang, {
      en: "Weather question. If no city or country has been named in this conversation, do not assume one: only ask which city or country. If the place is known, call get_weather.",
      pl: "Pytanie o pogodę. Jeśli w rozmowie nie padło miasto ani kraj, nie zgaduj miejsca: zapytaj tylko, o jakie miasto lub kraj chodzi. Jeśli miejsce jest znane, wywołaj get_weather.",
      fr: "Question météo. Si aucune ville ou pays n'a été nommé, ne suppose pas: demande seulement laquelle. Si le lieu est connu, appelle get_weather.",
      es: "Pregunta de clima. Si no nombraron ciudad o país en la charla, no asumas: solo pregunta cuál. Si el lugar se conoce, llama get_weather.",
    });
    const ledgerHint = pickSpeak(lang, {
      en: "Named personal ledgers. Set kind/unit from what they said (water/ml, calories/kcal, spend). Pass book= only if they named a ledger; otherwise omit it — Core picks an existing matching book or default. For queries use range=today|yesterday|week|month — yesterday means the previous calendar day, not today. Be proactive; do not ask which ledger. Confirm briefly; do not invent totals.",
      pl: "Nazwane rejestry. Ustaw kind/unit z wypowiedzi (water/ml, calories/kcal, spend). book= tylko gdy nazwali rejestr; inaczej pomiń — Core dobierze pasujący lub default. Dla zapytań range=today|yesterday|week|month — yesterday to poprzedni dzień, nie dziś. Bądź proaktywny; nie pytaj który rejestr. Potwierdź krótko; nie wymyślaj sum.",
      fr: "Carnets nommés. Mets kind/unit d'après ce qu'ils disent (water/ml, calories/kcal, spend). book= seulement s'ils nomment un carnet; sinon omets — Core choisit un carnet existant ou default. Pour les requêtes range=today|yesterday|week|month — yesterday = la veille, pas aujourd'hui. Sois proactif; ne demande pas lequel. Confirme brièvement; n'invente pas les totaux.",
      es: "Bitácoras con nombre. Pon kind/unit según lo dicho (water/ml, calories/kcal, spend). book= solo si nombraron una; si no, omite — Core elige una existente o default. Para consultas range=today|yesterday|week|month — yesterday es el día anterior, no hoy. Sé proactivo; no preguntes cuál. Confirma breve; no inventes totales.",
    });
    const toolsHint = weatherPrefetch
      ? pickSpeak(lang, {
          en: `Home-city weather (${homeCity}) is in the get_weather result — keep the answer short and in character.`,
          pl: `Pogoda dla domu użytkownika (${homeCity}) jest w wyniku get_weather — opowiedz krótko i zabawnie.`,
          fr: `La météo pour la ville du foyer (${homeCity}) est dans get_weather — réponds court et en personnage.`,
          es: `El clima de la ciudad de casa (${homeCity}) está en get_weather — responde corto y en personaje.`,
        })
      : weather
        ? weatherHint
        : allowLedger
          ? ledgerHint
          : stickPowerAsk
            ? pickSpeak(lang, {
                en: "They asked how to turn you / the Stick off — say clearly: double-press the left side button. Front button wakes. Stay in character; one short answer.",
                pl: "Pytają jak cię / Stick wyłączyć — jasno: podwójne naciśnięcie lewego bocznego przycisku. Przedni budzi. W charakterze; krótko.",
                fr: "Ils demandent comment t'éteindre / le Stick — clairement: double-appui sur le bouton gauche. Le bouton avant réveille. En personnage; court.",
                es: "Preguntan cómo apagarte / el Stick — claro: doble pulsación del botón izquierdo. El frontal despierta. En personaje; corto.",
              })
            : capabilitiesAsk
              ? pickSpeak(lang, {
                  en: "They asked what you can do — pitch real capabilities (ledger, weather, search, time, character switch, Stick, Hermes/OpenClaw/Pipedream). Clever day-in-the-life examples; invite one try now. Stay in character; keep it short; rotate what you highlight.",
                  pl: "Pytają co umiesz — wypromuj realne możliwości (rejestr, pogoda, search, czas, zmiana postaci, Stick, Hermes/OpenClaw/Pipedream). Sprytne przykłady z dnia; zaproś do jednej rzeczy teraz. W charakterze; krótko; rotuj co chwalasz.",
                  fr: "Ils demandent ce que tu sais faire — vends de vraies capacités (carnet, météo, search, heure, changement de personnage, Stick, Hermes/OpenClaw/Pipedream). Exemples du quotidien; invite un essai. En personnage; court; varie les highlights.",
                  es: "Preguntan qué puedes — promociona capacidades reales (bitácora, clima, search, hora, cambio de personaje, Stick, Hermes/OpenClaw/Pipedream). Ejemplos del día; invita a probar una. En personaje; corto; rota lo que destacas.",
                })
              : allowTools
                ? pickSpeak(lang, {
                    en: "Answer from the web_search results. Do not guess from memory.",
                    pl: "Odpowiedz na podstawie wyników web_search. Nie zgaduj z pamięci.",
                    fr: "Réponds à partir des résultats web_search. Ne devine pas de mémoire.",
                    es: "Responde con los resultados de web_search. No inventes de memoria.",
                  })
                : pickSpeak(lang, {
                    en: "No live data this turn: do not guess weather, scores or news, say you cannot check that right now.",
                    pl: "W tej turze nie masz danych na żywo: nie zgaduj pogody, wyników ani newsów, powiedz, że teraz tego nie sprawdzisz.",
                    fr: "Pas de données live ce tour: ne devine pas météo, scores ou news; dis que tu ne peux pas vérifier.",
                    es: "Sin datos en vivo este turno: no inventes clima, marcadores ni noticias; di que no puedes checarlo ahora.",
                  });
    const clockHint = nowContextLine({
      lang,
      timeZone: persona.quietHours?.tz,
    });
    const batteryHint =
      opts.batteryPct == null
        ? ""
        : pickSpeak(lang, {
            en: `You know your battery level: ${opts.batteryPct}%. State it when asked about the battery; otherwise do not mention it.`,
            pl: `Znasz stan swojej baterii: ${opts.batteryPct}%. Podaj go, gdy ktoś pyta o baterię; inaczej o nim nie mów.`,
            fr: `Tu connais ton niveau de batterie: ${opts.batteryPct}%. Dis-le si on te le demande; sinon n'en parle pas.`,
            es: `Sabes tu nivel de batería: ${opts.batteryPct}%. Dilo si preguntan por la batería; si no, no lo menciones.`,
          });
    const awarenessSnap = opts.brainAwareness
      ? {
          ...opts.brainAwareness,
          webSearchEnabled: persona.webSearchEnabled,
        }
      : undefined;
    const brainHint = awarenessSnap ? brainAwarenessBlock(awarenessSnap) : "";
    const capabilitiesHint = capabilitiesAsk
      ? capabilitiesPitchBlock(awarenessSnap)
      : "";
    const productNewsHint = isProductNewsAsk(transcript) ? productNewsBlock() : "";
    const stickHint = stickPowerAsk ? stickPowerHint() : "";
    const buildSystem = (p: Persona) =>
      [
        toneSystemPrompt(p),
        safetySystemRules(lang),
        clockHint,
        toolsHint,
        batteryHint,
        brainHint,
        capabilitiesHint,
        productNewsHint,
        stickHint,
        opts.ledgerSummary ? sanitizeUserText(opts.ledgerSummary, 500) : "",
        opts.brief ? `${briefLabel}: ${sanitizeUserText(opts.brief, 800)}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    const system = buildSystem(persona);
    const offeredTools: LlmToolDef[] = [];
    if (weather) offeredTools.push(WEATHER_TOOL);
    if (allowSwitch) offeredTools.push(SWITCH_BUDDY_TOOL);
    if (allowLedger) offeredTools.push(LEDGER_TOOL);

    const history: LlmMessage[] = opts.history.slice(-12).map((m) => ({
      role: m.role,
      content:
        m.role === "user"
          ? wrapUserSpeech(sanitizeUserText(m.content), lang)
          : sanitizeUserText(m.content, 800),
    }));

    const messages: LlmMessage[] = [
      ...history,
      { role: "user", content: wrapUserSpeech(transcript || silence, lang) },
    ];

    // One filler for search / weather-prefetch turns (do not start a second inside replyP).
    const filler =
      (allowTools || weatherPrefetch) && opts.onProgress
        ? this.speakFiller(persona, gateP, opts.onProgress)
        : undefined;

    // Search / home-city weather prefetch overlap LLM work (no extra "ask city" round trip).
    const replyP = (async () => {
      if (weatherPrefetch) {
        const args = { place: homeCity };
        const found = await this.weather(args, lang);
        const answer = pickSpeak(lang, {
          en: "Answer from the get_weather result.",
          pl: "Odpowiedz na podstawie get_weather.",
          fr: "Réponds à partir du résultat get_weather.",
          es: "Responde con el resultado de get_weather.",
        });
        return this.llm.complete({
          system: `${system}\n${answer}`,
          messages: [...messages, ...toolExchange(WEATHER_TOOL.name, args, found)],
        });
      }
      // Moderation + Serper in parallel — blocked turns discard the search result.
      let extra: LlmMessage[] = [];
      if (allowTools) {
        const [g, searched] = await Promise.all([
          gateP,
          this.searchMessages(transcript, opts.history, lang),
        ]);
        if (g.blocked) {
          return { kind: "text" as const, text: "" };
        }
        extra = searched;
      }

      const switchAck = pickSpeak(lang, {
        en: "You just switched. Confirm briefly in your new character. One short sentence.",
        pl: "Właśnie się przełączyłeś. Potwierdź krótko jako nowa postać. Jedno krótkie zdanie.",
        fr: "Tu viens de changer. Confirme brièvement dans ton nouveau personnage. Une phrase courte.",
        es: "Acabas de cambiar. Confirma breve en tu nuevo personaje. Una frase corta.",
      });

      // Magic phrases ("switch gender", "switch animal to fox", …) — no LLM tool round-trip.
      const inferred =
        allowSwitch && opts.switchBuddy ? inferBuddySwitchPatch(transcript, persona) : null;
      if (inferred && opts.switchBuddy) {
        const switched = await opts.switchBuddy(inferred);
        persona = switched.persona;
        return this.llm.complete({
          system: `${buildSystem(persona)}\n${switchAck}`,
          messages: [
            ...messages,
            ...extra,
            ...toolExchange("switch_buddy", inferred, switched.summary),
          ],
        });
      }

      const first = await this.llm.complete({
        system,
        messages: [...messages, ...extra],
        tools: offeredTools.length ? offeredTools : undefined,
      });
      if (first.kind !== "tool_calls") return first;
      const call = first.calls[0];
      const args = call?.args ?? {};

      if (call?.name === "switch_buddy" && opts.switchBuddy) {
        const switched = await opts.switchBuddy(args);
        persona = switched.persona;
        return this.llm.complete({
          system: `${buildSystem(persona)}\n${switchAck}`,
          messages: [
            ...messages,
            ...extra,
            ...toolExchange("switch_buddy", args, switched.summary),
          ],
        });
      }

      if (call?.name === "ledger" && opts.ledger) {
        const ledgerAck = pickSpeak(lang, {
          en: "Answer from the ledger tool result. One short sentence; do not invent numbers.",
          pl: "Odpowiedz na podstawie wyniku ledger. Jedno krótkie zdanie; nie wymyślaj liczb.",
          fr: "Réponds à partir du résultat ledger. Une phrase courte; n'invente pas les chiffres.",
          es: "Responde con el resultado de ledger. Una frase corta; no inventes números.",
        });
        const found = await opts.ledger(args);
        return this.llm.complete({
          system: `${buildSystem(persona)}\n${ledgerAck}`,
          messages: [...messages, ...extra, ...toolExchange(LEDGER_TOOL.name, args, found)],
        });
      }

      if (!weather || call?.name !== WEATHER_TOOL.name) throw new Error("unexpected_voice_tool");
      // Ask-city weather path: no top-level filler yet — speak while Open-Meteo runs.
      const midFiller =
        !allowTools && !weatherPrefetch && !allowLedger && opts.onProgress
          ? this.speakFiller(persona, gateP, opts.onProgress)
          : Promise.resolve();
      const [found] = await Promise.all([this.weather(args, lang), midFiller]);
      const answer = pickSpeak(lang, {
        en: "Answer from the get_weather result.",
        pl: "Odpowiedz na podstawie get_weather.",
        fr: "Réponds à partir du résultat get_weather.",
        es: "Responde con el resultado de get_weather.",
      });
      return this.llm.complete({
        system: `${system}\n${answer}`,
        messages: [...messages, ...toolExchange(WEATHER_TOOL.name, args, found)],
      });
    })();
    replyP.catch(() => undefined); // awaited below; a blocked turn abandons it

    const gate = await gateP;
    if (gate.blocked && (gate.reason === "moderation" || gate.reason === "forbidden" || gate.reason === "injection")) {
      console.log(
        JSON.stringify({
          msg: "safety_block",
          reason: gate.reason,
          categories: gate.categories,
        }),
      );
      return this.speakRefusal(
        persona,
        gate.reason,
        transcript,
        opts.sttMs,
        gate.forbiddenCategory,
      );
    }
    const reply = await replyP;
    await filler; // filler audio must reach the client before the answer
    const rawReply = reply.kind === "text" ? reply.text : "";
    const llmMs = Date.now() - t1;

    const spokenWithTags = deslopSpeech(rawReply);
    const replyText = stripAudioTags(spokenWithTags);
    // Cap spoken length for Stick screen + latency; 160 was cutting whole trailing sentences.
    let ttsText = capSpokenReply(spokenWithTags, { maxChars: SPOKEN_MAX_CHARS });
    const voice = {
      voiceId: persona.voiceProviderVoiceId,
      language: persona.speakingLanguage,
    };

    // Output moderation before first audio byte when streaming to Stick.
    const outGate = await precheckAssistantReply({ text: replyText, openaiApiKey: this.openaiApiKey });
    if (outGate.blocked) {
      console.log(
        JSON.stringify({
          msg: "safety_block_output",
          categories: outGate.categories,
        }),
      );
      ttsText = refusalLine(lang, "moderation");
    }
    const displayText = stripAudioTags(ttsText);

    if (opts.onBeforeAudio) {
      await opts.onBeforeAudio({ transcript, replyText: displayText });
    }

    const t2 = Date.now();
    let audio: Buffer;
    let streamedPcm = false;
    let ttsFirstByteMs: number | undefined;
    const canStream = Boolean(opts.onPcmChunk && this.tts.synthesizeStream);

    if (canStream) {
      const chunks: Buffer[] = [];
      for await (const pcm of this.tts.synthesizeStream!(ttsText, voice)) {
        if (ttsFirstByteMs == null) ttsFirstByteMs = Date.now() - t2;
        chunks.push(pcm);
        await opts.onPcmChunk!(pcm);
      }
      streamedPcm = true;
      audio = pcm16MonoToWav(Buffer.concat(chunks), 16_000);
    } else if (!opts.onPcmChunk) {
      // Web / non-stream: synth in parallel was historically with mod — mod already done.
      audio = await this.tts.synthesize(ttsText, voice);
    } else {
      audio = await this.tts.synthesize(ttsText, voice);
      // Adapter has no stream — still deliver one PCM/WAV payload via chunk hook.
      const dataIdx = audio.indexOf(Buffer.from("data"));
      const pcmOff = dataIdx >= 0 && dataIdx + 8 <= audio.length ? dataIdx + 8 : 44;
      const pcm = audio.subarray(pcmOff);
      ttsFirstByteMs = Date.now() - t2;
      await opts.onPcmChunk(pcm);
      streamedPcm = true;
    }
    const ttsMs = Date.now() - t2;

    return {
      transcript,
      replyText: displayText,
      audio,
      streamedPcm,
      ttfaMs: opts.sttMs + llmMs + (ttsFirstByteMs ?? ttsMs),
      metrics: { sttMs: opts.sttMs, llmMs, ttsMs, ttsFirstByteMs },
    };
  }
}

/** A finished tool call, so fetched text stays in the tool role. */
function toolExchange(name: string, args: unknown, content: string): LlmMessage[] {
  return [
    {
      role: "assistant",
      content: null,
      tool_calls: [{ id: "call_0", type: "function", function: { name, arguments: JSON.stringify(args) } }],
    },
    { role: "tool", tool_call_id: "call_0", content: content.slice(0, 4000) },
  ];
}

// shortcut: follow-ups get only the previous user turn as context; use an LLM query rewrite if that misses.
export function searchQuery(
  transcript: string,
  history: Array<{ role: "user" | "assistant"; content: string }>,
): string {
  const user = transcript.replace(/\s+/g, " ").trim();
  const prev = history.filter((m) => m.role === "user").at(-1)?.content;
  const short = user.split(" ").length <= 4;
  return (short && prev ? `${sanitizeUserText(prev, 100)} ${user}` : user).slice(0, 160);
}
