#ifdef YB_BOARD_AMOLED_216

#include "yb_amoled.h"
#include "yb_lvgl_font.h"

#include <Arduino_GFX_Library.h>
#include <JPEGDEC.h>
#include <SensorQMI8658.hpp>
#include <Wire.h>
#include <touch/TouchDrvCST92xx.h>
#ifndef XPOWERS_CHIP_AXP2101
#define XPOWERS_CHIP_AXP2101
#endif
#include <XPowersLib.h>
#include <esp_heap_caps.h>
#include <qrcode.h>
#include <string.h>

static constexpr int kLcdCs = 12;
static constexpr int kLcdSclk = 38;
static constexpr int kLcdD0 = 4;
static constexpr int kLcdD1 = 5;
static constexpr int kLcdD2 = 6;
static constexpr int kLcdD3 = 7;
static constexpr int kLcdRst = 39;
static constexpr int kLcdW = 480;
static constexpr int kLcdH = 480;
static constexpr int kSda = 15;
static constexpr int kScl = 14;
static constexpr int kTpInt = 11;
static constexpr int kTpRst = 40;
static constexpr int kKey3 = 18;
static constexpr int kBoot = 0;

YbBoard M5;

static Arduino_DataBus *bus = nullptr;
static Arduino_CO5300 *panel = nullptr;
static Arduino_Canvas *canvas = nullptr;
static XPowersPMU pmu;
static bool pmuOk = false;
static TouchDrvCST92xx touch;
static bool touchOk = false;
static SensorQMI8658 qmi;
static YbLvglFont font;
static bool fontOn = false;
static uint8_t brightness = 128;
static bool asleep = false;
static bool dirty = true;
static int clipX = 0, clipY = 0, clipW = kLcdW, clipH = kLcdH;
static bool clipOn = false;
static uint8_t textSize = 1;
static uint16_t textFg = TFT_WHITE;
static uint16_t textBg = TFT_BLACK;
static int cursorX = 0, cursorY = 0;
static uint8_t utf8Buf[4];
static uint8_t utf8Need = 0;
static uint8_t utf8Got = 0;

static Arduino_GFX *gfx() { return canvas ? (Arduino_GFX *)canvas : (Arduino_GFX *)panel; }

static bool clipped(int x, int y) {
  if (!clipOn) return false;
  return x < clipX || y < clipY || x >= clipX + clipW || y >= clipY + clipH;
}

int YbDisplay::width() const { return kLcdW; }
int YbDisplay::height() const { return kLcdH; }
void YbDisplay::setRotation(uint8_t) {}
void YbDisplay::markDirty() { dirty = true; }

void YbDisplay::setBrightness(uint8_t b) {
  brightness = b;
  if (panel && !asleep) panel->setBrightness(b);
}

void YbDisplay::sleep() {
  asleep = true;
  if (panel) {
    panel->setBrightness(0);
    panel->displayOff();
  }
}

void YbDisplay::wakeup() {
  asleep = false;
  if (panel) {
    panel->displayOn();
    panel->setBrightness(brightness);
  }
  dirty = true;
  flush();
}

void YbDisplay::waitDisplay() { flush(); }

void YbDisplay::flush() {
  if (!canvas || !panel || asleep) return;
  canvas->flush();
  dirty = false;
}

void YbDisplay::fillScreen(uint16_t c) {
  if (gfx()) gfx()->fillScreen(c);
  dirty = true;
}
void YbDisplay::fillRect(int x, int y, int w, int h, uint16_t c) {
  if (gfx()) gfx()->fillRect(x, y, w, h, c);
  dirty = true;
}
void YbDisplay::fillRoundRect(int x, int y, int w, int h, int r, uint16_t c) {
  if (gfx()) gfx()->fillRoundRect(x, y, w, h, r, c);
  dirty = true;
}
void YbDisplay::drawFastHLine(int x, int y, int w, uint16_t c) {
  if (gfx()) gfx()->drawFastHLine(x, y, w, c);
  dirty = true;
}
void YbDisplay::drawPixel(int x, int y, uint16_t c) {
  if (clipped(x, y)) return;
  if (gfx()) gfx()->drawPixel(x, y, c);
  dirty = true;
}
void YbDisplay::setClipRect(int x, int y, int w, int h) {
  clipOn = true;
  clipX = x;
  clipY = y;
  clipW = w;
  clipH = h;
}
void YbDisplay::clearClipRect() { clipOn = false; }
uint16_t YbDisplay::color565(uint8_t r, uint8_t g, uint8_t b) const {
  return (uint16_t)(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3));
}
void YbDisplay::setTextSize(uint8_t s) { textSize = s < 1 ? 1 : s; }
void YbDisplay::setTextColor(uint16_t fg, uint16_t bg) {
  textFg = fg;
  textBg = bg;
}
void YbDisplay::setCursor(int x, int y) {
  cursorX = x;
  cursorY = y;
}

