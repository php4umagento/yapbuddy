import { expect, it, vi } from "vitest";
import type { ServerMessage } from "@yapbuddy/protocol";
import { SessionHub, type LiveSession } from "./sessions.js";

it("excludes private sessions from account broadcasts and agent targets but retains admin access", () => {
  const hub = new SessionHub();
  function connect(clientId: string, independentProfileId?: string) {
    const ws = { readyState: 1, OPEN: 1, send: vi.fn() };
    const live: LiveSession = {
      ws: ws as unknown as LiveSession["ws"], clientId, independentProfileId, accountId: "family",
      kind: "stick", audioChunks: [], buddyId: independentProfileId ?? "shared",
    };
    hub.add(live);
    return live;
  }
  const shared = connect("one");
  const privateStick = connect("two", "private");
  hub.fanoutAccount("family", { type: "persona.updated", persona: { buddyId: "new" } } as ServerMessage);
  expect(shared.ws.send).toHaveBeenCalledOnce();
  expect(privateStick.ws.send).not.toHaveBeenCalled();
  expect(privateStick.buddyId).toBe("private");
  expect(hub.sessionsForAccount("family")).toEqual([shared]);
  expect(hub.connectionsForAccount("family")).toEqual([shared, privateStick]);
});
