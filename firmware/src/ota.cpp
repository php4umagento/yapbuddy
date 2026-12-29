#include "tls_roots.h"
#include "ota.h"

#include <HTTPClient.h>
#include <Preferences.h>
#include <SHA2Builder.h>
#include <Update.h>
#include <WiFiClient.h>
#include <WiFiClientSecure.h>
#include <esp_ota_ops.h>
#include <sodium.h>
#include <string.h>

#include "audio.h"
#include "battery.h"
#include "fw_config.h"
#include "fw_debug.h"
#include "net.h"
#include "ota.h"
#include "ota_image_header.h"
#include "ota_pubkey.h"
#include "thermal.h"
#include "ui.h"

#ifndef AIBUDDY_DEVICE_MODEL
#define AIBUDDY_DEVICE_MODEL "stick-s3"
#endif
#ifndef AIBUDDY_FW_BUILD
#define AIBUDDY_FW_BUILD 0
#endif

extern "C" const char AIBUDDY_IMAGE_MARKER[];

static bool busy = false;
static String lastOfferVer;
static String lastOutcome; // "ok 0.3.12" / "err:stall" / "check sent"
static Preferences otaPrefs;
static bool otaPrefsReady = false;

static void otaPrefsBegin() {
  if (otaPrefsReady) return;
  otaPrefs.begin("ota", false);
  otaPrefsReady = true;
}

bool otaBusy() { return busy; }
void otaTick() {} // sync download in otaHandleOffer

void otaOnBoot() {
  esp_ota_mark_app_valid_cancel_rollback();
  // Fail latch stays until a *successful* flash of another build (cleared in sendResult ok path).
}

void otaRequestCheck() {
  lastOutcome = "check sent";
  String msg = String("{\"v\":1,\"type\":\"firmware.check\",\"currentVersion\":\"") +
               AIBUDDY_FW_VERSION + "\",\"deviceModel\":\"" + AIBUDDY_DEVICE_MODEL + "\"}";
  netSendText(msg);
}

String otaDiagStatus() {
  if (busy) return String("ota BUSY ") + (lastOfferVer.length() ? lastOfferVer : "...");
  if (lastOutcome.length()) return String("ota ") + lastOutcome;
  return "ota idle";
}

/** Swap localhost → Stick's Core host; keep the offer's port (Caddy :8080 ≠ WS :8081). */
static String rewriteUrl(const String &url, const String &coreHost, uint16_t corePort) {
  int scheme = url.indexOf("://");
  if (scheme < 0) return url;
  int hostStart = scheme + 3;
  int pathStart = url.indexOf('/', hostStart);
  String hostPort = pathStart >= 0 ? url.substring(hostStart, pathStart) : url.substring(hostStart);
  if (!hostPort.startsWith("localhost") && !hostPort.startsWith("127.0.0.1")) return url;
  String rest = pathStart >= 0 ? url.substring(pathStart) : "";
  int colon = hostPort.indexOf(':');
  // Prefer port from the offer URL; fall back to WS corePort only if none was given.
  String portPart = colon >= 0 ? hostPort.substring(colon) : (String(":") + corePort);
  return String("http://") + coreHost + portPart + rest;
}

static String sha256Hex(const uint8_t hash[32]) {
  char hex[65];
  for (int i = 0; i < 32; i++) sprintf(hex + i * 2, "%02x", hash[i]);
  hex[64] = 0;
  return String(hex);
}

static void rememberFail(const String &version) {
  otaPrefsBegin();
  otaPrefs.putString("failVer", version);
}

static void clearFailLatch() {
  otaPrefsBegin();
  otaPrefs.remove("failVer");
}

static bool failedHereBefore(const String &version) {
  otaPrefsBegin();
  String prev = otaPrefs.getString("failVer", "");
  return prev.length() && prev == version;
}

static void sendResult(bool ok, const String &version, const char *err) {
  if (ok) {
    clearFailLatch();
    lastOutcome = String("ok ") + version;
    netSendText(String("{\"v\":1,\"type\":\"firmware.result\",\"ok\":true,\"version\":\"") +
                version + "\"}");
  } else {
    // Latch only flash/integrity failures — not "Core forgot sig" / wrong SKU / thermal.
    if (err &&
        (strcmp(err, "sha256") == 0 || strcmp(err, "write") == 0 || strcmp(err, "size") == 0 ||
         strcmp(err, "update_end") == 0 || strcmp(err, "update_begin") == 0 ||
         strcmp(err, "stall") == 0 || strcmp(err, "fail") == 0)) {
      rememberFail(version);
    }
    lastOutcome = String("err:") + err;
    netSendText(String("{\"v\":1,\"type\":\"firmware.result\",\"ok\":false,\"error\":\"") + err +
                "\"}");
    // Don't leave the sticky "updating…" caption after http_-1 / stall / sha fail.
    uiSetCaption(uiText("update failed", "aktualizacja nieudana", "échec mise à jour", "error al actualizar"));
    uiSetFace(FACE_IDLE);
    uiRedraw();
  }
}

