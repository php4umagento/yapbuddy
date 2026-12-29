import { describe, expect, it, vi } from "vitest";
import { createHermesChannel, parseSpeak } from "./hermes.js";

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
  quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
};

describe("parseSpeak", () => {
  it("reads Kai speak and Hermes output", () => {
    expect(parseSpeak({ speak: "Hi" })).toBe("Hi");
    expect(parseSpeak({ output: "Done." })).toBe("Done.");
    expect(parseSpeak({ result: { speak: "A" } })).toBe("A");
    expect(parseSpeak({ run_id: "r1", status: "started" })).toBe("");
  });
});

describe("createHermesChannel", () => {
  it("returns fallback when Hermes is unreachable", async () => {
    const ch = createHermesChannel({
      baseUrl: "http://127.0.0.1:9",
      allowPrivate: true, // exercise fetch failure, not SSRF
    });
    const result = await ch.completeTurn({ transcript: "hello", persona });
    expect(result.source).toBe("fallback");
    expect(result.replyText.length).toBeGreaterThan(5);
  });

  it("uses sync { speak } when the relay returns it immediately", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ speak: "Lights are off." }));
    const ch = createHermesChannel({
      baseUrl: "http://hermes.test",
      allowPrivate: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const r = await ch.completeTurn({ transcript: "lights off", persona });
    expect(r).toEqual({ replyText: "Lights are off.", source: "hermes" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchImpl.mock.calls[0][1] as RequestInit).body));
    expect(body.input).toBe("lights off");
    expect(body.instructions).toContain("spoken voice");
  });

  it("polls stock Hermes after 202 + run_id until output is ready", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/v1/runs") && !url.includes("run_")) {
        return new Response(JSON.stringify({ run_id: "run_abc", status: "started" }), {
          status: 202,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/v1/runs/run_abc")) {
        if (fetchImpl.mock.calls.filter((c) => String(c[0]).includes("run_abc")).length < 2) {
          return Response.json({ run_id: "run_abc", status: "running" });
        }
        return Response.json({
          object: "hermes.run",
          run_id: "run_abc",
          status: "completed",
          output: "Kitchen lights are off.",
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const sleep = vi.fn(async () => undefined);
    const ch = createHermesChannel({
      baseUrl: "http://hermes.test",
      allowPrivate: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep,
      timeoutMs: 10_000,
    });
    const r = await ch.completeTurn({ transcript: "turn off kitchen lights", persona });
    expect(r).toEqual({ replyText: "Kitchen lights are off.", source: "hermes" });
    expect(sleep.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it("falls back to /v1/chat/completions when /v1/runs is missing", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/v1/runs")) return new Response("nope", { status: 404 });
      if (url.endsWith("/v1/chat/completions")) {
        return Response.json({
          choices: [{ message: { content: "Hey — one short line." } }],
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const ch = createHermesChannel({
      baseUrl: "http://hermes.test",
      allowPrivate: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const r = await ch.completeTurn({ transcript: "hi", persona });
    expect(r).toEqual({ replyText: "Hey — one short line.", source: "hermes" });
  });

  it("falls back when a polled run fails", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/v1/runs")) {
        return new Response(JSON.stringify({ run_id: "run_x", status: "started" }), { status: 202 });
      }
      return Response.json({ run_id: "run_x", status: "failed", error: "boom" });
    });
    const ch = createHermesChannel({
      baseUrl: "http://hermes.test",
      allowPrivate: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: async () => undefined,
      timeoutMs: 5_000,
    });
    const r = await ch.completeTurn({ transcript: "hi", persona });
    expect(r.source).toBe("fallback");
    expect(r.replyText).toMatch(/isn't answering|check Hermes/i);
  });
});
