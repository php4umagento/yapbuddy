#pragma once

#include <Arduino.h>
#include <functional>

using NetTextHandler = std::function<void(const String &msg)>;
using NetBinHandler = std::function<void(const uint8_t *data, size_t len)>;
/** UI hook: wifiOk, wsOk, short status caption (may be empty to leave caption alone). */
using NetStatusHandler = std::function<void(bool wifiOk, bool wsOk, const char *caption)>;

static constexpr int kWifiSlots = 3;

/** Answer Improv as soon as USB serial is up. Call before M5/display init. */
void netImprovBeginEarly();
void netBegin(NetTextHandler onText, NetBinHandler onBin);
void netOnStatus(NetStatusHandler handler);
/** Improv Serial + YBCFG — call every loop() early. */
void netProvisionLoop();
void netLoop();
bool netWifiOk();
bool netWsOk();
bool netWifiConfigured();
bool netCoreConfigured();
bool netSaveWifi(const char *ssid, const char *pass);
/** Empty ssid if slot unused. */
String netWifiSsid(int slot);
bool netClearWifiSlot(int slot);
void netClearAllWifi();
bool netSaveCore(const char *host, uint16_t port);
/** NVS put via the open `yapbuddy` Preferences handle (after netBegin). False if net not up yet. */
bool netPrefsPutString(const char *key, const String &val);
void netConnectWifi();
bool netSendText(const String &msg);
bool netSendBin(const uint8_t *data, size_t len);
void netReconnectWs();
String netCoreHost();
uint16_t netCorePort();
