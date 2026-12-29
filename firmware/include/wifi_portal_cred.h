#pragma once

#include <stddef.h>
#include <stdint.h>

/** SoftAP WPA password length (ESP requires ≥8). Hex-only so WIFI: QR needs no escapes. */
#define WIFI_PORTAL_PASS_LEN 8

/**
 * Stable SoftAP password from eFuse/MAC (same Stick → same password).
 * Writes WIFI_PORTAL_PASS_LEN chars + NUL into `out` (needs ≥9 bytes).
 */
void wifiPortalDerivePass(uint64_t efuseMac, char out[WIFI_PORTAL_PASS_LEN + 1]);

/**
 * SoftAP SSID suffix from MAC (4 hex), matching wifi_portal SoftAP naming.
 * Writes 4 hex chars + NUL into `out` (needs ≥5 bytes).
 */
void wifiPortalDeriveApSuffix(uint64_t efuseMac, char out[5]);

/**
 * Build `WIFI:T:WPA;S:<ssid>;P:<pass>;;` for phone camera join.
 * Returns false if `outLen` is too small or ssid/pass empty.
 */
bool wifiPortalBuildWifiQr(const char *ssid, const char *pass, char *out, size_t outLen);
