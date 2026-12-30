"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Script from "next/script";
import Link from "next/link";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { DeviceStick, type StickSetupScreen } from "@/components/DeviceStick";
import { useInView, usePrefersReducedMotion } from "@/lib/motion";
import {
  DEFAULT_DEVICE_MODEL,
  DEVICE_MODELS,
  deviceModelLabel,
  isKnownDeviceModel,
  listDeviceModels,
  parseUsbDeviceInfo,
  webFlashManifestPath,
  type KnownDeviceModel,
  type UiLocale,
  type UsbDeviceInfo,
} from "@yapbuddy/protocol";
import { flashSetupProfile, type FlashCopyKey } from "@/lib/deviceSetup";

const FLASH_MODELS = listDeviceModels();

/** `?model=` from Devices (USB reflash link); null when absent or off-catalog. */
function modelFromQuery(search: string): KnownDeviceModel | null {
  const m = new URLSearchParams(search).get("model")?.trim().toLowerCase() ?? "";
  return isKnownDeviceModel(m) ? m : null;
}

/**
 * Which board is on USB. New firmware puts the model on YBREADY; if we missed the boot line
 * (or it is bare), ask with YBINFO. No answer = pre-0.3.101 firmware, which only shipped for stick-s3.
 */
async function readUsbDeviceInfo(session: SerialSession, readyLine: string | null): Promise<UsbDeviceInfo> {
  const fromReady = readyLine ? parseUsbDeviceInfo(readyLine) : null;
  if (fromReady && !fromReady.legacy) return fromReady;
  await writeLine(session.port, "YBINFO");
  try {
    const info = parseUsbDeviceInfo(await waitForPrefix(session, "YBINFO", 1500));
    if (info) return info;
  } catch {
    /* legacy firmware ignores YBINFO */
  }
  return { model: DEFAULT_DEVICE_MODEL, fw: fromReady?.fw ?? null, legacy: true };
}
const CORE_HOST_KEY = "yapbuddy_flash_core_host";
const CORE_PORT_KEY = "yapbuddy_flash_core_port";
const SETUP_HW_KEY = "yapbuddy_flash_hardware_id";
const STICK_LANG_KEY = "yapbuddy_flash_stick_lang";

/** Native names — the flasher may be setting up a Stick for someone in another country. */
const STICK_LANGS: readonly { id: UiLocale; label: string }[] = [
  { id: "en", label: "English" },
  { id: "pl", label: "Polski" },
  { id: "fr", label: "Français" },
  { id: "es", label: "Español" },
  { id: "hi", label: "हिन्दी" },
];

function isStickLang(v: string | null): v is UiLocale {
  return STICK_LANGS.some((l) => l.id === v);
}

/** YBLANG shipped in 0.3.108; older firmware ignores it, so skip the auto-send wait. */
function fwSupportsYblang(fw: string | null | undefined): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(fw ?? "");
  if (!m) return false;
  const [maj, min, pat] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return maj > 0 || min > 3 || (min === 3 && pat >= 108);
}

async function markSetupProgress(hardwareId: string | null | undefined, steps: string[]) {
  const hw = (hardwareId ?? "").trim();
  if (hw.length < 4 || !steps.length) return;
  try {
    await api("/api/setup/progress", {
      method: "PATCH",
      body: JSON.stringify({ hardwareId: hw, steps }),
    });
  } catch {
    /* wizard progress is best-effort — flash must not fail if Core is down */
  }
}

type SerialPortEx = {
  open: (opts: { baudRate: number }) => Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  close: () => Promise<void>;
  setSignals?: (s: { dataTerminalReady?: boolean; requestToSend?: boolean }) => Promise<void>;
};

type SerialSession = {
  port: SerialPortEx;
  buf: string;
  /** One reader only — racing reader.read() with timeouts breaks Web Serial. */
  pumpStop: boolean;
  pumpDone: Promise<void>;
};

function defaultHost(): string {
  if (typeof window === "undefined") return "192.168.1.10";
  const h = window.location.hostname;
  if (!h || h === "localhost" || h === "127.0.0.1") return "192.168.1.10";
  return h;
}

const noop = () => {};

/** Same CSS Stick mock as the home page. Setup strings match firmware ui.cpp. */
function FlashStickPreview({
  version,
  linkLabel,
  linkState,
  batteryLabel,
  caption,
  setup,
  usb = "out",
  boot = false,
  usbBusy = false,
  extra,
  onReplayBoot,
  replayLabel = "Replay",
}: {
  version: string;
  linkLabel: string;
  linkState: "ok" | "wifi" | "down";
  batteryLabel?: string;
  caption: string;
  setup: StickSetupScreen;
  usb?: "in" | "out";
  boot?: boolean;
  usbBusy?: boolean;
  extra?: ReactNode;
  onReplayBoot?: () => void;
  replayLabel?: string;
}) {
  return (
    <div className="flash-stick-stage">
      <DeviceStick
        face="offline"
        interactive={false}
        holding={false}
        onHoldStart={noop}
        onHoldEnd={noop}
        holdLabel=""
        linkLabel={linkLabel}
        linkState={linkState}
        batteryLabel={batteryLabel}
        version={version}
        caption={caption}
        setup={setup}
        usb={usb}
        boot={boot}
        usbBusy={usbBusy}
      />
      {extra}
      {onReplayBoot ? (
        <button type="button" className="btn-ghost flash-replay" onClick={onReplayBoot}>
          {replayLabel}
        </button>
      ) : null}
    </div>
  );
}

