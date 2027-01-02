"use client";

import Link from "@/components/LocalLink";
import { Suspense, useEffect, useMemo, useState } from "react";
import {
  type BrainBackend,
  type BrainDirection,
  type Persona,
} from "@yapbuddy/protocol";
import { AllowanceClock } from "@/components/AllowanceClock";
import { LOCALES, type Locale, type MessageKey } from "@yapbuddy/i18n";
import { api, getToken, setToken } from "@/lib/api";
import { AGENT_PLUGIN_SOURCE, AGENT_SETUP_PATH } from "@/lib/agentIntegrations";
import { safeAppNext, SESSION_EVENT, signOut } from "@/lib/session";
import { useI18n } from "@/lib/i18n";
import { errorText } from "@/lib/errorText";
import {
  fetchHostedGate,
  flushHostedPending,
  HostedConsentGate,
  storeHostedPending,
} from "@/components/HostedConsentGate";
import { demoGender, demoLanguage, selectedBuddy, showcase, type Buddy } from "@/lib/showcase";
import { CharacterPickerModal, characterIdFromParts, stillSrc, type PickerAnimal, type PickerGender } from "@/components/CharacterPickerModal";
import { GetStarted } from "@/components/GetStarted";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import {
  ProductPanel,
  SegmentedTabs,
  useTabParam,
  type SegmentedTab,
} from "@/components/SegmentedTabs";

type Usage = {
  availablePlans?: Array<{ key: string; amounts: Record<string, number> }>;
  hasCustomer?: boolean;
  deletionAt?: string;
  resetAt?: string;
  dayResetAt?: string;
  billingLocale?: Locale | null;
  paymentDeadline?: string;
  retainUntil?: string;
  tier?: string;
  plan: string;
  periodRemaining: number;
  periodLimit: number;
  dayRemaining: number;
  dayLimit: number;
  bonusTurns: number;
  allowed: boolean;
  nearLimit: boolean;
  blockReason?: string;
};

const KNOWN_USER_KEY = "yapbuddy_known_user";

type AccountStatus = {
  message: string;
  tone: "info" | "ok" | "error";
};

function AccountFeedback({ message, tone }: AccountStatus) {
  return (
    <p className={tone === "info" ? "product-status" : `product-status is-${tone}`}
      role={tone === "error" ? "alert" : "status"}>
      {message}
    </p>
  );
}

type AccountFacts = {
  role?: string;
  ageAttestedAt?: string | null;
  legalAcceptedAt?: string | null;
  cloudAiConsentedAt?: string | null;
};

type SecretKey = "webhookSecret" | "pipedreamClientSecret" | "pipedreamWebhookSecret";

type AgentSettings = {
  brainBackend: BrainBackend;
  brainDirection: BrainDirection;
  webhookUrl: string;
  accountId: string;
  coreUrl: string;
  pluginWsUrl: string;
  agentPairToken: string | null;
  agentPairTokenSet: boolean;
  pluginOnline: { hermes: boolean; openclaw: boolean };
  pipedreamClientId: string;
  pipedreamProjectId: string;
  pipedreamEnvironment: "development" | "production";
  configured: Record<BrainBackend, boolean>;
  pluginInstall: { hermes: string[]; openclaw: string[] };
} & Record<`${SecretKey}Set`, boolean>;

const BACKENDS: BrainBackend[] = ["buddy", "hermes", "openclaw", "pipedream", "webhook"];
const SECRET_KEYS: SecretKey[] = ["webhookSecret", "pipedreamClientSecret", "pipedreamWebhookSecret"];

const MEMORY_KEYS = ["name", "lives", "people", "likes", "dislikes", "works"] as const;
type MemoryKey = (typeof MEMORY_KEYS)[number];
type MemoryFacts = Partial<Record<MemoryKey, string>>;

type LedgerEntry = {
  id: string;
  book: string;
  kind: string;
  label: string;
  amount: number | null;
  unit: string;
  note: string;
  at: string;
};

