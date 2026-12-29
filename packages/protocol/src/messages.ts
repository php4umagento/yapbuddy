import { z } from "zod";
import { deviceModelSchema } from "./deviceModels.js";
import {
  speakingLangField,
  speakingLangSchema,
  uiOrSpeakingLocaleField,
} from "./lang.js";

export const PROTOCOL_VERSION = 1 as const;

export const clientKindSchema = z.enum(["stick", "web", "ios", "android"]);
export type ClientKind = z.infer<typeof clientKindSchema>;

export const animalSchema = z.enum([
  "cat",
  "dog",
  "fox",
  "frog",
  "panda",
  "robot",
  "caveman",
]);
export const genderSchema = z.enum(["female", "male"]);
export const toneSchema = z.enum(["rude", "funny", "kind", "sarcastic", "grumpy"]);
export type Tone = z.infer<typeof toneSchema>;

/** Legacy wire/DB value `annoying` → `grumpy`. */
export function normalizeTone(raw: string | null | undefined): Tone {
  if (raw === "annoying") return "grumpy";
  const parsed = toneSchema.safeParse(raw);
  return parsed.success ? parsed.data : "funny";
}
/** @deprecated use speakingLangSchema — kept as alias for gradual migration */
export const langSchema = speakingLangSchema;

/** Account-wide brain backend (ADR 0012). `buddy` = local VoicePipeline. */
export const brainBackendSchema = z.enum(["buddy", "hermes", "openclaw", "pipedream", "webhook"]);
export type BrainBackend = z.infer<typeof brainBackendSchema>;
/**
 * one_way = Stick STT → structured JSON outbound, local ack only.
 * two_way = agent answers (buddy speaks it) + inbound speak allowed. Ignored for `buddy`.
 */
export const brainDirectionSchema = z.enum(["one_way", "two_way"]);
export type BrainDirection = z.infer<typeof brainDirectionSchema>;
export type AgentBackend = Exclude<BrainBackend, "buddy">;

export function defaultBrainDirection(backend: BrainBackend): BrainDirection {
  return backend === "webhook" ? "one_way" : "two_way";
}

/**
 * Normalize stored/wire brain fields. Legacy `brainMode=agent` → hermes + two_way.
 * Unknown values fall back to buddy; direction defaults per backend.
 */
export function normalizeBrain(input: {
  brainMode?: string | null;
  brainBackend?: string | null;
  brainDirection?: string | null;
}): { backend: BrainBackend; direction: BrainDirection } {
  const raw = input.brainBackend ?? input.brainMode ?? "buddy";
  const parsed = brainBackendSchema.safeParse(raw);
  const backend: BrainBackend = parsed.success ? parsed.data : raw === "agent" ? "hermes" : "buddy";
  const dir = brainDirectionSchema.safeParse(input.brainDirection);
  return {
    backend,
    direction: backend === "buddy" ? "two_way" : dir.success ? dir.data : defaultBrainDirection(backend),
  };
}

/** Coarse wire value for older clients (Stick/web) that only know buddy | agent. */
export function brainModeFor(backend: BrainBackend): "buddy" | "agent" {
  return backend === "buddy" ? "buddy" : "agent";
}

export const personaSchema = z.object({
  buddyId: z.string(),
  displayName: z.string().min(1).max(64),
  animal: animalSchema,
  gender: genderSchema,
  tone: toneSchema,
  /**
   * Soft household mode (ADR 0014): PG voice + captions; blocks rude/sarcastic/grumpy.
   * Not child mode — product stays 17+.
   */
  softMode: z.boolean().default(false),
  speakingLanguage: speakingLangField,
  voiceProviderVoiceId: z.string(),
  proactivePerDay: z.number().int().min(0).max(6),
  /** When false, Core skips web_search even if SERPER_API_KEY is set. */
  webSearchEnabled: z.boolean().default(true),
  /**
   * Coarse compat value: `buddy` = local VoicePipeline, `agent` = any non-buddy backend.
   * Derived from the account's `brainBackend` (ADR 0012).
   */
  brainMode: z.enum(["buddy", "agent"]).default("buddy"),
  /** Account-wide backend; source of truth is the account row. */
  brainBackend: brainBackendSchema.optional(),
  /** Account-wide direction; meaningless when brainBackend is `buddy`. */
  brainDirection: brainDirectionSchema.optional(),
  quietHours: z.object({
    start: z.string().regex(/^\d{2}:\d{2}$/),
    end: z.string().regex(/^\d{2}:\d{2}$/),
    tz: z.string(),
  }),
  /** Optional home city for daily Stick weather briefs. Empty = skip weather. */
  homeCity: z.string().max(80).optional().default(""),
  /**
   * First-run onboarding (name → city → likes). Clients may send `onboarding.skip`.
   * Stick/web share the same Core state.
   */
  onboardingStatus: z
    .enum(["needed", "asking_name", "asking_city", "asking_likes", "done", "skipped"])
    .default("needed"),
  /** Stick screen layout preset (taller captions vs classic). */
  uiTheme: z.enum(["classic", "captionHeavy"]).default("classic"),
  /** Stick face-band wallpaper behind PNG cutout faces. */
  uiBg: z.enum(["black", "night", "sunset", "slate"]).default("black"),
});
export type Persona = z.infer<typeof personaSchema>;
export type BrainMode = Persona["brainMode"];
export type OnboardingStatus = Persona["onboardingStatus"];
export type UiTheme = Persona["uiTheme"];
export type UiBg = Persona["uiBg"];

