# YapBuddy

Talk to a personal AI companion in your browser or on a handheld device. One owner can pair several devices that share a profile and memories.

- **Self-host for free** on your computer or server. You provide the AI services and pay any provider or server costs. You can try the browser experience before buying hardware.
- **Prefer paid hosting?** We plan to offer managed hosting at [YapBuddy.com](https://yapbuddy.com/). [Hosted plans](https://yapbuddy.com/pricing) and our [device shopping guide](https://yapbuddy.com/buy) are coming soon. Self-hosting works independently of those services.

## Where can I run it?

**You can use Sticks at home or in the office without making the server public.** The server stays on your network. Sticks need Wi-Fi access to the server and a trusted HTTPS hostname. Cloud AI providers still receive requests if you enable them.

| Where you want to use it | Start here |
|---|---|
| Browser on this computer | [Local setup below](#start-on-this-computer) |
| Sticks and browsers on a private LAN | [Private LAN setup](docs/LAN.md) with internal DNS and a trusted HTTPS proxy. No router port forwarding. |
| Away from your network | Use a private network route or [deploy a public HTTPS server](docs/SELF_HOSTING.md#choose-a-deployment). |

> **Before installing** — Self-hosted YapBuddy is provided **as is**, without warranty. To the fullest extent permitted by law, Php4u Ltd disclaims liability for losses arising from its use. You operate the system and are responsible for access, backups and provider charges. Read the [disclaimer](DISCLAIMER.md) and [license](LICENSE).

## Start on this computer

1. Install [Docker with Compose v2](https://docs.docker.com/engine/install/) and start Docker. Use Bash on macOS or Ubuntu and install curl and OpenSSL. On Windows, use a WSL2 Linux terminal with Docker integration.
2. In a Git checkout, open a terminal in the repository root and run the following.

```bash
./yapbuddy setup local
```

3. If you downloaded the ZIP, extract the whole archive and open a terminal in the folder containing `yapbuddy`. Use Bash so the command works even if extraction removed executable permissions.

```bash
bash ./yapbuddy setup local
```

The first build downloads dependencies and can take several minutes. Local mode listens on `127.0.0.1:8080`. For guided setup or to resume an interrupted installation, run `./yapbuddy wizard`. On a ZIP installation, prefix subsequent `./yapbuddy` commands with `bash`.

4. Open [Create your owner account](http://localhost:8080/account). Enter your email, a unique password and the private setup token printed in the terminal.
5. Remove the setup token and check that the server reports one owner.

```bash
./yapbuddy seal
./yapbuddy doctor
```

6. Sign in again if prompted. In [Server](http://localhost:8080/server), add an OpenAI API key, save it and choose **Test providers**. The three test requests can incur charges. Set a daily turn limit. You can also [connect local AI services](docs/SELF_HOSTING.md#providers).
7. Choose a buddy, open **Talk** and allow microphone access. Say hello and listen for the reply.

Use `./yapbuddy stop` to pause the server and `./yapbuddy start` to resume. `./yapbuddy flash` writes the firmware to a device plugged into this computer, `./yapbuddy logs -f` follows the logs and `./yapbuddy uninstall` deletes the installation and its data. If setup fails, run `./yapbuddy doctor` and see [troubleshooting](docs/SELF_HOSTING.md#troubleshooting).

## Which device should I buy?

**Browser only** — use your computer’s microphone and speakers. No board is required.

**Handheld** — pick one of these exact models. Both need 2.4 GHz Wi-Fi, a USB-C data cable for setup and a running server reachable over trusted HTTPS. For private Wi-Fi, use [LAN setup](docs/LAN.md). Browser-only mode listens on localhost.

| Board and manufacturer store | Why choose it |
|---|---|
| [M5Stack M5StickS3, SKU K150](https://shop.m5stack.com/products/m5sticks3-esp32s3-mini-iot-dev-kit) | Recommended first device. Compact, built-in battery, microphone, and speaker. |
| [Waveshare ESP32-S3-Touch-AMOLED-2.16](https://www.waveshare.com/product/esp32-s3-touch-amoled-2.16.htm) | Larger round touchscreen. Check the battery option if you want portable use. |

Read the [shopping and flashing guide](docs/DAY1_STICK.md) before ordering. The bundled firmware targets these two boards only.

## Before connecting a device or opening network access

Follow the [security checklist](docs/SECURITY.md) and [HTTPS setup](docs/SELF_HOSTING.md#choose-a-deployment). Keep `deploy/.env` private. Run `./yapbuddy backup` and store the **unencrypted** archive on encrypted storage. See [backup, restore and updates](docs/SELF_HOSTING.md#operations) for both downloaded and cloned copies.

[All documentation](docs/README.md)

## License

YapBuddy is source available under [FSL-1.1-ALv2](LICENSE). Licensor is Php4u Ltd, trading as YapBuddy. See [TRADEMARK.md](TRADEMARK.md). The character artwork is reserved and not covered by that license. The Hermes and OpenClaw plugins in `integrations/` are MIT licensed.