void YbDisplay::loadFont(const uint8_t *f, lgfx::IFont::font_type_t) {
  fontOn = font.load(f);
}
void YbDisplay::unloadFont() {
  font.unload();
  fontOn = false;
}

static uint32_t nextCp(const String &s, int *i) {
  const uint8_t *p = (const uint8_t *)s.c_str();
  uint8_t c = p[*i];
  if (c < 0x80) {
    (*i)++;
    return c;
  }
  if ((c & 0xE0) == 0xC0 && p[*i + 1]) {
    uint32_t cp = ((c & 0x1F) << 6) | (p[*i + 1] & 0x3F);
    *i += 2;
    return cp;
  }
  if ((c & 0xF0) == 0xE0 && p[*i + 1] && p[*i + 2]) {
    uint32_t cp = ((c & 0x0F) << 12) | ((p[*i + 1] & 0x3F) << 6) | (p[*i + 2] & 0x3F);
    *i += 3;
    return cp;
  }
  (*i)++;
  return c;
}

int YbDisplay::fontHeight() const {
  return (fontOn ? font.lineHeight() : 8) * textSize;
}

int YbDisplay::textWidth(const String &s) {
  int w = 0;
  int i = 0;
  const int n = (int)s.length();
  while (i < n) {
    uint32_t cp = nextCp(s, &i);
    if (fontOn) w += font.advancePx(cp) * textSize;
    else w += 6 * textSize;
  }
  return w;
}

static uint16_t blend565(uint16_t fg, uint16_t bg, uint8_t a) {
  if (a >= 15) return fg;
  if (a == 0) return bg;
  uint8_t fr = (fg >> 11) & 0x1F, fg6 = (fg >> 5) & 0x3F, fb = fg & 0x1F;
  uint8_t br = (bg >> 11) & 0x1F, bg6 = (bg >> 5) & 0x3F, bb = bg & 0x1F;
  uint8_t r = (uint8_t)((fr * a + br * (15 - a)) / 15);
  uint8_t g = (uint8_t)((fg6 * a + bg6 * (15 - a)) / 15);
  uint8_t b = (uint8_t)((fb * a + bb * (15 - a)) / 15);
  return (uint16_t)((r << 11) | (g << 5) | b);
}

void YbDisplay::drawCodepoint(uint32_t cp) {
  Arduino_GFX *g = gfx();
  if (!g) return;
  const int scale = textSize;
  if (!fontOn) {
    g->setTextSize(scale);
    g->setTextColor(textFg, textBg);
    g->setCursor(cursorX, cursorY);
    g->write((uint8_t)(cp < 128 ? cp : '?'));
    cursorX += 6 * scale;
    dirty = true;
    return;
  }
  YbGlyph gl;
  if (!font.glyph(cp, &gl)) {
    cursorX += 6 * scale;
    return;
  }
  const int baseline = cursorY + font.ascent() * scale;
  const int gx = cursorX + gl.ofsX * scale;
  const int gy = baseline - (gl.boxH + gl.ofsY) * scale;
  for (int y = 0; y < gl.boxH; y++) {
    for (int x = 0; x < gl.boxW; x++) {
      uint8_t a = font.pixel(gl, x, y);
      if (!a) continue;
      uint16_t col = blend565(textFg, textBg, a);
      for (int dy = 0; dy < scale; dy++) {
        for (int dx = 0; dx < scale; dx++) {
          int px = gx + x * scale + dx;
          int py = gy + y * scale + dy;
          if (!clipped(px, py)) g->drawPixel(px, py, col);
        }
      }
    }
  }
  int adv = font.advancePx(cp) * scale;
  cursorX += adv > 0 ? adv : 6 * scale;
  dirty = true;
}

