/**
 * YapBuddy firmware — M5StickS3 (K150)
 * Day-1 MVP: Wi-Fi, pair code, PTT mic → Core → speaker.
 * See docs/FIRMWARE.md
 */
#include "yb_board.h"
// Opus SILK encode uses alloca heavily (panic'd at 24 KiB with Double exception).
SET_LOOP_TASK_STACK_SIZE(48 * 1024);
#include <Preferences.h>
#include <WiFi.h>
#include <driver/rtc_io.h>
#include <esp_bt.h>
#include <esp_mac.h>
#include <esp_sleep.h>
#include <math.h>
#include <string.h>
#include <sys/time.h>
#include <time.h>
#include "audio.h"
#include "battery.h"
#include "battery_trail.h"
#include "thermal.h"
#include "wifi_portal.h"
#include "fw_config.h"
#include "fw_debug.h"
#include "net.h"
#include "ota.h"
#include "stick_id.h"
#include "timing.h"
#include "turn_timing.h"
#include "ui.h"

static Preferences prefs;
static String deviceToken;
static String pairCode;
static unsigned long pairCodeAt = 0;
static String hardwareId;
static bool paired = false;
static bool pttHeld = false;
/** millis() when PTT went down — grace window ignores press bounce. */
static unsigned long pttStartedAt = 0;
/** millis() after mic arm finishes — min-capture clock (arm can eat 100–400 ms). */
static unsigned long pttMicReadyAt = 0;
/** First millis() we saw BtnA up while held; 0 = currently down. */
static unsigned long pttReleaseSince = 0;
/** Button down but PTT not started yet (press confirm). 0 = idle. */
static unsigned long pttArmSince = 0;
/** Ignore new presses until this millis() — stops post-release / TTS barge-in glitches. */
static unsigned long pttCooldownUntil = 0;
static bool awaitingPairConfirm = false;
/** File-scope so pair.success hello does not race a second hello from loop(). */
static bool helloSent = false;
static TurnTiming gTurn;

static String randomPairCode() {
  constexpr char alphabet[] = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  char buf[11] = {};
  for (int row = 0; row < 2; ++row) {
    uint32_t bits = esp_random();
    for (int column = 0; column < 5; ++column) {
      buf[row * 5 + column] = alphabet[bits & 31U];
      bits >>= 5;
    }
  }
  return String(buf);
}

static void reportSetupStep(const char *step) {
  if (!paired || deviceToken.length() < 8 || !netWsOk()) return;
  String msg = String("{\"v\":1,\"type\":\"setup.progress\",\"step\":\"") + step +
               "\",\"hardwareId\":\"" + hardwareId + "\"}";
  (void)netSendText(msg);
}

static void showWifiPortalUi() {
  String ap = wifiPortalApName();
  if (!ap.length()) {
    uiSetPortalQr("", "", "", "");
    uiSetProblem(uiText("Wi‑Fi setup…", "Ustaw Wi‑Fi…", "Réglage Wi‑Fi…", "Configurar Wi‑Fi…"));
    return;
  }
  uiSetPortalQr(wifiPortalWifiQr(), ap, wifiPortalApPass(), wifiPortalApIp());
  uiSetProblem(String(uiText("Join Wi‑Fi: ", "Połącz Wi‑Fi: ", "Wi‑Fi: ", "Únete a Wi‑Fi: ")) + ap);
  uiSetCaption(uiText("scan QR → pick Wi‑Fi", "skan QR → wybierz Wi‑Fi", "scan QR → choisir Wi‑Fi",
                      "escanea QR → elige Wi‑Fi"));
  // Best-effort: only reaches Core if Stick was already paired and online.
  reportSetupStep("portal_opened");
}

/** Unpaired: update first, pair code second. Done once per boot. */
enum class PrePairOta { Idle, Checking, Done };
static PrePairOta prePairOta = PrePairOta::Idle;
static unsigned long prePairOtaAt = 0;
static constexpr unsigned long kPrePairOtaWaitMs = 8000;

static void refreshPairCode() {
  pairCode = netWifiOk() && prePairOta == PrePairOta::Done ? randomPairCode() : "";
  pairCodeAt = millis();
  uiSetPairCode(pairCode);
}

static void advertisePairCode() {
  if (paired || !netWsOk() || pairCode.length() != 10) return;
  String msg = String("{\"v\":1,\"type\":\"pair.offer\",\"code\":\"") + pairCode +
               "\",\"hardwareId\":\"" + hardwareId + "\"}";
  (void)netSendText(msg);
}

static void enterPairingMode(const char *captionEn, const char *captionPl, const char *captionFr,
                             const char *captionEs) {
  paired = false;
  deviceToken = "";
  prefs.putBool("paired", false);
  prefs.remove("token");
  refreshPairCode();
  uiSetPaired(false);
  uiSetHardwareId(hardwareId);
  uiSetCaption(uiText(captionEn, captionPl, captionFr, captionEs));
  uiSetFace(FACE_IDLE);
  advertisePairCode();
}
static unsigned long lastActivity = 0;
static unsigned long lastHb = 0;
static bool displayAsleep = false;
static uint8_t *playBuf = nullptr;
static size_t playLen = 0;
static size_t playCap = 0;
/** Core `audio.stream` — binary frames are raw PCM16, play as they arrive. */
static bool pcmStream = false;
static uint32_t pcmStreamRate = 16000;
static bool pcmStreamStarted = false;
/** Caption pace guess from audio.stream.durationMs; 0 → fall back ~text-less default. */
static uint32_t pcmStreamCaptionEst = 0;

/** Defer OTA out of the WS callback so announce WAV can finish (loop drains / playWav). */
struct PendingFwOffer {
  bool active = false;
  bool sawAudio = false;
  String version;
  size_t size = 0;
  String sha256;
  String url;
  String sig; // Ed25519 over raw SHA-256 digest (base64url)
  unsigned long since = 0;
};
static PendingFwOffer pendingFwOffer;

/** Nothing to install (or no answer) — let the pair code through. */
static void skipPrePairOta() {
  prePairOta = PrePairOta::Done;
  uiSetCaption("");
}

/**
 * Power policy (fun first):
 * - Talking / listening: full CPU, loud-enough speaker, panel readable.
 * - Idle on battery: dim + sleep the panel quickly (backlight is the big draw).
 * - Panel off: keep Wi‑Fi briefly so the next press talks without a reboot.
 * - ~60 s after panel off on battery: WIFI_OFF (panel-off+Wi‑Fi was ~55%/h).
 * - Deep sleep after a short pocket idle (BtnA wake = reboot + Wi‑Fi tax).
 *   Measured ~5%/h deep sleep — don't linger awake.
 */
static constexpr unsigned long kDeepSleepIdleMs = 3UL * 60 * 1000;
/** USB desk: keep the panel up much longer (was 45s / 90s — too twitchy on charge). */
static constexpr unsigned long kFaceSleepUsbMs = 5UL * 60 * 1000;
static constexpr unsigned long kFaceSleepBatMs = 25UL * 1000;
static constexpr unsigned long kDisplayOffUsbMs = 10UL * 60 * 1000;
static constexpr unsigned long kDisplayOffBatMs = 45UL * 1000;
/** After panel off on battery — kill Wi‑Fi before deep sleep. */
static constexpr unsigned long kWifiOffAfterPanelMs = 60UL * 1000;
static constexpr unsigned long kHbAwakeMs = 30UL * 1000;
static constexpr unsigned long kHbAsleepMs = 120UL * 1000;
static constexpr uint8_t kBrightUsb = 128;
static constexpr uint8_t kBrightBat = 48;
static constexpr gpio_num_t kBtnAPin = (gpio_num_t)YB_BTN_A_GPIO;  // Stick BtnA / AMOLED KEY3

/** USB power: no deep sleep or radio power save, only the screen goes off. */
static bool onUsbPower() { return M5.Power.getVBUSVoltage() > 4000; }
/** True after staged WIFI_OFF; wakeDisplay re-joins before talk. */
static bool wifiKilledForSleep = false;

