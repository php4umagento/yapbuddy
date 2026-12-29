#include "ui.h"
#include "battery.h"
#include "thermal.h"
#include "net.h"
#include "ota.h"
#include "fw_config.h"
#include "faces/faces.h"
#include "fonts/font_latin12.h"
#include "fonts/font_deva12.h"
#include "yb_board.h"
#include "ui_layout.h"
#include <Preferences.h>
#include <WiFi.h>
#include <esp_sleep.h>
#include <time.h>

static FaceState face = FACE_IDLE;
static String captionLine;
static String pairCodeDisplay;
static String hardwareIdDisplay;
static String animalId = "cat";
static String genderId = "male";
static String langId; // saved in NVS, so offline text is right after boot or wake
static String problemLine; // sticky setup / error hint
static String portalQr;
/** SoftAP QR is expensive to redraw — paint once until credentials change / full refresh. */
static bool portalBandPainted = false;
static String portalApName;
static String portalApPass;
static String portalApIp;
static bool paired = false;
static bool wifiOk = false;
static bool wsOk = false;
static bool wasOnline = false; // tells "lost" apart from the first connect
static bool dirty = true;
static bool heavyPaintOk = true;
static bool diagOn = false;
static int timeOffsetMin = 0; // buddy tz offset from Core time.sync
static bool timeReady = false;
static int lastClockMin = -1; // status-bar clock minute (local)

static const int kCaptionMax = 8;
static String captionQ[kCaptionMax];
static int captionCount = 0;
static int captionIdx = 0;
static uint32_t captionHolds[kCaptionMax];
static unsigned long captionNextAt = 0;
static unsigned long captionStartedAt = 0;
static bool captionPlaying = false;

/** Native face JPEG size from gen_face_assets.py (full classic band). */
static const int kFaceNativeW = 135;
static const int kFaceNativeH = 178;

enum : uint8_t { BG_BLACK = 0, BG_NIGHT = 1, BG_SUNSET = 2, BG_SLATE = 3, BG_COUNT = 4 };
enum : uint8_t { THEME_CLASSIC = 0, THEME_CAP = 1, THEME_KIND_COUNT = 2 };

struct UiLayout {
  int statusH;
  int captionH;
  int faceDrawW;
  int faceDrawH;
  int captionRows;
  int captionPitch;
  uint8_t bg;
};

static uint8_t themeKind = THEME_CLASSIC;
static uint8_t bgKind = BG_BLACK;
static char themeNameBuf[24];

static UiLayout L() {
  const YbUiLayout p =
      ybUiLayout(M5.Display.width(), M5.Display.height(), YB_UI_S, themeKind == THEME_CAP, !paired);
  return {p.statusH, p.captionH, p.faceDrawW, p.faceDrawH, p.captionRows, p.captionPitch, bgKind};
}

static void saveThemePrefs() {
  Preferences p;
  if (p.begin("yapbuddy", false)) {
    p.putUChar("uitheme", themeKind);
    p.putUChar("uibg", bgKind);
    p.end();
  }
}

static const char *bgName(uint8_t bg) {
  switch (bg) {
    case BG_NIGHT: return "night";
    case BG_SUNSET: return "sunset";
    case BG_SLATE: return "slate";
    default: return "black";
  }
}

static void refreshThemeName() {
  snprintf(themeNameBuf, sizeof(themeNameBuf), "%s/%s",
           themeKind == THEME_CAP ? "capHeavy" : "classic", bgName(bgKind));
}

/** 2-frame sound-wave chip while FACE_LISTEN (drawn without re-decoding the face). */
static uint8_t listenWaveFrame = 0;
static unsigned long listenWaveNextMs = 0;

/** Multi-frame emotion: idle blink + talk mouth flap (JPEG poses). */
static uint8_t faceAnimPose = FACE_POSE_IDLE; // FacePose
static unsigned long faceAnimNextMs = 0;
static unsigned long faceBlinkAtMs = 0;

static const char *fwVersionShort() {
  // AIBUDDY_FW_VERSION from firmware/VERSION — footer at bottom of screen.
  return AIBUDDY_FW_VERSION;
}

/** First 5 chars + *** so status bar stays short (e.g. MGARO***). */
static String shortSsid(const String &ssid) {
  if (!ssid.length()) return "";
  String head = ssid.substring(0, ssid.length() < 5 ? ssid.length() : 5);
  return head + "***";
}

enum : uint8_t { D_FACE = 1, D_CAPTION = 2, D_STATUS = 4, D_ALL = 7 };
static uint8_t dirtyBits = D_ALL;

static void mark(uint8_t bits) {
  dirtyBits |= bits;
  dirty = true;
}

static int utf8Len(const char *s) {
  if (!s || !*s) return 0;
  uint8_t c = (uint8_t)*s;
  if (c < 0x80) return 1;
  if ((c & 0xE0) == 0xC0) return 2;
  if ((c & 0xF0) == 0xE0) return 3;
  return (c & 0xF8) == 0xF0 ? 4 : 1;
}

static int utf8CharCount(const String &s) {
  int n = 0;
  for (const char *p = s.c_str(); *p; p += utf8Len(p)) n++;
  return n;
}

/** Weight remaining lines into `holds[from..]`; floors then scales to fit `durMs`. */
static void fillCaptionHolds(int from, uint32_t durMs) {
  if (from < 0) from = 0;
  if (from >= captionCount || durMs == 0) return;
  uint32_t totalW = 0;
  uint32_t weights[kCaptionMax];
  for (int i = from; i < captionCount; i++) {
    weights[i] = (uint32_t)max(1, utf8CharCount(captionQ[i]));
    totalW += weights[i];
  }
  if (!totalW) totalW = 1;
  uint32_t sum = 0;
  for (int i = from; i < captionCount; i++) {
    uint32_t hold = (durMs * weights[i]) / totalW;
    if (hold < 180u) hold = 180u;
    captionHolds[i] = hold;
    sum += hold;
  }
  // Min floors can overshoot audio — scale down so the last line lands with speech end.
  if (sum > durMs && durMs > 0) {
    for (int i = from; i < captionCount; i++) {
      uint32_t scaled = (captionHolds[i] * durMs) / sum;
      captionHolds[i] = scaled < 120u ? 120u : scaled;
    }
    uint32_t sum2 = 0;
    for (int i = from; i < captionCount; i++) sum2 += captionHolds[i];
    if (sum2 > durMs) {
      uint32_t over = sum2 - durMs;
      if (captionHolds[captionCount - 1] > over + 120u)
        captionHolds[captionCount - 1] -= over;
    } else if (sum2 < durMs) {
      captionHolds[captionCount - 1] += durMs - sum2;
    }
  }
}

static int utf8Cut(const String &line, int maxChars) {
  int chars = 0, lastSp = -1, i = 0;
  const char *p = line.c_str();
  while (p[i] && chars < maxChars) {
    if (p[i] == ' ') lastSp = i;
    i += utf8Len(p + i);
    chars++;
  }
  if (!p[i]) return i;
  return lastSp >= 8 ? lastSp : i;
}