size_t YbDisplay::write(uint8_t c) {
  if (utf8Need) {
    utf8Buf[utf8Got++] = c;
    if (utf8Got >= utf8Need) {
      uint32_t cp = 0;
      if (utf8Need == 2) cp = ((utf8Buf[0] & 0x1F) << 6) | (utf8Buf[1] & 0x3F);
      else if (utf8Need == 3)
        cp = ((utf8Buf[0] & 0x0F) << 12) | ((utf8Buf[1] & 0x3F) << 6) | (utf8Buf[2] & 0x3F);
      else
        cp = '?';
      utf8Need = utf8Got = 0;
      drawCodepoint(cp);
    }
    return 1;
  }
  if (c < 0x80) {
    if (c == '\n') {
      cursorY += (fontOn ? font.lineHeight() : 8) * textSize;
      cursorX = 0;
      return 1;
    }
    drawCodepoint(c);
    return 1;
  }
  utf8Buf[0] = c;
  utf8Got = 1;
  utf8Need = (c & 0xE0) == 0xC0 ? 2 : (c & 0xF0) == 0xE0 ? 3 : 4;
  return 1;
}

size_t YbDisplay::write(const uint8_t *buf, size_t n) {
  for (size_t i = 0; i < n; i++) write(buf[i]);
  return n;
}

static JPEGDEC jpeg;
static uint16_t *jpgNative = nullptr;
static int jpgNW = 0, jpgNH = 0;

static int jpegDrawCb(JPEGDRAW *p) {
  if (!jpgNative) return 0;
  for (int y = 0; y < p->iHeight; y++) {
    int dy = p->y + y;
    if (dy < 0 || dy >= jpgNH) continue;
    for (int x = 0; x < p->iWidth; x++) {
      int dx = p->x + x;
      if (dx < 0 || dx >= jpgNW) continue;
      jpgNative[dy * jpgNW + dx] = p->pPixels[y * p->iWidth + x];
    }
  }
  return 1;
}

