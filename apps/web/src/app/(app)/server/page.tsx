"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { MessageKey } from "@yapbuddy/i18n";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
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
  const { t } = useI18n();
  const [state, setState] = useState<Server>();
  const [devices, setDevices] = useState<Device[]>([]);
  const [notice, setNotice] = useState<MessageKey | "">("server.connecting");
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
        else setNotice("server.loadError");
      });
  }, []);

  async function save(body: object) {
    setBusy(true);
    try {
      const next = await api<Server>(endpoint, { method: "PATCH", body: JSON.stringify(body) });
      setState(next);
      setChecks({});
      setNotice("server.saved");
      return true;
    } catch {
      setNotice("server.saveError");
      return false;
    } finally { setBusy(false); }
  }
  async function test() {
    setBusy(true);
    setChecks({});
    setNotice("server.testing");
    try {
      const result = await api<Record<string, boolean>>("/api/owner/test", { method: "POST", body: "{}" });
      setChecks(result);
      setNotice(Object.values(result).every(Boolean) ? "server.testOk" : "server.testFail");
    } catch { setNotice("server.testUnavailable"); }
    finally { setBusy(false); }
  }
  if (!state) return <p role="status">{notice ? t(notice) : ""}</p>;
  const warning = (state.daily && state.dayUsed >= state.daily * .8) || (state.monthly && state.monthUsed >= state.monthly * .8);
  const noticeText = notice ? t(notice) : "";
  return <div className={styles.server}>
    <header>
      <p className="product-eyebrow">{t("server.eyebrow")}</p>
      <h1>{state.ready ? t("server.titleReady") : t("server.titleSetup")}</h1>
      <p>{state.paused ? t("server.paused") : state.demo ? t("server.demo") :
        state.ready ? t("server.ready") : t("server.needKey")}</p>
      {state.setupToken && <p className={styles.note}>{t("server.setupToken")}</p>}
    </header>
    <section>
      <h2>{t("server.providers")}</h2>
      {state.local ? <p>{t("server.localProviders")}</p> :
       state.demo ? <p>{t("server.demoHint")}</p> :
       <form onSubmit={async e => {
         e.preventDefault();
         const form = e.currentTarget;
         const keys = Object.fromEntries([...new FormData(form)].filter(([,v]) => v));
         if (await save({ keys })) form.reset();
       }}>
        <p>{t("server.providersHint")}</p>
        <label>{t("server.openaiKey")}<input autoComplete="off" type="password" name="OPENAI_API_KEY" required={!state.ready} placeholder={state.ready ? t("server.configured") : "sk-…"} /></label>
        <details><summary>{t("server.optionalSpeech")}</summary>
          <label>{t("server.deepgram")}<input autoComplete="off" type="password" name="DEEPGRAM_API_KEY" /></label>
          <label>{t("server.elevenlabs")}<input autoComplete="off" type="password" name="ELEVENLABS_API_KEY" /></label>
          <button type="button" disabled={busy} onClick={() => void save({ keys: { DEEPGRAM_API_KEY: "", ELEVENLABS_API_KEY: "" } })}>{t("server.resetSpeech")}</button>
        </details>
        <button disabled={busy} className="btn-primary">{t("server.saveKeys")}</button>
        {state.ready && <button disabled={busy} type="button" onClick={() => void save({ keys: { OPENAI_API_KEY: "", DEEPGRAM_API_KEY: "", ELEVENLABS_API_KEY: "" } })}>{t("server.envKeysOnly")}</button>}
       </form>}
      {state.ready && <>
        {Object.entries(state.providers).map(([name, provider]) => <div key={name} className={styles.row}>
          <span>{name}</span><strong>{provider} {checks[name] === true ? `· ${t("server.passed")}` : checks[name] === false ? `· ${t("server.failed")}` : ""}</strong>
        </div>)}
        <button disabled={busy || state.paused} onClick={() => void test()}>{t("server.testProviders")}</button>
        <small> {t("server.testHint")}</small>
      </>}
      <p role="status">{noticeText}</p>
    </section>
    <section>
      <h2>{t("server.firstTalk")}</h2>
      <p>{t("server.firstTalkBody")}</p>
      <Link href="/account?tab=buddy">{t("server.chooseBuddy")}</Link>
      {state.ready && !state.paused && <Link href="/talk">{t("server.startTalk")}</Link>}
    </section>
    <section>
      <h2>{t("server.usage")}</h2>
      <p>{t("server.turnsUsed", { day: state.dayUsed, month: state.monthUsed })}</p>
      {!!warning && <p className={styles.note}>{t("server.nearLimit")}</p>}
      <form onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        void save({ daily: Number(data.get("daily")), monthly: Number(data.get("monthly")) });
      }}>
        <div className={styles.fields}>
          <label>{t("server.dailyTurns")}<input name="daily" type="number" required min="0" max="1000000" defaultValue={state.daily} /></label>
          <label>{t("server.monthlyTurns")}<input name="monthly" type="number" required min="0" max="1000000" defaultValue={state.monthly} /></label>
        </div>
        <p>{t("server.limitsHint")}</p>
        <button disabled={busy}>{t("server.saveLimits")}</button>
        <button type="button" disabled={busy} onClick={() => void save({ paused: !state.paused })}>{state.paused ? t("server.resume") : t("server.pause")}</button>
        <p role="status">{noticeText}</p>
      </form>
    </section>
    <section>
      <h2>{t("server.sticks")}</h2>
      {devices.map(d => <div key={d.id} className={styles.row}><span>{d.name} {d.firmwareVersion}</span><span>{d.online ? t("server.online") : d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : t("server.offline")}</span></div>)}
      {state.coreUrl.startsWith("wss://") ? <p>{t("server.sticksHttps")}</p> :
        <p>{t("server.sticksHttp")}</p>}
      <Link href="/setup/flash">{t("server.flash")}</Link><Link href="/devices">{t("server.pair")}</Link>
    </section>
    <section>
      <h2>{t("server.privacy")}</h2>
      <p>{t("server.privacyBody", { telemetry: state.telemetry, search: state.search ? t("server.searchOn") : t("server.searchOff") })}</p>
      <Link href="/account?tab=memory">{t("server.reviewMemory")}</Link><Link href="/account?tab=access">{t("server.exportDelete")}</Link><Link href="/admin">{t("server.diagnostics")}</Link>
      <p>{t("server.backup")}</p>
    </section>
  </div>;
}