/** Cut by rendered pixel width (CJK / Devanagari glyphs are wider than Latin). */
static int utf8CutWidth(const String &line, int maxPx) {
  int lastSp = -1, i = 0, lastFit = 0;
  const char *p = line.c_str();
  while (p[i]) {
    int n = utf8Len(p + i);
    if (p[i] == ' ') lastSp = i;
    String probe = line.substring(0, i + n);
    if (M5.Display.textWidth(probe) > maxPx) break;
    lastFit = i + n;
    i += n;
  }
  if (!p[i]) return i;
  if (lastSp >= 8 && lastSp < lastFit) return lastSp;
  return lastFit > 0 ? lastFit : utf8Len(p);
}

/** Stick keeps Latin + Hindi only — efont JA/CN were ~500 KiB flash. */
enum FontKind : uint8_t { FK_LATIN = 0, FK_HI };
static FontKind activeFont = FK_LATIN;
static bool fontReady = false;

static FontKind fontKindForLang(const String &lang) {
  String l = lang;
  l.toLowerCase();
  if (l == "hi" || l.startsWith("hi-") || l.startsWith("hi_")) return FK_HI;
  // Retired ja / zh speaking tracks — Latin Extended only aside from Hindi.
  return FK_LATIN;
}

static void applyUiFont() {
  FontKind want = fontKindForLang(langId);
  if (fontReady && want == activeFont) return;
  // Drop any LVGL face, then install the language-appropriate font.
  M5.Display.unloadFont();
  switch (want) {
    case FK_HI:
      M5.Display.loadFont(FONT_DEVA12, lgfx::IFont::font_type_t::ft_lvgl);
      break;
    case FK_LATIN:
    default:
      M5.Display.loadFont(FONT_LATIN12, lgfx::IFont::font_type_t::ft_lvgl);
      break;
  }
  activeFont = want;
  fontReady = true;
}

static bool langIsPl() { return langId == "pl" || langId.startsWith("pl"); }
static bool langIsFr() { return langId == "fr" || langId.startsWith("fr"); }
static bool langIsEs() { return langId == "es" || langId.startsWith("es"); }

const char *uiText(const char *en, const char *pl, const char *fr, const char *es) {
  if (langIsPl()) return pl;
  if (langIsFr() && fr && fr[0]) return fr;
  if (langIsEs() && es && es[0]) return es;
  return en;
}

/** Map loose input (en, es, pl_PL…) to the Core speaking code; "" = unsupported. */
static String normalizeStickLang(const String &raw) {
  String l = raw;
  l.trim();
  l.replace('_', '-');
  l.toLowerCase();
  if (l == "en" || l == "en-gb") return "en-GB";
  if (l == "en-us") return "en-US";
  if (l == "en-ca") return "en-CA";
  if (l == "pl" || l == "pl-pl") return "pl";
  if (l == "fr" || l == "fr-fr") return "fr";
  if (l == "fr-ca") return "fr-CA";
  if (l == "es" || l == "es-mx" || l == "es-es") return "es-MX";
  if (l == "hi" || l == "hi-in") return "hi";
  return "";
}

static std::function<void()> langChangedHandler;

static void storeLang(const String &l) {
  langId = l;
  portalBandPainted = false; // QR band labels follow the language
  // After netBegin the yapbuddy NVS namespace is held open by net — a second
  // Preferences::begin fails, so prefer netPrefsPutString; fall back before net is up.
  if (!netPrefsPutString("lang", langId)) {
    Preferences p;
    if (p.begin("yapbuddy", false)) {
      p.putString("lang", langId);
      p.end();
    }
  }
  applyUiFont();
}

bool uiSetStartLanguage(const String &lang) {
  String l = normalizeStickLang(lang);
  if (!l.length()) return false;
  const bool changed = l != langId;
  // Always re-persist (browser Set may retry after a failed NVS write).
  storeLang(l);
  if (changed) mark(D_ALL);
  if (langChangedHandler) langChangedHandler();
  return true;
}

void uiOnLanguageChanged(std::function<void()> handler) { langChangedHandler = std::move(handler); }

const String &uiLanguage() { return langId; }

void uiBegin() {
  Preferences p;
  if (p.begin("yapbuddy", true)) {
    langId = p.getString("lang", "");
    themeKind = p.getUChar("uitheme", THEME_CLASSIC);
    bgKind = p.getUChar("uibg", BG_BLACK);
    if (themeKind >= THEME_KIND_COUNT) themeKind = THEME_CLASSIC;
    if (bgKind >= BG_COUNT) bgKind = BG_BLACK;
    p.end();
  }
  if (!langId.length() && String(STICK_LANG).length()) {
    String seeded = normalizeStickLang(STICK_LANG);
    if (seeded.length()) {
      langId = seeded;
      Preferences w;
      if (w.begin("yapbuddy", false)) {
        w.putString("lang", langId);
        w.end();
      }
    }
  }
  refreshThemeName();
  M5.Display.setRotation(0);
  fontReady = false;
  applyUiFont();
  dirtyBits = D_ALL;
  dirty = true;
}

void uiApplyTheme(const String &theme, const String &bg) {
  uint8_t nextTheme = themeKind;
  uint8_t nextBg = bgKind;
  if (theme == "classic") nextTheme = THEME_CLASSIC;
  else if (theme == "captionHeavy") nextTheme = THEME_CAP;
  if (bg == "black") nextBg = BG_BLACK;
  else if (bg == "night") nextBg = BG_NIGHT;
  else if (bg == "sunset") nextBg = BG_SUNSET;
  else if (bg == "slate") nextBg = BG_SLATE;
  if (nextTheme == themeKind && nextBg == bgKind) return;
  themeKind = nextTheme;
  bgKind = nextBg;
  refreshThemeName();
  saveThemePrefs();
  mark(D_ALL);
}

void uiCycleTheme() {
  // Cycle all layout×bg combos for device testing.
  if (bgKind + 1 < BG_COUNT) {
    bgKind++;
  } else {
    bgKind = BG_BLACK;
    themeKind = (uint8_t)((themeKind + 1) % THEME_KIND_COUNT);
  }
  refreshThemeName();
  saveThemePrefs();
  mark(D_ALL);
}

const char *uiThemeName() { return themeNameBuf; }

void uiSetFace(FaceState s) {
  if (face == s) return;
  FaceState prev = face;
  face = s;
  if (prev == FACE_TALK && face != FACE_TALK) {
    captionPlaying = false;
    captionCount = 0;
    captionIdx = 0;
    captionLine = "";
  }
  if (face == FACE_LISTEN) {
    listenWaveFrame = 0;
    listenWaveNextMs = millis() + 220;
  }
  // Reset emotion animation when the high-level face changes.
  if (face == FACE_TALK) {
    faceAnimPose = FACE_POSE_TALK;
    faceAnimNextMs = millis() + 320;
  } else if (face == FACE_HAPPY) {
    faceAnimPose = FACE_POSE_HAPPY;
    faceAnimNextMs = 0;
  } else if (face == FACE_SAD) {
    faceAnimPose = FACE_POSE_SAD;
    faceAnimNextMs = 0;
  } else if (face == FACE_SLEEP || face == FACE_OFFLINE) {
    faceAnimPose = FACE_POSE_SLEEPY;
    faceAnimNextMs = 0;
  } else {
    faceAnimPose = FACE_POSE_IDLE;
    faceBlinkAtMs = millis() + 2800 + (millis() % 2200);
    faceAnimNextMs = 0;
  }
  mark(D_FACE | D_CAPTION);
}

