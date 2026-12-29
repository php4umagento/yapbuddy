/**
 * Offline Stick intents — enqueue from web, drain on session.hello.
 * Locked: latest-per-kind; settings (volume/rename/layout) retry 12h;
 * ephemeral (nudge/speak) deliver once then drop.
 */

import { and, asc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { Persona } from "@yapbuddy/protocol";
import { PROTOCOL_VERSION } from "@yapbuddy/protocol";
import type { Db } from "../db/client.js";
import { clients, deviceProfiles, deviceIntents, type DbDeviceIntent } from "../db/schema.js";
import type { SessionHub, LiveSession } from "../gateway/sessions.js";
import { id } from "../util/id.js";
import type { VoicePipeline } from "../voice/pipeline.js";
import { pushSpeakToStick } from "./stickPush.js";

export const SETTINGS_KINDS = new Set(["volume", "rename", "layout"]);
export const SETTINGS_TTL_MS = 12 * 60 * 60 * 1000;
/** Ephemeral may wait this long for Stick to come online, but only one delivery attempt. */
export const EPHEMERAL_TTL_MS = 12 * 60 * 60 * 1000;

export type IntentKind =
  | "volume"
  | "rename"
  | "layout"
  | "nudge"
  | "speak";

function ttlMs(kind: string): number {
  return SETTINGS_KINDS.has(kind) ? SETTINGS_TTL_MS : EPHEMERAL_TTL_MS;
}

export class DeviceIntentsService {
  constructor(private db: Db) {}

  /** Insert pending intent; mark any prior pending same kind on this Stick as replaced. */
  async enqueue(
    accountId: string,
    clientId: string,
    kind: IntentKind | string,
    value: Record<string, unknown>,
    epoch: number,
  ): Promise<DbDeviceIntent | null> {
    return this.db.transaction(async tx => {
      const [stick] = await tx.select({ epoch: clients.privacyEpoch }).from(clients).where(and(
        eq(clients.accountId, accountId), eq(clients.id, clientId),
        eq(clients.kind, "stick"), eq(clients.status, "active"),
      )).for("update");
      const [profile] = await tx.select({ id: deviceProfiles.id }).from(deviceProfiles)
        .where(eq(deviceProfiles.clientId, clientId));
      if (!stick || profile || epoch !== stick.epoch) return null;
      const now = new Date();
      await tx
        .update(deviceIntents)
        .set({
          doneAt: now,
          ok: false,
          result: "replaced",
        })
        .where(
          and(
            eq(deviceIntents.clientId, clientId),
            eq(deviceIntents.kind, kind),
            isNull(deviceIntents.doneAt),
          ),
        );

      const row = {
        id: id("intent"),
        accountId,
        clientId,
        kind,
        value,
        createdAt: now,
        expiresAt: new Date(now.getTime() + ttlMs(kind)),
        attempts: 0,
        deliveredAt: null as Date | null,
        doneAt: null as Date | null,
        ok: null as boolean | null,
        result: "",
      };
      await tx.insert(deviceIntents).values(row);
      return row as DbDeviceIntent;
    });
  }

  async listPending(clientId: string): Promise<DbDeviceIntent[]> {
    const now = new Date();
    return this.db
      .select()
      .from(deviceIntents)
      .where(
        and(
          eq(deviceIntents.clientId, clientId),
          isNull(deviceIntents.doneAt),
          gt(deviceIntents.expiresAt, now),
        ),
      )
      .orderBy(asc(deviceIntents.createdAt));
  }

  async markDone(intentId: string, ok: boolean, result: string): Promise<void> {
    await this.db
      .update(deviceIntents)
      .set({
        doneAt: new Date(),
        deliveredAt: new Date(),
        ok,
        result,
      })
      .where(eq(deviceIntents.id, intentId));
  }

  async claim(intentId: string, attempts: number): Promise<boolean> {
    const [row] = await this.db
      .update(deviceIntents)
      .set({
        attempts: sql`${deviceIntents.attempts} + 1`,
      })
      .where(and(eq(deviceIntents.id, intentId), eq(deviceIntents.attempts, attempts),
        isNull(deviceIntents.doneAt), gt(deviceIntents.expiresAt, new Date())))
      .returning({ id: deviceIntents.id });
    return Boolean(row);
  }

  /** Expire overdue pending rows (settings past 12h, etc.). */
  async expireStale(clientId: string): Promise<number> {
    const now = new Date();
    const rows = await this.db
      .update(deviceIntents)
      .set({
        doneAt: now,
        ok: false,
        result: "expired",
      })
      .where(
        and(
          eq(deviceIntents.clientId, clientId),
          isNull(deviceIntents.doneAt),
          lt(deviceIntents.expiresAt, now),
        ),
      )
      .returning({ id: deviceIntents.id });
    return rows.length;
  }
}

/**
 * Deliver pending intents for a Stick that just completed session.hello.
 * Settings: retry until TTL. Ephemeral: one attempt then timeout if send fails.
 */
export async function drainDeviceIntents(opts: {
  db: Db;
  hub: SessionHub;
  billing?: import("./billing.js").BillingService;
  voice: VoicePipeline | null | undefined;
  live: LiveSession;
  persona: Persona;
}): Promise<void> {
  if (opts.live.independentProfileId) return;
  const intents = new DeviceIntentsService(opts.db);
  await intents.expireStale(opts.live.clientId);
  const pending = await intents.listPending(opts.live.clientId);
  if (!pending.length) return;

  for (const row of pending) {
    if (row.accountId !== opts.live.accountId ||
        (opts.live.ensureCurrent && !await opts.live.ensureCurrent())) return;
    const settings = SETTINGS_KINDS.has(row.kind);
    if (!settings && row.attempts >= 1) {
      await intents.markDone(row.id, false, "timeout");
      continue;
    }

    if (!await intents.claim(row.id, row.attempts)) continue;
    try {
      const ok = await deliverOne(opts, row);
      if (ok) {
        await intents.markDone(row.id, true, "delivered");
      } else if (!settings) {
        await intents.markDone(row.id, false, "timeout");
      }
      // settings: leave pending for next hello until TTL
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!settings) {
        await intents.markDone(row.id, false, msg.slice(0, 120));
      }
      console.warn(JSON.stringify({ msg: "device_intent_deliver_failed", id: row.id, kind: row.kind, error: msg }));
    }
  }
}

