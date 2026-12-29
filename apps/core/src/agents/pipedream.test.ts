import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { LlmAdapter } from "../voice/types.js";
import {
  createPipedreamChannel,
  pipedreamConfigured,
  verifyPipedreamSignature,
} from "./pipedream.js";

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

const env = {
  clientId: "cid",
  clientSecret: "csecret",
  projectId: "proj_1",
  environment: "development" as const,
  mcpUrl: "https://mcp.test/v3",
};

type Call = { url: string; headers: Record<string, string>; body: any };

/** Fake Pipedream OAuth + MCP (JSON-RPC over HTTP, SSE for tools/call). */
function fakePipedream(toolResultText: string) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, headers: init.headers as Record<string, string>, body });
    if (url.endsWith("/v1/oauth/token")) {
      return Response.json({ access_token: "pd_tok", expires_in: 3600 });
    }
    if (body?.method === "initialize") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-03-26" } }), {
        headers: { "content-type": "application/json", "mcp-session-id": "sess_1" },
      });
    }
    if (body?.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (body?.method === "tools/list") {
      return Response.json({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          tools: [
            {
              name: "slack_send_message",
              description: "Send a Slack message",
              inputSchema: { type: "object", properties: { text: { type: "string" } } },
            },
          ],
        },
      });
    }
    if (body?.method === "tools/call") {
      const msg = { jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: toolResultText }] } };
      return new Response(`event: message\ndata: ${JSON.stringify(msg)}\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    }
    return new Response("nope", { status: 404 });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

function scriptedLlm(): LlmAdapter & { seen: unknown[] } {
  const seen: unknown[] = [];
  let round = 0;
  return {
    id: "scripted",
    seen,
    async complete(opts) {
      seen.push(opts);
      round++;
      if (round === 1) {
        return {
          kind: "tool_calls",
          calls: [{ id: "c1", name: "slack_send_message", args: { text: "hi" } }],
          rawAssistant: {
            role: "assistant",
            content: null,
            tool_calls: [{ id: "c1", type: "function", function: { name: "slack_send_message", arguments: '{"text":"hi"}' } }],
          },
        };
      }
      return { kind: "text", text: "Posted it to Slack." };
    },
  };
}

describe("pipedreamConfigured", () => {
  it("needs client id, secret and project", () => {
    expect(pipedreamConfigured(env)).toBe(true);
    expect(pipedreamConfigured({ ...env, projectId: "" })).toBe(false);
    expect(pipedreamConfigured({ ...env, clientSecret: "" })).toBe(false);
  });
});

describe("createPipedreamChannel", () => {
  it("soft-fails when no Core LLM is available", async () => {
    const ch = createPipedreamChannel(env, { llm: null });
    const r = await ch.completeTurn({ transcript: "hi", persona, accountId: "acc_1" });
    expect(r.source).toBe("fallback");
    expect(r.replyText.length).toBeGreaterThan(5);
  });

  it("soft-fails when Pipedream is unreachable", async () => {
    const ch = createPipedreamChannel(env, {
      llm: scriptedLlm(),
      fetchImpl: (async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch,
    });
    const r = await ch.completeTurn({ transcript: "hi", persona, accountId: "acc_1" });
    expect(r.source).toBe("fallback");
  });

  it("runs a bounded MCP tool loop scoped to the account", async () => {
    const pd = fakePipedream("ok, message ts=123");
    const llm = scriptedLlm();
    const ch = createPipedreamChannel(env, { llm, fetchImpl: pd.fetchImpl });
    const r = await ch.completeTurn({ transcript: "tell slack hi", persona, accountId: "acc_42" });
    expect(r).toEqual({ replyText: "Posted it to Slack.", source: "pipedream" });

    const mcp = pd.calls.filter((c) => c.url === env.mcpUrl);
    expect(mcp.map((c) => c.body.method)).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/list",
      "tools/call",
    ]);
    for (const c of mcp) {
      expect(c.headers.Authorization).toBe("Bearer pd_tok");
      expect(c.headers["x-pd-external-user-id"]).toBe("acc_42");
      expect(c.headers["x-pd-project-id"]).toBe("proj_1");
      expect(c.headers["x-pd-environment"]).toBe("development");
    }
    expect(mcp[2]!.headers["mcp-session-id"]).toBe("sess_1");
    expect(mcp[3]!.body.params).toEqual({ name: "slack_send_message", arguments: { text: "hi" } });
  });

  it("speaks a short connect prompt instead of a raw Connect Link", async () => {
    const pd = fakePipedream(
      "Authorization required. Connect here: https://pipedream.com/_static/connect.html?token=ctok_abc&connectLink=true&app=slack",
    );
    const ch = createPipedreamChannel(env, { llm: scriptedLlm(), fetchImpl: pd.fetchImpl });
    const r = await ch.completeTurn({ transcript: "tell slack hi", persona, accountId: "acc_42" });
    expect(r.source).toBe("pipedream");
    expect(r.replyText).not.toMatch(/https?:/);
    expect(r.replyText.toLowerCase()).toContain("account");
  });
});

describe("verifyPipedreamSignature", () => {
  const body = '{"accountId":"acc_1","text":"Doorbell"}';
  const secret = "whsec_test";
  const sig = createHmac("sha256", secret).update(body).digest("hex");

  it("accepts hex and sha256= prefixed signatures", () => {
    expect(verifyPipedreamSignature(body, sig, secret)).toBe(true);
    expect(verifyPipedreamSignature(body, `sha256=${sig}`, secret)).toBe(true);
  });

  it("matches a fixed known vector", () => {
    expect(createHmac("sha256", "key").update("The quick brown fox jumps over the lazy dog").digest("hex")).toBe(
      "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
    );
    expect(
      verifyPipedreamSignature(
        "The quick brown fox jumps over the lazy dog",
        "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
        "key",
      ),
    ).toBe(true);
  });

  it("rejects tampered bodies, wrong secrets and missing headers", () => {
    expect(verifyPipedreamSignature(body + " ", sig, secret)).toBe(false);
    expect(verifyPipedreamSignature(body, sig, "other")).toBe(false);
    expect(verifyPipedreamSignature(body, undefined, secret)).toBe(false);
    expect(verifyPipedreamSignature(body, "zz", secret)).toBe(false);
  });
});
