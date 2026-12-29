import { OpusDecoder } from "opus-decoder";
import type { AudioUplinkFormat } from "@yapbuddy/protocol";

export type { AudioUplinkFormat };

const SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 960; // 60 ms @ 16 kHz

/** Pick the best uplink format the client offered that Core supports. */
export function selectAudioUplink(
  offer?: { formats: AudioUplinkFormat[] } | null,
): AudioUplinkFormat {
  if (!offer?.formats?.length) return "pcm_s16le";
  if (offer.formats.includes("opus")) return "opus";
  if (offer.formats.includes("pcm_s16le")) return "pcm_s16le";
  return "pcm_s16le";
}

function floatToPcm16(channel: Float32Array): Buffer {
  const out = Buffer.alloc(channel.length * 2);
  for (let i = 0; i < channel.length; i++) {
    let s = Math.round(channel[i]! * 32767);
    if (s > 32767) s = 32767;
    else if (s < -32768) s = -32768;
    out.writeInt16LE(s, i * 2);
  }
  return out;
}

/** Stateful decoder for one PTT hold (reuse across live frames). */
export class OpusUplinkDecoder {
  // opus-decoder generics are awkward with sampleRate options — keep untyped.
  private decoder: any = null;
  private ready: Promise<void> | null = null;

  private async ensure() {
    if (!this.decoder) {
      this.decoder = new OpusDecoder({ channels: 1, sampleRate: SAMPLE_RATE });
      this.ready = this.decoder.ready as Promise<void>;
    }
    await this.ready;
    return this.decoder;
  }

  async decodeFrame(frame: Buffer): Promise<Buffer | null> {
    if (!frame.length) return null;
    try {
      const decoder = await this.ensure();
      const { channelData, samplesDecoded } = decoder.decodeFrame(new Uint8Array(frame)) as {
        channelData: Float32Array[];
        samplesDecoded: number;
      };
      if (!samplesDecoded || !channelData[0]) return null;
      return floatToPcm16(channelData[0].subarray(0, samplesDecoded));
    } catch (err) {
      console.warn(
        JSON.stringify({
          msg: "opus_decode_frame_failed",
          bytes: frame.length,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return null;
    }
  }

  async decodeFrames(frames: Buffer[]): Promise<Buffer> {
    const parts: Buffer[] = [];
    for (const frame of frames) {
      const pcm = await this.decodeFrame(frame);
      if (pcm?.length) parts.push(pcm);
    }
    return parts.length ? Buffer.concat(parts) : Buffer.alloc(0);
  }

  close() {
    this.decoder?.free?.();
    this.decoder = null;
    this.ready = null;
  }
}

/**
 * Decode one or more raw Opus packets (one WS binary = one packet) to PCM16 LE mono @ 16 kHz.
 * Corrupt packets are skipped so a bad frame does not kill the turn.
 */
export async function decodeOpusFrames(frames: Buffer[]): Promise<Buffer> {
  const dec = new OpusUplinkDecoder();
  try {
    return await dec.decodeFrames(frames);
  } finally {
    dec.close();
  }
}

export const OPUS_FRAME_SAMPLES = FRAME_SAMPLES;
export const OPUS_SAMPLE_RATE = SAMPLE_RATE;
