# Plugins

`packages/plugin-sdk` defines:

```ts
interface BuddyPlugin {
  id: string
  capabilities: ("read" | "write")[]
  tools: ToolDef[]
}
```

Rules:

- Reads allowed after user connects the integration
- Writes emit `approval.request` → Stick button or web/ios confirm
- Credentials in encrypted vault; never on device
- Echo: scaffold (`status: stub` in `/api/plugins`) — not in the voice tool loop
- **Mail plugin: killed** — email via Hermes / OpenClaw / Pipedream, not a first-party buddy Gmail integration
- **Web search** (`web_search` via Serper): `status: live` when `SERPER_API_KEY` is set — wired into the voice tool loop
- **Hermes / OpenClaw / Pipedream / user webhooks are not BuddyPlugins.** They are **agent I/O backends** (`AgentChannel`, invoke, `yapbuddy.speech` outbound) picked once per account — see [AGENTS.md](AGENTS.md), ADR 0010 and ADR 0012. Buddy plugins stay for buddy-owned tools only (e.g. web search).
- Plugin **write approvals** (`approval.request`) stay in the protocol for any future write tools; no dedicated “mail approval inbox” product.