/** Teal bar waveform in the listen chip strip — two height patterns, no JPEG. */
static void drawListenWaveStrip() {
  int bandH = M5.Display.height() - L().statusH - L().captionH;
  if (bandH < 1) bandH = kFaceNativeH;
  const int chipH = 18 * YB_UI_S;
  const int chipY = L().statusH + bandH - chipH;
  const int w = M5.Display.width();
  M5.Display.fillRect(0, chipY, w, chipH, TFT_BLACK);

  const uint16_t teal = M5.Display.color565(94, 234, 212);
  // Frame 0 = quieter, frame 1 = louder — reads as a mic level bounce.
  static const int8_t kH0[] = {3, 7, 4, 10, 5, 8, 3};
  static const int8_t kH1[] = {6, 3, 11, 4, 9, 2, 7};
  const int8_t *h = listenWaveFrame ? kH1 : kH0;
  const int bars = 7;
  const int barW = 5 * YB_UI_S;
  const int gap = 4 * YB_UI_S;
  const int totalW = bars * barW + (bars - 1) * gap;
  const int x0 = (w - totalW) / 2;
  const int baseY = chipY + chipH - 2;
  for (int i = 0; i < bars; i++) {
    const int bh = (int)h[i] * YB_UI_S;
    M5.Display.fillRect(x0 + i * (barW + gap), baseY - bh, barW, bh, teal);
  }
}

void uiSetCharacter(const String &animal, const String &gender, const String &lang) {
  String a = animal.length() ? animal : "cat";
  String g = gender.length() ? gender : "male";
  String l = lang.length() ? lang : langId;
  if (a == animalId && g == genderId && l == langId) return;
  animalId = a;
  genderId = g;
  if (l != langId) storeLang(l);
  mark(D_ALL); // all screen text follows the language
}

void uiSetCaption(const String &text) {
  if (text == captionLine) return;
  captionLine = text;
  mark(D_CAPTION);
}

void uiClearCaptions() {
  if (!captionCount && !captionPlaying && !captionLine.length()) return;
  captionCount = 0;
  captionIdx = 0;
  captionPlaying = false;
  captionLine = "";
  mark(D_CAPTION);
}

void uiQueueCaption(const String &text, int index, int total) {
  if (index == 0) {
    captionCount = 0;
    captionIdx = 0;
    captionPlaying = false;
  }
  if (captionCount >= kCaptionMax) return;
  captionQ[captionCount++] = text;
  if (total > 0 && captionCount > total) captionCount = total;
}

void uiStartCaptionPlayback(uint32_t durationMs) {
  if (captionCount <= 0) return;
  captionPlaying = true;
  captionIdx = 0;
  captionLine = captionQ[0];
  captionStartedAt = millis();
  mark(D_CAPTION);

  uint32_t dur = durationMs > 0 ? durationMs : (uint32_t)captionCount * 400;
  fillCaptionHolds(0, dur);
  captionNextAt = millis() + captionHolds[0];
}

void uiResyncCaptionPlayback(uint32_t realDurationMs) {
  if (captionCount <= 0 || realDurationMs == 0) return;
  if (!captionStartedAt) captionStartedAt = millis();
  uint32_t elapsed = millis() - captionStartedAt;

  // Captions already raced ahead of a short guess — hold last line until audio ends.
  if (!captionPlaying || captionIdx >= captionCount) {
    captionPlaying = true;
    captionIdx = captionCount - 1;
    captionLine = captionQ[captionIdx];
    unsigned long endAt = captionStartedAt + realDurationMs;
    captionNextAt = endAt > millis() + 150u ? endAt : millis() + 150u;
    mark(D_CAPTION);
    return;
  }

  if (elapsed >= realDurationMs) {
    captionIdx = captionCount - 1;
    captionLine = captionQ[captionIdx];
    captionNextAt = millis() + 150u;
    mark(D_CAPTION);
    return;
  }

  uint32_t remaining = realDurationMs - elapsed;
  fillCaptionHolds(captionIdx, remaining);
  captionNextAt = millis() + captionHolds[captionIdx];
  mark(D_CAPTION);
}

void uiSetPairCode(const String &code) {
  if (pairCodeDisplay == code) return;
  pairCodeDisplay = code;
  mark(D_ALL);
}

void uiSetHardwareId(const String &id) {
  if (hardwareIdDisplay == id) return;
  hardwareIdDisplay = id;
  mark(D_ALL);
}

void uiSetPaired(bool p) {
  if (paired == p) return;
  paired = p;
  mark(D_ALL);
}

void uiSetLink(bool wifi, bool ws) {
  if (wifiOk == wifi && wsOk == ws) return;
  wifiOk = wifi;
  wsOk = ws;
  if (ws) {
    wasOnline = true;
    problemLine = "";
  }
  mark(D_ALL); // offline replaces the whole screen
}

void uiSetProblem(const String &text) {
  if (problemLine == text) return;
  problemLine = text;
  mark(D_ALL);
}

void uiSetPortalQr(const String &wifiQr, const String &apName, const String &apPass, const String &apIp) {
  if (portalQr == wifiQr && portalApName == apName && portalApPass == apPass && portalApIp == apIp) return;
  portalQr = wifiQr;
  portalApName = apName;
  portalApPass = apPass;
  portalApIp = apIp;
  portalBandPainted = false;
  mark(D_ALL);
}

FaceState uiFace() { return face; }

void uiSetDiag(bool on) {
  if (diagOn == on) return;
  diagOn = on;
  mark(D_ALL);
}

bool uiDiag() { return diagOn; }

void uiRefreshDiag() {
  if (!diagOn) return;
  mark(D_ALL);
}

void uiRefreshStatus() {
  // Debounce noisy mV→% and VBUS so the status bar doesn't black-flash every few seconds.
  static int lastBat = -1;
  static int8_t lastChg = -1;
  static int pendingBat = -1;
  static int8_t pendingChg = -1;
  static uint8_t batAgree = 0;
  static uint8_t chgAgree = 0;
  int bat = stickBatteryPct();
  const bool charging = M5.Power.isCharging() == m5::Power_Class::is_charging ||
                        M5.Power.getVBUSVoltage() > 4000;
  if (bat != pendingBat) {
    pendingBat = bat;
    batAgree = 0;
  } else if (batAgree < 4) {
    batAgree++;
  }
  if ((int8_t)charging != pendingChg) {
    pendingChg = (int8_t)charging;
    chgAgree = 0;
  } else if (chgAgree < 4) {
    chgAgree++;
  }
  const bool batStable = batAgree >= 4;
  const bool chgStable = chgAgree >= 4;
  // Ignore ±1% chatter; require a confirmed 2% move (or first paint).
  const bool batChanged =
      lastBat < 0 || (batStable && (bat > lastBat + 1 || bat + 1 < lastBat));
  const bool chgChanged = lastChg < 0 || (chgStable && pendingChg != lastChg);
  if (!batChanged && !chgChanged) return;
  if (batChanged) lastBat = pendingBat;
  if (chgChanged) lastChg = pendingChg;
  mark(D_STATUS);
}

static int uiPadX() { return YB_UI_S > 1 ? 12 * YB_UI_S : 4; }

