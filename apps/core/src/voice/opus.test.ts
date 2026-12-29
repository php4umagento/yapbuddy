import { describe, expect, it } from "vitest";
import OpusScript from "opusscript";
import { decodeOpusFrames, selectAudioUplink } from "./opus.js";

function encodeTone(frames = 2): Buffer[] {
  const enc = new OpusScript(16_000, 1, OpusScript.Application.VOIP);
  const out: Buffer[] = [];
  for (let f = 0; f < frames; f++) {
    const pcm = Buffer.alloc(960 * 2);
    for (let i = 0; i < 960; i++) {
      pcm.writeInt16LE((Math.sin((i + f * 960) / 12) * 14_000) | 0, i * 2);
    }
    out.push(Buffer.from(enc.encode(pcm, 960)));
  }
  enc.delete();
  return out;
}

describe("selectAudioUplink", () => {
  it("defaults to pcm when offer missing", () => {
    expect(selectAudioUplink(undefined)).toBe("pcm_s16le");
    expect(selectAudioUplink({ formats: [] as never })).toBe("pcm_s16le");
  });

  it("prefers opus when offered", () => {
    expect(selectAudioUplink({ formats: ["opus", "pcm_s16le"] })).toBe("opus");
    expect(selectAudioUplink({ formats: ["pcm_s16le"] })).toBe("pcm_s16le");
  });
});

describe("decodeOpusFrames", () => {
  it("round-trips 60 ms Opus packets to PCM16", async () => {
    const packets = encodeTone(2);
    const pcm = await decodeOpusFrames(packets);
    expect(pcm.length).toBe(960 * 2 * 2);
    let peak = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) {
      const a = Math.abs(pcm.readInt16LE(i));
      if (a > peak) peak = a;
    }
    expect(peak).toBeGreaterThan(1000);
  });

  it("skips corrupt packets without throwing", async () => {
    const [good] = encodeTone(1);
    const pcm = await decodeOpusFrames([Buffer.from([0xff, 0x00, 0x01]), good!]);
    expect(pcm.length).toBe(960 * 2);
  });
});
