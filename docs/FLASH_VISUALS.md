# Flash-page Stick visuals

`/setup/flash` uses the **same CSS `DeviceStick` mock as the home page** (not AI-generated photos). Setup screen text mirrors firmware English strings from `firmware/src/ui.cpp`.

## Preferred approach (current)

| Piece | Source |
|-------|--------|
| Stick body + screen chrome | `DeviceStick` (`apps/web/src/components/DeviceStick.tsx`) + `.stick*` in `globals.css` |
| Setup / pair center band | `setup` prop on `DeviceStick` (`StickSetupScreen`) |
| Flash wiring | `FlashStickPreview` in `apps/web/src/app/(app)/setup/flash/page.tsx` |
| USB-C callout photo | Removed from the flash UI — Stick mock is enough |
| Motion | USB cable `data-usb` on flash/setup steps only (not pair); boot stagger; live `serialConnected` / Wi‑Fi / Core; pair digits via `StickPairPreview`. Respect `prefers-reduced-motion`. Hooks in `apps/web/src/lib/motion.ts`. |

Do **not** regenerate cinematic WebP hero images for these steps. When firmware setup copy **or motion timings** change, update `FlashStickPreview` / `setup` (and i18n captions) together.

## Mandatory update rule

**If any of the following change, update the flash page Stick mocks (and captions) before shipping web:**

| Change | Where to edit |
|--------|----------------|
| English setup strings in `firmware/src/ui.cpp` (`drawStatusBar`, `drawCenter`, `drawCaptionStrip`) | `FlashStickPreview` props in `setup/flash/page.tsx` |
| Setup problems from `main.cpp` (`Send server URL (step 3)`, `WiFi OK — send server`, …) | Same |
| Classic theme / status colors | `.stick*` CSS + `DeviceStick` |
| USB-C / Grove anatomy photo | Re-crop `usb-c-bottom.webp` from `_ref/K150-stickS3_main-products_04.png` |
| i18n figcaptions | `flash.visual.*` in `packages/i18n` catalogs |

After UI changes: rebuild `web` and hard-refresh `/setup/flash`.

## Exact screen states (English / classic)

Version footer: use live `fwVersion` from the flash manifest (falls back to `…`).

| Step | Status left | Status color | Center | Caption |
|------|-------------|--------------|--------|---------|
| 1 firmware + 2 Wi‑Fi | `NoWiFi` | red (`down`) | SoftAP **WIFI: QR** + `YapBuddy-XXXX` / `pw …` / `192.168.4.1` | `scan QR → pick Wi‑Fi` |
| 2 slots (after Wi‑Fi) | `HomeN***` | amber (`wifi`) | `No server` / `WiFi OK — send server` | `WiFi OK — send server` |
| 3 Core | `HomeN***` | amber (`wifi`) | `No server` / `Send server URL (step 3)` | `Send server URL (step 3)` |
| 4 pair | `HomeN***` | teal (`ok`) | `YapBuddy` + `Please pair with` / `the web app` + **6-digit** code + 6-hex hw id | `Devices → enter code` |

Phone SoftAP is the default post-flash path. USB Improv and saved-network tools live under collapsed **optional** sections. **Send server URL** is a primary step only on self-host; hosted keeps an optional “resend address” disclosure (cloud Core is baked / auto-sent). Portal mock uses `setup.portal` on `DeviceStick`.

Battery while on USB: `+NN%` teal (`batteryLabel`, e.g. `+92%`).

Pair code format: `%06lu` digits (example `482917`). Hardware id: `%06X` (example `A1B2C3`).

## Hardware facts

- **One USB port:** metal USB-C on the **short bottom edge**.
- White Grove (Port.A) next to it is **not** USB — caption `flash.visual.usbPort`.
- Stick mock body matches home/landing; do not invent side USB ports in new art.

## Reference photos (optional, gitignored)

`apps/web/public/flash/_ref/` — M5 StickS3 K150 product stills. Needed only to refresh `usb-c-bottom.webp`:

```bash
# from products_04 bottom face — adjust box if M5 updates the photo
python3 - <<'PY'
from PIL import Image
im = Image.open("apps/web/public/flash/_ref/K150-stickS3_main-products_04.png")
im.crop((480, 820, 780, 1020)).save("apps/web/public/flash/usb-c-bottom.webp", "WEBP", quality=88)
PY
```

## Deprecated

