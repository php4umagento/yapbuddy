# OpenClaw → YapBuddy channel plugin

[`@yapbuddy/openclaw-yapbuddy`](.) — OpenClaw [channel plugin](https://docs.openclaw.ai/plugins/sdk-channel-plugins) that dials YapBuddy Core outbound (Telegram-style). No home URL / LAN ingress for PTT.

## Install

Download the plugin source from YapBuddy and extract it on the machine or container running the OpenClaw gateway. Run these commands from the directory that contains the extracted `openclaw-yapbuddy` folder.

```bash
cd openclaw-yapbuddy
npm ci
package_file=$(npm pack --silent)
openclaw plugins install "npm-pack:./$package_file"
```

Set channel config (from **Account → Brain**, OpenClaw + two-way):

```json5
// ~/.openclaw/openclaw.json (excerpt)
{
  channels: {
    yapbuddy: {
      enabled: true,
      coreUrl: "https://your-core.example",
      accountId: "acc_…",
      pairToken: "ybp_…",
      // pluginWsUrl: "wss://your-core.example/ws/agents/plugin"  // optional
    }
  }
}
```

Restart the gateway:

```bash
openclaw gateway restart
```

Account UI shows **Plugin connected** after WebSocket `hello_ok`.

## Behavior

| Direction | Path |
|---|---|
| Stick PTT → agent | Core `turn` → plugin → OpenClaw inbound DM → agent reply → Core `speak` (`turnId`) |
| Agent → Stick | `message` tool / outbound `sendText` → Core `speak` (proactive) |

## Dev

```bash
cd integrations/openclaw-yapbuddy
npm install
npm run build
```

`openclaw` is a peer dependency (SDK imports resolve at runtime inside the gateway).
