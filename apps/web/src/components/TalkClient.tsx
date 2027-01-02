"use client";

import Link from "@/components/LocalLink";
import { useCallback, useEffect, useRef, useState } from "react";
import { PROTOCOL_VERSION, uiLocaleFromSpeaking, type Persona, type UsageSnapshotMsg } from "@yapbuddy/protocol";
import type { Locale, MessageKey } from "@yapbuddy/i18n";
import { api, getToken, wsUrl } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { AllowanceClock } from "./AllowanceClock";
import { DeviceStick } from "./DeviceStick";
import { fetchHostedGate, flushHostedPending, HostedConsentGate } from "./HostedConsentGate";
import { accountSignInHref, isAuthRequiredError } from "@/lib/session";
import type { Animal, FaceState, Gender } from "./BuddyFace";

function billingCaption(
  code: string | undefined,
  t: (k: MessageKey) => string,
  waitlist = false,
): string | null {
  if (code === "device_limit") return t("billing.device_limit");
  if (code === "account_closed") return t("billing.account_closed");
  if (code === "billing_required") return waitlist ? t("billing.closed") : t("billing.required");
  if (code === "quota_exhausted") return t("billing.quota_exhausted");
  if (code === "quota_daily") return t("billing.quota_daily");
  if (code === "age_required") return t("billing.age_required");
  if (code === "legal_required") return t("billing.legal_required");
  if (code === "cloud_ai_required") return t("billing.cloud_ai_required");
  if (code === "geo_restricted") return t("billing.geo_restricted");
  if (code === "auth_required") return t("billing.required");
  return null;
}

type PresetBase = { id: string; en: string; pl: string; fr: string; es: string; hi: string };
const PRESETS: Array<PresetBase | (PresetBase & { needsGeo: true })> = [
  {
    id: "who",
    en: "Who are you?",
    pl: "Kim ty w ogóle jesteś?",
    fr: "Tu es qui au juste ?",
    es: "¿Quién eres?",
    hi: "तुम कौन हो?",
  },
  {
    id: "weather",
    en: "What's the weather?",
    pl: "Jaka jutro pogoda?",
    fr: "Quel temps demain ?",
    es: "¿Qué tiempo hará mañana?",
    hi: "कल मौसम कैसा रहेगा?",
    needsGeo: true,
  },
  {
    id: "soft",
    en: "What can you do on the Stick?",
    pl: "Co umiesz na Sticku?",
    fr: "Tu sais faire quoi sur le Stick ?",
    es: "¿Qué sabes hacer en el Stick?",
    hi: "Stick पर तुम क्या कर सकते हो?",
  },
  {
    id: "can",
    en: "What can you do?",
    pl: "Co ty w ogóle umiesz?",
    fr: "Tu sais faire quoi ?",
    es: "¿Qué sabes hacer?",
    hi: "तुम क्या कर सकते हो?",
  },
  {
    id: "nice",
    en: "Say something nice.",
    pl: "Powiedz coś miłego.",
    fr: "Dis quelque chose de gentil.",
    es: "Di algo bonito.",
    hi: "कुछ अच्छा बोलो।",
  },
];