export const faceStateSchema = z.enum([
  "idle",
  "listening",
  "thinking",
  "talking",
  "sleeping",
  "error",
  /** Agent mid-tool (maps to thinking UX with a distinct chip on Stick). */
  "tool",
  /** Plugin/brain offline — Stick shows a short offline mark. */
  "offline",
  /** Emotion subset (XiaoZhi-style moods without a 21-pack): pleased / down. */
  "happy",
  "sad",
]);

const base = z.object({
  v: z.literal(PROTOCOL_VERSION),
  id: z.string().optional(),
});

/** Stick/web PTT uplink codec. Default remains raw PCM for older clients. */
export const audioUplinkFormatSchema = z.enum(["opus", "pcm_s16le"]);
export type AudioUplinkFormat = z.infer<typeof audioUplinkFormatSchema>;

export const audioUplinkOfferSchema = z.object({
  /** Formats this client can send during PTT (preferred first). */
  formats: z.array(audioUplinkFormatSchema).min(1).max(4),
  sampleRate: z.literal(16_000).default(16_000),
  /** Opus frame duration; ignored for pcm_s16le. */
  frameDurationMs: z.union([z.literal(20), z.literal(40), z.literal(60)]).default(60),
});
export type AudioUplinkOffer = z.infer<typeof audioUplinkOfferSchema>;

export const sessionHelloSchema = base.extend({
  type: z.literal("session.hello"),
  clientId: z.string().optional(),
  kind: clientKindSchema,
  protocolVersion: z.literal(PROTOCOL_VERSION),
  locale: uiOrSpeakingLocaleField,
  appVersion: z.string().optional(),
  firmwareVersion: z.string().optional(),
  /** Stick: stable chip/MAC id (e.g. last 6 hex) so Devices can tell units apart. */
  hardwareId: z.string().min(4).max(32).optional(),
  /** Stick: hardware SKU (e.g. `stick-s3`) so Core offers the matching firmware. Omitted → `stick-s3`. */
  deviceModel: deviceModelSchema.optional(),
  authToken: z.string().optional(),
  /** Optional PTT uplink offer; omit → Core assumes pcm_s16le. */
  audioUplink: audioUplinkOfferSchema.optional(),
});

export const usageSnapshotSchema = z.object({
  resetAt: z.string().optional(),
  dayResetAt: z.string().optional(),
  blockReason: z.string().optional(),
  plan: z.enum(["trial", "subscriber"]),
  periodRemaining: z.number().int().nonnegative(),
  periodLimit: z.number().int().positive(),
  dayRemaining: z.number().int().nonnegative(),
  dayLimit: z.number().int().positive(),
  bonusTurns: z.number().int().nonnegative(),
  nearLimit: z.boolean(),
  allowed: z.boolean(),
});
export type UsageSnapshotMsg = z.infer<typeof usageSnapshotSchema>;

export const sessionWelcomeSchema = base.extend({
  type: z.literal("session.welcome"),
  buddy: personaSchema,
  capabilities: z.object({
    ota: z.boolean(),
    plugins: z.boolean(),
    billingRequired: z.boolean(),
    /** Selected PTT uplink codec for this session (default pcm_s16le). */
    audioUplink: audioUplinkFormatSchema.optional(),
  }),
  clientId: z.string(),
  usage: usageSnapshotSchema.optional(),
});

