import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PluginSessionHub } from "./pluginSession.js";
import { PLUGIN_PROTOCOL_V } from "./pluginProtocol.js";

class FakeWs extends EventEmitter {
  readyState = 1;
  sent: string[] = [];
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
    this.emit("close");
  }
}

const persona = {
  buddyId: "b1",
  displayName: "Buddy",
  animal: "cat" as const,
  gender: "male" as const,
  tone: "funny" as const,
  speakingLanguage: "en" as const,
  voiceProviderVoiceId: "v",
  proactivePerDay: 1 as const,
  homeCity: "",
  webSearchEnabled: true,
  brainMode: "agent" as const,
  onboardingStatus: "done" as const,
  quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
};

describe("PluginSessionHub", () => {
  it("requestTurn resolves when plugin speaks with matching turnId", async () => {
    const hub = new PluginSessionHub({ turnTimeoutMs: 5_000 });
    const ws = new FakeWs();
    hub.attach(ws as never, "acc_1", "hermes");
    expect(hub.isOnline("acc_1", "hermes")).toBe(true);
    expect(JSON.parse(ws.sent[0]).type).toBe("hello_ok");

    const pending = hub.requestTurn({
      accountId: "acc_1",
      backend: "hermes",
      transcript: "hi",
      persona,
    });
    await vi.waitFor(() => expect(ws.sent[1]).toBeDefined());
    const turnFrame = JSON.parse(ws.sent[1]);
    expect(turnFrame.type).toBe("turn");
    expect(turnFrame.transcript).toBe("hi");

    ws.emit(
      "message",
      JSON.stringify({ v: PLUGIN_PROTOCOL_V, type: "speak", turnId: turnFrame.turnId, text: "Hello back." }),
    );
    await expect(pending).resolves.toEqual({ ok: true, text: "Hello back." });
  });

  it("requestTurn returns offline when no plugin is connected", async () => {
    const hub = new PluginSessionHub();
    const r = await hub.requestTurn({
      accountId: "acc_x",
      backend: "openclaw",
      transcript: "hi",
      persona,
    });
    expect(r).toEqual({ ok: false, error: "offline" });
  });

  it("proactive speak without turnId hits the handler", async () => {
    const speak = vi.fn(async () => undefined);
    const hub = new PluginSessionHub();
    hub.setHandlers({ speak, caption: async () => undefined, face: async () => undefined });
    const ws = new FakeWs();
    hub.attach(ws as never, "acc_1", "openclaw");
    ws.emit("message", JSON.stringify({ v: PLUGIN_PROTOCOL_V, type: "speak", text: "Doorbell." }));
    await vi.waitFor(() => expect(speak).toHaveBeenCalledWith("acc_1", "Doorbell."));
  });

  it("cancelPending rejects waiters and sends cancel to the plugin", async () => {
    const hub = new PluginSessionHub({ turnTimeoutMs: 5_000 });
    const ws = new FakeWs();
    hub.attach(ws as never, "acc_1", "hermes");
    const pending = hub.requestTurn({
      accountId: "acc_1",
      backend: "hermes",
      transcript: "hi",
      persona,
    });
    await vi.waitFor(() => expect(ws.sent[1]).toBeDefined());
    const turnFrame = JSON.parse(ws.sent[1]);
    hub.cancelPending("acc_1");
    await expect(pending).resolves.toEqual({ ok: false, error: "failed" });
    expect(ws.sent.some((s) => JSON.parse(s).type === "cancel" && JSON.parse(s).turnId === turnFrame.turnId)).toBe(
      true,
    );
  });

  it("rechecks authorization before accepting messages or sending turns", async () => {
    let state: "active" | "inactive" | "revoked" = "active";
    const speak = vi.fn(async () => undefined);
    const hub = new PluginSessionHub();
    hub.setHandlers({ speak, caption: async () => undefined, face: async () => undefined });
    const ws = new FakeWs();
    hub.attach(ws as never, "acc_1", "hermes", async () => state);

    state = "inactive";
    ws.emit("message", JSON.stringify({ v: PLUGIN_PROTOCOL_V, type: "speak", text: "Disabled" }));
    const turn = { accountId: "acc_1", backend: "hermes", transcript: "hi", persona } as const;
    expect(await hub.requestTurn(turn)).toEqual({ ok: false, error: "offline" });
    expect(speak).not.toHaveBeenCalled();

    state = "revoked";
    expect(await hub.requestTurn(turn)).toEqual({ ok: false, error: "offline" });
    expect(ws.readyState).toBe(3);
    expect(hub.isOnline("acc_1", "hermes")).toBe(false);
  });

  it("status frames become captions", async () => {
    const caption = vi.fn(async () => undefined);
    const hub = new PluginSessionHub();
    hub.setHandlers({ speak: async () => undefined, caption, face: async () => undefined });
    const ws = new FakeWs();
    hub.attach(ws as never, "acc_1", "hermes");
    ws.emit("message", JSON.stringify({ v: PLUGIN_PROTOCOL_V, type: "status", text: "Looking up…" }));
    await vi.waitFor(() => expect(caption).toHaveBeenCalledWith("acc_1", "Looking up…"));
  });
});