async function weatherAsk(locale: Locale, animal: Animal): Promise<string> {
  const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("no_geo"));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: false,
      timeout: 12_000,
      maximumAge: 10 * 60_000,
    });
  });
  const { latitude, longitude } = pos.coords;
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(latitude));
  url.searchParams.set("longitude", String(longitude));
  url.searchParams.set("current", "temperature_2m,weather_code,wind_speed_10m");
  url.searchParams.set("daily", "weather_code,temperature_2m_max,temperature_2m_min");
  url.searchParams.set("forecast_days", "2");
  url.searchParams.set("timezone", "auto");
  const res = await fetch(url);
  if (!res.ok) throw new Error(`weather_${res.status}`);
  const data = (await res.json()) as {
    current?: { temperature_2m?: number; weather_code?: number; wind_speed_10m?: number };
    daily?: {
      time?: string[];
      temperature_2m_max?: number[];
      temperature_2m_min?: number[];
      weather_code?: number[];
    };
  };
  const cur = data.current;
  const daily = data.daily;
  const tomorrowIdx = 1;
  const facts = [
    `lat=${latitude.toFixed(3)} lon=${longitude.toFixed(3)}`,
    cur?.temperature_2m != null ? `now=${cur.temperature_2m}C` : null,
    cur?.weather_code != null ? `now_code=${cur.weather_code}` : null,
    cur?.wind_speed_10m != null ? `wind=${cur.wind_speed_10m}` : null,
    daily?.temperature_2m_max?.[tomorrowIdx] != null
      ? `tomorrow_max=${daily.temperature_2m_max[tomorrowIdx]}C`
      : null,
    daily?.temperature_2m_min?.[tomorrowIdx] != null
      ? `tomorrow_min=${daily.temperature_2m_min[tomorrowIdx]}C`
      : null,
    daily?.weather_code?.[tomorrowIdx] != null
      ? `tomorrow_code=${daily.weather_code[tomorrowIdx]}`
      : null,
  ]
    .filter(Boolean)
    .join("; ");
  const critter =
    animal === "fox"
      ? locale === "pl"
        ? "lis"
        : locale === "fr"
          ? "renard"
          : locale === "es"
            ? "zorro"
            : locale === "hi"
              ? "लोमड़ी"
              : "fox"
      : locale === "pl"
        ? "kot"
        : locale === "fr"
          ? "chat"
          : locale === "es"
            ? "gato"
            : locale === "hi"
              ? "बिल्ली"
              : "cat";
  if (locale === "pl") {
    return `Pogoda (fakty z Open-Meteo, użyj tylko tych liczb): ${facts}. Odpowiedz krótko i zabawnie jak ${critter}: teraz i jutro, z żartem, bez nudnego biuletynu.`;
  }
  if (locale === "fr") {
    return `Météo (faits Open-Meteo, utilise seulement ces chiffres) : ${facts}. Réponds brièvement et avec humour en ${critter} : maintenant et demain, avec une blague, pas un bulletin ennuyeux.`;
  }
  if (locale === "es") {
    return `Clima (hechos Open-Meteo, usa solo estos números): ${facts}. Responde breve y con humor como ${critter}: ahora y mañana, con un chiste, no un boletín aburrido.`;
  }
  if (locale === "hi") {
    return `मौसम (Open-Meteo तथ्य, सिर्फ ये संख्याएँ इस्तेमाल करो): ${facts}. ${critter} की तरह संक्षेप में और मज़ेदार जवाब दो: अभी और कल, मज़ाक के साथ, सूखा बुलेटिन नहीं।`;
  }
  return `Weather facts from Open-Meteo (use only these numbers): ${facts}. Answer briefly and funnily as a cheeky ${critter}: now and tomorrow, with a joke, not a bland forecast bulletin.`;
}

const ANIMAL_CACHE_KEY = "yapbuddy_animal";
const GENDER_CACHE_KEY = "yapbuddy_gender";

function isAnimal(v: string | null): v is Animal {
  return (
    v === "cat" ||
    v === "dog" ||
    v === "fox" ||
    v === "frog" ||
    v === "panda" ||
    v === "robot" ||
    v === "caveman"
  );
}

function isGender(v: string | null): v is Gender {
  return v === "female" || v === "male";
}

function readCachedAnimal(): Animal | null {
  try {
    const v = localStorage.getItem(ANIMAL_CACHE_KEY);
    return isAnimal(v) ? v : null;
  } catch {
    return null;
  }
}

function readCachedGender(): Gender | null {
  try {
    const v = localStorage.getItem(GENDER_CACHE_KEY);
    return isGender(v) ? v : null;
  } catch {
    return null;
  }
}

