#include "tls_roots.h"
#include "net.h"
#include "battery_trail.h"
#include "fw_config.h"
#include "fw_debug.h"
#include "stick_id.h"
#include "ui.h"
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <WebSocketsClient.h>
#include <esp_heap_caps.h>
#include <JBImprov.h>
#include <JBImprovSerial.h>

/** Cap TX for association + after — full-power bursts brown out StickS3's 250 mAh rail. */
static void applyWifiTxCap() {
  // wifi_power_t is quarter-dBm; WIFI_POWER_11dBm = 44.
  WiFi.setTxPower(WIFI_POWER_11dBm);
}

static Preferences prefs;
static bool prefsOpen = false;
static WebSocketsClient ws;
static NetTextHandler textHandler;
static NetBinHandler binHandler;
static NetStatusHandler statusHandler;
static String coreHost;
static uint16_t corePort = CORE_PORT;
static bool wsStarted = false;

static JBImprov improv;
static JBImprovSerial improvSerial(Serial);
static String serialLine;
static bool improvReady = false;
/** After first Improv success we take Serial for YBCFG; before that Improv owns it. */
static bool serialForYbcfg = false;
/** Wi-Fi arrived over Improv before prefs/Wi-Fi were up. Applied at the end of netBegin. */
static bool pendingImprov = false;
static String pendingImprovSsid;
static String pendingImprovPass;

static void handleProvisionLine(const String &line);
static void onImprovProvisioned(const char *ssid, const char *password);
static void drainProvisionSerial();

static const char *slotKey(const char *base, int i) {
  static char buf[12];
  snprintf(buf, sizeof(buf), "%s%d", base, i);
  return buf;
}

static void notifyStatus(const char *caption) {
  if (statusHandler) statusHandler(netWifiOk(), netWsOk(), caption);
}

void netOnStatus(NetStatusHandler handler) { statusHandler = handler; }

static void loadCoreFromNvs() {
  String h = prefs.getString("coreHost", "");
  if (h.length()) {
    coreHost = h;
    corePort = prefs.getUShort("corePort", CORE_PORT);
    return;
  }
  // Empty NVS: seed build default (cloud host on release, LAN on dev). SoftAP /
  // YBCFG overwrite this later. Older releases required WIFI_SSID too — that
  // blocked SoftAP-only first boot from ever learning Core.
  if (String(CORE_HOST).length()) {
    coreHost = CORE_HOST;
    corePort = CORE_PORT;
    prefs.putString("coreHost", coreHost);
    prefs.putUShort("corePort", corePort);
    LOG("[net] core seeded from build %s:%u\n", coreHost.c_str(), corePort);
  }
}

static void seedWifiFromBuildFlags() {
  if (!String(WIFI_SSID).length()) return;
  if (prefs.getString(slotKey("ssid", 0), "").length()) return;
  prefs.putString(slotKey("ssid", 0), WIFI_SSID);
  prefs.putString(slotKey("pass", 0), WIFI_PASS);
}

bool netPrefsPutString(const char *key, const String &val) {
  if (!prefsOpen || !key || !key[0]) return false;
  // netBegin() opens prefs for the process life; a second Preferences::begin on the
  // same namespace fails on ESP32, so UI must write through this handle after net is up.
  prefs.putString(key, val);
  return true;
}

bool netSaveWifi(const char *ssid, const char *pass) {
  if (!ssid || !ssid[0]) return false;
  String s(ssid);
  String p(pass ? pass : "");
  int slot = -1;
  for (int i = 0; i < kWifiSlots; i++) {
    if (prefs.getString(slotKey("ssid", i), "") == s) {
      slot = i;
      break;
    }
  }
  if (slot < 0) {
    for (int i = 0; i < kWifiSlots; i++) {
      if (!prefs.getString(slotKey("ssid", i), "").length()) {
        slot = i;
        break;
      }
    }
  }
  // Full + new SSID: overwrite last slot (manage UI can delete first).
  if (slot < 0) slot = kWifiSlots - 1;
  prefs.putString(slotKey("ssid", slot), s);
  prefs.putString(slotKey("pass", slot), p);
  LOG("[net] wifi saved slot=%d ssid=%s\n", slot, s.c_str());
  return true;
}

