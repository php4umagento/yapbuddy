#pragma once

#include <Arduino.h>
#include <Print.h>
#include <stdint.h>

// Minimal M5Unified-shaped API so Stick firmware can run on the Waveshare
// ESP32-S3-Touch-AMOLED-2.16 without rewriting ui/audio/main.

#ifndef TFT_BLACK
#define TFT_BLACK 0x0000
#define TFT_WHITE 0xFFFF
#define TFT_LIGHTGREY 0xC618
#define TFT_DARKGREY 0x7BEF
#endif

namespace lgfx {
struct IFont {
  enum font_type_t { ft_lvgl = 0 };
};
}  // namespace lgfx

namespace m5 {
struct Power_Class {
  enum is_charging_t { is_discharging = 0, is_charging = 1 };
};
struct IMU_Class {
  static constexpr uint8_t sensor_mask_accel = 1;
};
}  // namespace m5

class YbDisplay : public Print {
 public:
  int width() const;
  int height() const;
  void setRotation(uint8_t r);
  void setBrightness(uint8_t b);
  void sleep();
  void wakeup();
  void waitDisplay();
  void fillScreen(uint16_t c);
  void fillRect(int x, int y, int w, int h, uint16_t c);
  void fillRoundRect(int x, int y, int w, int h, int r, uint16_t c);
  void drawFastHLine(int x, int y, int w, uint16_t c);
  void drawPixel(int x, int y, uint16_t c);
  void setClipRect(int x, int y, int w, int h);
  void clearClipRect();
  uint16_t color565(uint8_t r, uint8_t g, uint8_t b) const;
  void setTextSize(uint8_t s);
  void setTextColor(uint16_t fg, uint16_t bg);
  void setCursor(int x, int y);
  int textWidth(const String &s);
  int fontHeight() const;
  void loadFont(const uint8_t *font, lgfx::IFont::font_type_t type);
  void unloadFont();
  bool drawJpg(const uint8_t *data, uint32_t len, int x, int y, int maxW, int maxH, int offX,
               int offY, float scaleX, float scaleY);
  void qrcode(const String &text, int x, int y, int size, int version);
  size_t write(uint8_t c) override;
  size_t write(const uint8_t *buf, size_t n) override;
  void markDirty();
  void flush();

 private:
  void drawCodepoint(uint32_t cp);
};

class YbBtn {
 public:
  bool wasPressed() const { return pressedEdge_; }
  bool wasReleased() const { return releasedEdge_; }
  bool isPressed() const { return down_; }
  bool pressedFor(uint32_t ms) const { return down_ && (millis() - downAt_) >= ms; }
  void update(bool down);

 private:
  bool down_ = false;
  bool pressedEdge_ = false;
  bool releasedEdge_ = false;
  unsigned long downAt_ = 0;
};

class YbPower {
 public:
  int getVBUSVoltage();
  int getBatteryVoltage();
  int getBatteryLevel();
  m5::Power_Class::is_charging_t isCharging();
  void setExtOutput(bool) {}
  bool getExtOutput() { return false; }
};

class YbImu {
 public:
  bool isEnabled() const { return ok_; }
  uint8_t update();
  bool getAccel(float *ax, float *ay, float *az);
  void setOk(bool v) { ok_ = v; }

 private:
  bool ok_ = false;
  float ax_ = 0, ay_ = 0, az_ = 1;
  bool fresh_ = false;
};

class YbSpeaker {
 public:
  bool begin();
  void end();
  bool isRunning() const { return running_; }
  void setVolume(uint8_t v);
  void stop();
  bool playWav(const uint8_t *data, size_t len);
  bool playRaw(const int16_t *data, size_t samples, uint32_t rate, bool stereo = false,
               int channels = 1, int ch = 0, bool repeat = false);
  int isPlaying(int ch = -1) const;

 private:
  bool running_ = false;
};

class YbMic {
 public:
  bool begin();
  void end();
  bool isRunning() const { return running_; }
  bool isRecording() const { return false; }  // record() is synchronous
  bool record(int16_t *dst, size_t samples, uint32_t rate);

 private:
  bool running_ = false;
};

struct YbConfig {
  bool internal_mic = true;
  bool internal_spk = true;
  bool internal_imu = true;
};

class YbBoard {
 public:
  YbDisplay Display;
  YbBtn BtnA;
  YbBtn BtnB;
  YbPower Power;
  YbImu Imu;
  YbSpeaker Speaker;
  YbMic Mic;
  YbConfig config() { return YbConfig{}; }
  void begin(YbConfig cfg);
  void update();
};

extern YbBoard M5;

bool ybAmoledAudioEnsure(uint32_t rate);
void ybAmoledAudioWriteMono(const int16_t *mono, size_t samples);
bool ybAmoledAudioReadMono(int16_t *mono, size_t samples);
void ybAmoledAudioSetVolume(uint8_t vol255);
bool ybAmoledAudioStartSpeaker();
void ybAmoledAudioStopSpeaker();
bool ybAmoledAudioStartMic();
void ybAmoledAudioStopMic();
bool ybAmoledAudioSpeakerOn();
bool ybAmoledAudioMicOn();
int ybAmoledAudioQueued();
void ybAmoledAudioQueueStop();
bool ybAmoledAudioQueueRaw(const int16_t *data, size_t samples, uint32_t rate);