/** Pairing instruction, same words on every board; names match the web app's Devices → Pair tab. */
static const char *uiPairTitle() {
  return uiText("Enter code in", "Wpisz kod w", "Saisis le code dans", "Pon el código en");
}
static const char *uiPairPath() {
  return uiText("Devices > Pair", "Urządzenia > Parowanie", "Appareils > Appairage",
                "Dispositivos > Emparejar");
}

static void drawDiagScreen() {
  int w = M5.Display.width();
  int h = M5.Display.height();
  const int padX = uiPadX();
  M5.Display.fillScreen(TFT_BLACK);
  // The rows are spaced for the built-in 8 px font; the taller caption font overlaps them.
  M5.Display.unloadFont();
  // 14 diag lines cannot fit at the AMOLED body scale, so diag stays one step smaller.
  const int diagScale = YB_UI_S > 2 ? 2 : YB_UI_S;
  M5.Display.setTextSize(diagScale);
  M5.Display.setTextColor(M5.Display.color565(94, 234, 212), TFT_BLACK);
  M5.Display.setCursor(padX, YB_UI_S > 1 ? 8 : 2);
  M5.Display.print("DIAG");
  M5.Display.setTextColor(TFT_LIGHTGREY, TFT_BLACK);

  auto line = [&](int y, const String &s) {
    M5.Display.setCursor(padX, y);
    String t = s;
    const int maxPx = w - padX * 2;
    while (t.length() > 1 && M5.Display.textWidth(t) > maxPx) t.remove(t.length() - 1);
    M5.Display.print(t);
  };

  IPAddress ip = WiFi.localIP();
  IPAddress gw = WiFi.gatewayIP();
  IPAddress dns = WiFi.dnsIP();
  char ipBuf[48];
  auto fmtIp = [](IPAddress a, char *buf, size_t n) {
    snprintf(buf, n, "%u.%u.%u.%u", a[0], a[1], a[2], a[3]);
  };

  int y = 16 * diagScale;
  const int pitch = 12 * diagScale;
  line(y, String("fw ") + fwVersionShort());
  y += pitch;
  line(y, String("id ") + (hardwareIdDisplay.length() ? hardwareIdDisplay : "-"));
  y += pitch;
  if (wifiOk) {
    String ssid = WiFi.SSID();
    if ((int)ssid.length() > 14) ssid = ssid.substring(0, 14);
    line(y, String("wifi ") + ssid + " " + String(WiFi.RSSI()) + "dB");
  } else {
    line(y, "wifi down");
  }
  y += pitch;
  fmtIp(ip, ipBuf, sizeof(ipBuf));
  line(y, String("ip ") + ipBuf);
  y += pitch;
  fmtIp(gw, ipBuf, sizeof(ipBuf));
  line(y, String("gw ") + ipBuf);
  y += pitch;
  fmtIp(dns, ipBuf, sizeof(ipBuf));
  line(y, String("dns ") + ipBuf);
  y += pitch;
  line(y, String("ws ") + (wsOk ? "ok" : "no") + " core");
  y += pitch;
  // Own row, wrapped: host:port is wider than the Stick screen for most server names.
  String core = netCoreHost() + ":" + netCorePort();
  while (core.length()) {
    int n = core.length();
    while (n > 1 && M5.Display.textWidth(core.substring(0, n)) > w - padX * 2) --n;
    line(y, core.substring(0, n));
    core.remove(0, n);
    y += pitch;
  }
  int bat = stickBatteryPct();
  int mv = M5.Power.getBatteryVoltage();
  bool usb = M5.Power.getVBUSVoltage() > 4000;
  bool chg = M5.Power.isCharging() == m5::Power_Class::is_charging;
  line(y, String("bat ") + (bat < 0 ? String("--") : String(bat) + "%") + " " + mv + "mV" +
               (chg ? " CHG" : usb ? " USB" : ""));
  y += pitch;
  line(y, thermalDiag());
  y += pitch;
  line(y, String("up ") + (millis() / 1000) + "s wake " + (int)esp_sleep_get_wakeup_cause());
  y += pitch;
  M5.Display.setTextColor(M5.Display.color565(251, 191, 36), TFT_BLACK);
  line(y, otaDiagStatus());
  y += pitch;
  M5.Display.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
  line(y, String("want check -> side x3")); // built-in font is ASCII only
  y += pitch;
  M5.Display.setTextColor(M5.Display.color565(94, 234, 212), TFT_BLACK);
  line(y, String("theme ") + uiThemeName());
  y += pitch;
  M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
  line(y, "BtnA theme  B exit");
  fontReady = false;
  applyUiFont(); // back to the caption font
  (void)w;
  (void)h;
}

void uiSetTimeOffset(int offsetMin) {
  if (offsetMin < -14 * 60) offsetMin = -14 * 60;
  if (offsetMin > 14 * 60) offsetMin = 14 * 60;
  timeOffsetMin = offsetMin;
  timeReady = true;
  lastClockMin = -1;
  mark(D_STATUS);
}

bool uiTimeReady() { return timeReady; }

static void drawStatusBar() {
  int w = M5.Display.width();
  // Solid wipe still needed for variable-width SSID/bat strings, but callers
  // debounce so this should be rare (not every ADC wobble).
  M5.Display.fillRect(0, 0, w, L().statusH, TFT_BLACK);
  // AMOLED corners are rounded and Stick-size type is tiny on 480px, so scale
  // the status type and inset it onto the flat part of the top edge.
  const int scale = YB_UI_S;
  const int padX = scale > 1 ? 12 * scale : 2;
  const int textY = scale > 1 ? (L().statusH - 12 * scale) / 2 : 3;
  M5.Display.setTextSize(scale);
  M5.Display.setCursor(padX, textY);
  // Link left — connected SSID shortened (MGARO***), not full name.
  if (wifiOk) {
    String tag = shortSsid(WiFi.SSID());
    if (!tag.length()) tag = "WiFi";
    M5.Display.setTextColor(
        wsOk ? M5.Display.color565(94, 234, 212) : M5.Display.color565(251, 191, 36), TFT_BLACK);
    M5.Display.print(tag);
  } else {
    M5.Display.setTextColor(M5.Display.color565(248, 113, 113), TFT_BLACK);
    M5.Display.print(uiText("NoWiFi", "Brak WiFi", "Pas WiFi", "Sin WiFi"));
  }

  int bat = stickBatteryPct();
  const bool usb = M5.Power.getVBUSVoltage() > 4000;
  const bool charging = M5.Power.isCharging() == m5::Power_Class::is_charging || usb;
  char batBuf[10];
  // No pack (USB-only AMOLED) reads as 0 mV — show USB instead of a fake 0%.
  if (bat < 0) {
    snprintf(batBuf, sizeof(batBuf), usb ? "USB" : "--");
    M5.Display.setTextColor(M5.Display.color565(94, 234, 212), TFT_BLACK);
  } else {
    // Curve tops out ~96% at charger terminate (~4.15 V); show almost-full instead of a stuck %.
    // AMOLED top bar keeps the number — that panel is where the percent was missing.
    const bool almostFull = bat >= 96 && YB_UI_S <= 1;
    if (charging) {
      snprintf(batBuf, sizeof(batBuf), almostFull ? "+full" : "+%d%%", bat);
      M5.Display.setTextColor(M5.Display.color565(94, 234, 212), TFT_BLACK);
    } else if (almostFull) {
      snprintf(batBuf, sizeof(batBuf), "~full");
      M5.Display.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
    } else {
      snprintf(batBuf, sizeof(batBuf), "%d%%", bat);
      M5.Display.setTextColor(bat <= 20 ? M5.Display.color565(248, 113, 113) : TFT_LIGHTGREY,
                              TFT_BLACK);
    }
  }
  M5.Display.setCursor(w - M5.Display.textWidth(batBuf) - padX, textY);
  M5.Display.print(batBuf);
  M5.Display.setTextSize(1);
}

