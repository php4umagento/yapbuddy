/**
 * Server-side install wizard progress (flash → Wi‑Fi → pair).
 * Web and authenticated Stick both mark fine-grained steps.
 */

import type { Db } from "../db/client.js";
import { and, desc, eq } from "drizzle-orm";
import { deviceSetupProgress, type DbDeviceSetupProgress } from "../db/schema.js";
import { id } from "../util/id.js";

/** Ordered install spine + finer USB/portal milestones. */
export const SETUP_STEPS = [
  "device_picked",
  "flash_started",
  "flash_done",
  "serial_connected",
  "improv_wifi",
  "core_cfg_sent",
  "portal_opened",
  "wifi_ok",
  "pair_code_shown",
  "pair_claimed",
  "paired",
  "done",
] as const;

export type SetupStep = (typeof SETUP_STEPS)[number];

const STEP_SET = new Set<string>(SETUP_STEPS);

export function isSetupStep(s: string): s is SetupStep {
  return STEP_SET.has(s);
}

export type SetupProgressView = {
  hardwareId: string;
  clientId: string | null;
  steps: Record<string, string>;
  done: boolean;
  updatedAt: string;
};

function toView(row: DbDeviceSetupProgress): SetupProgressView {
  return {
    hardwareId: row.hardwareId,
    clientId: row.clientId,
    steps: (row.steps ?? {}) as Record<string, string>,
    done: row.done,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class DeviceSetupService {
  constructor(private db: Db) {}

  async get(accountId: string, hardwareId: string): Promise<SetupProgressView | null> {
    const hw = hardwareId.trim();
    if (!hw) return null;
    const [row] = await this.db
      .select()
      .from(deviceSetupProgress)
      .where(and(eq(deviceSetupProgress.accountId, accountId), eq(deviceSetupProgress.hardwareId, hw)))
      .limit(1);
    return row ? toView(row) : null;
  }

  async list(accountId: string, limit = 20): Promise<SetupProgressView[]> {
    const rows = await this.db
      .select()
      .from(deviceSetupProgress)
      .where(eq(deviceSetupProgress.accountId, accountId))
      .orderBy(desc(deviceSetupProgress.updatedAt))
      .limit(Math.min(50, Math.max(1, limit)));
    return rows.map(toView);
  }

  /**
   * Merge step timestamps (first-write wins per step). Marks `done` when that step is set.
   */
  async mark(
    accountId: string,
    hardwareId: string,
    steps: string[],
    opts?: { clientId?: string | null },
  ): Promise<SetupProgressView> {
    const hw = hardwareId.trim().slice(0, 32);
    if (hw.length < 4) throw new Error("bad_hardware_id");
    const want = [...new Set(steps.map((s) => s.trim()).filter(isSetupStep))];
    if (!want.length) throw new Error("no_steps");

    const now = new Date();
    const iso = now.toISOString();
    const existing = await this.get(accountId, hw);
    const merged: Record<string, string> = { ...(existing?.steps ?? {}) };
    for (const s of want) {
      if (!merged[s]) merged[s] = iso;
    }
    const done = Boolean(merged.done) || want.includes("done");
    if (done && !merged.done) merged.done = iso;

    const clientId = opts?.clientId !== undefined ? opts.clientId : (existing?.clientId ?? null);

    if (existing) {
      await this.db
        .update(deviceSetupProgress)
        .set({
          steps: merged,
          done,
          clientId,
          updatedAt: now,
        })
        .where(and(eq(deviceSetupProgress.accountId, accountId), eq(deviceSetupProgress.hardwareId, hw)));
    } else {
      await this.db.insert(deviceSetupProgress).values({
        id: id("setup"),
        accountId,
        hardwareId: hw,
        clientId,
        steps: merged,
        done,
        updatedAt: now,
      });
    }
    const row = await this.get(accountId, hw);
    if (!row) throw new Error("setup_progress_missing");
    return row;
  }
}
