/**
 * Native tests for battery diagnostic trail.
 * Run: cd firmware && pio test -e native
 */
#include <unity.h>
#include <cstring>
#include "battery_trail.h"

void setUp() {}
void tearDown() {}

void test_push_overwrites_oldest() {
  BatteryTrail t;
  for (int i = 0; i < (int)t.capacity() + 3; i++) {
    t.push((uint32_t)i, 3800 + i, i % 101, i % 2 == 0, 40.0f + (float)(i % 10));
  }
  TEST_ASSERT_EQUAL_UINT(t.capacity(), t.count());

  uint32_t first = 0;
  uint32_t last = 0;
  size_t n = 0;
  t.forEach([&](const BatteryTrailSample &s) {
    if (n == 0) first = s.uptimeS;
    last = s.uptimeS;
    n++;
    return true;
  });
  TEST_ASSERT_EQUAL_UINT(t.capacity(), n);
  TEST_ASSERT_EQUAL_UINT(3, first);  // first three overwritten
  TEST_ASSERT_EQUAL_UINT((uint32_t)(t.capacity() + 2), last);
}

void test_dump_csv_header_and_nan_temp() {
  BatteryTrail t;
  float nanTemp;
  {
    const uint32_t bits = 0x7fc00000u;  // quiet NaN
    memcpy(&nanTemp, &bits, sizeof(nanTemp));
  }
  t.push(10, 3900, 70, true, nanTemp);
  t.push(40, 3850, 65, false, 48.5f);

  char lines[4][48];
  size_t n = 0;
  t.dumpCsv([&](const char *line) {
    if (n < 4) {
      strncpy(lines[n], line, sizeof(lines[0]) - 1);
      lines[n][sizeof(lines[0]) - 1] = '\0';
      n++;
    }
  });

  TEST_ASSERT_TRUE(n >= 3);
  TEST_ASSERT_EQUAL_STRING("t_s,mv,pct,chg,chip_c", lines[0]);
  TEST_ASSERT_EQUAL_STRING("10,3900,70,1,", lines[1]);
  TEST_ASSERT_EQUAL_STRING("40,3850,65,0,48.5", lines[2]);
}

int main(int, char **) {
  UNITY_BEGIN();
  RUN_TEST(test_push_overwrites_oldest);
  RUN_TEST(test_dump_csv_header_and_nan_temp);
  return UNITY_END();
}