static void applyBrightness() {
  uint8_t b = onUsbPower() ? kBrightUsb : kBrightBat;
  // Soft thermal: cut backlight heat (and draw) while still readable.
  if (thermalLevel() != ThermalLevel::Ok) b = (uint8_t)max(20, (int)b / 2);
  M5.Display.setBrightness(b);
}

/** Battery-only savings while the screen is off; reverted on wake. */
static void lowPower(bool on) {
  WiFi.setSleep(on);              // modem sleep: replies arrive up to ~0.3 s later
  setCpuFrequencyMhz(on ? 80 : 240); // 80 MHz is the Wi-Fi minimum
}
static bool lowPowerOn = false;

static unsigned long screenOnMs = 0;   // screen-on time before the current stretch
static unsigned long screenOnSince = 0; // start of the current screen-on stretch

/** Record one battery trail row (support dump via USB `YBBAT`). */
static void sampleBatteryTrail() {
  const bool charging = M5.Power.isCharging() == m5::Power_Class::is_charging;
  batteryTrail().push(millis() / 1000, M5.Power.getBatteryVoltage(), stickBatteryPct(), charging,
                      thermalTempC());
}

/** Heartbeat with battery readings; Core stores them to measure drain. */
static void sendHeartbeat(const char *event) {
  lastHb = millis();
  sampleBatteryTrail();
  unsigned long onMs = screenOnMs + (displayAsleep ? 0 : millis() - screenOnSince);
  const int batPct = stickBatteryPct();
  String hb = String("{\"v\":1,\"type\":\"client.heartbeat\"");
  // Omit unknown so Core does not store 0% and defer OTA on a USB-only board.
  if (batPct >= 0) hb += ",\"batteryPct\":" + String(batPct);
  hb += ",\"rssi\":" + String(WiFi.RSSI());
  if (batPct >= 0) hb += ",\"batteryMv\":" + String(max(0, (int)M5.Power.getBatteryVoltage()));
  hb += String(",\"usb\":") + (onUsbPower() ? "true" : "false") +
              ",\"charging\":" + (M5.Power.isCharging() == m5::Power_Class::is_charging ? "true" : "false") +
              ",\"uptimeS\":" + millis() / 1000 + ",\"screenOnS\":" + onMs / 1000 +
              ",\"event\":\"" + event + "\"";
  float tc = thermalTempC();
  if (!isnan(tc)) {
    hb += ",\"tempC\":";
    hb += String(tc, 1);
  }
  hb += "}";
  netSendText(hb);
}

/** Blank the panel but keep Wi‑Fi + WS — wake is instant (no deep-sleep reboot). */
static void sleepDisplay() {
  if (displayAsleep) return;
  screenOnMs += millis() - screenOnSince;
  M5.Display.sleep();
  displayAsleep = true;
  uiSetFace(FACE_SLEEP);
  audioPowerDown();
  lowPowerOn = !onUsbPower();
  if (lowPowerOn) lowPower(true);
}

static void deepSleepUntilButton() {
  sendHeartbeat("sleep");
  for (int i = 0; i < 20; i++) { netLoop(); delay(10); } // let the frame leave
  LOG("[power] deep sleep, front button wakes\n");
  Serial.flush();
  audioPowerDown();
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  M5.Display.sleep();
  M5.Display.waitDisplay();
  rtc_gpio_pullup_en(kBtnAPin);
  rtc_gpio_pulldown_dis(kBtnAPin);
  esp_sleep_enable_ext0_wakeup(kBtnAPin, 0);
  esp_deep_sleep_start();
}

static void wakeDisplay() {
  if (!displayAsleep) return;
  if (lowPowerOn) lowPower(false);
  lowPowerOn = false;
  M5.Display.wakeup();
  applyBrightness();
  displayAsleep = false;
  screenOnSince = millis();
  lastActivity = millis();
  if (wifiKilledForSleep) {
    wifiKilledForSleep = false;
    netConnectWifi();
    if (netWifiOk()) netReconnectWs();
  }
  uiSetFace(FACE_IDLE);
  uiRedraw();
}

/**
 * BMI270: pick-up wakes the panel; shake → Core speaks; face-down → deep sleep.
 * StickS3: Z is roughly out of the screen — face-down ≈ az ≤ -0.75 g.
 */
static float imuMagEma = 1.0f;
static unsigned long imuCoolUntil = 0;
static unsigned long shakeCoolUntil = 0;
static unsigned long faceDownSince = 0;
static unsigned long shakeWindowStart = 0;
static int shakeSpikes = 0;
static bool imuOk = false;

static constexpr float kPickupDelta = 0.40f;
static constexpr float kShakeDelta = 1.15f;
static constexpr unsigned long kShakeWindowMs = 600;
static constexpr int kShakeNeedSpikes = 3;
static constexpr unsigned long kShakeCoolMs = 25UL * 1000;
static constexpr unsigned long kFaceDownMs = 3000;
static constexpr float kFaceDownAz = -0.75f;

static void imuPoll() {
  if (!imuOk) return;
  if (!(M5.Imu.update() & m5::IMU_Class::sensor_mask_accel)) return;
  float ax, ay, az;
  if (!M5.Imu.getAccel(&ax, &ay, &az)) return;
  float mag = sqrtf(ax * ax + ay * ay + az * az);
  float delta = fabsf(mag - imuMagEma);
  imuMagEma = 0.85f * imuMagEma + 0.15f * mag;
  unsigned long now = millis();

  // Face-down on battery → deep sleep (ignore while talking / PTT / USB / diag / OTA).
  const bool bat = !onUsbPower();
  const bool faceDown = az <= kFaceDownAz && fabsf(ax) < 0.45f && fabsf(ay) < 0.45f;
  if (bat && faceDown && !pttHeld && !audioPlaying() && !audioCapturing() && !otaBusy() &&
      !uiDiag() && uiFace() != FACE_TALK && uiFace() != FACE_THINK && uiFace() != FACE_TOOL &&
      uiFace() != FACE_LISTEN) {
    if (!faceDownSince) faceDownSince = now;
    else if (now - faceDownSince >= kFaceDownMs) {
      faceDownSince = 0;
      deepSleepUntilButton();
    }
  } else {
    faceDownSince = 0;
  }

  if (displayAsleep) {
    // ~0.4 g step catches a lift; cooldown avoids chatter while settling in hand.
    if (now > imuCoolUntil && delta > kPickupDelta) {
      imuCoolUntil = now + 800;
      wakeDisplay();
      // Fall through so a hard shake that also wakes can still speak.
    } else {
      return;
    }
  }

  // Panel still on but showing zZz — pick-up should look awake (was ignored before).
  if (uiFace() == FACE_SLEEP && now > imuCoolUntil && delta > kPickupDelta) {
    imuCoolUntil = now + 800;
    lastActivity = now;
    uiSetFace(FACE_IDLE);
  }

  // Shake while awake: several hard spikes → client.motion (Core speaks).
  // Skip when warm/hot — less TTS heat + battery.
  if (delta > kShakeDelta && now > shakeCoolUntil && thermalLevel() == ThermalLevel::Ok) {
    if (!shakeWindowStart || now - shakeWindowStart > kShakeWindowMs) {
      shakeWindowStart = now;
      shakeSpikes = 0;
    }
    shakeSpikes++;
    if (shakeSpikes >= kShakeNeedSpikes) {
      shakeCoolUntil = now + kShakeCoolMs;
      shakeSpikes = 0;
      shakeWindowStart = 0;
      lastActivity = now;
      if (paired && netWsOk() && !otaBusy() && !pttHeld && !uiDiag() && !wifiPortalActive()) {
        netSendText("{\"v\":1,\"type\":\"client.motion\",\"kind\":\"shake\"}");
        DBG("[imu] shake → client.motion\n");
      } else if (!paired || !netWsOk()) {
        // Visible feedback when the gesture fired but Core isn't reachable.
        uiSetCaption(uiText("offline, can't shake-talk", "offline, brak shake", "hors ligne, pas de shake",
                            "sin conexión, sin agitar"));
        uiRedraw();
        DBG("[imu] shake skipped (offline/unpaired)\n");
      } else {
        DBG("[imu] shake skipped (busy/portal/ota/ptt)\n");
      }
    }
  } else if (delta > kShakeDelta && now > shakeCoolUntil && thermalLevel() != ThermalLevel::Ok) {
    // One-shot hint — don't spam every spike while warm.
    static unsigned long warmHintUntil = 0;
    if (now > warmHintUntil) {
      warmHintUntil = now + 8000;
      uiSetCaption(uiText("too warm for shake", "za ciepło na shake", "trop chaud pour shake",
                          "muy caliente para agitar"));
      uiRedraw();
      DBG("[imu] shake skipped (thermal)\n");
    }
  }
}

