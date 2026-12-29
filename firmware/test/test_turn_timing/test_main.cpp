/**
 * Native tests for five-stage PTT timing helpers.
 * Run: cd firmware && pio test -e native
 */
#include <unity.h>
#include <string.h>
#include "turn_timing.h"

void setUp() {}
void tearDown() {}

void test_marks_are_relative_and_once() {
  TurnTiming t;
  turnTimingBegin(t, 1000);
  turnTimingMarkSent(t, 1200);
  turnTimingMarkSent(t, 1500); // ignored
  turnTimingMarkTranscript(t, 1800);
  turnTimingMarkFirstAudio(t, 2100);
  turnTimingMarkFirstSound(t, 2200);
  turnTimingMarkEnd(t, 3500);
  TEST_ASSERT_EQUAL_UINT32(200, t.sentMs);
  TEST_ASSERT_EQUAL_UINT32(800, t.transcriptMs);
  TEST_ASSERT_EQUAL_UINT32(1100, t.firstAudioMs);
  TEST_ASSERT_EQUAL_UINT32(1200, t.firstSoundMs);
  TEST_ASSERT_EQUAL_UINT32(2500, t.endMs);
}

void test_format_line_once() {
  TurnTiming t;
  turnTimingBegin(t, 100);
  turnTimingMarkSent(t, 200);
  turnTimingMarkEnd(t, 1100);
  char buf[160];
  TEST_ASSERT_TRUE(turnTimingFormat(t, buf, sizeof(buf)));
  TEST_ASSERT_NOT_NULL(strstr(buf, "sent=100"));
  TEST_ASSERT_NOT_NULL(strstr(buf, "reply_s=1.00"));
  TEST_ASSERT_FALSE(turnTimingFormat(t, buf, sizeof(buf)));
}

int main(int argc, char **argv) {
  UNITY_BEGIN();
  RUN_TEST(test_marks_are_relative_and_once);
  RUN_TEST(test_format_line_once);
  return UNITY_END();
}
