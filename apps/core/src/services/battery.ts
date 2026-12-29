import { and, asc, eq, gt } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { batterySamples } from "../db/schema.js";
import { id } from "../util/id.js";

type Reading = {
  batteryPct?: number;
  batteryMv?: number;
  usb?: boolean;
  charging?: boolean;
  uptimeS?: number;
  screenOnS?: number;
  event?: string;
};

/** Infer Stick power mode between two heartbeats (unplugged only). */
export function inferPowerMode(
  a: { uptimeS?: number; screenOnS?: number; event?: string },
  b: { uptimeS?: number; screenOnS?: number; event?: string },
  dtSec: number,
): "screen_on" | "panel_off" | "deep_sleep" | "reboot" | "mixed" {
  const aUp = a.uptimeS ?? 0;
  const bUp = b.uptimeS ?? 0;
  const aSon = a.screenOnS ?? 0;
  const bSon = b.screenOnS ?? 0;
  if (a.event === "sleep" || b.event === "wake") return "deep_sleep";
  if (b.event === "boot" && bUp <= 10) return "reboot";
  if (bUp + 5 < aUp) return "deep_sleep";
  const dSon = bSon - aSon;
  if (dSon <= 1) return "panel_off";
  if (dtSec > 0 && dSon >= dtSec * 0.7) return "screen_on";
  return "mixed";
}

export async function recordBatterySample(
  db: Db,
  clientId: string,
  r: Reading,
  opts?: { telemetry?: boolean },
): Promise<void> {
  if (r.batteryPct == null && r.batteryMv == null) return;
  // Basic telemetry sink — skip DB + info log unless allowed (docs/TELEMETRY.md).
  if (!opts?.telemetry) return;
  console.log(JSON.stringify({ msg: "battery_sample", clientId, ...r }));
  await db.insert(batterySamples).values({
    id: id("bat"),
    clientId,
    pct: r.batteryPct,
    mv: r.batteryMv,
    usb: r.usb,
    charging: r.charging,
    uptimeS: r.uptimeS,
    screenOnS: r.screenOnS,
    event: r.event,
  });
}

export type BatterySample = { at: Date; pct: number | null; mv: number | null; usb: boolean | null };

/**
 * Drain while unplugged: per run of consecutive battery samples, % and mV lost per hour.
 * Gaps (deep sleep) stay inside a run, so a run covers awake and asleep time together.
 */
export function drainRuns(samples: BatterySample[]) {
  const runs: Array<{ from: Date; to: Date; hours: number; pctPerHour: number | null; mvPerHour: number | null }> = [];
  let start: BatterySample | null = null;
  let last: BatterySample | null = null;
  const close = () => {
    if (!start || !last || last.at <= start.at) return;
    const hours = (last.at.getTime() - start.at.getTime()) / 3_600_000;
    const rate = (a: number | null, b: number | null) =>
      a == null || b == null ? null : Math.round(((a - b) / hours) * 10) / 10;
    runs.push({ from: start.at, to: last.at, hours: Math.round(hours * 100) / 100, pctPerHour: rate(start.pct, last.pct), mvPerHour: rate(start.mv, last.mv) });
  };
  for (const s of samples) {
    if (s.usb) {
      close();
      start = last = null;
      continue;
    }
    start ??= s;
    last = s;
  }
  close();
  return runs;
}

export async function batteryReport(db: Db, clientId: string, hours: number) {
  const since = new Date(Date.now() - hours * 3_600_000);
  const samples = await db
    .select()
    .from(batterySamples)
    .where(and(eq(batterySamples.clientId, clientId), gt(batterySamples.at, since)))
    .orderBy(asc(batterySamples.at));
  return { clientId, hours, runs: drainRuns(samples), samples };
}