bool otaBatteryOk() {
  int bat = stickBatteryPct();
  if (bat < 0) return true; // unknown — allow; Stick gauge sometimes lags
  return bat >= OTA_MIN_BATTERY_PCT;
}

void otaRejectBatteryLow(const String &version) {
  lastOfferVer = version;
  sendResult(false, version, "battery_low");
}

/** Decode base64url (no padding) into out; returns byte count or 0 on error. */
static size_t b64urlDecode(const String &in, uint8_t *out, size_t outMax) {
  String s = in;
  while (s.length() % 4) s += '=';
  for (size_t i = 0; i < s.length(); i++) {
    if (s[i] == '-') s.setCharAt(i, '+');
    else if (s[i] == '_') s.setCharAt(i, '/');
  }
  // Arduino/sodium: use sodium_base642bin if available; else manual.
  size_t binLen = 0;
  if (sodium_base642bin(out, outMax, s.c_str(), s.length(), nullptr, &binLen, nullptr,
                        sodium_base64_VARIANT_ORIGINAL) != 0) {
    return 0;
  }
  return binLen;
}

static bool verifyEd25519(const uint8_t hash[32], const String &sigB64url) {
  uint8_t sig[64];
  if (b64urlDecode(sigB64url, sig, sizeof(sig)) != 64) return false;
  // Signature covers the raw 32-byte SHA-256 digest of firmware.bin.
  return crypto_sign_verify_detached(sig, hash, 32, OTA_ED25519_PUBKEY) == 0;
}

/**
 * Rolling binary scan for YAPBUDDY-IMAGE header. Must not use strstr/strchr —
 * firmware.bin contains NULs, which truncate C-string searches and caused
 * false bad_header after a full download (sha256+sig OK).
 */
struct ImageHdrScan {
  uint8_t win[128];
  size_t len = 0;
  bool saw = false;
  bool hwOk = false;
  bool hwBad = false;
};

static void hdrScanReset(ImageHdrScan &s) {
  s.len = 0;
  s.saw = false;
  s.hwOk = false;
  s.hwBad = false;
}

static const uint8_t *hdrMemMem(const uint8_t *hay, size_t hayLen, const char *needle,
                                size_t needleLen) {
  if (!needleLen || hayLen < needleLen) return nullptr;
  for (size_t i = 0; i + needleLen <= hayLen; i++) {
    if (memcmp(hay + i, needle, needleLen) == 0) return hay + i;
  }
  return nullptr;
}

static void hdrScanAdd(ImageHdrScan &s, const uint8_t *data, size_t n) {
  if (s.hwBad || (s.saw && s.hwOk)) return;
  static const char kPrefix[] = "YAPBUDDY-IMAGE ";
  const size_t kPrefixLen = sizeof(kPrefix) - 1;
  for (size_t i = 0; i < n; i++) {
    if (s.len + 1 >= sizeof(s.win)) {
      // Keep overlap ≥ prefix so a straddling marker is not lost.
      const size_t keep = 64;
      memmove(s.win, s.win + (s.len - keep), keep);
      s.len = keep;
    }
    s.win[s.len++] = data[i];
    const uint8_t *p = hdrMemMem(s.win, s.len, kPrefix, kPrefixLen);
    if (!p) continue;
    const size_t from = (size_t)(p - s.win);
    const uint8_t *semi = nullptr;
    for (size_t j = from + kPrefixLen; j < s.len; j++) {
      if (s.win[j] == ';') {
        semi = s.win + j;
        break;
      }
    }
    if (!semi) continue; // incomplete header still arriving
    s.saw = true;
    const uint8_t *hw = hdrMemMem(p, (size_t)(semi - p), "hw=", 3);
    if (!hw || hw > semi) {
      s.hwBad = true;
      return;
    }
    hw += 3;
    const uint8_t *hwEnd = hw;
    while (hwEnd < semi && *hwEnd != ' ' && *hwEnd != ';') hwEnd++;
    size_t hwLen = (size_t)(hwEnd - hw);
    const char *expect = AIBUDDY_DEVICE_MODEL;
    size_t elen = strlen(expect);
    if (hwLen == elen && memcmp(hw, expect, elen) == 0) {
      s.hwOk = true;
    } else {
      s.hwBad = true;
    }
    return;
  }
}

