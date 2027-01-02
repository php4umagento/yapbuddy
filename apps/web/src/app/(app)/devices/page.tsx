"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_DEVICE_MODEL,
  deviceModelLabel,
  isKnownDeviceModel,
  listDeviceModels,
  normalizePairingCodeInput,
  pairingCodeSchema,
  type KnownDeviceModel,
  type Persona,
} from "@yapbuddy/protocol";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/lib/i18n";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errorText";
import { accountSignInHref, isAuthRequiredError } from "@/lib/session";
import { StickPairPreview } from "@/components/StickPairPreview";
import { flashSetupProfile, type PairCopyKey } from "@/lib/deviceSetup";
import {
  ProductPanel,
  SegmentedTabs,
  useTabParam,
  type SegmentedTab,
} from "@/components/SegmentedTabs";
import { DeviceMemory, type MemorySettings } from "./DeviceMemory";
import { SupportReportForm } from "@/components/SupportReportForm";

const PAIR_MODELS = listDeviceModels();

type ClientRow = {
  independent?: boolean;
  memorySettings?: MemorySettings;
  hostedLimits?: boolean;
  monthlyUsed?: number;
  monthlyLimit?: number | null;
  preferred?: boolean;
  plus?: boolean;
  id: string;
  kind: string;
  name: string;
  status: string;
  online: boolean;
  hardwareId?: string | null;
  deviceModel?: string | null;
  firmwareVersion?: string | null;
  lastBatteryPct?: number | null;
  lastRssi?: number | null;
  lastSeenAt?: string | null;
  pendingOta?: boolean;
  speakerVolume?: number | null;
};

type LatestFirmware = { version: string; channel: string } | null;
type FirmwareRelease = { version: string; size: number; active: boolean };
type ModelFirmware = { latestFirmware: LatestFirmware; firmwareReleases: FirmwareRelease[] };

/** Pair first — empty accounts land on onboarding, not an empty Sticks list. */
const DEVICES_TABS = ["pair", "sticks", "sessions"] as const;
type DevicesTab = (typeof DEVICES_TABS)[number];

export default function DevicesPage() {
  return (
    <Suspense
      fallback={
        <div className="devices-page product-shell">
          <p className="muted">…</p>
        </div>
      }
    >
      <DevicesPageInner />
    </Suspense>
  );
}

