# Pairing

## Stick

Flow is **Stick → web only** (Stick has no keyboard).

1. Flash via `/setup/flash` (ESP Web Tools); inject Core URL
2. Configure Wi-Fi (Improv); optional: list/delete saved networks on the flash page over USB
3. Stick shows a **10-character pairing code** (two rows of five on the Stick S3) (and a short hardware id)
4. User types that code in web **Devices → Add Stick** (`POST /api/clients/claim-code`)
5. Stick advertises the code over WS (`pair.offer`). Claiming on Devices nudges the Stick (`pair.claimed` → “press front button”).
6. User presses Stick front button → `pair.start` → Core completes pairing (one press) → `deviceToken` in NVS

If the Stick rotates the code (`pair_invalid`), enter the **new** code on Devices again — a prior claim does not follow the rotated code.

Do not generate a code on the web for the Stick — there is nowhere to type it on-device.

Offers and claims expire after 10 minutes. The signed-in web claim binds to the active
Stick connection that advertised the code. A reconnect creates a new offer and invalidates
the previous claim. Deploy the web and Core changes together and publish compatible firmware
for new enrollments. Already paired Sticks can keep using their existing device tokens. Core also accepts the 12-character codes from firmware 0.3.118, with the same binding to the offering connection.

For deployments with separate Core replicas, route enrollment HTTP requests and device
WebSockets to the same active replica. Core refuses claims when it cannot see the active
offer. The code and connection authenticate enrollment. Genuine hardware attestation and
hardware-bound credentials require trusted provisioning.

## Claim / conflict limits

| Rule | Behavior |
|------|----------|
| **5 claims / account / 10 min** | Further `claim-code` → HTTP `429` `{ error: "too_many_claims" }` |
| **Two accounts claim the same code** | Stick `pair.start` → `pair_conflict`; live claims for that code are burned; Stick shows a new code |
| **Wrong codes over WS** | Per client IP (IPv4 as-is; IPv6 keyed as **/64**). Too many → `pair_rate_limited` |
| **Existing active hardware ID** | Revoke the existing device before pairing a replacement |

Error codes on the Stick / WS: `pair_invalid`, `pair_conflict`, `pair_rate_limited`, `pair_none`, `pair_failed`.

## Web

Login / magic link creates account + default buddy + `clients.kind=web`. No pair code. With `ALLOW_DEV_LOGIN=0` (default), Devices API needs a Better Auth session — not a forged email header.

## iOS / Android (Phase 4)

Same account login; app registers `clients.kind=ios|android` + push token. WS uses user session.

## Revoke

Devices UI → Unlink → `client.revoke` + token cleared + row removed → Stick drops to pairing on `client.revoke` or next `auth_invalid`.
