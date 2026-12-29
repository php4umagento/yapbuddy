/**
 * Host simulation of Stick TTS downlink queue (mirrors firmware/pcm_ring capacity math).
 * Proves whether short/long replies survive when Core bursts faster than realtime play.
 */

export const PCM_RATE = 16_000;
export const PCM_BYTES_PER_SEC = PCM_RATE * 2; // s16le mono

export function pcmBytesForMs(ms: number): number {
  const n = Math.floor((ms / 1000) * PCM_BYTES_PER_SEC);
  return n - (n & 1);
}

export class PcmRingSim {
  private buf: Uint8Array;
  private r = 0;
  private w = 0;
  private _used = 0;
  dropped = 0;

  constructor(readonly capacity: number) {
    this.buf = new Uint8Array(capacity);
  }

  used() {
    return this._used;
  }

  push(data: Uint8Array): boolean {
    if (data.length === 0) return true;
    if (this._used + data.length > this.capacity) {
      this.dropped += data.length;
      return false;
    }
    let off = 0;
    while (off < data.length) {
      const space = this.capacity - this.w;
      const n = Math.min(space, data.length - off);
      this.buf.set(data.subarray(off, off + n), this.w);
      this.w = (this.w + n) % this.capacity;
      off += n;
    }
    this._used += data.length;
    return true;
  }

  pop(max: number): Uint8Array {
    let n = Math.min(max, this._used);
    n -= n & 1;
    if (!n) return new Uint8Array(0);
    const out = new Uint8Array(n);
    let off = 0;
    while (off < n) {
      const avail = this.capacity - this.r;
      const take = Math.min(avail, n - off);
      out.set(this.buf.subarray(this.r, this.r + take), off);
      this.r = (this.r + take) % this.capacity;
      off += take;
    }
    this._used -= n;
    return out;
  }
}

export type SimResult = {
  durationMs: number;
  coreBurstMs: number;
  capacity: number;
  bytesIn: number;
  bytesPlayed: number;
  dropped: number;
  peakUsed: number;
  /** True only if every input byte was queued and later played (no overflow). */
  complete: boolean;
};

/**
 * Fact model: Core delivers `durationMs` of PCM in `coreBurstMs` wall time (chunked
 * like sendBinaryPcm). Stick plays exactly realtime (32 bytes/ms). Queue absorbs the gap.
 */
export function simulateBurstVsRealtime(opts: {
  durationMs: number;
  capacity: number;
  coreBurstMs: number;
  frameBytes?: number;
}): SimResult {
  const frameBytes = opts.frameBytes ?? 4096;
  const bytesIn = pcmBytesForMs(opts.durationMs);
  const ring = new PcmRingSim(opts.capacity);
  let sent = 0;
  let played = 0;
  let peakUsed = 0;
  const bytesPerMs = PCM_BYTES_PER_SEC / 1000; // 32

  const endMs = Math.max(opts.coreBurstMs, opts.durationMs) + 1;
  for (let t = 0; t <= endMs; t++) {
    const targetSent =
      opts.coreBurstMs <= 0
        ? bytesIn
        : t >= opts.coreBurstMs
          ? bytesIn
          : Math.floor((t / opts.coreBurstMs) * bytesIn);
    const evenTarget = targetSent - (targetSent & 1);
    // Core already delivered these bytes on the wire. Stick push failure = permanent drop
    // (firmware does not retry; modeling a retry here falsely "survives" overflows).
    while (sent < evenTarget) {
      const n = Math.min(frameBytes, evenTarget - sent);
      ring.push(new Uint8Array(n));
      sent += n;
    }
    peakUsed = Math.max(peakUsed, ring.used());

    // Realtime play for this millisecond
    const want = Math.floor(bytesPerMs) - (Math.floor(bytesPerMs) & 1); // 32
    played += ring.pop(want).length;
    peakUsed = Math.max(peakUsed, ring.used());
  }

  // Drain whatever remains after the timeline (speaker catches up)
  for (;;) {
    const chunk = ring.pop(frameBytes);
    if (!chunk.length) break;
    played += chunk.length;
  }

  return {
    durationMs: opts.durationMs,
    coreBurstMs: opts.coreBurstMs,
    capacity: opts.capacity,
    bytesIn,
    bytesPlayed: played,
    dropped: ring.dropped,
    peakUsed,
    complete: ring.dropped === 0 && played === bytesIn && sent === bytesIn,
  };
}