function DevicesPageInner() {
  const { t } = useI18n();
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [latestFirmware, setLatestFirmware] = useState<LatestFirmware>(null);
  const [firmwareReleases, setFirmwareReleases] = useState<FirmwareRelease[]>([]);
  /** Releases are per hardware model; a Stick only sees its own model's firmware. */
  const [firmwareByModel, setFirmwareByModel] = useState<Record<string, ModelFirmware>>({});
  /** Per-stick selected OTA target (empty = latest newer). */
  const [otaTarget, setOtaTarget] = useState<Record<string, string>>({});
  const [persona, setPersona] = useState<Persona | null>(null);
  const [code, setCode] = useState("");
  const [claimed, setClaimed] = useState(false);
  const [pairJustSucceeded, setPairJustSucceeded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const stickCountAtClaim = useRef(0);

  const searchParams = useSearchParams();
  // Ask which board first: mockup and button wording differ. `?model=` (from Flash) pre-picks it.
  const [pairModel, setPairModel] = useState<KnownDeviceModel | null>(() => {
    const q = searchParams.get("model")?.trim().toLowerCase() ?? "";
    if (isKnownDeviceModel(q)) return q;
    return PAIR_MODELS.length === 1 ? PAIR_MODELS[0].id : null;
  });
  // No board picked yet → generic "device" wording.
  const pairProfile = flashSetupProfile(pairModel ?? "");
  const pt = useCallback((key: PairCopyKey, vars?: Record<string, string>) =>
    t(pairProfile.pairCopy[key] ?? key, vars), [pairProfile, t]);
  const [tab, setTab] = useTabParam<DevicesTab>({
    tabs: DEVICES_TABS,
    // Empty accounts land on the short empty state with Pair and Flash.
    defaultTab: "sticks",
  });
  const [clientsLoaded, setClientsLoaded] = useState(false);
  const autoTabDone = useRef(false);

  const tabs = useMemo<SegmentedTab<DevicesTab>[]>(() => [
    { id: "pair", label: t("devices.tab.pair") },
    { id: "sticks", label: t("devices.tab.sticks") },
    { id: "sessions", label: t("devices.tab.sessions") },
  ], [t]);

  const refresh = useCallback(async () => {
    const [data, personaRes] = await Promise.all([
      api<{
        clients: ClientRow[];
        latestFirmware?: LatestFirmware;
        firmwareReleases?: FirmwareRelease[];
        firmwareByModel?: Record<string, ModelFirmware>;
      }>("/api/clients"),
      api<{ persona: Persona | null }>("/api/persona"),
    ]);
    const active = data.clients.filter((c) => c.status === "active");
    setClients(active);
    setLatestFirmware(data.latestFirmware ?? null);
    setFirmwareReleases(data.firmwareReleases ?? []);
    setFirmwareByModel(data.firmwareByModel ?? {});
    setPersona(personaRes.persona);
    setClientsLoaded(true);
  }, []);

  useEffect(() => {
    void refresh().catch((e) => {
      if (isAuthRequiredError(e)) {
        window.location.replace(accountSignInHref("/devices"));
        return;
      }
      setError(errorText(e, t));
    });
  }, [refresh, t]);

  // Stick Online/Offline from live WS presence; poll faster while waiting for a new pair.
  useEffect(() => {
    const ms = claimed ? 3_000 : 15_000;
    const id = window.setInterval(() => {
      void refresh().catch(() => undefined);
    }, ms);
    return () => window.clearInterval(id);
  }, [claimed, refresh]);

  useEffect(() => {
    if (!claimed) return;
    const n = clients.filter((c) => c.kind === "stick").length;
    if (n > stickCountAtClaim.current) {
      setPairJustSucceeded(true);
      setClaimed(false);
      setTab("sticks");
      setInfo(pt("devices.linkStick"));
      const tId = window.setTimeout(() => setPairJustSucceeded(false), 2200);
      return () => window.clearTimeout(tId);
    }
  }, [claimed, clients, setTab, pt]);

  const sticks = clients.filter((c) => c.kind === "stick");
  /** Distinct boards on this account — header lists latest firmware per model only when mixed. */
  const stickModels = [...new Set(sticks.map((c) => c.deviceModel || DEFAULT_DEVICE_MODEL))].sort();

  // First load: already paired → Sticks list; empty → short empty state on Sticks.
  // Respect an explicit ?tab= from the URL.
  useEffect(() => {
    if (!clientsLoaded || autoTabDone.current) return;
    autoTabDone.current = true;
    if (searchParams.get("tab")) return;
    setTab("sticks");
  }, [clientsLoaded, searchParams, setTab]);
  const browsers = clients.filter((c) => c.kind !== "stick");

  async function revokeClient(id: string) {
    if (clients.find(c => c.id === id)?.independent && !window.confirm(t("deviceMemory.remove"))) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/clients/${id}/revoke`, { method: "POST" });
      setInfo(t("devices.unlinked"));
      await refresh();
    } catch (e) {
      setError(errorText(e, t));
    } finally {
      setBusy(false);
    }
  }

  async function setStickVolume(id: string, speakerVolume: number) {
    const clamped = Math.max(0, Math.min(100, Math.round(speakerVolume)));
    setClients((prev) =>
      prev.map((c) => (c.id === id ? { ...c, speakerVolume: clamped } : c)),
    );
    setError(null);
    try {
      await api<{ ok: boolean; speakerVolume: number }>(`/api/clients/${id}/volume`, {
        method: "PATCH",
        body: JSON.stringify({ speakerVolume: clamped }),
      });
    } catch (e) {
      setError(errorText(e, t));
      await refresh();
    }
  }

  async function pushOta(id: string) {
    setBusy(true);
    setError(null);
    setInfo(null);
    const version = (otaTarget[id] ?? "").trim();
    try {
      const res = await api<{
        ok: boolean;
        delivered?: boolean;
        queued?: boolean;
        offer?: { available: boolean; version?: string };
        error?: string;
      }>(`/api/clients/${id}/push-ota`, {
        method: "POST",
        body: JSON.stringify(version ? { version } : {}),
      });
      if (res.delivered) {
        setInfo(
          res.offer?.version
            ? t("devices.otaSent", { version: res.offer.version })
            : t("devices.otaQueued"),
        );
      } else if (res.queued) {
        setInfo(t("devices.otaQueued"));
      } else {
        setInfo(t("devices.otaQueued"));
      }
      await refresh();
    } catch (e) {
      const msg = String(e);
      if (msg.includes("needs_usb_flash")) {
        setError(t("devices.otaNeedsUsb"));
      } else if (msg.includes("already_current")) {
        setError(t("devices.otaAlready"));
      } else if (msg.includes("unknown_version")) {
        setError(t("devices.otaUnknown"));
      } else if (msg.includes("battery_low")) {
        setError(t("devices.otaBatteryLow", { pct: "25" }));
      } else if (msg.includes("409") || msg.includes("no_update")) {
        setError(t("devices.otaNone"));
      } else {
        setError(errorText(e, t));
      }
    } finally {
      setBusy(false);
    }
  }

  function firmwareFor(c: ClientRow): ModelFirmware {
    const model = c.deviceModel || DEFAULT_DEVICE_MODEL;
    return firmwareByModel[model] ?? { latestFirmware, firmwareReleases };
  }

  function releaseOptionsFor(c: ClientRow): FirmwareRelease[] {
    return firmwareFor(c).firmwareReleases.filter((r) => r.version !== c.firmwareVersion);
  }

  async function nudgeStick(id: string, kind: "find" | "joke" | "hi") {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await api<{ ok: boolean; text?: string; error?: string }>(
        `/api/clients/${id}/nudge`,
        { method: "POST", body: JSON.stringify({ kind }) },
      );
      setInfo(res.text ? t("devices.nudgeSent", { line: res.text }) : t("devices.nudgeOk"));
    } catch (e) {
      const msg = String(e);
      if (msg.toLowerCase().includes("busy")) {
        setError(t("devices.nudgeBusy"));
      } else if (msg.includes("409") || msg.toLowerCase().includes("offline")) {
        setError(t("devices.nudgeOffline"));
      } else {
        setError(errorText(e, t));
      }
    } finally {
      setBusy(false);
    }
  }

  async function linkStick() {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await api<{ ok?: boolean; stickNotified?: boolean }>("/api/clients/claim-code", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      stickCountAtClaim.current = clients.filter((c) => c.kind === "stick").length;
      setPairJustSucceeded(false);
      setClaimed(true);
      setInfo(
        res.stickNotified
          ? t(
              pairModel === "amoled-216"
                ? "devices.codeRegisteredPressTheAmoled"
                : "devices.codeRegisteredPressTheStick",
            )
          : t("devices.codeRegisteredStickOffline"),
      );
      await refresh();
    } catch (e) {
      setClaimed(false);
      setError(errorText(e, t));
    } finally {
      setBusy(false);
    }
  }

  function stickHead(c: ClientRow) {
    const { latestFirmware } = firmwareFor(c);
    return (
      <div className="devices-stick-head">
        <h3 className="product-panel-title">{c.name}</h3>
        <span
          className={`badge ${c.online ? "on" : ""}`}
          title={t("devices.presenceHint")}
        >
          {c.online ? t("devices.online") : t("devices.offline")}
        </span>
        {c.pendingOta ? (
          <span className="badge badge-warn">{t("devices.otaPending")}</span>
        ) : null}
        {latestFirmware &&
        c.firmwareVersion &&
        c.firmwareVersion !== latestFirmware.version ? (
          <span className="badge badge-warn">
            {t("devices.updateAvailable", { version: latestFirmware.version })}
          </span>
        ) : null}
        {c.hardwareId ? <span className="badge">{c.hardwareId}</span> : null}
      </div>
    );
  }

  return (
    <div className="devices-page product-shell">
      <header className="product-head">
        <div className="product-head-copy">
          <h1>{t("devices.title")}</h1>
          {stickModels.length > 1 ? (
            stickModels.map((m) => {
              const latest = firmwareByModel[m]?.latestFirmware;
              return latest ? (
                <p key={m} className="muted" style={{ margin: 0 }}>
                  {t("devices.latestFirmwareFor", { model: deviceModelLabel(m), version: latest.version })}
                </p>
              ) : null;
            })
          ) : latestFirmware ? (
            <p className="muted" style={{ margin: 0 }}>
              {t("devices.latestFirmware", { version: latestFirmware.version })}
            </p>
          ) : null}
        </div>
      </header>
      <div className="seg-tabs-sticky">
        <SegmentedTabs
          tabs={tabs}
          value={tab}
          onChange={setTab}
          ariaLabel={t("devices.tabsLabel")}
        />
      </div>
      {error ? <p className="product-status is-error">{error}</p> : null}
      {info ? <p className="product-status">{info}</p> : null}

      {!clientsLoaded ? <p className="muted card">…</p> : null}

      <ProductPanel id="sticks" active={clientsLoaded && tab === "sticks"}>
        <h2 className="devices-section-title">{t("devices.pairedSticks")}</h2>
        {sticks.length ? (
          sticks.map((c) => (
            <div className="card devices-stick" key={c.id}>
              {stickHead(c)}
              <dl className="devices-stick-stats">
                <div>
                  <dt>{t("devices.model")}</dt>
                  <dd>
                    {deviceModelLabel(c.deviceModel)}{" "}
                    <Link
                      className="muted"
                      href={`/setup/flash?model=${encodeURIComponent(c.deviceModel || DEFAULT_DEVICE_MODEL)}`}
                    >
                      · {t("devices.usbFlash")}
                    </Link>
                  </dd>
                </div>
                <div>
                  <dt>{t("devices.firmware")}</dt>
                  <dd>
                    {c.firmwareVersion ? c.firmwareVersion : t("devices.fwUnknown")}
                    {(() => {
                      const latest = firmwareFor(c).latestFirmware;
                      return latest && c.firmwareVersion && c.firmwareVersion !== latest.version ? (
                        <span className="muted">
                          {" "}
                          · {t("devices.latestShort")} {latest.version}
                        </span>
                      ) : null;
                    })()}
                  </dd>
                </div>
                <div>
                  <dt>{t("devices.battery")}</dt>
                  <dd>
                    {c.lastBatteryPct != null
                      ? `${c.lastBatteryPct}%`
                      : t("devices.batteryUnknown")}
                  </dd>
                </div>
                {c.lastRssi != null ? (
                  <div>
                    <dt>Wi‑Fi</dt>
                    <dd>{c.lastRssi} dBm</dd>
                  </div>
                ) : null}
                {c.lastSeenAt ? (
                  <div className="devices-stick-stats-wide">
                    <dt>{t("devices.lastSeen")}</dt>
                    <dd>{new Date(c.lastSeenAt).toLocaleString()}</dd>
                  </div>
                ) : null}
                {c.hostedLimits && <div className="devices-stick-stats-wide">
                  <dt>{t("devices.monthlyUsed", { n: c.monthlyUsed ?? 0 })}</dt>
                  <dd>
                    <form onSubmit={e => {
                      e.preventDefault();
                      const raw = new FormData(e.currentTarget).get("limit");
                      void api(`/api/clients/${c.id}/allowance`, { method: "PATCH", body: JSON.stringify({limit: raw === "" ? null : Number(raw)}) })
                        .then(refresh).catch(err => setError(errorText(err, t)));
                    }}>
                      <label>{t("devices.deviceLimit")} <input name="limit" type="number" min={0} max={650} placeholder={t("devices.sharedPool")} defaultValue={c.monthlyLimit ?? ""} /></label>
                      <button type="submit" className="btn-ghost">{t("devices.saveLimit")}</button>
                    </form>
                    {c.plus && <button type="button" className="btn-ghost" disabled={c.preferred} onClick={() =>
                      void api(`/api/clients/${c.id}/allowance`, { method: "PATCH", body: JSON.stringify({preferred:true}) })
                        .then(refresh).catch(err => setError(errorText(err, t)))
                    }>{c.preferred ? t("devices.keptOnDowngrade") : t("devices.keepOnDowngrade")}</button>}
                  </dd>
                </div>}
                <div className="devices-stick-stats-wide devices-volume">
                  <dt>
                    {t("devices.volume")}{" "}
                    <span className="muted">{c.speakerVolume ?? 100}%</span>
                  </dt>
                  <dd>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={c.speakerVolume ?? 100}
                      disabled={busy}
                      aria-label={t("devices.volume")}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setClients((prev) =>
                          prev.map((row) =>
                            row.id === c.id ? { ...row, speakerVolume: v } : row,
                          ),
                        );
                      }}
                      onPointerUp={(e) => {
                        void setStickVolume(c.id, Number((e.target as HTMLInputElement).value));
                      }}
                      onKeyUp={(e) => {
                        if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
                          void setStickVolume(c.id, Number((e.target as HTMLInputElement).value));
                        }
                      }}
                    />
                    <p className="muted devices-volume-hint">{t("devices.volumeHint")}</p>
                  </dd>
                </div>
              </dl>
              {c.memorySettings ? <DeviceMemory clientId={c.id} settings={c.memorySettings}
                persona={persona} refresh={refresh} /> : c.independent && <p>{t("deviceMemory.independent")}</p>}
              <div className="devices-stick-actions">
                {!c.independent && <><div className="devices-action-group">
                  <button
                    type="button"
                    className="btn-small"
                    disabled={busy || !c.online}
                    onClick={() => void nudgeStick(c.id, "find")}
                    title={t("devices.nudgeFindHint")}
                  >
                    {t("devices.nudgeFind")}
                  </button>
                  <button
                    type="button"
                    className="btn-small"
                    disabled={busy || !c.online}
                    onClick={() => void nudgeStick(c.id, "joke")}
                  >
                    {t("devices.nudgeJoke")}
                  </button>
                  <button
                    type="button"
                    className="btn-small"
                    disabled={busy || !c.online}
                    onClick={() => void nudgeStick(c.id, "hi")}
                  >
                    {t("devices.nudgeHi")}
                  </button>
                </div>
                <div className="devices-action-group devices-ota">
                  <label className="devices-ota-pick muted">
                    {t("devices.otaTarget")}
                    <select
                      value={otaTarget[c.id] ?? ""}
                      disabled={busy || releaseOptionsFor(c).length === 0}
                      onChange={(e) =>
                        setOtaTarget((prev) => ({ ...prev, [c.id]: e.target.value }))
                      }
                    >
                      <option value="">{t("devices.otaLatestNewer")}</option>
                      {releaseOptionsFor(c).map((r) => (
                        <option key={r.version} value={r.version}>
                          {r.version}
                          {r.active ? ` (${t("devices.otaActive")})` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="btn-small"
                    disabled={busy}
                    onClick={() => void pushOta(c.id)}
                  >
                    {t("devices.pushOta")}
                  </button>
                </div></>}
                <button
                  type="button"
                  className="btn-small devices-danger-ghost devices-unlink"
                  disabled={busy}
                  onClick={() => void revokeClient(c.id)}
                >
                  {t("devices.unlink")}
                </button>
              </div>
            </div>
          ))
        ) : (
          <div className="card devices-empty">
            <p className="devices-empty-title">{t("devices.noSticksYet")}</p>
            <p className="muted">{t("devices.noSticksTalk")}</p>
            <p className="muted">{t("devices.noSticksHint")}</p>
            <div className="devices-empty-actions">
              <button type="button" className="btn-primary" onClick={() => setTab("pair")}>
                {t("devices.goPair")}
              </button>
              <Link href="/setup/flash" className="btn-secondary">
                {t("devices.openFlash")}
              </Link>
              <Link href="/talk" className="btn-secondary">
                {t("devices.openTalk")}
              </Link>
            </div>
          </div>
        )}
        <SupportReportForm sticks={sticks} />
      </ProductPanel>

      <ProductPanel id="pair" active={clientsLoaded && tab === "pair"}>
        <div className="card">
          <h3 className="product-panel-title">{pt("devices.addStick")}</h3>
          <p className="muted account-quiet-hint">{pt("devices.addStickIntro")}</p>
          <p className="muted devices-flash-hint">
            {t("devices.needFirmware")}{" "}
            <Link
              href={
                pairModel
                  ? `/setup/flash?model=${encodeURIComponent(pairModel)}`
                  : "/setup/flash"
              }
            >
              {t("devices.openFlash")}
            </Link>
          </p>
          {PAIR_MODELS.length > 1 ? (
            <div className="devices-pair-pick">
              <span className="devices-add-step-title">{t("devices.pairPickTitle")}</span>
              <span className="muted">{t("devices.pairPickHint")}</span>
              <div className="flash-device-grid" role="radiogroup" aria-label={t("devices.pairPickTitle")}>
                {PAIR_MODELS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={m.id === pairModel}
                    className="flash-device-card choice-card"
                    onClick={() => setPairModel(m.id)}
                  >
                    <strong>{m.displayName}</strong>
                    <span className="muted">{m.chipFamily}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {pairModel ? (
            <div className="devices-pair-layout">
              {pairProfile.pairPreview ? (
                <StickPairPreview
                  code={code}
                  waiting={claimed}
                  paired={pairJustSucceeded}
                  model={pairProfile.pairPreview}
                />
              ) : null}
              <ol className="devices-add-steps">
                {sticks.length ? (
                  <li>
                    <span className="devices-add-step-title">{t("devices.addStepUnlinkTitle")}</span>
                    <span className="muted">{t("devices.addStepUnlinkBody")}</span>
                  </li>
                ) : null}
                <li>
                  <span className="devices-add-step-title">{pt("devices.addStepCodeTitle")}</span>
                  <span className="muted">{pt("devices.addStepCodeBody")}</span>
                  <form
                    className="devices-claim"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!busy && pairingCodeSchema.safeParse(code).success) void linkStick();
                    }}
                  >
                    <label>
                      {pt("devices.stickCode")}
                      <input
                        value={code}
                        onChange={(e) => {
                          setClaimed(false);
                          setPairJustSucceeded(false);
                          setInfo(null);
                          setCode(normalizePairingCodeInput(e.target.value));
                        }}
                        autoCapitalize="characters"
                        maxLength={32}
                        placeholder="7K3MP 8D4WX"
                        autoComplete="one-time-code"
                        spellCheck={false}
                      />
                    </label>
                    <button type="submit" disabled={busy || !pairingCodeSchema.safeParse(code).success}>
                      {pt("devices.linkStick")}
                    </button>
                  </form>
                </li>
                <li>
                  <span className="devices-add-step-title">{pt("devices.addStepPressTitle")}</span>
                  <span className="muted">{pt("devices.addStepPressBody")}</span>
                  {claimed ? (
                    <p className="product-status">{pt("devices.waitingForStick", { code })}</p>
                  ) : null}
                </li>
              </ol>
            </div>
          ) : null}
        </div>
      </ProductPanel>

      <ProductPanel id="sessions" active={clientsLoaded && tab === "sessions"}>
        <div className="devices-top-grid">
          {persona ? (
            <div className="card devices-buddy-card">
              <div className="devices-buddy-head">
                <h3 className="product-panel-title">{t("devices.yourBuddy")}</h3>
                <p className="devices-buddy-name">{persona.displayName}</p>
              </div>
              <p className="muted">
                {persona.animal} · {persona.gender} · {persona.speakingLanguage}
              </p>
              <Link href="/account?tab=buddy" className="btn-secondary">
                {t("devices.buddySettings")}
              </Link>
            </div>
          ) : null}

          <div className="card">
            <h3 className="product-panel-title">{t("devices.browser")}</h3>
            {browsers.length ? (
              <ul className="devices-session-list">
                {browsers.map((c) => (
                  <li key={c.id} className="devices-session">
                    <div className="devices-session-copy">
                      <strong>{c.name}</strong>
                      <span className={`badge ${c.online ? "on" : ""}`}>
                        {c.online ? t("devices.online") : t("devices.offline")}
                      </span>
                      <span className="badge">{c.kind}</span>
                    </div>
                    <button
                      className="btn-ghost devices-danger-ghost"
                      type="button"
                      disabled={busy}
                      onClick={() => void revokeClient(c.id)}
                    >
                      {t("devices.disconnect")}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">{t("devices.noWebSessionYetOpen")}</p>
            )}
          </div>
        </div>
      </ProductPanel>
    </div>
  );
}
