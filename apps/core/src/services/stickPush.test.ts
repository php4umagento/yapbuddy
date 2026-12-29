import { describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION, type Persona } from "@yapbuddy/protocol";
import type { LiveSession } from "../gateway/sessions.js";
import { pcm16MonoToWav } from "../voice/wav.js";
import { deliverStickFirmwareOffer, pushSpeakToStick } from "./stickPush.js";

const persona = {
  buddyId: "buddy_1",
  displayName: "Buddy",
  animal: "fox",
  gender: "male",
  tone: "funny",
  speakingLanguage: "en",
  voiceProviderVoiceId: "default",
  proactivePerDay: 2,
  homeCity: "",
  quietHours: { start: "22:00", end: "08:00", tz: "Europe/Warsaw" },
} as Persona;

function fakeLive(clientId: string): LiveSession {
  return {
    ws: {} as LiveSession["ws"],
    accountId: "acc_test",
    clientId,
    buddyId: "buddy_1",
    kind: "stick",
    audioChunks: [],
  };
}

describe("deliverStickFirmwareOffer", () => {
  it("blocks https offers for Sticks below 0.3.96 and asks for USB flash", async () => {
    const sent: unknown[] = [];
    const hub = {
      send: (_live: LiveSession, msg: unknown) => {
        sent.push(msg);
      },
    };
    const offer = {
      available: true as const,
      version: "0.3.97",
      size: 100,
      sha256: "e".repeat(64),
      url: "https://staging.yapbuddy.com/api/ota/bin?version=0.3.97&exp=1&sig=abc",
    };

    const ok = await deliverStickFirmwareOffer({
      hub: hub as never,
      voice: null,
      live: fakeLive(`stick-tls-${Date.now()}`),
      persona,
      offer,
      currentVersion: "0.3.94",
      batteryPct: 90,
    });

    expect(ok).toBe(false);
    expect(sent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "face.state", state: "idle", v: PROTOCOL_VERSION }),
        expect.objectContaining({
          type: "proactive.offer",
          text: "update needs USB flash once",
        }),
      ]),
    );
    expect(sent.some((m) => (m as { type?: string }).type === "firmware.offer")).toBe(false);
  });

  it("defers when battery is known low (keeps pending for later)", async () => {
    const sent: unknown[] = [];
    const hub = { send: (_l: LiveSession, msg: unknown) => sent.push(msg) };
    const offer = {
      available: true as const,
      version: "0.3.97",
      size: 100,
      sha256: "e".repeat(64),
      url: "http://192.168.1.10:8080/api/ota/bin?version=0.3.97",
    };

    const ok = await deliverStickFirmwareOffer({
      hub: hub as never,
      voice: null,
      live: fakeLive(`stick-bat-${Date.now()}`),
      persona,
      offer,
      currentVersion: "0.3.90",
      batteryPct: 10,
    });

    expect(ok).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it("sends firmware.offer over http without announce when voice is null", async () => {
    const sent: unknown[] = [];
    const hub = { send: (_l: LiveSession, msg: unknown) => sent.push(msg) };
    const offer = {
      available: true as const,
      version: "0.3.97",
      size: 100,
      sha256: "e".repeat(64),
      url: "http://192.168.1.10:8080/api/ota/bin?version=0.3.97",
    };

    const ok = await deliverStickFirmwareOffer({
      hub: hub as never,
      voice: null,
      live: fakeLive(`stick-http-${Date.now()}`),
      persona,
      offer,
      currentVersion: "0.3.94",
      batteryPct: 80,
    });

    expect(ok).toBe(true);
    expect(sent).toEqual([
      expect.objectContaining({
        type: "firmware.offer",
        available: true,
        version: "0.3.97",
        url: offer.url,
      }),
    ]);
  });

  it("allows https offer when Stick is already on 0.3.96+", async () => {
    const sent: unknown[] = [];
    const hub = { send: (_l: LiveSession, msg: unknown) => sent.push(msg) };
    const offer = {
      available: true as const,
      version: "0.3.97",
      size: 100,
      sha256: "e".repeat(64),
      url: "https://staging.example/api/ota/bin?v=1",
    };

    const ok = await deliverStickFirmwareOffer({
      hub: hub as never,
      voice: null,
      live: fakeLive(`stick-ok-${Date.now()}`),
      persona,
      offer,
      currentVersion: "0.3.96",
      batteryPct: 80,
    });
    expect(ok).toBe(true);
    expect(sent.some((m) => (m as { type?: string }).type === "firmware.offer")).toBe(true);
  });
});

describe("pushSpeakToStick", () => {
  it("streams paced PCM on Stick (not a raw WAV dump)", async () => {
    const sent: unknown[] = [];
    const pcmChunks: Buffer[] = [];
    const live = fakeLive(`stick-nudge-${Date.now()}`);
    const hub = {
      send: (_l: LiveSession, msg: unknown) => {
        sent.push(msg);
        if ((msg as { type?: string }).type === "audio.stream") {
          live.pcmStreamOpen = true;
        }
        if ((msg as { type?: string }).type === "audio.stream.end") {
          live.pcmStreamOpen = false;
        }
      },
      sendBinary: vi.fn(),
      sendBinaryPcm: vi.fn(async (_l: LiveSession, pcm: Buffer) => {
        pcmChunks.push(pcm);
      }),
    };
    const pcm = Buffer.alloc(3200); // 100 ms @ 16 kHz mono
    const voice = {
      speakLine: vi.fn(async () => pcm16MonoToWav(pcm, 16_000)),
    };

    const { durationMs } = await pushSpeakToStick({
      hub: hub as never,
      voice: voice as never,
      live,
      persona,
      text: "Cześć ze Sticka!",
    });

    expect(durationMs).toBeGreaterThanOrEqual(100);
    expect(hub.sendBinary).not.toHaveBeenCalled();
    expect(hub.sendBinaryPcm).toHaveBeenCalledTimes(1);
    expect(pcmChunks[0]!.length).toBe(3200);
    expect(sent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "proactive.offer", text: "Cześć ze Sticka!" }),
        expect.objectContaining({ type: "face.state", state: "talking" }),
        expect.objectContaining({
          type: "audio.stream",
          format: "pcm_s16le",
          sampleRate: 16_000,
        }),
        expect.objectContaining({ type: "audio.stream.end" }),
      ]),
    );
    expect(live.pcmStreamOpen).toBe(false);
  });

  it("keeps a single WAV for non-Stick clients", async () => {
    const hub = {
      send: vi.fn(),
      sendBinary: vi.fn(),
      sendBinaryPcm: vi.fn(),
    };
    const live = { ...fakeLive("web-1"), kind: "web" as const };
    const wav = pcm16MonoToWav(Buffer.alloc(1600), 16_000);
    const voice = { speakLine: vi.fn(async () => wav) };

    await pushSpeakToStick({
      hub: hub as never,
      voice: voice as never,
      live,
      persona,
      text: "hi",
    });

    expect(hub.sendBinary).toHaveBeenCalledWith(live, wav);
    expect(hub.sendBinaryPcm).not.toHaveBeenCalled();
  });
});

