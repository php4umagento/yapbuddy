/**
 * Browser mic → PCM16 LE mono @ 16 kHz chunks (same uplink as Stick).
 * Deepgram live STT needs linear16; MediaRecorder webm cannot feed it.
 */

const TARGET_HZ = 16_000;
/** Bytes per WS frame (~64 ms @ 16 kHz mono) — matches Stick ~2 KiB ticks. */
const FRAME_BYTES = 2048;

export type PcmCaptureHandle = {
  stop: () => void;
};

function floatToInt16(sample: number): number {
  const s = Math.max(-1, Math.min(1, sample));
  return s < 0 ? (s * 0x8000) | 0 : (s * 0x7fff) | 0;
}

/** Downsample Float32 mono from `fromHz` to 16 kHz into a growing Int16 buffer. */
function appendResampled(input: Float32Array, fromHz: number, out: number[]): void {
  if (fromHz === TARGET_HZ) {
    for (let i = 0; i < input.length; i++) out.push(floatToInt16(input[i]!));
    return;
  }
  const ratio = fromHz / TARGET_HZ;
  const outLen = Math.floor(input.length / ratio);
  for (let i = 0; i < outLen; i++) {
    const src = i * ratio;
    const i0 = Math.floor(src);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const t = src - i0;
    const v = input[i0]! * (1 - t) + input[i1]! * t;
    out.push(floatToInt16(v));
  }
}

function flushPending(
  pending: number[],
  onChunk: (pcm: ArrayBuffer) => void,
  force: boolean,
): void {
  while (pending.length * 2 >= FRAME_BYTES || (force && pending.length > 0)) {
    const n = force ? pending.length : Math.min(pending.length, FRAME_BYTES / 2);
    if (!n) break;
    const samples = pending.splice(0, n);
    const buf = new ArrayBuffer(samples.length * 2);
    const view = new DataView(buf);
    for (let i = 0; i < samples.length; i++) view.setInt16(i * 2, samples[i]!, true);
    onChunk(buf);
    if (force) break;
  }
}

async function startWithWorklet(
  ctx: AudioContext,
  source: MediaStreamAudioSourceNode,
  stream: MediaStream,
  onChunk: (pcm: ArrayBuffer) => void,
): Promise<PcmCaptureHandle> {
  const code = `
    class YapPcmCapture extends AudioWorkletProcessor {
      process(inputs) {
        const ch = inputs[0] && inputs[0][0];
        if (ch && ch.length) this.port.postMessage(ch);
        return true;
      }
    }
    registerProcessor("yap-pcm-capture", YapPcmCapture);
  `;
  const url = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
  try {
    await ctx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }

  const node = new AudioWorkletNode(ctx, "yap-pcm-capture");
  const pending: number[] = [];
  node.port.onmessage = (ev) => {
    const input = ev.data as Float32Array;
    appendResampled(input, ctx.sampleRate, pending);
    flushPending(pending, onChunk, false);
  };

  // Worklet must stay in the graph; silent sink avoids feedback.
  const sink = ctx.createMediaStreamDestination();
  source.connect(node);
  node.connect(sink);

  return {
    stop: () => {
      flushPending(pending, onChunk, true);
      try {
        node.port.onmessage = null;
        node.disconnect();
        source.disconnect();
      } catch {
        /* already torn down */
      }
      void ctx.close();
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}

function startWithScriptProcessor(
  ctx: AudioContext,
  source: MediaStreamAudioSourceNode,
  stream: MediaStream,
  onChunk: (pcm: ArrayBuffer) => void,
): PcmCaptureHandle {
  // Buffer size 4096 is more reliable than 2048 on some Chrome builds.
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const pending: number[] = [];

  processor.onaudioprocess = (ev) => {
    const input = ev.inputBuffer.getChannelData(0);
    appendResampled(input, ctx.sampleRate, pending);
    flushPending(pending, onChunk, false);
  };

  // Must connect to an active sink or Chrome skips onaudioprocess.
  // MediaStreamDestination avoids playing mic into speakers (unlike destination + gain 0).
  const sink = ctx.createMediaStreamDestination();
  source.connect(processor);
  processor.connect(sink);

  return {
    stop: () => {
      flushPending(pending, onChunk, true);
      try {
        processor.disconnect();
        source.disconnect();
      } catch {
        /* already torn down */
      }
      void ctx.close();
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}

/**
 * Start capturing. Calls `onChunk` with ArrayBuffers of PCM16 (~FRAME_BYTES each).
 * Call `stop()` on PTT release (before sending ptt.end).
 */
export async function startPcm16Capture(
  onChunk: (pcm: ArrayBuffer) => void,
): Promise<PcmCaptureHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const ctx = new AudioContext({ sampleRate: TARGET_HZ });
  if (ctx.state === "suspended") await ctx.resume();

  const source = ctx.createMediaStreamSource(stream);

  try {
    if (typeof AudioWorkletNode !== "undefined" && ctx.audioWorklet) {
      return await startWithWorklet(ctx, source, stream, onChunk);
    }
  } catch (err) {
    console.warn("[pcmCapture] AudioWorklet failed, falling back to ScriptProcessor", err);
    try {
      source.disconnect();
    } catch {
      /* ignore */
    }
  }

  return startWithScriptProcessor(ctx, source, stream, onChunk);
}
