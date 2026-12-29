#include "wifi_portal_cred.h"

#include <stdio.h>
#include <string.h>

void wifiPortalDeriveApSuffix(uint64_t efuseMac, char out[5]) {
  uint16_t suffix = (uint16_t)(efuseMac & 0xFFFF);
  snprintf(out, 5, "%04X", (unsigned)suffix);
}

void wifiPortalDerivePass(uint64_t efuseMac, char out[WIFI_PORTAL_PASS_LEN + 1]) {
  // Mix both halves so a zero low word still yields a stable non-trivial pass.
  uint32_t lo = (uint32_t)(efuseMac & 0xFFFFFFFFu);
  uint32_t hi = (uint32_t)(efuseMac >> 32);
  uint32_t mixed = lo ^ (hi * 0x9E3779B9u) ^ (lo << 7) ^ (lo >> 3);
  if (!mixed) mixed = 0xA1B2C3D4u;
  snprintf(out, WIFI_PORTAL_PASS_LEN + 1, "%08X", (unsigned)mixed);
}

bool wifiPortalBuildWifiQr(const char *ssid, const char *pass, char *out, size_t outLen) {
  if (!ssid || !pass || !out || !ssid[0] || !pass[0]) return false;
  // Hex-only pass + YapBuddy-XXXX ssid → no WIFI: special-char escapes needed.
  int n = snprintf(out, outLen, "WIFI:T:WPA;S:%s;P:%s;;", ssid, pass);
  return n > 0 && (size_t)n < outLen;
}