String netWifiSsid(int slot) {
  if (slot < 0 || slot >= kWifiSlots) return "";
  return prefs.getString(slotKey("ssid", slot), "");
}

bool netClearWifiSlot(int slot) {
  if (slot < 0 || slot >= kWifiSlots) return false;
  prefs.remove(slotKey("ssid", slot));
  prefs.remove(slotKey("pass", slot));
  prefs.remove(slotKey("chan", slot));
  prefs.remove(slotKey("bssid", slot));
  LOG("[net] wifi cleared slot=%d\n", slot);
  return true;
}

void netClearAllWifi() {
  for (int i = 0; i < kWifiSlots; i++) netClearWifiSlot(i);
}

bool netSaveCore(const char *host, uint16_t port) {
  if (!host || !host[0]) return false;
  coreHost = host;
  corePort = port ? port : 8081;
  prefs.putString("coreHost", coreHost);
  prefs.putUShort("corePort", corePort);
  LOG("[net] core saved %s:%u\n", coreHost.c_str(), corePort);
  return true;
}

bool netWifiConfigured() {
  for (int i = 0; i < kWifiSlots; i++) {
    if (prefs.getString(slotKey("ssid", i), "").length()) return true;
  }
  return String(WIFI_SSID).length() > 0;
}

bool netCoreConfigured() { return coreHost.length() > 0; }

/** Drain USB lines (YBWIFI/YBCFG) + Improv — must run during Wi‑Fi waits (loop is blocked). */
static void drainProvisionSerial() {
  if (!improvReady) return;
  while (Serial.available()) {
    int c = Serial.read();
    if (c < 0) break;
    uint8_t b = (uint8_t)c;
    // YB* line commands win over Improv — handleByte was eating "YBWIFI".
    const bool inLine = serialLine.length() > 0;
    const bool startYb = !inLine && (b == 'Y' || b == 'y');
    if (inLine || startYb || (serialLine.length() && (b == '\n' || b == '\r'))) {
      if (b == '\r') continue;
      if (b == '\n') {
        serialLine.trim();
        if (serialLine.length()) handleProvisionLine(serialLine);
        serialLine = "";
      } else if (serialLine.length() < 120) {
        serialLine += (char)b;
      } else {
        serialLine = "";
      }
      continue;
    }
    if (improvSerial.handleByte(b)) continue;
    if (b == '\r') continue;
    if (b == '\n') {
      serialLine = "";
    } else if (b >= 32 && b < 127) {
      serialLine += (char)b;
    }
  }
  improv.loop();
}

static unsigned long lastWifiConnectAttemptMs = 0;
static unsigned long wifiDownSinceMs = 0;

/** Wait up to ticks×250 ms for association; drain YBWIFI/Improv while waiting. */
static bool waitWifi(int ticks) {
  for (int t = 0; t < ticks && WiFi.status() != WL_CONNECTED; t++) {
    for (int s = 0; s < 5; s++) {
      delay(50);
      drainProvisionSerial();
    }
  }
  return WiFi.status() == WL_CONNECTED;
}

static void saveWifiHints(int slot) {
  prefs.putUChar(slotKey("chan", slot), (uint8_t)WiFi.channel());
  const uint8_t *b = WiFi.BSSID();
  if (b) prefs.putBytes(slotKey("bssid", slot), b, 6);
}