export const usageUpdatedSchema = base.extend({
  type: z.literal("usage.updated"),
  usage: usageSnapshotSchema,
});

export const pttStartSchema = base.extend({ type: z.literal("ptt.start") });
export const pttEndSchema = base.extend({ type: z.literal("ptt.end") });
export const askTextSchema = base.extend({
  type: z.literal("ask.text"),
  text: z.string().min(1).max(500),
});

export const transcriptPartialSchema = base.extend({
  type: z.literal("transcript.partial"),
  text: z.string(),
});
export const transcriptFinalSchema = base.extend({
  type: z.literal("transcript.final"),
  text: z.string(),
});

export const faceStateMessageSchema = base.extend({
  type: z.literal("face.state"),
  state: faceStateSchema,
});

export const captionLineSchema = base.extend({
  type: z.literal("caption.line"),
  text: z.string(),
  /** 0-based line index when Core paces multi-line captions. */
  index: z.number().int().nonnegative().optional(),
  total: z.number().int().positive().optional(),
});

export const personaGetSchema = base.extend({ type: z.literal("persona.get") });
export const personaSetSchema = base.extend({
  type: z.literal("persona.set"),
  persona: personaSchema.partial().omit({ buddyId: true }),
});
export const personaUpdatedSchema = base.extend({
  type: z.literal("persona.updated"),
  persona: personaSchema,
});

/** User dismisses first-run onboarding (Stick/web/iOS). */
export const onboardingSkipSchema = base.extend({
  type: z.literal("onboarding.skip"),
});

/** Stick/web reports a flash/setup wizard milestone (Core persists per hardware id). */
export const setupProgressSchema = base.extend({
  type: z.literal("setup.progress"),
  step: z.string().min(2).max(40),
  hardwareId: z.string().min(4).max(32).optional(),
});

/**
 * Wall-clock for Stick (no battery RTC). `unixSec` is UTC epoch seconds;
 * `offsetMin` is buddy quietHours.tz offset at that instant (DST-aware).
 * Stick sets UTC from unixSec and displays local = UTC + offsetMin.
 */
export const timeSyncSchema = base.extend({
  type: z.literal("time.sync"),
  unixSec: z.number().int().positive(),
  offsetMin: z.number().int().min(-14 * 60).max(14 * 60),
  tz: z.string().min(1).max(64),
});

export const approvalRequestSchema = base.extend({
  type: z.literal("approval.request"),
  approvalId: z.string(),
  pluginId: z.string(),
  summary: z.string(),
  details: z.string().optional(),
});
export const approvalRespondSchema = base.extend({
  type: z.literal("approval.respond"),
  approvalId: z.string(),
  accept: z.boolean(),
});

export const proactiveOfferSchema = base.extend({
  type: z.literal("proactive.offer"),
  text: z.string(),
});

/** Stick: following binary frames are raw PCM16 LE mono until `audio.stream.end`. */
export const audioStreamSchema = base.extend({
  type: z.literal("audio.stream"),
  sampleRate: z.number().int().positive().default(16_000),
  format: z.literal("pcm_s16le").default("pcm_s16le"),
  /** Optional caption-pace hint until `audio.stream.end` carries the real duration. */
  durationMs: z.number().int().nonnegative().optional(),
});
export const audioStreamEndSchema = base.extend({
  type: z.literal("audio.stream.end"),
  /** Total playback length for caption pacing (ms). */
  durationMs: z.number().int().nonnegative().optional(),
});

export const PAIRING_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const PAIRING_CODE_LENGTH = 10;

// Firmware 0.3.118 issued 12 hexadecimal characters with the same socket binding.
const legacyPairingCode = /^[0-9A-F]{12}$/;
const pairingCode = new RegExp(`^[${PAIRING_CODE_ALPHABET}]{${PAIRING_CODE_LENGTH}}$`);
export const pairingCodeSchema = z.string().refine(code => pairingCode.test(code) || legacyPairingCode.test(code), {
  message: "Invalid pairing code",
});

export function normalizePairingCodeInput(value: string): string {
  return value.replace(/[\s-]+/g, "").toUpperCase();
}

