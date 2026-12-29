#pragma once

#include <stdint.h>

struct YbGlyph {
  uint16_t adv;  // 8.4 px advance before integer round
  uint8_t boxW;
  uint8_t boxH;
  int8_t ofsX;
  int8_t ofsY;
  const uint8_t *bitmap;  // packed bpp, MSB first; decompressed if needed
  bool ok;
};

class YbLvglFont {
 public:
  bool load(const uint8_t *bin);
  void unload();
  bool ready() const { return bin_ != nullptr; }
  uint8_t ascent() const { return ascent_; }
  uint8_t lineHeight() const { return (uint8_t)(ascent_ - descent_); }
  bool glyph(uint32_t cp, YbGlyph *out);
  int advancePx(uint32_t cp);
  uint8_t pixel(const YbGlyph &g, int x, int y) const;  // 0..15 for 4bpp

 private:
  const uint8_t *bin_ = nullptr;
  const uint8_t *cmap_ = nullptr;
  const uint8_t *loca_ = nullptr;
  const uint8_t *glyf_ = nullptr;
  uint32_t cmapSize_ = 0;
  uint32_t locaCount_ = 0;
  uint8_t idxLoc_ = 0;
  uint8_t advFmt_ = 0;
  uint8_t bpp_ = 4;
  uint8_t xyBits_ = 4;
  uint8_t whBits_ = 4;
  uint8_t advBits_ = 9;
  uint8_t compression_ = 0;
  int8_t descent_ = -2;
  uint8_t ascent_ = 11;
  uint8_t decomp_[64 * 64];
};
