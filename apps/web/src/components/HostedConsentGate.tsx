"use client";

import Link from "@/components/LocalLink";
import { useEffect, useState, type ReactNode } from "react";
import { api, getToken } from "@/lib/api";
import { accountSignInHref, isAuthRequiredError } from "@/lib/session";
import {
  clearHostedPending,
  readHostedPending,
  storeHostedPending,
} from "@/lib/hostedPending";
import { useI18n } from "@/lib/i18n";
import { errorText } from "@/lib/errorText";

export { storeHostedPending };

export type HostedGateState = {
  deployMode: "selfhosted" | "hosted";
  ageAttested: boolean;
  legalAccepted: boolean;
  cloudAiConsented: boolean;
};

export async function fetchHostedGate(): Promise<HostedGateState> {
  const r = await api<{
    deployMode: "selfhosted" | "hosted";
    ageAttested?: boolean;
    legalAccepted?: boolean;
    cloudAiConsented?: boolean;
  }>("/api/billing/usage");
  return {
    deployMode: r.deployMode,
    ageAttested: Boolean(r.ageAttested),
    legalAccepted: Boolean(r.legalAccepted),
    cloudAiConsented: Boolean(r.cloudAiConsented),
  };
}

export async function flushHostedPending(email = getToken()): Promise<void> {
  const pending = readHostedPending(email);
  if (pending.age) {
    await api("/api/account/age-attest", {
      method: "POST",
      body: JSON.stringify({ attested: true }),
    });
  }
  if (pending.legal) {
    await api("/api/account/legal-accept", {
      method: "POST",
      body: JSON.stringify({ accepted: true }),
    });
  }
  if (pending.cloud) {
    await api("/api/account/cloud-ai-consent", {
      method: "POST",
      body: JSON.stringify({ consented: true }),
    });
  }
  if (pending.age || pending.legal || pending.cloud) clearHostedPending();
}

/** Blocks hosted Talk / Account until 17+, Terms, and cloud-AI consent (fallback for accounts missing them). */
export function HostedConsentGate({
  needCloudAi,
  onReady,
  loadingFallback,
}: {
  needCloudAi?: boolean;
  onReady?: () => void;
  /** Shown while the consent state loads, so the page is not blank. */
  loadingFallback?: ReactNode;
}) {
  const { t } = useI18n();
  const [gate, setGate] = useState<HostedGateState | null>(null);
  const [age, setAge] = useState(false);
  const [legal, setLegal] = useState(false);
  const [cloud, setCloud] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const reload = () => {
    setLoadFailed(false);
    void flushHostedPending()
      .catch(() => undefined)
      .then(() => fetchHostedGate())
      .then((g) => {
        setGate(g);
        const ready =
          g.deployMode !== "hosted" ||
          (g.ageAttested && g.legalAccepted && (!needCloudAi || g.cloudAiConsented));
        if (ready) onReady?.();
      })
      .catch((err) => {
        if (isAuthRequiredError(err)) {
          window.location.replace(accountSignInHref(window.location.pathname + window.location.search));
          return;
        }
        setGate(null);
        setLoadFailed(true);
      });
  };

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needCloudAi]);

  if (loadFailed) {
    return (
      <div className="card hosted-consent-gate">
        <p className="muted" role="alert">
          {t("hosted.gateError")}
        </p>
        <button type="button" className="btn-primary" onClick={() => reload()}>
          {t("hosted.gateRetry")}
        </button>
      </div>
    );
  }
  if (!gate) return <>{loadingFallback}</>;
  if (gate.deployMode !== "hosted") return null;
  const needAge = !gate.ageAttested;
  const needLegal = !gate.legalAccepted;
  const needCloud = Boolean(needCloudAi && !gate.cloudAiConsented);
  if (!needAge && !needLegal && !needCloud) return null;

  const submit = async () => {
    setError("");
    if (needAge && !age) return setError(t("age.required"));
    if (needLegal && !legal) return setError(t("legal.needAccept"));
    if (needCloud && !cloud) return setError(t("cloudAi.needAccept"));
    setBusy(true);
    try {
      if (needAge) {
        await api("/api/account/age-attest", {
          method: "POST",
          body: JSON.stringify({ attested: true }),
        });
      }
      if (needLegal) {
        await api("/api/account/legal-accept", {
          method: "POST",
          body: JSON.stringify({ accepted: true }),
        });
      }
      if (needCloud) {
        await api("/api/account/cloud-ai-consent", {
          method: "POST",
          body: JSON.stringify({ consented: true }),
        });
      }
      reload();
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card hosted-consent-gate">
      <h3>{needCloud && !needAge && !needLegal ? t("cloudAi.title") : t("age.gateTitle")}</h3>
      {needCloud ? <p className="muted">{t("cloudAi.body")}</p> : null}
      {needAge ? (
        <label className="waitlist-check">
          <input type="checkbox" checked={age} onChange={(e) => setAge(e.target.checked)} />
          <span>{t("age.attest")}</span>
        </label>
      ) : null}
      {needLegal ? (
        <label className="waitlist-check">
          <input type="checkbox" checked={legal} onChange={(e) => setLegal(e.target.checked)} />
          <span>
            {t("legal.accept")} <Link href="/terms">{t("nav.terms")}</Link>
            {" · "}
            <Link href="/privacy">{t("nav.privacy")}</Link>
          </span>
        </label>
      ) : null}
      {needCloud ? (
        <label className="waitlist-check">
          <input type="checkbox" checked={cloud} onChange={(e) => setCloud(e.target.checked)} />
          <span>{t("cloudAi.accept")}</span>
        </label>
      ) : null}
      {error ? (
        <p className="muted" role="alert">
          {error}
        </p>
      ) : null}
      <button type="button" className="btn-primary" disabled={busy} onClick={() => void submit()}>
        {t("auth.continue")}
      </button>
    </div>
  );
}
