#include "stick_id.h"

#include <esp_mac.h>

uint64_t stickEfuseMac() {
  uint8_t mac[6] = {0, 0, 0, 0, 0, 0};
  if (esp_read_mac(mac, ESP_MAC_WIFI_STA) == ESP_OK) {
    uint64_t v = 0;
    for (int i = 0; i < 6; i++) v = (v << 8) | mac[i];
    if (v) return v;
  }
  return ESP.getEfuseMac();
}

String stickHardwareId() {
  uint8_t mac[6] = {0, 0, 0, 0, 0, 0};
  (void)esp_read_mac(mac, ESP_MAC_WIFI_STA);
  uint32_t id = ((uint32_t)mac[3] << 16) | ((uint32_t)mac[4] << 8) | mac[5];
  if (!id) id = ((uint32_t)mac[0] << 16) | ((uint32_t)mac[1] << 8) | mac[2];
  if (!id) {
    uint64_t e = stickEfuseMac();
    id = (uint32_t)(e & 0xFFFFFF);
    if (!id) id = (uint32_t)((e >> 24) & 0xFFFFFF);
  }
  char buf[7];
  snprintf(buf, sizeof(buf), "%06X", (unsigned)(id & 0xFFFFFF));
  return String(buf);
}
