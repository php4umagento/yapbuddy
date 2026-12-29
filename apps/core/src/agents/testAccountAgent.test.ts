import { describe, expect, it, vi } from "vitest";
import { EMPTY_AGENT_CREDS } from "./types.js";
import { testAccountAgent } from "./testAccountAgent.js";
import type { AccountBrain } from "../services/persona.js";
import type { PluginSessionHub } from "./pluginSession.js";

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
  brainMode: "buddy" as const,
  onboardingStatus: "done" as const,
  quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
};

function brain(partial: Partial<AccountBrain> = {}): AccountBrain {
  return {
    backend: "buddy",
    direction: "two_way",
    webhookUrl: "",
    webhookSecret: null,
    ...EMPTY_AGENT_CREDS,
    ...partial,
  };
}

const base = {
  accountId: "acc_1",
  buddyId: "b1",
  persona,
  allowPrivateWebhooks: true,
};

describe("testAccountAgent", () => {
  it("buddy is always ok", async () => {
    const r = await testAccountAgent({
      ...base,
      brain: brain(),
      backend: "buddy",
      direction: "two_way",
    });
    expect(r).toEqual({ ok: true, backend: "buddy", direction: "two_way", detail: "buddy_ready" });
  });

  it("hermes two_way fails when pair token missing", async () => {
    const r = await testAccountAgent({
      ...base,
      brain: brain({ agentPairToken: null }),
      backend: "hermes",
      direction: "two_way",
    });
    expect(r.ok).toBe(false);
    expect(r.detail).toBe("not_configured");
    expect(r.pluginOnline).toBe(false);
  });

  it("hermes two_way reports plugin online / offline", async () => {
    const plugins = {
      isOnline: vi.fn((accountId: string, backend: string) => accountId === "acc_1" && backend === "hermes"),
    } as unknown as PluginSessionHub;

    const online = await testAccountAgent({
      ...base,
      brain: brain({ agentPairToken: "ybp_x" }),
      backend: "hermes",
      direction: "two_way",
      plugins,
    });
    expect(online).toMatchObject({ ok: true, detail: "plugin_online", pluginOnline: true });

    const offline = await testAccountAgent({
      ...base,
      brain: brain({ agentPairToken: "ybp_x" }),
      backend: "openclaw",
      direction: "two_way",
      plugins,
    });
    expect(offline).toMatchObject({ ok: false, detail: "plugin_offline", pluginOnline: false });
  });

  it("webhook posts yapbuddy.test and passes on 2xx", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    const r = await testAccountAgent({
      ...base,
      brain: brain({ webhookUrl: "https://hooks.example.com/yb" }),
      backend: "webhook",
      direction: "one_way",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(r).toMatchObject({ ok: true, detail: "webhook_ok", status: 204 });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [, init] = fetchImpl.mock.calls[0]!;
    expect((init as RequestInit).headers).toMatchObject({ "X-YapBuddy-Event": "test" });
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.type).toBe("yapbuddy.test");
    expect(body.transcript).toBe("__yapbuddy_test__");
  });

  it("webhook fails when URL missing or remote errors", async () => {
    const missing = await testAccountAgent({
      ...base,
      brain: brain(),
      backend: "webhook",
      direction: "one_way",
    });
    expect(missing).toMatchObject({ ok: false, detail: "not_configured" });

    const fetchImpl = vi.fn(async () => new Response("nope", { status: 500 }));
    const bad = await testAccountAgent({
      ...base,
      brain: brain({ webhookUrl: "https://hooks.example.com/yb" }),
      backend: "hermes",
      direction: "one_way",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(bad.ok).toBe(false);
    expect(bad.detail).toBe("http_500");
    expect(bad.status).toBe(500);
  });

  it("pipedream two_way needs creds and probes OAuth", async () => {
    const missing = await testAccountAgent({
      ...base,
      brain: brain(),
      backend: "pipedream",
      direction: "two_way",
    });
    expect(missing).toMatchObject({ ok: false, detail: "not_configured" });

    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).includes("/oauth/token")) {
        return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
      }
      return new Response("no", { status: 404 });
    });
    const ok = await testAccountAgent({
      ...base,
      brain: brain({
        pipedreamClientId: "cid",
        pipedreamClientSecret: "sec",
        pipedreamProjectId: "proj_1",
      }),
      backend: "pipedream",
      direction: "two_way",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(ok).toMatchObject({ ok: true, detail: "pipedream_ok" });
  });
});
