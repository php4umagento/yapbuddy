/**
 * Native tests for SoftAP credential / WIFI: QR helpers.
 * Run: cd firmware && pio test -e native
 */
#include <unity.h>
#include <string.h>
#include "wifi_portal_cred.h"

void setUp() {}
void tearDown() {}

void test_pass_stable_and_hex8() {
  char a[9], b[9];
  wifiPortalDerivePass(0xAABBCCDDEEFFull, a);
  wifiPortalDerivePass(0xAABBCCDDEEFFull, b);
  TEST_ASSERT_EQUAL_STRING(a, b);
  TEST_ASSERT_EQUAL(8, (int)strlen(a));
  for (int i = 0; i < 8; i++) {
    char c = a[i];
    TEST_ASSERT_TRUE((c >= '0' && c <= '9') || (c >= 'A' && c <= 'F'));
  }
}

void test_pass_differs_by_mac() {
  char a[9], b[9];
  wifiPortalDerivePass(0x111111111111ull, a);
  wifiPortalDerivePass(0x222222222222ull, b);
  TEST_ASSERT_TRUE(strcmp(a, b) != 0);
}

void test_ap_suffix_four_hex() {
  char s[5];
  wifiPortalDeriveApSuffix(0x123456789ABCull, s);
  TEST_ASSERT_EQUAL_STRING("9ABC", s);
}

void test_wifi_qr_payload() {
  char out[96];
  TEST_ASSERT_TRUE(wifiPortalBuildWifiQr("YapBuddy-1A2B", "A1B2C3D4", out, sizeof(out)));
  TEST_ASSERT_EQUAL_STRING("WIFI:T:WPA;S:YapBuddy-1A2B;P:A1B2C3D4;;", out);
  TEST_ASSERT_FALSE(wifiPortalBuildWifiQr("", "A1B2C3D4", out, sizeof(out)));
  TEST_ASSERT_FALSE(wifiPortalBuildWifiQr("YapBuddy-1A2B", "A1B2C3D4", out, 8));
}

int main(int argc, char **argv) {
  UNITY_BEGIN();
  RUN_TEST(test_pass_stable_and_hex8);
  RUN_TEST(test_pass_differs_by_mac);
  RUN_TEST(test_ap_suffix_four_hex);
  RUN_TEST(test_wifi_qr_payload);
  return UNITY_END();
}
