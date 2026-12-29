import { PROTOCOL_VERSION } from "@yapbuddy/protocol";
import { and, eq } from "drizzle-orm";
import type { createDb, Db } from "../db/client.js";
import { clients } from "../db/schema.js";
import type { LiveSession, SessionHub } from "./sessions.js";

function disconnect(live: LiveSession, revoked: boolean) {
  live.audioChunks = [];
  if (live.ws.readyState !== live.ws.OPEN) return;
  if (revoked) {
    // Flush the unpair instruction before closing, including when the DB
    // notification beats the HTTP revoke handler to this socket.
    live.ws.send(JSON.stringify({ v: PROTOCOL_VERSION, type: "client.revoke", reason: "revoked_by_user" }));
    live.ws.close();
  } else {
    live.ws.terminate();
  }
}

export function disconnectStale(hub: SessionHub, id?: string, epoch?: number, revoked = false) {
  for (const live of hub.allSessions()) {
    if (live.kind !== "stick" || (id && live.clientId !== id)) continue;
    if (epoch !== undefined && live.privacyEpoch !== undefined && live.privacyEpoch >= epoch) continue;
    hub.remove(live);
    disconnect(live, revoked);
  }
}

export async function listenForStickChanges(sql: ReturnType<typeof createDb>["sql"], hub: SessionHub) {
  return sql.listen("stick_invalidated", payload => {
    try {
      const [id, epoch, revoked] = JSON.parse(payload);
      if (typeof id === "string" && id && Number.isInteger(epoch)) disconnectStale(hub, id, epoch, revoked === true);
    } catch { /* ignore malformed notifications */ }
  }, () => {
    // A reconnect may have missed notifications. Require a fresh handshake.
    disconnectStale(hub);
  });
}

// The notification interrupts streams. This check also covers delayed or lost
// notifications. Lock only during short DB writes, never across provider calls.
export async function sessionCurrent(db: Db, live: LiveSession, lock = false) {
  if (live.ws.readyState !== live.ws.OPEN) return false;
  if (live.kind !== "stick") return live.ensureCurrent ? live.ensureCurrent() : true;
  const query = db.select({ epoch: clients.privacyEpoch, status: clients.status }).from(clients).where(and(
    eq(clients.id, live.clientId), eq(clients.accountId, live.accountId),
  ));
  const [row] = await (lock ? query.for("update") : query);
  if (!row || row.status !== "active" || row.epoch !== live.privacyEpoch) {
    disconnect(live, !row || row.status === "revoked");
    return false;
  }
  return live.ws.readyState === live.ws.OPEN;
}