void netConnectWifi() {
  lastWifiConnectAttemptMs = millis() ? millis() : 1;
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  applyWifiTxCap();
  for (int i = 0; i < kWifiSlots; i++) {
    String ssid = prefs.getString(slotKey("ssid", i), "");
    if (!ssid.length()) continue;
    String pass = prefs.getString(slotKey("pass", i), "");
    WiFi.disconnect(false, false);
    delay(50);
    drainProvisionSerial();

    uint8_t bssid[6];
    uint8_t chan = prefs.getUChar(slotKey("chan", i), 0);
    bool haveHint = chan >= 1 && prefs.getBytes(slotKey("bssid", i), bssid, 6) == 6;
    if (haveHint) {
      LOG("[net] WiFi try %s ch=%u (fast) ...\n", ssid.c_str(), chan);
      WiFi.begin(ssid.c_str(), pass.c_str(), chan, bssid);
      applyWifiTxCap();
      if (waitWifi(12)) { // ~3 s — fall back to scan if AP moved
        applyWifiTxCap();
        saveWifiHints(i);
        LOG("[net] WiFi ok ip=%s ssid=%s\n", WiFi.localIP().toString().c_str(),
                      ssid.c_str());
        wifiDownSinceMs = 0;
        notifyStatus(nullptr);
        return;
      }
      WiFi.disconnect(false, false);
      delay(50);
      drainProvisionSerial();
    }

    LOG("[net] WiFi try %s ...\n", ssid.c_str());
    WiFi.begin(ssid.c_str(), pass.c_str());
    applyWifiTxCap(); // after begin — association burst is the brownout risk
    if (waitWifi(40)) {
      applyWifiTxCap();
      saveWifiHints(i);
      LOG("[net] WiFi ok ip=%s ssid=%s\n", WiFi.localIP().toString().c_str(),
                    ssid.c_str());
      wifiDownSinceMs = 0;
      notifyStatus(nullptr);
      return;
    }
  }
  LOG("[net] WiFi not up — Improv via /setup/flash\n");
  notifyStatus("no wifi");
}

/** Hosted / TLS Caddy fronts use 443 (or 8443). Local Compose stays plain ws. */
static bool coreUseSsl() { return corePort == 443 || corePort == 8443; }

static void beginCoreWs() {
  if (coreUseSsl()) {
    LOG("[net] Core wss://%s:%u%s\n", coreHost.c_str(), corePort, CORE_PATH);
    ws.beginSslWithCA(coreHost.c_str(), corePort, CORE_PATH, TLS_ROOTS, "");
  } else {
#ifdef YB_SELFHOST
    notifyStatus("use TLS 443");
    return;
#else
    LOG("[net] Core ws://%s:%u%s\n", coreHost.c_str(), corePort, CORE_PATH);
    ws.begin(coreHost.c_str(), corePort, CORE_PATH, "");
#endif
  }
}

static void ensureWs() {
  if (!coreHost.length()) return;
  if (wsStarted) {
    netReconnectWs();
    return;
  }
  beginCoreWs();
  ws.onEvent([](WStype_t type, uint8_t *payload, size_t length) {
    switch (type) {
      case WStype_CONNECTED:
        LOG("[net] ws connected\n");
        notifyStatus(nullptr);
        break;
      case WStype_DISCONNECTED:
        LOG("[net] ws disconnected heap=%u\n", (unsigned)ESP.getFreeHeap());
        break;
      case WStype_ERROR:
        LOG("[net] ws ERROR len=%u %.*s\n", (unsigned)length, (int)length,
                      payload ? (const char *)payload : "");
        break;
      case WStype_TEXT:
        if (textHandler) textHandler(String((char *)payload, length));
        break;
      case WStype_BIN:
        if (binHandler) binHandler(payload, length);
        break;
      case WStype_PING:
      case WStype_PONG:
        break;
      default:
        DBG("[net] ws event type=%d len=%u\n", (int)type, (unsigned)length);
        break;
    }
  });
  ws.setReconnectInterval(4000);
  // Was 5s/3s/2 — PCM feed used to block inside onBin and miss pongs → disconnect
  // mid-reply ("Connection lost"). Looser while we keep BIN handlers short.
  ws.enableHeartbeat(15000, 8000, 3);
  wsStarted = true;
}

static void replyWifiList() {
  // Machine line for web flash UI: YBWIFI 0=ssidA 1=ssidB 2=
  Serial.print("YBWIFI");
  for (int i = 0; i < kWifiSlots; i++) {
    String s = netWifiSsid(i);
    Serial.printf(" %d=", i);
    for (unsigned j = 0; j < s.length(); j++) {
      char c = s[j];
      Serial.print(c == ' ' ? '_' : c);
    }
  }
  Serial.println();
  Serial.flush();
}

