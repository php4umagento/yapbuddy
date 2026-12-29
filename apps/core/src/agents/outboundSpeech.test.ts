import { describe, expect, it, vi } from "vitest";
import {
  blockedTargetReason,
  postSpeechWebhook,
  speechAckLine,
  yapbuddySpeechPayload,
} from "./outboundSpeech.js";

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

const payload = yapbuddySpeechPayload({
  accountId: "acc_1",
  buddyId: "b1",
  transcript: "turn off the lights",
  persona,
  profile: { name: "Ann", homeCity: "Kraków", likes: "", dislikes: "", onboardingStatus: "done" },
  now: new Date("2026-11-29T21:00:00.000Z"),
});

const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];

describe("yapbuddySpeechPayload", () => {
  it("builds the v1 yapbuddy.speech contract", () => {
    expect(payload).toEqual({
      v: 1,
      type: "yapbuddy.speech",
      accountId: "acc_1",
      buddyId: "b1",
      transcript: "turn off the lights",
      language: "en",
      persona: { displayName: "Buddy", speakingLanguage: "en" },
      profile: { name: "Ann", homeCity: "Kraków", likes: "", dislikes: "", onboardingStatus: "done" },
      ts: "2026-11-29T21:00:00.000Z",
    });
  });
});

describe("blockedTargetReason", () => {
  it("blocks loopback, private, link-local and localhost", async () => {
    for (const ip of ["127.0.0.1", "10.0.0.5", "172.20.1.1", "192.168.1.9", "169.254.169.254", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "0.0.0.0", "100.64.0.1"]) {
      expect(await blockedTargetReason(new URL("https://x.test/"), async () => [{ address: ip, family: ip.includes(":") ? 6 : 4 }])).toBe("private_address");
    }
    expect(await blockedTargetReason(new URL("http://localhost:3000/"), publicLookup)).toBe("private_address");
    expect(await blockedTargetReason(new URL("http://127.0.0.1/"), publicLookup)).toBe("private_address");
  });

  it("allows public hosts and rejects non-http schemes", async () => {
    expect(await blockedTargetReason(new URL("https://hooks.example.com/x"), publicLookup)).toBeNull();
    expect(await blockedTargetReason(new URL("ftp://hooks.example.com/x"), publicLookup)).toBe("bad_scheme");
  });
});

describe("postSpeechWebhook", () => {
  it("rejects a private target unless allowPrivate", async () => {
    const fetchImpl = vi.fn();
    const r = await postSpeechWebhook({
      url: "http://127.0.0.1:9/hook",
      payload,
      allowPrivate: false,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(r).toEqual({ ok: false, error: "private_address" });
    expect(fetchImpl).not.toHaveBeenCalled();

    const ok = await postSpeechWebhook({
      url: "http://127.0.0.1:9/hook",
      payload,
      allowPrivate: true,
      fetchImpl: (async () => new Response("{}", { status: 200 })) as typeof fetch,
    });
    expect(ok.ok).toBe(true);
  });

  it("missing url → missing_url without fetching", async () => {
    const fetchImpl = vi.fn();
    const r = await postSpeechWebhook({ url: "", payload, allowPrivate: false, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(r).toEqual({ ok: false, error: "missing_url" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("POSTs JSON with headers + bearer and ignores the body by default", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ speak: "I should never be spoken" }), { status: 202 });
    }) as unknown as typeof fetch;
    const r = await postSpeechWebhook({
      url: "https://hooks.example.com/yap",
      secret: "s3cret",
      payload,
      allowPrivate: false,
      fetchImpl,
      lookup: publicLookup,
    });
    expect(r).toEqual({ ok: true, status: 202 });
    expect(seen!.url).toBe("https://hooks.example.com/yap");
    const h = seen!.init.headers as Record<string, string>;
    expect(h.Authorization).toBe("Bearer s3cret");
    expect(h["Content-Type"]).toBe("application/json");
    expect(h["User-Agent"]).toBe("YapBuddy-Core");
    expect(h["X-YapBuddy-Event"]).toBe("speech");
    expect(seen!.init.redirect).toBe("manual");
    expect(JSON.parse(String(seen!.init.body))).toEqual(payload);
  });

  it("reads { speak } only when readReply is set", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ speak: "Lights off." }), { status: 200 })) as unknown as typeof fetch;
    const r = await postSpeechWebhook({
      url: "https://hooks.example.com/yap",
      payload,
      allowPrivate: false,
      fetchImpl,
      lookup: publicLookup,
      readReply: true,
    });
    expect(r).toEqual({ ok: true, status: 200, replyText: "Lights off." });
  });

  it("non-2xx, redirects and network errors → not ok", async () => {
    const base = { url: "https://hooks.example.com/yap", payload, allowPrivate: false, lookup: publicLookup };
    expect(
      (await postSpeechWebhook({ ...base, fetchImpl: (async () => new Response("", { status: 500 })) as unknown as typeof fetch })).ok,
    ).toBe(false);
    expect(
      await postSpeechWebhook({ ...base, fetchImpl: (async () => new Response(null, { status: 302 })) as unknown as typeof fetch }),
    ).toEqual({ ok: false, status: 302, error: "redirect" });
    const thrown = await postSpeechWebhook({
      ...base,
      fetchImpl: (async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch,
    });
    expect(thrown.ok).toBe(false);
  });
});

describe("speechAckLine", () => {
  it("has distinct sent / unreachable / missing_url lines", () => {
    const lines = new Set([
      speechAckLine(persona, "sent"),
      speechAckLine(persona, "unreachable"),
      speechAckLine(persona, "missing_url"),
    ]);
    expect(lines.size).toBe(3);
    expect(speechAckLine({ ...persona, speakingLanguage: "pl" }, "sent")).not.toBe(
      speechAckLine(persona, "sent"),
    );
  });
});
