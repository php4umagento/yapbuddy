#pragma once

#include <Arduino.h>

/** Short stable chip id (6 hex) from eFuse / factory MAC — same as pair screen. */
String stickHardwareId();

/** Raw 48-bit eFuse MAC used for SoftAP naming / password. */
uint64_t stickEfuseMac();