static String jsonField(const String &msg, const char *key) {
  // String values: "key":"value"
  String needleQ = String("\"") + key + "\":\"";
  int i = msg.indexOf(needleQ);
  if (i >= 0) {
    i += needleQ.length();
    int j = msg.indexOf('\"', i);
    if (j >= 0) return msg.substring(i, j);
  }
  // Numeric values: "key":123 (caption index/total)
  String needle = String("\"") + key + "\":";
  i = msg.indexOf(needle);
  if (i < 0) return "";
  i += needle.length();
  while (i < (int)msg.length() && (msg[i] == ' ' || msg[i] == '\t')) i++;
  int j = i;
  while (j < (int)msg.length() && ((msg[j] >= '0' && msg[j] <= '9') || msg[j] == '-')) j++;
  if (j == i) return "";
  return msg.substring(i, j);
}

static void sendHello() {
  if (!paired || !deviceToken.length()) return;
  String hello =
      String("{\"v\":1,\"type\":\"session.hello\",\"kind\":\"stick\",") +
      "\"protocolVersion\":1,\"locale\":\"en\",\"firmwareVersion\":\"" + AIBUDDY_FW_VERSION +
      "\",\"hardwareId\":\"" + hardwareId + "\",\"deviceModel\":\"" + AIBUDDY_DEVICE_MODEL +
      "\",\"authToken\":\"" + deviceToken + "\"";
#if !UPLINK_PCM
  hello +=
      ",\"audioUplink\":{\"formats\":[\"opus\",\"pcm_s16le\"],\"sampleRate\":16000,\"frameDurationMs\":60}";
#endif
  hello += "}";
  netSendText(hello);
}

