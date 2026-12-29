#include "battery_trail.h"

BatteryTrail &batteryTrail() {
  static BatteryTrail trail;
  return trail;
}
