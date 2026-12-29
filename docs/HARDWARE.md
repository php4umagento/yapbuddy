# Hardware

## M5StickS3 (SKU K150)

**Default / shipping board.**

| Spec | Value |
|---|---|
| SoC | ESP32-S3-PICO-1-N8R8 |
| Flash / PSRAM | 8 MB / 8 MB |
| Display | ST7789P3 135×240 |
| Audio | ES8311 + MEMS mic + AW8737 + 8Ω 1W speaker |
| IR | TX + RX onboard |
| IMU | BMI270 |
| Battery | ~250 mAh |
| Size / weight | 48×24×15 mm / ~20 g |

## Limits

- Speaker: firmware uses **max (255)** on USB / charging, **~85% (217)** on battery. Higher on battery can brownout-reboot the Stick (AW8737 + small cell).
- Display: brightness **128** on USB, **48** on battery (readable faces, much less backlight draw). Status bar shows `+NN%` (teal) while charging / on USB; red under ~20% on battery. At ≥96% (practical charger top ~4.15 V) the bar shows `+full` / `~full` instead of a stuck mid‑90s %. Battery % uses a LiPo voltage curve (`battery.h`) — not M5’s linear map that clamped ~4.10 V to 100%. Diag / heartbeats still report the numeric %.
- IMU (BMI270): pick-up wakes panel; shake → `client.motion`; face-down (~Z ≤ −0.75 g for ~3s on battery) → deep sleep.
- No battery-backed RTC — after pair Core sends `time.sync` (UTC + offset for Account quiet-hours timezone). Stick also NTP-syncs UTC on Wi‑Fi; status bar shows **local** HH:MM in that timezone.

Official docs: https://docs.m5stack.com/en/core/StickS3

## Waveshare ESP32-S3-Touch-AMOLED-2.16

Second catalog model (`amoled-216`). Same YapBuddy protocol as Stick; different panel, audio, and buttons.

| Spec | Value |
|---|---|
| SoC | ESP32-S3R8 |
| Flash / PSRAM | 16 MB / 8 MB OPI |
| Display | 2.16″ CO5300 AMOLED 480×480 QSPI |
| Touch | CST9220 |
| Audio | ES8311 speaker + ES7210 dual mics, PA on GPIO46 |
| IMU | QMI8658 |
| PMU | AXP2101 |
| Buttons | KEY3 GPIO18 = PTT / pair (touch also holds PTT); BOOT = Stick side-button actions |

Faces scale from the Stick 135×178 JPEGs. No battery reports as unknown, not 0%. Flash/OTA use the same 8 MB dual-slot map as Stick; the extra 8 MB stays unused. Deep sleep wakes on KEY3.

Bench: `DEVICE_MODEL=amoled-216 ./scripts/flash-stick.sh`

Official docs: https://docs.waveshare.com/ESP32-S3-Touch-AMOLED-2.16
