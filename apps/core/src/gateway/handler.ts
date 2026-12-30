import { abuse, abuseKey } from "../util/abuse.js";
import type { Env } from "@yapbuddy/config";
import {
  PROTOCOL_VERSION,
  clientMessageSchema,
  normalizeDeviceModel,
  type ClientMessage,
} from "@yapbuddy/protocol";
import type { WebSocket } from "ws";
import { and, eq, gt } from "drizzle-orm";
import { session as authSession } from "../db/auth-schema.js";
import type { Db } from "../db/client.js";
import { AccountService } from "../services/accounts.js";
import { sessionCurrent } from "./stickPrivacy.js";
import { privateFirmware, UPDATE_TIMEOUT_MS } from "./privateFirmware.js";
import { askConsent, privatePersona, privateTurn, stickIdentity } from "./independent.js";
import { usageSpeech } from "../services/usageSpeech.js";
import { BillingService, type UsageSnapshot, type TurnReservation } from "../services/billing.js";
import { ClientRegistry, StickLimitError } from "../services/clients.js";
import { FirmwareService, semverNewer } from "../services/firmware.js";
import { MemoryService } from "../services/memory.js";
import {
  assignCharacterById,
  buddyToPersona,
  getAccountBrain,
  getBuddyForAccount,
  updateClientPersona,
} from "../services/persona.js";
import { parseBuddySwitchArgs, resolveBuddySwitch } from "../services/buddySwitch.js";
import type { PluginSessionHub } from "../agents/pluginSession.js";
import {
  beginOnboarding,
  handleOnboardingTurn,
  onboardingActive,
  skipOnboarding,
} from "../services/onboarding.js";
import { deliverStickFirmwareOffer, pushSpeakToStick } from "../services/stickPush.js";
import { playWavOnSession } from "../services/stickAudio.js";
import type { VoicePipeline } from "../voice/pipeline.js";
import { PluginRuntime } from "../plugins/runtime.js";
import type { AgentRuntime } from "../agents/runtime.js";
import { agentFillerLine } from "../voice/agentFiller.js";
import { deslopSpeech, stripAudioTags } from "../voice/deslop.js";
import {
  precheckAssistantReply,
  precheckUserSpeech,
  refusalLine,
  sanitizeUserText,
} from "../voice/safety.js";
import { SessionHub, STICK_STALE_SWEEP_MS, type LiveSession } from "./sessions.js";
import { batteryAlert, batteryLine, shouldWarnBattery } from "../jobs/battery.js";
import { SHAKE_COOLDOWN_MS, shakeLine } from "../jobs/motion.js";
import { otaUpdatedLine } from "../jobs/otaAnnounce.js";
import { FOLLOW_UP_DELAY_MS, followUpLine, isQuietHours } from "../jobs/proactive.js";
import { clientIp } from "../util/clientIp.js";
import { hostedGeoDenied, trustedCountryFromHeaders } from "../services/geoDeny.js";
import { keepPendingOtaAfterFailedDelivery } from "../services/otaBattery.js";
import { FLOOD, floodKey, rateOk } from "../util/rateLimit.js";
import { timeSyncPayload } from "../util/tz.js";
import { pickSpeak, speakLang } from "../voice/speakLang.js";

export { clientIp };

/** Pair attempts allowed per IP per window, so 6-digit codes can't be guessed. */
const PAIR_FAILS_PER_IP = 10;
const PAIR_FAIL_WINDOW_MS = 10 * 60 * 1000;
const pairFails = new Map<string, { count: number; until: number }>();
export const rateKey = floodKey;

/**
 * Which anonymous socket to drop after `ip` added one. An address over its own cap loses its
 * oldest; a full pool takes the oldest from the address holding the most. So one busy address
 * can't push out another's single pairing Stick.
 */
export function anonymousVictim<T>(open: Map<T, string>, ip: string): T | undefined {
  const count = new Map<string, number>();
  for (const address of open.values()) count.set(address, (count.get(address) ?? 0) + 1);
  let from = ip;
  if ((count.get(ip) ?? 0) <= MAX_ANONYMOUS_PER_IP) {
    if (open.size <= MAX_ANONYMOUS_SOCKETS) return undefined;
    from = [...count].reduce((most, next) => (next[1] > most[1] ? next : most))[0];
  }
  return [...open].find(([, address]) => address === from)?.[0];
}

export function pairBlocked(ip: string, now = Date.now()): boolean {
  const record = pairFails.get(rateKey(ip));
  return Boolean(record && record.until > now && record.count >= PAIR_FAILS_PER_IP);
}

export function notePairFail(ip: string, now = Date.now()): void {
  const key = rateKey(ip);
  const record = pairFails.get(key);
  if (record && record.until > now) {
    record.count++;
    return;
  }
  if (pairFails.size >= 4096) {
    for (const [address, entry] of pairFails) if (entry.until <= now) pairFails.delete(address);
    if (pairFails.size >= 4096) pairFails.delete(pairFails.keys().next().value!);
  }
  pairFails.set(key, { count: 1, until: now + PAIR_FAIL_WINDOW_MS });
}

/** Slots for sockets with no session yet (including unpaired Sticks), in total and per address. */
export const MAX_ANONYMOUS_PER_IP = 5;
export const MAX_ANONYMOUS_SOCKETS = 200;
const MAX_HOLD_MS = 30_000;
const MAX_AUDIO_BYTES = 16_000 * 2 * 30 + 44;
const MAX_AUDIO_FRAMES = 1600;
const MAX_QUEUE_BYTES = 2 * 1024 * 1024;
const MAX_QUEUE_FRAMES = 256;
const MAX_TOTAL_QUEUE_BYTES = 64 * 1024 * 1024;
const MAX_ACTIVE_HOLDS = 64;
const MAX_OPUS_PACKET_BYTES = 8192;

/** Same origins the HTTP API allows for CORS. */
export function isAppOrigin(origin: string | undefined, appUrl: string, dev = false): boolean {
  if (!origin) return false;
  const allowed = (dev ? [appUrl, "http://localhost:3010", "http://127.0.0.1:3010"] : [appUrl]).map((u) => {
    try {
      return new URL(u).origin;
    } catch {
      return "";
    }
  });
  return allowed.includes(origin);
}

function toUsageMsg(u: UsageSnapshot) {
  return {
    plan: u.plan,
    resetAt: u.resetAt,
    dayResetAt: u.dayResetAt,
    blockReason: u.blockReason,
    periodRemaining: u.periodRemaining === Number.MAX_SAFE_INTEGER ? 999999 : u.periodRemaining,
    periodLimit: u.periodLimit === Number.MAX_SAFE_INTEGER ? 999999 : u.periodLimit,
    dayRemaining: u.dayRemaining === Number.MAX_SAFE_INTEGER ? 999999 : u.dayRemaining,
    dayLimit: u.dayLimit === Number.MAX_SAFE_INTEGER ? 999999 : u.dayLimit,
    bonusTurns: u.bonusTurns,
    nearLimit: u.nearLimit,
    allowed: u.allowed,
  };
}