static void drawVersionFooter() {
  int w = M5.Display.width();
  int h = M5.Display.height();
  const int scale = YB_UI_S;
  const int footerH = ybUiFooterH(scale);
  M5.Display.fillRect(0, h - footerH, w, footerH, TFT_BLACK);
  const int padX = uiPadX();
  M5.Display.setTextSize(scale);
  M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
  const int textY = ybUiFooterTextY(h, scale, M5.Display.fontHeight());
  // Bottom row: clock left (buddy tz), firmware version right — same strip.
  if (timeReady) {
    time_t utc = time(nullptr);
    if (utc > 100000) {
      time_t local = utc + (time_t)timeOffsetMin * 60;
      struct tm t;
      gmtime_r(&local, &t);
      char clockBuf[8];
      snprintf(clockBuf, sizeof(clockBuf), "%02d:%02d", t.tm_hour, t.tm_min);
      M5.Display.setCursor(padX, textY);
      M5.Display.print(clockBuf);
    }
  }
  const char *ver = fwVersionShort();
  M5.Display.setCursor(w - M5.Display.textWidth(ver) - padX, textY);
  M5.Display.print(ver);
  M5.Display.setTextSize(1);
}

static void drawCaptionStrip() {
  int w = M5.Display.width();
  int h = M5.Display.height();
  const int captionH = L().captionH;
  const int rows = L().captionRows;
  const int pitch = L().captionPitch;
  M5.Display.fillRect(0, h - captionH, w, captionH, TFT_BLACK);
  M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
  const bool amoledPairing = YB_UI_S > 1 && !paired;
  M5.Display.setTextSize(amoledPairing ? YB_UI_S - 1 : YB_UI_S);

  auto printWrapped = [&](const String &src) {
    // Leave bottom row for version footer. Width-based wrap for CJK / Devanagari.
    String line = src;
    const int maxPx = w - uiPadX() * 2;
    const int footerTop = h - ybUiFooterH(YB_UI_S);
    const int lineH = amoledPairing ? M5.Display.fontHeight() : 13 * YB_UI_S;
    for (int row = 0; row < rows && line.length(); row++) {
      const int y = h - captionH + 4 * YB_UI_S + row * pitch;
      if (y + lineH > footerTop) break;
      M5.Display.setCursor(uiPadX(), y);
      int cut = utf8CutWidth(line, maxPx);
      if (cut <= 0) cut = utf8Cut(line, 12);
      if (cut >= (int)line.length()) {
        M5.Display.print(line);
        break;
      }
      M5.Display.print(line.substring(0, cut));
      line = line.substring(cut);
      line.trim();
    }
  };

  if (!wsOk) {
    if (problemLine.length()) {
      printWrapped(problemLine);
    } else if (!wifiOk) {
      printWrapped(uiText("USB: /setup/flash → WiFi", "USB: /setup/flash → WiFi", "USB: /setup/flash → WiFi",
                          "USB: /setup/flash → WiFi"));
    } else if (!netCoreConfigured()) {
      printWrapped(uiText("Flash page → send server", "Flash → wyślij serwer", "Flash → envoie serveur",
                          "Flash → envía servidor"));
    } else if (!wasOnline) {
      printWrapped(uiText("Waiting for server…", "Czekam na serwer…", "En attente du serveur…",
                          "Esperando servidor…"));
    } else {
      printWrapped(uiText("Trying to reconnect…", "Łączę ponownie…", "Reconnexion…", "Reconectando…"));
    }
  } else if (captionLine.length()) {
    printWrapped(captionLine);
  } else if (paired) {
    printWrapped(uiText("hold to talk", "przytrzymaj i mów", "maintiens pour parler", "mantén para hablar"));
  }
  drawVersionFooter();
}

/** Wallpaper around the rounded animal card. Optional yRel/hRel paints a strip only. */
static void drawFaceBandBg(int bandH, int yRel = 0, int hRel = -1) {
  const int y0 = L().statusH;
  const int w = M5.Display.width();
  const uint8_t bg = L().bg;
  if (bandH < 1) return;
  if (yRel < 0) yRel = 0;
  if (hRel < 0 || yRel + hRel > bandH) hRel = bandH - yRel;
  if (hRel < 1) return;
  if (bg == BG_BLACK) {
    M5.Display.fillRect(0, y0 + yRel, w, hRel, TFT_BLACK);
    return;
  }
  for (int y = yRel; y < yRel + hRel; y++) {
    float t = bandH > 1 ? (float)y / (float)(bandH - 1) : 0.f;
    uint8_t r, g, b;
    if (bg == BG_NIGHT) {
      r = (uint8_t)(10 + 8 * t);
      g = (uint8_t)(24 + 90 * t);
      b = (uint8_t)(70 + 100 * t);
    } else if (bg == BG_SUNSET) {
      r = (uint8_t)(255 - 40 * t);
      g = (uint8_t)(120 - 50 * t);
      b = (uint8_t)(60 + 80 * t);
    } else {
      r = (uint8_t)(55 + 25 * t);
      g = (uint8_t)(65 + 25 * t);
      b = (uint8_t)(80 + 30 * t);
    }
    M5.Display.drawFastHLine(0, y0 + y, w, M5.Display.color565(r, g, b));
  }
  if (bg == BG_NIGHT) {
    for (int i = 0; i < 28; i++) {
      int sx = (i * 37 + 13) % w;
      int syRel = (i * 53 + 7) % bandH;
      if (syRel < yRel || syRel >= yRel + hRel) continue;
      M5.Display.drawPixel(sx, y0 + syRel, TFT_WHITE);
    }
  }
}

/**
 * Card rect strictly inside the face band.
 *
 * Stick 135×240:
 *   classic:      status 18 + band 178 + caption 44  → card inset 8 → 119×162
 *   captionHeavy: status 18 + band 140 + caption 82  → card inset 8 → 119×124
 * Wallpaper paints the full band; JPEG must never exceed the card.
 */
static void faceCardRect(int bandH, int *x, int *y, int *w, int *h) {
  const int bandW = M5.Display.width();
  const int y0 = L().statusH;
  const int margin = 8;
  int cw = bandW - margin * 2;
  int ch = bandH - margin * 2;
  if (cw < 40) cw = bandW;
  if (ch < 40) ch = bandH;
  // Clamp: card must stay inside the band.
  if (ch > bandH) ch = bandH;
  if (cw > bandW) cw = bandW;
  *w = cw;
  *h = ch;
  *x = (bandW - cw) / 2;
  *y = y0 + (bandH - ch) / 2;
}

