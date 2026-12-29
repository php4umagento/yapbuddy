#include "audio.h"
#include "fw_config.h"
#include "fw_debug.h"
#include "pcm_ring.h"
#include "yb_board.h"
#include <esp_heap_caps.h>
#include <stdlib.h>
#include <string.h>
#if !UPLINK_PCM
#include <opus.h>
#endif

static int16_t *pcm = nullptr;
static size_t pcmSamples = 0;
static size_t pcmScaled = 0;
static size_t pcmSent = 0;
static bool capturing = false;
static int16_t chunk[kMicChunkSamples];
// HARDWARE.md: max (255) on USB; ~85% (217) on battery — higher on battery brownouts.
static uint8_t cachedVol = 217;
static unsigned long volCheckedMs = 0;
static bool uplinkOpus = !UPLINK_PCM;
#if !UPLINK_PCM
static OpusEncoder *opusEnc = nullptr;
static uint8_t opusPacket[kOpusMaxPacketBytes];
/** Off-stack PCM frame for opus_encode — SILK already uses a large call stack. */
static int16_t opusFrame[kOpusFrameSamples];

static bool ensureOpusEnc() {
  if (opusEnc) return true;
  int need = opus_encoder_get_size(1);
  size_t intBefore = heap_caps_get_free_size(MALLOC_CAP_INTERNAL);
  // Prefer PSRAM — mbedtls WSS wants ~32KB contiguous internal (StickS3 is tight).
  void *mem = heap_caps_malloc((size_t)need, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (!mem) mem = heap_caps_malloc((size_t)need, MALLOC_CAP_8BIT);
  if (!mem) {
    DBG("[audio] opus alloc failed need=%d int_heap=%u\n", need, (unsigned)intBefore);
    return false;
  }
  int err = opus_encoder_init((OpusEncoder *)mem, kSampleRate, 1, OPUS_APPLICATION_VOIP);
  if (err != OPUS_OK) {
    DBG("[audio] opus_encoder_init failed err=%d need=%d\n", err, need);
    heap_caps_free(mem);
    return false;
  }
  opusEnc = (OpusEncoder *)mem;
  opus_encoder_ctl(opusEnc, OPUS_SET_BITRATE(16000));
  // Complexity 1 + NB: SILK stack is the PTT reboot culprit on StickS3.
  opus_encoder_ctl(opusEnc, OPUS_SET_COMPLEXITY(1));
  opus_encoder_ctl(opusEnc, OPUS_SET_BANDWIDTH(OPUS_BANDWIDTH_NARROWBAND));
  opus_encoder_ctl(opusEnc, OPUS_SET_SIGNAL(OPUS_SIGNAL_VOICE));
  opus_encoder_ctl(opusEnc, OPUS_SET_VBR(0));
  DBG("[audio] opus encoder ready need=%d int_heap %u→%u\n", need, (unsigned)intBefore,
      (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL));
  return true;
}
#endif

void audioSetUplinkOpus(bool enabled) {
#if UPLINK_PCM
  (void)enabled;
  uplinkOpus = false;
#else
  uplinkOpus = enabled;
  if (enabled && !ensureOpusEnc()) {
    DBG("[audio] opus unavailable — falling back to pcm\n");
    uplinkOpus = false;
  }
#endif
}

bool audioUplinkOpus() { return uplinkOpus; }

/** Contiguous internal DMA slab parked so PNG decode cannot fragment I2S away. */
static void *i2sDmaHold = nullptr;
// Small enough that Wi‑Fi still gets its RX DMA buffers (~30KB free at boot).
static constexpr size_t kI2sDmaHoldBytes = 12 * 1024;

void audioHoldDmaPool() {
  // No-op: parking DMA starved Wi‑Fi/WS (dma_free collapsed to ~1KB).
  // Opaque JPEG faces no longer need this workaround.
}

static void audioReleaseDmaPool() {
  if (!i2sDmaHold) return;
  heap_caps_free(i2sDmaHold);
  i2sDmaHold = nullptr;
}

void audioBegin() {
  if (!pcm) {
    // Capture buffer is CPU-touched only (not DMA) — keep it out of internal RAM.
    pcm = (int16_t *)heap_caps_malloc(kMaxPcmSamples * sizeof(int16_t),
                                      MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (!pcm) {
      pcm = (int16_t *)heap_caps_malloc(kMaxPcmSamples * sizeof(int16_t), MALLOC_CAP_8BIT);
    }
  }
  pcmSamples = 0;
  capturing = false;
  audioApplySafeVolume();
#if !UPLINK_PCM
  // Create encoder at boot (not on first PTT) so allocate+init is off the mic path.
  (void)ensureOpusEnc();
#endif
  // Do NOT hold DMA here — Wi‑Fi init needs those buffers first.
}

void audioApplySafeVolume() {
  unsigned long now = millis();
  if (now - volCheckedMs < 2000 && volCheckedMs != 0) {
    M5.Speaker.setVolume(cachedVol);
    return;
  }
  volCheckedMs = now;
  bool onUsb = M5.Power.isCharging() || M5.Power.getBatteryLevel() < 0;
  cachedVol = onUsb ? 255 : 217;
  M5.Speaker.setVolume(cachedVol);
}

static void waitMicIdle() {
  unsigned long t0 = millis();
  while (M5.Mic.isRecording() && millis() - t0 < 500) delay(1);
}

/** Guarded end — calling .end() while already off can brown out StickS3. */
static void endSpeakerSafe() {
  M5.Speaker.stop();
  if (M5.Speaker.isRunning()) {
    M5.Speaker.end();
    delay(20);
  }
  // Speaker freed its DMA — park a slab again before the next PNG decode storm.
  audioHoldDmaPool();
}

static void endMicSafe() {
  waitMicIdle();
  if (M5.Mic.isRunning()) {
    M5.Mic.end();
    delay(20);
  }
}

static int chunkPeak(const int16_t *samples, int n) {
  int peak = 0;
  for (int i = 0; i < n; i++) {
    int m = abs((int)samples[i]);
    if (m > peak) peak = m;
  }
  return peak;
}

/**
 * Speaker→mic handoff (chat-stick pattern): stop/end speaker → settle → Mic.begin →
 * settle → discard settle chunks, re-discard if peak rails (I2S garbage).
 * isRunning(), not isEnabled(): isEnabled() only says the pin is configured.
 */
void audioArmMic(int discardChunks) {
  unsigned long t0 = millis();
  endSpeakerSafe();
  // StickS3 shares I2S: Speaker.end() can leave Mic.isRunning() true but wedged.
  endMicSafe();
  audioReleaseDmaPool(); // mic I2S needs the same internal DMA class
  if (!M5.Mic.begin()) {
    DBG("[audio] Mic.begin FAILED\n");
    audioHoldDmaPool();
    return;
  }
  delay(20);
  int left = discardChunks > 0 ? discardChunks : 2;
  int spikeExtra = 0;
  while (left-- > 0) {
    if (!M5.Mic.record(chunk, kMicChunkSamples, kSampleRate)) break;
    // M5Unified fills the buffer async — wait before inspecting / discarding.
    waitMicIdle();
    // Peak near INT16_MAX after speaker → empty STT; burn one more chunk.
    if (chunkPeak(chunk, kMicChunkSamples) > 25000 && spikeExtra < 4) {
      left++;
      spikeExtra++;
    }
  }
  DBG("[audio] mic_armed +%lums spike_extra=%d\n", (unsigned long)(millis() - t0), spikeExtra);
}

void audioStartCapture() {
  if (!pcm) audioBegin();
  // Full re-arm on PTT: stop() alone leaves Speaker.isRunning() and wedges mic.
  audioStopPlay();
  audioArmMic(2);
  pcmSamples = 0;
  pcmScaled = 0;
  pcmSent = 0;
  capturing = true;
}

/** Samples the mic task has finished writing. */
static size_t samplesReady() {
  size_t pending = M5.Mic.isRecording() * (size_t)kMicChunkSamples;
  return pcmSamples > pending ? pcmSamples - pending : 0;
}

// ES8311 path often rails near INT16_MAX — ~-12 dB keeps STT happier.
static void scaleReady() {
  for (size_t ready = samplesReady(); pcmScaled < ready; pcmScaled++) pcm[pcmScaled] /= 4;
}

void audioCapturePoll() {
  if (!capturing || !pcm) return;
  // record() is async (2-slot queue): each request needs its own destination.
  // Two chunks (~64 ms) per loop keeps the button and WS responsive.
  for (int i = 0; i < 2; i++) {
    if (pcmSamples + kMicChunkSamples > (size_t)kMaxPcmSamples) break;
    if (!M5.Mic.record(pcm + pcmSamples, kMicChunkSamples, kSampleRate)) break;
    pcmSamples += kMicChunkSamples;
  }
  scaleReady();
}

void audioStopCapture() {
  // Leave mic up until TTS needs the bus — audioPlayWav() hands off to speaker.
  if (!capturing) return;
  capturing = false;
  waitMicIdle();
  scaleReady();
}

bool audioCapturing() { return capturing; }

static constexpr size_t kPcmFrameSamples = 1024; // 2 KiB per WS frame (PCM debug path)

static bool sendPcmFrame(size_t n, bool (*sendBin)(const uint8_t *data, size_t len)) {
  if (!sendBin((const uint8_t *)(pcm + pcmSent), n * sizeof(int16_t))) return false;
  pcmSent += n;
  return true;
}

#if !UPLINK_PCM
static bool sendOpusFrame(size_t n, bool (*sendBin)(const uint8_t *data, size_t len)) {
  if (!ensureOpusEnc() || !pcm || n == 0) return false;
  // Pad a short final frame to 960 samples (zeros) — Core expects 60 ms packets.
  if (n > (size_t)kOpusFrameSamples) n = kOpusFrameSamples;
  memcpy(opusFrame, pcm + pcmSent, n * sizeof(int16_t));
  if (n < (size_t)kOpusFrameSamples) {
    memset(opusFrame + n, 0, (kOpusFrameSamples - n) * sizeof(int16_t));
  }
  int nb = opus_encode(opusEnc, opusFrame, kOpusFrameSamples, opusPacket, kOpusMaxPacketBytes);
  if (nb < 0) {
    DBG("[audio] opus_encode err=%d\n", nb);
    return false;
  }
  if (!sendBin(opusPacket, (size_t)nb)) return false;
  pcmSent += n;
  return true;
}
#endif

void audioStreamPending(bool (*sendBin)(const uint8_t *data, size_t len)) {
  // At most 2 frames per call so a slow link can't starve the mic queue for long.
#if !UPLINK_PCM
  if (uplinkOpus) {
    // One Opus frame per poll — silk_Encode stack is deep; avoid nesting two encodes.
    if (pcmScaled - pcmSent >= (size_t)kOpusFrameSamples) {
      (void)sendOpusFrame(kOpusFrameSamples, sendBin);
    }
    return;
  }
#endif
  for (int i = 0; i < 2 && pcmScaled - pcmSent >= kPcmFrameSamples; i++) {
    if (!sendPcmFrame(kPcmFrameSamples, sendBin)) return;
  }
}

bool audioFlushStream(bool (*sendBin)(const uint8_t *data, size_t len)) {
#if !UPLINK_PCM
  if (uplinkOpus) {
    bool any = pcmSent > 0;
    while (pcmSent < pcmScaled) {
      size_t n = pcmScaled - pcmSent;
      if (n > (size_t)kOpusFrameSamples) n = kOpusFrameSamples;
      if (!sendOpusFrame(n, sendBin)) return false;
      any = true;
    }
    return any;
  }
#endif
  while (pcmSent < pcmScaled) {
    size_t n = pcmScaled - pcmSent;
    if (!sendPcmFrame(n > kPcmFrameSamples ? kPcmFrameSamples : n, sendBin)) return false;
  }
  return pcmSent > 0;
}

void audioPlayWav(const uint8_t *data, size_t len) {
  if (!data || len < 44) return;
  endMicSafe();
  if (!M5.Speaker.isRunning()) {
    M5.Speaker.begin();
    delay(20);
  }
  audioApplySafeVolume();
  M5.Speaker.stop();
  M5.Speaker.playWav(data, len);
}

static constexpr int kPcmCh = 0;
static constexpr size_t kPcmBufBytes = 4096; // 2048 samples @ 16-bit
static uint8_t pcmPlayBufs[3][kPcmBufBytes];
static int pcmBufIdx = 0;
static uint8_t pcmOdd = 0;
static bool pcmHasOdd = false;
static bool pcmSpeakerReady = false;
static PcmRing pcmQ;
static uint32_t pcmQRate = 16000;
/** Drain budget per loop() — leave time for WS heartbeats. */
static constexpr unsigned long kPcmDrainBudgetMs = 20;
/**
 * Jitter buffer before first playRaw — Cloudflare/WSS + TTS stalls otherwise
 * start playback on the first frame and underrun (stops / “slowing”) mid-song.
 * ~1.25 s @ 16 kHz mono PCM16. Deadline must cover typical TTFA on CF (~1.5–2 s)
 * or we time out half-empty (phone hotspot) and underrun mid-reply.
 */
static constexpr size_t kPcmPrebufferBytes = 40000; // 1.25 s
/** Soft wait for a full prebuffer (CF/hotspot TTFA often 1.5–2 s). */
static constexpr unsigned long kPcmPrimeDeadlineMs = 2200;
/**
 * Even after the soft deadline, keep waiting until we have at least this much
 * (~0.25 s) so we don't start on a nearly empty queue. Hard cap below prevents
 * hanging forever when TTS is tiny or the stream stalls.
 */
static constexpr size_t kPcmPrimeMinBytes = 8000;
/** Absolute ceiling — always start (or give up empty) by then. */
static constexpr unsigned long kPcmPrimeHardDeadlineMs = 5000;
static bool pcmPrimed = false;
static unsigned long pcmPrimeDeadlineMs = 0;
static unsigned long pcmPrimeStartedMs = 0;

static void pcmStreamReset() {
  pcmBufIdx = 0;
  pcmHasOdd = false;
  pcmOdd = 0;
  pcmQ.clear();
  pcmPrimed = false;
  pcmPrimeDeadlineMs = 0;
  pcmPrimeStartedMs = 0;
  // Keep pcmSpeakerReady if the driver is still up — reallocating I2S DMA after
  // PNG decode often fails (MALLOC_CAP_DMA fragmentation).
  if (!M5.Speaker.isRunning()) pcmSpeakerReady = false;
}

void audioPrepareSpeaker() {
  endMicSafe();
  audioReleaseDmaPool(); // hand the parked slab to I2S speaker DMA
  if (!M5.Speaker.isRunning()) {
    if (!M5.Speaker.begin()) {
      DBG("[audio] Speaker.begin FAILED (DMA) dma_free=%u\n",
          (unsigned)heap_caps_get_free_size(MALLOC_CAP_DMA));
      pcmSpeakerReady = false;
      audioHoldDmaPool();
      return;
    }
    delay(20);
  }
  audioApplySafeVolume();
  pcmSpeakerReady = true;
}

/**
 * Enqueue only — never block. WS onBin must stay short or heartbeats die.
 * audioDrainPcm() in loop() feeds the speaker from the queue.
 */
void audioFeedPcm(const uint8_t *data, size_t len, uint32_t sampleRate) {
  if (!data || !len) return;
  pcmQRate = sampleRate ? sampleRate : 16000;

  if (!pcmSpeakerReady) {
    audioPrepareSpeaker();
    if (!pcmSpeakerReady) return;
  }

  const uint8_t *src = data;
  size_t remain = len;
  if (pcmHasOdd) {
    if (!remain) return;
    uint8_t lead[2] = {pcmOdd, src[0]};
    pcmHasOdd = false;
    src++;
    remain--;
    if (!pcmQ.push(lead, 2)) DBG("[audio] pcm queue full (lead)\n");
  }
  if (remain & 1) {
    pcmOdd = src[remain - 1];
    pcmHasOdd = true;
    remain--;
  }
  if (remain && !pcmQ.push(src, remain)) {
    DBG("[audio] pcm queue full used=%u drop=%u\n", (unsigned)pcmQ.used(), (unsigned)remain);
  }
}

void audioDrainPcm() {
  // Even with an empty playable queue, drop a 1-byte orphan (pop is even-only) so
  // audioPlaying()/isBusy cannot stick true forever and block mic re-arm.
  if (pcmQ.used() == 1) pcmQ.dropOddTail();
  if (pcmQ.empty() || !pcmSpeakerReady) return;
  if (!pcmPrimed) {
    if (!pcmPrimeStartedMs) pcmPrimeStartedMs = millis() ? millis() : 1;
    if (!pcmPrimeDeadlineMs) pcmPrimeDeadlineMs = millis() + kPcmPrimeDeadlineMs;
    const size_t used = pcmQ.used();
    const bool primedEnough = used >= kPcmPrebufferBytes;
    const bool softTimedOut = (long)(millis() - pcmPrimeDeadlineMs) >= 0;
    const bool hardTimedOut =
        (long)(millis() - pcmPrimeStartedMs) >= (long)kPcmPrimeHardDeadlineMs;
    // Soft deadline: still wait if nearly empty — unless hard ceiling hit.
    if (!primedEnough && !hardTimedOut && (!softTimedOut || used < kPcmPrimeMinBytes))
      return;
    pcmPrimed = true;
    DBG("[audio] pcm primed used=%u softTO=%d hardTO=%d\n", (unsigned)used,
        softTimedOut && !primedEnough ? 1 : 0, hardTimedOut && !primedEnough ? 1 : 0);
  }
  // Keep both DMA slots filled when the queue has backlog — underruns sound like
  // end-of-sentence garble, and a false "idle" used to trigger audioArmMic early.
  unsigned long deadline = millis() + kPcmDrainBudgetMs;
  while (pcmQ.used() >= 2 && (long)(deadline - millis()) > 0) {
    if (M5.Speaker.isPlaying(kPcmCh) >= 2) break; // both slots busy — come back next loop
    uint8_t *dst = pcmPlayBufs[pcmBufIdx];
    size_t n = pcmQ.pop(dst, kPcmBufBytes);
    if (!n) break;
    pcmBufIdx = (pcmBufIdx + 1) % 3;
    if (!M5.Speaker.isRunning()) {
      M5.Speaker.begin();
      delay(5);
      audioApplySafeVolume();
    }
    if (!M5.Speaker.playRaw((const int16_t *)dst, n / 2, pcmQRate, false, 1, kPcmCh, false)) {
      delay(2);
      M5.Speaker.playRaw((const int16_t *)dst, n / 2, pcmQRate, false, 1, kPcmCh, false);
    }
  }
  if (pcmQ.used() == 1) pcmQ.dropOddTail();
}

void audioStopPlay() {
  M5.Speaker.stop();
  pcmStreamReset();
}

// end() joins the speaker task, so the caller may then overwrite/realloc the played buffer.
void audioReleasePlayBuffer() {
  endSpeakerSafe();
}

/** True while DMA is playing OR queued PCM still waits — must not arm mic early. */
bool audioPlaying() {
  return PcmRing::isBusy(M5.Speaker.isPlaying(), pcmQ.used());
}

size_t audioPcmSamples() { return pcmSamples; }

// Mic + speaker off (codec and I2S idle) while the screen is off or before deep sleep.
void audioPowerDown() {
  endMicSafe();
  endSpeakerSafe();
}
