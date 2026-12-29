# Wi-Fi setup & Stick buttons

## How YapBuddy does it today

| Path | Behavior |
|---|---|
| **Primary (USB)** | **`/setup/flash`** (Chrome/Edge): ESP Web Tools install → **Improv Serial** Wi‑Fi → **Send Core URL** over USB. Up to 3 SSIDs in NVS. See [PROVISIONING.md](PROVISIONING.md). |
| **Travel / no laptop** | Stick SoftAP captive portal (`YapBuddy-XXXX` + on-screen WIFI QR): join from phone, pick/type SSID + password; optional Server fields for self-host. Release firmware already defaults Core to the cloud host. **Hold side button** when Wi‑Fi is down, or wait ~45 s with no link. |
| **Developer** | Optional `secrets.local.ini` + `scripts/flash-stick.sh` seeds slot 0 once. |
| **Reconnect** | After a successful join, Stick stores BSSID+channel per SSID for a fast `begin` next time. |

Credentials stay on device (NVS) — not uploaded to YapBuddy servers.

## Stick buttons (YapBuddy firmware)

| Control | M5Unified | Day-1 / current |
|---|---|---|
| Front | `BtnA` | Unpaired: start pair. Paired: **hold = PTT**, release = send audio. Exits diag overlay. Hard thermal: refuse PTT with “cool down”. |
| Side (left) | `BtnB` | **Click = mute**. **Double-click = power off** (deep sleep; **front button wakes**). **Hold ~0.6s** = “new topic” when online; **Wi‑Fi portal** when offline. **Triple-click (~800ms) = diagnostic overlay** (Wi‑Fi, IP, DNS, Core, battery, **temp**, fw). |
| Power / sleep | idle timers + IMU | USB: sleepy then panel off. Battery: dimmer panel, faster sleepy/off; **deep sleep after ~3 min** idle **or ~3s face-down**. **Shake** (firm, cool chip, online) → Core speaks; a hard shake can wake the panel and still speak. Soft thermal: dimmer + faster panel sleep; skip shake with “too warm” caption. Offline shake shows a short caption instead of silence. |
| Face art | still JPEGs | Stick draws idle/talk/happy/sad/blink/sleepy from `firmware/src/faces/`. |

## Waveshare AMOLED 2.16 buttons

Same actions as Stick, different controls. **+/KEY** (KEY3) or a screen hold is the front button: pair, hold-to-talk, diag theme cycle, deep-sleep wake. **BOOT** is the side button: mute, double-click sleep, triple-click diag, hold for new topic or the Wi‑Fi portal. **PWR** stays the hardware power key. IMU shake, pickup, and face-down sleep use the same thresholds as Stick.

Not yet: screen tiles (weather/notes). (First-party mail drafts killed — use agent backends.)

## Latency note

Low first-word latency comes from **streaming STT while you still hold PTT**. Stick and web both stream PCM16 during the hold into Deepgram live when configured; batch STT remains the fallback. Stick replies get cavity EQ and chunked WS frames. Captions are sent up-front and paced on-device from play start.
