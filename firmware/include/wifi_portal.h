#pragma once

#include <Arduino.h>

/** Phone captive portal to add a travel / hotspot SSID (keeps Improv for USB). */
bool wifiPortalActive();
/** True while the phone join is in progress or the success page is still up. */
bool wifiPortalJoinBusy();
/** Start SoftAP + captive DNS + live portal. No-op if already up. */
void wifiPortalStart();
void wifiPortalStop();
/** DNS + HTTP + join poll; call every loop while active. */
void wifiPortalLoop();
/** SoftAP SSID currently advertised (empty if inactive). */
String wifiPortalApName();
/** SoftAP WPA password (empty if inactive). */
String wifiPortalApPass();
/** `WIFI:T:WPA;…` payload for on-screen QR (empty if inactive). */
String wifiPortalWifiQr();
/** SoftAP IPv4 string (usually 192.168.4.1). */
String wifiPortalApIp();
