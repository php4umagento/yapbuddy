# Run your own YapBuddy

New installation? Start with the [prerequisites and browser walkthrough](../README.md#start-on-this-computer). For remote access read the [security checklist](SECURITY.md) and choose a mode below before running the installer. [Paid hosting on YapBuddy.com](https://yapbuddy.com/) is coming soon.

## Choose a deployment

Run one command from the repository root. Docker builds the application on the first run. The installer creates a private `deploy/.env` with unique credentials and a Compose project name. Rerunning the same mode preserves it. A mode or hostname mismatch stops setup. Existing scripts can keep using `./setup.sh` with their existing arguments.

| Situation | First install | Access |
|---|---|---|
| Try in a browser on this computer | `./yapbuddy setup local` | http://localhost:8080 |
| [Private home or office LAN](LAN.md) | `./yapbuddy setup lan buddy.example.org` | Your LAN-only HTTPS proxy forwards to loopback. No public access needed. |
| Public DNS name pointing at this host | `./yapbuddy setup domain buddy.example.org` | Caddy manages HTTPS on ports 80 and 443 |
| Existing HTTPS proxy on this host | `./yapbuddy setup proxy buddy.example.org` | Proxy to http://127.0.0.1:8080 including WebSocket upgrades |

Run `./yapbuddy wizard` in a terminal to choose a mode or resume setup. In an extracted archive, prefix commands with `bash`, for example `bash ./yapbuddy setup local`.

Replace `buddy.example.org` with your own hostname. For domain mode, point DNS at this host and allow inbound TCP 80 and 443 to Caddy. For all HTTPS modes, open `https://buddy.example.org/account` using your own hostname. Complete [first login](#first-login), run `./yapbuddy doctor`, then [connect a device](DAY1_STICK.md).

For a home network use split DNS and an existing proxy with a trusted certificate. Route the whole origin including /api and /ws. Keep the external host header. Leave database, object storage, Redis and Core ports private. Local mode deliberately listens on loopback. For a remote browser trial use an SSH tunnel to port 8080.

To move an existing installation to a [private LAN](LAN.md#start-and-verify), follow that guide. To move a local installation to a public domain, back up, run `./yapbuddy stop`, then edit deploy/.env. Set `APP_URL=https://buddy.example.org`, `CORE_URL=wss://buddy.example.org/ws` and `SELFHOST_INSTALL_MODE=domain`. For Caddy-managed HTTPS also set EDGE_BIND=0.0.0.0:80 and CADDY_SITE=buddy.example.org. Keep the project name and credentials. Run `./yapbuddy start`.

## First login

Go to `/account` on your server and enter your email, a unique password and the setup token from your private terminal. No SMTP is required. If you left setup early, run `./yapbuddy wizard` again. For headless setup, read `OWNER_BOOTSTRAP_TOKEN` in `deploy/.env` privately. Run `./yapbuddy seal` once to remove it, then run `./yapbuddy doctor` to verify that the server sees one owner. No public registration is available. The owner is the administrator.

## Providers

Open /server. One OpenAI API key covers transcription, conversation and speech. Deepgram and ElevenLabs are optional speech overrides. Environment values are the defaults. Browser settings are encrypted using a key derived from BETTER_AUTH_SECRET. Keep that secret stable. Remove browser overrides before rotating it. Check provider balances and restrict spend with the provider.

**Test providers** sends silence, a brief text prompt and a synthesis request. Check each result and test the microphone in Talk. Simulated replies require explicitly setting VOICE_MOCK=1 in deploy/.env. Restart after environment changes with `./yapbuddy start`.

For OpenAI-compatible local endpoints, remove cloud voice keys and set the following in deploy/.env. Substitute reachable names and installed models. Ollama supplies the chat endpoint only. The other two services must provide the indicated audio APIs.

```dotenv
LOCAL_AI_URL=http://ollama:11434/v1
LOCAL_CHAT_MODEL=llama3.2
LOCAL_STT_URL=http://speech:8000/v1
LOCAL_STT_MODEL=whisper-1
LOCAL_TTS_URL=http://speech:8000/v1
LOCAL_TTS_MODEL=tts-1
LOCAL_TTS_VOICE=alloy
```

Use service names on a shared Docker network, or a host address reachable from Core. These services are not bundled. LOCAL_STT_URL and LOCAL_TTS_URL default to LOCAL_AI_URL. The gateway must support /chat/completions with tools, multipart /audio/transcriptions and /audio/speech returning WAV. LOCAL_AI_KEY, when set, is sent to all three endpoints. Use only trusted endpoints. Local mode skips OpenAI moderation. Search, weather and agents can still use external services.

The owner can pause new conversations or set daily and monthly turn limits. Zero means unlimited. Counters use UTC and include submitted attempts and proactive check-ins. These are conversation controls, not a provider billing guarantee. Set proactive frequency to zero in Account to stop check-ins.

## Operations

| Command | Purpose |
|---|---|
| `./yapbuddy doctor` | Check containers, database, owner count, public origin, and whether this computer is ready to flash a device |
| `./yapbuddy reset-password` | Set a new owner password on the host and expire sessions |
| `./yapbuddy backup` | Save configuration, PostgreSQL and object data under backups/ |
| `./yapbuddy restore /absolute/path/archive.tar.gz` | Restore into a fresh checkout with no deploy/.env |
| `./yapbuddy update` | For Git source installs, back up, fast-forward the checkout, rebuild and check health |
| `./yapbuddy stop` | Stop services while keeping data |
| `./yapbuddy start` | Start or apply configuration changes |
| `./yapbuddy restart` | Stop and start the configured services |
| `./yapbuddy status` | Show the configured project's containers |
| `./yapbuddy logs [-f]` | Inspect recent service logs, `-f` to follow |
| `./yapbuddy flash` | Write the bundled firmware to a device on USB. See [the device guide](DAY1_STICK.md#flash-and-pair) |
| `./yapbuddy version` | Show the installed version |
| `./yapbuddy uninstall` | Delete the containers and **all data** after you type the project name. Back up first |

Backups contain credentials and private content. Archives are compressed, **unencrypted** and owner-readable. Keep them on encrypted storage, copy them off the host, restrict access and set a retention policy. Only restore trusted archives. Backups briefly stop object storage. Avoid changing firmware during the backup. Redis queues and Caddy certificates are recreated.

For nightly backups add a cron entry with the correct absolute path and an environment where Docker is available.

```cron
15 3 * * * cd /srv/yapbuddy && ./yapbuddy backup
```

**Downloaded ZIP or tarball** — the source update command requires Git. Run `./yapbuddy backup`, note the absolute archive path and run `./yapbuddy stop`. Extract the new version into a separate directory. In that directory run `bash ./yapbuddy restore /absolute/path/archive.tar.gz` using your backup path. Restore starts the new installation using the configuration in the backup. Run `./yapbuddy doctor` and verify login, memories and devices. Keep the old folder and volumes until verified. To roll back, stop the new installation and run `./yapbuddy start` in the old folder.

**Git clone** — before running `./yapbuddy update`, record `git rev-parse HEAD`. If migration or health checks fail, stop the failed project, check out the previous revision in another directory and restore its backup. Restore generates a new project name, leaving the previous volumes untouched. Stop the old project first to free its ports. Verify login, memory and devices before retiring any old volumes.

## Troubleshooting

Installer exit codes are `0` for success or help, `1` for an operation failure or cancellation, and `2` for invalid or missing arguments.

- No microphone prompt → open localhost or HTTPS and review site permissions.
- Stick cannot connect → check DNS from Wi-Fi, the certificate chain and network time. See [Stick setup](DAY1_STICK.md).
- Provider test fails → check key permissions, credit, model availability and connectivity from Core.
- Startup fails → run `./yapbuddy doctor` and `./yapbuddy logs`. If the edge port is in use, stop the other service or project before retrying. Share the OS, Docker and Compose versions, install mode, failing command and relevant redacted log lines. Keep tokens, passwords, provider keys, environment files, backups and account details private.
- Deleted the sole owner → add a new OWNER_BOOTSTRAP_TOKEN generated with `openssl rand -hex 32`, restart and create an owner again. Restore a backup to recover deleted data.
