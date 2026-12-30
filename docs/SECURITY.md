# Privacy and security

## Installation checklist

- [ ] Start with [local mode](../README.md#start-on-this-computer) if you only need a browser on this computer. Keep port 8080 on loopback.
- [ ] Create the owner with a unique password, run `./yapbuddy seal`, then run `./yapbuddy doctor` and check for exactly one owner. In a private browser window, verify that opening `/server` requires sign-in.
- [ ] Enter the setup token only in your server’s Account form over loopback or trusted HTTPS. Keep `deploy/.env` readable only by the operator (`chmod 600 deploy/.env`). Never share the setup token, keys, environment file or backups in support requests.
- [ ] For [private LAN use](LAN.md), allow HTTPS only from trusted clients, keep port forwarding off and verify the site is unreachable from outside.
- [ ] For public use, follow [HTTPS setup](SELF_HOSTING.md#choose-a-deployment). With automatic HTTPS, forward only TCP 80 and 443 to Caddy for YapBuddy. With an existing proxy, keep the app on loopback. Verify the final HTTPS address in a browser without bypassing certificate warnings.
- [ ] Leave developer login and private webhook access disabled. Set provider spending controls and a daily turn limit in Server. Review the data destinations below before connecting integrations.
- [ ] Run `./yapbuddy backup`. Store the unencrypted archive on encrypted storage off the server. [Test restoration and apply updates](SELF_HOSTING.md#operations) regularly.

## Access and data

Use a single trusted owner. Anyone with Docker or server access can reset the owner password and read server data. Protect deploy/.env and backups. Run ./yapbuddy seal after creating your owner. Keep developer login and speech logging off. The optional administrator bypass is disabled unless configured. Avoid setting ADMIN_API_SECRET.

| Data | Destination |
|---|---|
| Memories, ledger, device metadata and conversation history | Your PostgreSQL database |
| Audio | Selected transcription endpoint |
| Transcript, context, profile and relevant memory | Configured language model or agent |
| Spoken response | Selected voice provider |
| Moderation requests | OpenAI when its key is active |
| Search queries and weather location | Optional search provider and weather service |
| Product telemetry | Off by default |

Browser-saved voice keys are encrypted at rest. Environment keys and agent credentials require filesystem and database protection. A backup contains both configuration and data. Do not share it. Operational logs and recent turn diagnostics are separate from product telemetry.

Manage memory in Account. Export or delete account data under Access. Provider retention and backup copies are separate. Treat all paired Sticks as trusted devices sharing one owner. Unlink lost devices immediately. Use HTTPS outside loopback. Keep WEBHOOK_ALLOW_PRIVATE disabled. Only configure agent endpoints you trust.

See [recovery and updates](SELF_HOSTING.md#operations).