/**
 * Opaque JPEG into the card. Cover-fit native 135×178 (assets are already
 * cover-cropped) so captionHeavy's shorter card still fills width — contain
 * left empty side bars. Clip crops the overflow; rounded corners are baked
 * into the JPEG on black.
 *
 * clearCard=false: pose/blink flaps overdraw only (avoids black flash while
 * JPEG decodes). clearCard=true after wallpaper / animal / layout change.
 */
static void drawFaceJpg(FacePose pose, bool clearCard) {
  FaceJpg jpg = faceJpg(animalId.c_str(), genderId.c_str(), pose);
  if (!jpg.data) jpg = faceJpg("cat", "male", pose);
  if (!jpg.data) return;
  const int bandH = M5.Display.height() - L().statusH - L().captionH;
  int x, y, cw, ch;
  faceCardRect(bandH > 0 ? bandH : L().faceDrawH, &x, &y, &cw, &ch);

  if (clearCard) {
    M5.Display.fillRoundRect(x, y, cw, ch, 12, TFT_BLACK);
  }
  const float sx = (float)cw / (float)kFaceNativeW;
  const float sy = (float)ch / (float)kFaceNativeH;
  const float s = sx > sy ? sx : sy;
  const int offX = (int)((kFaceNativeW * s - (float)cw) * 0.5f);
  const int offY = (int)((kFaceNativeH * s - (float)ch) * 0.5f);
  M5.Display.setClipRect(x, y, cw, ch);
  M5.Display.drawJpg(jpg.data, (uint32_t)jpg.len, x, y, cw, ch, offX, offY, s, s);
  M5.Display.clearClipRect();
}

static FacePose poseForFace() {
  if (face == FACE_SLEEP || face == FACE_OFFLINE) return FACE_POSE_SLEEPY;
  if (face == FACE_SAD) return FACE_POSE_SAD;
  if (face == FACE_HAPPY) return FACE_POSE_HAPPY;
  if (face == FACE_TALK) return (FacePose)faceAnimPose;
  if (face == FACE_IDLE || face == FACE_LISTEN || face == FACE_THINK || face == FACE_TOOL) {
    return (FacePose)faceAnimPose;
  }
  return FACE_POSE_IDLE;
}

/** theme|bg|bandH — if this changes we must repaint wallpaper (first load / layout). */
static uint16_t faceBandPaintedKey = 0xFFFF;
/** Bottom chip strip (listen/think/zZz) left residue — clear via wallpaper strip. */
static bool faceChipStripPainted = false;

static uint16_t faceLayoutKey(int bandH) {
  return (uint16_t)(((uint16_t)themeKind << 12) | ((uint16_t)bgKind << 8) | (uint16_t)(bandH & 0xFF));
}

static bool faceUsesChipStrip(FaceState s) {
  return s == FACE_SLEEP || s == FACE_OFFLINE || s == FACE_SAD || s == FACE_LISTEN ||
         s == FACE_HAPPY || s == FACE_THINK || s == FACE_TOOL;
}

/**
 * Center band: big face; listen/think keep the face with a status chip.
 * Wallpaper + black card clear only on full/layout refresh. Blink/talk/face
 * flaps overdraw the JPEG so the screen does not black-flash mid-decode.
 */
