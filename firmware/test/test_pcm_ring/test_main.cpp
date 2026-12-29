/**
 * Native regression tests for Stick TTS PCM queue.
 * Run: cd firmware && pio test -e native
 */
#include <unity.h>
#include <string.h>
#include <vector>
#include "pcm_ring.h"

void setUp() {}
void tearDown() {}

void test_push_pop_preserves_bytes() {
  PcmRing q(4096);
  std::vector<uint8_t> src(3000);
  for (size_t i = 0; i < src.size(); i++) src[i] = (uint8_t)(i & 0xff);
  TEST_ASSERT_TRUE(q.push(src.data(), src.size()));
  TEST_ASSERT_EQUAL_UINT(3000, q.used());

  std::vector<uint8_t> dst(3000);
  size_t n = q.pop(dst.data(), dst.size());
  TEST_ASSERT_EQUAL_UINT(3000, n);
  TEST_ASSERT_EQUAL_UINT8_ARRAY(src.data(), dst.data(), 3000);
  TEST_ASSERT_TRUE(q.empty());
}

void test_wrap_around() {
  PcmRing q(64);
  uint8_t a[40];
  memset(a, 0x11, sizeof(a));
  TEST_ASSERT_TRUE(q.push(a, 40));
  uint8_t tmp[40];
  TEST_ASSERT_EQUAL_UINT(40, q.pop(tmp, 40));

  uint8_t b[50];
  for (size_t i = 0; i < sizeof(b); i++) b[i] = (uint8_t)i;
  TEST_ASSERT_TRUE(q.push(b, 50));
  uint8_t out[50];
  TEST_ASSERT_EQUAL_UINT(50, q.pop(out, 50));
  TEST_ASSERT_EQUAL_UINT8_ARRAY(b, out, 50);
}

void test_overflow_refuses_without_partial_write() {
  PcmRing q(32);
  uint8_t a[20];
  memset(a, 1, sizeof(a));
  TEST_ASSERT_TRUE(q.push(a, 20));
  uint8_t b[20];
  memset(b, 2, sizeof(b));
  TEST_ASSERT_FALSE(q.push(b, 20)); // would overflow
  TEST_ASSERT_EQUAL_UINT(20, q.used());
}

void test_pop_forces_even_length() {
  PcmRing q(64);
  uint8_t a[5] = {1, 2, 3, 4, 5};
  TEST_ASSERT_TRUE(q.push(a, 5));
  uint8_t out[8];
  size_t n = q.pop(out, 8);
  TEST_ASSERT_EQUAL_UINT(4, n); // left 1 byte in ring
  TEST_ASSERT_EQUAL_UINT(1, q.used());
  TEST_ASSERT_TRUE(PcmRing::isBusy(false, q.used()));
  q.dropOddTail();
  TEST_ASSERT_EQUAL_UINT(0, q.used());
  TEST_ASSERT_FALSE(PcmRing::isBusy(false, 0));
}

void test_busy_while_queued_even_if_speaker_idle() {
  // The exact 0.3.41→0.3.42 regression: DMA idle + queue full ⇒ still busy.
  TEST_ASSERT_TRUE(PcmRing::isBusy(false, 100));
  TEST_ASSERT_TRUE(PcmRing::isBusy(true, 0));
  TEST_ASSERT_TRUE(PcmRing::isBusy(true, 100));
  TEST_ASSERT_FALSE(PcmRing::isBusy(false, 0));
}

void test_burst_then_drain_lossless() {
  // Simulate Core finishing the stream early while Stick plays in realtime.
  PcmRing q(PCM_RING_CAP);
  const size_t total = 32000; // 1s @ 16kHz mono 16-bit
  std::vector<uint8_t> src(total);
  for (size_t i = 0; i < total; i++) src[i] = (uint8_t)(i * 3);
  TEST_ASSERT_TRUE(q.push(src.data(), total));

  std::vector<uint8_t> out;
  out.reserve(total);
  uint8_t chunk[4096];
  while (!q.empty()) {
    size_t n = q.pop(chunk, sizeof(chunk));
    TEST_ASSERT_TRUE(n > 0);
    out.insert(out.end(), chunk, chunk + n);
  }
  TEST_ASSERT_EQUAL_UINT(total, out.size());
  TEST_ASSERT_EQUAL_UINT8_ARRAY(src.data(), out.data(), total);
}

void test_ten_second_reply_fits_without_drop() {
  // Regression: 96 KiB queue dropped the tail of ~8–10 s replies.
  PcmRing q; // default PCM_RING_CAP
  const size_t total = 10 * 16000 * 2; // 10 s
  TEST_ASSERT_TRUE(total < q.capacity());
  std::vector<uint8_t> src(total, 0xab);
  TEST_ASSERT_TRUE(q.push(src.data(), total));
  TEST_ASSERT_EQUAL_UINT(total, q.used());
}

int main(int argc, char **argv) {
  UNITY_BEGIN();
  RUN_TEST(test_push_pop_preserves_bytes);
  RUN_TEST(test_wrap_around);
  RUN_TEST(test_overflow_refuses_without_partial_write);
  RUN_TEST(test_pop_forces_even_length);
  RUN_TEST(test_busy_while_queued_even_if_speaker_idle);
  RUN_TEST(test_burst_then_drain_lossless);
  RUN_TEST(test_ten_second_reply_fits_without_drop);
  return UNITY_END();
}
