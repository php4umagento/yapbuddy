#pragma once

#include <stdint.h>
#include <stdio.h>

/**
 * Five-stage PTT latency (desk LOG only — compiled out in YB_RELEASE via LOG).
 * Stages: sent | transcript | first_audio_byte | first_sound | reply_s
 */
struct TurnTiming {
  uint32_t t0 = 0;
  uint32_t sentMs = 0;
  uint32_t transcriptMs = 0;
  uint32_t firstAudioMs = 0;
  uint32_t firstSoundMs = 0;
  uint32_t endMs = 0;
  bool active = false;
  bool logged = false;
};

inline void turnTimingBegin(TurnTiming &t, uint32_t nowMs) {
  t = TurnTiming{};
  t.t0 = nowMs ? nowMs : 1;
  t.active = true;
}

inline void turnTimingMarkSent(TurnTiming &t, uint32_t nowMs) {
  if (!t.active || t.sentMs) return;
  t.sentMs = nowMs - t.t0;
}

inline void turnTimingMarkTranscript(TurnTiming &t, uint32_t nowMs) {
  if (!t.active || t.transcriptMs) return;
  t.transcriptMs = nowMs - t.t0;
}

inline void turnTimingMarkFirstAudio(TurnTiming &t, uint32_t nowMs) {
  if (!t.active || t.firstAudioMs) return;
  t.firstAudioMs = nowMs - t.t0;
}

inline void turnTimingMarkFirstSound(TurnTiming &t, uint32_t nowMs) {
  if (!t.active || t.firstSoundMs) return;
  t.firstSoundMs = nowMs - t.t0;
}

inline void turnTimingMarkEnd(TurnTiming &t, uint32_t nowMs) {
  if (!t.active || t.endMs) return;
  t.endMs = nowMs - t.t0;
}

/** Format one diagnostic line into `out` (NUL-terminated). Returns false if inactive/already logged. */
inline bool turnTimingFormat(TurnTiming &t, char *out, size_t outLen) {
  if (!t.active || t.logged || !out || outLen < 24) return false;
  t.logged = true;
  t.active = false;
  snprintf(out, outLen, "[turn] sent=%lu transcript=%lu first_audio=%lu first_sound=%lu reply_s=%.2f",
           (unsigned long)t.sentMs, (unsigned long)t.transcriptMs, (unsigned long)t.firstAudioMs,
           (unsigned long)t.firstSoundMs, t.endMs / 1000.0);
  return true;
}