/** Short-term named ledgers (≤30 days) — voice can add; panel lists / deletes. */
function LedgerPanel() {
  const { t } = useI18n();
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [books, setBooks] = useState<string[]>([]);
  const [filterBook, setFilterBook] = useState("");
  const [retentionDays, setRetentionDays] = useState(30);
  const [totalsToday, setTotalsToday] = useState<Record<string, { sum: number; unit: string }>>({});
  const [note, setNote] = useState("");
  const [loaded, setLoaded] = useState(false);

  const reload = (book = filterBook) => {
    const q = book ? `?book=${encodeURIComponent(book)}` : "";
    return api<{
      retentionDays: number;
      books: string[];
      entries: LedgerEntry[];
      totalsToday: Record<string, { sum: number; unit: string }>;
    }>(`/api/account/ledger${q}`)
      .then((r) => {
        setRetentionDays(r.retentionDays ?? 30);
        setBooks(r.books ?? []);
        setEntries(r.entries ?? []);
        setTotalsToday(r.totalsToday ?? {});
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial load only
  }, []);

  const remove = (id: string) => {
    void api(`/api/account/ledger/${id}`, { method: "DELETE" })
      .then(() => {
        setNote(t("account.ledgerDeleted"));
        return reload();
      })
      .catch((err) => setNote(errorText(err, t)));
  };

  const clearAll = () => {
    const scoped = Boolean(filterBook);
    if (
      !window.confirm(
        scoped ? t("account.ledgerClearBookConfirm") : t("account.ledgerClearConfirm"),
      )
    ) {
      return;
    }
    const q = filterBook ? `?book=${encodeURIComponent(filterBook)}` : "";
    void api(`/api/account/ledger${q}`, { method: "DELETE" })
      .then(() => {
        setNote(t("account.ledgerCleared"));
        return reload(filterBook);
      })
      .catch((err) => setNote(errorText(err, t)));
  };

  if (!loaded) return null;

  const todayBits = Object.entries(totalsToday)
    .map(([k, v]) => `${k} ${v.sum}${v.unit ? ` ${v.unit}` : ""}`)
    .join(" · ");

  return (
    <div className="card">
      <h3 className="product-panel-title">{t("account.ledgerTitle")}</h3>
      <p className="muted account-quiet-hint">
        {t("account.ledgerHint").replace("{days}", String(retentionDays))}
      </p>
      {books.length > 0 ? (
        <label style={{ display: "block", marginBottom: "0.75rem" }}>
          {t("account.ledgerBook")}
          <select
            value={filterBook}
            onChange={(e) => {
              const next = e.target.value;
              setFilterBook(next);
              void reload(next);
            }}
          >
            <option value="">{t("account.ledgerAllBooks")}</option>
            {books.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {todayBits ? (
        <p className="muted" style={{ marginBottom: "0.75rem", fontSize: "0.9rem" }}>
          {t("account.ledgerToday")}: {todayBits}
        </p>
      ) : null}
      {entries.length === 0 ? (
        <p className="muted">{t("account.ledgerEmpty")}</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {entries.map((e) => (
            <li
              key={e.id}
              className="account-quiet-row"
              style={{ gap: "0.5rem", alignItems: "center", marginBottom: "0.4rem" }}
            >
              <span style={{ flex: 1, fontSize: "0.9rem" }}>
                <strong>{e.book}</strong>
                {" · "}
                {e.kind}
                {e.amount != null ? ` ${e.amount}${e.unit ? ` ${e.unit}` : ""}` : ""}
                {e.label ? ` · ${e.label}` : ""}
                <span className="muted" style={{ marginLeft: "0.5rem", fontSize: "0.8rem" }}>
                  {new Date(e.at).toLocaleString()}
                </span>
              </span>
              <button type="button" className="btn-ghost" onClick={() => remove(e.id)}>
                {t("account.ledgerDelete")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="account-actions" style={{ marginTop: "0.75rem" }}>
        <button type="button" className="btn-ghost" onClick={clearAll} disabled={!entries.length}>
          {filterBook ? t("account.ledgerClearBook") : t("account.ledgerClear")}
        </button>
      </div>
      {note ? <p className="muted account-status">{note}</p> : null}
    </div>
  );
}

/** GLaDOS-style editable facts the buddy remembers across chats. */
function MemoryPanel({ onLivesChange }: { onLivesChange: (lives: string) => void }) {
  const { t } = useI18n();
  const [facts, setFacts] = useState<MemoryFacts>({});
  const [draft, setDraft] = useState<MemoryFacts>({});
  const [note, setNote] = useState("");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void api<{ facts: MemoryFacts }>("/api/account/memory")
      .then((r) => {
        setFacts(r.facts ?? {});
        setDraft(r.facts ?? {});
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, []);

  const saveKey = (key: MemoryKey) => {
    const next = (draft[key] ?? "").trim();
    const prev = (facts[key] ?? "").trim();
    if (next === prev) return;
    void api<{ facts: MemoryFacts }>("/api/account/memory", {
      method: "PATCH",
      body: JSON.stringify({ [key]: next || null }),
    })
      .then((r) => {
        setFacts(r.facts ?? {});
        setDraft(r.facts ?? {});
        if (key === "lives") onLivesChange(r.facts?.lives ?? "");
        setNote(t("account.memorySaved"));
      })
      .catch((err) => setNote(errorText(err, t)));
  };

  const forgetKey = (key: MemoryKey) => {
    void api<{ facts: MemoryFacts }>("/api/account/memory", {
      method: "PATCH",
      body: JSON.stringify({ [key]: null }),
    })
      .then((r) => {
        setFacts(r.facts ?? {});
        setDraft(r.facts ?? {});
        if (key === "lives") onLivesChange("");
        setNote(t("account.memorySaved"));
      })
      .catch((err) => setNote(errorText(err, t)));
  };

  const clearAll = () => {
    if (!window.confirm(t("account.memoryClearConfirm"))) return;
    void api("/api/account/memory", { method: "DELETE" })
      .then(() => {
        setFacts({});
        setDraft({});
        onLivesChange("");
        setNote(t("account.memoryCleared"));
      })
      .catch((err) => setNote(errorText(err, t)));
  };

  if (!loaded) return null;

  return (
    <div className="card">
      <h3 className="product-panel-title">{t("account.memoryTitle")}</h3>
      <p className="muted account-quiet-hint">{t("account.memoryHint")}</p>
      <div className="account-memory-grid">
        {MEMORY_KEYS.map((key) => (
          <label key={key} className="account-field">
            {t(`account.memory.${key}` as MessageKey)}
            <div className="account-quiet-row account-memory-row">
              <input
                type="text"
                value={draft[key] ?? ""}
                maxLength={80}
                placeholder="-"
                onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
                onBlur={() => saveKey(key)}
              />
              {(facts[key] || draft[key]) && (
                <button type="button" className="btn-ghost" onClick={() => forgetKey(key)}>
                  {t("account.memoryForget")}
                </button>
              )}
            </div>
          </label>
        ))}
      </div>
      <div className="account-actions">
        <button type="button" className="btn-ghost" onClick={clearAll}>
          {t("account.memoryClear")}
        </button>
      </div>
      {note ? <p className="muted account-status">{note}</p> : null}
    </div>
  );
}

const secretsSet = (s: AgentSettings) =>
  Object.fromEntries(SECRET_KEYS.map((k) => [k, s[`${k}Set`]])) as Record<SecretKey, boolean>;

/** Account-wide brain: Hermes/OpenClaw are plugin-only (pair token + install steps). */
function AgentBrainCard({
  initial,
  onSaved,
}: {
  initial: AgentSettings;
  onSaved: (persona: Persona) => void;
}) {
  const { t } = useI18n();
  const [backend, setBackend] = useState<BrainBackend>(initial.brainBackend);
  const [direction, setDirection] = useState<BrainDirection>(initial.brainDirection);
  const [webhookUrl, setWebhookUrl] = useState(initial.webhookUrl);
  const [pdClientId, setPdClientId] = useState(initial.pipedreamClientId);
  const [pdProjectId, setPdProjectId] = useState(initial.pipedreamProjectId);
  const [pdEnv, setPdEnv] = useState(initial.pipedreamEnvironment);
  const [secrets, setSecrets] = useState<Partial<Record<SecretKey, string>>>({});
  const [secretSet, setSecretSet] = useState(() => secretsSet(initial));
  const [settings, setSettings] = useState(initial);
  const [pipedreamSaved, setPipedreamSaved] = useState(initial.configured.pipedream);
  const [note, setNote] = useState("");
  const [testing, setTesting] = useState(false);
  const [copied, setCopied] = useState(false);

  const needsUrl = backend === "webhook" || (backend !== "buddy" && direction === "one_way");
  const pluginBackend = backend === "hermes" || backend === "openclaw";
  const hasSecret = (k: SecretKey) => Boolean(secrets[k]) || secretSet[k];

  const pickBackend = (next: BrainBackend) => {
    setBackend(next);
    setDirection(next === "webhook" ? "one_way" : "two_way");
    setNote("");
  };

  const apply = (r: AgentSettings) => {
    setSettings(r);
    setSecretSet(secretsSet(r));
    setSecrets({});
    setWebhookUrl(r.webhookUrl);
    setPdClientId(r.pipedreamClientId);
    setPdProjectId(r.pipedreamProjectId);
    setPdEnv(r.pipedreamEnvironment);
    setPipedreamSaved(r.configured.pipedream);
  };

  const save = (extra: Record<string, unknown> = {}) => {
    if (needsUrl && !webhookUrl.trim()) {
      setNote(t("account.agentWebhookUrlRequired"));
      return;
    }
    if (
      backend === "pipedream" &&
      direction === "two_way" &&
      !(pdClientId.trim() && pdProjectId.trim() && hasSecret("pipedreamClientSecret"))
    ) {
      setNote(t("account.agentPipedreamRequired"));
      return;
    }
    const typedSecrets = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v));
    void api<AgentSettings & { persona: Persona }>("/api/account/agent", {
      method: "PATCH",
      body: JSON.stringify({
        brainBackend: backend,
        brainDirection: direction,
        webhookUrl: webhookUrl.trim(),
        pipedreamClientId: pdClientId.trim(),
        pipedreamProjectId: pdProjectId.trim(),
        pipedreamEnvironment: pdEnv,
        ...typedSecrets,
        ...extra,
      }),
    })
      .then((r) => {
        apply(r);
        setNote(t("account.agentSaved"));
        onSaved(r.persona);
      })
      .catch((err) => setNote(errorText(err, t)));
  };

  const connectPipedream = () => {
    void api<{ url: string }>("/api/account/pipedream/connect", { method: "POST" })
      .then((r) => window.open(r.url, "_blank", "noopener"))
      .catch((err) => setNote(errorText(err, t)));
  };

  const testDetail = (code: string) => {
    const key = `account.agentTestDetail.${code}` as MessageKey;
    const translated = t(key);
    return translated === key ? code.replace(/^http_/, "HTTP ") : translated;
  };

  const testConnection = () => {
    setTesting(true);
    setNote("");
    void api<{ ok: boolean; detail: string; status?: number; pluginOnline?: boolean }>(
      "/api/account/agent/test",
      {
        method: "POST",
        body: JSON.stringify({ brainBackend: backend, brainDirection: direction }),
      },
    )
      .then((r) => {
        const detail = testDetail(r.detail);
        if (r.ok) {
          setNote(t("account.agentTestOk", { detail }));
          if (r.pluginOnline !== undefined && (backend === "hermes" || backend === "openclaw")) {
            setSettings((s) => ({
              ...s,
              pluginOnline: { ...s.pluginOnline, [backend]: Boolean(r.pluginOnline) },
            }));
          }
        } else {
          setNote(
            r.status
              ? t("account.agentTestFailStatus", { detail, status: String(r.status) })
              : t("account.agentTestFail", { detail }),
          );
        }
      })
      .catch((err) => setNote(errorText(err, t)))
      .finally(() => setTesting(false));
  };

  const secretInput = (k: SecretKey, label: string, hint?: string) => (
    <label>
      {label}
      <input
        type="password"
        value={secrets[k] ?? ""}
        autoComplete="off"
        placeholder={secretSet[k] ? t("account.agentWebhookSecretSet") : ""}
        onChange={(e) => setSecrets({ ...secrets, [k]: e.target.value })}
      />
      {hint ? <span className="muted account-quiet-hint">{hint}</span> : null}
    </label>
  );

  const online =
    backend === "hermes" ? settings.pluginOnline.hermes : backend === "openclaw" ? settings.pluginOnline.openclaw : false;

  return (
    <div className="card">
      <h3 className="product-panel-title">{t("account.brain")}</h3>
      <p className="account-quiet-hint"><Link href={AGENT_SETUP_PATH}>{t("agentGuide.link")}</Link></p>
      <label>
        {t("account.agentBackend")}
        <select value={backend} onChange={(e) => pickBackend(e.target.value as BrainBackend)}>
          {BACKENDS.map((b) => (
            <option key={b} value={b}>
              {t(`account.backend.${b}`)}
            </option>
          ))}
        </select>
      </label>
      <p className="muted" style={{ marginTop: "0.35rem", fontSize: "0.85rem" }}>
        {t(`account.backendHint.${backend}`)}
      </p>

      {backend !== "buddy" ? (
        <fieldset className="account-quiet">
          <legend>{t("account.agentDirection")}</legend>
          {(["two_way", "one_way"] as const).map((d) => (
            <label key={d} className="account-toggle account-direction-choice choice-card">
              <input
                type="radio"
                name="brain-direction"
                checked={direction === d}
                onChange={() => setDirection(d)}
              />
              {t(`account.direction.${d}`)}
            </label>
          ))}
          <p className="muted account-quiet-hint">{t(`account.directionHint.${direction}`)}</p>
        </fieldset>
      ) : null}

      {pluginBackend && direction === "two_way" ? (
        <div className="account-plugin-panel">
          <span className={`status-pill${online ? " is-on" : ""}`} role="status">
            {online ? t("account.agentPluginOnline") : t("account.agentPluginOffline")}
          </span>
          <label>
            {t("account.agentAccountId")}
            <input type="text" readOnly value={settings.accountId} />
          </label>
          <label>
            {t("account.agentCoreUrl")}
            <input type="text" readOnly value={settings.coreUrl} />
          </label>
          <label>
            {t("account.agentPluginWsUrl")}
            <input type="text" readOnly value={settings.pluginWsUrl} />
          </label>
          <label>
            {t("account.agentPairToken")}
            <input
              type="text"
              readOnly
              value={settings.agentPairToken ?? ""}
              placeholder={t("account.agentPairTokenEmpty")}
            />
          </label>
          <button
            type="button"
            className="btn-ghost account-plugin-copy"
            disabled={!settings.agentPairToken}
            onClick={() => {
              const steps =
                backend === "hermes" ? settings.pluginInstall.hermes : settings.pluginInstall.openclaw;
              const blob = [
                `# YapBuddy ${backend} plugin`,
                `CORE_URL=${settings.coreUrl}`,
                `PLUGIN_WS_URL=${settings.pluginWsUrl}`,
                `ACCOUNT_ID=${settings.accountId}`,
                `PAIR_TOKEN=${settings.agentPairToken ?? ""}`,
                "",
                ...steps,
              ].join("\n");
              void navigator.clipboard.writeText(blob).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1200);
              });
            }}
          >
            {copied ? "Copied ✓" : t("account.agentCopyInstall")}
          </button>
          <a className="btn-ghost account-plugin-copy" href={AGENT_PLUGIN_SOURCE[backend]} download>
            {t("landing.agentsDownload")} ↓
          </a>
          <ol className="account-plugin-steps muted">
            {(backend === "hermes" ? settings.pluginInstall.hermes : settings.pluginInstall.openclaw).map((line) => (
              <li key={line}>
                <code>{line}</code>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {backend === "pipedream" ? (
        <>
          <label>
            {t("account.agentPipedreamClientId")}
            <input type="text" value={pdClientId} autoComplete="off" onChange={(e) => setPdClientId(e.target.value)} />
          </label>
          {secretInput("pipedreamClientSecret", t("account.agentPipedreamClientSecret"))}
          <label>
            {t("account.agentPipedreamProjectId")}
            <input
              type="text"
              value={pdProjectId}
              placeholder="proj_…"
              autoComplete="off"
              onChange={(e) => setPdProjectId(e.target.value)}
            />
          </label>
          <label>
            {t("account.agentPipedreamEnvironment")}
            <select
              value={pdEnv}
              onChange={(e) => setPdEnv(e.target.value as AgentSettings["pipedreamEnvironment"])}
            >
              <option value="development">development</option>
              <option value="production">production</option>
            </select>
          </label>
          {secretInput(
            "pipedreamWebhookSecret",
            t("account.agentPipedreamWebhookSecret"),
            t("account.agentPipedreamWebhookSecretHint"),
          )}
        </>
      ) : null}

      {needsUrl ? (
        <>
          <label>
            {t("account.agentWebhookUrl")}
            <input
              type="url"
              value={webhookUrl}
              placeholder="https://hooks.example.com/yapbuddy"
              maxLength={2048}
              onChange={(e) => setWebhookUrl(e.target.value)}
            />
          </label>
          {secretInput("webhookSecret", t("account.agentWebhookSecret"), t("account.agentWebhookSecretHint"))}
        </>
      ) : null}

      <div className="account-actions">
        <button type="button" className="btn-primary" onClick={() => save()}>
          {t("account.agentSave")}
        </button>
        <button type="button" className="btn-ghost" onClick={testConnection} disabled={testing}>
          {testing ? t("account.agentTesting") : t("account.agentTest")}
        </button>
        {pluginBackend && direction === "two_way" ? (
          <button type="button" className="btn-ghost" onClick={() => save({ rotatePairToken: true })}>
            {t("account.agentRotatePairToken")}
          </button>
        ) : null}
        {backend === "pipedream" && pipedreamSaved ? (
          <button type="button" className="btn-ghost" onClick={connectPipedream}>
            {t("account.agentPipedreamConnect")}
          </button>
        ) : null}
      </div>
      {note ? <p className="muted account-status">{note}</p> : null}
    </div>
  );
}

const ACCOUNT_TABS = ["buddy", "memory", "ledger", "brain", "plan", "access"] as const;
type AccountTab = (typeof ACCOUNT_TABS)[number];

export default function AccountPage() {
  return (
    <Suspense fallback={<div className="account-page product-shell"><p className="muted">…</p></div>}>
      <AccountPageInner />
    </Suspense>
  );
}

function AccountPageInner() {
  const { t, locale } = useI18n();
  const [choice, setChoice] = useState<Buddy>();
  const [currency, setCurrency] = useState("usd");
  const [plan, setPlan] = useState("standard-month");
  const [checkingOut, setCheckingOut] = useState(false);
  // Not getToken(): its dev fallback would pre-fill a stranger's sign-in form.
  const [email, setEmail] = useState(() =>
    typeof window === "undefined" ? "" : localStorage.getItem("yapbuddy_token") || "",
  );
  const [sessionEmail, setSessionEmail] = useState(() => getToken());
  const [persona, setPersona] = useState<Persona | null>(null);
  const [deployMode, setDeployMode] = useState<"selfhosted" | "hosted">("selfhosted");
  const [hostedCapabilities, setHostedCapabilities] = useState(false);
  const [waitlistMode, setWaitlistMode] = useState(true);
  const [devLogin, setDevLogin] = useState(false);
  const [magicLink, setMagicLink] = useState(false);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [passwordLogin, setPasswordLogin] = useState(false);
  const [bootstrapRequired, setBootstrapRequired] = useState(false);
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [bootstrapToken, setBootstrapToken] = useState("");
  const [usage, setUsage] = useState<Usage | null>(null);
  const [mailStatus, setMailStatus] = useState<"saving" | "saved" | "error" | null>(null);
  const dateLabel = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  async function saveMailLocale(value: string) {
    setMailStatus("saving");
    try {
      const result = await api<{ billingLocale: Locale | null }>("/api/billing/language", {
        method: "PATCH", body: JSON.stringify({ locale: value || null }),
      });
      setUsage(current => current && { ...current, billingLocale: result.billingLocale });
      setMailStatus("saved");
    } catch { setMailStatus("error"); }
  }
  const [telemetry, setTelemetry] = useState<{
    mode: "off" | "basic";
    consented: boolean;
    userCanToggle: boolean;
  } | null>(null);
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [sendingLink, setSendingLink] = useState(false);
  const showStatus = (message: string, tone: AccountStatus["tone"]) => setStatus({ message, tone });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerBusy, setPickerBusy] = useState(false);
  const [age17, setAge17] = useState(false);
  const [legalOk, setLegalOk] = useState(false);
  const [cloudOk, setCloudOk] = useState(false);
  // Sign-in and sign-up share one form; consents are asked only when creating an account (ADR 0011).
  // Magic links create accounts for new emails, so newcomers default to "create"; this browser
  // remembers a past sign-in and defaults to "signin" for returning users.
  const [authMode, setAuthMode] = useState<"signin" | "create">("create");
  const [facts, setFacts] = useState<AccountFacts>({});
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [hostedGateReady, setHostedGateReady] = useState(false);
  const [deleteEmail, setDeleteEmail] = useState("");
  const [fieldSaved, setFieldSaved] = useState<string | null>(null);
  const flashSaved = (key: string) => {
    setFieldSaved(key);
    window.setTimeout(() => setFieldSaved((cur) => (cur === key ? null : cur)), 1200);
  };
  const [agent, setAgent] = useState<AgentSettings | null>(null);
  const [personaChecked, setPersonaChecked] = useState(false);
  const signedIn = Boolean(persona);
  useEffect(() => {
    try {
      if (signedIn) {
        localStorage.setItem(KNOWN_USER_KEY, "1");
        setAuthMode("signin"); // Access → Switch account
      } else if (localStorage.getItem(KNOWN_USER_KEY)) setAuthMode("signin");
    } catch {
      /* storage blocked: keep "create", the safe default */
    }
    const query = new URLSearchParams(window.location.search);
    setChoice(selectedBuddy(query.get("buddy")));
    if (query.get("tier") === "plus") setPlan("plus-month");
    const code = query.get("currency");
    if (code && ["usd", "gbp", "eur", "pln"].includes(code)) setCurrency(code);
    // "Create account" links from the marketing site win over the remembered-visitor default.
    if (!signedIn && new URLSearchParams(window.location.search).get("mode") === "create") setAuthMode("create");
  }, [signedIn]);
  useEffect(() => {
    if (!signedIn) return;
    const next = safeAppNext(new URLSearchParams(window.location.search).get("next"));
    if (next) window.location.replace(next);
  }, [signedIn]);
  const [tab, setTab] = useTabParam<AccountTab>({
    tabs: ACCOUNT_TABS,
    defaultTab: "buddy",
    enabled: signedIn,
  });

  const tabs = useMemo<SegmentedTab<AccountTab>[]>(
    () => [
      { id: "buddy", label: t("account.tab.buddy") },
      { id: "memory", label: t("account.tab.memory") },
      { id: "ledger", label: t("account.tab.ledger") },
      { id: "brain", label: t("account.tab.brain") },
      { id: "plan", label: deployMode === "selfhosted" ? t("account.tab.server") : t("account.tab.plan") },
      { id: "access", label: t("account.tab.access") },
    ],
    [t, deployMode],
  );

  const refresh = () => {
    void api<{ persona: Persona | null }>("/api/persona")
      .then((r) => {
        setPersona(r.persona);
        // UI language is independent of buddy speaking language — never clobber an explicit nav choice.
      })
      .catch(() => undefined)
      .finally(() => setPersonaChecked(true));
    void api<AgentSettings>("/api/account/agent")
      .then(setAgent)
      .catch(() => undefined);
    void api<{
      deployMode: "selfhosted" | "hosted";
      hostedCapabilities?: boolean;
      usage: Usage;
      role?: string;
      ageAttestedAt?: string | null;
      legalAcceptedAt?: string | null;
      cloudAiConsentedAt?: string | null;
      telemetry?: {
        mode: "off" | "basic";
        consented: boolean;
        userCanToggle: boolean;
      };
    }>("/api/billing/usage")
      .then((r) => {
        setDeployMode(r.deployMode);
        setHostedCapabilities(Boolean(r.hostedCapabilities));
        // Hosted: wait for the re-read below so Get started never sees a pre-consent blockReason.
        if (r.deployMode !== "hosted") setUsage(r.usage);
        setFacts({
          role: r.role,
          ageAttestedAt: r.ageAttestedAt,
          legalAcceptedAt: r.legalAcceptedAt,
          cloudAiConsentedAt: r.cloudAiConsentedAt,
        });
        setTelemetry(r.telemetry ?? null);
        if (r.deployMode === "hosted") {
          void flushHostedPending()
            .catch(() => undefined)
            .then(async () => {
              // Usage above was read before signup consents were saved: its blockReason is stale.
              const fresh = await api<typeof r>("/api/billing/usage").catch(() => r);
              setUsage(fresh.usage);
              setFacts({
                role: fresh.role,
                ageAttestedAt: fresh.ageAttestedAt,
                legalAcceptedAt: fresh.legalAcceptedAt,
                cloudAiConsentedAt: fresh.cloudAiConsentedAt,
              });
              return fetchHostedGate();
            })
            .then((g) => setHostedGateReady(g.ageAttested && g.legalAccepted && g.cloudAiConsented))
            .catch(() => setHostedGateReady(false));
        } else {
          setHostedGateReady(true);
        }
      })
      .catch(() => setHostedGateReady(false));
    void api<{
      auth?: {
        magicLink?: boolean;
        devLogin?: boolean;
        passwordLogin?: boolean;
        bootstrapRequired?: boolean;
        turnstileSiteKey?: string | null;
      };
      hostedCapabilities?: boolean;
      deployMode?: "selfhosted" | "hosted";
      waitlistMode?: boolean;
    }>("/api/config/public")
      .then((r) => {
        setMagicLink(Boolean(r.auth?.magicLink));
        setDevLogin(Boolean(r.auth?.devLogin));
        setPasswordLogin(Boolean(r.auth?.passwordLogin));
        setBootstrapRequired(Boolean(r.auth?.bootstrapRequired));
        setTurnstileSiteKey(r.auth?.turnstileSiteKey || null);
        // Signed-out visitors get 401 from /usage, so this is the only place they learn the mode.
        if (r.deployMode) setDeployMode(r.deployMode);
        if (typeof r.hostedCapabilities === "boolean") {
          setHostedCapabilities(r.hostedCapabilities);
        }
        setWaitlistMode(r.waitlistMode !== false);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    refresh();
    // After magic-link redirect, pull session via same-origin proxy
    void fetch("/api/auth/get-session", { credentials: "include" })
      .then((r) => r.json())
      .then((data: { user?: { email?: string } }) => {
        if (data?.user?.email) {
          setToken(data.user.email);
          setEmail(data.user.email);
          setSessionEmail(data.user.email);
          refresh();
        }
      })
      .catch(() => undefined);
  }, []);

  // The header re-checks the session when sign-in happens without a page load.
  useEffect(() => {
    window.dispatchEvent(new Event(SESSION_EVENT));
  }, [sessionEmail]);

  const hostedLoginBlocked = () => {
    // Sign-in: no boxes. A new account that signs in anyway meets the consent gate right after.
    if (deployMode !== "hosted" || bootstrapRequired || authMode !== "create") return false;
    if (!age17) {
      showStatus(t("age.required"), "error");
      return true;
    }
    if (!legalOk) {
      showStatus(t("legal.needAccept"), "error");
      return true;
    }
    if (!cloudOk) {
      showStatus(t("cloudAi.needAccept"), "error");
      return true;
    }
    storeHostedPending({ email, age: true, legal: true, cloud: true });
    return false;
  };

  const sendMagicLink = async () => {
    if (sendingLink || hostedLoginBlocked()) return;
    if (turnstileSiteKey && !turnstileToken) {
      showStatus(t("auth.turnstileRequired"), "error");
      return;
    }
    setSendingLink(true);
    showStatus(t("account.sendingLink"), "info");
    try {
      const res = await fetch("/api/auth/sign-in/magic-link", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(turnstileToken ? { "x-turnstile-token": turnstileToken } : {}),
        },
        body: JSON.stringify({
          email,
          callbackURL: (() => {
            const params = new URLSearchParams();
            if (choice) params.set("buddy", choice);
            const next = safeAppNext(new URLSearchParams(window.location.search).get("next"));
            if (next) params.set("next", next);
            const q = params.toString();
            return `${window.location.origin}/account${q ? `?${q}` : ""}`;
          })(),
        }),
      });
      if (!res.ok) {
        showStatus(t(res.status === 429 ? "waitlist.rateLimited" : "account.magicLinkFailed"), "error");
        return;
      }
      showStatus(t("account.checkYourInbox"), "ok");
    } catch {
      showStatus(t("account.magicLinkFailed"), "error");
    } finally {
      setSendingLink(false);
    }
  };

  const bootstrapOwner = async () => {
    if (password !== passwordConfirm) {
      showStatus(t("account.bootstrapPasswordMismatch"), "error");
      return;
    }
    showStatus(t("account.bootstrapWorking"), "info");
    try {
      const res = await fetch("/api/auth/selfhost/bootstrap", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, token: bootstrapToken }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        email?: string;
        buddy?: Persona;
      };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      if (data.email) {
        setToken(data.email);
        setEmail(data.email);
        setSessionEmail(data.email);
      }
      if (data.buddy) setPersona(data.buddy);
      setPassword("");
      setPasswordConfirm("");
      setBootstrapToken("");
      showStatus(t("account.bootstrapDone"), "ok");
      window.location.assign("/server");
      setTab("buddy");
      refresh();
    } catch (err) {
      showStatus(errorText(err, t), "error");
    }
  };

  const signInPassword = async () => {
    if (hostedLoginBlocked()) return;
    showStatus(t("account.signingIn"), "info");
    try {
      const res = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        showStatus(t(res.status === 429 ? "waitlist.rateLimited" : "account.signInFailed"), "error");
        return;
      }
      setToken(email.trim().toLowerCase());
      setSessionEmail(email.trim().toLowerCase());
      setPassword("");
      showStatus(t("account.signedIn"), "ok");
      setTab("buddy");
      refresh();
    } catch {
      showStatus(t("account.signInFailed"), "error");
    }
  };

  const startCheckout = async () => {
    if (checkingOut) return;
    setCheckingOut(true);
    try {
      if (choice && usage?.blockReason === "billing_required") {
        const characterId = characterIdFromParts(choice, demoLanguage[locale], demoGender(choice));
        const updated = await api<{ persona: Persona }>("/api/character", {
          method: "POST",
          body: JSON.stringify({ characterId }),
        });
        setPersona(updated.persona);
      }
      const { url } = await api<{ url: string }>("/api/billing/checkout", { method: "POST", body: JSON.stringify({ plan, currency }) });
      window.location.href = url;
    } catch (err) {
      setCheckingOut(false);
      showStatus(errorText(err, t), "error");
    }
  };

  const creating = deployMode === "hosted" && !bootstrapRequired && authMode === "create";
  const signInCard = (
    <div className="card account-signin">
      <h3>
        {bootstrapRequired
          ? t("account.bootstrapTitle")
          : creating
            ? t("auth.createAccountTitle")
            : t("auth.signInTitle")}
      </h3>
      {bootstrapRequired ? (
        <p className="muted account-quiet-hint">{t("account.bootstrapHint")}</p>
      ) : null}
      <label className="account-field">
        {t("auth.email")}
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
        />
      </label>
      {bootstrapRequired || (!devLogin && passwordLogin) ? (
        <label className="account-field">
          {t("account.password")}
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={bootstrapRequired ? "new-password" : "current-password"}
          />
        </label>
      ) : null}
      {bootstrapRequired ? (
        <>
          <label className="account-field">
            {t("account.passwordConfirm")}
            <input
              type="password"
              value={passwordConfirm}
              onChange={(e) => setPasswordConfirm(e.target.value)}
              autoComplete="new-password"
            />
          </label>
          <label className="account-field">
            {t("account.bootstrapToken")}
            <input
              type="password"
              value={bootstrapToken}
              onChange={(e) => setBootstrapToken(e.target.value)}
              autoComplete="off"
            />
            <span className="muted account-quiet-hint">{t("account.bootstrapTokenHint")}</span>
          </label>
        </>
      ) : null}
      {creating ? (
        <>
          <label className="waitlist-check">
            <input type="checkbox" checked={age17} onChange={(e) => setAge17(e.target.checked)} />
            <span>{t("age.attest")}</span>
          </label>
          <label className="waitlist-check">
            <input type="checkbox" checked={legalOk} onChange={(e) => setLegalOk(e.target.checked)} />
            <span>
              {t("legal.accept")} <Link href="/terms">{t("nav.terms")}</Link>
              {" · "}
              <Link href="/privacy">{t("nav.privacy")}</Link>
            </span>
          </label>
          <label className="waitlist-check">
            <input type="checkbox" checked={cloudOk} onChange={(e) => setCloudOk(e.target.checked)} />
            <span>{t("cloudAi.accept")}</span>
          </label>
        </>
      ) : null}
      {turnstileSiteKey && !bootstrapRequired ? (
        <TurnstileWidget siteKey={turnstileSiteKey} onToken={setTurnstileToken} />
      ) : null}
      <div className="account-actions">
        {bootstrapRequired ? (
          <button type="button" className="btn-primary" onClick={() => void bootstrapOwner()}>
            {t("account.bootstrapCreate")}
          </button>
        ) : devLogin ? (
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              if (hostedLoginBlocked()) return;
              if (turnstileSiteKey && !turnstileToken) {
                showStatus(t("auth.turnstileRequired"), "error");
                return;
              }
              void api<{ token: string; buddy: Persona }>("/api/auth/dev-login", {
                method: "POST",
                headers: turnstileToken ? { "x-turnstile-token": turnstileToken } : undefined,
                body: JSON.stringify({ email }),
              })
                .then((r) => {
                  setToken(r.token);
                  setSessionEmail(r.token);
                  setPersona(r.buddy);
                  showStatus(t("account.signedInDev"), "ok");
                  setTab("buddy");
                  refresh();
                })
                .catch(() => showStatus(t("account.signInFailed"), "error"));
            }}
          >
            {t("auth.continue")}
          </button>
        ) : passwordLogin ? (
          <button type="button" className="btn-primary" disabled={sendingLink} onClick={() => void signInPassword()}>
            {t("account.signIn")}
          </button>
        ) : magicLink ? (
          <button type="button" className="btn-primary" disabled={sendingLink} onClick={() => void sendMagicLink()}>
            {t("account.sendMagicLink")}
          </button>
        ) : null}
        {!bootstrapRequired && !devLogin && passwordLogin && magicLink ? (
          <button type="button" className="btn-ghost" disabled={sendingLink} onClick={() => void sendMagicLink()}>
            {t("account.sendMagicLink")}
          </button>
        ) : null}
      </div>
      {status && !signedIn ? <AccountFeedback {...status} /> : null}
      {deployMode === "hosted" && !bootstrapRequired ? (
        <p className="muted account-quiet-hint">
          <button
            type="button"
            className="btn-link"
            disabled={sendingLink}
            onClick={() => {
              setAuthMode(creating ? "signin" : "create");
              setStatus(null);
            }}
          >
            {creating ? t("auth.toSignIn") : t("auth.toCreate")}
          </button>
        </p>
      ) : null}
    </div>
  );

  const consentLine = (label: MessageKey, at?: string | null) => (
    <li>
      {t(label)}:{" "}
      <strong>
        {at
          ? t("account.consentGiven", { date: new Date(at).toLocaleDateString() })
          : t("account.consentMissing")}
      </strong>
    </li>
  );

  return (
    <div className="account-page product-shell">
      <header className="product-head">
        <div className="product-head-copy">
          <h1>{t("nav.account")}</h1>
          {!(signedIn && persona) && personaChecked ? (
            <p className="muted" style={{ margin: 0 }}>
              {t("account.signInPrompt")}
            </p>
          ) : null}
        </div>
      </header>

      {choice && (!signedIn || usage?.blockReason === "billing_required") ? (
        <p className="account-buddy-identity">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={stillSrc(choice, demoGender(choice))} width="52" height="52" alt="" />
          <strong>{showcase[locale].chosen} · {t(`home.animal.${choice}`)}</strong>
          <Link href="/#hear">{showcase[locale].pick}</Link>
        </p>
      ) : null}
      {status && signedIn ? <AccountFeedback {...status} /> : null}

      {!personaChecked ? (
        <div className="product-skeleton" aria-busy="true">
          <div className="product-skeleton-bar" />
          <div className="product-skeleton-card" />
        </div>
      ) : !signedIn ? (
        <div className="product-panel">{signInCard}</div>
      ) : deployMode === "hosted" && !hostedGateReady ? (
        <div className="product-panel">
          <HostedConsentGate
            needCloudAi
            loadingFallback={
              <div className="product-skeleton" aria-busy="true">
                <div className="product-skeleton-bar" />
                <div className="product-skeleton-card" />
              </div>
            }
            onReady={() => {
              setHostedGateReady(true);
              refresh();
            }}
          />
        </div>
      ) : (
        <>
          {persona ? (
            <GetStarted
              persona={persona}
              blockReason={usage?.blockReason}
              usageLoaded={usage !== null}
              hostedCapabilities={hostedCapabilities}
              onSubscribe={() => setTab("plan")}
            />
          ) : null}
          <div className="seg-tabs-sticky">
            <SegmentedTabs
              tabs={tabs}
              value={tab}
              onChange={setTab}
              ariaLabel={t("account.tabsLabel")}
            />
          </div>

          <ProductPanel id="buddy" active={tab === "buddy"}>
            <div className="card">
              <h3 className="product-panel-title">{t("account.buddyTitle")}</h3>
              <p className="muted">{t("account.buddyScope")} <Link href="/devices">{t("account.manageDeviceBuddies")}</Link></p>
              <div className="account-buddy-identity">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={stillSrc(persona!.animal as PickerAnimal, persona!.gender as PickerGender)}
                  alt=""
                  width={64}
                  height={82}
                />
                <div>
                  <strong>{persona!.displayName}</strong>
                  <p className="muted" style={{ margin: "0.15rem 0 0.6rem" }}>
                    {persona!.animal} · {persona!.gender} · {persona!.speakingLanguage}
                  </p>
                  <button type="button" className="btn-secondary" onClick={() => setPickerOpen(true)}>
                    {t("devices.changeCharacter")}
                  </button>
                </div>
              </div>
              <CharacterPickerModal
                open={pickerOpen}
                initialAnimal={persona!.animal}
                initialGender={persona!.gender}
                initialLang={persona!.speakingLanguage}
                busy={pickerBusy}
                onClose={() => setPickerOpen(false)}
                onConfirm={(characterId) => {
                  setPickerBusy(true);
                  void api<{ persona: Persona }>("/api/character", {
                    method: "POST",
                    body: JSON.stringify({ characterId }),
                  })
                    .then((r) => {
                      setPersona(r.persona);
                      setChoice(undefined);
                      const url = new URL(window.location.href);
                      url.searchParams.delete("buddy");
                      window.history.replaceState(window.history.state, "", url);
                      setPickerOpen(false);
                      showStatus(t("devices.characterSet", { characterId }), "ok");
                    })
                    .catch((err) => showStatus(errorText(err, t), "error"))
                    .finally(() => setPickerBusy(false));
                }}
              />
              <label className="account-soft-mode">
                <input
                  type="checkbox"
                  checked={Boolean(persona!.softMode)}
                  onChange={(e) =>
                    void api<{ persona: Persona }>("/api/persona", {
                      method: "PATCH",
                      body: JSON.stringify({ softMode: e.target.checked }),
                    }).then((r) => setPersona(r.persona))
                  }
                />
                <span>
                  <strong>{t("account.softMode")}</strong>
                  <span className="muted account-soft-mode-hint">{t("account.softModeHint")}</span>
                </span>
              </label>
              <div className="account-form-grid cols-2">
                <label>
                  {t("persona.tone")}
                  <select
                    value={persona!.tone}
                    onChange={(e) =>
                      void api<{ persona: Persona }>("/api/persona", {
                        method: "PATCH",
                        body: JSON.stringify({ tone: e.target.value }),
                      }).then((r) => setPersona(r.persona))
                    }
                  >
                    {(
                      (persona!.softMode
                        ? (["kind", "funny"] as const)
                        : (["rude", "funny", "kind", "sarcastic", "grumpy"] as const))
                    ).map((tone) => (
                      <option key={tone} value={tone}>
                        {t(`tone.${tone}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("account.proactivePingsDay")}
                  <select
                    value={persona!.proactivePerDay}
                    onChange={(e) =>
                      void api<{ persona: Persona }>("/api/persona", {
                        method: "PATCH",
                        body: JSON.stringify({ proactivePerDay: Number(e.target.value) }),
                      }).then((r) => setPersona(r.persona))
                    }
                  >
                    {(hostedCapabilities ? usage?.tier === "plus" ? [0,1,2,3,4,5,6] : [0,1,2,3] : [0,1,2]).map((n) => (
                      <option key={n} value={n}>
                        {n === 0 ? t("account.off") : n}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("persona.uiTheme")}
                  <select
                    value={persona!.uiTheme ?? "classic"}
                    onChange={(e) =>
                      void api<{ persona: Persona }>("/api/persona", {
                        method: "PATCH",
                        body: JSON.stringify({ uiTheme: e.target.value }),
                      }).then((r) => setPersona(r.persona))
                    }
                  >
                    <option value="classic">{t("persona.uiThemeClassic")}</option>
                    <option value="captionHeavy">{t("persona.uiThemeCaptionHeavy")}</option>
                  </select>
                </label>
                <label>
                  {t("persona.uiBg")}
                  <select
                    value={persona!.uiBg ?? "black"}
                    onChange={(e) =>
                      void api<{ persona: Persona }>("/api/persona", {
                        method: "PATCH",
                        body: JSON.stringify({ uiBg: e.target.value }),
                      }).then((r) => setPersona(r.persona))
                    }
                  >
                    <option value="black">{t("persona.uiBgBlack")}</option>
                    <option value="night">{t("persona.uiBgNight")}</option>
                    <option value="sunset">{t("persona.uiBgSunset")}</option>
                    <option value="slate">{t("persona.uiBgSlate")}</option>
                  </select>
                </label>
                <label className="span-2">
                  {t("account.homeCity")}
                  <input
                    type="text"
                    value={persona!.homeCity ?? ""}
                    placeholder={t("account.homeCityPlaceholder")}
                    maxLength={80}
                    onBlur={(e) => {
                      const homeCity = e.target.value.trim();
                      if (homeCity === (persona!.homeCity ?? "").trim()) return;
                      void api<{ persona: Persona }>("/api/persona", {
                        method: "PATCH",
                        body: JSON.stringify({ homeCity }),
                      })
                        .then((r) => {
                          setPersona(r.persona);
                          flashSaved("homeCity");
                        })
                        .catch(() => flashSaved("homeCity-err"));
                    }}
                    onChange={(e) => setPersona({ ...persona!, homeCity: e.target.value })}
                  />
                  {fieldSaved === "homeCity" ? (
                    <span className="field-saved">Saved ✓</span>
                  ) : fieldSaved === "homeCity-err" ? (
                    <span className="field-saved is-err">Save failed</span>
                  ) : null}
                  <span className="muted account-quiet-hint">{t("account.homeCityHint")}</span>
                </label>
                <fieldset className="account-quiet span-2">
                  <legend>{t("account.quietHours")}</legend>
                  <p className="muted account-quiet-hint">{t("account.quietHoursHint")}</p>
                  <div className="account-quiet-row">
                    <label>
                      {t("account.quietStart")}
                      <input
                        type="time"
                        value={persona!.quietHours.start}
                        onChange={(e) => {
                          const start = e.target.value.slice(0, 5);
                          void api<{ persona: Persona }>("/api/persona", {
                            method: "PATCH",
                            body: JSON.stringify({
                              quietHours: { ...persona!.quietHours, start },
                            }),
                          }).then((r) => setPersona(r.persona));
                        }}
                      />
                    </label>
                    <label>
                      {t("account.quietEnd")}
                      <input
                        type="time"
                        value={persona!.quietHours.end}
                        onChange={(e) => {
                          const end = e.target.value.slice(0, 5);
                          void api<{ persona: Persona }>("/api/persona", {
                            method: "PATCH",
                            body: JSON.stringify({
                              quietHours: { ...persona!.quietHours, end },
                            }),
                          }).then((r) => setPersona(r.persona));
                        }}
                      />
                    </label>
                    <label>
                      {t("account.quietTz")}
                      <select
                        value={persona!.quietHours.tz}
                        onChange={(e) =>
                          void api<{ persona: Persona }>("/api/persona", {
                            method: "PATCH",
                            body: JSON.stringify({
                              quietHours: { ...persona!.quietHours, tz: e.target.value },
                            }),
                          }).then((r) => setPersona(r.persona))
                        }
                      >
                        {[
                          "Europe/Warsaw",
                          "Europe/London",
                          "Europe/Berlin",
                          "America/New_York",
                          "America/Los_Angeles",
                          "UTC",
                        ].map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                        {!["Europe/Warsaw", "Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles", "UTC"].includes(
                          persona!.quietHours.tz,
                        ) ? (
                          <option value={persona!.quietHours.tz}>{persona!.quietHours.tz}</option>
                        ) : null}
                      </select>
                    </label>
                  </div>
                </fieldset>
                <div className="span-2">
                  <label className="account-toggle">
                    <input
                      type="checkbox"
                      checked={persona!.webSearchEnabled !== false}
                      onChange={(e) =>
                        void api<{ persona: Persona }>("/api/persona", {
                          method: "PATCH",
                          body: JSON.stringify({ webSearchEnabled: e.target.checked }),
                        }).then((r) => setPersona(r.persona))
                      }
                    />
                    {t("account.webSearchSerper")}
                  </label>
                  <p className="muted" style={{ marginTop: "0.35rem", fontSize: "0.85rem" }}>
                    {t("account.whenOnTheBuddyCan")}
                  </p>
                </div>
              </div>
            </div>
          </ProductPanel>

          <ProductPanel id="memory" active={tab === "memory"}>
            <MemoryPanel
              onLivesChange={(lives) =>
                setPersona((p) => (p ? { ...p, homeCity: lives } : p))
              }
            />
          </ProductPanel>

          <ProductPanel id="ledger" active={tab === "ledger"}>
            <LedgerPanel />
          </ProductPanel>

          <ProductPanel id="brain" active={tab === "brain"}>
            {agent ? <AgentBrainCard initial={agent} onSaved={(p) => setPersona(p)} /> : (
              <div className="card">
                <p className="muted">{t("account.agentLoading")}</p>
              </div>
            )}
          </ProductPanel>

          <ProductPanel id="plan" active={tab === "plan"}>
            {deployMode === "selfhosted" && !devLogin && (
              <Link className="btn-primary" href="/server">{t("account.manageServer")}</Link>
            )}
            {telemetry ? (
              <div className="card">
                <h3 className="product-panel-title">{t("account.telemetryTitle")}</h3>
                <p className="muted">{t("account.telemetryBody")}</p>
                {telemetry.userCanToggle ? (
                  <label className="waitlist-check" style={{ marginTop: "0.75rem" }}>
                    <input
                      type="checkbox"
                      checked={telemetry.consented}
                      onChange={(e) => {
                        const consented = e.target.checked;
                        void api<{ consented: boolean }>("/api/account/telemetry-consent", {
                          method: "POST",
                          body: JSON.stringify({ consented }),
                        })
                          .then((r) => {
                            setTelemetry((prev) =>
                              prev ? { ...prev, consented: r.consented } : prev,
                            );
                            showStatus(
                              r.consented
                                ? t("account.telemetryOn")
                                : t("account.telemetryOff"),
                              "ok",
                            );
                          })
                          .catch((err) => showStatus(errorText(err, t), "error"));
                      }}
                    />
                    <span>{t("account.telemetryOptIn")}</span>
                  </label>
                ) : (
                  <p className="muted" style={{ marginTop: "0.65rem" }}>
                    {deployMode === "selfhosted"
                      ? t("account.telemetrySelfHost", { mode: telemetry.mode })
                      : t("account.telemetryDeployOff")}
                  </p>
                )}
              </div>
            ) : null}

            {hostedCapabilities && usage ? (
              <div className="card">
                <h3 className="product-panel-title">{t("account.usageSubscription")}</h3>
                <p>
                  <strong>
                    {usage.plan === "subscriber"
                      ? usage.tier === "plus" ? "Plus" : "Standard"
                      : t("account.planUnpaid")}
                  </strong>
                  {usage.plan === "subscriber" ? (
                    <>
                      {" · "}
                      {t("account.left", {
                        left: usage.periodRemaining,
                        limit: usage.periodLimit,
                      })}
                      {" · "}
                      {t("account.today", { left: usage.dayRemaining, limit: usage.dayLimit })}
                    </>
                  ) : null}
                </p>
                {usage.deletionAt ? (
                  <p role="status">{t("billing.deletion", { date: dateLabel(usage.deletionAt) })}</p>
                ) : usage.paymentDeadline ? (
                  <p role="status">{t("billing.payment", { date: dateLabel(usage.paymentDeadline) })}</p>
                ) : usage.retainUntil ? (
                  <p role="status">{t("billing.retention", { date: dateLabel(usage.retainUntil) })}</p>
                ) : usage.allowed || ["quota_daily", "quota_exhausted", "device_limit"].includes(usage.blockReason ?? "") ? (
                  <AllowanceClock<Usage> usage={usage} onUsage={setUsage} />
                ) : (
                  <p className="admin-status">{t(usage.blockReason === "age_required" ? "billing.age_required"
                    : usage.blockReason === "legal_required" ? "billing.legal_required"
                    : usage.blockReason === "cloud_ai_required" ? "billing.cloud_ai_required"
                    : usage.blockReason === "account_closed" ? "billing.account_closed"
                    : waitlistMode && usage.blockReason === "billing_required" ? "billing.closed"
                    : "billing.required")}</p>
                )}
                {!usage.deletionAt && usage.blockReason !== "account_closed" && (
                  <div className="account-field">
                    <label htmlFor="billing-language">{t("billing.language")}</label>
                    <select id="billing-language" value={usage.billingLocale ?? ""} disabled={mailStatus === "saving"}
                      onChange={event => void saveMailLocale(event.target.value)}>
                      <option value="">{t("billing.automatic")}</option>
                      {LOCALES.map(lang => <option key={lang} value={lang} lang={lang}>
                        {new Intl.DisplayNames([lang], { type: "language" }).of(lang)}
                      </option>)}
                    </select>
                    {mailStatus && mailStatus !== "saving" && (
                      <AccountFeedback
                        message={t(mailStatus === "saved" ? "billing.saved" : "billing.saveError")}
                        tone={mailStatus === "saved" ? "ok" : "error"}
                      />
                    )}
                  </div>
                )}
                {usage.blockReason === "billing_required" && !usage.deletionAt && !usage.paymentDeadline && (
                  usage.availablePlans?.length ? (
                    <>
                      <label className="account-field">{t("billing.currency")}
                        <select value={currency} onChange={e => setCurrency(e.target.value)}>
                          {["usd", "gbp", "eur", "pln"].map(code => <option key={code} value={code}>{code.toUpperCase()}</option>)}
                        </select>
                      </label>
                      <label className="account-field">{t("billing.subscription")}
                        <select value={plan} onChange={e => setPlan(e.target.value)}>
                          {usage.availablePlans.map(({ key, amounts }) => (
                            <option key={key} value={key}>
                              {key.startsWith("plus") ? "Plus" : "Standard"} · {new Intl.NumberFormat(locale, { style: "currency", currency }).format(amounts[currency]! / 100)} / {t(key.endsWith("year") ? "billing.year" : "billing.month")}
                            </option>
                          ))}
                        </select>
                      </label>
                      <p>{t("billing.limits", plan.startsWith("plus") ? { monthly: 650, daily: 120, devices: 3 } : { monthly: 300, daily: 80, devices: 1 })}</p>
                      <p>{t("billing.tax")}</p>
                      <button type="button" disabled={checkingOut} className="btn-primary" onClick={startCheckout}>
                        {t("account.subscribe")}
                      </button>
                    </>
                  ) : <p>{t("billing.closed")}</p>
                )}
                <div className="account-actions">
                  {usage.hasCustomer && !usage.deletionAt && (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() =>
                      void api<{ url: string }>("/api/billing/portal", { method: "POST" })
                        .then((r) => {
                          window.location.href = r.url;
                        })
                        .catch((err) => showStatus(errorText(err, t), "error"))
                    }
                  >
                    {t("account.manageBilling")}
                  </button>)}
                </div>
                {deployMode === "hosted" && !hostedCapabilities ? (
                  <p className="muted">{t("account.saasLockedLicense")}</p>
                ) : null}
              </div>
            ) : !telemetry && deployMode === "hosted" ? (
              <div className="card">
                <p className="muted">{t("account.planEmpty")}</p>
              </div>
            ) : null}
          </ProductPanel>

          <ProductPanel id="access" active={tab === "access"}>
            <div className="identity-strip">
              <div className="identity-strip-main">
                <span className="identity-strip-label">{t("account.signedInAs")}</span>
                <span className="identity-strip-email">{sessionEmail}</span>
              </div>
            </div>
            <div className="card">
              <h3 className="product-panel-title">{t("account.yourAccount")}</h3>
              <p>
                {t("account.service")}:{" "}
                <strong>
                  {deployMode !== "hosted"
                    ? t("account.serviceSelf")
                    : hostedCapabilities
                      ? t("account.serviceCloud")
                      : t("account.serviceHosted")}
                </strong>
              </p>
              {facts.role === "admin" ? (
                <p className="muted">
                  <code>
                    DEPLOY_MODE={deployMode} · hosted capabilities {hostedCapabilities ? "on" : "off"}
                  </code>
                </p>
              ) : null}
              {deployMode === "hosted" ? (
                <>
                  <p style={{ marginBottom: 0 }}>{t("account.consents")}</p>
                  <ul className="muted" style={{ marginTop: "0.25rem" }}>
                    {consentLine("account.consentAge", facts.ageAttestedAt)}
                    {consentLine("account.consentLegal", facts.legalAcceptedAt)}
                    {consentLine("account.consentCloud", facts.cloudAiConsentedAt)}
                  </ul>
                </>
              ) : null}
              <div className="account-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void signOut()}
                >
                  {t("account.signOut")}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setSwitchingAccount((v) => !v)}
                  aria-expanded={switchingAccount}
                >
                  {t("account.switchAccount")}
                </button>
              </div>
            </div>
            {switchingAccount ? signInCard : null}
            <div className="card">
              <h3 className="product-panel-title">{t("nav.privacy")}</h3>
              <div className="account-actions">
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => {
                    void api<Record<string, unknown>>("/api/account/export")
                      .then((data) => {
                        const blob = new Blob([JSON.stringify(data, null, 2)], {
                          type: "application/json",
                        });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = "yapbuddy-account.json";
                        a.click();
                        URL.revokeObjectURL(url);
                      })
                      .catch((err) => showStatus(errorText(err, t), "error"));
                  }}
                >
                  {t("account.privacyExport")}
                </button>
              </div>
              <label className="account-field">
                {hostedCapabilities && <span>Deletion cancels renewal and permanently erases your data at the end of your paid period. Without a subscription, deletion starts immediately.</span>}
                {t("account.privacyDeleteConfirm")}
                <input
                  type="email"
                  value={deleteEmail}
                  onChange={(e) => setDeleteEmail(e.target.value)}
                  autoComplete="off"
                />
              </label>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  void api<{ deletionAt?: string }>("/api/account/delete", {
                    method: "POST",
                    body: JSON.stringify({ confirmEmail: deleteEmail }),
                  })
                    .then(({ deletionAt }) => {
                      if (deletionAt) {
                        showStatus(t("billing.deletion", { date: dateLabel(deletionAt) }), "info");
                        setUsage(previous => previous && { ...previous, deletionAt });
                        return;
                      }
                      try {
                        localStorage.removeItem("yapbuddy_token");
                        localStorage.removeItem("yapbuddy_hosted_pending");
                      } catch {
                        /* ignore */
                      }
                      setEmail("");
                      setSessionEmail("");
                      setPersona(null);
                      showStatus(t("account.privacyDeleted"), "ok");
                    })
                    .catch((err) => showStatus(errorText(err, t), "error"));
                }}
              >
                {t("account.privacyDelete")}
              </button>
            </div>
          </ProductPanel>
        </>
      )}
    </div>
  );
}
