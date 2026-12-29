/**
 * Caption bands must fit the panel and leave the footer clear.
 * Run: cd firmware && pio test -e native
 */
#include <unity.h>
#include "ui_layout.h"

void setUp() {}
void tearDown() {}

void test_stick_layout_preserves_caption_rows() {
  YbUiLayout classic = ybUiLayout(135, 240, 1, false);
  TEST_ASSERT_EQUAL(18, classic.statusH);
  TEST_ASSERT_EQUAL(51, classic.captionH);
  TEST_ASSERT_EQUAL(240, classic.statusH + classic.captionH + classic.faceDrawH);
  TEST_ASSERT_EQUAL(2, classic.captionRows);
  TEST_ASSERT_EQUAL(14, classic.captionPitch);

  YbUiLayout heavy = ybUiLayout(135, 240, 1, true);
  TEST_ASSERT_EQUAL(89, heavy.captionH);
  TEST_ASSERT_EQUAL(240, heavy.statusH + heavy.captionH + heavy.faceDrawH);
  TEST_ASSERT_EQUAL(3, heavy.captionRows);
  TEST_ASSERT_EQUAL(16, heavy.captionPitch);
}

void test_amoled_captions_fit_above_footer() {
  const int w = 480;
  const int h = 480;
  const int scale = 3;
  const int lineH = 13 * scale;
  YbUiLayout classic = ybUiLayout(w, h, scale, false);
  TEST_ASSERT_EQUAL(3, classic.captionRows);
  TEST_ASSERT_TRUE(classic.statusH + classic.captionH + classic.faceDrawH <= h);

  const int captionTop = h - classic.captionH;
  const int lastY = captionTop + 4 * scale + (classic.captionRows - 1) * classic.captionPitch;
  TEST_ASSERT_TRUE(lastY + lineH <= h - ybUiFooterH(scale));

  YbUiLayout heavy = ybUiLayout(w, h, scale, true);
  TEST_ASSERT_EQUAL(4, heavy.captionRows);
  const int heavyTop = h - heavy.captionH;
  const int heavyLast = heavyTop + 4 * scale + (heavy.captionRows - 1) * heavy.captionPitch;
  TEST_ASSERT_TRUE(heavyLast + lineH <= h - ybUiFooterH(scale));
  TEST_ASSERT_TRUE(heavy.statusH + heavy.captionH < h);
}

void test_amoled_pairing_reserves_space_for_two_large_code_rows() {
  const int scale = 3;
  const int fontHeight = 17;
  const auto layout = ybUiLayout(480, 480, scale, true, true);
  TEST_ASSERT_EQUAL(2, layout.captionRows);
  TEST_ASSERT_TRUE(layout.captionPitch >= fontHeight * (scale - 1));
  const int labelHeight = fontHeight * (scale - 1);
  const int spacing = 4 * scale;
  const int codeSpace = layout.faceDrawH - 2 * labelHeight - 3 * spacing - scale;
  TEST_ASSERT_TRUE(codeSpace >= 2 * fontHeight * 4 + 3 * scale);
  TEST_ASSERT_EQUAL(480, layout.statusH + layout.faceDrawH + layout.captionH);
}

void test_footer_fits_both_fonts() {
  for (int scale = 1; scale <= 3; scale += 2) {
    const int screenHeight = scale == 1 ? 240 : 480;
    for (int fontHeight = 16; fontHeight <= 17; ++fontHeight) {
      const int lineHeight = fontHeight * scale;
      const int textY = ybUiFooterTextY(screenHeight, scale, lineHeight);
      TEST_ASSERT_TRUE(textY >= screenHeight - ybUiFooterH(scale) + scale);
      TEST_ASSERT_EQUAL(screenHeight - 2 * scale, textY + lineHeight);
    }
  }
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_stick_layout_preserves_caption_rows);
  RUN_TEST(test_amoled_captions_fit_above_footer);
  RUN_TEST(test_amoled_pairing_reserves_space_for_two_large_code_rows);
  RUN_TEST(test_footer_fits_both_fonts);
  return UNITY_END();
}