bool YbDisplay::drawJpg(const uint8_t *data, uint32_t len, int x, int y, int maxW, int maxH, int offX,
                        int offY, float scaleX, float scaleY) {
  if (!data || !len || !gfx()) return false;
  if (!jpeg.openRAM((uint8_t *)data, (int)len, jpegDrawCb)) return false;
  jpgNW = jpeg.getWidth();
  jpgNH = jpeg.getHeight();
  if (jpgNW <= 0 || jpgNH <= 0) {
    jpeg.close();
    return false;
  }
  size_t bytes = (size_t)jpgNW * (size_t)jpgNH * 2;
  jpgNative = (uint16_t *)heap_caps_malloc(bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (!jpgNative) jpgNative = (uint16_t *)malloc(bytes);
  if (!jpgNative) {
    jpeg.close();
    return false;
  }
  memset(jpgNative, 0, bytes);
  jpeg.decode(0, 0, 0);
  jpeg.close();
  if (scaleX <= 0) scaleX = 1;
  if (scaleY <= 0) scaleY = 1;
  Arduino_GFX *g = gfx();
  // Row blit — per-pixel drawPixel of a 480px face stalls TTS on this panel.
  uint16_t *row = (uint16_t *)heap_caps_malloc((size_t)maxW * 2, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (!row) row = (uint16_t *)malloc((size_t)maxW * 2);
  if (row) {
    for (int dy = 0; dy < maxH; dy++) {
      int sy = (int)((dy + offY) / scaleY);
      int py = y + dy;
      if (sy < 0 || sy >= jpgNH) continue;
      for (int dx = 0; dx < maxW; dx++) {
        int sx = (int)((dx + offX) / scaleX);
        int px = x + dx;
        if (sx < 0 || sx >= jpgNW || clipped(px, py)) row[dx] = TFT_BLACK;
        else row[dx] = jpgNative[sy * jpgNW + sx];
      }
      g->draw16bitRGBBitmap(x, py, row, maxW, 1);
    }
    free(row);
  } else {
    for (int dy = 0; dy < maxH; dy++) {
      int sy = (int)((dy + offY) / scaleY);
      if (sy < 0 || sy >= jpgNH) continue;
      for (int dx = 0; dx < maxW; dx++) {
        int sx = (int)((dx + offX) / scaleX);
        if (sx < 0 || sx >= jpgNW) continue;
        int px = x + dx;
        int py = y + dy;
        if (clipped(px, py)) continue;
        g->drawPixel(px, py, jpgNative[sy * jpgNW + sx]);
      }
    }
  }
  free(jpgNative);
  jpgNative = nullptr;
  dirty = true;
  return true;
}

void YbDisplay::qrcode(const String &text, int x, int y, int size, int version) {
  if (!gfx() || !text.length() || size < 8) return;
  uint8_t ver = version > 0 ? (uint8_t)version : 5;
  if (ver < 3) ver = 3;
  if (ver > 10) ver = 10;
  QRCode qr;
  uint8_t *buf = (uint8_t *)malloc(qrcode_getBufferSize(ver));
  if (!buf) return;
  int rc = qrcode_initText(&qr, buf, ver, ECC_LOW, text.c_str());
  if (rc != 0 && ver < 10) {
    free(buf);
    ver = 10;
    buf = (uint8_t *)malloc(qrcode_getBufferSize(ver));
    if (!buf) return;
    rc = qrcode_initText(&qr, buf, ver, ECC_LOW, text.c_str());
  }
  if (rc != 0) {
    free(buf);
    return;
  }
  const int n = qr.size;
  int scale = size / n;
  if (scale < 1) scale = 1;
  int dim = n * scale;
  int ox = x + (size - dim) / 2;
  int oy = y + (size - dim) / 2;
  gfx()->fillRect(x, y, size, size, TFT_WHITE);
  for (int my = 0; my < n; my++) {
    for (int mx = 0; mx < n; mx++) {
      if (qrcode_getModule(&qr, mx, my)) {
        gfx()->fillRect(ox + mx * scale, oy + my * scale, scale, scale, TFT_BLACK);
      }
    }
  }
  free(buf);
  dirty = true;
}

void YbBtn::update(bool down) {
  pressedEdge_ = down && !down_;
  releasedEdge_ = !down && down_;
  if (pressedEdge_) downAt_ = millis();
  down_ = down;
}

int YbPower::getVBUSVoltage() {
  if (pmuOk) return (int)pmu.getVbusVoltage();
  return 0; // PMU dead: do not pretend the board is USB-powered
}
/** VBAT ADC, even when the detect bit is still clear. Empty header reads near 0. */
static int amoledBattMv() {
  if (!pmuOk) return 0;
  int mv = 0;
  const bool connected = pmu.isBatteryConnect();
  if (connected) mv = (int)pmu.getBattVoltage();
  if (mv <= 0) {
    Wire.beginTransmission(AXP2101_SLAVE_ADDRESS);
    Wire.write((uint8_t)XPOWERS_AXP2101_ADC_DATA_RELUST0);
    if (Wire.endTransmission(false) == 0 && Wire.requestFrom((int)AXP2101_SLAVE_ADDRESS, 2) == 2) {
      const int hi = Wire.read();
      const int lo = Wire.read();
      if (hi >= 0 && lo >= 0) mv = ((hi & 0x1F) << 8) | lo;
    }
  }
  if (mv > 4400) return 0;
  // Detect bit set: a sagging pack is low, not absent. Unread ADC still counts as present.
  if (connected) return mv >= 2500 ? mv : (mv > 0 ? mv : 1);
  // Empty header reads near 0. Detect can lag a real pack, so trust a LiPo-range ADC.
  if (mv >= 3000) return mv;
  return 0;
}

int YbPower::getBatteryVoltage() { return amoledBattMv(); }
int YbPower::getBatteryLevel() {
  if (!pmuOk || amoledBattMv() <= 0) return -1;
  if (pmu.isBatteryConnect()) {
    const int pct = (int)pmu.getBatteryPercent();
    if (pct >= 0 && pct <= 100) return pct;
  }
  return -1;
}
m5::Power_Class::is_charging_t YbPower::isCharging() {
  if (pmuOk && pmu.isCharging()) return m5::Power_Class::is_charging;
  if (getVBUSVoltage() > 4000) return m5::Power_Class::is_charging;
  return m5::Power_Class::is_discharging;
}

uint8_t YbImu::update() {
  if (!ok_) return 0;
  if (qmi.getDataReady()) {
    if (qmi.getAccelerometer(ax_, ay_, az_)) fresh_ = true;
  } else if (qmi.getAccelerometer(ax_, ay_, az_)) {
    fresh_ = true;
  }
  return fresh_ ? m5::IMU_Class::sensor_mask_accel : 0;
}
bool YbImu::getAccel(float *ax, float *ay, float *az) {
  if (!fresh_) return false;
  if (ax) *ax = ax_;
  if (ay) *ay = ay_;
  if (az) *az = az_;
  fresh_ = false;
  return true;
}

bool YbSpeaker::begin() {
  running_ = ybAmoledAudioStartSpeaker();
  return running_;
}
void YbSpeaker::end() {
  ybAmoledAudioStopSpeaker();
  running_ = false;
}
void YbSpeaker::setVolume(uint8_t v) { ybAmoledAudioSetVolume(v); }
void YbSpeaker::stop() { ybAmoledAudioQueueStop(); }
bool YbSpeaker::playWav(const uint8_t *data, size_t len) {
  if (!data || len < 44) return false;
  if (!running_) begin();
  uint32_t rate = 16000;
  uint16_t ch = 1, bits = 16;
  size_t off = 12;
  const uint8_t *pcm = nullptr;
  size_t pcmBytes = 0;
  while (off + 8 <= len) {
    uint32_t sz = (uint32_t)data[off + 4] | ((uint32_t)data[off + 5] << 8) |
                  ((uint32_t)data[off + 6] << 16) | ((uint32_t)data[off + 7] << 24);
    if (memcmp(data + off, "fmt ", 4) == 0 && off + 24 <= len) {
      ch = (uint16_t)(data[off + 10] | (data[off + 11] << 8));
      rate = (uint32_t)data[off + 12] | ((uint32_t)data[off + 13] << 8) |
             ((uint32_t)data[off + 14] << 16) | ((uint32_t)data[off + 15] << 24);
      bits = (uint16_t)(data[off + 22] | (data[off + 23] << 8));
    } else if (memcmp(data + off, "data", 4) == 0) {
      pcm = data + off + 8;
      pcmBytes = sz;
      if (off + 8 + pcmBytes > len) pcmBytes = len - (off + 8);
      break;
    }
    off += 8 + sz + (sz & 1);
  }
  if (!pcm || bits != 16 || !pcmBytes) return false;
  if (!running_ && !begin()) return false;
  size_t samples = pcmBytes / 2;
  if (ch == 2) {
    size_t frames = samples / 2;
    int16_t *mono = (int16_t *)malloc(frames * 2);
    if (!mono) return false;
    const int16_t *st = (const int16_t *)pcm;
    for (size_t i = 0; i < frames; i++) mono[i] = (int16_t)(((int)st[i * 2] + (int)st[i * 2 + 1]) / 2);
    bool ok = ybAmoledAudioQueueRaw(mono, frames, rate);
    free(mono);
    return ok;
  }
  return ybAmoledAudioQueueRaw((const int16_t *)pcm, samples, rate);
}
bool YbSpeaker::playRaw(const int16_t *data, size_t samples, uint32_t rate, bool, int, int, bool) {
  if (!running_ && !begin()) return false;
  // Wait briefly if both queue slots are busy so drainPcm can pace itself.
  unsigned long t0 = millis();
  while (ybAmoledAudioQueued() >= 2 && millis() - t0 < 40) delay(1);
  return ybAmoledAudioQueueRaw(data, samples, rate);
}
int YbSpeaker::isPlaying(int) const { return ybAmoledAudioQueued(); }

bool YbMic::begin() {
  running_ = ybAmoledAudioStartMic();
  return running_;
}
void YbMic::end() {
  ybAmoledAudioStopMic();
  running_ = false;
}
bool YbMic::record(int16_t *dst, size_t samples, uint32_t) {
  if (!running_ || !dst) return false;
  return ybAmoledAudioReadMono(dst, samples);
}

static unsigned long touchHoldUntil = 0;

static bool readTouchDown() {
  if (!touchOk) return false;
  int16_t x[5], y[5];
  uint8_t n = touch.getPoint(x, y, 5);
  // CST9220 drops a sample now and then; a short hold keeps PTT from ending mid-sentence.
  if (n > 0) touchHoldUntil = millis() + 120;
  return (long)(touchHoldUntil - millis()) > 0;
}

void YbBoard::begin(YbConfig cfg) {
  pinMode(kKey3, INPUT_PULLUP);
  pinMode(kBoot, INPUT_PULLUP);
  pinMode(kTpInt, INPUT_PULLUP);
  Wire.begin(kSda, kScl);

  pmuOk = pmu.begin(Wire, AXP2101_SLAVE_ADDRESS, kSda, kScl);
  if (!pmuOk) Serial.println("[pmu] begin failed — VBUS unknown, battery policy");
  if (pmuOk) {
    pmu.disableIRQ(XPOWERS_AXP2101_ALL_IRQ);
    pmu.enableBattDetection();
    pmu.enableVbusVoltageMeasure();
    pmu.enableBattVoltageMeasure();
    pmu.enableSystemVoltageMeasure();
    pmu.enableGauge();
  }

  bus = new Arduino_ESP32QSPI(kLcdCs, kLcdSclk, kLcdD0, kLcdD1, kLcdD2, kLcdD3);
  panel = new Arduino_CO5300(bus, kLcdRst, 0, kLcdW, kLcdH, 0, 0, 0, 0);
  panel->begin();
  bus->writeC8D8(0x36, 0xA0);
  canvas = new Arduino_Canvas(kLcdW, kLcdH, panel);
  if (!canvas->begin(GFX_SKIP_OUTPUT_BEGIN)) {
    // Fall back to drawing the panel directly if PSRAM canvas fails.
    delete canvas;
    canvas = nullptr;
  }
  Serial.printf("[amoled] canvas=%s psram=%u bright=%u\n", canvas ? "ok" : "fail",
                (unsigned)ESP.getPsramSize(), (unsigned)brightness);
  Display.fillScreen(TFT_BLACK);
  panel->setBrightness(brightness);
  Display.flush();

  touch.setPins(kTpRst, kTpInt);
  touchOk = touch.begin(Wire, CST92XX_SLAVE_ADDRESS, kSda, kScl);
  if (touchOk) {
    touch.setMaxCoordinates(kLcdW, kLcdH);
    touch.setSwapXY(true);
    touch.setMirrorXY(true, false);
  }

  if (cfg.internal_imu) {
    bool imu = qmi.begin(Wire, QMI8658_L_SLAVE_ADDRESS, kSda, kScl);
    if (imu) {
      qmi.configAccelerometer(SensorQMI8658::ACC_RANGE_4G, SensorQMI8658::ACC_ODR_125Hz,
                              SensorQMI8658::LPF_MODE_0);
      qmi.enableAccelerometer();
    }
    Imu.setOk(imu);
  }

  ybAmoledAudioEnsure(16000);
  Serial.printf("[pmu] aldo1=%d %umV aldo2=%d %umV aldo3=%d\n",
                pmuOk && pmu.isEnableALDO1() ? 1 : 0, pmuOk ? (unsigned)pmu.getALDO1Voltage() : 0,
                pmuOk && pmu.isEnableALDO2() ? 1 : 0, pmuOk ? (unsigned)pmu.getALDO2Voltage() : 0,
                pmuOk && pmu.isEnableALDO3() ? 1 : 0);
}

void YbBoard::update() {
  const bool key = digitalRead(kKey3) == LOW;
  const bool finger = readTouchDown();
  BtnA.update(key || finger);
  BtnB.update(digitalRead(kBoot) == LOW);
  if (dirty) Display.flush();
}

#endif
