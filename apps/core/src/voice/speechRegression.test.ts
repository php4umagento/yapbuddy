/**
 * Speech-path regression guards — run on every Core test suite.
 * Pair with firmware `pio test -e native` (PCM ring / busy-while-queued).
 */
import { describe, expect, it, vi } from "vitest";
import { SessionHub, type LiveSession } from "../gateway/sessions.js";
import { expandUnitsForSpeech } from "./speakUnits.js";
import { needsWebSearch } from "./toolGate.js";
import { SPOKEN_MAX_CHARS, capSpokenReply, deslopSpeech } from "./deslop.js";

describe("speech regression — TTS text must stay speakable", () => {
  it("does not rewrite plain sentences without units", () => {
    const lines = [
      "Hello, how are you today?",
      "Sure, I can help with that.",
      "The fox sat on the mat.",
      "Cześć, co słychać?",
    ];
    for (const line of lines) {
      expect(expandUnitsForSpeech(line, "en")).toBe(line);
      expect(expandUnitsForSpeech(line, "pl")).toBe(line);
    }
  });

  it("expands compact units without eating neighboring words", () => {
    expect(expandUnitsForSpeech("About 300km from here.", "en")).toBe(
      "About 300 kilometers from here.",
    );
    expect(expandUnitsForSpeech("It is 13C outside now.", "en")).toContain("degrees Celsius");
    expect(expandUnitsForSpeech("It is 13C outside now.", "en")).toContain("outside now");
  });

  it("deslop keeps length under control for Stick TTS", () => {
    const long = Array.from({ length: 20 }, (_, i) => `Sentence number ${i}.`).join(" ");
    const out = deslopSpeech(long);
    expect(out.length).toBeLessThan(long.length);
    expect(out.split(/[.!?]/).filter(Boolean).length).toBeLessThanOrEqual(4);
  });

  it("keeps more text at SPOKEN_MAX_CHARS than at the old 160 budget", () => {
    const text =
      "London to Dartford is roughly twenty-five kilometers by road if you take the dual carriageway through the southern suburbs today. Outside rush hour the drive usually takes around half an hour depending on the lights.";
    expect(text.length).toBeGreaterThan(160);
    const at160 = capSpokenReply(text, { maxChars: 160 });
    const atMax = capSpokenReply(text, { maxChars: SPOKEN_MAX_CHARS });
    expect(atMax.length).toBeGreaterThan(at160.length);
  });
});


describe("speech regression — Stick PCM downlink", () => {
  it("preserves every PCM byte across WS chunking", async () => {
    const ws = {
      readyState: 1,
      OPEN: 1,
      bufferedAmount: 0,
      send: vi.fn(),
    };
    const hub = new SessionHub();
    const session = {
      ws: ws as unknown as LiveSession["ws"],
      accountId: "a1",
      clientId: "c1",
      buddyId: "b1",
      kind: "stick",
      audioChunks: [],
    } satisfies LiveSession;

    // ~2s of silence @ 16 kHz mono 16-bit — typical short reply body.
    const pcm = Buffer.alloc(64_000, 0x5a);
    vi.useFakeTimers();
    const sendP = hub.sendBinaryPcm(session, pcm);
    await vi.runAllTimersAsync();
    await sendP;
    vi.useRealTimers();
    const assembled = Buffer.concat(ws.send.mock.calls.map((c) => c[0] as Buffer));
    // Cavity EQ may change samples; byte *count* must stay 1:1 (no drop/pad).
    expect(assembled.length).toBe(pcm.length);
    for (const call of ws.send.mock.calls) {
      expect((call[0] as Buffer).length).toBeLessThanOrEqual(4096);
    }
  });
});

describe("speech regression — web_search gate", () => {
  it("still searches explicit internet asks without false-negatives we shipped", () => {
    expect(needsWebSearch("Check on the Internet how far is London", "en")).toBe(true);
    expect(needsWebSearch("Go online and check the price", "en")).toBe(true);
    expect(needsWebSearch("How far is it from London to Dartford", "en")).toBe(true);
  });

  it("still skips banter so Serper stays off the fast path", () => {
    expect(needsWebSearch("How are you today?", "en")).toBe(false);
    expect(needsWebSearch("Tell me a joke", "en")).toBe(false);
  });
});
