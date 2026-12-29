#pragma once
#include <Arduino.h>

/** Flash OTA only when battery is at least this % (USB does not bypass). */
#ifndef OTA_MIN_BATTERY_PCT
#define OTA_MIN_BATTERY_PCT 25
#endif

void otaOnBoot();           // mark app valid / cancel rollback
bool otaBusy();             // true while downloading/applying
void otaTick();             // call from loop; continues async work if any
/** True when battery % is unknown or ≥ OTA_MIN_BATTERY_PCT. */
bool otaBatteryOk();
/** Report battery_low to Core (keeps pending_ota for retry after charge). */
void otaRejectBatteryLow(const String &version);
/**
 * Handle firmware.offer. `sigB64url` is Ed25519 over the raw SHA-256 digest
 * (base64url, no padding). Release builds refuse missing/bad signatures.
 * `url` may contain localhost — rewritten using coreHost:corePort.
 */
void otaHandleOffer(const String &version, size_t size, const String &sha256Hex, const String &url,
                    const String &coreHost, uint16_t corePort, const String &sigB64url);
void otaRequestCheck();     // send firmware.check over WS (caller must be connected)
/** Short status for triple-click DIAG (e.g. "ota idle", "ota BUSY 0.3.12", "ota ok 0.3.12"). */
String otaDiagStatus();