// Machine line for web flash: which board + build is on USB (catches a wrong-model flash).
static void replyInfo(const char *prefix) {
  String hw = stickHardwareId();
  Serial.printf("%s model=%s fw=%s hw=%s\n", prefix, AIBUDDY_DEVICE_MODEL, AIBUDDY_FW_VERSION,
                hw.c_str());
  Serial.flush();
}

static void handleProvisionLine(const String &line) {
  if (line.startsWith("YBINFO")) {
    replyInfo("YBINFO");
    return;
  }
  if (line.startsWith("YBWIFI")) {
    String rest = line.substring(6);
    rest.trim();
    if (!rest.length() || rest == "list") {
      replyWifiList();
      return;
    }
    if (rest == "clear") {
      netClearAllWifi();
      replyWifiList();
      notifyStatus("setup wifi");
      return;
    }
    if (rest.startsWith("del=")) {
      String arg = rest.substring(4);
      arg.trim();
      int slot = arg.toInt();
      if (arg == String(slot) && slot >= 0 && slot < kWifiSlots) {
        netClearWifiSlot(slot);
      } else {
        for (int i = 0; i < kWifiSlots; i++) {
          if (netWifiSsid(i) == arg) {
            netClearWifiSlot(i);
            break;
          }
        }
      }
      replyWifiList();
      if (!netWifiConfigured()) notifyStatus("setup wifi");
      return;
    }
    LOG("[net] YBWIFI list|del=N|clear\n");
    return;
  }

  // YBBAT → CSV battery trail (t_s,mv,pct,chg,chip_c) for support dumps.
  if (line.startsWith("YBBAT")) {
    Serial.println("YBBAT begin");
    batteryTrail().dumpCsv([](const char *row) { Serial.println(row); });
    Serial.printf("YBBAT end n=%u\n", (unsigned)batteryTrail().count());
    Serial.flush();
    return;
  }

  // YBLANG → "YBLANG lang=<code>"; YBLANG lang=pl → same reply, or "YBLANG err=unsupported".
  if (line.startsWith("YBLANG")) {
    int at = line.indexOf("lang=");
    if (at >= 0) {
      String arg = line.substring(at + 5);
      int sp = arg.indexOf(' ');
      if (sp >= 0) arg = arg.substring(0, sp);
      if (!uiSetStartLanguage(arg)) {
        Serial.println("YBLANG err=unsupported");
        Serial.flush();
        return;
      }
    }
    Serial.printf("YBLANG lang=%s\n", uiLanguage().c_str());
    Serial.flush();
    return;
  }

  if (!line.startsWith("YBCFG")) return;
  String host;
  uint16_t port = 8081;
  int h = line.indexOf("host=");
  if (h >= 0) {
    h += 5;
    int end = line.indexOf(' ', h);
    host = end < 0 ? line.substring(h) : line.substring(h, end);
    host.trim();
  }
  int p = line.indexOf("port=");
  if (p >= 0) {
    p += 5;
    port = (uint16_t)line.substring(p).toInt();
  }
  if (!host.length()) {
    LOG("[net] YBCFG missing host=\n");
    return;
  }
  netSaveCore(host.c_str(), port);
  ensureWs();
  notifyStatus("core ok");
}

static void startImprov() {
  if (improvReady) return;
  // Manifest name is "YapBuddy Stick". ESP Web Tools treats a different
  // firmware string as a foreign image, but Wi-Fi still needs Improv to answer.
  improv.setFirmware(AIBUDDY_DEVICE_KIND_NAME, AIBUDDY_FW_VERSION);
  improv.setDeviceName(AIBUDDY_DEVICE_KIND_NAME);
  improv.setHardware(AIBUDDY_DEVICE_DISPLAY_NAME);
  improv.onProvisioned(onImprovProvisioned);
  improv.onIdentify([]() { LOG("[net] improv identify\n"); });
  // Shared Serial: Improv frames via handleByte, YBWIFI/YBCFG as lines.
  improvSerial.setAutoRead(false);
  improv.addTransport(improvSerial);
  improv.begin();
  improvReady = true;
  serialForYbcfg = true;
}

