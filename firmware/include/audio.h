#pragma once

#include <Arduino.h>
#include <stddef.h>
#include <stdint.h>

void audioBegin();
/** USB → max (255); battery → ~85% (217) — HARDWARE.md; higher on battery brownouts. */
void audioApplySafeVolume();
/** Speaker→mic handoff + settle. Call after TTS/boot so the next PTT is clean. */
void audioArmMic(int discardChunks = 8);
void audioStartCapture();
void audioStopCapture();
bool audioCapturing();
/** Call often while holding PTT — records mic into the PCM buffer. */
void audioCapturePoll();
/** Core selected Opus for this session (ignored when UPLINK_PCM=1). */
void audioSetUplinkOpus(bool enabled);
bool audioUplinkOpus();
/** Send pending uplink frames (Opus packets or PCM16) while PTT is held. */
void audioStreamPending(bool (*sendBin)(const uint8_t *data, size_t len));
/** Flush remainder (pad last Opus frame). False if nothing or not all was sent. */
bool audioFlushStream(bool (*sendBin)(const uint8_t *data, size_t len));
void audioPlayWav(const uint8_t *data, size_t len);
/** Enqueue raw PCM16 LE mono @ sampleRate (WS BIN — must stay non-blocking). */
void audioFeedPcm(const uint8_t *data, size_t len, uint32_t sampleRate = 16000);
/** Feed speaker from the PCM queue — call from loop() after netLoop. */
void audioDrainPcm();
void audioStopPlay();
/**
 * Claim I2S speaker DMA early (after PTT / on thinking) so PNG face decode
 * cannot exhaust MALLOC_CAP_DMA before the first TTS byte.
 */
void audioPrepareSpeaker();
/** Park a contiguous internal DMA slab so PNG/UI cannot fragment it away. */
void audioHoldDmaPool();
/** Mic + speaker off; the next press re-arms the mic (~130 ms). */
void audioPowerDown();
/** Stop the speaker task so the WAV buffer can be reused or freed. */
void audioReleasePlayBuffer();
/** True while M5.Speaker is still playing a WAV/PCM queue. */
bool audioPlaying();
/** Captured PCM sample count (for USB debug logs). */
size_t audioPcmSamples();