function languageName(ui: Locale, code: string): string {
  try {
    return new Intl.DisplayNames([ui], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

function onboardingIsActive(status: Persona["onboardingStatus"] | undefined): boolean {
  return (
    status === "needed" ||
    status === "asking_name" ||
    status === "asking_city" ||
    status === "asking_likes"
  );
}

function applyPersonaLocale(
  persona: Persona,
  setAnimal: (a: Animal) => void,
  setGender: (g: Gender) => void,
  setLocale: (l: Locale) => void,
  setOnboardingActive?: (v: boolean) => void,
) {
  const animal = persona.animal as Animal;
  const gender: Gender = persona.gender === "female" ? "female" : "male";
  setAnimal(animal);
  setGender(gender);
  // Keep nav/UI locale if the visitor already picked one; only seed from buddy speech otherwise.
  try {
    if (!localStorage.getItem("yapbuddy_locale")) {
      setLocale(uiLocaleFromSpeaking(persona.speakingLanguage));
    }
  } catch {
    setLocale(uiLocaleFromSpeaking(persona.speakingLanguage));
  }
  setOnboardingActive?.(onboardingIsActive(persona.onboardingStatus));
  try {
    localStorage.setItem(ANIMAL_CACHE_KEY, animal);
    localStorage.setItem(GENDER_CACHE_KEY, gender);
  } catch {
    /* ignore quota / private mode */
  }
}

export function TalkClient() {
  const { t, locale, setLocale } = useI18n();
  const [face, setFace] = useState<FaceState>("idle");
  const [caption, setCaption] = useState("");
  const [holding, setHolding] = useState(false);
  // SSR-safe defaults — localStorage is applied after mount to avoid hydration mismatch.
  const [animal, setAnimal] = useState<Animal | null>(null);
  const [gender, setGender] = useState<Gender | null>(null);
  const [status, setStatus] = useState("connecting");
  const [usage, setUsage] = useState<UsageSnapshotMsg | null>(null);
  const [talkBlocked, setTalkBlocked] = useState(false);
  const refreshAllowance = useCallback((next: UsageSnapshotMsg) => {
    setUsage(next);
    setTalkBlocked(!next.allowed);
    if (next.allowed && talkBlocked) {
      setStatus("ready");
      setCaption("");
    }
  }, [talkBlocked]);
  const [hostedTalkReady, setHostedTalkReady] = useState(false);
  const [hostedMode, setHostedMode] = useState(false);
  const [waitlistMode, setWaitlistMode] = useState(true);
  const [hostedGateError, setHostedGateError] = useState(false);
  const [onboardingActive, setOnboardingActive] = useState(false);
  const [speakingLanguage, setSpeakingLanguage] = useState<string | null>(null);
  const [activePreset, setActivePreset] = useState<(typeof PRESETS)[number]["id"] | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const captureRef = useRef<import("@/lib/pcmCapture").PcmCaptureHandle | null>(null);
  const holdingRef = useRef(false);
  /** True only after mic is up and ptt.start was sent. */
  const pttStartedRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speakingRef = useRef(false);

  useEffect(() => {
    const cachedAnimal = readCachedAnimal();
    const cachedGender = readCachedGender();
    if (cachedAnimal) setAnimal(cachedAnimal);
    if (cachedGender) setGender(cachedGender);
  }, []);

  const playReplyAudio = useCallback((buf: ArrayBuffer) => {
    const blob = new Blob([buf], { type: "audio/wav" });
    const url = URL.createObjectURL(blob);
    if (audioRef.current) {
      audioRef.current.pause();
      URL.revokeObjectURL(audioRef.current.src);
    }
    const audio = new Audio(url);
    audioRef.current = audio;
    speakingRef.current = true;
    setFace("talking");
    const finish = () => {
      if (audioRef.current !== audio) return;
      speakingRef.current = false;
      setFace("idle");
      setCaption("");
      URL.revokeObjectURL(url);
    };
    audio.onended = finish;
    audio.onerror = finish;
    void audio.play().catch(() => {
      // Autoplay blocked — still flap for ~wav-ish window via onended miss; drop to idle soon.
      window.setTimeout(finish, 2_500);
    });
  }, []);

  useEffect(() => {
    void api<{ deployMode?: "selfhosted" | "hosted"; waitlistMode?: boolean }>("/api/config/public")
      .then(async (cfg) => {
        setWaitlistMode(cfg.waitlistMode !== false);
        if (cfg.deployMode !== "hosted") {
          setHostedMode(false);
          setHostedTalkReady(true);
          setHostedGateError(false);
          return;
        }
        setHostedMode(true);
        await flushHostedPending().catch(() => undefined);
        const g = await fetchHostedGate();
        setHostedGateError(false);
        setHostedTalkReady(g.ageAttested && g.legalAccepted && g.cloudAiConsented);
      })
      .catch((err) => {
        if (isAuthRequiredError(err)) {
          window.location.replace(accountSignInHref("/talk"));
          return;
        }
        setHostedGateError(true);
        setHostedTalkReady(false);
      });
    void api<{ persona: Persona | null }>("/api/persona")
      .then((r) => {
        if (!r.persona) return;
        applyPersonaLocale(r.persona, setAnimal, setGender, setLocale, setOnboardingActive);
        setSpeakingLanguage(r.persona.speakingLanguage);
      })
      .catch(() => undefined);
  }, [setLocale]);

  const localeRef = useRef(locale);
  const tRef = useRef(t);
  const waitlistRef = useRef(waitlistMode);
  localeRef.current = locale;
  tRef.current = t;
  waitlistRef.current = waitlistMode;

  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | undefined;
    let hardDisconnectTimer: number | undefined;
    let attempt = 0;
    let ws: WebSocket | null = null;

    const connect = () => {
      if (cancelled) return;
      setStatus(attempt === 0 ? "connecting" : `reconnecting… (${attempt})`);
      ws = new WebSocket(wsUrl());
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        window.clearTimeout(hardDisconnectTimer);
        ws?.send(
          JSON.stringify({
            v: PROTOCOL_VERSION,
            type: "session.hello",
            kind: "web",
            protocolVersion: PROTOCOL_VERSION,
            locale: localeRef.current,
            authToken: getToken(),
          }),
        );
      };

      ws.onmessage = (ev) => {
        if (typeof ev.data !== "string") {
          const data = ev.data;
          if (data instanceof ArrayBuffer) {
            playReplyAudio(data);
          } else if (data instanceof Blob) {
            void data.arrayBuffer().then(playReplyAudio);
          }
          return;
        }
        const msg = JSON.parse(ev.data) as {
          type: string;
          text?: string;
          state?: FaceState;
          buddy?: Persona;
          message?: string;
          code?: string;
          persona?: Persona;
          usage?: UsageSnapshotMsg;
        };
        if (msg.type === "session.welcome") {
          setStatus("ready");
          if (msg.buddy) {
            applyPersonaLocale(msg.buddy, setAnimal, setGender, setLocale, setOnboardingActive);
            setSpeakingLanguage(msg.buddy.speakingLanguage);
          }
          if (msg.usage) {
            setUsage(msg.usage);
            setTalkBlocked(!msg.usage.allowed);
          }
        }
        if (msg.type === "usage.updated" && msg.usage) {
          setUsage(msg.usage);
          setTalkBlocked(!msg.usage.allowed);
          if (msg.usage.nearLimit && msg.usage.allowed) {
            setStatus(tRef.current("billing.near_limit"));
          }
        }
        if (msg.type === "caption.line" && msg.text) {
          setCaption(msg.text);
        }
        // While reply audio is playing, client owns talking/idle so the mouth keeps flapping.
        if (msg.type === "face.state" && msg.state) {
          if (speakingRef.current && (msg.state === "idle" || msg.state === "talking")) return;
          setFace(msg.state);
        }
        if (msg.type === "persona.updated" && msg.persona) {
          applyPersonaLocale(msg.persona, setAnimal, setGender, setLocale, setOnboardingActive);
          setSpeakingLanguage(msg.persona.speakingLanguage);
        }
        if (msg.type === "proactive.offer" && msg.text) {
          setFace("talking");
          setCaption(msg.text);
        }
        if (msg.type === "error") {
          const soft = msg.code === "quota_exhausted" && msg.message?.startsWith("Check voice")
            ? msg.message : billingCaption(msg.code, tRef.current, waitlistRef.current);
          if (soft) {
            setTalkBlocked(true);
            setCaption(soft);
            setStatus(soft);
          } else {
            setStatus(msg.code?.startsWith("auth_") || msg.code === "rate_limited"
              ? tRef.current(msg.code === "rate_limited" ? "error.tooMany" : "error.signIn")
              : msg.message ?? tRef.current("error.generic"));
          }
          // Always leave thinking/talking — face.state idle can be lost if the socket blips.
          setFace("idle");
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        setFace("idle");
        if (cancelled) return;
        // Brief cutovers (blue/green) show reconnecting, not a hard disconnect flash.
        setStatus(attempt === 0 ? "reconnecting…" : `reconnecting… (${attempt + 1})`);
        window.clearTimeout(hardDisconnectTimer);
        hardDisconnectTimer = window.setTimeout(() => {
          if (!wsRef.current) setStatus("disconnected");
        }, 2_000);
        const delay = Math.min(8_000, 600 * 2 ** attempt);
        attempt += 1;
        retryTimer = window.setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
      window.clearTimeout(hardDisconnectTimer);
      captureRef.current?.stop();
      captureRef.current = null;
      ws?.close();
      audioRef.current?.pause();
    };
  }, [setLocale, playReplyAudio]);

  const skipOnboarding = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ v: PROTOCOL_VERSION, type: "onboarding.skip" }));
    setOnboardingActive(false);
  }, []);

  const start = useCallback(async () => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (talkBlocked) {
      setCaption(billingCaption(usage?.blockReason, t, waitlistMode) ?? t("billing.required"));
      return;
    }
    holdingRef.current = true;
    setHolding(true);
    setFace("listening");
    try {
      const { startPcm16Capture } = await import("@/lib/pcmCapture");
      captureRef.current?.stop();
      // Open the mic first so ptt.start does not race an empty hold.
      const capture = await startPcm16Capture((pcm) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(pcm);
      });
      if (!holdingRef.current || ws.readyState !== WebSocket.OPEN) {
        capture.stop();
        captureRef.current = null;
        setHolding(false);
        setFace("idle");
        return;
      }
      captureRef.current = capture;
      setCaption("");
      pttStartedRef.current = true;
      ws.send(JSON.stringify({ v: PROTOCOL_VERSION, type: "ptt.start" }));
    } catch {
      holdingRef.current = false;
      pttStartedRef.current = false;
      setStatus("mic blocked");
      setHolding(false);
      setFace("idle");
    }
  }, [talkBlocked, t, usage?.blockReason, waitlistMode]);

  const stop = useCallback(() => {
    const ws = wsRef.current;
    const started = pttStartedRef.current;
    holdingRef.current = false;
    pttStartedRef.current = false;
    setHolding(false);
    // Flush remaining PCM before ptt.end.
    captureRef.current?.stop();
    captureRef.current = null;
    if (!started) {
      setFace("idle");
      return;
    }
    setFace("thinking");
    ws?.send(JSON.stringify({ v: PROTOCOL_VERSION, type: "ptt.end" }));
  }, []);

  const askText = (text: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setActivePreset(null);
      setStatus("disconnected");
      setFace("idle");
      return;
    }
    if (talkBlocked) {
      setActivePreset(null);
      setCaption(billingCaption(usage?.blockReason, t, waitlistMode) ?? t("billing.required"));
      return;
    }
    setCaption("");
    setFace("thinking");
    ws.send(
      JSON.stringify({
        v: PROTOCOL_VERSION,
        type: "ask.text",
        text,
      }),
    );
  };

  const askPreset = (id: (typeof PRESETS)[number]["id"]) => {
    const preset = PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setActivePreset(id);
    if ("needsGeo" in preset && preset.needsGeo) {
      setCaption("");
      setFace("thinking");
      setStatus(t("talk.locating"));
      void weatherAsk(locale, animal ?? "fox")
        .then((text) => {
          setStatus("ready");
          askText(text);
        })
        .catch(() => {
          setActivePreset(null);
          setStatus("ready");
          setFace("idle");
          setCaption(t("talk.needLocation"));
        });
      return;
    }
    askText(preset[locale] ?? preset.en);
  };

  useEffect(() => {
    if (face === "idle" && !holding) setActivePreset(null);
  }, [face, holding]);

  const hint =
    face === "listening"
      ? t("talk.listening")
      : face === "thinking"
        ? t("talk.thinking")
        : t("talk.hold");

  const linkState =
    status === "connecting" || status.startsWith("reconnecting")
      ? "wifi"
      : status === "ready" ||
          status === "holding" ||
          holding ||
          face === "listening" ||
          face === "thinking" ||
          face === "talking"
        ? "ok"
        : status.includes("fail") ||
            status.includes("error") ||
            status.includes("closed") ||
            status === "disconnected"
          ? "down"
          : "ok";

  if (!hostedTalkReady) {
    return (
      <div className="talk-layout">
        {hostedGateError ? (
          <p className="muted" role="alert">
            {t("hosted.gateError")}
          </p>
        ) : hostedMode ? (
          <HostedConsentGate needCloudAi onReady={() => setHostedTalkReady(true)} />
        ) : (
          <p className="muted">{t("talk.hold")}</p>
        )}
      </div>
    );
  }

  return (
    <div className="talk-layout">
      <DeviceStick
        face={face}
        animal={animal}
        gender={gender}
        lang={speakingLanguage ? uiLocaleFromSpeaking(speakingLanguage) : locale}
        caption={caption}
        hint={status === "ready" || face !== "idle" ? hint : status}
        linkLabel="Web"
        linkState={linkState}
        batteryPct={null}
        version="web"
        holding={holding}
        onHoldStart={() => void start()}
        onHoldEnd={stop}
        holdLabel={holding ? t("talk.release") : t("talk.hold")}
      />

      <div className="talk-copy">
        <h1>{gender === "female" ? t("talk.toHer") : t("talk.toHim")}</h1>
        {speakingLanguage ? (
          <p className="muted talk-lang">
            {t("talk.langLine", {
              ui: languageName(locale, locale),
              lang: languageName(locale, speakingLanguage),
            })}
          </p>
        ) : null}
        {hostedMode ? <p className="muted talk-ai-notice">{t("talk.aiNotice")}</p> : null}
        {hostedMode && waitlistMode && usage?.blockReason === "billing_required" ? (
          <p className="muted">
            {t("billing.closed")}{" "}
            <Link href="/#waitlist">{t("nav.joinWaitlist")}</Link>
          </p>
        ) : null}
        {hostedMode && usage && (usage.allowed || ["quota_daily", "quota_exhausted", "device_limit"].includes(usage.blockReason ?? "")) && (
          <AllowanceClock compact usage={usage} onUsage={refreshAllowance} />
        )}
        {onboardingActive ? (
          <div className="talk-onboard">
            {caption ? (
              <p className="talk-buddy-asks" aria-live="polite">
                {caption}
              </p>
            ) : null}
            <p className="lede muted">{t("talk.onboardingAsk")}</p>
            <ol className="talk-onboard-steps">
              <li>{t("talk.onboardingHold")}</li>
              <li>{t("talk.onboardingHint")}</li>
            </ol>
            <button
              type="button"
              className={`btn-primary talk-hold${holding ? " is-holding" : ""}`}
              aria-pressed={holding}
              onPointerDown={(e) => {
                e.preventDefault();
                void start();
              }}
              onPointerUp={stop}
              onPointerCancel={stop}
              onPointerLeave={stop}
              onKeyDown={(e) => {
                if (e.key !== " " && e.key !== "Enter") return;
                e.preventDefault();
                if (!e.repeat) void start();
              }}
              onKeyUp={(e) => {
                if (e.key !== " " && e.key !== "Enter") return;
                e.preventDefault();
                stop();
              }}
              onBlur={() => {
                if (holding) stop();
              }}
            >
              {holding ? t("talk.release") : t("talk.holdToAnswer")}
            </button>
            <button type="button" className="ask-chip talk-skip" onClick={skipOnboarding}>
              {t("talk.skipOnboarding")}
            </button>
          </div>
        ) : (
          <>
            <p className="lede muted">{t("talk.orPick")}</p>
            {usage ? (
              <p className={`muted talk-meta${usage.nearLimit ? " is-near-limit" : ""}`}>
                {t("talk.chats")}{" "}
                <strong key={`p-${usage.periodRemaining}`}>
                  {usage.periodRemaining}
                  /{usage.periodLimit}
                </strong>
                {" · "}
                {t("talk.today")}{" "}
                <strong key={`d-${usage.dayRemaining}`}>
                  {usage.dayRemaining}/{usage.dayLimit}
                </strong>
                {usage.plan === "trial" ? t("talk.trial") : null}
              </p>
            ) : null}
            <div className="asks" role="group">
              <p className="asks-label">{t("talk.tryOne")}</p>
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="ask-chip"
                  aria-busy={activePreset === p.id || undefined}
                  disabled={talkBlocked}
                  onClick={() => askPreset(p.id)}
                >
                  {p[locale]}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
