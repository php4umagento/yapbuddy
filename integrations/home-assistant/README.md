# Home Assistant

The [example automation](automation.yaml) sends a fixed notification for “hello home”. It ignores setup probes. It never treats speech as an action name or template.

1. Generate a random ID with `openssl rand -hex 32`. Save it as `yapbuddy_webhook_id` in Home Assistant secrets.yaml. Install the automation using your YAML automation configuration. Keep it local only.
2. Set `HOME_ASSISTANT_WEBHOOK_URL=https://ha.example.org/api/webhook/YOUR_RANDOM_ID` in deploy/.env. Use a trusted address reachable from Core. Restart with `./yapbuddy start`. Leave WEBHOOK_ALLOW_PRIVATE disabled. This exception matches just the configured URL.
3. In Account → Brain choose Webhook, one-way. Paste the same URL and save. Every speech turn in this mode sends a transcript and profile context to Home Assistant. Treat the URL as a credential.
4. Say “hello home” and verify the notification in Home Assistant. An HTTP success alone does not confirm a matching automation. Return to Buddy to stop forwarding speech.

See [Home Assistant webhook triggers](https://www.home-assistant.io/triggers/webhook/).
