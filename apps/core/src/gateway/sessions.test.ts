import { describe, expect, it, vi } from "vitest";
import { pcm16MonoToWav } from "../voice/wav.js";
import { SessionHub, STICK_STALE_MS, type LiveSession } from "./sessions.js";

function mockWs(readyState = 1) {
  return {
    readyState,
    OPEN: 1,
    bufferedAmount: 0,
    send: vi.fn(),
  };
}

function session(kind: string, ws: ReturnType<typeof mockWs>): LiveSession {
  return {
    ws: ws as unknown as LiveSession["ws"],
    accountId: "a1",
    clientId: "c1",
    buddyId: "b1",
    kind,
    audioChunks: [],
  };
}

function bigWav(pcmBytes = 10_000): Buffer {
  return pcm16MonoToWav(Buffer.alloc(pcmBytes), 16_000);
}

describe("SessionHub.sendBinary", () => {
  it("chunks + gains stick replies under the ESP32 15 KiB WS frame limit", () => {
    const ws = mockWs();
    const hub = new SessionHub();
    const data = bigWav(10_000);
    hub.sendBinary(session("stick", ws), data);
    expect(ws.send.mock.calls.length).toBeGreaterThan(1);
    for (const call of ws.send.mock.calls) {
      expect((call[0] as Buffer).length).toBeLessThanOrEqual(4096);
    }
    const assembled = Buffer.concat(ws.send.mock.calls.map((c) => c[0] as Buffer));
    expect(assembled.toString("ascii", 0, 4)).toBe("RIFF");
  });

  it("sends web replies as a single unchunked frame", () => {
    const ws = mockWs();
    const hub = new SessionHub();
    const data = bigWav(10_000);
    hub.sendBinary(session("web", ws), data);
    expect(ws.send).toHaveBeenCalledTimes(1);
    expect((ws.send.mock.calls[0][0] as Buffer).length).toBe(data.length);
  });
});

describe("SessionHub.sendBinaryPcm", () => {
  it("gains and chunks raw PCM without wrapping as WAV", async () => {
    const ws = mockWs();
    const hub = new SessionHub();
    const pcm = Buffer.alloc(10_000);
    await hub.sendBinaryPcm(session("stick", ws), pcm);
    expect(ws.send.mock.calls.length).toBeGreaterThan(1);
    for (const call of ws.send.mock.calls) {
      expect((call[0] as Buffer).length).toBeLessThanOrEqual(4096);
    }
    const assembled = Buffer.concat(ws.send.mock.calls.map((c) => c[0] as Buffer));
    expect(assembled.toString("ascii", 0, 4)).not.toBe("RIFF");
    expect(assembled.length).toBe(pcm.length);
  });

  it("paces after lead fill so a multi-second dump does not return immediately", async () => {
    vi.useFakeTimers();
    const ws = mockWs();
    const hub = new SessionHub();
    const live = session("stick", ws);
    // ~4 s of PCM — lead fill (~1.8s) is ASAP; remainder is realtime-paced.
    const pcm = Buffer.alloc(4 * 16_000 * 2);
    const sendPromise = hub.sendBinaryPcm(live, pcm);
    await vi.advanceTimersByTimeAsync(4500);
    await sendPromise;
    expect(live.pcmStats?.waitMs ?? 0).toBeGreaterThan(1000);
    expect(live.pcmStats?.bytes).toBe(pcm.length);
    vi.useRealTimers();
  });

  it("does not catch-up-blast after a TTS stall gap", async () => {
    vi.useFakeTimers();
    const ws = mockWs();
    const hub = new SessionHub();
    const live = session("stick", ws);
    // Prime past lead (~1.8s) so steady-state pacing is active.
    const prime = Buffer.alloc(2000 * 32);
    const primeP = hub.sendBinaryPcm(live, prime);
    await vi.advanceTimersByTimeAsync(2500);
    await primeP;
    expect(live.pcmStats?.bytes).toBe(prime.length);

    // ElevenLabs stall (song) — wall jumps; Stick would underrun.
    await vi.advanceTimersByTimeAsync(3000);
    const sendsBefore = ws.send.mock.calls.length;
    const backlog = Buffer.alloc(2 * 16_000 * 2); // 2s arrives at once
    const sendPromise = hub.sendBinaryPcm(live, backlog);
    // Old wall-clock pacing would flush all frames in one tick after a stall.
    await vi.advanceTimersByTimeAsync(400);
    expect(ws.send.mock.calls.length - sendsBefore).toBeLessThan(12);
    await vi.advanceTimersByTimeAsync(2500);
    await sendPromise;
    expect(live.pcmStats?.bytes).toBe(prime.length + backlog.length);
    vi.useRealTimers();
  });
});

describe("SessionHub.add", () => {
  it("replaces the socket's earlier session, so close leaves the account offline", () => {
    const ws = mockWs();
    const hub = new SessionHub();
    hub.add(session("stick", ws));
    const second = session("stick", ws);
    hub.add(second);
    expect(hub.onlineClients("a1")).toEqual(["c1"]);
    hub.remove(second);
    expect(hub.onlineClients("a1")).toEqual([]);
  });
});

describe("SessionHub Stick presence", () => {
  it("treats a Stick with a stale lastSeenAt as offline without removing the session yet", () => {
    vi.useFakeTimers();
    const ws = mockWs();
    ws.terminate = vi.fn();
    const hub = new SessionHub();
    const live = session("stick", ws);
    hub.add(live);
    expect(hub.onlineClients("a1")).toEqual(["c1"]);
    vi.advanceTimersByTime(STICK_STALE_MS + 1);
    expect(hub.onlineClients("a1")).toEqual([]);
    vi.useRealTimers();
  });

  it("terminates stale Stick sockets on sweep", () => {
    vi.useFakeTimers();
    const ws = mockWs();
    ws.terminate = vi.fn();
    const hub = new SessionHub();
    hub.add(session("stick", ws));
    vi.advanceTimersByTime(STICK_STALE_MS + 1);
    expect(hub.sweepStaleSticks()).toBe(1);
    expect(ws.terminate).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("does not stale-terminate web sessions", () => {
    vi.useFakeTimers();
    const ws = mockWs();
    ws.terminate = vi.fn();
    const hub = new SessionHub();
    hub.add(session("web", ws));
    vi.advanceTimersByTime(STICK_STALE_MS + 60_000);
    expect(hub.onlineClients("a1")).toEqual(["c1"]);
    expect(hub.sweepStaleSticks()).toBe(0);
    expect(ws.terminate).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
