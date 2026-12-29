import { describe, expect, it } from "vitest";
import {
  applyPcm16GainDb,
  applyStickCavityEq,
  boostWavGainDb,
  jobDoneChimeWav,
  pcm16MonoToWav,
  wavDurationMs,
} from "./wav.js";

describe("applyPcm16GainDb", () => {
  it("amplifies a quiet sample by ~8 dB without overflowing", () => {
    const pcm = Buffer.alloc(4);
    pcm.writeInt16LE(1000, 0);
    pcm.writeInt16LE(-1000, 2);
    const out = applyPcm16GainDb(pcm, 8);
    // 10^(8/20) ≈ 2.51
    expect(out.readInt16LE(0)).toBeGreaterThan(2400);
    expect(out.readInt16LE(0)).toBeLessThan(2600);
    expect(out.readInt16LE(2)).toBeLessThan(-2400);
  });

  it("soft-clips peaks", () => {
    const pcm = Buffer.alloc(2);
    pcm.writeInt16LE(20000, 0);
    const out = applyPcm16GainDb(pcm, 8);
    expect(out.readInt16LE(0)).toBe(32767);
  });
});

describe("boostWavGainDb", () => {
  it("returns a louder WAV with the same duration footprint", () => {
    const pcm = Buffer.alloc(320); // 10 ms @ 16 kHz
    pcm.writeInt16LE(500, 0);
    const wav = pcm16MonoToWav(pcm, 16_000);
    const boosted = boostWavGainDb(wav, 8);
    expect(boosted.toString("ascii", 0, 4)).toBe("RIFF");
    expect(boosted.readInt16LE(44)).toBeGreaterThan(1000);
  });
});

describe("jobDoneChimeWav", () => {
  it("returns a short mono WAV suitable for Stick binary play", () => {
    const wav = jobDoneChimeWav();
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.readUInt32LE(24)).toBe(16_000);
    const ms = wavDurationMs(wav);
    expect(ms).toBeGreaterThanOrEqual(180);
    expect(ms).toBeLessThanOrEqual(400);
  });
});

describe("applyStickCavityEq", () => {
  it("passes through a mid-band tone without silencing it", () => {
    // ~2.5 kHz at 16 kHz sample rate (presence band the EQ boosts)
    const pcm = Buffer.alloc(64);
    for (let i = 0; i < 32; i++) {
      const s = Math.sin((2 * Math.PI * 2500 * i) / 16_000) * 8000;
      pcm.writeInt16LE(s | 0, i * 2);
    }
    const out = applyStickCavityEq(pcm);
    let peak = 0;
    for (let i = 0; i < 32; i++) peak = Math.max(peak, Math.abs(out.readInt16LE(i * 2)));
    expect(peak).toBeGreaterThan(5000);
  });

  it("scales down when volumePercent is below 100", () => {
    const pcm = Buffer.alloc(64);
    for (let i = 0; i < 32; i++) {
      const s = Math.sin((2 * Math.PI * 2500 * i) / 16_000) * 4000;
      pcm.writeInt16LE(s | 0, i * 2);
    }
    const full = applyStickCavityEq(pcm, 100);
    const half = applyStickCavityEq(pcm, 50);
    let fullPeak = 0;
    let halfPeak = 0;
    for (let i = 0; i < 32; i++) {
      fullPeak = Math.max(fullPeak, Math.abs(full.readInt16LE(i * 2)));
      halfPeak = Math.max(halfPeak, Math.abs(half.readInt16LE(i * 2)));
    }
    expect(halfPeak).toBeGreaterThan(0);
    expect(halfPeak).toBeLessThan(fullPeak * 0.6);
  });

  it("silences at volumePercent 0", () => {
    const pcm = Buffer.alloc(4);
    pcm.writeInt16LE(8000, 0);
    pcm.writeInt16LE(-8000, 2);
    const out = applyStickCavityEq(pcm, 0);
    expect(out.readInt16LE(0)).toBe(0);
    expect(out.readInt16LE(2)).toBe(0);
  });
});
