#pragma once

#include "yb_board.h"

/**
 * Release builds compile diagnostics out entirely.
 *
 * On, strings survive in .rodata and anyone with `strings` reads our reasoning.
 * A runtime gate like `if (debugUsb())` only suppresses the *output* — the format
 * strings and tag names still ship. So YB_RELEASE turns LOG/DBG into no-ops at
 * compile time and the literals never reach the image.
 *
 * YB_RELEASE is set by the release pio env only (see platformio.ini). Dev builds
 * keep full logging, still gated at runtime so the battery path stays quiet and
 * the PTT hot path stays free of sprintf.
 */
#ifdef YB_RELEASE

#define LOG(...) \
  do {           \
  } while (0)
#define DBG(...) \
  do {           \
  } while (0)
inline bool debugUsb() { return false; }

#else

/**
 * Verbose Serial only while on USB / charging.
 * Battery path stays quiet — no sprintf in the PTT hot path.
 * Result cached ~1s so Power.isCharging isn't hit every DBG line.
 */
inline bool debugUsb() {
  static bool cached = false;
  static unsigned long last = 0;
  unsigned long now = millis();
  if (now - last > 1000 || last == 0) {
    last = now;
    cached = M5.Power.isCharging() || M5.Power.getBatteryLevel() < 0;
  }
  return cached;
}

/** Diagnostics. Compiled out under YB_RELEASE; runtime-gated on battery otherwise. */
#define LOG(...)                          \
  do {                                    \
    if (debugUsb()) Serial.printf(__VA_ARGS__); \
  } while (0)

/** Hot-path diagnostics: only printed on USB, never string-formatted on battery. */
#define DBG(...)                          \
  do {                                    \
    if (debugUsb()) Serial.printf(__VA_ARGS__); \
  } while (0)

#endif