static void onText(const String &msg) {
  DBG("[ws] %s\n", msg.substring(0, 120).c_str());

  // Web claimed our code (pair.claimed) or legacy pair.challenge — UI nudge only.
  // Pairing completes on the next front-button pair.start (Core one-shot).
  if (msg.indexOf("\"pair.claimed\"") >= 0 || msg.indexOf("\"pair.challenge\"") >= 0) {
    awaitingPairConfirm = true;
#if defined(YB_BOARD_AMOLED_216)
    uiSetCaption(uiText("press top-right key", "naciśnij prawy górny klawisz", "appuie sur la touche haut-droite",
                        "pulsa la tecla superior derecha"));
#else
    uiSetCaption(uiText("press front button", "naciśnij przedni przycisk", "appuie sur le bouton",
                        "pulsa el botón frontal"));
#endif
    uiSetProblem(uiText("Press to pair", "Naciśnij aby sparować", "Appuie pour appairer", "Pulsa para vincular"));
    return;
  }

  if (msg.indexOf("\"pair.success\"") >= 0) {
    String tok = jsonField(msg, "deviceToken");
    if (tok.length()) {
      deviceToken = tok;
      prefs.putString("token", deviceToken);
      prefs.putBool("paired", true);
      paired = true;
      awaitingPairConfirm = false;
      uiSetPaired(true);
      uiSetProblem("");
      uiSetCaption(uiText("paired", "sparowano", "appairé", "vinculado"));
      uiSetFace(FACE_IDLE);
      sendHello();
      helloSent = true;
      reportSetupStep("paired");
    }
    return;
  }

  if (msg.indexOf("\"session.welcome\"") >= 0) {
    reportSetupStep("wifi_ok");
    String animal = jsonField(msg, "animal");
    String gender = jsonField(msg, "gender");
    if (animal.length() || gender.length())
      uiSetCharacter(animal, gender, jsonField(msg, "speakingLanguage"));
    uiApplyTheme(jsonField(msg, "uiTheme"), jsonField(msg, "uiBg"));
#if !UPLINK_PCM
    // Prefer Core's selected codec; fall back to PCM if welcome omits Opus.
    bool opus =
        msg.indexOf("\"audioUplink\":\"opus\"") >= 0 || msg.indexOf("\"audioUplink\": \"opus\"") >= 0;
    audioSetUplinkOpus(opus);
    DBG("[audio] uplink=%s\n", opus ? "opus" : "pcm");
#else
    audioSetUplinkOpus(false);
#endif
    uiSetCaption(""); // idle hint, localized by ui
    uiSetFace(FACE_IDLE);
    // Always full paint — theme/character no-ops leave a wrong first-load band.
    uiRedraw();
    lastActivity = millis();
    return;
  }

  if (msg.indexOf("\"firmware.offer\"") >= 0) {
    if (msg.indexOf("\"available\":false") >= 0 || msg.indexOf("\"available\": false") >= 0) {
      if (!paired && prePairOta == PrePairOta::Checking) skipPrePairOta();
      return;
    }
    String version = jsonField(msg, "version");
    String sizeS = jsonField(msg, "size");
    String sha256 = jsonField(msg, "sha256");
    String url = jsonField(msg, "url");
    String sig = jsonField(msg, "sig");
    size_t size = (size_t)sizeS.toInt();
    if (!size || !url.length()) return;
    // Do not block the WS callback (that used to cut off "I'm updating" WAV / PCM).
    // loop() starts the download after announce audio goes idle.
    pendingFwOffer.active = true;
    pendingFwOffer.sawAudio = audioPlaying() || pcmStream || playLen > 0;
    pendingFwOffer.version = version;
    pendingFwOffer.size = size;
    pendingFwOffer.sha256 = sha256;
    pendingFwOffer.url = url;
    pendingFwOffer.sig = sig;
    pendingFwOffer.since = millis();
    lastActivity = millis();
    DBG("[ota] offer queued %s (wait for audio idle)\n", version.c_str());
    return;
  }

  if (msg.indexOf("\"persona.updated\"") >= 0) {
    String animal = jsonField(msg, "animal");
    String gender = jsonField(msg, "gender");
    if (animal.length() || gender.length())
      uiSetCharacter(animal, gender, jsonField(msg, "speakingLanguage"));
    uiApplyTheme(jsonField(msg, "uiTheme"), jsonField(msg, "uiBg"));
    uiRedraw();
    lastActivity = millis();
    return;
  }

  // Wall clock in buddy quietHours.tz (Core-computed offset; not server local time).
  if (msg.indexOf("\"time.sync\"") >= 0) {
    String secS = jsonField(msg, "unixSec");
    String offS = jsonField(msg, "offsetMin");
    if (secS.length()) {
      long sec = atol(secS.c_str());
      if (sec > 100000) {
        struct timeval tv;
        tv.tv_sec = (time_t)sec;
        tv.tv_usec = 0;
        settimeofday(&tv, nullptr);
      }
    }
    if (offS.length()) uiSetTimeOffset(atoi(offS.c_str()));
    lastActivity = millis();
    return;
  }

  if (msg.indexOf("\"face.state\"") >= 0) {
    // Ignore stale "listening" after PTT release (THINK already shown locally).
    if (msg.indexOf("listening") >= 0) {
      if (pttHeld) uiSetFace(FACE_LISTEN);
    } else if (msg.indexOf("thinking") >= 0) {
      uiClearCaptions();
      // Grab speaker DMA before PNG face paint / TTS — PNG decode fragments
      // MALLOC_CAP_DMA and Speaker.begin then fails (captions-only bug).
      audioPrepareSpeaker();
      uiSetFace(FACE_THINK);
    } else if (msg.indexOf("tool") >= 0) {
      uiClearCaptions();
      audioPrepareSpeaker();
      uiSetFace(FACE_TOOL);
    } else if (msg.indexOf("talking") >= 0) {
      audioPrepareSpeaker();
      uiSetFace(FACE_TALK);
    } else if (msg.indexOf("sleeping") >= 0) {
      uiClearCaptions();
      uiSetFace(FACE_SLEEP);
    } else if (msg.indexOf("offline") >= 0) {
      uiClearCaptions();
      uiSetFace(FACE_OFFLINE);
    } else if (msg.indexOf("happy") >= 0) {
      uiSetFace(FACE_HAPPY);
    } else if (msg.indexOf("sad") >= 0) {
      uiClearCaptions();
      uiSetFace(FACE_SAD);
    } else if (!audioPlaying()) { // Core sends idle right after the audio; playback end handles it
      uiClearCaptions();
      uiSetFace(FACE_IDLE);
    }
    return;
  }

  if (msg.indexOf("\"transcript.final\"") >= 0 || msg.indexOf("\"transcript.partial\"") >= 0) {
    turnTimingMarkTranscript(gTurn, millis());
    return;
  }

  if (msg.indexOf("\"caption.line\"") >= 0) {
    String text = jsonField(msg, "text");
    String idxS = jsonField(msg, "index");
    String totS = jsonField(msg, "total");
    int idx = idxS.length() ? idxS.toInt() : 0;
    int tot = totS.length() ? totS.toInt() : 0;
    // First caption often arrives before/with TTS — use as transcript proxy when no transcript.*.
    turnTimingMarkTranscript(gTurn, millis());
    // Queue for playback-synced pacing (Core sends all lines up front for Stick).
    uiQueueCaption(text, idx, tot);
    lastActivity = millis();
    return;
  }

  if (msg.indexOf("\"audio.stream\"") >= 0 && msg.indexOf("\"audio.stream.end\"") < 0) {
    // Following binary frames are PCM16 LE mono until audio.stream.end.
    pcmStream = true;
    pcmStreamStarted = false;
    playLen = 0; // abandon any partial WAV
    audioStopPlay(); // drop leftover queue so a new reply doesn't append onto old PCM
    audioPrepareSpeaker(); // ensure DMA held across stream restart
    String rateS = jsonField(msg, "sampleRate");
    pcmStreamRate = rateS.length() ? (uint32_t)rateS.toInt() : 16000;
    if (!pcmStreamRate) pcmStreamRate = 16000;
    // Optional Core estimate (text-based); real duration arrives on stream.end.
    String durS = jsonField(msg, "durationMs");
    pcmStreamCaptionEst = durS.length() ? (uint32_t)durS.toInt() : 0;
    if (pcmStreamCaptionEst && pcmStreamCaptionEst < 800u) pcmStreamCaptionEst = 800u;
    lastActivity = millis();
    return;
  }

  if (msg.indexOf("\"audio.stream.end\"") >= 0) {
    pcmStream = false;
    pcmStreamStarted = false;
    String durS = jsonField(msg, "durationMs");
    if (durS.length()) {
      uint32_t realMs = (uint32_t)durS.toInt();
      if (realMs > 0) {
        DBG("[caption] resync durationMs=%u\n", (unsigned)realMs);
        uiResyncCaptionPlayback(realMs);
      }
    }
    lastActivity = millis();
    return;
  }

  if (msg.indexOf("\"client.revoke\"") >= 0) {
    enterPairingMode("unlinked, pair again", "odłączono, sparuj", "dissocié, réappaire",
                     "desvinculado, vincula");
    return;
  }

  // Match type=error only — a bare "error" substring false-positives on other payloads.
  if (msg.indexOf("\"type\":\"error\"") >= 0) {
    // Abort mid-stream TTS so the next binary isn't treated as raw PCM.
    pcmStream = false;
    pcmStreamStarted = false;
    audioStopPlay();
    String code = jsonField(msg, "code");
    if (!code.length()) code = "error";
    if (code == "auth_invalid" || code == "auth_required") {
      // Revoked while offline — drop stale token and show pair code.
      enterPairingMode("unlinked, pair again", "odłączono, sparuj", "dissocié, réappaire",
                       "desvinculado, vincula");
    } else if (!paired &&
               (code == "pair_invalid" || code == "pair_none" || code == "pair_conflict")) {
      // New code — user must re-enter it on Devices (old claim was consumed/invalid).
      refreshPairCode();
      uiSetCaption(uiText("new code, enter again", "nowy kod, wpisz go", "nouveau code, ressaisis",
                          "código nuevo, ponlo"));
      advertisePairCode();
    } else {
      const char *text = nullptr;
      if (code == "turn_failed")
        text = uiText("something went wrong", "coś poszło nie tak", "un problème est survenu", "algo salió mal");
      else if (code == "quota_daily")
        text = uiText("daily limit reached", "limit na dziś wyczerpany", "limite du jour atteinte",
                      "límite diario alcanzado");
      else if (code == "quota_exhausted")
        text = uiText("no turns left", "brak rozmów", "plus de tours", "sin turnos");
      else if (code == "billing_required")
        text = uiText("subscription needed", "wymagana subskrypcja", "abonnement requis", "requiere suscripción");
      // Each step lives on the web Account page (nav label: Account/Konto/Compte/Cuenta).
      else if (code == "age_required")
        text = uiText("Account: confirm age", "Konto: potwierdź wiek", "Compte : confirme l'âge", "Cuenta: confirma edad");
      else if (code == "legal_required")
        text = uiText("Account: accept terms", "Konto: zaakceptuj regulamin", "Compte : accepte les conditions",
                      "Cuenta: acepta términos");
      else if (code == "cloud_ai_required")
        text = uiText("Account: allow cloud AI", "Konto: zgoda na AI", "Compte : autorise l'IA cloud",
                      "Cuenta: permite IA en la nube");
      else if (code == "pair_unclaimed")
        text = uiText("enter the code first", "najpierw wpisz kod", "saisis d'abord le code", "primero pon el código");
      else if (code == "pair_rate_limited")
        text = uiText("too many tries, wait", "za dużo prób, czekaj", "trop d'essais, attends",
                      "demasiados intentos, espera");
      else if (code == "bad_message")
        text = uiText("try again", "spróbuj ponownie", "réessaie", "inténtalo de nuevo");
      String message = jsonField(msg, "message");
      // no_speech and unknown codes carry their own text in message.
      uiSetCaption(text ? String(text) : (message.length() ? message : code));
      uiSetFace(FACE_IDLE);
    }
  }
}

static void ensurePlayBuf(size_t need) {
  if (need <= playCap) return;
  size_t cap = playCap ? playCap : kPlayBufPrefetch;
  while (cap < need) cap = cap + (cap >> 1) + 4096;
  uint8_t *nbuf = (uint8_t *)realloc(playBuf, cap);
  if (!nbuf) return;
  playBuf = nbuf;
  playCap = cap;
}

