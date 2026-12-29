import { normalizeDeviceModel, type ClientMessage } from "@yapbuddy/protocol";
import { and, eq } from "drizzle-orm";
import type { Env } from "@yapbuddy/config";
import type { Db } from "../db/client.js";
import { clients, deviceProfiles } from "../db/schema.js";
import { FirmwareService, stickCanFetchOtaUrl } from "../services/firmware.js";
import { stickBatteryAllowsOta } from "../services/otaBattery.js";
import type { LiveSession } from "./sessions.js";

export const UPDATE_TIMEOUT_MS = 120_000;

type Request = Extract<ClientMessage, { type: "firmware.check" | "firmware.result" }> | "queued";

// Deliberately has no voice, shared memory, or account broadcast dependencies.
// A session can acknowledge only the build offered to this connection.
export async function privateFirmware(db: Db, env: Env, live: LiveSession, request: Request,
  send: (message: object) => void) {
  const id = live.independentProfileId;
  if (!id || live.ws.readyState !== live.ws.OPEN) return;
  const previous = live.privateUpdate;
  const result = request !== "queued" && request.type === "firmware.result" ? request : undefined;
  if (result && (!previous || ((result.ok || result.version) && result.version !== previous.version))) return;
  if (!result && previous && previous.until > Date.now()) return;

  const offer = await db.transaction(async tx => {
    // Serialize with re-pairing, mode switches and new admin release targets.
    const [row] = await tx.select({ client: clients }).from(clients)
      .innerJoin(deviceProfiles, eq(deviceProfiles.clientId, clients.id))
      .where(and(eq(deviceProfiles.id, id), eq(clients.accountId, live.accountId),
        eq(clients.id, live.clientId), eq(clients.status, "active"))).for("update");
    if (!row) {
      live.ws.close();
      return;
    }
    const client = row.client;
    const target = eq(clients.id, client.id);
    const clear = { pendingOta: false, pendingOtaVersion: null, otaSuccessPending: false };
    if (result && previous) {
      const replaced = client.pendingOta && client.pendingOtaVersion !== previous.target;
      if (result.ok) {
        await tx.update(clients).set({
          ...(replaced ? {} : clear), firmwareVersion: previous.version, otaSuccessPending: false,
        }).where(target);
      } else if (!replaced && result.error !== "battery_low" && result.error !== "too_hot") {
        // The Stick latches failed builds. Do not push the same bad image on every heartbeat.
        await tx.update(clients).set(clear).where(target);
      }
      return;
    }
    if (request === "queued" && !client.pendingOta) return;
    const check = request !== "queued" && request.type === "firmware.check" ? request : undefined;
    if (client.deviceModel && check?.deviceModel && check.deviceModel !== client.deviceModel) return;
    const model = normalizeDeviceModel(client.deviceModel ?? check?.deviceModel);
    const current = check?.currentVersion || client.firmwareVersion;
    if (!current) return;
    if (check && (current !== client.firmwareVersion || (!client.deviceModel && check.deviceModel))) {
      await tx.update(clients).set({ firmwareVersion: current, deviceModel: model }).where(target);
    }
    const version = client.pendingOta ? client.pendingOtaVersion : null;
    const next = await new FirmwareService(tx, env).offerForClient(model, current, version);
    if (!next.available || !stickCanFetchOtaUrl(current, next.url)) {
      if (client.pendingOta) await tx.update(clients).set(clear).where(target);
      return;
    }
    if (!stickBatteryAllowsOta(client.lastBatteryPct)) return;
    return { next, target: version };
  });
  if (result) live.privateUpdate = undefined;
  // A scheduled alert may have started while the release lookup was in flight.
  if (offer && live.privateAnnouncement) await live.privateAnnouncement;
  if (!offer || live.ws.readyState !== live.ws.OPEN) return;
  live.privateUpdate = { version: offer.next.version, target: offer.target, until: Date.now() + UPDATE_TIMEOUT_MS };
  send({ type: "firmware.offer", ...offer.next });
}
