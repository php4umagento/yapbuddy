#pragma once

#include "yb_board.h"

/**
 * StickS3 LiPo SOC from pack voltage.
 *
 * M5Unified uses a linear map that hits 100% around 4.10 V, so a nearly-full
 * cell (~96%) still reads 100%. Piecewise curve keeps headroom near the top.
 */
inline int batteryPctFromMv(int mv) {
  if (mv <= 0) return -1;
  // mV → % breakpoints (resting-ish LiPo).
  static const int kMv[] = {3300, 3450, 3600, 3700, 3800, 3900, 4000, 4080, 4150, 4200};
  static const int kPct[] = {0, 5, 15, 25, 40, 55, 70, 85, 96, 100};
  const int n = 10;
  if (mv <= kMv[0]) return 0;
  if (mv >= kMv[n - 1]) return 100;
  for (int i = 1; i < n; i++) {
    if (mv <= kMv[i]) {
      const int mv0 = kMv[i - 1];
      const int mv1 = kMv[i];
      const int p0 = kPct[i - 1];
      const int p1 = kPct[i];
      return p0 + (mv - mv0) * (p1 - p0) / (mv1 - mv0);
    }
  }
  return 100;
}

/**
 * Prefer measured mV; fall back to the PMU percent only if voltage read fails.
 * -1 means no pack / unknown — callers must not treat that as 0%.
 */
inline int stickBatteryPct() {
  const int mv = M5.Power.getBatteryVoltage();
  const int fromMv = batteryPctFromMv(mv);
  if (fromMv >= 0) return fromMv;
  return M5.Power.getBatteryLevel();
}