export function attachGateway(opts: {
  wss: { on: (ev: string, cb: (ws: WebSocket, req: import("node:http").IncomingMessage) => void) => void };
  db: Db;
  env: Env;
  voice: VoicePipeline;
  hub: SessionHub;
  /** Unpaired Stick code → socket (Devices claim nudges “press button”). */
  pairOffers?: import("./pairOffers.js").PairOfferHub;
  clients: ClientRegistry;
  accounts: AccountService;
  memory: MemoryService;
  firmware: FirmwareService;
  plugins: PluginRuntime;
  billing: BillingService;
  agents: AgentRuntime;
  /** Hermes/OpenClaw plugin online status for buddy brain self-knowledge. */
  pluginSessions?: PluginSessionHub;
  /** Daily Stick briefs — flush queued pings on welcome when Stick was offline. */
  proactive?: import("../services/proactive.js").ProactiveService;
  /** Better Auth, for web sessions over WebSocket. */
  auth?: import("../auth/better-auth.js").YapBuddyAuth;
  /** Personal ledger (30-day wipe) for buddy-brain voice tools. */
  ledger?: import("../services/ledger.js").LedgerService;
}) {
  const {
    hub,
    pairOffers,
    clients,
    accounts,
    memory,
    firmware,
    voice,
    plugins,
    billing,
    agents,
    pluginSessions,
    proactive,
    ledger,
  } = opts;

  // shortcut: in memory, so a Core restart may repeat the current level once; persist if that annoys.
  const activeHolds = new Map<string, number>();
  let totalHolds = 0;
  let totalQueuedBytes = 0;
  const batteryAnnounced = new Map<string, number>();
  const shakeLastAt = new Map<string, number>();
  const shakeLastIndex = new Map<string, number>();
  /** Last time.sync push per Stick session — refresh offset for DST / drift. */
  const timeSyncAt = new Map<string, number>();
  /** Throttle pending_ota re-offers while Stick stays connected mid-session. */
  const otaRedeliverAt = new Map<string, number>();

  // Power-off / CF half-open: Stick stops heartbeating; terminate so Devices goes Offline.
  setInterval(() => {
    hub.sweepStaleSticks();
  }, STICK_STALE_SWEEP_MS).unref();

  function pushTimeSyncLive(live: LiveSession, timeZone: string) {
    hub.send(live, { v: PROTOCOL_VERSION, type: "time.sync", ...timeSyncPayload(timeZone) });
    timeSyncAt.set(live.clientId, Date.now());
  }

  /** Stick says its battery is low (50/25/10%). Not billed; waits out quiet hours and conversation. */
  async function warnBattery(live: LiveSession, pct: number) {
    const clientId = live.clientId;
    const before = batteryAnnounced.get(clientId);
    const next = batteryAlert(before, pct);
    if (!next.speak) return void batteryAnnounced.set(clientId, next.announced);
    const free = () =>
      shouldWarnBattery({
        charging: live.charging,
        turnInProgress: live.turnInProgress,
        busyUntil: live.busyUntil,
      });
    const buddy = await getBuddyForAccount(opts.db, live.accountId);
    if (!buddy) return;
    const persona = buddyToPersona(buddy);
    if (!free() || isQuietHours(persona)) return; // retried on a later heartbeat

    batteryAnnounced.set(clientId, next.announced);
    const text = batteryLine(persona.speakingLanguage, pct);
    if (!free()) return void batteryAnnounced.delete(clientId);
    const { pushSpeakToStick } = await import("../services/stickPush.js");
    const { durationMs } = await pushSpeakToStick({
      hub,
      voice,
      live,
      persona,
      text,
    });
    if (!durationMs) return;
    live.busyUntil = Date.now() + durationMs + 1000;
    await memory.appendTurn(live.accountId, live.buddyId, "assistant", text);
    console.log(JSON.stringify({ msg: "battery_alert", clientId, pct }));
  }

  /** Stick shake → varied unbilled line (same delivery path as Devices nudge). */
  async function reactShake(live: LiveSession) {
    const clientId = live.clientId;
    const now = Date.now();
    const last = shakeLastAt.get(clientId) ?? 0;
    if (now - last < SHAKE_COOLDOWN_MS) {
      console.log(JSON.stringify({ msg: "shake_skip", reason: "cooldown", clientId }));
      return;
    }
    const free = () =>
      shouldWarnBattery({
        turnInProgress: live.turnInProgress,
        busyUntil: live.busyUntil,
        now: Date.now(),
      });
    // User-initiated (like PTT) — do not gate on quiet hours; only skip when mid-turn/busy.
    if (!free()) {
      console.log(
        JSON.stringify({
          msg: "shake_skip",
          reason: "busy",
          clientId,
          turnInProgress: !!live.turnInProgress,
          busyUntil: live.busyUntil ?? null,
        }),
      );
      return;
    }
    const buddy = await getBuddyForAccount(opts.db, live.accountId);
    if (!buddy) return;
    const persona = buddyToPersona(buddy);

    if (billing.meteringEnabled() && !(await billing.assertCanTalk(live.accountId,clientId)).allowed) return;
    shakeLastAt.set(clientId, now);
    const { text, index } = shakeLine(persona.speakingLanguage, shakeLastIndex.get(clientId));
    shakeLastIndex.set(clientId, index);
    // Gag: shaking a female buddy briefly knocks her voice down an octave (male TTS).
    const { shakeSpeakPersona } = await import("../jobs/motion.js");
    const speakAs = shakeSpeakPersona(persona);
    const { pushSpeakToStick } = await import("../services/stickPush.js");
    const { durationMs } = await pushSpeakToStick({
      hub,
      voice,
      live,
      persona: speakAs,
      text,
    });
    if (!durationMs) return;
    live.busyUntil = Date.now() + durationMs + 1000;
    await memory.appendTurn(live.accountId, live.buddyId, "assistant", text);
    console.log(JSON.stringify({ msg: "shake_react", clientId, index }));
  }

  /** socket → client address, oldest first. */
  const anonymous = new Map<import("ws").WebSocket, string>();
  opts.wss.on("connection", (ws, req) => {
    let session: LiveSession | null = null;
    ws.on("error", () => ws.terminate());
    const socketIp = floodKey(clientIp(req.socket.remoteAddress, req.headers["x-forwarded-for"]));
    anonymous.set(ws, socketIp);
    const banKey = abuseKey(socketIp, req.headers["sec-fetch-site"]);
    const victim = anonymousVictim(anonymous, anonymous.get(ws)!);
    if (victim) {
      anonymous.delete(victim);
      victim.terminate();
    }
    let queuedBytes = 0;
    let queuedFrames = 0;
    let audioBytes = 0;
    let decodedBytes = 0;
    let hold: ReturnType<typeof setTimeout> | undefined;
    let webSessionId: string | undefined;
    let sessionCheck: ReturnType<typeof setInterval> | undefined;

    function clearHold() {
      if (!hold) return;
      clearTimeout(hold);
      hold = undefined;
      totalHolds--;
      if (!session) return;
      const remaining = (activeHolds.get(session.accountId) ?? 1) - 1;
      if (remaining > 0) activeHolds.set(session.accountId, remaining);
      else activeHolds.delete(session.accountId);
    }

    function discardHold() {
      clearHold();
      if (!session) return;
      session.audioChunks = [];
      session.liveStt?.close();
      session.liveStt = undefined;
      session.opusDecoder?.close();
      session.opusDecoder = undefined;
    }

    async function webSessionCurrent() {
      if (!webSessionId) return ws.readyState === ws.OPEN;
      const [row] = await opts.db.select({ id: authSession.id }).from(authSession)
        .where(and(eq(authSession.id, webSessionId), gt(authSession.expiresAt, new Date())));
      if (!row) ws.close(1008, "session expired");
      return Boolean(row) && ws.readyState === ws.OPEN;
    }
    /** Per-socket key for JSON control-frame flood limit (binary audio excluded). */
    const connFloodKey = `${socketIp}:${Math.random().toString(36).slice(2, 10)}`;

    const send = (msg: object) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ v: PROTOCOL_VERSION, ...msg }));
    };

    // Serialize handlers per connection — concurrent runSpokenTurn races audioChunks / face.
    let msgChain: Promise<void> = Promise.resolve();

    async function webEmail(authToken?: string): Promise<string | null> {
      // Cookies ride along on cross-site WebSocket upgrades: only trust them from our own pages.
      if (opts.auth && isAppOrigin(req.headers.origin, opts.env.APP_URL, opts.env.NODE_ENV !== "production")) {
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
        const s = await opts.auth.api.getSession({ headers }).catch(() => null);
        if (s?.user?.email && s.session?.id) {
          webSessionId = s.session.id;
          return s.user.email.toLowerCase();
        }
      }
      return opts.env.ALLOW_DEV_LOGIN === "1" ? authToken || "dev@localhost" : null;
    }

    let privateHold = false;
    ws.on("message", (data, isBinary) => {
      const size = Array.isArray(data)
        ? data.reduce((sum, part) => sum + part.byteLength, 0)
        : data.byteLength;
      const limit = FLOOD.wsText;
      if (!isBinary && !rateOk(limit.name, connFloodKey, limit.max, limit.windowMs)) {
        abuse.record(banKey, "rate_limited", "ws");
        ws.terminate();
        return;
      }
      if (abuse.retryAfter(banKey) ||
          queuedFrames >= MAX_QUEUE_FRAMES || queuedBytes + size > MAX_QUEUE_BYTES ||
          totalQueuedBytes + size > MAX_TOTAL_QUEUE_BYTES) {
        ws.terminate();
        return;
      }
      queuedBytes += size;
      totalQueuedBytes += size;
      queuedFrames++;
      // Snapshot at receipt, before queuing behind a slow disclosure or handshake.
      const readyForPrivateInput = session?.independentProfileId && session.disclosureSent;
      const receivedAt = performance.now();
      msgChain = msgChain
        .then(async () => {
          try {
            if (abuse.retryAfter(banKey)) {
              ws.terminate();
              return;
            }
            if (session?.privateAnnouncement) await session.privateAnnouncement;
            if (ws.readyState !== ws.OPEN) return;
            if (session) hub.touch(session);
            if (isBinary) {
              if (!session || !hold) return;
              if (session.independentProfileId && !privateHold) return;
              const frame = Buffer.from(data as Buffer);
              audioBytes += frame.length;
              if (audioBytes > MAX_AUDIO_BYTES || session.audioChunks.length >= MAX_AUDIO_FRAMES ||
                  (session.audioUplink === "opus" && frame.length > MAX_OPUS_PACKET_BYTES)) {
                discardHold();
                ws.close(1008, "audio limit");
                return;
              }
              session.audioChunks.push(frame);
              if (session.audioUplink === "opus") {
                if (!session.opusDecoder) {
                  const { OpusUplinkDecoder } = await import("../voice/opus.js");
                  session.opusDecoder = new OpusUplinkDecoder();
                }
                const pcm = await session.opusDecoder.decodeFrame(frame);
                decodedBytes += pcm?.length ?? 0;
                if (decodedBytes > MAX_AUDIO_BYTES) {
                  discardHold();
                  ws.close(1008, "audio limit");
                  return;
                }
                if (hold && pcm?.length) session.liveStt?.write(pcm);
              } else {
                session.liveStt?.write(frame);
              }
              return;
            }
            let raw: unknown;
            try {
              raw = JSON.parse(String(data));
            } catch {
              abuse.record(banKey, "malformed", "ws");
              send({ type: "error", code: "bad_message", message: "invalid message" });
              return;
            }
            const parsed = clientMessageSchema.safeParse(raw);
            if (!parsed.success) {
              const type = (raw as { type?: unknown } | null)?.type;
              const known = clientMessageSchema.options.some((o) => o.shape.type.value === type);
              if (typeof type === "string" && !known) {
                console.log(JSON.stringify({ msg: "unknown_message_type", type }));
              } else {
                console.warn(JSON.stringify({ msg: "bad_message", error: parsed.error.message }));
                abuse.record(banKey, "malformed", "ws");
                send({ type: "error", code: "bad_message", message: "invalid message" });
              }
              return;
            }
            if (session && !await webSessionCurrent()) return;
            if (session?.independentProfileId) {
              if (parsed.data.type === "ptt.start") {
                privateHold = Boolean(readyForPrivateInput);
                if (!privateHold) return;
                session.privateHoldAt = receivedAt;
              } else if (parsed.data.type === "ptt.end") {
                if (!privateHold) {
                  send({ type: "face.state", state: "idle" });
                  return;
                }
                privateHold = false;
              }
            }
            await handleMessage(parsed.data);
          } catch (err) {
            if (ws.readyState !== ws.OPEN) return;
            // Details stay in the log; the Stick gets a code it can localize and goes back to idle.
            console.error(
              JSON.stringify({
                msg: "turn_failed",
                clientId: session?.clientId,
                error: session?.independentProfileId ? "private_turn_failed" : err instanceof Error ? (err.stack ?? err.message) : String(err),
              }),
            );
            // Mid-stream TTS failure: close PCM mode or Stick feeds the next WAV as raw PCM.
            if (session?.pcmStreamOpen) {
              send({ type: "audio.stream.end", durationMs: 0 });
              session.pcmStreamOpen = false;
            }
            send({ type: "error", code: "turn_failed", message: "Conversation temporarily unavailable. Please try again." });
            send({ type: "face.state", state: "idle" });
          }
        })
        .catch(() => undefined)
        .finally(() => {
          queuedBytes -= size;
          totalQueuedBytes -= size;
          queuedFrames--;
        });
    });

    ws.on("close", () => {
      anonymous.delete(ws);
      clearInterval(sessionCheck);
      discardHold();
      pairOffers?.clear(ws);
      if (session) {
        clearFollowUp(session);
        session.liveStt?.close();
        hub.remove(session);
      }
    });

    function clearFollowUp(live: LiveSession) {
      if (live.followUpTimer) {
        clearTimeout(live.followUpTimer);
        live.followUpTimer = null;
      }
    }

    /**
     * Stick only: if the human stays quiet after a reply, nudge once after
     * FOLLOW_UP_DELAY_MS (15 min). Not billed. No re-schedule after the nudge.
     */
    function scheduleFollowUp(live: LiveSession, persona: import("@yapbuddy/protocol").Persona) {
      clearFollowUp(live);
      if (live.kind !== "stick") return;
      if (persona.proactivePerDay <= 0) return;
      live.followUpTimer = setTimeout(() => {
        live.followUpTimer = null;
        void runFollowUp(live).catch((err) => {
          console.warn(JSON.stringify({ msg: "follow_up_failed", error: String(err) }));
        });
      }, FOLLOW_UP_DELAY_MS);
    }

    async function runFollowUp(live: LiveSession) {
      if (live.ws.readyState !== live.ws.OPEN) return;
      if (live.kind !== "stick") return;
      if (live.turnInProgress || Date.now() < (live.busyUntil ?? 0)) return;
      const buddy = await getBuddyForAccount(opts.db, live.accountId);
      if (!buddy) return;
      const persona = buddyToPersona(buddy);
      if (persona.proactivePerDay <= 0) return;
      if (isQuietHours(persona)) return;

      if (billing.meteringEnabled()) {
        const gate = await billing.assertCanTalk(live.accountId, live.clientId);
        if (!gate.allowed || !opts.proactive ||
            await opts.proactive.sentTodayFor(buddy) >= Math.min(persona.proactivePerDay, gate.tier === "plus" ? 6 : 3)) return;
      }
      if (billing.owner && !await billing.owner.admit(true)) return;
      const text = followUpLine(persona);
      const audio = await voice.speakLine(persona, text);
      if (!await sessionCurrent(opts.db, live) || live.turnInProgress) return;
      if (billing.meteringEnabled() && !await opts.proactive!.claimSend(buddy, "followup")) return;
      const { durationMs } = await pushSpeakToStick({
        hub,
        voice,
        live,
        persona,
        text, audio,
      });
      if (!durationMs) return;
      live.busyUntil = Date.now() + durationMs + 1000;
      await memory.appendTurn(live.accountId, live.buddyId, "assistant", text);
      console.log(
        JSON.stringify({
          msg: "follow_up_sent",
          accountId: live.accountId,
          clientId: live.clientId,
        }),
      );
    }

    async function persistExchange(live: LiveSession, transcript: string, reply: string) {
      return opts.db.transaction(async tx => {
        if (!await sessionCurrent(tx, live, true)) return false;
        const turns = new MemoryService(tx);
        await turns.appendTurn(live.accountId, live.buddyId, "user", transcript);
        await turns.appendTurn(live.accountId, live.buddyId, "assistant", reply);
        return true;
      });
    }

    async function runSpokenTurn(
      live: LiveSession,
      input: { audio?: Buffer; text?: string; liveStt?: LiveSession["liveStt"] },
    ) {
      let hold: TurnReservation | undefined;
      const turnT0 = Date.now();
      clearFollowUp(live);
      live.turnInProgress = true;
      try {
      if (
        hostedGeoDenied(
          opts.env.DEPLOY_MODE,
          trustedCountryFromHeaders(req.headers as { [key: string]: string | string[] | undefined }),
        )
      ) {
        input.liveStt?.close();
        hub.send(live, {
          v: PROTOCOL_VERSION,
          type: "error",
          code: "geo_restricted",
          message: "geo_restricted",
        });
        return;
      }
      if (!live.independentProfileId) hold = await billing.reserveTurn(live.accountId, [live]);
      let usageGate = hold?.usage ?? await billing.assertCanTalk(live.accountId, live.clientId);
      if (live.independentProfileId) {
        if (!input.audio) return;
        hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "thinking" });
        const outcome = await privateTurn({ db: opts.db, hub, live, voice, billing }, input.audio, usageGate);
        if (outcome) usageGate = outcome;
        if (!outcome || usageGate.allowed) {
          hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "idle" });
          return;
        }
      }
      if (!usageGate.allowed) {
        input.liveStt?.close();
        hub.send(live, {
          v: PROTOCOL_VERSION,
          type: "error",
          code: usageGate.blockReason ?? "billing_required",
          message: billing.owner ? "Check voice configuration, pause and turn limits in Server."
            : usageGate.blockReason ?? "billing_required",
        });
        hub.send(live, {
          v: PROTOCOL_VERSION,
          type: "face.state",
          state: "idle",
        });
        if (billing.meteringEnabled()) {
          hub.send(live, {
            v: PROTOCOL_VERSION,
            type: "usage.updated",
            usage: toUsageMsg(usageGate),
          });
        }
        return;
      }

      hub.send(live, {
        v: PROTOCOL_VERSION,
        type: "face.state",
        state: "thinking",
      });
      const buddy = await getBuddyForAccount(opts.db, live.accountId);
      if (!buddy) {
        input.liveStt?.close();
        hub.send(live, {
          v: PROTOCOL_VERSION,
          type: "error",
          code: "no_buddy",
          message: "buddy missing",
        });
        hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "idle" });
        return;
      }
      const brain = await getAccountBrain(opts.db, live.accountId);
      let persona = {
        ...buddyToPersona(buddy),
        brainBackend: brain.backend,
        brainDirection: brain.direction,
      };
      // Prefer active buddy after a mid-session character switch.
      if (live.buddyId !== persona.buddyId) {
        live.buddyId = persona.buddyId;
      }
      const ctx = await memory.getContext(live.accountId, live.buddyId);
      const history = ctx.recentTurns.map((t) => ({
        role: t.role as "user" | "assistant",
        content: t.text,
      }));

      const onProgress = async (event: {
        type: "searching";
        text: string;
        audio: Buffer;
      }) => {
        if (event.type !== "searching") return;
        hub.send(live, {
          v: PROTOCOL_VERSION,
          type: "face.state",
          state: "talking",
        });
        const { streamCaptions, captionChunks, captionMaxLenForUiTheme } = await import("./captions.js");
        const { wavDurationMs } = await import("../voice/wav.js");
        if (live.kind === "stick") {
          const lines = captionChunks(event.text, captionMaxLenForUiTheme(persona.uiTheme));
          for (let i = 0; i < lines.length; i++) {
            hub.send(live, {
              v: PROTOCOL_VERSION,
              type: "caption.line",
              text: lines[i]!,
              index: i,
              total: lines.length,
            });
          }
          await playWavOnSession(hub, live, event.audio);
        } else {
          hub.sendBinary(live, event.audio);
          await streamCaptions(event.text, (m) => hub.send(live, m), {
            durationMs: wavDurationMs(event.audio),
          });
        }
        hub.send(live, {
          v: PROTOCOL_VERSION,
          type: "face.state",
          state: "thinking",
        });
      };

      // Live STT already heard the hold; batch STT covers errors and empty results.
      const tStt = Date.now();
      let transcript = input.text ?? "";
      if (!input.text) {
        transcript = (await input.liveStt?.finish().catch((err) => {
          console.warn(JSON.stringify({ msg: "live_stt_failed", error: String(err) }));
          return "";
        })) ?? "";
        transcript ||= await voice.transcribe(
          input.audio?.length ? input.audio : Buffer.from("silence"),
          persona.speakingLanguage,
        );
      }
      if (!await sessionCurrent(opts.db, live)) return;
      const sttMs = input.text ? 0 : Date.now() - tStt;

      // Nothing heard: say so on screen; no LLM, memory or billing.
      if (!transcript.trim()) {
        console.log(JSON.stringify({ msg: "no_speech", clientId: live.clientId, sttMs }));
        hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "idle" });
        const hint = pickSpeak(persona.speakingLanguage, {
          en: "didn't catch that",
          pl: "nie słyszę, powtórz",
          fr: "je n'ai pas entendu, répète",
          es: "no te escuché, repite",
        });
        hub.send(live, { v: PROTOCOL_VERSION, type: "error", code: "no_speech", message: hint });
        return;
      }

      // First-run onboarding (name → city → likes) — Stick, web, agent mode share this.
      const onboard = await handleOnboardingTurn(opts.db, live.buddyId, transcript, persona);
      if (onboard) {
        const replyText = stripAudioTags(deslopSpeech(onboard.replyText));
        const audio = await voice.speakLine(onboard.persona, replyText);
        if (!await persistExchange(live, sanitizeUserText(transcript), replyText)) return;
        hub.fanoutAccount(live.accountId, {
          v: PROTOCOL_VERSION,
          type: "persona.updated",
          persona: onboard.persona,
        });
        hub.send(live, { v: PROTOCOL_VERSION, type: "transcript.final", text: sanitizeUserText(transcript) });
        hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "talking" });
        const { streamCaptions } = await import("./captions.js");
        const { wavDurationMs } = await import("../voice/wav.js");
        if (live.kind === "stick") {
          const { captionChunks, captionMaxLenForUiTheme } = await import("./captions.js");
          const lines = captionChunks(replyText, captionMaxLenForUiTheme(onboard.persona.uiTheme));
          for (let i = 0; i < lines.length; i++) {
            hub.send(live, {
              v: PROTOCOL_VERSION,
              type: "caption.line",
              text: lines[i]!,
              index: i,
              total: lines.length,
            });
          }
          await playWavOnSession(hub, live, audio);
        } else {
          hub.sendBinary(live, audio);
          await streamCaptions(replyText, (m) => hub.send(live, m), {
            durationMs: wavDurationMs(audio),
            uiTheme: onboard.persona.uiTheme,
          });
        }
        hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "idle" });
        if (billing.meteringEnabled() && live.ws.readyState === live.ws.OPEN && audio.length) {
          await hold!.finish();
        }
        console.log(
          JSON.stringify({
            msg: "onboarding_turn",
            accountId: live.accountId,
            status: onboard.persona.onboardingStatus,
          }),
        );
        return;
      }

      let result: import("../voice/types.js").VoicePipelineResult;

      const balance = billing.meteringEnabled() ? usageSpeech(transcript, persona.speakingLanguage, usageGate) : null;
      if (balance) {
        const audio = await voice.speakLine(persona, balance);
        result = { transcript, replyText: balance, audio, ttfaMs: sttMs, metrics: { sttMs, llmMs: 0, ttsMs: 0 } };
      } else if (brain.backend !== "buddy") {
        const agentBackend = brain.backend;
        const oneWay = brain.direction === "one_way" || agentBackend === "webhook";
        const clean = sanitizeUserText(transcript);
        const lang = speakLang(persona.speakingLanguage);
        const hit = await precheckUserSpeech({
          text: clean,
          openaiApiKey: opts.env.OPENAI_API_KEY,
        });
        if (hit.blocked) {
          const kind =
            hit.reason === "injection"
              ? "injection"
              : hit.reason === "forbidden"
                ? "forbidden"
                : "moderation";
          const replyText = refusalLine(lang, kind, hit.forbiddenCategory);
          const audio = await voice.speakLine(persona, replyText);
          result = {
            transcript: clean,
            replyText,
            audio,
            ttfaMs: sttMs,
            metrics: { sttMs, llmMs: 0, ttsMs: 0 },
          };
        } else {
          // One-way delivery is a short POST + local ack — no "thinking" filler.
          if (!oneWay) {
            const fillerText = stripAudioTags(deslopSpeech(agentFillerLine(persona)));
            const fillerAudio = await voice.speakLine(persona, fillerText);
            await onProgress({ type: "searching", text: fillerText, audio: fillerAudio });
          }
          const t1 = Date.now();
          const { userProfileFromBuddy } = await import("../services/onboarding.js");
          const profile = userProfileFromBuddy(buddy);
          if (!await sessionCurrent(opts.db, live)) return;
          const agentReply = await agents.completeTurn({
            transcript: clean,
            persona,
            profile,
            accountId: live.accountId,
            buddyId: live.buddyId,
            backend: agentBackend,
            direction: brain.direction,
            webhook: { url: brain.webhookUrl, secret: brain.webhookSecret },
            creds: brain,
          });
          const llmMs = Date.now() - t1;
          // Core-authored acks skip the output moderation round-trip.
          const out = agentReply.local
            ? { blocked: false }
            : await precheckAssistantReply({
                text: agentReply.replyText,
                openaiApiKey: opts.env.OPENAI_API_KEY,
              });
          const { SPOKEN_MAX_CHARS, capSpokenReply } = await import("../voice/deslop.js");
          // Stick captions + TTS — keep audio tags for ElevenLabs; strip for display/memory.
          const spoken = out.blocked
            ? refusalLine(lang, "moderation")
            : capSpokenReply(deslopSpeech(agentReply.replyText), {
                maxChars: SPOKEN_MAX_CHARS,
              });
          const replyText = stripAudioTags(spoken);
          const t2 = Date.now();
          const audio = await voice.speakLine(persona, spoken);
          const ttsMs = Date.now() - t2;
          result = {
            transcript: clean,
            replyText,
            audio,
            ttfaMs: sttMs + llmMs + ttsMs,
            metrics: { sttMs, llmMs, ttsMs },
          };
          console.log(
            JSON.stringify({
              msg: "agent_turn",
              backend: agentBackend,
              direction: brain.direction,
              source: agentReply.source,
              accountId: live.accountId,
              moderated: out.blocked,
            }),
          );
        }
      } else {
        const streamStick = live.kind === "stick";
        const brainAwareness = {
          brain,
          pluginOnline: {
            hermes: Boolean(pluginSessions?.isOnline(live.accountId, "hermes")),
            openclaw: Boolean(pluginSessions?.isOnline(live.accountId, "openclaw")),
          },
          webSearchEnabled: persona.webSearchEnabled,
        };
        const ledgerSummary =
          ledger &&
          (await import("../voice/toolGate.js")).isLedgerTurn(transcript, history)
            ? await ledger.promptSummary(live.accountId)
            : undefined;
        if (!await sessionCurrent(opts.db, live)) return;
        result = await voice.runText({
          text: transcript,
          sttMs,
          persona,
          brief: ctx.brief,
          batteryPct: live.batteryPct,
          // Stick asks for a city only when Account has no homeCity.
          askPlace: streamStick && !(persona.homeCity ?? "").trim(),
          history,
          onProgress,
          brainAwareness,
          ledgerSummary,
          ledger: ledger
            ? async (args) => {
                if (!await sessionCurrent(opts.db, live)) throw new Error("session_changed");
                const { executeLedgerTool } = await import("../services/ledger.js");
                return executeLedgerTool(ledger, live.accountId, args);
              }
            : undefined,
          switchBuddy: async (args) => {
            if (!await sessionCurrent(opts.db, live)) throw new Error("session_changed");
            const patch = parseBuddySwitchArgs(args);
            const plan = resolveBuddySwitch(persona, patch);
            if (!plan.changed) {
              return {
                persona,
                summary: JSON.stringify({
                  ok: true,
                  changed: false,
                  animal: persona.animal,
                  gender: persona.gender,
                  tone: persona.tone,
                }),
              };
            }
            let next = persona;
            if (plan.characterChanged) {
              const assigned = await assignCharacterById(opts.db, live.accountId, plan.characterId);
              next = {
                ...assigned,
                brainBackend: brain.backend,
                brainDirection: brain.direction,
              };
            }
            if (plan.tone && next.tone !== plan.tone) {
              const toned = await updateClientPersona(opts.db, next.buddyId, { tone: plan.tone });
              next = {
                ...toned,
                brainBackend: brain.backend,
                brainDirection: brain.direction,
              };
            }
            live.buddyId = next.buddyId;
            hub.fanoutAccount(live.accountId, {
              v: PROTOCOL_VERSION,
              type: "persona.updated",
              persona: next,
            });
            persona = next;
            console.log(
              JSON.stringify({
                msg: "buddy_switch",
                accountId: live.accountId,
                characterId: plan.characterId,
                characterChanged: plan.characterChanged,
                tone: plan.tone ?? null,
              }),
            );
            return {
              persona: next,
              summary: JSON.stringify({
                ok: true,
                changed: true,
                characterChanged: plan.characterChanged,
                animal: next.animal,
                gender: next.gender,
                tone: next.tone,
                displayName: next.displayName,
                speakingLanguage: next.speakingLanguage,
              }),
            };
          },
          ...(streamStick
            ? {
                onBeforeAudio: async ({ transcript: tr, replyText }) => {
                  if (!await sessionCurrent(opts.db, live)) throw new Error("session_changed");
                  hub.send(live, { v: PROTOCOL_VERSION, type: "transcript.final", text: tr });
                  hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "talking" });
                  const { captionChunks, captionMaxLenForUiTheme } = await import("./captions.js");
                  const lines = captionChunks(replyText, captionMaxLenForUiTheme(persona.uiTheme));
                  // Stick speech ≈ ~80ms/char; stream.end resyncs with real WAV duration.
                  const estDur = Math.max(1200, replyText.replace(/\s+/g, " ").trim().length * 80);
                  for (let i = 0; i < lines.length; i++) {
                    hub.send(live, {
                      v: PROTOCOL_VERSION,
                      type: "caption.line",
                      text: lines[i]!,
                      index: i,
                      total: lines.length,
                    });
                  }
                  hub.send(live, {
                    v: PROTOCOL_VERSION,
                    type: "audio.stream",
                    sampleRate: 16_000,
                    format: "pcm_s16le",
                    durationMs: estDur,
                  });
                  live.pcmStreamOpen = true;
                  live.pcmStats = undefined; // fresh counters for this stream
                },
                onPcmChunk: async (pcm) => {
                  // Stop consuming provider audio after a disconnect.
                  if (live.ws.readyState !== live.ws.OPEN) throw new Error("session_changed");
                  await hub.sendBinaryPcm(live, pcm);
                },
              }
            : {}),
        });
      }

      const tAfterVoice = Date.now();
      if (!await persistExchange(live, result.transcript, result.replyText)) return;
      void memory.maybeCompact(live.buddyId).catch((err) => {
        console.warn(JSON.stringify({ msg: "memory_compact_failed", error: String(err) }));
      });
      const tAfterPersist = Date.now();
      const { streamCaptions, captionChunks } = await import("./captions.js");
      const { wavDurationMs } = await import("../voice/wav.js");
      const durationMs = wavDurationMs(result.audio);
      live.busyUntil = Date.now() + durationMs + 1000;
      if (result.streamedPcm && live.kind === "stick") {
        const st = live.pcmStats;
        if (st) {
          console.info(
            JSON.stringify({
              msg: "pcm_stream",
              clientId: live.clientId,
              bytes: st.bytes,
              frames: st.frames,
              audioMs: Math.round(st.bytes / 32),
              wallMs: Date.now() - st.startedAt,
              waitMs: st.waitMs,
              maxBuffered: st.maxBuffered,
              durationMs,
            }),
          );
        }
        hub.send(live, {
          v: PROTOCOL_VERSION,
          type: "audio.stream.end",
          durationMs,
        });
        live.pcmStreamOpen = false;
        live.pcmStats = undefined;
        // Audio already played as PCM chunks; Stick idles when speaker drains.
      } else if (live.kind === "stick") {
        hub.send(live, {
          v: PROTOCOL_VERSION,
          type: "transcript.final",
          text: result.transcript,
        });
        hub.send(live, {
          v: PROTOCOL_VERSION,
          type: "face.state",
          state: "talking",
        });
        const { captionMaxLenForUiTheme } = await import("./captions.js");
        const lines = captionChunks(result.replyText, captionMaxLenForUiTheme(persona.uiTheme));
        for (let i = 0; i < lines.length; i++) {
          hub.send(live, {
            v: PROTOCOL_VERSION,
            type: "caption.line",
            text: lines[i]!,
            index: i,
            total: lines.length,
          });
        }
        await playWavOnSession(hub, live, result.audio);
      } else {
        hub.send(live, {
          v: PROTOCOL_VERSION,
          type: "transcript.final",
          text: result.transcript,
        });
        hub.send(live, {
          v: PROTOCOL_VERSION,
          type: "face.state",
          state: "talking",
        });
        hub.sendBinary(live, result.audio);
        await streamCaptions(result.replyText, (m) => hub.send(live, m), { durationMs });
      }
      if (!result.audio.length || !await sessionCurrent(opts.db, live)) return;
      const usage = await hold!.finish();
      const tSent = Date.now();
      const totalMs = tSent - turnT0;
      const telemAccount = await accounts.getById(live.accountId);
      const { allowBasicTelemetry } = await import("../util/telemetry.js");
      const telem = allowBasicTelemetry(opts.env, telemAccount);
      console.log(
        JSON.stringify({
          msg: "turn_complete",
          ...(telem
            ? { accountId: live.accountId, clientId: live.clientId }
            : {}),
          kind: live.kind,
          transcriptLen: result.transcript.length,
          replyLen: result.replyText.length,
          audioBytes: result.audio.length,
          audioDurMs: durationMs,
          ttfaMs: result.ttfaMs,
          metrics: result.metrics,
          timing: {
            gateToVoiceDoneMs: tAfterVoice - turnT0,
            persistMs: tAfterPersist - tAfterVoice,
            sendMs: tSent - tAfterPersist,
            totalMs,
          },
          usage: {
            plan: usage.plan,
            periodRemaining: usage.periodRemaining,
            dayRemaining: usage.dayRemaining,
            bonusTurns: usage.bonusTurns,
          },
        }),
      );
      const { recordTurn } = await import("../debug/turnRing.js");
      recordTurn({
        kind: live.kind,
        clientId: live.clientId,
        accountId: live.accountId,
        transcriptPreview:
          opts.env.LOG_SPEECH === "1" ? result.transcript.slice(0, 80) : "",
        transcriptLen: result.transcript.length,
        replyLen: result.replyText.length,
        peak: live.lastAudioPeak ?? null,
        audioInBytes: live.lastAudioInBytes ?? null,
        audioOutBytes: result.audio.length,
        audioDurMs: durationMs,
        sttMs: result.metrics.sttMs,
        llmMs: result.metrics.llmMs,
        ttsMs: result.metrics.ttsMs,
        ttfaMs: result.ttfaMs,
        totalMs,
      });
      live.lastAudioPeak = undefined;
      live.lastAudioInBytes = undefined;
      if (billing.meteringEnabled()) {
        hub.send(live, {
          v: PROTOCOL_VERSION,
          type: "usage.updated",
          usage: toUsageMsg(usage),
        });
      }
      hub.send(live, {
        v: PROTOCOL_VERSION,
        type: "face.state",
        state: "idle",
      });
      scheduleFollowUp(live, persona);
      } finally {
        // Safety net if voice threw after audio.stream but before stream.end / outer catch.
        if (live.pcmStreamOpen) {
          hub.send(live, { v: PROTOCOL_VERSION, type: "audio.stream.end", durationMs: 0 });
          live.pcmStreamOpen = false;
        }
        live.turnInProgress = false;
        await hold?.release();
      }
    }

    async function handleMessage(msg: ClientMessage) {
      if (session?.kind === "stick" && msg.type !== "firmware.progress" &&
          !await sessionCurrent(opts.db, session)) return;
      if (session?.independentProfileId) {
        if (msg.type === "firmware.progress") {
          if (session.privateUpdate) session.privateUpdate.until = Date.now() + UPDATE_TIMEOUT_MS;
          return;
        }
        if (msg.type === "firmware.check" || msg.type === "firmware.result") {
          return privateFirmware(opts.db, opts.env, session, msg, send);
        }
        if (!["ptt.start", "ptt.end", "client.heartbeat"].includes(msg.type)) {
          send({ type: "error", code: "independent_restricted", message: "Unsupported on an independent Stick" });
          return;
        }
      }
      switch (msg.type) {
        case "session.hello": {
          if (
            hostedGeoDenied(
              opts.env.DEPLOY_MODE,
              trustedCountryFromHeaders(req.headers as { [key: string]: string | string[] | undefined }),
            )
          ) {
            send({ type: "error", code: "geo_restricted", message: "geo_restricted" });
            ws.close();
            return;
          }
          const h = FLOOD.wsHello;
          if (!rateOk(h.name, banKey, h.max, h.windowMs)) {
            abuse.record(banKey, "rate_limited", "ws");
            send({ type: "error", code: "rate_limited", message: "too many hellos, wait" });
            ws.close();
            return;
          }
          if (session) {
            ws.close(1008, "hello already accepted");
            return;
          }
          webSessionId = undefined;
          let accountId: string;
          let clientId: string;
          let privacyEpoch: number | undefined;
          let stickPrevFw: string | undefined;
          let stickPendingOta = false;
          let stickOtaSuccessPending = false;
          let stickSpeakerVolume = 100;

          if (msg.kind === "stick") {
            if (!msg.authToken) {
              abuse.record(banKey, "unauthorized", "ws");
              send({ type: "error", code: "auth_required", message: "device token required" });
              return;
            }
            const client = await clients.findByDeviceToken(msg.authToken);
            if (!client) {
              // Stick must clear NVS token and show pair code again.
              abuse.record(banKey, "unauthorized", "ws");
              send({ type: "error", code: "auth_invalid", message: "unknown device" });
              return;
            }
            accountId = client.accountId;
            clientId = client.id;
            stickPrevFw = client.firmwareVersion ?? undefined;
            stickPendingOta = client.pendingOta;
            stickOtaSuccessPending = client.otaSuccessPending;
            stickSpeakerVolume = Math.max(0, Math.min(100, client.speakerVolume ?? 100));
            await clients.touchHeartbeat(clientId, {
              firmwareVersion: msg.firmwareVersion,
              hardwareId: msg.hardwareId,
              deviceModel: msg.deviceModel,
            });
          } else {
            // web/app: the signed-in session from the upgrade cookies; plain email only with dev login.
            const email = await webEmail(msg.authToken);
            if (!email) {
              send({ type: "error", code: "auth_required", message: "sign in first" });
              return;
            }
            if (!await webSessionCurrent()) return;
            const { account } = await accounts.ensureAccount(email);
            accountId = account.id;
            const web = await clients.ensureWebClient(accountId, `${msg.kind} client`);
            clientId = web.id;
          }

          const usage = await billing.assertCanTalk(accountId, clientId);
          // Still open the session so the client can show upgrade / soft-limit UI.
          // Spoken turns are gated inside runSpokenTurn.

          // Resolve the shared candidate before the final credential and mode
          // check. No await between that check and registration in either mode.
          const buddy = await getBuddyForAccount(opts.db, accountId);
          const { selectAudioUplink } = await import("../voice/opus.js");
          const audioUplink = selectAudioUplink(msg.audioUplink);
          if (msg.kind === "stick") {
            const identity = await stickIdentity(opts.db, accountId, clientId, msg.authToken!);
            if (!identity) {
              ws.close();
              return;
            }
            privacyEpoch = identity.privacyEpoch;
            const profile = identity.profile;
            if (profile) {
              if (opts.env.INDEPENDENT_VOICE !== "1" || !billing.meteringEnabled() || session) {
                send({ type: "error", code: "independent_unavailable", message: "Independent voice unavailable" });
                ws.close();
                return;
              }
              const persona = privatePersona(profile);
              if (ws.readyState !== ws.OPEN) return;
              session = {
                ws, accountId, clientId, privacyEpoch, buddyId: profile.id, independentProfileId: profile.id, privateTimeZone: profile.timeZone,
                kind: "stick", audioUplink, audioChunks: [], speakerVolume: stickSpeakerVolume,
                disclosureSent: Boolean(profile.consentedAt),
              };
              hub.add(session);
              anonymous.delete(ws);
              if (!await sessionCurrent(opts.db, session)) return;
              send({
                type: "session.welcome", buddy: persona, clientId,
                capabilities: { ota: true, plugins: false, billingRequired: billing.meteringEnabled(), audioUplink },
              });
              pushTimeSyncLive(session, profile.timeZone);
              if (stickPendingOta && profile.consentedAt) {
                await privateFirmware(opts.db, opts.env, session, "queued", send);
              }
              if (!profile.consentedAt) {
                if (!usage.allowed) {
                  send({ type: "error", code: usage.blockReason, message: usage.blockReason });
                  ws.close();
                  return;
                }
                await askConsent({ db: opts.db, hub, live: session, voice, billing }, persona);
              }
              return;
            }
          }
          if (ws.readyState !== ws.OPEN) return;
          if (!buddy) {
            send({ type: "error", code: "no_buddy", message: "buddy missing" });
            return;
          }
          const buddyId = buddy.id;
          session = {
            ws,
            accountId,
            clientId,
            buddyId,
            kind: msg.kind,
            privacyEpoch,
            ...(webSessionId ? { ensureCurrent: webSessionCurrent } : {}),
            audioChunks: [],
            audioUplink,
            ...(msg.kind === "stick" ? { speakerVolume: stickSpeakerVolume } : {}),
          };
          if (session.kind === "stick") {
            const stick = session;
            stick.ensureCurrent = () => sessionCurrent(opts.db, stick);
          }
          hub.add(session);
          anonymous.delete(ws);
          if (webSessionId) {
            sessionCheck = setInterval(() => void webSessionCurrent().catch(() => ws.terminate()), 15_000);
            sessionCheck.unref();
          }
          const welcomeBrain = await getAccountBrain(opts.db, accountId);
          if (!await sessionCurrent(opts.db, session)) return;
          let welcomePersona: import("@yapbuddy/protocol").Persona = {
            ...buddyToPersona(buddy),
            brainBackend: welcomeBrain.backend,
            brainDirection: welcomeBrain.direction,
          };
          send({
            type: "session.welcome",
            buddy: welcomePersona,
            capabilities: {
              ota: true,
              plugins: true,
              billingRequired: billing.meteringEnabled(),
              audioUplink,
            },
            clientId,
            ...(billing.meteringEnabled() ? { usage: toUsageMsg(usage) } : {}),
          });
          if (msg.kind === "stick" && session) {
            const stickHw = msg.hardwareId?.trim() ?? "";
            if (stickHw.length >= 4) {
              void import("../services/deviceSetup.js").then(({ DeviceSetupService }) =>
                new DeviceSetupService(opts.db).mark(accountId, stickHw, ["wifi_ok"], {
                  clientId,
                }),
              );
            }
            const stickSession = session;
            pushTimeSyncLive(stickSession, welcomePersona.quietHours.tz);
            // OTA success / pending re-offer / onboarding / proactive — sequenced so success speaks first.
            void (async () => {
              try {
                const helloFw = msg.firmwareVersion?.trim() || "";
                const bumped =
                  Boolean(stickPrevFw && helloFw && semverNewer(helloFw, stickPrevFw!));
                const announceSuccess =
                  stickOtaSuccessPending || (stickPendingOta && bumped);
                if (announceSuccess && voice) {
                  await clients.setOtaSuccessPending(accountId, clientId, false);
                  const text = otaUpdatedLine(welcomePersona.speakingLanguage, helloFw || undefined);
                  const { durationMs } = await pushSpeakToStick({
                    hub,
                    voice,
                    live: stickSession,
                    persona: welcomePersona,
                    text,
                  });
                  stickSession.busyUntil = Date.now() + durationMs + 1000;
                  if (!durationMs) return;
                  await memory.appendTurn(accountId, buddyId, "assistant", text);
                  console.log(
                    JSON.stringify({
                      msg: "ota_success_spoken",
                      accountId,
                      clientId,
                      version: helloFw || null,
                    }),
                  );
                  // Let "update done" finish before any pending re-offer announce.
                  await new Promise((r) => setTimeout(r, Math.min(durationMs + 400, 12_000)));
                } else if (stickOtaSuccessPending) {
                  await clients.setOtaSuccessPending(accountId, clientId, false);
                }

                if (stickPendingOta) {
                  const pendingRow = await clients.get(accountId, clientId);
                  const offer = await firmware.offerForClient(
                    normalizeDeviceModel(pendingRow?.deviceModel),
                    helloFw || stickPrevFw || "0.0.0",
                    pendingRow?.pendingOtaVersion,
                  );
                  if (offer.available) {
                    const delivered = await deliverStickFirmwareOffer({
                      hub,
                      voice,
                      live: stickSession,
                      persona: welcomePersona,
                      offer,
                      currentVersion: helloFw || stickPrevFw || pendingRow?.firmwareVersion,
                      batteryPct: pendingRow?.lastBatteryPct ?? stickSession.batteryPct,
                      onSpoken: (t) => memory.appendTurn(accountId, buddyId, "assistant", t),
                    });
                    if (
                      !delivered &&
                      !keepPendingOtaAfterFailedDelivery(
                        pendingRow?.lastBatteryPct ?? stickSession.batteryPct,
                      )
                    ) {
                      await clients.setPendingOta(accountId, clientId, false);
                    }
                  } else {
                    await clients.setPendingOta(accountId, clientId, false);
                  }
                }

                if (onboardingActive(welcomePersona.onboardingStatus)) {
                  // Blocked accounts (consent/billing) can't reply — don't ask them a question.
                  if (usage.allowed) {
                    const started = await beginOnboarding(opts.db, buddyId);
                    welcomePersona = started.persona;
                    hub.fanoutAccount(accountId, {
                      v: PROTOCOL_VERSION,
                      type: "persona.updated",
                      persona: started.persona,
                    });
                    if (voice) {
                      await pushSpeakToStick({
                        hub,
                        voice,
                        live: stickSession,
                        persona: started.persona,
                        text: started.prompt,
                      });
                      // Not saved to memory: it repeats on every reconnect and fills the brief.
                    }
                  }
                } else if (proactive) {
                  await proactive.flushPendingOnWelcome(accountId, stickSession);
                }
                // Offline Devices/admin intents (volume/nudge/…) — Phase C1.
                if (!onboardingActive(welcomePersona.onboardingStatus)) {
                  const { drainDeviceIntents } = await import("../services/deviceIntents.js");
                  await drainDeviceIntents({
                    billing,
                    db: opts.db,
                    hub,
                    voice,
                    live: stickSession,
                    persona: welcomePersona,
                  });
                }
                // Agent job-done queued while Stick was offline/asleep (skip during onboarding).
                if (voice && usage.allowed && !onboardingActive(welcomePersona.onboardingStatus)) {
                  const { takePendingAgentSpeak } = await import("../services/agentSpeakQueue.js");
                  const pending = await opts.db.transaction(async tx => {
                    if (!await sessionCurrent(tx, stickSession, true)) return "";
                    return takePendingAgentSpeak(tx, accountId);
                  });
                  if (pending) {
                    const { speakToAccount } = await import("../agents/speakToAccount.js");
                    await speakToAccount({
                      billing,
                      hub,
                      voice,
                      accountId,
                      persona: welcomePersona,
                      text: pending,
                      jobDone: true,
                    });
                  }
                }
              } catch (err) {
                console.warn(
                  JSON.stringify({
                    msg: "stick_welcome_sequence_failed",
                    accountId,
                    error: String(err),
                  }),
                );
              }
            })();
          } else if (onboardingActive(welcomePersona.onboardingStatus) && session && usage.allowed) {
            // Web: onboarding opener as proactive.offer (no Stick OTA sequence).
            void (async () => {
              try {
                const started = await beginOnboarding(opts.db, buddyId);
                welcomePersona = started.persona;
                hub.fanoutAccount(accountId, {
                  v: PROTOCOL_VERSION,
                  type: "persona.updated",
                  persona: started.persona,
                });
                hub.send(session!, {
                  v: PROTOCOL_VERSION,
                  type: "proactive.offer",
                  text: started.prompt,
                });
              } catch (err) {
                console.warn(
                  JSON.stringify({
                    msg: "onboarding_welcome_failed",
                    accountId,
                    error: String(err),
                  }),
                );
              }
            })();
          }
          if (billing.meteringEnabled() && !usage.allowed) {
            send({
              type: "error",
              code: usage.blockReason ?? "billing_required",
              message: usage.blockReason ?? "billing_required",
            });
          }
          break;
        }
        case "pair.offer": {
          // Unpaired Stick advertising the code on its screen — Devices claim can nudge it.
          if (session) return;
          pairOffers?.advertise(ws, msg.code);
          if (pairOffers?.offerId(msg.code, ws)) send({ type: "pair.offer.ready" });
          console.info(JSON.stringify({ msg: "pair_offer", hardwareId: msg.hardwareId ?? null }));
          break;
        }
        case "pair.start": {
          if (session) return;
          const ip = clientIp(req.socket.remoteAddress, req.headers["x-forwarded-for"]);
          console.info(JSON.stringify({ msg: "pair_start", hardwareId: msg.hardwareId ?? null, ip }));
          if (pairBlocked(ip)) {
            send({ type: "error", code: "pair_rate_limited", message: "too many wrong codes, wait 10 minutes" });
            ws.close();
            return;
          }
          const offerId = pairOffers?.offerId(msg.code, ws);
          const consumed = offerId ? await clients.consumePairCode(msg.code, offerId) : null;
          if (consumed === "conflict") {
            notePairFail(ip);
            console.warn(JSON.stringify({ msg: "pair_conflict" }));
            send({ type: "error", code: "pair_conflict", message: "code claimed by two accounts" });
            return;
          }
          if (!consumed && offerId) {
            // Button pressed before the code was entered on the web: the code stays good.
            send({ type: "error", code: "pair_unclaimed", message: "enter the code on web first" });
            return;
          }
          if (!consumed) {
            notePairFail(ip);
            abuse.record(banKey, "unauthorized", "ws");
            console.warn(JSON.stringify({ msg: "pair_invalid" }));
            send({ type: "error", code: "pair_invalid", message: "invalid or expired code" });
            return;
          }
          pairOffers?.clear(ws);
          try {
            const hw = msg.hardwareId;
            const result = await clients.completeStickPair(consumed.accountId, {
              hardwareId: hw,
              deviceModel: msg.deviceModel,
            });
            if (hw && hw.length >= 4) {
              try {
                const { DeviceSetupService } = await import("../services/deviceSetup.js");
                await new DeviceSetupService(opts.db).mark(consumed.accountId, hw, ["paired", "done"], {
                  clientId: result.clientId,
                });
              } catch (markErr) {
                console.warn(
                  JSON.stringify({
                    msg: "pair_setup_mark_failed",
                    error: markErr instanceof Error ? markErr.message : String(markErr),
                  }),
                );
              }
            }
            send({
              type: "pair.success",
              clientId: result.clientId,
              deviceToken: result.token,
            });
          } catch (err) {
            if (err instanceof StickLimitError) {
              send({
                type: "error",
                code: "stick_limit",
                message: err.message,
              });
              break;
            }
            const message = err instanceof Error ? err.message : String(err);
            send({ type: "error", code: "pair_failed", message });
          }
          break;
        }
        case "pair.confirm":
          // Enrollment completes on the offering connection via pair.start.
          break;
        case "ptt.start": {
          if (!session) return;
          if (hold) return;
          const recent = FLOOD.wsPtt;
          if (!rateOk(recent.name, session.accountId, recent.max, recent.windowMs)) return;
          const active = activeHolds.get(session.accountId) ?? 0;
          if (active >= 2 || totalHolds >= MAX_ACTIVE_HOLDS) {
            send({ type: "error", code: "rate_limited", message: "too many recordings" });
            return;
          }
          activeHolds.set(session.accountId, active + 1);
          totalHolds++;
          hold = setTimeout(() => {
            discardHold();
            ws.close(1008, "recording timeout");
          }, MAX_HOLD_MS);
          hold.unref();
          audioBytes = 0;
          decodedBytes = 0;
          clearFollowUp(session);
          session.audioChunks = [];
          session.opusDecoder?.close();
          session.opusDecoder = undefined;
          session.liveStt?.close(); // aborted hold
          session.liveStt = undefined;
          session.busyUntil = Date.now() + 10_000; // longest hold + processing
          if (session.independentProfileId) break;
          // New hold = stop waiting on a previous agent turn (TTS mute is local on Stick/web).
          agents.cancelPendingPluginTurns(session.accountId);
          // Open live STT when Deepgram is configured (PCM16 after Opus decode).
          {
            const speaker = await getBuddyForAccount(opts.db, session.accountId);
            const gate = await billing.assertCanTalk(session.accountId, session.clientId);
            if (speaker && gate.allowed && hold && ws.readyState === ws.OPEN) {
              session.liveStt = voice.openLiveStt(buddyToPersona(speaker).speakingLanguage);
            }
          }
          if (session.audioUplink === "opus") {
            const { OpusUplinkDecoder } = await import("../voice/opus.js");
            session.opusDecoder = new OpusUplinkDecoder();
          }
          // Stick already shows Listening locally; a late face.state races past release.
          break;
        }
        case "ptt.end": {
          if (!session || !hold) return;
          clearHold();
          const tPtt = Date.now();
          const rawFrames = session.audioChunks;
          session.audioChunks = [];
          const uplink = session.audioUplink ?? "pcm_s16le";
          let pcmPayload: Buffer;
          if (uplink === "opus") {
            // Fresh decoder — the live instance already consumed these packets.
            session.opusDecoder?.close();
            session.opusDecoder = undefined;
            pcmPayload = await (await import("../voice/opus.js")).decodeOpusFrames(rawFrames);
          } else {
            pcmPayload = Buffer.concat(rawFrames);
          }
          // Both uplink formats yield PCM16 here. Preserve legacy full-WAV uploads.
          const isRiff = pcmPayload.length >= 4 && pcmPayload.toString("ascii", 0, 4) === "RIFF";
          const { pcm16MonoToWav } = await import("../voice/wav.js");
          const audio = isRiff ? pcmPayload : pcm16MonoToWav(pcmPayload, 16_000);
          const formatLabel = isRiff ? "wav" : uplink === "opus" ? "opus→pcm→wav" : "pcm→wav";
          // Peak of PCM16 payload (skip WAV header if present) — empty STT often = near-zero peak.
          let peak = 0;
          for (let i = 44; i + 1 < audio.length; i += 4) {
            const s = audio.readInt16LE(i);
            const a = s < 0 ? -s : s;
            if (a > peak) peak = a;
          }
          const chunkBytes = rawFrames.reduce((n, f) => n + f.length, 0);
          console.log(
            JSON.stringify({
              msg: "ptt_end",
              kind: session.kind,
              clientId: session.clientId,
              chunkBytes,
              frames: rawFrames.length,
              audioBytes: audio.length,
              peak,
              format: formatLabel,
              uplink,
              wrapMs: Date.now() - tPtt,
            }),
          );
          session.lastAudioPeak = peak;
          session.lastAudioInBytes = audio.length;
          const liveStt = session.liveStt;
          session.liveStt = undefined;
          // Opus 60 ms frames: <5 (~300 ms) is a tap, not a hold — STT always fails.
          if (session.kind === "stick" && uplink === "opus" && rawFrames.length > 0 && rawFrames.length < 5) {
            console.log(
              JSON.stringify({
                msg: "ptt_too_short",
                clientId: session.clientId,
                frames: rawFrames.length,
                peak,
              }),
            );
            liveStt?.close();
            hub.send(session, { v: PROTOCOL_VERSION, type: "face.state", state: "idle" });
            if (session.independentProfileId) break;
            const speaker = await getBuddyForAccount(opts.db, session.accountId);
            const lang = speaker ? buddyToPersona(speaker).speakingLanguage : "en-GB";
            const hint = pickSpeak(speakLang(lang), {
              en: "hold the button while you talk",
              pl: "trzymaj przycisk gdy mówisz",
              fr: "maintiens le bouton en parlant",
              es: "mantén el botón mientras hablas",
              hi: "बोलते समय बटन दबाए रखो",
            });
            hub.send(session, {
              v: PROTOCOL_VERSION,
              type: "error",
              code: "ptt_too_short",
              message: hint,
            });
            break;
          }
          await runSpokenTurn(session, { audio, liveStt });
          break;
        }
        case "ask.text": {
          if (!session) return;
          await runSpokenTurn(session, { text: msg.text });
          break;
        }
        case "onboarding.skip": {
          if (!session) return;
          const next = await skipOnboarding(opts.db, session.buddyId);
          hub.fanoutAccount(session.accountId, {
            v: PROTOCOL_VERSION,
            type: "persona.updated",
            persona: next,
          });
          const line = pickSpeak(speakLang(next.speakingLanguage), {
            en: "All good. We can chat cold. Ask me anything.",
            pl: "Spoko. Możemy na zimno. Pytaj o co chcesz.",
            fr: "OK. On peut y aller à froid. Demande ce que tu veux.",
            es: "Va. Podemos en frío. Pregunta lo que sea.",
            hi: "ठीक है। बिना परिचय भी चल जाएगा। जो पूछना हो पूछो।",
          });
          if (voice) {
            const audio = await voice.speakLine(next, line);
            hub.send(session, { v: PROTOCOL_VERSION, type: "face.state", state: "talking" });
            await playWavOnSession(hub, session, audio);
            hub.send(session, { v: PROTOCOL_VERSION, type: "face.state", state: "idle" });
            await memory.appendTurn(session.accountId, session.buddyId, "assistant", line);
          } else {
            hub.send(session, { v: PROTOCOL_VERSION, type: "proactive.offer", text: line });
          }
          break;
        }
        case "setup.progress": {
          if (!session) return;
          let hw = typeof msg.hardwareId === "string" ? msg.hardwareId.trim() : "";
          if (hw.length < 4) {
            const row = await clients.get(session.accountId, session.clientId);
            hw = row?.hardwareId?.trim() ?? "";
          }
          if (hw.length < 4) return;
          const { DeviceSetupService } = await import("../services/deviceSetup.js");
          await new DeviceSetupService(opts.db).mark(session.accountId, hw, [msg.step], {
            clientId: session.clientId,
          });
          break;
        }
        case "persona.get": {
          if (!session) return;
          const buddy = await getBuddyForAccount(opts.db, session.accountId);
          if (!buddy) return;
          const personaGet = buddyToPersona(buddy);
          hub.send(session, {
            v: PROTOCOL_VERSION,
            type: "persona.updated",
            persona: personaGet,
          });
          if (session.kind === "stick") {
            pushTimeSyncLive(session, personaGet.quietHours.tz);
          }
          break;
        }
        case "persona.set": {
          // Character identity is backend-owned; clients may only tweak preferences.
          if (!session) return;
          const p = msg.persona as Record<string, unknown>;
          if (
            p.animal != null ||
            p.gender != null ||
            p.voiceProviderVoiceId != null ||
            p.speakingLanguage != null ||
            p.displayName != null
          ) {
            send({
              type: "error",
              code: "character_locked",
              message: "Character is assigned by the backend",
            });
            return;
          }
          const persona = await updateClientPersona(opts.db, session.buddyId, {
            tone: msg.persona.tone,
            proactivePerDay: msg.persona.proactivePerDay,
            webSearchEnabled: msg.persona.webSearchEnabled,
            brainMode: msg.persona.brainMode,
            quietHours: msg.persona.quietHours,
            homeCity: msg.persona.homeCity,
          });
          hub.fanoutAccount(session.accountId, {
            v: PROTOCOL_VERSION,
            type: "persona.updated",
            persona,
          });
          // Quiet-hours tz may have changed — refresh Stick wall clock offset.
          for (const live of hub.sessionsForAccount(session.accountId)) {
            if (live.kind !== "stick") continue;
            pushTimeSyncLive(live, persona.quietHours.tz);
          }
          break;
        }
        case "firmware.check": {
          if (session) {
            await clients.touchHeartbeat(session.clientId, {
              firmwareVersion: msg.currentVersion,
              deviceModel: msg.deviceModel,
            });
          }
          const rowCheck = session
            ? await clients.get(session.accountId, session.clientId)
            : null;
          const offer = await firmware.offerForClient(
            normalizeDeviceModel(msg.deviceModel ?? rowCheck?.deviceModel),
            msg.currentVersion,
            rowCheck?.pendingOta ? rowCheck.pendingOtaVersion : null,
          );
          if (session && session.kind === "stick" && offer.available) {
            const { stickCanFetchOtaUrl } = await import("../services/firmware.js");
            const curFw = msg.currentVersion || rowCheck?.firmwareVersion || "";
            if (!stickCanFetchOtaUrl(curFw, offer.url)) {
              console.log(
                JSON.stringify({
                  msg: "ota_blocked_https_tls",
                  clientId: session.clientId,
                  currentVersion: curFw || null,
                  targetVersion: offer.version,
                }),
              );
              hub.send(session, { v: PROTOCOL_VERSION, type: "face.state", state: "idle" });
              hub.send(session, {
                v: PROTOCOL_VERSION,
                type: "proactive.offer",
                text: "update needs USB flash once",
              });
              if (rowCheck?.pendingOta) {
                await clients.setPendingOta(session.accountId, session.clientId, false);
              }
            } else {
              const buddyCheck = await getBuddyForAccount(opts.db, session.accountId);
              if (buddyCheck && voice) {
                await deliverStickFirmwareOffer({
                  hub,
                  voice,
                  live: session,
                  persona: buddyToPersona(buddyCheck),
                  offer,
                  currentVersion: curFw,
                  batteryPct: rowCheck?.lastBatteryPct ?? session.batteryPct,
                  onSpoken: (t) =>
                    memory.appendTurn(session!.accountId, session!.buddyId, "assistant", t),
                });
              } else {
                const { stickBatteryAllowsOta } = await import("../services/otaBattery.js");
                if (stickBatteryAllowsOta(rowCheck?.lastBatteryPct ?? session.batteryPct)) {
                  send({ type: "firmware.offer", ...offer });
                }
              }
            }
          } else if (offer.available || !session) {
            // An unpaired Stick holds back its pair code until it hears either way.
            send({ type: "firmware.offer", ...offer });
          }
          // pending_ota with nothing to offer → clear stale queue badge
          if (session && !offer.available) {
            if (rowCheck?.pendingOta) {
              await clients.setPendingOta(session.accountId, session.clientId, false);
            }
          }
          break;
        }
        case "firmware.progress":
          console.log(JSON.stringify({ msg: "firmware.progress", clientId: session?.clientId, ...msg }));
          break;
        case "firmware.result": {
          console.log(JSON.stringify({ msg: "firmware.result", clientId: session?.clientId, ...msg }));
          if (session) {
            if (msg.ok) {
              await clients.markOtaApplied(session.accountId, session.clientId, msg.version);
            } else {
              // Older firmware leaves sticky "updating…" after http_-1; clear UI from Core.
              const err = typeof msg.error === "string" ? msg.error : "fail";
              hub.send(session, { v: PROTOCOL_VERSION, type: "face.state", state: "idle" });
              // proactive.offer sets caption immediately (caption.line only queues for TTS).
              hub.send(session, {
                v: PROTOCOL_VERSION,
                type: "proactive.offer",
                text: err.startsWith("http_")
                  ? "Update failed. Flash via USB."
                  : `update failed (${err})`,
              });
              // HTTPS OTA without setInsecure (pre-0.3.96) fails on staging as http_-1 —
              // stop heartbeat re-offer spam; USB-flash ≥0.3.96, then push again.
              if (err.startsWith("http_") || err === "http_begin") {
                await clients.setPendingOta(session.accountId, session.clientId, false);
              }
            }
          }
          break;
        }
        case "client.heartbeat": {
          if (!session) return;
          const liveHb = session;
          const pendingUpdate = await clients.touchHeartbeat(liveHb.clientId, {
            batteryPct: msg.batteryPct,
            rssi: msg.rssi,
          });
          if (msg.batteryPct == null) {
            await clients.clearBatteryPct(liveHb.clientId);
            liveHb.batteryPct = undefined;
          }
          liveHb.charging = Boolean(msg.charging || msg.usb);
          if (liveHb.independentProfileId) {
            if (pendingUpdate && !privateHold && !liveHb.turnInProgress) {
              await privateFirmware(opts.db, opts.env, liveHb, "queued", send);
            }
            if (liveHb.privateTimeZone && Date.now() - (timeSyncAt.get(liveHb.clientId) ?? 0) > 55 * 60_000) {
              pushTimeSyncLive(liveHb, liveHb.privateTimeZone);
            }
            break;
          }
          if (liveHb.kind === "stick") {
            const { recordBatterySample } = await import("../services/battery.js");
            const { allowBasicTelemetry } = await import("../util/telemetry.js");
            const hbAccount = await accounts.getById(liveHb.accountId);
            await recordBatterySample(opts.db, liveHb.clientId, msg, {
              telemetry: allowBasicTelemetry(opts.env, hbAccount),
            });
            // Refresh tz offset ~hourly (DST / long sessions).
            const last = timeSyncAt.get(liveHb.clientId) ?? 0;
            if (Date.now() - last > 55 * 60 * 1000) {
              const buddyHb = await getBuddyForAccount(opts.db, liveHb.accountId);
              if (buddyHb) {
                pushTimeSyncLive(liveHb, buddyToPersona(buddyHb).quietHours.tz);
              }
            }
            // Stuck pending_ota while already connected (e.g. new bin published mid-session).
            const rowHb = await clients.get(liveHb.accountId, liveHb.clientId);
            if (rowHb?.pendingOta && voice) {
              const prevOffer = otaRedeliverAt.get(liveHb.clientId) ?? 0;
              if (Date.now() - prevOffer > 45_000) {
                otaRedeliverAt.set(liveHb.clientId, Date.now());
                const offer = await firmware.offerForClient(
                  normalizeDeviceModel(rowHb.deviceModel),
                  rowHb.firmwareVersion || "0.0.0",
                  rowHb.pendingOtaVersion,
                );
                if (offer.available) {
                  const buddyHb2 = await getBuddyForAccount(opts.db, liveHb.accountId);
                  if (buddyHb2) {
                    const accountIdHb = liveHb.accountId;
                    const clientIdHb = liveHb.clientId;
                    const batteryPctHb = rowHb.lastBatteryPct ?? liveHb.batteryPct;
                    void deliverStickFirmwareOffer({
                      hub,
                      voice,
                      live: liveHb,
                      persona: buddyToPersona(buddyHb2),
                      offer,
                      currentVersion: rowHb.firmwareVersion,
                      batteryPct: batteryPctHb,
                    })
                      .then(async (delivered) => {
                        if (
                          !delivered &&
                          !keepPendingOtaAfterFailedDelivery(batteryPctHb)
                        ) {
                          await clients.setPendingOta(accountIdHb, clientIdHb, false);
                        }
                      })
                      .catch((err) => {
                        console.warn(
                          JSON.stringify({ msg: "ota_redeliver_failed", error: String(err) }),
                        );
                      });
                  }
                } else {
                  await clients.setPendingOta(liveHb.accountId, liveHb.clientId, false);
                }
              }
            }
          }
          if (liveHb.kind === "stick" && msg.batteryPct != null) {
            liveHb.batteryPct = msg.batteryPct;
            void warnBattery(liveHb, msg.batteryPct).catch((err) => {
              console.warn(JSON.stringify({ msg: "battery_alert_failed", error: String(err) }));
            });
          }
          break;
        }
        case "client.motion": {
          if (!session || session.kind !== "stick") return;
          if (msg.kind === "shake") {
            void reactShake(session).catch((err) => {
              console.warn(JSON.stringify({ msg: "shake_react_failed", error: String(err) }));
            });
          }
          break;
        }
        case "approval.respond": {
          if (!session) return;
          await plugins.resolveApproval(session.accountId, msg.approvalId, msg.accept);
          break;
        }
        default:
          break;
      }
    }
  });
}
