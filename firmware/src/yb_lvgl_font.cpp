#include "yb_lvgl_font.h"

#include <string.h>

static uint32_t u32(const uint8_t *p) {
  return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}
static uint16_t u16(const uint8_t *p) { return (uint16_t)(p[0] | (p[1] << 8)); }

static const uint8_t *findTable(const uint8_t *bin, const char *tag, uint32_t *sizeOut) {
  const uint8_t *p = bin;
  for (int n = 0; n < 8; n++) {
    uint32_t sz = u32(p);
    if (sz < 8 || sz > 200000) return nullptr;
    if (memcmp(p + 4, tag, 4) == 0) {
      if (sizeOut) *sizeOut = sz;
      return p;
    }
    p += sz;
  }
  return nullptr;
}

static uint32_t readBits(const uint8_t *in, uint32_t *bitPos, uint8_t len) {
  uint32_t v = 0;
  for (uint8_t i = 0; i < len; i++) {
    uint32_t bp = *bitPos;
    uint8_t bit = (in[bp >> 3] >> (7 - (bp & 7))) & 1;
    v = (v << 1) | bit;
    (*bitPos)++;
  }
  return v;
}

static int32_t readSigned(const uint8_t *in, uint32_t *bitPos, uint8_t len) {
  uint32_t v = readBits(in, bitPos, len);
  uint32_t sign = 1u << (len - 1);
  if (v & sign) return (int32_t)v - (int32_t)(1u << len);
  return (int32_t)v;
}

// LVGL compressed RLE. Bitmap bits continue immediately after the packed
// glyph header; they are not byte-aligned (latin12 header is 25 bits).
struct Rle {
  const uint8_t *in;
  uint8_t bpp;
  uint32_t rdp;
  uint8_t prev;
  uint8_t cnt;
  uint8_t state;  // 0 single, 1 repeat, 2 counter
  uint32_t out;
};

static uint8_t rleNext(Rle *r) {
  uint8_t ret = 0;
  if (r->state == 0) {
    ret = (uint8_t)readBits(r->in, &r->rdp, r->bpp);
    if (r->out != 0 && r->prev == ret) {
      r->cnt = 0;
      r->state = 1;
    }
    r->prev = ret;
  } else if (r->state == 1) {
    uint8_t v = (uint8_t)readBits(r->in, &r->rdp, 1);
    r->cnt++;
    if (v == 1) {
      ret = r->prev;
      if (r->cnt == 11) {
        r->cnt = (uint8_t)readBits(r->in, &r->rdp, 6);
        if (r->cnt != 0) {
          r->state = 2;
        } else {
          ret = (uint8_t)readBits(r->in, &r->rdp, r->bpp);
          r->prev = ret;
          r->state = 0;
        }
      }
    } else {
      ret = (uint8_t)readBits(r->in, &r->rdp, r->bpp);
      r->prev = ret;
      r->state = 0;
    }
  } else {
    ret = r->prev;
    r->cnt--;
    if (r->cnt == 0) {
      ret = (uint8_t)readBits(r->in, &r->rdp, r->bpp);
      r->prev = ret;
      r->state = 0;
    }
  }
  r->out++;
  return ret;
}

bool YbLvglFont::load(const uint8_t *bin) {
  unload();
  if (!bin) return false;
  uint32_t headSz = 0, cmapSz = 0, locaSz = 0, glyfSz = 0;
  const uint8_t *head = findTable(bin, "head", &headSz);
  cmap_ = findTable(bin, "cmap", &cmapSz);
  loca_ = findTable(bin, "loca", &locaSz);
  glyf_ = findTable(bin, "glyf", &glyfSz);
  if (!head || !cmap_ || !loca_ || !glyf_ || headSz < 42) return false;
  ascent_ = head[16];
  descent_ = (int8_t)head[18];
  idxLoc_ = head[34];
  advFmt_ = head[36];
  bpp_ = head[37] ? head[37] : 4;
  xyBits_ = head[38] ? head[38] : 4;
  whBits_ = head[39] ? head[39] : 4;
  advBits_ = head[40] ? head[40] : 8;
  compression_ = head[41];
  cmapSize_ = cmapSz;
  locaCount_ = u32(loca_ + 8);
  bin_ = bin;
  return locaCount_ > 1;
}

void YbLvglFont::unload() {
  bin_ = nullptr;
  cmap_ = loca_ = glyf_ = nullptr;
}

