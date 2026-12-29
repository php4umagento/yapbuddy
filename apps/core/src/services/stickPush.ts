import { PROTOCOL_VERSION, type Persona } from "@yapbuddy/protocol";
import type { SessionHub, LiveSession } from "../gateway/sessions.js";
import type { VoicePipeline } from "../voice/pipeline.js";
import type { FirmwareOffer } from "./firmware.js";
import { stickCanFetchOtaUrl } from "./firmware.js";
import { OTA_MIN_BATTERY_PCT, stickBatteryAllowsOta } from "./otaBattery.js";
import { otaUpdatingLine } from "../jobs/otaAnnounce.js";
import { playWavOnSession } from "./stickAudio.js";

/**
 * Speak an unbilled line on one live Stick (same path as battery / shake / check-in).
 * Reusable for Devices nudges and later daily weather/news pushes.
 */
export async function pushSpeakToStick(opts: {
  hub: SessionHub;
  voice: VoicePipeline;
  live: LiveSession;
  persona: Persona;
  text: string;
  audio?: Buffer;
}): Promise<{ durationMs: number }> {
  const { hub, voice, live, persona, text } = opts;
  const audio = opts.audio ?? await voice.speakLine(persona, text);
  if (live.ensureCurrent && !await live.ensureCurrent()) return { durationMs: 0 };
  hub.send(live, { v: PROTOCOL_VERSION, type: "proactive.offer", text });
  hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "talking" });
  const { captionChunks, captionMaxLenForUiTheme } = await import("../gateway/captions.js");
  const lines = captionChunks(text, captionMaxLenForUiTheme(persona.uiTheme));
  for (let i = 0; i < lines.length; i++) {
    hub.send(live, {
      v: PROTOCOL_VERSION,
      type: "caption.line",
      text: lines[i]!,
      index: i,
      total: lines.length,
    });
  }
  const { durationMs } = await playWavOnSession(hub, live, audio);
  // Do not send face.state idle here — it races playback start (Stick clears captions /
  // treats idle while !audioPlaying). Caller waits durationMs; Stick returns to idle
  // on playback end or the next face.state from OTA/welcome.
  return { durationMs: live.ws.readyState === live.ws.OPEN ? durationMs : 0 };
}

/** Avoid double "I'm updating" when welcome re-offer and firmware.check race. */
const updatingAnnouncedAt = new Map<string, number>();
const UPDATING_DEBOUNCE_MS = 90_000;
/** One in-flight deliver per Stick+version — bare offer must not race an announce. */
const deliverInFlight = new Map<string, Promise<boolean>>();

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Speak "I'm updating myself", wait for playback, then send firmware.offer.
 * Call only for Stick sessions when `offer.available`.
 * Skips announce+offer when battery is known below OTA_MIN_BATTERY_PCT (pending_ota kept).
 */
export async function deliverStickFirmwareOffer(opts: {
  hub: SessionHub;
  voice: VoicePipeline | null | undefined;
  live: LiveSession;
  persona: Persona;
  offer: Extract<FirmwareOffer, { available: true }>;
  /** Stick's running firmware — required to skip https offers on pre-0.3.96. */
  currentVersion?: string | null;
  /** Override live.batteryPct (e.g. DB lastBatteryPct). */
  batteryPct?: number | null;
  /** Append spoken line to memory when set. */
  onSpoken?: (text: string) => Promise<void>;
}): Promise<boolean> {
  const key = `${opts.live.clientId}:${opts.offer.version}`;
  const existing = deliverInFlight.get(key);
  if (existing) return existing;

  const run = doDeliverStickFirmwareOffer(opts);
  deliverInFlight.set(key, run);
  try {
    return await run;
  } finally {
    if (deliverInFlight.get(key) === run) deliverInFlight.delete(key);
  }
}

async function doDeliverStickFirmwareOffer(opts: {
  hub: SessionHub;
  voice: VoicePipeline | null | undefined;
  live: LiveSession;
  persona: Persona;
  offer: Extract<FirmwareOffer, { available: true }>;
  currentVersion?: string | null;
  batteryPct?: number | null;
  onSpoken?: (text: string) => Promise<void>;
}): Promise<boolean> {
  const { hub, voice, live, persona, offer } = opts;
  const currentVersion = opts.currentVersion?.trim() || "";
  if (!stickCanFetchOtaUrl(currentVersion, offer.url)) {
    console.log(
      JSON.stringify({
        msg: "ota_blocked_https_tls",
        clientId: live.clientId,
        currentVersion: currentVersion || null,
        targetVersion: offer.version,
      }),
    );
    // Clear sticky "updating…" — Stick must USB-flash ≥0.3.96 once.
    hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "idle" });
    hub.send(live, {
      v: PROTOCOL_VERSION,
      type: "proactive.offer",
      text: "update needs USB flash once",
    });
    return false;
  }
  const pct = opts.batteryPct ?? live.batteryPct;
  if (!stickBatteryAllowsOta(pct)) {
    console.log(
      JSON.stringify({
        msg: "ota_deferred_battery",
        clientId: live.clientId,
        batteryPct: pct ?? null,
        minBatteryPct: OTA_MIN_BATTERY_PCT,
        version: offer.version,
      }),
    );
    return false;
  }

  const key = `${live.clientId}:${offer.version}`;
  const now = Date.now();
  const last = updatingAnnouncedAt.get(key) ?? 0;
  const recentlyAnnounced = now - last <= UPDATING_DEBOUNCE_MS;

  if (voice && !recentlyAnnounced) {
    updatingAnnouncedAt.set(key, now);
    const text = otaUpdatingLine(persona.speakingLanguage, offer.version);
    const { durationMs } = await pushSpeakToStick({ hub, voice, live, persona, text });
    if (!durationMs) return false;
    await opts.onSpoken?.(text);
    live.busyUntil = Date.now() + durationMs + 1000;
    // Stick defers OTA until audio idle; still wait here so offer isn't early on the wire
    // before WAV chunks finish leaving Node's socket buffer.
    await sleep(Math.min(Math.max(durationMs, 1400) + 800, 14_000));
  } else if (recentlyAnnounced) {
    // Heartbeat re-offer within debounce — don't cut a just-spoken announce; brief settle.
    console.log(
      JSON.stringify({
        msg: "ota_announce_debounced",
        clientId: live.clientId,
        version: offer.version,
      }),
    );
    await sleep(900);
  }

  hub.send(live, {
    v: PROTOCOL_VERSION,
    type: "firmware.offer",
    available: true,
    version: offer.version,
    size: offer.size,
    sha256: offer.sha256,
    url: offer.url,
    ...(offer.sig ? { sig: offer.sig } : {}),
  });
  return true;
}
