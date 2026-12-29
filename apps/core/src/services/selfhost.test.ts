import { afterEach, describe, expect, it, vi } from "vitest";
import { assertAuthSafety, loadEnv } from "@yapbuddy/config";
import { createVoicePipeline } from "../voice/factory.js";
import { changes, protect, unprotect } from "./selfhost.js";

describe("owner settings", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("keeps credentials encrypted and binds them to the server", () => {
    const keys = { OPENAI_API_KEY: "test-key-only" };
    const value = protect(keys, "test-secret");
    expect(value).not.toContain(keys.OPENAI_API_KEY);
    expect(unprotect(value, "test-secret")).toEqual(keys);
    expect(() => unprotect(value, "other-secret")).toThrow();
    expect(protect(keys, "test-secret")).not.toBe(value);
  });
  it("accepts only bounded integer limits and known provider names", () => {
    for (const body of [{ daily: -1 }, { monthly: .3 }, { keys: { ADMIN_API_SECRET: "x" } }, { keys: { OPENAI_API_KEY: "x\ny" } }]) {
      expect(changes.safeParse(body).success).toBe(false);
    }
    expect(changes.parse({ monthly: 0 })).toEqual({ monthly: 0 });
  });
  it("rejects the known desk secret and mixed local/cloud credentials in production", () => {
    const base = { NODE_ENV: "production", BETTER_AUTH_SECRET: "a".repeat(32) };
    expect(() => assertAuthSafety(loadEnv({ ...base, ADMIN_API_SECRET: "dev-admin-secret-change-me" }))).toThrow();
    expect(() => assertAuthSafety(loadEnv({ ...base, LOCAL_AI_URL: "http://ai/v1", OPENAI_API_KEY: "cloud" }))).toThrow();
  });
  it("tests all local voice stages without calling cloud endpoints", async () => {
    const requests: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      requests.push(url);
      if (url.endsWith("/speech")) return new Response("audio");
      return Response.json({ text: "hello", choices: [{ message: { content: "OK" } }] });
    });
    const voice = createVoicePipeline(loadEnv({
      LOCAL_AI_URL: "http://ollama:11434/v1/", LOCAL_TTS_URL: "http://speech/v1", LOCAL_STT_URL: "http://listen/v1",
    }));
    expect(await voice.checkProviders()).toEqual({ speech: true, voice: true, brain: true });
    expect(requests.sort()).toEqual(["http://listen/v1/audio/transcriptions", "http://ollama:11434/v1/chat/completions", "http://speech/v1/audio/speech"]);
  });
});