static uint32_t glyphIdFor(const uint8_t *cmap, uint32_t cmapSize, uint32_t cp) {
  if (!cmap || cmapSize < 12) return 0;
  uint32_t n = u32(cmap + 8);
  const uint8_t *hdr = cmap + 12;
  for (uint32_t i = 0; i < n; i++) {
    uint32_t dataOff = u32(hdr + i * 16);
    uint32_t start = u32(hdr + i * 16 + 4);
    uint16_t rangeLen = u16(hdr + i * 16 + 8);
    uint16_t gidStart = u16(hdr + i * 16 + 10);
    uint16_t entries = u16(hdr + i * 16 + 12);
    uint8_t fmt = hdr[i * 16 + 14];
    if (cp < start) continue;
    uint32_t rcp = cp - start;
    if (rcp >= rangeLen) continue;
    if (fmt == 2) return gidStart + rcp;  // format 0 tiny
    const uint8_t *data = cmap + dataOff;
    if (fmt == 0) return gidStart + data[rcp];
    if (fmt == 3) {
      for (uint16_t e = 0; e < entries; e++) {
        if (u16(data + e * 2) == rcp) return gidStart + e;
      }
    }
    if (fmt == 1) {
      for (uint16_t e = 0; e < entries; e++) {
        if (u16(data + e * 2) == rcp) return gidStart + u16(data + entries * 2 + e * 2);
      }
    }
  }
  return 0;
}

bool YbLvglFont::glyph(uint32_t cp, YbGlyph *out) {
  if (!out) return false;
  memset(out, 0, sizeof(*out));
  if (!bin_) return false;
  uint32_t gid = glyphIdFor(cmap_, cmapSize_, cp);
  if (!gid || gid >= locaCount_) return false;
  uint32_t off, next;
  const uint8_t *base = loca_ + 12;
  if (idxLoc_ == 0) {
    off = u16(base + gid * 2);
    next = (gid + 1 < locaCount_) ? u16(base + (gid + 1) * 2) : off;
  } else {
    off = u32(base + gid * 4);
    next = (gid + 1 < locaCount_) ? u32(base + (gid + 1) * 4) : off;
  }
  const uint8_t *g = glyf_ + off;
  uint32_t bit = 0;
  uint32_t adv = advBits_ ? readBits(g, &bit, advBits_) : 0;
  int32_t bx = xyBits_ ? readSigned(g, &bit, xyBits_) : 0;
  int32_t by = xyBits_ ? readSigned(g, &bit, xyBits_) : 0;
  uint32_t bw = whBits_ ? readBits(g, &bit, whBits_) : 0;
  uint32_t bh = whBits_ ? readBits(g, &bit, whBits_) : 0;
  if (bw > 63 || bh > 63) return false;
  out->adv = (uint16_t)adv;
  out->boxW = (uint8_t)bw;
  out->boxH = (uint8_t)bh;
  out->ofsX = (int8_t)bx;
  out->ofsY = (int8_t)by;
  const uint32_t px = bw * bh;
  if (px == 0) {
    out->bitmap = decomp_;
    out->ok = true;
    return true;
  }
  // Keep the glyph bitstream: header_bits is often not a multiple of 8.
  if (compression_ == 0) {
    for (uint32_t i = 0; i < px; i++) decomp_[i] = (uint8_t)readBits(g, &bit, bpp_);
  } else {
    Rle r{g, bpp_, bit, 0, 0, 0, 0};
    for (uint32_t i = 0; i < px; i++) decomp_[i] = rleNext(&r);
    if (compression_ == 1) {
      for (uint32_t y = 1; y < bh; y++) {
        uint8_t *row = decomp_ + y * bw;
        const uint8_t *prev = row - bw;
        for (uint32_t x = 0; x < bw; x++) row[x] = (uint8_t)(row[x] ^ prev[x]);
      }
    }
  }
  (void)next;
  out->bitmap = decomp_;
  out->ok = true;
  return true;
}

int YbLvglFont::advancePx(uint32_t cp) {
  YbGlyph g;
  if (!glyph(cp, &g)) return 6;
  if (advFmt_) return (int)((g.adv + 8) >> 4);
  return (int)g.adv;
}

uint8_t YbLvglFont::pixel(const YbGlyph &g, int x, int y) const {
  if (!g.ok || !g.bitmap || x < 0 || y < 0 || x >= g.boxW || y >= g.boxH) return 0;
  return g.bitmap[y * g.boxW + x];
}
