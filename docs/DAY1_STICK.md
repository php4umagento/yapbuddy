# Buy and connect a device

Your Stick can connect over [private home or office Wi-Fi](LAN.md) without exposing a public server. Read the [disclaimer](../DISCLAIMER.md) before flashing.

Try [browser setup](../README.md#start-on-this-computer) first. A device is an optional microphone, speaker and display for your running server. Buying one does not include hosting.

## Shopping list

Buy **one** board. Check the complete model name before ordering.

- **[M5Stack M5StickS3 ESP32S3 Mini IoT Dev Kit (K150)](https://shop.m5stack.com/products/m5sticks3-esp32s3-mini-iot-dev-kit)** is the default. It includes the battery and audio hardware. Choose `stick-s3` firmware. Older M5StickC, Plus and Plus2 devices are incompatible.
- **[Waveshare ESP32-S3-Touch-AMOLED-2.16](https://www.waveshare.com/product/esp32-s3-touch-amoled-2.16.htm)** has a 480 × 480 touchscreen. Choose `amoled-216` firmware. Check that the seller includes the speaker and select a battery bundle for portable use. Avoid the similarly named ESP32-C6 board.

Have a USB-C **data** cable, a computer with desktop Chrome or Edge, and a 2.4 GHz Wi-Fi network ready. See [hardware details](HARDWARE.md). The [YapBuddy regional seller guide](https://yapbuddy.com/buy) is coming soon.

## Flash and pair

Set up [HTTPS on your server](SELF_HOSTING.md#choose-a-deployment), create the owner and run `./yapbuddy doctor` before flashing. Installing the image replaces the board’s existing firmware.

For a Stick, use a DNS name reachable over Wi-Fi with HTTPS on 443 or 8443. Public firmware trusts ISRG, GTS and DigiCert Global roots. It needs network time and rejects plaintext connections. A local development certificate or localhost address will not work.

1. Plug in a Stick S3 or AMOLED 216 using a USB data cable. Use desktop Chrome or Edge.
2. Open /setup/flash and choose the matching hardware. Install the bundled image. Erasing also clears old credentials.
3. Connect Wi-Fi and send the prefilled server address over USB. Advanced settings let you override the address. Check that it belongs to your instance.

Instead of steps 1 to 3 you can run `./yapbuddy flash` on the computer the device is plugged into. It needs Python 3.10 or newer, installs `esptool` into `.venv-flash` on first use and works on macOS and Linux. It keeps saved Wi-Fi and pairing unless you choose to erase. A device without saved Wi-Fi then opens a `YapBuddy-XXXX` hotspot: join it from a phone, pick your Wi-Fi and fill in the Server fields.

4. Enter the six-digit code shown by the Stick in Devices → Add Stick. Confirm with the front button on M5StickS3 or KEY3 on Waveshare.
5. Hold the same button to talk and release to send. Repeat for another device. They share your owner profile and memories.

If no serial device appears, close other serial monitors and try a data cable. On Linux, the browser's USB access also needs OS permission: add your user to the `dialout` group (`sudo usermod -aG dialout $USER`, then log out and back in) if the port is listed but connecting fails or is denied. If the code expires, use the new code. Unlink a lost device in Devices. For firmware upgrades use the bundled USB image. Signed OTA requires the matching signing infrastructure. Private signing keys are never distributed.