static void onBin(const uint8_t *data, size_t len) {
  if (!data || !len || pttHeld || otaBusy()) return; // no playback over PTT or OTA

  // Streaming TTS: play PCM as frames arrive (TTFA = first chunk, not full synth).
  if (pcmStream) {
    // Nudge/filler WAVs can arrive if stream.end was dropped — don't treat RIFF as PCM.
    if (len >= 4 && memcmp(data, "RIFF", 4) == 0) {
      DBG("[audio] RIFF during pcmStream — recover to WAV\n");
      pcmStream = false;
      pcmStreamStarted = false;
      audioStopPlay();
      // fall through to WAV accumulate below
    } else {
      if (!pcmStreamStarted) {
        pcmStreamStarted = true;
        turnTimingMarkFirstAudio(gTurn, millis());
        uiSetFace(FACE_TALK);
        // Estimate until audio.stream.end resyncs with real WAV duration.
        uint32_t paceMs = pcmStreamCaptionEst > 0 ? pcmStreamCaptionEst : 5000;
        uiStartCaptionPlayback(paceMs);
        DBG("[audio] pcm stream start rate=%u first=%u B captionEst=%u\n",
            (unsigned)pcmStreamRate, (unsigned)len, (unsigned)paceMs);
      }
      audioFeedPcm(data, len, pcmStreamRate);
      lastActivity = millis();
      return;
    }
  }

  // Accumulate WAV reply (Core sends one or more binary frames) — fillers / fallback.
  if (!playLen) {
    if (len < 4 || memcmp(data, "RIFF", 4) != 0) return; // tail of a dropped reply
    audioReleasePlayBuffer(); // previous reply / filler may still be reading playBuf
  }
  ensurePlayBuf(playLen + len);
  if (playLen + len > playCap) return; // OOM, drop
  memcpy(playBuf + playLen, data, len);
  playLen += len;

    if (playLen >= 44 && playBuf[0] == 'R') {
    uint32_t dataBytes = (uint32_t)playBuf[40] | ((uint32_t)playBuf[41] << 8) |
                         ((uint32_t)playBuf[42] << 16) | ((uint32_t)playBuf[43] << 24);
    if (playLen >= 44 + dataBytes) {
      turnTimingMarkFirstAudio(gTurn, millis());
      uiSetFace(FACE_TALK);
      uint32_t durMs = (dataBytes * 1000u) / (16000u * 2u);
      DBG("[audio] reply wav=%u B dur≈%u ms\n", (unsigned)playLen, (unsigned)durMs);
      uiStartCaptionPlayback(durMs > 0 ? durMs : 800);
      audioPlayWav(playBuf, playLen);
      playLen = 0;
    }
  }
}

/** StickS3 never uses BLE — release controller memory (ESP32-S3 is BLE-only). */
static void disableUnusedRadios() {
  // Before any BT init: frees ~tens of KB. Harmless if already released.
  (void)esp_bt_controller_mem_release(ESP_BT_MODE_BLE);
}

void setup() {
  Serial.begin(115200);
  // ESP Web Tools probes Improv ~1s after USB open. Display and audio init
  // run longer than that, so answer serial while the rest of setup runs.
  netImprovBeginEarly();
  auto cfg = M5.config();
  cfg.internal_mic = true;
  cfg.internal_spk = true;
  cfg.internal_imu = true;
  M5.begin(cfg);
  netProvisionLoop();
  delay(200);
  netProvisionLoop();
  disableUnusedRadios();
  imuOk = M5.Imu.isEnabled();
  // One boot line always (serial monitor attach); verbose PTT only via DBG on USB.
  LOG("[boot] YapBuddy %s imu=%s usb_dbg=%s vbus=%dmV wake=%d\n", AIBUDDY_FW_VERSION,
                imuOk ? "ok" : "no", debugUsb() ? "on" : "off", (int)M5.Power.getVBUSVoltage(),
                (int)esp_sleep_get_wakeup_cause());
  LOG("[boot] bat=%dmV pct=%d\n", (int)M5.Power.getBatteryVoltage(), stickBatteryPct());

  prefs.begin("yapbuddy", false);
  paired = prefs.getBool("paired", false);
  deviceToken = prefs.getString("token", "");
  hardwareId = stickHardwareId();

  audioBegin();
  netProvisionLoop();
  uiBegin();
  netProvisionLoop();
  applyBrightness();
  netProvisionLoop();
  if (!paired) refreshPairCode();
  uiSetHardwareId(hardwareId);
  uiSetPaired(paired);
  lastActivity = millis();
  screenOnSince = millis();
  uiRedraw();
  // Deep-sleep wake: BtnA was RTC — return it to the normal button reader.
  if (esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_EXT0) {
    rtc_gpio_deinit(kBtnAPin);
  }

  // Browser YBLANG arrives after portal chrome was drawn; rebuild join hint in the new language.
  uiOnLanguageChanged([]() {
    if (wifiPortalActive()) showWifiPortalUi();
  });
  netOnStatus([](bool wifiOk, bool wsOk, const char *caption) {
    uiSetLink(wifiOk, wsOk);
    // UTC via NTP; local display still uses Core offsetMin (buddy timezone).
    if (wifiOk) configTime(0, 0, "pool.ntp.org", "time.cloudflare.com");
    if (!caption) {
      if (wifiOk) uiSetProblem(""); // radio back; WS may still be connecting
      return;
    }
    // Sticky center/caption problem text so setup failures are obvious.
    if (!strcmp(caption, "setup wifi")) {
      // Portal already up (e.g. YBWIFI clear while QR shows): keep its join hint, not "hold side".
      if (wifiPortalActive()) showWifiPortalUi();
      else
#if defined(YB_BOARD_AMOLED_216)
        uiSetProblem(uiText("Hold BOOT → Wi‑Fi AP", "Przytrzymaj BOOT → AP Wi‑Fi", "Maintiens BOOT → AP Wi‑Fi",
                            "Mantén BOOT → AP Wi‑Fi"));
#else
        uiSetProblem(uiText("Hold side → Wi‑Fi AP", "Przytrzymaj bok → AP Wi‑Fi", "Maintiens côté → AP Wi‑Fi",
                            "Mantén lateral → AP Wi‑Fi"));
#endif
    } else if (!strcmp(caption, "send Core URL")) {
      uiSetProblem(uiText("Send server URL (step 3)", "Wyślij URL serwera (3)", "Envoie l'URL serveur (3)",
                          "Envía URL del servidor (3)"));
    } else if (!strcmp(caption, "wifi ok")) {
      uiSetProblem(uiText("WiFi OK, send server", "WiFi OK, wyślij serwer", "WiFi OK, envoie serveur",
                          "WiFi OK, envía servidor"));
    } else if (!strcmp(caption, "core ok")) {
      uiSetProblem("");
      uiSetCaption(paired ? uiText("hold to talk", "przytrzymaj", "maintiens pour parler", "mantén para hablar")
                          : "");
    } else if (!strcmp(caption, "no wifi") || !strcmp(caption, "wifi fail")) {
      uiSetProblem(uiText("WiFi down, retrying…", "WiFi padło, łączę…", "WiFi down, reconnexion…",
                          "WiFi caído, reintentando…"));
    } else {
      uiSetProblem(caption);
    }
  });
  netBegin(onText, onBin);
  otaOnBoot();
  // Fresh flash / no saved Wi‑Fi: SoftAP + QR immediately (not “hold side” text).
  if (!netWifiConfigured()) {
    wifiPortalStart();
    showWifiPortalUi();
  } else if (!netCoreConfigured()) {
    uiSetProblem(uiText("Send server URL (step 3)", "Wyślij URL serwera (3)", "Envoie l'URL serveur (3)",
                        "Envía URL del servidor (3)"));
  } else if (!netWifiOk()) {
    uiSetProblem(uiText("WiFi down, retrying…", "WiFi padło, łączę…", "WiFi down, reconnexion…",
                        "WiFi caído, reintentando…"));
  }
  uiSetLink(netWifiOk(), netWsOk());
  uiRedraw();
  M5.update();  // AMOLED canvas flush after the first full paint

  if (netWifiOk() && paired) {
    // hello after socket connects — retry in loop briefly
  }
}