/** Stick YBCFG wants host + port (ws.begin). Derive from CORE_URL / APP_URL. */
function parseCoreEndpoint(coreUrl: string, appUrl?: string): { host: string; port: string } {
  const raw = (coreUrl || appUrl || "").trim();
  if (!raw) return { host: defaultHost(), port: "8081" };
  try {
    const u = new URL(raw.replace(/^ws/i, "http"));
    const port =
      u.port ||
      (u.protocol === "https:" ? "443" : u.hostname === "localhost" || u.hostname === "127.0.0.1" ? "8080" : "80");
    return { host: u.hostname, port };
  } catch {
    return { host: defaultHost(), port: "8081" };
  }
}

type EspWebClosedDetail = {
  improv?: boolean;
  provisioned?: boolean;
  error?: boolean;
};

function mountInstallButton(
  host: HTMLDivElement,
  label: string,
  manifest: string,
  onClosed?: (detail: EspWebClosedDetail) => void,
) {
  host.replaceChildren();
  const btn = document.createElement("esp-web-install-button");
  btn.setAttribute("manifest", manifest);
  const activate = document.createElement("button");
  activate.setAttribute("slot", "activate");
  activate.className = "btn-primary";
  activate.textContent = label;
  btn.appendChild(activate);
  if (onClosed) {
    btn.addEventListener("closed", ((ev: Event) => {
      const detail = (ev as CustomEvent<EspWebClosedDetail>).detail ?? {};
      onClosed(detail);
    }) as EventListener);
  }
  host.appendChild(btn);
}

/** First 5 chars + *** for compact lists (Stick + flash UI). */
function shortSsid(ssid: string): string {
  if (!ssid) return "-";
  return `${ssid.slice(0, 5)}***`;
}

function parseWifiListLine(line: string): string[] {
  // YBWIFI 0=Home 1=Office 2=
  if (!line.startsWith("YBWIFI")) return [];
  const slots = ["", "", ""];
  const re = /(\d)=([^\s]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const i = Number(m[1]);
    if (i >= 0 && i < 3) slots[i] = (m[2] || "").replace(/_/g, " ");
  }
  return slots;
}

function webSerial() {
  const serial = (navigator as Navigator & {
    serial?: { requestPort: () => Promise<SerialPortEx> };
  }).serial;
  return typeof serial?.requestPort === "function" ? serial : undefined;
}

async function openStickSerial(): Promise<SerialPortEx> {
  const serial = webSerial();
  if (!window.isSecureContext || !serial) throw new Error("Need Chrome/Edge (Web Serial).");
  const port = await serial.requestPort();
  try {
    await port.setSignals?.({ dataTerminalReady: false, requestToSend: false });
  } catch {
    /* ignore */
  }
  await port.open({ baudRate: 115200 });
  try {
    await port.setSignals?.({ dataTerminalReady: false, requestToSend: false });
  } catch {
    /* ignore */
  }
  // First open may reset Stick once — wait for boot.
  await new Promise((r) => setTimeout(r, 2000));
  return port;
}

async function writeLine(port: SerialPortEx, line: string) {
  const writer = port.writable?.getWriter();
  if (!writer) throw new Error("no writable");
  try {
    await writer.write(new TextEncoder().encode(line.endsWith("\n") ? line : `${line}\n`));
  } finally {
    writer.releaseLock();
  }
}

function startSerialPump(session: SerialSession) {
  const reader = session.port.readable?.getReader();
  if (!reader) throw new Error("no readable");
  const dec = new TextDecoder();
  session.pumpDone = (async () => {
    try {
      while (!session.pumpStop) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) session.buf += dec.decode(value, { stream: true });
      }
    } catch {
      /* port closed */
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
  })();
}

function takeLineWithPrefix(session: SerialSession, prefix: string): string | null {
  const lines = session.buf.split(/\r?\n/);
  for (let i = 0; i < lines.length - 1; i++) {
    const t = lines[i]!.trim();
    if (t.startsWith(prefix)) {
      session.buf = lines.slice(i + 1).join("\n");
      return t;
    }
  }
  // Keep incomplete last line
  if (lines.length) session.buf = lines[lines.length - 1] ?? "";
  return null;
}

async function waitForPrefix(session: SerialSession, prefix: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = takeLineWithPrefix(session, prefix);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`timeout waiting for ${prefix}`);
}

/** Starting Stick chrome language (NVS `lang`); Core overwrites it after pairing. */
async function applyStickLang(
  session: SerialSession,
  lang: UiLocale,
  attempts: number,
): Promise<"ok" | "unsupported" | "no_reply"> {
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 400));
    session.buf = "";
    await writeLine(session.port, `YBLANG lang=${lang}`);
    try {
      const line = await waitForPrefix(session, "YBLANG", 2500);
      return line.includes("err=") ? "unsupported" : "ok";
    } catch {
      /* retry */
    }
  }
  return "no_reply";
}

