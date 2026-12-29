#pragma once

#include "fw_debug.h"
#include <Arduino.h>

/** Elapsed ms since `t0` — USB-only (no-op on battery). */
inline void tlog(const char *tag, unsigned long t0) {
  DBG("[t] %s +%lums\n", tag, (unsigned long)(millis() - t0));
}
