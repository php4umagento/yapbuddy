#pragma once

#include <Arduino.h>
#include <functional>

enum FaceState {
  FACE_IDLE,
  FACE_LISTEN,
  FACE_THINK,
  FACE_TALK,
  FACE_SLEEP,
  FACE_TOOL,    // tool-call wait — think layout, chip "…"
  FACE_OFFLINE, // Core offline — sleep-like, short "offline" text
  FACE_HAPPY,   // job-done / pleased — talk pose + "!" chip
  FACE_SAD      // down mood — sleepy pose + soft chip
};

void uiBegin();
void uiSetFace(FaceState s);
/** Backend-assigned character from session.welcome / persona.updated; labelled under the face. */
void uiSetCharacter(const String &animal, const String &gender, const String &lang);
void uiSetCaption(const String &text);
/**
 * Screen chrome strings (en / pl / fr / es). Captions themselves use the buddy
 * speaking language font (Latin Extended / Devanagari; ja/zh → Latin fallback).
 * `fr` / `es` optional — fall back to English when null/empty.
 * Latin font has no ¿ ¡ (outside 0x20-0x7E, 0xC0-0x17E).
 */
const char *uiText(const char *en, const char *pl, const char *fr = nullptr,
                   const char *es = nullptr);
/**
 * Starting chrome language before Core pairs (USB `YBLANG`, build flag STICK_LANG).
 * Accepts en/en-GB/en-US/en-CA/pl/fr/fr-CA/es/es-MX/hi; stores the Core speaking code
 * in NVS `lang`. Core's speakingLanguage overwrites it on session.welcome.
 * Returns false for unsupported codes.
 */
bool uiSetStartLanguage(const String &lang);
/** Current NVS-backed chrome language code (empty = English default). */
const String &uiLanguage();
/** After YBLANG: refresh portal join hint / captions that were baked in the old language. */
void uiOnLanguageChanged(std::function<void()> handler);
/** Queue a subtitle line; paced when uiStartCaptionPlayback(durationMs) runs. */
void uiQueueCaption(const String &text, int index, int total);
/** Begin pacing queued captions to match spoken WAV duration. */
void uiStartCaptionPlayback(uint32_t durationMs);
/**
 * Streaming TTS: Core sends real durationMs on audio.stream.end (often ~0.3s into play).
 * Redistribute remaining lines so captions don't finish on the old 4s guess.
 */
void uiResyncCaptionPlayback(uint32_t realDurationMs);
void uiClearCaptions();
void uiSetPairCode(const String &code);
/** Short chip id (e.g. A1B2C3) shown while unpaired. */
void uiSetHardwareId(const String &id);
void uiSetPaired(bool paired);
/** wifi + Core WebSocket — status bar shows connection health. */
void uiSetLink(bool wifiOk, bool wsOk);
/** Sticky problem line (center). Empty clears. Shown when offline / setup. */
void uiSetProblem(const String &text);
/**
 * Phone Wi‑Fi portal chrome: WIFI: QR + SoftAP name/pass/IP.
 * Pass empty wifiQr to clear and return to normal center band.
 */
void uiSetPortalQr(const String &wifiQr, const String &apName, const String &apPass, const String &apIp);
void uiTick();
/**
 * Cheap 2-frame listen waveform (~220 ms). Call from the PTT capture loop —
 * paints the chip strip only (no JPEG decode). No-op unless FACE_LISTEN.
 */
void uiTickListenAnim();
/**
 * Idle blink + talk mouth flap. Call from the main loop ~often;
 * no-op when the face is not idle/talk or while capturing.
 * Skip while TTS is live — PNG decode blocks speaker drain.
 */
void uiTickFaceAnim();
/**
 * When false, uiTick only paints captions/status (keeps face dirty for later).
 * Main loop clears this while PCM stream / speaker is active.
 */
void uiSetHeavyPaintAllowed(bool allowed);
void uiRedraw();
FaceState uiFace();
/** Full-screen developer diagnostics (Wi‑Fi / Core / battery). */
void uiSetDiag(bool on);
bool uiDiag();
/** Force a diag repaint (call ~1 Hz while open). */
void uiRefreshDiag();
/** Refresh status bar (battery / charging / clock). */
void uiRefreshStatus();
/**
 * Buddy timezone wall clock from Core `time.sync`.
 * `offsetMin` = minutes east of UTC (quietHours.tz, DST-aware).
 */
void uiSetTimeOffset(int offsetMin);
bool uiTimeReady();
/**
 * Apply Stick layout + wallpaper from Core persona (`uiTheme` / `uiBg`).
 * Unknown values ignored. Persisted in NVS.
 */
void uiApplyTheme(const String &theme, const String &bg);
/** Diag: cycle layout×bg combos (NVS-persisted). */
void uiCycleTheme();
/** Short label for diag / caption (e.g. "capHeavy/sunset"). */
const char *uiThemeName();