export default function FlashPage() {
  const { t, locale } = useI18n();
  const installRef = useRef<HTMLDivElement>(null);
  const wifiRef = useRef<HTMLDivElement>(null);
  /** Keep USB open — re-open resets the Stick every time. */
  const serialRef = useRef<SerialSession | null>(null);
  const [serialConnected, setSerialConnected] = useState(false);
  const [serialSupport, setSerialSupport] = useState<"available" | "unsupported" | "insecure" | null>(null);
  const usbUnavailable = serialSupport !== "available";

  useEffect(() => {
    setSerialSupport(!window.isSecureContext ? "insecure" : webSerial() ? "available" : "unsupported");
  }, []);
  const [model, setModel] = useState<KnownDeviceModel>(DEFAULT_DEVICE_MODEL);
  /** One board in the catalog → nothing to choose. Several → steps stay hidden until picked. */
  const [modelPicked, setModelPicked] = useState(FLASH_MODELS.length === 1);
  const [usbDevice, setUsbDevice] = useState<UsbDeviceInfo | null>(null);
  const [setupHardwareId, setSetupHardwareId] = useState<string | null>(null);
  const [usbChecking, setUsbChecking] = useState(false);
  const profile = flashSetupProfile(model);
  // Not under /files/* — Caddy routes that to MinIO. One manifest dir per hardware model.
  const manifestBase = webFlashManifestPath(model);
  const modelInfo = DEVICE_MODELS[model];
  const [manifestOk, setManifestOk] = useState<boolean | null>(null);
  const [fwVersion, setFwVersion] = useState<string | null>(null);
  /** Bust CF/browser caches of manifest + bins (same path reused across versions). */
  const manifest = fwVersion ? `${manifestBase}?v=${encodeURIComponent(fwVersion)}` : null;
  const [coreHost, setCoreHost] = useState("");
  const [corePort, setCorePort] = useState("8081");
  /** Hosted cloud: Core URL locked to this deploy. Self-host: editable LAN/host. */
  const [coreLocked, setCoreLocked] = useState(false);
  const [cfgStatus, setCfgStatus] = useState("");
  const [cfgTone, setCfgTone] = useState<"ok" | "error" | "info">("info");
  const [cfgBusy, setCfgBusy] = useState(false);
  const [wifiSlots, setWifiSlots] = useState<string[] | null>(null);
  const [wifiBusy, setWifiBusy] = useState(false);
  const [wifiStatus, setWifiStatus] = useState("");
  const [wifiTone, setWifiTone] = useState<"ok" | "error" | "info">("info");
  const [stickLang, setStickLang] = useState<UiLocale>("en");
  /** Explicit pick (or saved one) stops following the page locale. */
  const stickLangPickedRef = useRef(false);
  const stickLangRef = useRef<UiLocale>("en");
  /** Last lang the Stick confirmed on the current USB session. */
  const stickLangSentRef = useRef<UiLocale | null>(null);
  const [langBusy, setLangBusy] = useState(false);
  const [langStatus, setLangStatus] = useState("");
  const [langTone, setLangTone] = useState<"ok" | "error" | "info">("info");
  /** Desk localhost only — never show prepare-script copy on hosted. */
  const [localDesk, setLocalDesk] = useState(false);
  /** Hosted: auto YBCFG once after Improv / wifi list shows a network. */
  const autoCoreSentRef = useRef(false);
  const autoCoreAttemptedRef = useRef(false);
  const coreLockedRef = useRef(false);
  const sendCoreUrlRef = useRef<() => Promise<void>>(async () => undefined);
  const refreshWifiRef = useRef<() => Promise<void>>(async () => undefined);
  const [bootKey, setBootKey] = useState(0);
  const [bootPlay, setBootPlay] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const [step1Ref, step1InView] = useInView<HTMLElement>({ once: true, threshold: 0.35 });

  useEffect(() => {
    if (!step1InView) return;
    setBootPlay(true);
  }, [step1InView]);

  useEffect(() => {
    if (!bootPlay || reducedMotion) return;
    const id = window.setTimeout(() => setBootPlay(false), 1100);
    return () => window.clearTimeout(id);
  }, [bootPlay, bootKey, reducedMotion]);

  const firstWifi = wifiSlots?.find((s) => s.trim()) ?? "";
  const wifiLinked = Boolean(firstWifi);
  const coreSent = cfgTone === "ok";
  const progressHw =
    setupHardwareId || usbDevice?.hardwareId || (typeof window !== "undefined" ? localStorage.getItem(SETUP_HW_KEY) : null);
  const ver = fwVersion ?? "…";

  useEffect(() => {
    if (wifiLinked) void markSetupProgress(progressHw, ["improv_wifi"]);
  }, [wifiLinked, progressHw]);

  useEffect(() => {
    if (coreSent) void markSetupProgress(progressHw, ["core_cfg_sent"]);
  }, [coreSent, progressHw]);

  useEffect(() => {
    if (modelPicked) void markSetupProgress(progressHw, ["device_picked"]);
  }, [modelPicked, progressHw]);
  const tc = useCallback((key: FlashCopyKey, vars?: Record<string, string | number>) =>
    t(profile.copy[key] ?? key, vars), [profile, t]);
  const wifiMax = wifiSlots?.length || profile.wifiSlots;
  /** Board on USB ≠ selected board: never offer this page's image to it. */
  const usbMismatch: "switch" | "unknown" | null =
    usbDevice && usbDevice.model !== model
      ? isKnownDeviceModel(usbDevice.model)
        ? "switch"
        : "unknown"
      : null;

  const setWifiMsg = useCallback((text: string, tone: "ok" | "error" | "info" = "info") => {
    setWifiStatus(text);
    setWifiTone(tone);
  }, []);
  const setCfgMsg = useCallback((text: string, tone: "ok" | "error" | "info" = "info") => {
    setCfgStatus(text);
    setCfgTone(tone);
  }, []);

  useEffect(() => {
    const h = window.location.hostname;
    setLocalDesk(h === "localhost" || h === "127.0.0.1");
    const fromQuery = modelFromQuery(window.location.search);
    if (fromQuery) {
      setModel(fromQuery);
      setModelPicked(true);
    }
    try {
      const savedHw = localStorage.getItem(SETUP_HW_KEY);
      if (savedHw) setSetupHardwareId(savedHw);
      const savedLang = localStorage.getItem(STICK_LANG_KEY);
      if (isStickLang(savedLang)) {
        stickLangPickedRef.current = true;
        setStickLang(savedLang);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!stickLangPickedRef.current && isStickLang(locale)) setStickLang(locale);
  }, [locale]);

  stickLangRef.current = stickLang;

  const setLangMsg = useCallback((text: string, tone: "ok" | "error" | "info" = "info") => {
    setLangStatus(text);
    setLangTone(tone);
  }, []);

  const reportStickLang = useCallback(
    (res: "ok" | "unsupported" | "no_reply", lang: UiLocale) => {
      const label = STICK_LANGS.find((l) => l.id === lang)?.label ?? lang;
      if (res === "ok") setLangMsg(t("flash.stickLangDone", { lang: label }), "ok");
      else setLangMsg(t("flash.stickLangOldFirmware"), "error");
    },
    [t, setLangMsg],
  );

  const pickModel = useCallback((next: KnownDeviceModel) => {
    setModel(next);
    setModelPicked(true);
    const url = new URL(window.location.href);
    if (next === DEFAULT_DEVICE_MODEL) url.searchParams.delete("model");
    else url.searchParams.set("model", next);
    window.history.replaceState(null, "", url);
    void markSetupProgress(
      setupHardwareId || (typeof window !== "undefined" ? localStorage.getItem(SETUP_HW_KEY) : null),
      ["device_picked"],
    );
  }, [setupHardwareId]);

  const rememberHardwareId = useCallback((hw: string | null | undefined) => {
    const id = (hw ?? "").trim().toUpperCase();
    if (id.length < 4) return;
    setSetupHardwareId(id);
    try {
      localStorage.setItem(SETUP_HW_KEY, id);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void api<{
      deployMode: "selfhosted" | "hosted";
      hostedCapabilities?: boolean;
      coreUrl?: string;
      appUrl?: string;
    }>("/api/config/public")
      .then((r) => {
        const locked = r.deployMode === "hosted" || Boolean(r.hostedCapabilities);
        setCoreLocked(locked);
        if (locked || r.coreUrl || r.appUrl) {
          const ep = parseCoreEndpoint(r.coreUrl || "", r.appUrl);
          setCoreHost(ep.host);
          setCorePort(ep.port);
          return;
        }
        const savedHost = localStorage.getItem(CORE_HOST_KEY);
        const savedPort = localStorage.getItem(CORE_PORT_KEY);
        setCoreHost(savedHost || defaultHost());
        setCorePort(savedPort || "8081");
      })
      .catch(() => {
        setCoreLocked(false);
        setCoreHost(localStorage.getItem(CORE_HOST_KEY) || defaultHost());
        setCorePort(localStorage.getItem(CORE_PORT_KEY) || "8081");
      });
  }, []);

  useEffect(() => {
    let live = true;
    setManifestOk(null);
    setFwVersion(null);
    void fetch(`${manifestBase}?t=${Date.now()}`, { cache: "no-store" })
      .then(async (r) => {
        if (!live) return;
        setManifestOk(r.ok);
        if (!r.ok) return;
        try {
          const j = (await r.json()) as { version?: string };
          if (live && j.version) setFwVersion(j.version);
        } catch {
          /* ignore */
        }
      })
      .catch(() => live && setManifestOk(false));
    return () => {
      live = false;
    };
  }, [manifestBase]);

  useEffect(() => {
    if (!modelPicked && usbDevice && isKnownDeviceModel(usbDevice.model)) pickModel(usbDevice.model);
  }, [modelPicked, usbDevice, pickModel]);

  // Release USB when leaving the page.
  useEffect(() => {
    return () => {
      const s = serialRef.current;
      serialRef.current = null;
      if (s) {
        s.pumpStop = true;
        void s.port.close().catch(() => undefined);
      }
    };
  }, []);

  const ensureSerial = useCallback(async (): Promise<SerialSession> => {
    if (serialRef.current) return serialRef.current;
    setWifiMsg(tc("flash.openingUsbRebootOkWaiting"), "info");
    const port = await openStickSerial();
    const session: SerialSession = {
      port,
      buf: "",
      pumpStop: false,
      pumpDone: Promise.resolve(),
    };
    startSerialPump(session);
    serialRef.current = session;
    setSerialConnected(true);
    let readyLine: string | null = null;
    try {
      readyLine = await waitForPrefix(session, "YBREADY", 20000);
      setWifiMsg(t("flash.usbReady"), "ok");
    } catch {
      setWifiMsg(t("flash.usbOpenNoYbreadyTry"), "info");
    }
    const info = await readUsbDeviceInfo(session, readyLine);
    setUsbDevice(info);
    rememberHardwareId(info.hardwareId);
    const hw = info.hardwareId || setupHardwareId || localStorage.getItem(SETUP_HW_KEY);
    void markSetupProgress(hw, ["serial_connected", ...(readyLine ? (["flash_done"] as const) : [])]);
    if (readyLine) setWifiMsg(t("flash.usbReadyModel", { model: deviceModelLabel(info.model) }), "ok");
    stickLangSentRef.current = null;
    if (fwSupportsYblang(info.fw)) {
      const lang = stickLangRef.current;
      const res = await applyStickLang(session, lang, 1);
      if (res === "ok") stickLangSentRef.current = lang;
      reportStickLang(res, lang);
    }
    return session;
  }, [t, tc, setWifiMsg, rememberHardwareId, setupHardwareId, reportStickLang]);

  const sendStickLang = useCallback(
    async (lang: UiLocale) => {
      setLangBusy(true);
      setLangMsg(t("flash.stickLangSending"), "info");
      const fresh = !serialRef.current;
      try {
        const session = await ensureSerial();
        // A fresh session may already have applied this pick inside ensureSerial.
        if (!(fresh && stickLangSentRef.current === lang)) {
          const res = await applyStickLang(session, lang, 3);
          if (res === "ok") stickLangSentRef.current = lang;
          reportStickLang(res, lang);
        }
      } catch (err) {
        setLangMsg(err instanceof Error ? err.message : String(err), "error");
      } finally {
        // Opened only for this — release USB so Install / Improv can claim it.
        if (fresh) {
          const s = serialRef.current;
          serialRef.current = null;
          setSerialConnected(false);
          if (s) {
            s.pumpStop = true;
            await s.port.close().catch(() => undefined);
          }
        }
        setLangBusy(false);
      }
    },
    [t, ensureSerial, setLangMsg, reportStickLang],
  );

  const pickStickLang = useCallback(
    (lang: UiLocale) => {
      stickLangPickedRef.current = true;
      setStickLang(lang);
      stickLangRef.current = lang;
      try {
        localStorage.setItem(STICK_LANG_KEY, lang);
      } catch {
        /* ignore */
      }
      setLangMsg("", "info");
      if (serialRef.current) void sendStickLang(lang);
    },
    [setLangMsg, sendStickLang],
  );

  const disconnectSerial = useCallback(async () => {
    const s = serialRef.current;
    serialRef.current = null;
    setSerialConnected(false);
    setUsbDevice(null);
    if (s) {
      s.pumpStop = true;
      await s.port.close().catch(() => undefined);
    }
    setWifiMsg(t("flash.usbDisconnected"), "info");
  }, [t, setWifiMsg]);

  const checkUsbDevice = useCallback(async () => {
    setUsbChecking(true);
    try {
      await ensureSerial();
    } catch (err) {
      setWifiMsg(err instanceof Error ? err.message : String(err), "error");
    } finally {
      const s = serialRef.current;
      serialRef.current = null;
      setSerialConnected(false);
      if (s) {
        s.pumpStop = true;
        await s.port.close().catch(() => undefined);
      }
      setUsbChecking(false);
    }
  }, [ensureSerial, setWifiMsg]);

  const wifiCmd = useCallback(
    async (cmd: string): Promise<string[]> => {
      const session = await ensureSerial();
      let lastErr = "No YBWIFI reply";
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 400));
        // Drop stale buffered lines from boot/logs before each try.
        session.buf = "";
        await writeLine(session.port, cmd);
        try {
          const line = await waitForPrefix(session, "YBWIFI", 6000);
          return parseWifiListLine(line);
        } catch (e) {
          lastErr = e instanceof Error ? e.message : String(e);
        }
      }
      throw new Error(`${lastErr}. Close Improv first. Stick 0.3.0+ (YBWIFI).`);
    },
    [ensureSerial],
  );

  const sendCoreUrl = useCallback(async () => {
    const host = coreHost.trim();
    const portNum = Number(corePort);
    if (!coreLocked && (!/^[a-zA-Z0-9.-]+$/.test(host) || /^(localhost|127\.|0\.)/i.test(host) ||
        ![443, 8443].includes(portNum))) {
      setCfgMsg(t("flash.needDnsHttps"), "error");
      return;
    }
    if (!host) {
      setCfgMsg(t("flash.enterCoreHost"), "error");
      return;
    }
    setCfgBusy(true);
    setCfgMsg(t("flash.sendingCore"), "info");
    try {
      if (!coreLocked) {
        localStorage.setItem(CORE_HOST_KEY, host);
        localStorage.setItem(CORE_PORT_KEY, String(portNum));
      }
      const session = await ensureSerial();
      await writeLine(session.port, `YBCFG host=${host} port=${portNum}`);
      autoCoreSentRef.current = true;
      setCfgMsg(t("flash.sentCore", { host, portNum }), "ok");
      void markSetupProgress(progressHw, ["core_cfg_sent"]);
    } catch (err) {
      autoCoreAttemptedRef.current = false;
      setCfgMsg(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCfgBusy(false);
    }
  }, [coreHost, corePort, coreLocked, t, ensureSerial, setCfgMsg, progressHw]);

  const refreshWifi = useCallback(async () => {
    setWifiBusy(true);
    setWifiMsg(t("flash.listingNetworks"), "info");
    try {
      const slots = await wifiCmd("YBWIFI list");
      setWifiSlots(slots);
      const n = slots.filter(Boolean).length;
      setWifiMsg(t("flash.savedNetworksCount", { n, max: slots.length || profile.wifiSlots }), "ok");
    } catch (err) {
      setWifiMsg(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setWifiBusy(false);
    }
  }, [t, wifiCmd, setWifiMsg, profile]);

  sendCoreUrlRef.current = sendCoreUrl;
  refreshWifiRef.current = refreshWifi;
  coreLockedRef.current = coreLocked;

  const tryAutoSendCore = useCallback(() => {
    if (!coreLockedRef.current || autoCoreSentRef.current || autoCoreAttemptedRef.current) return;
    autoCoreAttemptedRef.current = true;
    void sendCoreUrlRef.current();
  }, []);

  const afterImprovClosed = useCallback(
    (detail: EspWebClosedDetail) => {
      if (detail.error || !detail.provisioned) return;
      void (async () => {
        // Improv dialog releases the serial port on close; wait then reclaim.
        await new Promise((r) => setTimeout(r, 900));
        try {
          await refreshWifiRef.current();
        } catch {
          /* list is best-effort; Core send still worth trying when hosted */
        }
        tryAutoSendCore();
      })();
    },
    [tryAutoSendCore],
  );

  // Hosted fallback: user listed Wi‑Fi after Improv without the closed event firing.
  useEffect(() => {
    if (!coreLocked || !wifiLinked || !coreHost.trim() || cfgBusy) return;
    tryAutoSendCore();
  }, [coreLocked, wifiLinked, coreHost, cfgBusy, tryAutoSendCore]);

  useEffect(() => {
    if (usbUnavailable || !modelPicked || !manifestOk || !manifest) return;
    if (installRef.current) {
      mountInstallButton(installRef.current, t("flash.1InstallFirmware"), manifest, afterImprovClosed);
    }
    if (wifiRef.current) {
      mountInstallButton(wifiRef.current, t("flash.2SetAddWiFi"), manifest, afterImprovClosed);
    }
  }, [usbUnavailable, modelPicked, manifestOk, manifest, t, afterImprovClosed]);

  const deleteWifiSlot = useCallback(
    async (slot: number) => {
      setWifiBusy(true);
      try {
        const slots = await wifiCmd(`YBWIFI del=${slot}`);
        setWifiSlots(slots);
        setWifiMsg(t("flash.deleted"), "ok");
      } catch (err) {
        setWifiMsg(err instanceof Error ? err.message : String(err), "error");
      } finally {
        setWifiBusy(false);
      }
    },
    [t, wifiCmd, setWifiMsg],
  );

  const clearAllWifi = useCallback(async () => {
    if (!confirm(tc("flash.clearAllWiFiOn"))) return;
    setWifiBusy(true);
    try {
      const slots = await wifiCmd("YBWIFI clear");
      setWifiSlots(slots);
      setWifiMsg(t("flash.cleared"), "ok");
    } catch (err) {
      setWifiMsg(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setWifiBusy(false);
    }
  }, [t, tc, wifiCmd, setWifiMsg]);

  const usbCheckButton = (
    <button
      type="button"
      className="btn-secondary"
      disabled={usbUnavailable || usbChecking || serialConnected}
      onClick={() => void checkUsbDevice()}
    >
      {t("flash.checkUsbDevice")}
    </button>
  );

  return (
    <div className="flash-page product-shell">
      <header className="product-head">
        <div className="product-head-copy">
          <h1>{t("nav.flash")}</h1>
          <p className="muted flash-lede">{t("flash.chromeEdgeUsbWiFi")}</p>
          {modelPicked ? (
            <p className="muted flash-lede" data-testid="flash-model">
              {t("flash.firmwareFor", { model: modelInfo.displayName, chip: modelInfo.chipFamily })}
            </p>
          ) : null}
        </div>
        {fwVersion ? (
          <span className="badge on flash-version">
            {t("flash.version")} {fwVersion}
          </span>
        ) : null}
      </header>

      {serialSupport === "unsupported" || serialSupport === "insecure" ? (
        <p className="product-status is-error" role="alert" data-testid="flash-browser-warning">
          {t(serialSupport === "insecure" ? "flash.webSerialInsecure" : "flash.webSerialUnsupported")}
        </p>
      ) : null}

      {FLASH_MODELS.length > 1 ? (
        <section className="card flash-step flash-step-device" data-testid="flash-device-pick">
          <h2 className="flash-step-title">{t("flash.pickDeviceTitle")}</h2>
          <p className="muted flash-note">{t("flash.pickDeviceHint")}</p>
          <div className="flash-device-grid" role="radiogroup" aria-label={t("flash.deviceModel")}>
            {FLASH_MODELS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={modelPicked && m.id === model}
                className="flash-device-card choice-card"
                disabled={serialConnected}
                onClick={() => pickModel(m.id)}
              >
                <strong>{m.displayName}</strong>
                <span className="muted">{m.chipFamily}</span>
              </button>
            ))}
          </div>
          <div className="flash-wifi-actions">
            {usbCheckButton}
          </div>
          <p className="muted flash-note">{t("flash.checkUsbDeviceHint")}</p>
        </section>
      ) : null}

      {usbMismatch ? (
        <div className="product-status is-error flash-usb-mismatch" role="alert" data-testid="flash-usb-mismatch">
          <p style={{ margin: 0 }}>
            {usbMismatch === "switch"
              ? t("flash.usbModelMismatch", {
                  usb: deviceModelLabel(usbDevice!.model),
                  picked: modelInfo.displayName,
                })
              : t("flash.usbUnknownModel", { usb: usbDevice!.model })}
          </p>
          {usbMismatch === "switch" ? (
            <button
              type="button"
              className="btn-small"
              disabled={serialConnected}
              onClick={() => pickModel(usbDevice!.model as KnownDeviceModel)}
            >
              {t("flash.switchToModel", { model: deviceModelLabel(usbDevice!.model) })}
            </button>
          ) : null}
        </div>
      ) : usbDevice && !serialConnected ? (
        <p className="product-status is-ok" data-testid="flash-usb-ok">
          {t("flash.usbReadyModel", { model: deviceModelLabel(usbDevice.model) })}
        </p>
      ) : null}

      {!modelPicked ? null : manifestOk === null ? (
        <div className="card">
          <p className="muted flash-note">{t("flash.checkingFirmware")}</p>
        </div>
      ) : manifestOk ? (
        <>
          {!usbUnavailable && <Script
            src="https://unpkg.com/esp-web-tools@10.1.0/dist/web/install-button.js"
            type="module"
            strategy="afterInteractive"
          />}

          <section
            ref={step1Ref}
            className={`card flash-step${serialConnected ? " is-done" : ""}`}
          >
            <h2 className="flash-step-title">{t("flash.step1Firmware")}</h2>
            <div className="flash-step-body">
              <figure className="flash-step-visual">
                {profile.preview === "stick-s3" ? (
                  <FlashStickPreview
                    key={bootKey}
                    version={ver}
                    linkLabel={t("flash.chrome.noWifi")}
                    linkState="down"
                    batteryLabel={serialConnected || bootPlay || reducedMotion ? "+92%" : "92%"}
                    caption={t("flash.chrome.scanQr")}
                    setup={{
                      title: "",
                      portal: { apName: "YapBuddy-1A2B", pass: "A1B2C3D4", ip: "192.168.4.1" },
                    }}
                    usb={serialConnected || bootPlay || reducedMotion ? "in" : "out"}
                    boot={bootPlay && !reducedMotion}
                    replayLabel={t("flash.replay")}
                    onReplayBoot={() => {
                      setBootKey((k) => k + 1);
                      setBootPlay(true);
                    }}
                  />
                ) : null}
                <figcaption className="muted">{tc("flash.visual.step1")}</figcaption>
              </figure>
              <div className="flash-step-actions">
                <p className="muted flash-note">{tc("flash.flashTheImageAfterReboot")}</p>
                <div ref={installRef} className="flash-install" hidden={Boolean(usbMismatch)} />
                {FLASH_MODELS.length === 1 ? (
                  <>
                    <div className="flash-wifi-actions">{usbCheckButton}</div>
                    <p className="muted flash-note">{t("flash.checkUsbDeviceHint")}</p>
                  </>
                ) : null}
                <div className="flash-stick-lang" data-testid="flash-stick-lang">
                  <div className="flash-core-fields">
                    <label>
                      {t("flash.stickLangTitle")}
                      <select
                        value={stickLang}
                        disabled={langBusy}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (isStickLang(v)) pickStickLang(v);
                        }}
                      >
                        {STICK_LANGS.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <p className="muted flash-note">{t("flash.stickLangHint")}</p>
                  {stickLang === "hi" ? <p className="muted flash-note">{t("flash.stickLangHiNote")}</p> : null}
                  <div className="flash-wifi-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={usbUnavailable || langBusy || Boolean(usbMismatch)}
                      onClick={() => void sendStickLang(stickLang)}
                    >
                      {t("flash.stickLangSet")}
                    </button>
                  </div>
                  {langStatus ? (
                    <p
                      className={
                        langTone === "error"
                          ? "product-status is-error"
                          : langTone === "ok"
                            ? "product-status is-ok"
                            : "product-status"
                      }
                    >
                      {langStatus}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          </section>

          <section className={`card flash-step${wifiLinked ? " is-done" : ""}`}>
            <h2 className="flash-step-title">{t("flash.step2WiFi")}</h2>
            <div className="flash-step-body">
              <figure className="flash-step-visual">
                {profile.preview === "stick-s3" ? (
                  <FlashStickPreview
                    version={ver}
                    linkLabel={wifiLinked ? shortSsid(firstWifi) : t("flash.chrome.noWifi")}
                    linkState={wifiLinked ? "wifi" : "down"}
                    batteryLabel={serialConnected ? "+92%" : "92%"}
                    caption={wifiLinked ? t("flash.chrome.wifiOk") : t("flash.chrome.scanQr")}
                    setup={
                      wifiLinked
                        ? {
                            title: coreLocked ? t("flash.chrome.wifiOk") : t("flash.chrome.noServer"),
                            detail: coreLocked
                              ? t("flash.chrome.devicesEnterCode")
                              : t("flash.chrome.wifiOkSendServer"),
                          }
                        : {
                            title: "",
                            portal: { apName: "YapBuddy-1A2B", pass: "A1B2C3D4", ip: "192.168.4.1" },
                          }
                    }
                    usb={serialConnected ? "in" : "out"}
                    usbBusy={wifiBusy}
                  />
                ) : null}
                <figcaption className="muted">{tc("flash.visual.wifiAdd")}</figcaption>
              </figure>
              <div className="flash-step-actions">
                <p className="muted flash-note">{t("flash.wifiPhonePrimary")}</p>

                <details className="flash-optional">
                  <summary>{t("flash.optionalUsbWiFi")}</summary>
                  <p className="muted flash-note">{t("flash.improvSavesANetworkMax", { max: wifiMax })}</p>
                  <div ref={wifiRef} className="flash-install" hidden={Boolean(usbMismatch)} />
                </details>

                <details className="flash-optional">
                  <summary>{t("flash.optionalManageWiFi")}</summary>
                  <p className="muted flash-note">{t("flash.connectUsbOnceThenList")}</p>
                  <p className="muted account-quiet-hint">{tc("flash.wiFiListKeepsUsb")}</p>
                  <div className="flash-wifi-actions">
                    {!serialConnected ? (
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={usbUnavailable || wifiBusy}
                        onClick={() =>
                          void ensureSerial()
                            .then(() => setWifiMsg(t("flash.usbConnected"), "ok"))
                            .catch((e) => setWifiMsg(String(e), "error"))
                        }
                      >
                        {t("flash.connectUsb")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={usbUnavailable || wifiBusy}
                        onClick={() => void disconnectSerial()}
                      >
                        {t("flash.disconnectUsb")}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={usbUnavailable || wifiBusy}
                      onClick={() => void refreshWifi()}
                    >
                      {t("flash.listWiFi")}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary flash-danger"
                      disabled={usbUnavailable || wifiBusy}
                      onClick={() => void clearAllWifi()}
                    >
                      {t("flash.clearAll")}
                    </button>
                  </div>
                  {wifiSlots ? (
                    <ul className="flash-wifi-slots">
                      {wifiSlots.map((ssid, i) => (
                        <li key={`${i}-${ssid}`} className="flash-wifi-slot-row">
                          <span className="flash-wifi-slot-label" title={ssid || undefined}>
                            {i}: {ssid ? shortSsid(ssid) : t("flash.empty")}
                          </span>
                          {ssid ? (
                            <button
                              type="button"
                              className="btn-small"
                              disabled={usbUnavailable || wifiBusy}
                              onClick={() => void deleteWifiSlot(i)}
                            >
                              {t("flash.delete")}
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {wifiStatus ? (
                    <p
                      className={
                        wifiTone === "error"
                          ? "product-status is-error"
                          : wifiTone === "ok"
                            ? "product-status is-ok"
                            : "product-status"
                      }
                    >
                      {wifiStatus}
                    </p>
                  ) : null}
                </details>
              </div>
            </div>
          </section>

          <section className={`card flash-step${coreSent ? " is-done" : ""}`}>
              <h2 className="flash-step-title">{t("flash.step3Core")}</h2>
              <div className="flash-step-body">
                <figure className="flash-step-visual">
                  {profile.preview === "stick-s3" ? (
                    <FlashStickPreview
                      version={ver}
                      linkLabel={wifiLinked ? shortSsid(firstWifi) : "HomeN***"}
                      linkState={coreSent ? "ok" : "wifi"}
                      batteryLabel={serialConnected ? "+89%" : "89%"}
                      caption={
                        coreSent
                          ? t("flash.chrome.devicesEnterCode")
                          : t("flash.chrome.sendServer")
                      }
                      setup={
                        coreSent
                          ? {
                              title: t("flash.chrome.pleasePair"),
                              detail: t("flash.chrome.webApp"),
                              pairCode: "7K3MP\n8D4WX",
                              hardwareId: "A1B2C3",
                            }
                          : {
                              title: t("flash.chrome.noServer"),
                              detail: t("flash.chrome.sendServer"),
                            }
                      }
                      usb={serialConnected ? "in" : "out"}
                      usbBusy={cfgBusy}
                    />
                  ) : null}
                  <figcaption className="muted">{tc("flash.visual.step3")}</figcaption>
                </figure>
                <div className="flash-step-actions">
                  <p className="muted flash-note">Server · {coreHost}:{corePort}</p>
                  {coreLocked ? (
                    <p className="muted flash-note">{t("flash.hostedCoreAuto")}</p>
                  ) : null}
                  {(![443, 8443].includes(Number(corePort)) || coreHost === "localhost") && (
                    <p role="alert">{t("flash.browserTestAddress")}</p>
                  )}
                  {!coreLocked ? (
                  <details><summary>{t("flash.advancedServer")}</summary>
                  <div className="flash-core-fields">
                    <label>
                      {t("flash.coreHost")}
                      <input
                        value={coreHost}
                        onChange={(e) => setCoreHost(e.target.value)}
                        placeholder="192.168.1.10"
                        autoComplete="off"
                      />
                    </label>
                    <label>
                      {t("flash.port")}
                      <input
                        value={corePort}
                        onChange={(e) => setCorePort(e.target.value)}
                        placeholder="8081"
                        inputMode="numeric"
                        autoComplete="off"
                      />
                    </label>
                  </div>
                  </details>
                  ) : null}
                  <p className="muted flash-note">{t("flash.usesTheSameUsbSession")}</p>
                  <div className="flash-wifi-actions">
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={usbUnavailable || cfgBusy}
                      onClick={() => {
                        autoCoreSentRef.current = false;
                        autoCoreAttemptedRef.current = false;
                        void sendCoreUrl();
                      }}
                    >
                      {t(coreLocked && coreSent ? "flash.resendCoreUrl" : "flash.3SendCoreUrl")}
                    </button>
                  </div>
                  {cfgStatus ? (
                    <p
                      className={
                        cfgTone === "error"
                          ? "product-status is-error"
                          : cfgTone === "ok"
                            ? "product-status is-ok"
                            : "product-status"
                      }
                    >
                      {cfgStatus}
                    </p>
                  ) : null}
                </div>
              </div>
            </section>

          <section className="card flash-step flash-step-pair">
            <h2 className="flash-step-title">
              {t("flash.visual.step4Title")}
            </h2>
            <div className="flash-step-body">
              <figure className="flash-step-visual">
                {profile.preview === "stick-s3" ? (
                  <FlashStickPreview
                    version={ver}
                    linkLabel={wifiLinked ? shortSsid(firstWifi) : "HomeN***"}
                    linkState="ok"
                    batteryLabel="+88%"
                    caption={t("flash.chrome.devicesEnterCode")}
                    setup={{
                      title: t("flash.chrome.pleasePair"),
                      detail: t("flash.chrome.webApp"),
                      pairCode: "7K3MP\n8D4WX",
                      hardwareId: "A1B2C3",
                    }}
                  />
                ) : null}
                <figcaption className="muted">{tc("flash.visual.step4")}</figcaption>
              </figure>
              <div className="flash-step-actions">
                <p className="muted flash-next">
                  {t("flash.thenPairOn")} <Link href={`/devices?tab=pair&model=${encodeURIComponent(model)}`}>/devices</Link>.
                </p>
              </div>
            </div>
          </section>
        </>
      ) : (
        <section className="card flash-empty" data-testid="flash-empty">
          <p className="product-status is-error">
            {model === DEFAULT_DEVICE_MODEL
              ? t(localDesk ? "flash.noFirmwareOnTheMac" : "flash.noFirmware")
              : t(localDesk ? "flash.noFirmwareForModelOnTheMac" : "flash.noFirmwareForModel", {
                  model: modelInfo.displayName,
                  id: model,
                })}
          </p>
          <p className="muted">{t("flash.stillTalkInBrowser")}</p>
          {localDesk ? (
            <p className="muted flash-desk-hint">
              <code>
                {model === DEFAULT_DEVICE_MODEL
                  ? t("flash.deskBuildHint")
                  : `DEVICE_MODEL=${model} ./scripts/prepare-web-flash.sh --no-bump`}
              </code>
            </p>
          ) : null}
          <div className="account-actions">
            <Link href="/talk" className="btn-primary">
              {t("nav.talk")}
            </Link>
            <Link href="/devices" className="btn-secondary">
              {t("nav.devices")}
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
