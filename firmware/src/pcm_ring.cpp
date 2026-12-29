#include "pcm_ring.h"
#include <stdlib.h>
#include <string.h>
#if defined(ESP32)
#include <esp_heap_caps.h>
#endif

PcmRing::PcmRing(size_t cap) : buf_(nullptr), cap_(cap), r_(0), w_(0), used_(0) {}

PcmRing::~PcmRing() {
#if defined(ESP32)
  heap_caps_free(buf_);
#else
  free(buf_);
#endif
  buf_ = nullptr;
}

bool PcmRing::ensure() {
  if (buf_) return true;
#if defined(ESP32)
  // Prefer PSRAM for the large TTS backlog; fall back to internal.
  buf_ = (uint8_t *)heap_caps_malloc(cap_, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (!buf_) buf_ = (uint8_t *)heap_caps_malloc(cap_, MALLOC_CAP_8BIT);
#else
  buf_ = (uint8_t *)malloc(cap_);
#endif
  if (!buf_) return false;
  r_ = w_ = used_ = 0;
  return true;
}

void PcmRing::clear() {
  r_ = w_ = used_ = 0;
}

bool PcmRing::push(const uint8_t *data, size_t len) {
  if (!len || !data) return false;
  if (!ensure()) return false;
  if (used_ + len > cap_) return false;
  size_t first = cap_ - w_;
  if (first > len) first = len;
  memcpy(buf_ + w_, data, first);
  if (len > first) memcpy(buf_, data + first, len - first);
  w_ = (w_ + len) % cap_;
  used_ += len;
  return true;
}

size_t PcmRing::pop(uint8_t *dst, size_t len) {
  if (!dst || !buf_) return 0;
  if (len > used_) len = used_;
  len -= (len & 1); // PCM16 alignment
  if (!len) return 0;
  size_t first = cap_ - r_;
  if (first > len) first = len;
  memcpy(dst, buf_ + r_, first);
  if (len > first) memcpy(dst + first, buf_, len - first);
  r_ = (r_ + len) % cap_;
  used_ -= len;
  return len;
}

void PcmRing::dropOddTail() {
  if (used_ != 1 || !buf_) return;
  r_ = (r_ + 1) % cap_;
  used_ = 0;
}
