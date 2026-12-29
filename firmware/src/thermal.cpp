#include "thermal.h"

static float lastC = NAN;
static ThermalLevel level = ThermalLevel::Ok;
static unsigned long lastSampleMs = 0;

void thermalPoll() {
  unsigned long now = millis();
  if (lastSampleMs && now - lastSampleMs < 2000) return;
  lastSampleMs = now ? now : 1;
  // ESP32 Arduino: on-die sensor (°C). StickS3 has no PMIC temp in M5Unified.
  float c = temperatureRead();
  if (isnan(c) || c < -40.0f || c > 125.0f) return;
  lastC = c;

  if (level == ThermalLevel::Hard) {
    if (c <= THERMAL_SOFT_C) level = ThermalLevel::Soft;
    if (c <= THERMAL_CLEAR_C) level = ThermalLevel::Ok;
  } else if (level == ThermalLevel::Soft) {
    if (c >= THERMAL_HARD_C) level = ThermalLevel::Hard;
    else if (c <= THERMAL_CLEAR_C) level = ThermalLevel::Ok;
  } else {
    if (c >= THERMAL_HARD_C) level = ThermalLevel::Hard;
    else if (c >= THERMAL_SOFT_C) level = ThermalLevel::Soft;
  }
}

ThermalLevel thermalLevel() { return level; }

float thermalTempC() { return lastC; }

String thermalDiag() {
  if (isnan(lastC)) return "temp ?";
  char buf[24];
  const char *tag =
      level == ThermalLevel::Hard ? "HOT" : level == ThermalLevel::Soft ? "warm" : "ok";
  snprintf(buf, sizeof(buf), "%s %.0fC", tag, (double)lastC);
  return String(buf);
}
