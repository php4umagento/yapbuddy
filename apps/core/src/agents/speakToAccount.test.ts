import { describe, expect, it, vi } from "vitest";
import { type Persona } from "@yapbuddy/protocol";
import { pcm16MonoToWav } from "../voice/wav.js";
import { speakToAccount } from "./speakToAccount.js";

const persona = {
  buddyId: "buddy_1",
  displayName: "Mittens",
  animal: "cat",
  gender: "female",
  tone: "kind",
  speakingLanguage: "en-GB",
  voiceProviderVoiceId: "v1",
  proactivePerDay: 1,
  webSearchEnabled: true,
  brainMode: "buddy",
  quietHours: { start: "21:00", end: "07:00", tz: "UTC" },
  homeCity: "",
  onboardingStatus: "done",
} as Persona;

function fakeWav(): Buffer {
  return pcm16MonoToWav(Buffer.alloc(320), 16_000);
}

describe("speakToAccount job-done", () => {
  it("plays chime + TTS as one Stick PCM stream when sessions are live", async () => {
    const session = { clientId: "s1", kind: "stick", ws: { readyState: 1, OPEN: 1 } };
    const sent: unknown[] = [];
    const binaries: Buffer[] = [];
    const pcm: Buffer[] = [];
    const hub = {
      sessionsForAccount: () => [session],
      send: (_s: unknown, msg: unknown) => sent.push(msg),
      sendBinary: (_s: unknown, buf: Buffer) => binaries.push(buf),
      sendBinaryPcm: async (_s: unknown, buf: Buffer) => {
        pcm.push(buf);
      },
    };
    const voice = {
      speakLine: vi.fn(async () => fakeWav()),
    };

    const result = await speakToAccount({
      hub: hub as never,
      voice: voice as never,
      accountId: "acc_1",
      persona,
      text: "Done — lights are off.",
      jobDone: true,
    });

    expect(result.ok).toBe(true);
    expect(result.sessions).toBe(1);
    expect(sent.some((m) => (m as { state?: string }).state === "happy")).toBe(true);
    expect(sent.some((m) => (m as { text?: string }).text === "✓")).toBe(true);
    expect(binaries).toHaveLength(0);
    expect(pcm).toHaveLength(1);
    // 220 ms chime @ 16 kHz (7040 B) + 320 B TTS
    expect(pcm[0]!.length).toBe(7040 + 320);
    expect(pcm[0]!.toString("ascii", 0, 4)).not.toBe("RIFF");
    const types = sent.map((m) => (m as { type?: string }).type);
    expect(types.filter((t) => t === "audio.stream")).toHaveLength(1);
    expect(types).toContain("audio.stream.end");
    expect(voice.speakLine).toHaveBeenCalled();
  });

  it("returns no_live_session without jobDone queue hooks", async () => {
    const hub = {
      sessionsForAccount: () => [],
      send: vi.fn(),
      sendBinary: vi.fn(),
    };
    const voice = { speakLine: vi.fn() };
    const result = await speakToAccount({
      hub: hub as never,
      voice: voice as never,
      accountId: "acc_1",
      persona,
      text: "hello",
    });
    expect(result).toEqual({ ok: false, sessions: 0, error: "no_live_session" });
    expect(voice.speakLine).not.toHaveBeenCalled();
  });

  it("queues when jobDone and offline", async () => {
    const hub = {
      sessionsForAccount: () => [],
      send: vi.fn(),
      sendBinary: vi.fn(),
    };
    const voice = { speakLine: vi.fn() };
    const updates: unknown[] = [];
    const db = {
      update: () => ({
        set: (v: unknown) => ({
          where: async () => {
            updates.push(v);
          },
        }),
      }),
    };

    const result = await speakToAccount({
      hub: hub as never,
      voice: voice as never,
      accountId: "acc_1",
      persona,
      text: "Done while you slept.",
      jobDone: true,
      db: db as never,
      buddyId: "buddy_1",
    });

    expect(result).toEqual({ ok: true, sessions: 0, queued: true });
    expect(updates[0]).toMatchObject({ pendingAgentSpeak: expect.stringMatching(/slept/i) });
    expect(voice.speakLine).not.toHaveBeenCalled();
  });
});
