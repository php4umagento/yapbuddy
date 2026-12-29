import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { loadEnv } from "@yapbuddy/config";
import { AgentRuntime } from "./runtime.js";
import { PluginSessionHub } from "./pluginSession.js";
import { PLUGIN_PROTOCOL_V } from "./pluginProtocol.js";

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

const base = { transcript: "lights off", persona, accountId: "acc_1", buddyId: "b1" };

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

function runtime(plugins?: PluginSessionHub, extra: Record<string, string> = {}) {
  return new AgentRuntime(loadEnv({ VOICE_MOCK: "1", WEBHOOK_ALLOW_PRIVATE: "1", ...extra }), {
    llm: null,
    plugins: plugins ?? null,
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("AgentRuntime.status / configured", () => {
  it("every backend is selectable; hermes/openclaw need pair token", () => {
    const rt = runtime();
    expect(rt.status()).toMatchObject({ hermes: true, openclaw: true, pluginOutbound: true });
    expect(rt.configured("hermes")).toBe(false);
    expect(rt.configured("hermes", { agentPairToken: "ybp_x" })).toBe(true);
    expect(rt.configured("openclaw", { agentPairToken: "ybp_x" })).toBe(true);
    expect(rt.configured("pipedream")).toBe(false);
  });
});

describe("AgentRuntime.completeTurn routing", () => {
  it("hermes two_way → plugin turn / speak (not HTTP /v1/runs)", async () => {
    const plugins = new PluginSessionHub({ turnTimeoutMs: 5_000 });
    const ws = new FakeWs();
    plugins.attach(ws as never, "acc_1", "hermes");
    const rt = runtime(plugins);

    const pending = rt.completeTurn({
      ...base,
      backend: "hermes",
      direction: "two_way",
      creds: { agentPairToken: "ybp_x" },
    });
    await vi.waitFor(() => expect(ws.sent.find(s => s.includes('"turn"'))).toBeDefined());
    const turn = JSON.parse(ws.sent.find((s) => s.includes('"turn"'))!);
    ws.emit(
      "message",
      JSON.stringify({ v: PLUGIN_PROTOCOL_V, type: "speak", turnId: turn.turnId, text: "Done, lights off." }),
    );
    await expect(pending).resolves.toEqual({ replyText: "Done, lights off.", source: "hermes" });
  });

  it("hermes two_way offline → local soft-fail line", async () => {
    const r = await runtime().completeTurn({
      ...base,
      backend: "hermes",
      direction: "two_way",
      creds: { agentPairToken: "ybp_x" },
    });
    expect(r.source).toBe("fallback");
    expect(r.local).toBe(true);
    expect(r.replyText).toMatch(/plugin isn't connected|Hermes/i);
  });

  it("webhook one_way → POSTs yapbuddy.speech, speaks local ack, never the response", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.type).toBe("yapbuddy.speech");
      expect(body.transcript).toBe("lights off");
      return new Response("ignored speak body", { status: 200 });
    });
    const rt = new AgentRuntime(loadEnv({ VOICE_MOCK: "1", WEBHOOK_ALLOW_PRIVATE: "1" }), {
      llm: null,
      fetchImpl: fetchMock as never,
    });
    const out = await rt.completeTurn({
      ...base,
      backend: "webhook",
      direction: "one_way",
      webhook: { url: "https://hooks.example.com/x", secret: null },
    });
    expect(out.local).toBe(true);
    expect(out.replyText.toLowerCase()).toMatch(/sent/);
    expect(fetchMock).toHaveBeenCalled();
  });

  it("limits the Home Assistant exception to the operator-selected webhook", async () => {
    const url = "https://192.168.1.2/api/webhook/test";
    const fetchMock = vi.fn(async () => new Response("OK"));
    const rt = new AgentRuntime(loadEnv({ HOME_ASSISTANT_WEBHOOK_URL: url }), { fetchImpl: fetchMock });
    for (const candidate of [url, url + "-other"]) {
      await rt.completeTurn({ ...base, backend: "webhook", direction: "one_way", webhook: { url: candidate, secret: null } });
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: "manual" }));
  });

  it("webhook two_way → speaks { speak } from the response when present", async () => {
    const fetchMock = vi.fn(async () => Response.json({ speak: "Logged." }));
    const rt = new AgentRuntime(loadEnv({ VOICE_MOCK: "1", WEBHOOK_ALLOW_PRIVATE: "1" }), {
      llm: null,
      fetchImpl: fetchMock as never,
    });
    const out = await rt.completeTurn({
      ...base,
      backend: "webhook",
      direction: "two_way",
      webhook: { url: "https://hooks.example.com/x", secret: null },
    });
    expect(out).toEqual({ replyText: "Logged.", source: "webhook" });
  });
});
