"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { deviceModelLabel, type Persona } from "@yapbuddy/protocol";
import { api } from "@/lib/api";
import { adminApi, clearAdminSecret, getAdminSecret, setAdminSecret } from "@/lib/admin";
import { useI18n } from "@/lib/i18n";
import { CharacterPickerModal } from "@/components/CharacterPickerModal";
import {
  ProductPanel,
  SegmentedTabs,
  useTabParam,
  type SegmentedTab,
} from "@/components/SegmentedTabs";

const ADMIN_TABS = ["turns", "sticks", "script", "battery", "waitlist", "accounts"] as const;
type AdminTab = (typeof ADMIN_TABS)[number];

type Usage = {
  plan: string;
  periodRemaining: number;
  periodLimit: number;
  dayRemaining: number;
  dayLimit: number;
  bonusTurns: number;
  allowed: boolean;
  nearLimit: boolean;
};

type AccountRow = {
  email: string;
  accountId: string;
  role?: string;
  plan: string;
  entitlementActive: boolean;
  stripeCustomerId?: string | null;
  characterId: string | null;
  persona: Persona | null;
  usage: Usage;
};

type TurnRow = {
  at: string;
  kind: string;
  transcriptPreview: string;
  peak: number | null;
  sttMs: number;
  llmMs: number;
  ttsMs: number;
  ttfaMs: number;
  totalMs: number;
  audioDurMs: number;
  bottleneck: "stt" | "llm" | "tts";
};

type StickRow = {
  id: string;
  accountId: string;
  name: string;
  status: string;
  hardwareId: string | null;
  firmwareVersion: string | null;
  deviceModel: string | null;
  lastBatteryPct: number | null;
  lastRssi: number | null;
  lastSeenAt: string | null;
  pendingOta: boolean;
  email: string | null;
  online: boolean;
};

type BatteryRun = {
  from: string;
  to: string;
  hours: number;
  pctPerHour: number | null;
  mvPerHour: number | null;
};

type BatterySampleRow = {
  at: string;
  pct: number | null;
  mv: number | null;
  usb: boolean | null;
  charging: boolean | null;
};

type BatteryReport = {
  clientId: string;
  hours: number;
  runs: BatteryRun[];
  samples: BatterySampleRow[];
};

type WaitlistRow = {
  id: string;
  email: string;
  interests: string[];
  source: string;
  sourceOther: string;
  locale: string;
  consentedAt: string;
  createdAt: string;
  updatedAt: string;
};

export default function AdminPage() {
  return (
    <Suspense fallback={<div className="admin-page product-shell"><p className="muted">…</p></div>}>
      <AdminPageInner />
    </Suspense>
  );
}