async function deliverOne(
  opts: {
    hub: SessionHub;
    billing?: import("./billing.js").BillingService;
    voice: VoicePipeline | null | undefined;
    live: LiveSession;
    persona: Persona;
  },
  row: DbDeviceIntent,
): Promise<boolean> {
  const { hub, voice, live, persona } = opts;
  const v = row.value ?? {};

  switch (row.kind) {
    case "volume":
      // Already in DB / session.speakerVolume from hello — nothing to push.
      if (typeof v.speakerVolume === "number") {
        live.speakerVolume = Math.max(0, Math.min(100, Math.round(v.speakerVolume)));
      }
      return true;
    case "rename":
      // Devices label only — DB already updated at enqueue time.
      return true;
    case "layout":
      hub.send(live, {
        v: PROTOCOL_VERSION,
        type: "persona.updated",
        persona,
      });
      return true;
    case "nudge":
    case "speak": {
      if (!voice) return false;
      if (live.turnInProgress) return false;
      if (opts.billing?.meteringEnabled() && !(await opts.billing.assertCanTalk(live.accountId, live.clientId)).allowed) return false;
      const text = typeof v.text === "string" ? v.text.trim() : "";
      const lines = Array.isArray(v.lines)
        ? v.lines.map((l) => (typeof l === "string" ? l.trim() : "")).filter(Boolean)
        : text
          ? [text]
          : [];
      if (!lines.length) return true;
      const hold = row.kind === "nudge" ? await opts.billing?.reserveTurn(live.accountId, [live]) : undefined;
      if (hold && !hold.usage.allowed) return false;
      try {
        for (let i = 0; i < lines.length; i++) {
          if (live.turnInProgress || (live.ensureCurrent && !await live.ensureCurrent())) return false;
          const { durationMs } = await pushSpeakToStick({
            hub,
            voice,
            live,
            persona,
            text: lines[i]!,
          });
          if (!durationMs) return false;
          live.busyUntil = Date.now() + durationMs + 1000;
          if (i < lines.length - 1) {
            await new Promise((r) => setTimeout(r, Math.min(Math.max(durationMs, 800) + 400, 14_000)));
          }
        }
        await hold?.finish();
      } finally {
        await hold?.release();
      }
      return true;
    }
    default:
      console.warn(JSON.stringify({ msg: "device_intent_unknown_kind", kind: row.kind }));
      return false;
  }
}
