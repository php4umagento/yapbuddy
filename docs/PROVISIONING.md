# Provisioning

## From the terminal

`./yapbuddy flash [stick-s3|amoled-216]` writes the bundled images over USB (macOS and Linux, Python 3.10+). It keeps saved Wi-Fi and pairing unless you pass `--erase`. A device without saved Wi-Fi then opens its setup hotspot; fill in the Server fields there with your own host. See [the device guide](DAY1_STICK.md#flash-and-pair).

## Flasher page (`/setup/flash`) — primary

Owners can use the bundled release images by following [the device guide](DAY1_STICK.md#flash-and-pair). Continue below for firmware development.

Uses [ESP Web Tools](https://esphome.github.io/esp-web-tools/) in Chrome/Edge:

1. On the Mac: `./scripts/prepare-web-flash.sh` (patch-bumps [`firmware/VERSION`](../firmware/VERSION) once, then builds every board into `apps/web/public/firmware/{deviceModel}/` — `stick-s3/` and `amoled-216/`). `DEVICE_MODEL=amoled-216` builds one board only. Use `--no-bump` to rebuild the same version; `--bump minor` / `--bump major` for larger changes. Manifest URL is `/firmware/{deviceModel}/manifest.json` (not `/files/…`, which is MinIO); `/setup/flash?model=amoled-216` picks the board.
2. Open `/setup/flash`:
   - Enter the trusted HTTPS hostname and port for [your self-host installation](SELF_HOSTING.md#choose-a-deployment).
3. Connect USB StickS3 → **Connect & install**
4. ESP Web Tools **Improv** asks for 2.4 GHz Wi‑Fi (SSID/password stay on device)
5. **Core URL** — check the HTTPS hostname and port, then choose **Send server address**. Stick stores host/port in NVS and opens `/ws`.
6. Pair on `/devices`

Up to **3 Wi‑Fi networks** are kept in NVS. Run Improv again (same flash page or [improv-wifi.com](https://www.improv-wifi.com/)) to add home / office / hotspot.

### Starting Stick language

Step 1 has a **Stick language** select (default = page locale, remembered in `localStorage`). It sends `YBLANG lang=<code>` over Web Serial automatically whenever USB connects to firmware 0.3.108+, and **Set on Stick** sends it on demand (opening USB briefly, then releasing it for Install/Improv). Use it when flashing a unit for a buyer in another country — the Stick shows Wi‑Fi / pairing screens in that language from first boot.

This is only the **unpaired chrome** language (NVS `lang`). After pairing, `session.welcome` writes the buddy's `speakingLanguage` over it; it does not change the account or buddy. See [I18N.md](I18N.md).

Serial protocol (line-based, 115200, same channel as `YBCFG`):

| Send | Reply |
|---|---|
| `YBLANG` | `YBLANG lang=<current>` (empty = English default) |
| `YBLANG lang=pl` | `YBLANG lang=pl` |
| `YBLANG lang=xx` | `YBLANG err=unsupported` |

Accepted: `en` `en-GB` `en-US` `en-CA` `pl` `fr` `fr-CA` `es` `es-MX` `hi` (stored as the Core speaking code, e.g. `es` → `es-MX`). Stick chrome strings exist for en / pl / fr / es; `hi` keeps English chrome with the Devanagari caption font.

Firmware holds no account secrets — only Wi‑Fi slots, Core URL, and (after pair) device token in NVS. Set the server address to your own instance during provisioning.

## Developer shortcut (optional)

```bash
cp firmware/secrets.local.ini.example firmware/secrets.local.ini
./scripts/flash-stick.sh --monitor
```

Seeds one SSID + Core host into NVS via build flags. Prefer `/setup/flash` for normal use.

Starting language: `./scripts/flash-stick.sh --lang pl` (or `[stick] lang = pl` in `secrets.local.ini`) bakes `STICK_LANG` (seeds an empty NVS `lang`) and then sends `YBLANG` so it also replaces a language left from an earlier pairing.

Any already-flashed Stick (release or dev, 0.3.108+), no rebuild:

```bash
.venv-pio/bin/python scripts/stick-lang.py pl            # auto-detect USB port
.venv-pio/bin/python scripts/stick-lang.py es /dev/cu.usbmodem101
.venv-pio/bin/python scripts/stick-lang.py --get
```

## SoftAP fallback

After a fresh flash (no saved Wi‑Fi), SoftAP + on-screen **WIFI:** QR opens immediately. Otherwise: hold the side button while offline, or wait ~45 s after a link drop. Phone joins `YapBuddy-XXXX` → captive page → pick 2.4 GHz Wi‑Fi. Optional **Server** fields override Core (self-host / staging); cloud units can leave them alone (baked default). Improv Serial on `/setup/flash` remains the primary USB path.

## Retail units

Factory-flashed same firmware; first boot requires Wi‑Fi (Improv) + Core URL + pair before talk. One image for every market — set the buyer's starting language per unit with `scripts/stick-lang.py <code>` (or the flash page select) before boxing.
