"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import styles from "./server.module.css";

type Server = {
  ready: boolean; paused: boolean; demo: boolean; local: boolean;
  coreUrl: string; setupToken: boolean; search: boolean; telemetry: string;
  providers: Record<string, string>; daily: number; monthly: number;
  dayUsed: number; monthUsed: number;
};
type Device = { id: string; kind: string; name: string; online: boolean; firmwareVersion?: string; lastSeenAt?: string };
const endpoint = "/api/owner/server";

export default function ServerPage() {
  const [state, setState] = useState<Server>();
  const [devices, setDevices] = useState<Device[]>([]);
  const [notice, setNotice] = useState("Connecting to Core…");
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  useEffect(() => {
    void Promise.all([api<Server>(endpoint), api<{clients: Device[]}>("/api/clients")])
      .then(([server, list]) => {
        setState(server);
        setDevices(list.clients.filter(d => d.kind === "stick"));
        setNotice("");
      }).catch(e => {
        if (/^401 /.test(e.message)) location.replace("/account");
        else setNotice("Cannot load settings. Check your owner login and run ./yapbuddy doctor.");
      });
  }, []);

  async function save(body: object) {
    setBusy(true);
    try {
      const next = await api<Server>(endpoint, { method: "PATCH", body: JSON.stringify(body) });
      setState(next);
      setChecks({});
      setNotice("Settings saved.");
      return true;
    } catch {
      setNotice("Could not save. Check your values and owner session.");
      return false;
    } finally { setBusy(false); }
  }
  async function test() {
    setBusy(true);
    setChecks({});
    setNotice("Testing recognition, conversation and voice…");
    try {
      const result = await api<Record<string, boolean>>("/api/owner/test", { method: "POST", body: "{}" });
      setChecks(result);
      setNotice(Object.values(result).every(Boolean) ? "All three providers responded." : "Check the marked provider’s key, model and available credit.");
    } catch { setNotice("Test unavailable. Check Core and your provider settings."); }
    finally { setBusy(false); }
  }
  if (!state) return <p role="status">{notice}</p>;
  const warning = (state.daily && state.dayUsed >= state.daily * .8) || (state.monthly && state.monthUsed >= state.monthly * .8);
  return <div className={styles.server}>
    <header>
      <p className="product-eyebrow">Self-hosted · Owner</p>
      <h1>{state.ready ? "Your server" : "Set up voice"}</h1>
      <p>{state.paused ? "Conversations are paused." : state.demo ? "Demo mode uses simulated replies." :
        state.ready ? "Core and the database are connected." : "One OpenAI key handles listening, replies and speech. You can change providers later."}</p>
      {state.setupToken && <p className={styles.note}>Owner created. Run <code>./yapbuddy seal</code> on the server to remove the setup token.</p>}
    </header>
    <section>
      <h2>Voice providers</h2>
      {state.local ? <p>Using your configured OpenAI-compatible endpoints. Change models in deploy/.env.</p> :
       state.demo ? <p>Set VOICE_MOCK=0 in deploy/.env and restart to use real providers.</p> :
       <form onSubmit={async e => {
         e.preventDefault();
         const form = e.currentTarget;
         const keys = Object.fromEntries([...new FormData(form)].filter(([,v]) => v));
         if (await save({ keys })) form.reset();
       }}>
        <p>Selected providers receive audio or text and may charge your account. Keys saved here are encrypted on your server. Empty fields keep current keys.</p>
        <label>OpenAI API key<input autoComplete="off" type="password" name="OPENAI_API_KEY" required={!state.ready} placeholder={state.ready ? "Configured" : "sk-…"} /></label>
        <details><summary>Optional speech providers</summary>
          <label>Deepgram for listening<input autoComplete="off" type="password" name="DEEPGRAM_API_KEY" /></label>
          <label>ElevenLabs for speech<input autoComplete="off" type="password" name="ELEVENLABS_API_KEY" /></label>
          <button type="button" disabled={busy} onClick={() => void save({ keys: { DEEPGRAM_API_KEY: "", ELEVENLABS_API_KEY: "" } })}>Reset speech overrides</button>
        </details>
        <button disabled={busy} className="btn-primary">Save keys</button>
        {state.ready && <button disabled={busy} type="button" onClick={() => void save({ keys: { OPENAI_API_KEY: "", DEEPGRAM_API_KEY: "", ELEVENLABS_API_KEY: "" } })}>Use only server environment keys</button>}
       </form>}
      {state.ready && <>
        {Object.entries(state.providers).map(([name, provider]) => <div key={name} className={styles.row}>
          <span>{name}</span><strong>{provider} {checks[name] === true ? "· Passed" : checks[name] === false ? "· Failed" : ""}</strong>
        </div>)}
        <button disabled={busy || state.paused} onClick={() => void test()}>Test providers</button>
        <small> Sends one second of silence and a short test prompt. Provider charges may apply.</small>
      </>}
      <p role="status">{notice}</p>
    </section>
    <section>
      <h2>First conversation</h2>
      <p>Choose a character, language and voice, then allow microphone access in your browser.</p>
      <Link href="/account?tab=buddy">Choose your buddy</Link>
      {state.ready && !state.paused && <Link href="/talk">Start talking →</Link>}
    </section>
    <section>
      <h2>Usage and limits</h2>
      <p>{state.dayUsed} turns today · {state.monthUsed} this month</p>
      {!!warning && <p className={styles.note}>You’ve reached at least 80% of a turn limit.</p>}
      <form onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        void save({ daily: Number(data.get("daily")), monthly: Number(data.get("monthly")) });
      }}>
        <div className={styles.fields}>
          <label>Daily turns<input name="daily" type="number" required min="0" max="1000000" defaultValue={state.daily} /></label>
          <label>Monthly turns<input name="monthly" type="number" required min="0" max="1000000" defaultValue={state.monthly} /></label>
        </div>
        <p>Zero means unlimited. Counts reset at midnight UTC. Attempts and check-ins count. Tests and other provider calls can still cost money. Set a spending limit with your provider.</p>
        <button disabled={busy}>Save limits</button>
        <button type="button" disabled={busy} onClick={() => void save({ paused: !state.paused })}>{state.paused ? "Resume conversations" : "Pause conversations"}</button>
        <p role="status">{notice}</p>
      </form>
    </section>
    <section>
      <h2>Sticks</h2>
      {devices.map(d => <div key={d.id} className={styles.row}><span>{d.name} {d.firmwareVersion}</span><span>{d.online ? "Online" : d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : "Offline"}</span></div>)}
      {state.coreUrl.startsWith("wss://") ? <p>Connect over USB in Chrome or Edge. Install firmware, send Wi-Fi and server settings, then enter the code in Devices and confirm on the Stick.</p> :
        <p>Browser setup is ready. For hardware, configure a reachable HTTPS domain with a trusted certificate.</p>}
      <Link href="/setup/flash">Flash a Stick</Link><Link href="/devices">Pair or manage devices</Link>
    </section>
    <section>
      <h2>Privacy and maintenance</h2>
      <p>Telemetry is {state.telemetry}. Web search is {state.search ? "enabled" : "off"}. Memories and history live in your database. Enabled agents can receive transcripts and profile details. Weather requests can include your city.</p>
      <Link href="/account?tab=memory">Review memory</Link><Link href="/account?tab=access">Export or delete data</Link><Link href="/admin">Diagnostics</Link>
      <p>Run <code>./yapbuddy backup</code> on the host. Keep the archive private. It includes configuration and keys.</p>
    </section>
  </div>;
}
