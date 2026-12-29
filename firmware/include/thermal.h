#pragma once

#include <Arduino.h>

/** Chip die °C buckets — ESP32 `temperatureRead()` (not ambient). */
enum class ThermalLevel : uint8_t { Ok = 0, Soft = 1, Hard = 2 };

/** Soft throttle / Hard refuse PTT+OTA. Hysteresis clears Soft below cool-clear. */
#ifndef THERMAL_SOFT_C
#define THERMAL_SOFT_C 55.0f
#endif
#ifndef THERMAL_HARD_C
#define THERMAL_HARD_C 72.0f
#endif
#ifndef THERMAL_CLEAR_C
#define THERMAL_CLEAR_C 50.0f
#endif

void thermalPoll();
ThermalLevel thermalLevel();
/** Last reading °C, or NAN if never sampled. */
float thermalTempC();
/** Short diag token e.g. "ok 48C" / "HOT 73C". */
String thermalDiag();