static void onImprovProvisioned(const char *ssid, const char *password) {
  if (!prefsOpen) {
    pendingImprovSsid = ssid ? ssid : "";
    pendingImprovPass = password ? password : "";
    pendingImprov = pendingImprovSsid.length() > 0;
    return;
  }
  netSaveWifi(ssid, password);
  WiFi.setSleep(false);
  applyWifiTxCap();
  // Improv already associated — wait briefly then confirm.
  for (int i = 0; i < 20 && WiFi.status() != WL_CONNECTED; i++) delay(100);
  if (WiFi.status() != WL_CONNECTED) {
    // Fall back to our saved slots (same SSID).
    netConnectWifi();
  }
  // Hand Serial to YBCFG path so "Send Core URL" works after Improv UI closes.
  serialForYbcfg = true;
  improvSerial.setAutoRead(false);
  if (WiFi.status() == WL_CONNECTED) {
    LOG("[net] improv ok ip=%s\n", WiFi.localIP().toString().c_str());
    notifyStatus(netCoreConfigured() ? "wifi ok" : "send Core URL");
  } else {
    notifyStatus("wifi fail");
  }
  ensureWs();
}

void netImprovBeginEarly() { startImprov(); }

void netBegin(NetTextHandler onText, NetBinHandler onBin) {
  textHandler = onText;
  binHandler = onBin;
  prefs.begin("yapbuddy", false);
  prefsOpen = true;

  seedWifiFromBuildFlags();
  loadCoreFromNvs();

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.persistent(true);
  applyWifiTxCap();

  // USB Wi-Fi opens the port and resets the Stick. ESP Web Tools asks for
  // Improv about a second later and gives up a second after that. Answering
  // only here is too late, so setup starts Improv before display init.
  startImprov();
  if (pendingImprov) {
    pendingImprov = false;
    onImprovProvisioned(pendingImprovSsid.c_str(), pendingImprovPass.c_str());
  }
  // Flash page waits for this after USB open/reboot.
  replyInfo("YBREADY");

  if (netWifiConfigured()) {
    netConnectWifi();
  } else {
    LOG("[net] no WiFi — /setup/flash Improv\n");
    notifyStatus("setup wifi");
  }
  replyInfo("YBREADY");
  ensureWs();
}

void netProvisionLoop() { drainProvisionSerial(); }

void netLoop() {
  if (wsStarted) ws.loop();

  // Boot only tries once; recover after AP drops / late router without a reboot.
  if (!netWifiConfigured()) return;
  if (netWifiOk()) {
    wifiDownSinceMs = 0;
    return;
  }
  unsigned long now = millis();
  if (!wifiDownSinceMs) wifiDownSinceMs = now ? now : 1;
  if (now - wifiDownSinceMs < 2000) return; // ignore brief blips
  if (lastWifiConnectAttemptMs && now - lastWifiConnectAttemptMs < 15000) return;
  LOG("[net] WiFi retry\n");
  netConnectWifi();
  if (netWifiOk()) {
    if (wsStarted) netReconnectWs();
    else ensureWs();
  }
}

bool netWifiOk() { return WiFi.status() == WL_CONNECTED; }

bool netWsOk() { return wsStarted && ws.isConnected(); }

bool netSendText(const String &msg) {
  if (!netWsOk()) return false;
  String copy = msg;
  return ws.sendTXT(copy);
}

bool netSendBin(const uint8_t *data, size_t len) {
  if (!netWsOk() || !data || !len) return false;
  return ws.sendBIN(data, len);
}

void netReconnectWs() {
  if (!netWifiOk() || !coreHost.length()) return;
  ws.disconnect();
  beginCoreWs();
  wsStarted = true;
}

String netCoreHost() { return coreHost; }
uint16_t netCorePort() { return corePort; }
