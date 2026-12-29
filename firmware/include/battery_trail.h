#pragma once

/**
 * Short in-RAM battery diagnostic trail for support.
 * Sample on heartbeat (and optionally on a timer); dump via USB `YBBAT`.
 *
 * Host-testable — no Arduino / M5 deps.
 */

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

#ifndef BATTERY_TRAIL_TEMP_UNKNOWN
#define BATTERY_TRAIL_TEMP_UNKNOWN ((int16_t)-32768)
#endif

#ifndef BATTERY_TRAIL_CAP
/** ~32 min at 30 s samples (awake heartbeat cadence). */
#define BATTERY_TRAIL_CAP 64
#endif

struct BatteryTrailSample {
  uint32_t uptimeS;
  uint16_t mv;
  int8_t pct;
  uint8_t chg;       // 0 / 1
  int16_t tempCx10;  // °C × 10; BATTERY_TRAIL_TEMP_UNKNOWN = unknown
};

class BatteryTrail {
 public:
  void clear() {
    head_ = 0;
    count_ = 0;
  }

  size_t capacity() const { return BATTERY_TRAIL_CAP; }
  size_t count() const { return count_; }

  void push(uint32_t uptimeS, int mv, int pct, bool charging, float tempC) {
    BatteryTrailSample s{};
    s.uptimeS = uptimeS;
    s.mv = mv > 0 ? (uint16_t)(mv > 65535 ? 65535 : mv) : 0;
    if (pct < 0) s.pct = -1;
    else if (pct > 100) s.pct = 100;
    else s.pct = (int8_t)pct;
    s.chg = charging ? 1 : 0;
    if (tempC != tempC) {  // NaN
      s.tempCx10 = BATTERY_TRAIL_TEMP_UNKNOWN;
    } else {
      const float scaled = tempC * 10.0f;
      if (scaled > 32767.0f) s.tempCx10 = 32767;
      else if (scaled < -32767.0f) s.tempCx10 = -32767;
      else s.tempCx10 = (int16_t)scaled;
    }
    buf_[head_] = s;
    head_ = (head_ + 1) % BATTERY_TRAIL_CAP;
    if (count_ < BATTERY_TRAIL_CAP) count_++;
  }

  /** Oldest → newest. Returns false from fn to stop early. */
  template <typename Fn>
  void forEach(Fn fn) const {
    for (size_t i = 0; i < count_; i++) {
      const size_t idx =
          count_ < BATTERY_TRAIL_CAP ? i : (head_ + i) % BATTERY_TRAIL_CAP;
      if (!fn(buf_[idx])) return;
    }
  }

  /**
   * CSV to a FILE* / Serial-compatible writer via snprintf callback.
   * Header: t_s,mv,pct,chg,chip_c
   */
  template <typename WriteLine>
  void dumpCsv(WriteLine writeLine) const {
    writeLine("t_s,mv,pct,chg,chip_c");
    forEach([&](const BatteryTrailSample &s) {
      char line[48];
      if (s.tempCx10 == BATTERY_TRAIL_TEMP_UNKNOWN) {
        snprintf(line, sizeof(line), "%lu,%u,%d,%u,",
                 (unsigned long)s.uptimeS, (unsigned)s.mv, (int)s.pct, (unsigned)s.chg);
      } else {
        const int whole = s.tempCx10 / 10;
        int frac = s.tempCx10 % 10;
        if (frac < 0) frac = -frac;
        snprintf(line, sizeof(line), "%lu,%u,%d,%u,%d.%d",
                 (unsigned long)s.uptimeS, (unsigned)s.mv, (int)s.pct, (unsigned)s.chg, whole,
                 frac);
      }
      writeLine(line);
      return true;
    });
  }

 private:
  BatteryTrailSample buf_[BATTERY_TRAIL_CAP]{};
  size_t head_ = 0;
  size_t count_ = 0;
};

/** Process-wide trail used by Stick firmware. */
BatteryTrail &batteryTrail();
