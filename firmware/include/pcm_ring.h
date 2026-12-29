#pragma once

/**
 * Host-testable PCM16 byte ring for Stick TTS downlink.
 * audio.cpp owns the speaker; this only stores/returns bytes.
 *
 * Invariant (regression): playback is "busy" while the ring has data OR the
 * DMA speaker is active — never re-arm the mic while used() > 0.
 */

#include <stddef.h>
#include <stdint.h>

#ifndef PCM_RING_CAP
// ~12 s @ 16 kHz mono PCM16. Core streams faster than realtime; 96 KiB (~3 s)
// overflowed and silently dropped the sentence tail.
#define PCM_RING_CAP (384 * 1024)
#endif

class PcmRing {
 public:
  explicit PcmRing(size_t cap = PCM_RING_CAP);
  ~PcmRing();

  PcmRing(const PcmRing &) = delete;
  PcmRing &operator=(const PcmRing &) = delete;

  bool ensure();
  void clear();
  size_t capacity() const { return cap_; }
  size_t used() const { return used_; }
  bool empty() const { return used_ == 0; }

  /** Push bytes; false if would overflow (nothing written). */
  bool push(const uint8_t *data, size_t len);
  /** Pop up to len bytes (forced even); returns bytes copied. */
  size_t pop(uint8_t *dst, size_t len);
  /** Drop a stray odd byte so isBusy cannot stick forever (pop is even-only). */
  void dropOddTail();

  /**
   * True if speaker DMA is active OR queued PCM remains.
   * Tail-garble bug: checking only DMA let mic re-arm mid-queue.
   */
  static bool isBusy(bool speakerPlaying, size_t queuedBytes) {
    return speakerPlaying || queuedBytes > 0;
  }

 private:
  uint8_t *buf_;
  size_t cap_;
  size_t r_;
  size_t w_;
  size_t used_;
};