static void drawCenter(int cx, int cy, bool paintBg) {
  int bandH = M5.Display.height() - L().statusH - L().captionH;
  if (bandH < 1) bandH = kFaceNativeH;

  // Phone portal: WIFI: QR + SoftAP credentials (overrides offline chrome).
  // Do not clear+qrcode on every status/face tick — that blinks the QR.
  if (portalQr.length()) {
    if (!portalBandPainted || paintBg) {
      // AMOLED body type is large, so the QR uses the area under the status bar.
      if (YB_UI_S > 1) bandH = M5.Display.height() - L().statusH;
      M5.Display.fillRect(0, L().statusH, M5.Display.width(), bandH, TFT_BLACK);
      int qrSize = 100 * YB_UI_S;
      const int textBlock = 8 * YB_UI_S + 3 * 14 * YB_UI_S;
      const int qrMax = bandH - textBlock;
      if (qrSize > qrMax) qrSize = qrMax;
      if (qrSize > M5.Display.width() - uiPadX() * 2) qrSize = M5.Display.width() - uiPadX() * 2;
      const int qrX = (M5.Display.width() - qrSize) / 2;
      const int qrY = L().statusH + 4;
      M5.Display.qrcode(portalQr, qrX, qrY, qrSize, /*version=*/5);
      M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
      int ty = qrY + qrSize + 4 * YB_UI_S;
      M5.Display.setTextSize(YB_UI_S);
      M5.Display.setCursor(uiPadX(), ty);
      String line1 = portalApName;
      if ((int)line1.length() > 18) line1 = line1.substring(0, 18);
      M5.Display.print(line1);
      ty += 14 * YB_UI_S;
      M5.Display.setTextColor(M5.Display.color565(94, 234, 212), TFT_BLACK);
      M5.Display.setCursor(uiPadX(), ty);
      String line2 = String(uiText("pw ", "hasło ", "mdp ", "clave ")) + portalApPass;
      if ((int)line2.length() > 18) line2 = line2.substring(0, 18);
      M5.Display.print(line2);
      ty += 14 * YB_UI_S;
      M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
      M5.Display.setCursor(uiPadX(), ty);
      String line3 = portalApIp.length() ? portalApIp : "192.168.4.1";
      M5.Display.print(line3);
      portalBandPainted = true;
    }
    faceBandPaintedKey = 0xFFFF;
    faceChipStripPainted = false;
    return;
  }

  const bool faceArt = wsOk && paired;
  const uint16_t layoutKey = faceLayoutKey(bandH);
  const bool needWallpaper = paintBg || faceBandPaintedKey != layoutKey;
  if (!faceArt) {
    faceBandPaintedKey = 0xFFFF;
    faceChipStripPainted = false;
    M5.Display.fillRect(0, L().statusH, M5.Display.width(), bandH, TFT_BLACK);
  } else if (needWallpaper) {
    drawFaceBandBg(bandH);
    faceBandPaintedKey = layoutKey;
    faceChipStripPainted = false;
  } else if (faceChipStripPainted && !faceUsesChipStrip(face)) {
    // Leaving listen/think/etc. — restore only the chip strip, keep the card.
    const int chipH = 18 * YB_UI_S;
    drawFaceBandBg(bandH, bandH - chipH, chipH);
    faceChipStripPainted = false;
  }

  if (!wsOk) {
    M5.Display.setTextSize(YB_UI_S);
    M5.Display.setTextColor(M5.Display.color565(248, 113, 113), TFT_BLACK);
    const char *title;
    const char *hint;
    if (!wifiOk) {
      title = uiText("No WiFi", "Brak WiFi", "Pas de WiFi", "Sin WiFi");
      hint = uiText("Change Wi-Fi on USB", "Zmień Wi‑Fi na USB", "Wi-Fi via USB", "Cambia Wi-Fi por USB");
    } else if (!netCoreConfigured()) {
      title = uiText("No server", "Brak serwera", "Pas de serveur", "Sin servidor");
      hint = uiText("Set URL on flash page", "Ustaw URL na flash", "URL sur page flash", "URL en página flash");
    } else if (!wasOnline) {
      title = uiText("Connecting…", "Łączenie…", "Connexion…", "Conectando…");
      hint = uiText("Looking for server", "Szukam serwera", "Recherche serveur", "Buscando servidor");
    } else {
      title = uiText("Connection lost", "Brak połączenia", "Connexion perdue", "Sin conexión");
      hint = uiText("Server unreachable", "Serwer niedostępny", "Serveur injoignable", "Servidor no responde");
    }
    if (problemLine.length()) {
      // Prefer explicit net error (ssid fail, etc.).
      M5.Display.setCursor(uiPadX(), cy - 16 * YB_UI_S);
      M5.Display.print(title);
      M5.Display.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
      M5.Display.setCursor(uiPadX(), cy + 4 * YB_UI_S);
      String pl = problemLine;
      const int maxPx = M5.Display.width() - uiPadX() * 2;
      while (pl.length() > 1 && M5.Display.textWidth(pl) > maxPx) pl.remove(pl.length() - 1);
      M5.Display.print(pl);
    } else {
      M5.Display.setCursor(uiPadX(), cy - 16 * YB_UI_S);
      M5.Display.print(title);
      M5.Display.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
      M5.Display.setCursor(uiPadX(), cy + 4 * YB_UI_S);
      M5.Display.print(hint);
    }
    return;
  }

  if (!paired) {
    // Pair code is the job of this screen — large + centered; chrome stays small above/below.
    const int s = YB_UI_S;
    const int padX = uiPadX();
    const uint16_t teal = M5.Display.color565(94, 234, 212);
    if (s > 1) {
      const int width = M5.Display.width();
      const int maxW = width - 2 * padX;
      const int bandBottom = L().statusH + bandH;
      const int detailScale = s - 1;
      const int gap = 4 * s;
      auto centerText = [&](const String &text, int y) {
        M5.Display.setCursor((width - M5.Display.textWidth(text)) / 2, y);
        M5.Display.print(text);
      };

      const String title = uiPairTitle();
      const String path = uiPairPath();
      int titleScale = detailScale;
      M5.Display.setTextSize(titleScale);
      while (titleScale > 1 && (M5.Display.textWidth(title) > maxW || M5.Display.textWidth(path) > maxW)) {
        M5.Display.setTextSize(--titleScale);
      }
      const int titleY = L().statusH + gap;
      const int pathY = titleY + M5.Display.fontHeight() + s;
      // Empty until there is a code to enter (the update check runs first).
      if (pairCodeDisplay.length()) {
        M5.Display.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
        centerText(title, titleY);
        centerText(path, pathY);
      }
      const int codeTop = pathY + M5.Display.fontHeight() + gap;

      M5.Display.setTextSize(detailScale);
      const int idY = bandBottom - M5.Display.fontHeight() - s;
      if (hardwareIdDisplay.length()) {
        M5.Display.setTextColor(M5.Display.color565(160, 169, 174), TFT_BLACK);
        centerText(String("ID ") + hardwareIdDisplay, idY);
      }

      if (pairCodeDisplay.length()) {
        const String firstRow = pairCodeDisplay.substring(0, 5);
        const String secondRow = pairCodeDisplay.substring(5);
        const int rowGap = 3 * s;
        const int slotH = idY - gap - codeTop;
        int codeScale = 2 * s;
        M5.Display.setTextSize(codeScale);
        while (codeScale > 1 &&
               (M5.Display.fontHeight() * 2 + rowGap > slotH ||
                M5.Display.textWidth(firstRow) > maxW || M5.Display.textWidth(secondRow) > maxW)) {
          M5.Display.setTextSize(--codeScale);
        }
        const int rowH = M5.Display.fontHeight();
        const int firstY = codeTop + (slotH - 2 * rowH - rowGap) / 2;
        M5.Display.setTextColor(teal, TFT_BLACK);
        centerText(firstRow, firstY);
        centerText(secondRow, firstY + rowH + rowGap);
      }
      M5.Display.setTextSize(1);
      return;
    }
    M5.Display.setTextSize(s);
    M5.Display.setTextColor(TFT_WHITE, TFT_BLACK);
    M5.Display.setCursor(padX, L().statusH + 6 * s);
    M5.Display.print("YapBuddy");
    M5.Display.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
    if (pairCodeDisplay.length()) {
      auto centerLine = [](const String &text, int y) {
        M5.Display.setCursor((M5.Display.width() - M5.Display.textWidth(text)) / 2, y);
        M5.Display.print(text);
      };
      String path = uiPairPath();
      if (M5.Display.textWidth(path) > M5.Display.width()) path.replace(" > ", ">");
      centerLine(uiPairTitle(), L().statusH + 22 * s);
      centerLine(path, L().statusH + 36 * s);
      M5.Display.setTextColor(teal, TFT_BLACK);
      const String firstRow = pairCodeDisplay.substring(0, 5);
      const String secondRow = pairCodeDisplay.substring(5);
      const int slotTop = L().statusH + 51;
      const int slotBottom = L().statusH + bandH - 19;
      const int rowGap = 4;
      int codeSize = 4;
      M5.Display.setTextSize(codeSize);
      while (codeSize > 1 &&
             (M5.Display.fontHeight() * 2 + rowGap > slotBottom - slotTop ||
              M5.Display.textWidth(firstRow) > M5.Display.width() - 4 ||
              M5.Display.textWidth(secondRow) > M5.Display.width() - 4)) {
        M5.Display.setTextSize(--codeSize);
      }
      const int rowHeight = M5.Display.fontHeight();
      const int codeY = slotTop + (slotBottom - slotTop - 2 * rowHeight - rowGap) / 2;
      M5.Display.setCursor((M5.Display.width() - M5.Display.textWidth(firstRow)) / 2, codeY);
      M5.Display.print(firstRow);
      M5.Display.setCursor((M5.Display.width() - M5.Display.textWidth(secondRow)) / 2,
                           codeY + rowHeight + rowGap);
      M5.Display.print(secondRow);
      M5.Display.setTextSize(1);
    }
    if (hardwareIdDisplay.length()) {
      M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
      M5.Display.setCursor(padX, L().statusH + bandH - 16);
      M5.Display.print(hardwareIdDisplay);
    }
    return;
  }

  // Idle / talk / listen / think / tool / sleep: animal poses; chips for listen/think/sleep.
  drawFaceJpg(poseForFace(), needWallpaper);
  M5.Display.setTextSize(YB_UI_S);

  if (face == FACE_SLEEP || face == FACE_OFFLINE) {
    const char *label = face == FACE_OFFLINE ? uiText("offline", "offline", "hors ligne", "sin conexión") : "zZz";
    int chipY = L().statusH + bandH - 18 * YB_UI_S;
    M5.Display.fillRect(0, chipY, M5.Display.width(), 18 * YB_UI_S, TFT_BLACK);
    M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
    M5.Display.setCursor(cx - M5.Display.textWidth(label) / 2, chipY + 3 * YB_UI_S);
    M5.Display.print(label);
    faceChipStripPainted = true;
  } else if (face == FACE_SAD) {
    const char *label = "…";
    int chipY = L().statusH + bandH - 18 * YB_UI_S;
    M5.Display.fillRect(0, chipY, M5.Display.width(), 18 * YB_UI_S, TFT_BLACK);
    M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
    M5.Display.setCursor(cx - M5.Display.textWidth(label) / 2, chipY + 3 * YB_UI_S);
    M5.Display.print(label);
    faceChipStripPainted = true;
  } else if (face == FACE_LISTEN) {
    drawListenWaveStrip();
    faceChipStripPainted = true;
  } else if (face == FACE_HAPPY) {
    const char *label = "!";
    int chipY = L().statusH + bandH - 18 * YB_UI_S;
    M5.Display.fillRect(0, chipY, M5.Display.width(), 18 * YB_UI_S, TFT_BLACK);
    M5.Display.setTextColor(M5.Display.color565(94, 234, 212), TFT_BLACK);
    M5.Display.setCursor(cx - M5.Display.textWidth(label) / 2, chipY + 3 * YB_UI_S);
    M5.Display.print(label);
    faceChipStripPainted = true;
  } else if (face == FACE_THINK || face == FACE_TOOL) {
    const char *label = face == FACE_TOOL ? "…" : uiText("Thinking...", "Myślę...", "Je réfléchis...", "Pensando...");
    int chipY = L().statusH + bandH - 18 * YB_UI_S;
    M5.Display.fillRect(0, chipY, M5.Display.width(), 18 * YB_UI_S, TFT_BLACK);
    M5.Display.setTextColor(M5.Display.color565(251, 191, 36), TFT_BLACK);
    M5.Display.setCursor(cx - M5.Display.textWidth(label) / 2, chipY + 3 * YB_UI_S);
    M5.Display.print(label);
    faceChipStripPainted = true;
  }
}