void otaHandleOffer(const String &version, size_t size, const String &sha256HexExpect,
                    const String &url, const String &coreHost, uint16_t corePort,
                    const String &sigB64url) {
  if (busy || !size || !url.length()) return;
  lastOfferVer = version;
  lastOutcome = String("offer ") + version;

  if (failedHereBefore(version)) {
    sendResult(false, version, "build_failed_here");
    return;
  }

  // Absolute floor — USB/charging does not bypass (brownouts mid-flash brick recovery).
  if (!otaBatteryOk()) {
    sendResult(false, version, "battery_low");
    return;
  }
  thermalPoll();
  if (thermalLevel() == ThermalLevel::Hard) {
    sendResult(false, version, "too_hot");
    return;
  }

#ifdef YB_RELEASE
  if (!sigB64url.length()) {
    sendResult(false, version, "bad_signature");
    return;
  }
#else
  // Dev builds: unsigned offers still allowed (USB desk loops). Prefer signed when present.
  (void)0;
#endif

  busy = true;
  // Half-duplex / OTA: kill mic+speaker so talk cannot race the flash write (XiaoZhi Upgrading).
  audioStopPlay();
  audioPowerDown();
  String fetch = rewriteUrl(url, coreHost, corePort);
  LOG("[ota] %s → %s (%u B) sig=%d\n", version.c_str(), fetch.c_str(), (unsigned)size,
      sigB64url.length() ? 1 : 0);

  if (sodium_init() < 0) {
    sendResult(false, version, "sodium");
    busy = false;
    return;
  }

  HTTPClient http;
  WiFiClientSecure tls;
  tls.setCACert(TLS_ROOTS);
#ifdef YB_SELFHOST
  if (!fetch.startsWith("https://")) {
    sendResult(false, version, "https_required");
    busy = false;
    return;
  }
#endif
  http.setTimeout(60000);
  http.setConnectTimeout(20000);
  const bool https = fetch.startsWith("https://");
  bool began = https ? http.begin(tls, fetch) : http.begin(fetch);
  if (!began) {
    sendResult(false, version, "http_begin");
    busy = false;
    return;
  }
  int code = http.GET();
  if (code != HTTP_CODE_OK) {
    http.end();
    char errbuf[24];
    snprintf(errbuf, sizeof(errbuf), "http_%d", code);
    sendResult(false, version, errbuf);
    busy = false;
    return;
  }

  int contentLen = http.getSize();
  if (contentLen > 0 && (size_t)contentLen != size) {
    http.end();
    sendResult(false, version, "size_hdr");
    busy = false;
    return;
  }

  if (!Update.begin(size)) {
    http.end();
    sendResult(false, version, "update_begin");
    busy = false;
    return;
  }

  WiFiClient *stream = http.getStreamPtr();
  // Arduino Hash (SHA256Builder) — avoids mbedtls header path breakage on
  // fresh PlatformIO / espressif32 9.x CI installs.
  SHA256Builder sha;
  sha.begin();

  uint8_t buf[1024];
  size_t written = 0;
  int lastPct = -10;
  bool ok = true;
  const char *err = nullptr;
  unsigned long lastByteAt = millis();
  const unsigned long stallMs = 45000; // no bytes for 45s → fail (was infinite spin)
  ImageHdrScan hdr;
  hdrScanReset(hdr);

  while (written < size) {
    if (!http.connected() && !stream->available()) {
      if (millis() - lastByteAt > stallMs) {
        ok = false;
        err = "stall";
        break;
      }
      delay(1);
      yield();
      continue;
    }
    size_t avail = stream->available();
    if (!avail) {
      if (millis() - lastByteAt > stallMs) {
        ok = false;
        err = "stall";
        break;
      }
      delay(1);
      yield();
      continue;
    }
    size_t n = stream->readBytes(buf, avail > sizeof(buf) ? sizeof(buf) : avail);
    if (!n) {
      if (millis() - lastByteAt > stallMs) {
        ok = false;
        err = "stall";
        break;
      }
      continue;
    }
    lastByteAt = millis();
    hdrScanAdd(hdr, buf, n);
    if (hdr.hwBad) {
      ok = false;
      err = "other_hardware";
      break;
    }
    if (Update.write(buf, n) != n) {
      ok = false;
      err = "write";
      break;
    }
    sha.add(buf, n);
    written += n;
    int pct = (int)((written * 100UL) / size);
    if (pct >= lastPct + 10) {
      lastPct = pct - (pct % 10);
      if (lastPct > 100) lastPct = 100;
      netSendText(String("{\"v\":1,\"type\":\"firmware.progress\",\"percent\":") + lastPct + "}");
    }
  }

  uint8_t hash[32];
  sha.calculate();
  sha.getBytes(hash);
  http.end();

  if (ok && written != size) {
    ok = false;
    err = "size";
  }
  if (ok) {
    String got = sha256Hex(hash);
    String expect = sha256HexExpect;
    expect.toLowerCase();
    if (got != expect) {
      ok = false;
      err = "sha256";
    }
  }
  if (ok && sigB64url.length()) {
    if (!verifyEd25519(hash, sigB64url)) {
      ok = false;
      err = "bad_signature";
    }
  }
#ifdef YB_RELEASE
  // Shipping images always embed YAPBUDDY-IMAGE; refuse if missing after full download.
  if (ok && !hdr.hwOk) {
    ok = false;
    err = "bad_header";
  }
#else
  // Dev: header optional (older bench bins); if present, hw must match (handled above).
  (void)hdr;
#endif

  if (!ok) {
    Update.abort();
    sendResult(false, version, err ? err : "fail");
    busy = false;
    return;
  }

  if (!Update.end(true)) {
    sendResult(false, version, "update_end");
    busy = false;
    return;
  }

  sendResult(true, version, nullptr);
  delay(500);
  ESP.restart();
}