export const pairOfferSchema = base.extend({
  type: z.literal("pair.offer"),
  code: pairingCodeSchema,
  hardwareId: z.string().min(4).max(32).optional(),
});
export const pairStartSchema = base.extend({
  type: z.literal("pair.start"),
  code: pairingCodeSchema,
  hardwareId: z.string().min(4).max(32).optional(),
  deviceModel: deviceModelSchema.optional(),
});
export const pairConfirmSchema = base.extend({
  type: z.literal("pair.confirm"),
  hardwareId: z.string().min(4).max(32).optional(),
});
export const pairChallengeSchema = base.extend({
  type: z.literal("pair.challenge"),
  message: z.string(),
});
/** Web claimed this Stick's code — show “press button” on device. */
export const pairClaimedSchema = base.extend({
  type: z.literal("pair.claimed"),
  message: z.string(),
});
export const pairSuccessSchema = base.extend({
  type: z.literal("pair.success"),
  clientId: z.string(),
  deviceToken: z.string(),
});

export const firmwareCheckSchema = base.extend({
  type: z.literal("firmware.check"),
  currentVersion: z.string(),
  deviceModel: deviceModelSchema.optional(),
});
export const firmwareOfferSchema = base.extend({
  type: z.literal("firmware.offer"),
  available: z.boolean(),
  version: z.string().optional(),
  size: z.number().optional(),
  sha256: z.string().optional(),
  url: z.string().url().optional(),
  /** Ed25519 signature over the raw SHA-256 digest (base64url, no padding). */
  sig: z.string().min(1).optional(),
});
export const firmwareProgressSchema = base.extend({
  type: z.literal("firmware.progress"),
  percent: z.number().min(0).max(100),
});
export const firmwareResultSchema = base.extend({
  type: z.literal("firmware.result"),
  ok: z.boolean(),
  version: z.string().optional(),
  error: z.string().optional(),
});

export const clientHeartbeatSchema = base.extend({
  type: z.literal("client.heartbeat"),
  batteryPct: z.number().min(0).max(100).optional(),
  rssi: z.number().optional(),
  /** Battery measurement (Stick): raw voltage is finer than the percentage. */
  batteryMv: z.number().int().min(0).max(6000).optional(),
  usb: z.boolean().optional(),
  charging: z.boolean().optional(),
  uptimeS: z.number().int().min(0).optional(),
  /** Seconds the screen was on since boot. */
  screenOnS: z.number().int().min(0).optional(),
  /** boot | wake (from deep sleep) | tick | sleep (about to deep sleep) */
  event: z.enum(["boot", "wake", "tick", "sleep"]).optional(),
  /** Stick on-die °C from ESP32 temperatureRead (optional). */
  tempC: z.number().optional(),
});
/** Stick IMU gesture — Core may speak an unbilled reactive line. */
export const clientMotionSchema = base.extend({
  type: z.literal("client.motion"),
  kind: z.enum(["shake"]),
});
export const clientRevokeSchema = base.extend({
  type: z.literal("client.revoke"),
  reason: z.string().optional(),
});

export const errorSchema = base.extend({
  type: z.literal("error"),
  code: z.string(),
  message: z.string(),
});

export const clientMessageSchema = z.discriminatedUnion("type", [
  sessionHelloSchema,
  pttStartSchema,
  pttEndSchema,
  askTextSchema,
  personaGetSchema,
  personaSetSchema,
  onboardingSkipSchema,
  setupProgressSchema,
  approvalRespondSchema,
  pairOfferSchema,
  pairStartSchema,
  pairConfirmSchema,
  firmwareCheckSchema,
  firmwareProgressSchema,
  firmwareResultSchema,
  clientHeartbeatSchema,
  clientMotionSchema,
]);

export const serverMessageSchema = z.discriminatedUnion("type", [
  sessionWelcomeSchema,
  transcriptPartialSchema,
  transcriptFinalSchema,
  faceStateMessageSchema,
  captionLineSchema,
  personaUpdatedSchema,
  timeSyncSchema,
  approvalRequestSchema,
  proactiveOfferSchema,
  audioStreamSchema,
  audioStreamEndSchema,
  base.extend({ type: z.literal("pair.offer.ready") }),
  pairChallengeSchema,
  pairClaimedSchema,
  pairSuccessSchema,
  firmwareOfferSchema,
  clientRevokeSchema,
  usageUpdatedSchema,
  errorSchema,
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;

export function parseClientMessage(data: unknown): ClientMessage {
  return clientMessageSchema.parse(data);
}

export function parseServerMessage(data: unknown): ServerMessage {
  return serverMessageSchema.parse(data);
}