void uiTickListenAnim() {
  if (face != FACE_LISTEN || diagOn) return;
  const unsigned long now = millis();
  if (now < listenWaveNextMs) return;
  listenWaveNextMs = now + 220;
  listenWaveFrame ^= 1;
  drawListenWaveStrip();
}

void uiSetHeavyPaintAllowed(bool allowed) { heavyPaintOk = allowed; }

void uiTickFaceAnim() {
  if (diagOn || !heavyPaintOk || portalQr.length()) return;
  // Setup / pair chrome has no face art — blink marks would black-flash the code.
  if (!paired || !wsOk) return;
  const unsigned long now = millis();

  if (face == FACE_TALK) {
    if (now < faceAnimNextMs) return;
    faceAnimNextMs = now + 300;
    // Mouth flap: talk ↔ idle (near-idle talk art — keep tempo calm).
    faceAnimPose = (faceAnimPose == FACE_POSE_TALK) ? FACE_POSE_IDLE : FACE_POSE_TALK;
    mark(D_FACE);
    return;
  }

  if (face != FACE_IDLE && face != FACE_LISTEN && face != FACE_THINK && face != FACE_TOOL) return;

  if (faceAnimPose == FACE_POSE_BLINK) {
    if (now < faceAnimNextMs) return;
    faceAnimPose = FACE_POSE_IDLE;
    faceBlinkAtMs = now + 3600 + (now % 3200);
    faceAnimNextMs = 0;
    mark(D_FACE);
    return;
  }

  if (!faceBlinkAtMs) faceBlinkAtMs = now + 2800;
  if (now < faceBlinkAtMs) return;
  faceAnimPose = FACE_POSE_BLINK;
  faceAnimNextMs = now + 120; // brief closed lids
  faceBlinkAtMs = 0;
  mark(D_FACE);
}

void uiRedraw() {
  if (diagOn) {
    drawDiagScreen();
    dirtyBits = 0;
    dirty = false;
    return;
  }
  int w = M5.Display.width();
  int h = M5.Display.height();
  int cx = w / 2;
  int cy = (L().statusH + 4 + (h - L().captionH)) / 2;
  M5.Display.fillScreen(TFT_BLACK);
  drawCenter(cx, cy, true);
  if (!(portalQr.length() && YB_UI_S > 1)) drawCaptionStrip();
  drawStatusBar();
  dirtyBits = 0;
  dirty = false;
}

void uiTick() {
  if (captionPlaying && captionCount > 0 && millis() >= captionNextAt) {
    captionIdx++;
    if (captionIdx >= captionCount) {
      captionPlaying = false;
      captionLine = "";
    } else {
      captionLine = captionQ[captionIdx];
      captionNextAt = millis() + captionHolds[captionIdx];
    }
    mark(D_CAPTION);
  }

  // Advance HH:MM when the buddy-local minute flips.
  if (timeReady) {
    time_t utc = time(nullptr);
    if (utc > 100000) {
      time_t local = utc + (time_t)timeOffsetMin * 60;
      struct tm t;
      gmtime_r(&local, &t);
      int mins = t.tm_hour * 60 + t.tm_min;
      if (mins != lastClockMin) {
        lastClockMin = mins;
        mark(D_CAPTION); // clock lives in the bottom footer with the version
      }
    }
  }

  if (!dirty || !dirtyBits) return;

  if (diagOn) {
    drawDiagScreen();
    dirtyBits = 0;
    dirty = false;
    return;
  }

  // During TTS: captions/status only — never decode PNG (starves the speaker).
  const uint8_t light = (uint8_t)(D_CAPTION | D_STATUS);
  uint8_t bits = heavyPaintOk ? dirtyBits : (uint8_t)(dirtyBits & light);
  if (!bits) return;

  if (bits == D_CAPTION) {
    if (!(portalQr.length() && YB_UI_S > 1)) drawCaptionStrip();
    dirtyBits &= (uint8_t)~D_CAPTION;
    dirty = dirtyBits != 0;
    return;
  }
  if (bits == D_STATUS) {
    drawStatusBar();
    dirtyBits &= (uint8_t)~D_STATUS;
    dirty = dirtyBits != 0;
    return;
  }
  if (bits == (D_CAPTION | D_STATUS)) {
    if (!(portalQr.length() && YB_UI_S > 1)) drawCaptionStrip();
    drawStatusBar();
    dirtyBits &= (uint8_t)~(D_CAPTION | D_STATUS);
    dirty = dirtyBits != 0;
    return;
  }

  // SoftAP QR or unpaired pair code: status/caption only — never re-enter drawCenter
  // (fillRect + redraw would blink the QR / teal code).
  if ((portalQr.length() || (wsOk && !paired)) && dirtyBits != D_ALL) {
    if ((dirtyBits & D_CAPTION) && !(portalQr.length() && YB_UI_S > 1)) drawCaptionStrip();
    if (dirtyBits & D_STATUS) drawStatusBar();
    dirtyBits = 0;
    dirty = false;
    return;
  }

  // Face change (or full): only re-paint center + whatever else is dirty.
  // Wallpaper only on full refresh — blink/talk flaps just overlay the JPEG card.
  int w = M5.Display.width();
  int h = M5.Display.height();
  int cx = w / 2;
  int cy = (L().statusH + 4 + (h - L().captionH)) / 2;
  const bool paintBg = dirtyBits == D_ALL;
  drawCenter(cx, cy, paintBg);
  if ((dirtyBits & D_CAPTION) && !(portalQr.length() && YB_UI_S > 1)) drawCaptionStrip();
  if (dirtyBits & D_STATUS) drawStatusBar();
  dirtyBits = 0;
  dirty = false;
}
