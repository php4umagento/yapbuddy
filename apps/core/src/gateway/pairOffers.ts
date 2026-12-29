import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import { PROTOCOL_VERSION, pairingCodeSchema } from "@yapbuddy/protocol";

/**
 * Unpaired Sticks advertise their on-screen code over WS. When Devices claims
 * that code, we nudge the matching Stick(s) to show “press the button”.
 */
type Offer = { id: string; code: string; expiresAt: number };

export class PairOfferHub {
  private byCode = new Map<string, Set<WebSocket>>();
  private codeByWs = new Map<WebSocket, Offer>();

  /** Stick is showing `code` — replace any prior offer from this socket. */
  advertise(ws: WebSocket, code: string) {
    if (!pairingCodeSchema.safeParse(code).success) return;
    const prev = this.codeByWs.get(ws);
    if (prev?.code === code && prev.expiresAt > Date.now()) return;
    this.clear(ws);
    this.codeByWs.set(ws, { id: randomUUID(), code, expiresAt: Date.now() + 10 * 60_000 });
    const set = this.byCode.get(code) ?? new Set();
    set.add(ws);
    this.byCode.set(code, set);
  }

  clear(ws: WebSocket) {
    const code = this.codeByWs.get(ws)?.code;
    this.codeByWs.delete(ws);
    if (!code) return;
    const set = this.byCode.get(code);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) this.byCode.delete(code);
  }

  private offeringSocket(code: string) {
    const sockets = [...(this.byCode.get(code) ?? [])].filter(ws =>
      ws.readyState === ws.OPEN && (this.codeByWs.get(ws)?.expiresAt ?? 0) > Date.now());
    return sockets.length === 1 ? sockets[0] : undefined;
  }

  offerId(code: string, ws?: WebSocket): string | undefined {
    const socket = this.offeringSocket(code);
    return socket && (!ws || ws === socket) ? this.codeByWs.get(socket)?.id : undefined;
  }

  notifyClaimed(code: string, offerId: string, message: string): boolean {
    const socket = this.offeringSocket(code);
    if (!socket || this.codeByWs.get(socket)?.id !== offerId) return false;
    socket.send(JSON.stringify({ v: PROTOCOL_VERSION, type: "pair.claimed", message }));
    return true;
  }
}
