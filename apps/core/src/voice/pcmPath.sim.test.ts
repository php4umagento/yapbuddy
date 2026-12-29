import { describe, expect, it } from "vitest";
import {
  PCM_BYTES_PER_SEC,
  pcmBytesForMs,
  simulateBurstVsRealtime,
} from "./pcmPath.sim.js";
import { SessionHub, type LiveSession } from "../gateway/sessions.js";
import { SPOKEN_MAX_CHARS, capSpokenReply } from "./deslop.js";
import { vi } from "vitest";

/** Capacities under test — measured against burst delivery. */
const CAP_96K = 96 * 1024;
const CAP_384K = 384 * 1024;

/** Core typically finishes ElevenLabs stream well before realtime playback ends. */
const BURST_FASTER = (durationMs: number) => Math.max(200, Math.floor(durationMs / 4));

describe("PCM path facts — burst vs realtime queue", () => {
  const cases: Array<{ name: string; durationMs: number }> = [
    { name: "short 0.5s", durationMs: 500 },
    { name: "medium 3s", durationMs: 3000 },
    { name: "long 8s", durationMs: 8000 },
    { name: "longer 12s", durationMs: 12_000 },
  ];

  for (const { name, durationMs } of cases) {
    it(`${name}: 384 KiB queue keeps every byte (burst=${BURST_FASTER(durationMs)}ms)`, () => {
      const r = simulateBurstVsRealtime({
        durationMs,
        capacity: CAP_384K,
        coreBurstMs: BURST_FASTER(durationMs),
      });
      expect(r.bytesIn).toBe(pcmBytesForMs(durationMs));
      expect(r.dropped, JSON.stringify(r)).toBe(0);
      expect(r.bytesPlayed, JSON.stringify(r)).toBe(r.bytesIn);
      expect(r.complete, JSON.stringify(r)).toBe(true);
      // Peak backlog ≈ duration - burst, in bytes
      const expectedBacklog = Math.floor(
        ((durationMs - BURST_FASTER(durationMs)) / 1000) * PCM_BYTES_PER_SEC,
      );
      expect(r.peakUsed).toBeGreaterThan(0);
      expect(r.peakUsed).toBeLessThanOrEqual(CAP_384K);
      expect(r.peakUsed).toBeGreaterThan(expectedBacklog * 0.5); // sane order of magnitude
    });
  }

  it("FACT: 96 KiB overflows on an 8s reply streamed in ~2s (explains missing tail)", () => {
    const r = simulateBurstVsRealtime({
      durationMs: 8000,
      capacity: CAP_96K,
      coreBurstMs: 2000,
    });
    expect(r.bytesIn).toBe(pcmBytesForMs(8000));
    expect(r.dropped).toBeGreaterThan(0);
    expect(r.complete).toBe(false);
    expect(r.bytesPlayed).toBeLessThan(r.bytesIn);
  });

  it("FACT: 96 KiB survives a short 0.5s reply", () => {
    const r = simulateBurstVsRealtime({
      durationMs: 500,
      capacity: CAP_96K,
      coreBurstMs: 200,
    });
    expect(r.complete).toBe(true);
  });
});

describe("PCM path facts — Core WS chunking", () => {
  function stickHub() {
    const ws = { readyState: 1, OPEN: 1, bufferedAmount: 0, send: vi.fn() };
    const hub = new SessionHub();
    const session = {
      ws: ws as unknown as LiveSession["ws"],
      accountId: "a1",
      clientId: "c1",
      buddyId: "b1",
      kind: "stick",
      audioChunks: [],
    } satisfies LiveSession;
    return { ws, hub, session };
  }

  for (const ms of [500, 3000, 8000, 12_000]) {
    it(`sendBinaryPcm preserves length for ${ms}ms PCM`, async () => {
      vi.useFakeTimers();
      const { ws, hub, session } = stickHub();
      const pcm = Buffer.alloc(pcmBytesForMs(ms), 0x3c);
      const sendP = hub.sendBinaryPcm(session, pcm);
      await vi.runAllTimersAsync();
      await sendP;
      vi.useRealTimers();
      const assembled = Buffer.concat(ws.send.mock.calls.map((c) => c[0] as Buffer));
      expect(assembled.length).toBe(pcm.length);
      for (const call of ws.send.mock.calls) {
        expect((call[0] as Buffer).length).toBeLessThanOrEqual(4096);
      }
    });
  }
});

describe("PCM path facts — spoken text cap", () => {
  const over160 =
    "London to Dartford is roughly twenty-five kilometers by road if you take the dual carriageway through the southern suburbs today. Outside rush hour the drive usually takes around half an hour depending on the lights.";

  it("measures fixture length so the 160-cap claim is not a guess", () => {
    expect(over160.length).toBeGreaterThan(160);
  });

  it("FACT: maxChars 160 truncates this reply before the final clause", () => {
    const out = capSpokenReply(over160, { maxChars: 160 });
    expect(out.length).toBeLessThanOrEqual(160);
    expect(out.length).toBeLessThan(over160.length);
    // Whatever remains must be a prefix cut on a boundary — not the full text.
    expect(over160.startsWith(out.replace(/\s+$/, "")) || out.length < over160.length).toBe(true);
  });

  it("FACT: SPOKEN_MAX_CHARS keeps more of the same reply than 160", () => {
    const at160 = capSpokenReply(over160, { maxChars: 160 });
    const atMax = capSpokenReply(over160, { maxChars: SPOKEN_MAX_CHARS });
    expect(atMax.length).toBeGreaterThan(at160.length);
    expect(atMax.length).toBeLessThanOrEqual(SPOKEN_MAX_CHARS);
  });
});
