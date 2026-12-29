/** Wrap mono 16-bit PCM in a WAV container so browsers can play it. */
export function pcm16MonoToWav(pcm: Buffer, sampleRate = 16_000): Buffer {
  const dataSize = pcm.length;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcm]);
}

/** Soft-clip PCM16 samples by `db` (e.g. +8 for Stick speaker headroom). */
export function applyPcm16GainDb(pcm: Buffer, db: number): Buffer {
  if (!pcm.length || db === 0) return pcm;
  const gain = Math.pow(10, db / 20);
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i + 1 < pcm.length; i += 2) {
    let s = pcm.readInt16LE(i) * gain;
    if (s > 32767) s = 32767;
    else if (s < -32768) s = -32768;
    out.writeInt16LE(s | 0, i);
  }
  return out;
}

/**
 * StickS3 cavity-speaker EQ @ 16 kHz (chat-stick pattern, retuned from 24 kHz):
 * one-pole HPF ~280 Hz + peaking +4 dB @ 2.5 kHz (Q≈0.8), then overall loudness.
 * Clears consonants; post-gain tuned for Stick cavity (soft voices were too quiet at +3/+8).
 * `volumePercent` (0–100) scales the final gain — Devices slider / clients.speaker_volume.
 */
export function applyStickCavityEq(pcm: Buffer, volumePercent = 100): Buffer {
  if (pcm.length < 2) return pcm;
  // HPF: alpha = 1 - 2π·280/16000 ≈ 0.890
  const hpA = 0.89;
  // RBJ peaking @ 2500 Hz / 16 kHz, Q=0.8, +4 dB (a0-normalized)
  const b0 = 1.082;
  const b1 = -0.759;
  const b2 = 0.285;
  const a1 = -0.759;
  const a2 = 0.367;
  const vol = Math.max(0, Math.min(100, volumePercent)) / 100;
  const postGain = Math.pow(10, 10 / 20) * vol; // +10 dB @ 100% (was +8)
  let hpX = 0;
  let hpY = 0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i + 1 < pcm.length; i += 2) {
    const x = pcm.readInt16LE(i);
    const hp = hpA * (hpY + x - hpX);
    hpX = x;
    hpY = hp;
    let y = b0 * hp + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = hp;
    y2 = y1;
    y1 = y;
    y *= postGain;
    if (y > 32767) y = 32767;
    else if (y < -32768) y = -32768;
    out.writeInt16LE(y | 0, i);
  }
  return out;
}

/** Boost PCM inside a WAV (or raw PCM16) buffer. Returns a new WAV when input was WAV. */
export function boostWavGainDb(wav: Buffer, db: number): Buffer {
  if (!db || wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF") {
    const pcm = applyPcm16GainDb(wav, db);
    return pcm16MonoToWav(pcm, 16_000);
  }
  const dataIdx = wav.indexOf(Buffer.from("data"));
  const pcmOff = dataIdx >= 0 && dataIdx + 8 <= wav.length ? dataIdx + 8 : 44;
  const pcm = applyPcm16GainDb(wav.subarray(pcmOff), db);
  const sampleRate = wav.length >= 28 ? wav.readUInt32LE(24) || 16_000 : 16_000;
  return pcm16MonoToWav(pcm, sampleRate);
}

/** PCM16 payload + rate from a mono WAV (or raw PCM16 @ 16 kHz). */
export function wavPcm16Payload(wav: Buffer): { pcm: Buffer; sampleRate: number } {
  if (wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF") {
    return { pcm: wav, sampleRate: 16_000 };
  }
  const dataIdx = wav.indexOf(Buffer.from("data"));
  const pcmOff = dataIdx >= 0 && dataIdx + 8 <= wav.length ? dataIdx + 8 : 44;
  const sampleRate = wav.length >= 28 ? wav.readUInt32LE(24) || 16_000 : 16_000;
  return { pcm: wav.subarray(pcmOff), sampleRate };
}

/** Stick reply path: cavity EQ instead of flat gain. */
export function boostStickReplyWav(wav: Buffer, volumePercent = 100): Buffer {
  if (wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF") {
    return pcm16MonoToWav(applyStickCavityEq(wav, volumePercent), 16_000);
  }
  const dataIdx = wav.indexOf(Buffer.from("data"));
  const pcmOff = dataIdx >= 0 && dataIdx + 8 <= wav.length ? dataIdx + 8 : 44;
  const pcm = applyStickCavityEq(wav.subarray(pcmOff), volumePercent);
  const sampleRate = wav.length >= 28 ? wav.readUInt32LE(24) || 16_000 : 16_000;
  return pcm16MonoToWav(pcm, sampleRate);
}

/**
 * Short job-done chime (~220 ms) — two soft sine blips @ 16 kHz mono PCM WAV.
 * Stick/web play it as a normal binary WAV before the spoken summary.
 */
export function jobDoneChimeWav(sampleRate = 16_000): Buffer {
  const durSec = 0.22;
  const n = Math.floor(sampleRate * durSec);
  const pcm = Buffer.alloc(n * 2);
  const freqs = [880, 1175];
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const env =
      t < 0.02 ? t / 0.02 : t > durSec - 0.04 ? Math.max(0, (durSec - t) / 0.04) : 1;
    const which = t < 0.11 ? 0 : 1;
    const localT = which === 0 ? t : t - 0.11;
    const s = Math.sin(2 * Math.PI * freqs[which]! * localT) * 0.28 * env;
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), i * 2);
  }
  return pcm16MonoToWav(pcm, sampleRate);
}

/** Duration of a PCM WAV buffer in milliseconds (best-effort). */
export function wavDurationMs(wav: Buffer): number {
  if (wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF") {
    // Fallback: treat as 16 kHz mono PCM16 without header math
    return Math.max(400, Math.round((wav.length / (16_000 * 2)) * 1000));
  }
  const channels = wav.readUInt16LE(22) || 1;
  const sampleRate = wav.readUInt32LE(24) || 16_000;
  const bitsPerSample = wav.readUInt16LE(34) || 16;
  let dataSize = wav.readUInt32LE(40);
  const dataIdx = wav.indexOf(Buffer.from("data"));
  if (dataIdx >= 0 && dataIdx + 8 <= wav.length) {
    dataSize = wav.readUInt32LE(dataIdx + 4);
  }
  const bytesPerSec = sampleRate * channels * (bitsPerSample / 8);
  if (!bytesPerSec) return 1000;
  return Math.max(400, Math.round((dataSize / bytesPerSec) * 1000));
}