function AdminPageInner() {
  const { t } = useI18n();
  const [secret, setSecret] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [deployMode, setDeployMode] = useState<"selfhosted" | "hosted">("selfhosted");
  const [devLogin, setDevLogin] = useState(false);
  const [tab, setTab] = useTabParam<AdminTab>({
    tabs: deployMode === "hosted" ? ADMIN_TABS : ADMIN_TABS.filter(id => id !== "waitlist"),
    defaultTab: "turns",
    enabled: true,
  });
  const tabs = useMemo<SegmentedTab<AdminTab>[]>(
    () => [
      { id: "turns", label: t("admin.jumpTurns") },
      { id: "sticks", label: t("admin.jumpSticks") },
      { id: "script", label: t("admin.jumpScript") },
      { id: "battery", label: t("admin.jumpBattery") },
      ...(deployMode === "hosted" ? [{ id: "waitlist" as const, label: t("admin.jumpWaitlist") }] : []),
      { id: "accounts", label: t("admin.jumpAccounts") },
    ],
    [t, deployMode],
  );
  const [hostedCapabilities, setHostedCapabilities] = useState(false);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [sticks, setSticks] = useState<StickRow[]>([]);
  const [turns, setTurns] = useState<TurnRow[]>([]);
  const [waitlist, setWaitlist] = useState<WaitlistRow[]>([]);
  const [batteryClientId, setBatteryClientId] = useState("");
  const [batteryHours, setBatteryHours] = useState(24);
  const [batteryReport, setBatteryReport] = useState<BatteryReport | null>(null);
  const [scriptClientId, setScriptClientId] = useState("");
  const [scriptText, setScriptText] = useState("");
  const [scriptIndex, setScriptIndex] = useState(0);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [pickerEmail, setPickerEmail] = useState<string | null>(null);

  const scriptLines = scriptText
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const load = useCallback(async () => {
    setBusy(true);
    setStatus("");
    try {
      const [cfg, acc, turnRes, stickRes, waitRes] = await Promise.all([
        api<{ deployMode: "selfhosted" | "hosted"; hostedCapabilities?: boolean; auth?: {devLogin?: boolean} }>(
          "/api/config/public",
        ),
        adminApi<{ accounts: AccountRow[]; hostedCapabilities?: boolean }>("/api/admin/accounts"),
        adminApi<{ turns: TurnRow[] }>("/api/admin/turns").catch(() => ({ turns: [] as TurnRow[] })),
        adminApi<{ sticks: StickRow[] }>("/api/admin/sticks").catch(() => ({
          sticks: [] as StickRow[],
        })),
        adminApi<{ signups: WaitlistRow[] }>("/api/admin/waitlist").catch(() => ({
          signups: [] as WaitlistRow[],
        })),
      ]);
      setDeployMode(cfg.deployMode);
      setDevLogin(Boolean(cfg.auth?.devLogin));
      setHostedCapabilities(Boolean(acc.hostedCapabilities ?? cfg.hostedCapabilities));
      setAccounts(acc.accounts);
      setTurns(turnRes.turns);
      setSticks(stickRes.sticks);
      setWaitlist(waitRes.signups);
      setBatteryClientId((prev) => {
        if (prev && stickRes.sticks.some((s) => s.id === prev)) return prev;
        return stickRes.sticks[0]?.id ?? "";
      });
      setScriptClientId((prev) => {
        if (prev && stickRes.sticks.some((s) => s.id === prev)) return prev;
        const online = stickRes.sticks.find((s) => s.online);
        return online?.id ?? stickRes.sticks[0]?.id ?? "";
      });
      setUnlocked(true);
    } catch (err) {
      setUnlocked(false);
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setChecked(true);
    }
  }, []);

  useEffect(() => {
    const existing = getAdminSecret();
    if (existing) setSecret(existing);
    try {
      const saved = sessionStorage.getItem("yapbuddy_admin_script");
      if (saved) setScriptText(saved);
    } catch {
      /* ignore */
    }
    // Session-first: try admin role cookies / dev token; secret is break-glass only.
    void load();
  }, [load]);

  useEffect(() => {
    try {
      sessionStorage.setItem("yapbuddy_admin_script", scriptText);
    } catch {
      /* ignore */
    }
  }, [scriptText]);

  const playScript = async (lines: string[]): Promise<boolean> => {
    if (!scriptClientId) return false;
    if (!lines.length) {
      setStatus(t("admin.scriptEmpty"));
      return false;
    }
    setBusy(true);
    setStatus("");
    try {
      const res = await adminApi<{ ok: true; spoken: string[] }>("/api/admin/script/play", {
        method: "POST",
        body: JSON.stringify({ clientId: scriptClientId, lines }),
      });
      if (res.spoken.length === 1) {
        setStatus(t("admin.scriptSpoke", { line: res.spoken[0]! }));
      } else {
        setStatus(t("admin.scriptPlayed", { count: res.spoken.length }));
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("offline")) setStatus(t("admin.scriptOffline"));
      else if (msg.includes("busy")) setStatus(t("admin.scriptBusy"));
      else setStatus(msg);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const speakNext = async () => {
    if (!scriptLines.length) {
      setStatus(t("admin.scriptEmpty"));
      return;
    }
    if (scriptIndex >= scriptLines.length) {
      setStatus(t("admin.scriptDone"));
      return;
    }
    const line = scriptLines[scriptIndex]!;
    if (await playScript([line])) setScriptIndex((i) => i + 1);
  };

  const playAll = async () => {
    if (!scriptLines.length) {
      setStatus(t("admin.scriptEmpty"));
      return;
    }
    if (await playScript(scriptLines)) setScriptIndex(scriptLines.length);
  };

  const unlock = () => {
    setAdminSecret(secret.trim());
    void load();
  };

  const lock = () => {
    clearAdminSecret();
    setSecret("");
    setUnlocked(false);
    setAccounts([]);
    setSticks([]);
    setBatteryReport(null);
    // Re-try session path (no secret).
    void load();
  };

  const loadBattery = async (clientId = batteryClientId) => {
    if (!clientId) return;
    setBusy(true);
    setStatus("");
    try {
      const report = await adminApi<BatteryReport>(
        `/api/admin/battery?clientId=${encodeURIComponent(clientId)}&hours=${batteryHours}`,
      );
      setBatteryClientId(clientId);
      setBatteryReport(report);
      setTab("battery");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const assign = async (email: string, characterId: string) => {
    setBusy(true);
    setStatus("");
    try {
      await adminApi("/api/admin/character", {
        method: "POST",
        body: JSON.stringify({ email, characterId }),
      });
      setPickerEmail(null);
      await load();
      setStatus(t("admin.setFor", { characterId, email }));
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const purgeE2e = async () => {
    const ok = window.confirm(t("admin.purgeE2eConfirm"));
    if (!ok) return;
    setBusy(true);
    setStatus("");
    try {
      const res = await adminApi<{ deleted: number }>("/api/admin/accounts/purge-e2e", {
        method: "POST",
        body: "{}",
      });
      await load();
      setStatus(t("admin.purgedE2e", { count: res.deleted }));
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const pickerAccount = pickerEmail
    ? accounts.find((a) => a.email === pickerEmail) ?? null
    : null;

  const topup = async (email: string) => {
    const raw = window.prompt(t("admin.turnsToAdd"), "50");
    const turns = Number(raw);
    if (!turns || turns < 1) return;
    setBusy(true);
    try {
      await adminApi("/api/admin/billing/topup", {
        method: "POST",
        body: JSON.stringify({ email, turns }),
      });
      await load();
      setStatus(t("admin.toppedUp", { turns, email }));
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const activate = async (email: string) => {
    setBusy(true);
    try {
      await adminApi("/api/admin/billing/activate", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      await load();
      setStatus(t("admin.subscriptionActive", { email }));
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const wipeAccount = async (email: string, scope: "chat" | "memory" | "onboarding") => {
    const ok = window.confirm(
      scope === "onboarding"
        ? t("admin.wipeOnboardingConfirm", { email })
        : scope === "chat"
          ? t("admin.clearChatConfirm", { email })
          : t("admin.wipeMemoryConfirm", { email }),
    );
    if (!ok) return;
    setBusy(true);
    setStatus("");
    try {
      await adminApi("/api/admin/accounts/wipe", {
        method: "POST",
        body: JSON.stringify({ email, scope }),
      });
      await load();
      setStatus(
        scope === "onboarding"
          ? t("admin.wipedOnboarding", { email })
          : scope === "chat"
            ? t("admin.clearedChat", { email })
            : t("admin.wipedMemory", { email }),
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const removeAccount = async (email: string) => {
    const ok = window.confirm(t("admin.deleteAccount", { email }));
    if (!ok) return;
    setBusy(true);
    setStatus("");
    try {
      await adminApi("/api/admin/accounts/delete", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      await load();
      setStatus(t("admin.deleted", { email }));
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  if (!unlocked && !checked) {
    return (
      <div className="admin-page product-shell">
        <header className="product-head">
          <div className="product-head-copy">
            <p className="product-eyebrow">Ops</p>
            <h1>{t("admin.admin")}</h1>
            <p className="muted" style={{ margin: 0 }}>
              {t("admin.checkingSession")}
            </p>
          </div>
        </header>
        <div className="product-skeleton" aria-busy="true">
          <div className="product-skeleton-bar" />
          <div className="product-skeleton-card" />
        </div>
      </div>
    );
  }

  if (!unlocked) {
    return (
      <div className="admin-page product-shell">
        <header className="product-head">
          <div className="product-head-copy">
            <p className="product-eyebrow">Ops</p>
            <h1>{t("admin.admin")}</h1>
            <p className="muted" style={{ margin: 0 }}>
              {t("admin.signInAsAdmin")}
            </p>
          </div>
        </header>
        <p className="muted">
          <a href="/account">{t("admin.goToAccount")}</a>
        </p>
        {busy ? <p className="muted">{t("admin.checkingSession")}</p> : null}
        {status ? <p className="product-status">{status}</p> : null}
        <details className="card admin-unlock">
          <summary>{t("admin.breakGlass")}</summary>
          <p className="muted">{t("admin.pasteAdminApiSecret")}</p>
          <label>
            Admin secret
            <input
              type="password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && unlock()}
              autoComplete="off"
            />
          </label>
          <button type="button" onClick={unlock} disabled={!secret.trim() || busy}>
            {t("admin.unlock")}
          </button>
        </details>
      </div>
    );
  }

  return (
    <div className="admin-page product-shell">
      <header className="product-head">
        <div className="product-head-copy">
          <p className="product-eyebrow">Ops</p>
          <h1>{t("admin.admin")}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {deployMode === "hosted" ? "hosted" : "self-host"}
            {hostedCapabilities ? " · SaaS" : ""}
          </p>
        </div>
        <div className="product-head-actions">
          <button type="button" className="btn-ghost" onClick={() => void load()} disabled={busy}>
            {t("admin.refresh")}
          </button>
          {deployMode === "selfhosted" && devLogin ? (
            <button type="button" className="btn-ghost" onClick={() => void purgeE2e()} disabled={busy}>
              {t("admin.purgeE2e")}
            </button>
          ) : null}
          <button type="button" className="btn-ghost" onClick={lock}>
            {t("admin.lock")}
          </button>
        </div>
      </header>

      {status ? <p className="product-status">{status}</p> : null}

      <div className="seg-tabs-sticky">
        <SegmentedTabs
          tabs={tabs}
          value={tab}
          onChange={setTab}
          ariaLabel={t("admin.tabsLabel")}
        />
      </div>

      <CharacterPickerModal
        open={Boolean(pickerEmail)}
        initialAnimal={pickerAccount?.persona?.animal}
        initialGender={pickerAccount?.persona?.gender}
        initialLang={pickerAccount?.persona?.speakingLanguage}
        busy={busy}
        title={pickerEmail ? t("admin.pickCharacterFor", { email: pickerEmail }) : undefined}
        onClose={() => setPickerEmail(null)}
        onConfirm={(characterId) => {
          if (pickerEmail) void assign(pickerEmail, characterId);
        }}
      />

      <ProductPanel id="turns" active={tab === "turns"} className="card">
        <h2 className="product-panel-title">{t("admin.recentTurnsSttLlmTts")}</h2>
        <p className="muted admin-sub" style={{ marginTop: 0 }}>
          {t("admin.inMemoryCoreBufferMax")}
        </p>
        {turns.length ? (
          <ul className="turn-timing-list">
            {turns.map((row, i) => {
              const sum = Math.max(1, row.sttMs + row.llmMs + row.ttsMs);
              const pct = (ms: number) => `${Math.round((ms / sum) * 100)}%`;
              return (
                <li key={`${row.at}-${i}`} className="turn-timing-row">
                  <div className="turn-timing-meta">
                    <strong>{row.kind}</strong>
                    <span className="muted">
                      {new Date(row.at).toLocaleTimeString()} · TTFA {row.ttfaMs}ms ·{" "}
                      {t("admin.bottleneck")} <em>{row.bottleneck.toUpperCase()}</em>
                      {row.peak != null ? ` · peak ${row.peak}` : ""}
                    </span>
                    <div className="muted admin-sub">
                      {row.transcriptPreview || t("admin.silence")}
                    </div>
                  </div>
                  <div
                    className="turn-timing-bar"
                    role="img"
                    aria-label={`STT ${row.sttMs}ms, LLM ${row.llmMs}ms, TTS ${row.ttsMs}ms`}
                  >
                    <span
                      className="seg stt"
                      style={{ width: pct(row.sttMs) }}
                      title={`STT ${row.sttMs}ms`}
                    />
                    <span
                      className="seg llm"
                      style={{ width: pct(row.llmMs) }}
                      title={`LLM ${row.llmMs}ms`}
                    />
                    <span
                      className="seg tts"
                      style={{ width: pct(row.ttsMs) }}
                      title={`TTS ${row.ttsMs}ms`}
                    />
                  </div>
                  <div className="turn-timing-legend muted">
                    <span>STT {row.sttMs}ms</span>
                    <span>LLM {row.llmMs}ms</span>
                    <span>TTS {row.ttsMs}ms</span>
                    <span>
                      {t("admin.play")} {row.audioDurMs}ms
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">{t("admin.noTurnsSinceCoreStart")}</p>
        )}
      </ProductPanel>

      <ProductPanel id="sticks" active={tab === "sticks"} className="card">
        <h2 className="product-panel-title">{t("admin.sticks")}</h2>
        <p className="muted admin-sub" style={{ marginTop: 0 }}>
          {t("admin.sticksHint")}
        </p>
        {sticks.length ? (
          <div className="admin-table-wrap">
            <table className="admin-table admin-table--stack">
              <thead>
                <tr>
                  <th>{t("admin.pickStick")}</th>
                  <th>{t("admin.account")}</th>
                  <th>{t("admin.model")}</th>
                  <th>{t("admin.fw")}</th>
                  <th>{t("admin.bat")}</th>
                  <th>{t("admin.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {sticks.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.name}</strong>
                      <div className="muted admin-sub">
                        {s.online ? t("admin.online") : t("admin.offline")}
                        {s.hardwareId ? ` · ${s.hardwareId}` : ""}
                        <br />
                        {s.id}
                      </div>
                    </td>
                    <td className="muted" data-label={t("admin.account")}>{s.email ?? s.accountId}</td>
                    <td className="muted" data-label={t("admin.model")}>
                      {deviceModelLabel(s.deviceModel)}
                    </td>
                    <td className="muted" data-label={t("admin.fw")}>
                      {s.firmwareVersion ?? "-"}
                      {s.pendingOta ? " · OTA" : ""}
                    </td>
                    <td className="muted" data-label={t("admin.bat")}>
                      {s.lastBatteryPct != null ? `${s.lastBatteryPct}%` : "-"}
                      {s.lastSeenAt ? (
                        <div className="admin-sub">
                          {new Date(s.lastSeenAt).toLocaleString()}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn-small"
                        disabled={busy}
                        onClick={() => void loadBattery(s.id)}
                      >
                        {t("admin.viewBattery")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">{t("admin.noSticks")}</p>
        )}
      </ProductPanel>

      <ProductPanel id="script" active={tab === "script"} className="card">
        <h2 className="product-panel-title">{t("admin.script")}</h2>
        <p className="muted admin-sub" style={{ marginTop: 0 }}>
          {t("admin.scriptHint")}
        </p>
        <div className="admin-battery-controls">
          <label>
            {t("admin.pickStick")}
            <select
              value={scriptClientId}
              disabled={busy || !sticks.length}
              onChange={(e) => setScriptClientId(e.target.value)}
            >
              {!sticks.length ? <option value="">-</option> : null}
              {sticks.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.email ? ` · ${s.email}` : ""} ·{" "}
                  {s.online ? t("admin.online") : t("admin.offline")}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          {t("admin.scriptLines")}
          <textarea
            value={scriptText}
            onChange={(e) => {
              setScriptText(e.target.value);
              setScriptIndex(0);
            }}
            rows={6}
            placeholder={t("admin.scriptPlaceholder")}
            disabled={busy}
          />
        </label>
        <div className="admin-actions" style={{ marginTop: "0.75rem", gap: "0.5rem" }}>
          <button
            type="button"
            className="btn-small"
            disabled={busy || !scriptClientId || !scriptLines.length}
            onClick={() => void speakNext()}
          >
            {t("admin.scriptNext", {
              n: Math.min(scriptIndex + 1, Math.max(scriptLines.length, 1)),
              total: scriptLines.length || 0,
            })}
          </button>
          <button
            type="button"
            className="btn-small"
            disabled={busy || !scriptClientId || !scriptLines.length}
            onClick={() => void playAll()}
          >
            {t("admin.scriptPlayAll")}
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={busy || scriptIndex === 0}
            onClick={() => setScriptIndex(0)}
          >
            {t("admin.scriptReset")}
          </button>
        </div>
      </ProductPanel>

      <ProductPanel id="battery" active={tab === "battery"} className="card">
        <h2 className="product-panel-title">{t("admin.battery")}</h2>
        <p className="muted admin-sub" style={{ marginTop: 0 }}>
          {t("admin.batteryHint")}
        </p>
        <div className="admin-battery-controls">
          <label>
            {t("admin.pickStick")}
            <select
              value={batteryClientId}
              disabled={busy || !sticks.length}
              onChange={(e) => setBatteryClientId(e.target.value)}
            >
              {!sticks.length ? <option value="">-</option> : null}
              {sticks.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.email ? ` · ${s.email}` : ""} ({s.lastBatteryPct ?? "?"}%)
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("admin.hours")}
            <select
              value={batteryHours}
              disabled={busy}
              onChange={(e) => setBatteryHours(Number(e.target.value))}
            >
              {[6, 12, 24, 48, 72, 168].map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn-small"
            disabled={busy || !batteryClientId}
            onClick={() => void loadBattery()}
          >
            {t("admin.loadBattery")}
          </button>
        </div>

        {batteryReport ? (
          <>
            <h3 className="admin-subsection-title">{t("admin.batteryRuns")}</h3>
            {batteryReport.runs.length ? (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>From</th>
                      <th>To</th>
                      <th className="is-unit">h</th>
                      <th className="is-unit">%/h</th>
                      <th className="is-unit">mV/h</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batteryReport.runs.map((r, i) => (
                      <tr key={`${r.from}-${i}`}>
                        <td>{new Date(r.from).toLocaleString()}</td>
                        <td>{new Date(r.to).toLocaleString()}</td>
                        <td>{r.hours}</td>
                        <td>{r.pctPerHour ?? "-"}</td>
                        <td>{r.mvPerHour ?? "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">{t("admin.noBatteryRuns")}</p>
            )}

            <h3 className="admin-subsection-title">{t("admin.batterySamples")}</h3>
            {batteryReport.samples.length ? (
              <div className="admin-samples-scroll admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>At</th>
                      <th>%</th>
                      <th className="is-unit">mV</th>
                      <th>USB</th>
                      <th>Chg</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...batteryReport.samples].reverse().map((s, i) => (
                      <tr key={`${s.at}-${i}`}>
                        <td>{new Date(s.at).toLocaleString()}</td>
                        <td>{s.pct ?? "-"}</td>
                        <td>{s.mv ?? "-"}</td>
                        <td>{s.usb ? "Y" : "-"}</td>
                        <td>{s.charging ? "Y" : "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">{t("admin.noBatteryRuns")}</p>
            )}
          </>
        ) : null}
      </ProductPanel>

      <ProductPanel id="waitlist" active={tab === "waitlist"} className="card">
        <h2 className="product-panel-title">{t("admin.waitlist")}</h2>
        <p className="muted admin-sub" style={{ marginTop: 0 }}>
          {t("admin.waitlistCount", { count: waitlist.length })}
        </p>
        {waitlist.length ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Interests</th>
                  <th>Source</th>
                  <th>Lang</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {waitlist.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.email}</strong>
                    </td>
                    <td className="muted">{row.interests.join(", ") || "-"}</td>
                    <td className="muted">
                      {row.source}
                      {row.sourceOther ? ` · ${row.sourceOther}` : ""}
                    </td>
                    <td className="muted">{row.locale}</td>
                    <td className="muted">{new Date(row.updatedAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">{t("admin.waitlistEmpty")}</p>
        )}
      </ProductPanel>

      <ProductPanel id="accounts" active={tab === "accounts"} className="card">
        <h2 className="product-panel-title">{t("admin.jumpAccounts")}</h2>
        {accounts.length ? (
          <div className="admin-table-wrap admin-table-wrap--menus">
            <table className="admin-table admin-table--stack">
              <thead>
                <tr>
                  <th>{t("admin.account")}</th>
                  <th>{t("admin.character")}</th>
                  <th>{t("admin.voiceLang")}</th>
                  {hostedCapabilities ? <th>{t("admin.usage")}</th> : null}
                  <th>{t("admin.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.accountId}>
                    <td>
                      <strong>{a.email}</strong>
                      <div className="muted admin-sub">
                        {a.role ?? "user"} · {a.accountId}
                        {a.stripeCustomerId ? ` · ${a.stripeCustomerId}` : ""}
                      </div>
                    </td>
                    <td data-label={t("admin.character")}>
                      <button
                        type="button"
                        className="btn-small"
                        disabled={busy}
                        onClick={() => setPickerEmail(a.email)}
                      >
                        {a.persona
                          ? `${a.persona.animal} · ${a.persona.gender}`
                          : t("admin.changeCharacter")}
                      </button>
                      <div className="muted admin-sub">{a.characterId ?? "-"}</div>
                    </td>
                    <td className="muted" data-label={t("admin.voiceLang")}>
                      {a.persona ? `${a.persona.speakingLanguage} · ${a.persona.gender}` : "-"}
                    </td>
                    {hostedCapabilities ? (
                      <td className="muted" data-label={t("admin.usage")}>
                        {a.usage.plan}
                        {a.entitlementActive ? " ✓" : ""}
                        <br />
                        {a.usage.periodRemaining}
                        {a.usage.bonusTurns ? `+${a.usage.bonusTurns}` : ""}/{a.usage.periodLimit}
                        {" · "}
                        {t("admin.today")} {a.usage.dayRemaining}/{a.usage.dayLimit}
                      </td>
                    ) : null}
                    <td className="admin-actions">
                      {hostedCapabilities ? (
                        <button
                          type="button"
                          className="btn-small"
                          disabled={busy}
                          onClick={() => void topup(a.email)}
                        >
                          {t("admin.topUp")}
                        </button>
                      ) : null}
                      <AdminActionMenu label={t("admin.moreActions")}>
                        {hostedCapabilities ? (
                          <button
                            type="button"
                            className="btn-small"
                            disabled={busy || a.entitlementActive}
                            onClick={() => void activate(a.email)}
                          >
                            {t("admin.activateSub")}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="btn-small"
                          disabled={busy}
                          onClick={() => void wipeAccount(a.email, "chat")}
                        >
                          {t("admin.clearChat")}
                        </button>
                        <button
                          type="button"
                          className="btn-small"
                          disabled={busy}
                          onClick={() => void wipeAccount(a.email, "memory")}
                        >
                          {t("admin.wipeMemory")}
                        </button>
                        <button
                          type="button"
                          className="btn-small"
                          disabled={busy}
                          onClick={() => void wipeAccount(a.email, "onboarding")}
                        >
                          {t("admin.wipeOnboarding")}
                        </button>
                        {(deployMode === "hosted" || devLogin) && (
                          <button
                            type="button"
                            className="btn-small danger"
                            disabled={busy}
                            onClick={() => void removeAccount(a.email)}
                          >
                            {t("admin.delete")}
                          </button>
                        )}
                      </AdminActionMenu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">{t("admin.noAccountsYet")}</p>
        )}
      </ProductPanel>
    </div>
  );
}

/** details menu that closes on outside click, Escape, and after an action. */
function AdminActionMenu({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const close = () => {
      el.open = false;
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!el.open) return;
      if (!el.contains(e.target as Node)) close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && el.open) close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return (
    <details
      ref={ref}
      className="admin-action-menu"
      onToggle={(e) => {
        const el = e.currentTarget;
        if (!el.open) return;
        // One open menu at a time.
        document.querySelectorAll("details.admin-action-menu[open]").forEach((node) => {
          const other = node as HTMLDetailsElement;
          if (other !== el) other.open = false;
        });
      }}
      onClick={(e) => {
        const btn = (e.target as HTMLElement).closest("button");
        if (btn && !btn.closest("summary") && ref.current) {
          ref.current.open = false;
        }
      }}
    >
      <summary className="btn-small">{label}</summary>
      <div className="admin-action-menu-panel">{children}</div>
    </details>
  );
}