void loop() {
  M5.update();
  thermalPoll();
  imuPoll();
  netProvisionLoop();
  wifiPortalLoop();
  // Staged WIFI_OFF: skip retry loop or it would bring the radio back up.
  // Portal owns the radio — don't fight it with STA retries.
  if (!wifiKilledForSleep && !wifiPortalActive()) netLoop();
  audioDrainPcm(); // TTS queue → speaker (kept out of WS onBin so audio isn't dropped)
  otaTick();

  // SoftAP: already opened at boot when no Wi‑Fi saved. If link drops later, wait ~45 s.
  {
    static unsigned long portalOfferMs = 0;
    static bool portalAutoTried = false;
    if (wifiPortalActive() || wifiKilledForSleep || otaBusy()) {
      portalOfferMs = 0;
    } else if (netWifiConfigured() && !netWifiOk()) {
      if (!portalOfferMs) portalOfferMs = millis() ? millis() : 1;
      else if (!portalAutoTried && millis() - portalOfferMs > 45000) {
        portalAutoTried = true;
        wifiPortalStart();
        showWifiPortalUi();
      }
    } else if (!netWifiConfigured() && !wifiPortalActive()) {
      // Boot portal failed or was stopped without saving Wi‑Fi — offer again.
      wifiPortalStart();
      showWifiPortalUi();
    } else {
      portalOfferMs = 0;
      portalAutoTried = false;
    }
  }

  // USB Improv can join Wi‑Fi while the boot QR portal is still up. The portal
  // owns the radio, so Core stays offline and the QR stays on screen until it stops.
  // Leave the portal alone while the phone is finishing its own join.
  if (wifiPortalActive() && netWifiOk() && !wifiPortalJoinBusy()) {
    wifiPortalStop();
  }

  // Advertise pair code so Devices claim can nudge this Stick.
  {
    static bool wasWs = false;
    static unsigned long lastOfferMs = 0;
    const bool ws = netWsOk();
    if (!paired && ws && prePairOta != PrePairOta::Done) {
      if (prePairOta == PrePairOta::Idle) {
        prePairOta = PrePairOta::Checking;
        prePairOtaAt = millis();
        refreshPairCode(); // clears any code until the check is done
        uiSetCaption(uiText("checking for update", "sprawdzam aktualizacje", "recherche de mise à jour",
                            "buscando actualización"));
        otaRequestCheck();
      } else if (!pendingFwOffer.active && millis() - prePairOtaAt > kPrePairOtaWaitMs) {
        skipPrePairOta();
      }
    } else if (!paired && ws) {
      if (!wasWs || !pairCode.length() || millis() - pairCodeAt >= 600000UL) {
        refreshPairCode();
        lastOfferMs = 0;
      }
      if (!wasWs || (lastOfferMs && millis() - lastOfferMs > 30000UL) || !lastOfferMs) {
        advertisePairCode();
        lastOfferMs = millis() ? millis() : 1;
      }
    } else if (!ws) {
      lastOfferMs = 0;
      if (prePairOta == PrePairOta::Checking) prePairOta = PrePairOta::Idle; // ask again
    }
    wasWs = ws;
  }

  // Clear portal QR when SoftAP tears down after a successful join.
  {
    static bool portalWasUp = false;
    bool up = wifiPortalActive();
    if (portalWasUp && !up) {
      uiSetPortalQr("", "", "", "");
      uiSetProblem("");
      // Drop SoftAP “scan QR” caption — next step is pairing (or Core URL).
      if (!paired) {
        uiSetCaption("");
      }
    }
    portalWasUp = up;
  }

  // Thermal UX: character copy on Soft/Hard; °C stays in diag/USB LOG only.
  {
    static ThermalLevel lastShown = ThermalLevel::Ok;
    ThermalLevel lv = thermalLevel();
    if (lv != lastShown) {
      lastShown = lv;
      applyBrightness();
      if (lv == ThermalLevel::Soft) {
        // Still talkable — dim screen / skip shake heat.
        uiSetProblem(uiText("I'm warm, slowing down", "Ciepło mi, zwalniam", "J'ai chaud, je ralentis",
                            "Tengo calor, voy más despacio"));
        uiSetCaption(uiText("dimming screen", "ściemniam ekran", "écran plus sombre", "pantalla más tenue"));
      } else if (lv == ThermalLevel::Hard) {
        // Mic/OTA blocked until cool.
        uiSetProblem(uiText("Too hot, I won't listen", "Za gorąco, nie słucham", "Trop chaud, je n'écoute pas",
                            "Muy caliente, no escucho"));
        uiSetCaption(uiText("cooling…", "stygnę…", "je refroidis…", "enfriando…"));
      } else {
        uiSetProblem("");
        uiSetCaption(uiText("cooled off", "ostygłem", "refroidi", "ya refresqué"));
      }
    }
  }

  // During PTT: mic + WS only — skip full UI paints (face already drawn).
  // Waveform chip flips via uiTickListenAnim (strip only, no JPEG decode).
  if (audioCapturing()) {
    audioCapturePoll();
    audioStreamPending(netSendBin); // upload during the hold, not after release
    uiTickListenAnim();
  } else {
    static unsigned long lastDiagRefresh = 0;
    if (uiDiag() && millis() - lastDiagRefresh > 1000) {
      lastDiagRefresh = millis();
      uiRefreshDiag();
    }
    // Mouth flap OK once faces are PSRAM-cached; still skip decode storms mid-PCM flood.
    if (!pcmStream) uiTickFaceAnim();
    // Face JPEG decode + full AMOLED flush starve the speaker if they run mid-TTS.
    uiSetHeavyPaintAllowed(!(pcmStream || audioPlaying()));
    uiTick();
    audioDrainPcm();

    // OTA after announce: wait for play to finish (or a short grace if none started).
    if (pendingFwOffer.active && !pttHeld && !audioCapturing() && !otaBusy()) {
      if (audioPlaying() || pcmStream || playLen > 0) pendingFwOffer.sawAudio = true;
      const unsigned long waited = millis() - pendingFwOffer.since;
      const bool audioIdle = !audioPlaying() && !pcmStream && playLen == 0;
      // sawAudio → wait until idle; else grace ~2.8s for a late-starting announce.
      if (audioIdle && (pendingFwOffer.sawAudio || waited > 2800) && waited > 400) {
        PendingFwOffer offer = pendingFwOffer;
        pendingFwOffer.active = false;
        pcmStream = false;
        pcmStreamStarted = false;
        playLen = 0;
        uiSetFace(FACE_IDLE);
        if (!otaBatteryOk()) {
          otaRejectBatteryLow(offer.version);
          uiSetCaption(uiText("charge to 25%+", "naładuj do 25%+", "charge ≥25%", "carga a 25%+"));
          uiRedraw();
        } else {
          uiSetCaption(String(uiText("updating ", "aktualizacja ", "mise à jour ", "actualizando ")) +
                       offer.version);
          uiRedraw();
          otaHandleOffer(offer.version, offer.size, offer.sha256, offer.url, netCoreHost(),
                         netCorePort(), offer.sig);
        }
        prePairOta = PrePairOta::Done;
      } else if (waited > 20000) {
        // Hard ceiling — never block OTA forever.
        PendingFwOffer offer = pendingFwOffer;
        pendingFwOffer.active = false;
        DBG("[ota] offer wait timeout → start %s\n", offer.version.c_str());
        uiSetFace(FACE_IDLE);
        if (otaBatteryOk()) {
          uiSetCaption(String(uiText("updating ", "aktualizacja ", "mise à jour ", "actualizando ")) +
                       offer.version);
          uiRedraw();
          otaHandleOffer(offer.version, offer.size, offer.sha256, offer.url, netCoreHost(),
                         netCorePort(), offer.sig);
        } else {
          otaRejectBatteryLow(offer.version);
        }
        prePairOta = PrePairOta::Done;
      }
    }
  }

  // Link / play-end checks ~4 Hz — not every loop.
  static unsigned long lastSlow = 0;
  if (millis() - lastSlow > 250) {
    lastSlow = millis();
    uiSetLink(netWifiOk(), netWsOk());
    if (!displayAsleep && !uiDiag()) uiRefreshStatus(); // battery % / charging '+'

    if (!netWsOk()) {
      // Drop whatever depended on Core: a live hold, a half-received reply, a pending "thinking".
      if (pttHeld) {
        pttHeld = false;
        pttReleaseSince = 0;
        pttArmSince = 0;
        pttMicReadyAt = 0;
        audioStopCapture();
      }
      pttArmSince = 0;
      pcmStream = false;
      pcmStreamStarted = false;
      playLen = 0;
      audioStopPlay();
      if (uiFace() == FACE_LISTEN || uiFace() == FACE_THINK || uiFace() == FACE_TOOL ||
          uiFace() == FACE_TALK)
        uiSetFace(FACE_IDLE);
    }

    // Drop a stuck pcmStream if Core never sent stream.end (nudge WAV / CF blip).
    static unsigned long pcmStreamIdleSince = 0;
    if (pcmStream) {
      if (audioPlaying() || pcmStreamStarted) {
        pcmStreamIdleSince = 0;
      } else if (!pcmStreamIdleSince) {
        pcmStreamIdleSince = millis() ? millis() : 1;
      } else if (millis() - pcmStreamIdleSince > 8000) {
        DBG("[audio] pcmStream watchdog → clear\n");
        pcmStream = false;
        pcmStreamStarted = false;
        pcmStreamIdleSince = 0;
        if (uiFace() == FACE_TALK || uiFace() == FACE_THINK) uiSetFace(FACE_IDLE);
      }
    } else {
      pcmStreamIdleSince = 0;
    }

    // THINK with no reply forever (lost WS frames / hung turn) — return to idle.
    static unsigned long thinkSince = 0;
    if (uiFace() == FACE_THINK && !pttHeld) {
      if (!thinkSince) thinkSince = millis() ? millis() : 1;
      else if (millis() - thinkSince > 20000UL) {
        DBG("[ui] think watchdog → idle\n");
        thinkSince = 0;
        audioStopPlay();
        pcmStream = false;
        pcmStreamStarted = false;
        uiSetFace(FACE_IDLE);
      }
    } else {
      thinkSince = 0;
    }

    static bool wasPlaying = false;
    bool playing = audioPlaying();
    if (!wasPlaying && playing) {
      turnTimingMarkFirstSound(gTurn, millis());
    }
    if (wasPlaying && !playing && !pcmStream) {
      turnTimingMarkEnd(gTurn, millis());
      char line[160];
      if (turnTimingFormat(gTurn, line, sizeof(line))) LOG("%s\n", line);
      if (uiFace() == FACE_TALK) {
        uiClearCaptions();
        uiSetFace(FACE_IDLE);
      }
      // Settle speaker→mic while idle. Not while thinking/tool: the reply is due and arming blocks.
      if (!pttHeld && uiFace() != FACE_THINK && uiFace() != FACE_TOOL && !displayAsleep)
        audioArmMic();
    }
    // Keep playback active through a network gap until Core closes the stream.
    // Switching to the mic during a gap can discard the rest of the utterance.
    wasPlaying = playing || (wasPlaying && pcmStream);
  }

  if (paired && netWsOk() && !helloSent) {
    sendHello();
    helloSent = true;
    static bool firstHb = true; // the first reading after power-on or a deep-sleep wake
    if (firstHb) {
      firstHb = false;
      sendHeartbeat(esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_EXT0 ? "wake" : "boot");
    }
  }
  static unsigned long lastOtaCheckMs = 0;
  if (!netWsOk()) {
    helloSent = false;
    lastOtaCheckMs = 0; // re-check OTA after reconnect
  }
  // After hello: check often in the first hour (desk OTA), then every 6h.
  {
    const unsigned long otaEvery =
        millis() < 60UL * 60 * 1000 ? 2UL * 60 * 1000 : 6UL * 60 * 60 * 1000;
    if (paired && netWsOk() && helloSent &&
        (!lastOtaCheckMs || millis() - lastOtaCheckMs > otaEvery)) {
      lastOtaCheckMs = millis() ? millis() : 1;
      otaRequestCheck();
    }
  }

  // Front button (BtnA) = PTT / pair (or exit diag). Side = mute / new topic / triple = diag.
  // Press is armed on edge, started only after a short confirm — GPIO blips during TTS used to
  // set pttHeld (onBin drops audio) and clear pcmStream, leaving captions with a tiny blip.
  if (M5.BtnA.wasPressed()) {
    wakeDisplay(); // no-op when awake; the same press talks, so no speech is lost
    lastActivity = millis();
    if (uiDiag()) {
      // Device theme test: front button cycles layout/bg; side button exits diag.
      uiCycleTheme();
      uiSetCaption(String("theme ") + uiThemeName());
      uiRefreshDiag();
      pttArmSince = 0;
      return;
    }
    if (!netWsOk()) {
      uiSetLink(netWifiOk(), false);
      pttArmSince = 0;
    } else if (!paired && !pairCode.length()) {
      pttArmSince = 0; // still checking for an update
    } else if (!paired) {
      String start = String("{\"v\":1,\"type\":\"pair.start\",\"code\":\"") + pairCode +
                     "\",\"hardwareId\":\"" + hardwareId +
                     "\",\"deviceModel\":\"" + AIBUDDY_DEVICE_MODEL + "\"}";
      netSendText(start);
      uiSetCaption(uiText("pairing...", "parowanie...", "appairage...", "vinculando..."));
      pttArmSince = 0;
    } else if (otaBusy() || wifiPortalActive()) {
      pttArmSince = 0;
    } else if (thermalLevel() == ThermalLevel::Hard) {
      uiSetProblem(uiText("Too hot, I won't listen", "Za gorąco, nie słucham", "Trop chaud, je n'écoute pas",
                          "Muy caliente, no escucho"));
      uiSetCaption(uiText("cooling…", "stygnę…", "je refroidis…", "enfriando…"));
      pttArmSince = 0;
    } else if (millis() < pttCooldownUntil || pttHeld) {
      // Post-release cooldown or already holding — ignore edge.
    } else {
      pttArmSince = millis() ? millis() : 1;
    }
  }

  if (pttArmSince && !pttHeld) {
    if (!M5.BtnA.isPressed()) {
      pttArmSince = 0;
    } else {
      const bool busyPlay = pcmStream || audioPlaying() || uiFace() == FACE_TALK ||
                            uiFace() == FACE_THINK || uiFace() == FACE_TOOL;
      // Idle talk: 40 ms confirm. Barge-in during TTS/think: 120 ms so speaker I2S noise can't abort.
      const unsigned long needMs = busyPlay ? 120UL : 40UL;
      if (millis() - pttArmSince >= needMs) {
        unsigned long tBtn = millis();
        pttArmSince = 0;
        pttHeld = true;
        pttStartedAt = tBtn ? tBtn : 1;
        pttReleaseSince = 0;
        playLen = 0;
        pcmStream = false;
        pcmStreamStarted = false;
        audioStopPlay();
        uiClearCaptions();
        uiSetFace(FACE_LISTEN);
        uiRedraw();
        tlog("ui_listen", tBtn);
        turnTimingBegin(gTurn, tBtn);
        netSendText("{\"v\":1,\"type\":\"ptt.start\"}");
        tlog("ptt_start_sent", tBtn);
        audioStartCapture();
        // Arm is synchronous and can take 100–400 ms after TTS — start capture clock here.
        pttMicReadyAt = millis() ? millis() : 1;
        tlog("mic_up", tBtn);
        DBG("[ptt] start\n");
      }
    }
  }

  // Release: wasReleased edge, or stable !isPressed (WS sendBIN can miss the edge).
  // A raw !isPressed() used to kill holds at 2–4 Opus frames when GPIO flickered.
  if (paired && pttHeld) {
    const unsigned long now = millis();
    const unsigned long heldMs = now - pttStartedAt;
    const unsigned long captureMs = pttMicReadyAt ? (now - pttMicReadyAt) : heldMs;
    const bool up = !M5.BtnA.isPressed();
    bool endHold = false;
    // Bounce window from button-down only.
    if (heldMs < 250) {
      pttReleaseSince = 0;
    } else if (M5.BtnA.wasReleased()) {
      endHold = true;
    } else if (up) {
      if (!pttReleaseSince) pttReleaseSince = now ? now : 1;
      else if (now - pttReleaseSince >= 80) endHold = true;
    } else {
      pttReleaseSince = 0;
    }
    // After TTS, mic arm eats most of a short hold. Keep capturing until we have
    // ~5 Opus frames worth of audio (or 450 ms of post-arm capture) even if the
    // finger is already up — otherwise Core only sees ptt_too_short and the Stick
    // feels "dead" until reset.
    if (endHold) {
      const size_t samplesNow = audioPcmSamples();
      const size_t kMinTurnSamples = 960 * 5;
      if (captureMs < 450UL && samplesNow < kMinTurnSamples && captureMs < 1200UL) {
        endHold = false;
        pttReleaseSince = 0;
      }
    }
    if (endHold) {
      unsigned long tRel = now;
      pttHeld = false;
      pttReleaseSince = 0;
      pttArmSince = 0;
      pttMicReadyAt = 0;
      pttCooldownUntil = now + 300; // finger still on button / GPIO settle before next arm
      // Stop mic + claim speaker DMA BEFORE Thinking PNG paint. PNG decode
      // fragments MALLOC_CAP_DMA; Speaker.begin after that fails → captions-only.
      audioStopCapture();
      size_t samples = audioPcmSamples();
      // ~5 × 60 ms Opus frames @ 16 kHz. Shorter → Core ptt_too_short; skip THINK flash.
      const size_t kMinTurnSamples = 960 * 5;
      if (samples < kMinTurnSamples) {
        (void)audioFlushStream(netSendBin);
        (void)netSendText("{\"v\":1,\"type\":\"ptt.end\"}");
        uiSetCaption(uiText("hold the button while you talk", "trzymaj przycisk gdy mówisz",
                            "maintiens le bouton en parlant", "mantén el botón mientras hablas"));
        uiSetFace(FACE_IDLE);
        uiRedraw();
        DBG("[ptt] too_short_local samples=%u held=%lu capture=%lu\n", (unsigned)samples,
            (unsigned long)heldMs, (unsigned long)captureMs);
      } else {
        audioPrepareSpeaker();
        uiSetFace(FACE_THINK);
        uiClearCaptions();
        uiRedraw();
        tlog("mic_down", tRel);
        bool audioSent = audioFlushStream(netSendBin);
        tlog("audio_sent", tRel);
        bool endSent = netSendText("{\"v\":1,\"type\":\"ptt.end\"}");
        tlog("ptt_end_sent", tRel);
        if (audioSent && endSent) turnTimingMarkSent(gTurn, millis());
        DBG("[ptt] end samples=%u audio=%d end=%d held=%lu capture=%lu\n", (unsigned)samples,
            audioSent ? 1 : 0, endSent ? 1 : 0, (unsigned long)heldMs, (unsigned long)captureMs);
        if (!audioSent || !endSent) {
          uiSetCaption(uiText("send failed", "błąd wysyłania", "envoi échoué", "error al enviar"));
          uiSetFace(FACE_IDLE);
        }
      }
    }
  }

  // Side (left) button: click = mute; double = power off (deep sleep); triple = diag; hold = new topic.
  static unsigned long btnBWindowStart = 0;
  static int btnBClicks = 0;
  static bool btnBHoldHandled = false;
  if (M5.BtnB.wasPressed()) {
    if (displayAsleep) {
      wakeDisplay();
      return;
    }
    lastActivity = millis();
    if (uiDiag()) {
      uiSetDiag(false);
      uiRedraw();
      btnBClicks = 0;
      return;
    }
    unsigned long now = millis();
    if (!btnBWindowStart || now - btnBWindowStart > 800) {
      btnBWindowStart = now;
      btnBClicks = 0;
    }
    btnBClicks++;
    btnBHoldHandled = false;
    if (btnBClicks >= 3) {
      btnBClicks = 0;
      btnBWindowStart = 0;
      audioStopPlay();
      playLen = 0;
      uiClearCaptions();
      uiSetDiag(true);
      // Opening DIAG also asks Core for a newer image (shows status on this screen).
      if (paired && netWsOk()) otaRequestCheck();
      uiRedraw();
      return;
    }
    // Defer single/double until the window closes (see below).
  }
  if (M5.BtnB.pressedFor(600) && !uiDiag() && !btnBHoldHandled) {
    btnBHoldHandled = true;
    btnBClicks = 0;
    btnBWindowStart = 0;
    if (!netWifiOk() || wifiPortalActive()) {
      // Travel / no Wi‑Fi: hold side button → phone captive portal.
      if (!wifiPortalActive()) wifiPortalStart();
      showWifiPortalUi();
      uiSetFace(FACE_IDLE);
    } else if (paired) {
      uiSetCaption(uiText("new topic", "nowy temat", "nouveau sujet", "nuevo tema"));
      uiSetFace(FACE_IDLE);
    }
  }
  // After the multi-click window: 1 = mute, 2 = power off (deep sleep; front button wakes).
  if (btnBClicks > 0 && btnBClicks < 3 && btnBWindowStart &&
      millis() - btnBWindowStart > 800 && !uiDiag()) {
    int clicks = btnBClicks;
    btnBClicks = 0;
    btnBWindowStart = 0;
    if (clicks == 2) {
      audioStopPlay();
      playLen = 0;
      if (pttHeld) {
        pttHeld = false;
        pttReleaseSince = 0;
        audioStopCapture();
        (void)audioFlushStream(netSendBin);
        netSendText("{\"v\":1,\"type\":\"ptt.end\"}");
      }
      uiSetCaption(uiText("bye", "pa", "bye", "adiós"));
      uiSetFace(FACE_SLEEP);
      uiRedraw();
      delay(250);
      deepSleepUntilButton();
      return;
    }
    if (clicks == 1) {
      audioStopPlay();
      playLen = 0;
      uiSetCaption("");
      if (pttHeld) {
        pttHeld = false;
        pttReleaseSince = 0;
        audioStopCapture();
        (void)audioFlushStream(netSendBin);
        netSendText("{\"v\":1,\"type\":\"ptt.end\"}");
      }
      uiSetFace(FACE_IDLE);
    }
  }

  {
    unsigned long hbEvery = displayAsleep ? kHbAsleepMs : kHbAwakeMs;
    if (paired && netWsOk() && millis() - lastHb > hbEvery) {
      sendHeartbeat("tick");
    } else if (millis() - lastHb > hbEvery) {
      // Offline / unpaired — still fill the support trail (no Core heartbeat).
      lastHb = millis();
      sampleBatteryTrail();
    }
  }

  const bool bat = !onUsbPower();
  const bool warm = thermalLevel() != ThermalLevel::Ok;
  // Warm chip → sleep the panel sooner (less backlight heat).
  const unsigned long faceSleepMs =
      (bat ? kFaceSleepBatMs : kFaceSleepUsbMs) / (warm ? 2 : 1);
  const unsigned long displayOffMs =
      (bat ? kDisplayOffBatMs : kDisplayOffUsbMs) / (warm ? 2 : 1);
  if (millis() - lastActivity > faceSleepMs && uiFace() != FACE_TALK && uiFace() != FACE_TOOL &&
      !pttHeld && !displayAsleep && !wifiPortalActive()) {
    uiSetFace(FACE_SLEEP);
  }
  // Panel off — Wi‑Fi/WS stay up briefly so the next press talks with no reboot.
  if (millis() - lastActivity > displayOffMs && !pttHeld && !displayAsleep && !wifiPortalActive()) {
    sleepDisplay();
  }
  // Battery: ~60 s after panel off, kill Wi‑Fi (keeps deep-sleep path for USB unchanged).
  if (displayAsleep && bat && !wifiKilledForSleep && !wifiPortalActive() &&
      millis() - lastActivity > displayOffMs + kWifiOffAfterPanelMs) {
    LOG("[power] WiFi off (panel asleep)\n");
    WiFi.disconnect(true);
    WiFi.mode(WIFI_OFF);
    wifiKilledForSleep = true;
  }
  if (displayAsleep && millis() - lastActivity > kDeepSleepIdleMs && !audioPlaying() && bat) {
    deepSleepUntilButton();
  }

  // Idle CPU instead of spinning; the capture loop keeps its pace.
  if (!audioCapturing()) delay(displayAsleep ? 20 : 2);
}
