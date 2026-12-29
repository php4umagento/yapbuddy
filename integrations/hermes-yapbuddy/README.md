# Hermes → YapBuddy plugin

Outbound [Hermes Agent](https://hermes-agent.nousresearch.com/) platform plugin. Hermes dials YapBuddy Core (same idea as Telegram) so cloud Core can reach a home agent without LAN ingress.

Upstream: [Adding a platform adapter](https://hermes-agent.nousresearch.com/docs/developer-guide/adding-platform-adapters).

## Install

Download the plugin source from YapBuddy and extract it on the machine or container running the Hermes gateway. Run these commands from the directory that contains the extracted `hermes-yapbuddy` folder, using the Hermes Python environment.

```bash
mkdir -p ~/.hermes/plugins/yapbuddy
cp -R hermes-yapbuddy/. ~/.hermes/plugins/yapbuddy/
python -m pip install -r hermes-yapbuddy/requirements.txt
```

From **Account → Brain** (Hermes + two-way), copy:

```bash
export YAPBUDDY_CORE_URL="https://your-core.example"
export YAPBUDDY_ACCOUNT_ID="acc_…"
export YAPBUDDY_PAIR_TOKEN="ybp_…"
# optional:
# export YAPBUDDY_PLUGIN_WS_URL="wss://your-core.example/ws/agents/plugin"
```

Enable and run:

```bash
hermes gateway   # enable yapbuddy platform if prompted
```

Account UI should show **Plugin connected** once the WebSocket hello succeeds.

## Protocol

JSON frames over `/ws/agents/plugin`.

- Core → plugin: `turn` (PTT transcript)
- Plugin → Core: `speak` with matching `turnId` (agent reply)
- Plugin → Core: `speak` without `turnId` (proactive / doorbell)
