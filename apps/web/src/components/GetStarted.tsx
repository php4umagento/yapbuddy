"use client";

import Link from "@/components/LocalLink";
import { useEffect, useState, type ReactNode } from "react";
import type { Persona } from "@yapbuddy/protocol";
import type { MessageKey } from "@yapbuddy/i18n";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { useWaitlistMode } from "@/lib/publicConfig";
import { getStartedState, type GetStartedStepKey } from "@/lib/getStarted";

type Stick = { kind: string; status: string; online: boolean };

/**
 * First-run checklist on Account: subscribe → say hi in the browser → optional device.
 * Hidden once the user can talk and has met their buddy.
 */
export function GetStarted({
  persona,
  blockReason,
  usageLoaded,
  hostedCapabilities,
  onSubscribe,
}: {
  persona: Persona;
  blockReason?: string;
  usageLoaded: boolean;
  hostedCapabilities: boolean;
  onSubscribe: () => void;
}) {
  const { t } = useI18n();
  const waitlist = useWaitlistMode();
  const salesClosed = hostedCapabilities && waitlist !== false;
  const [sticks, setSticks] = useState<Stick[] | null>(null);

  useEffect(() => {
    void api<{ clients: Stick[] }>("/api/clients")
      .then((r) => setSticks(r.clients.filter((c) => c.kind === "stick" && c.status === "active")))
      .catch(() => setSticks([]));
  }, []);

  // Wait for usage too: hostedCapabilities starts false, so rendering early would drop the Subscribe step.
  if (sticks === null || !usageLoaded) return <div className="get-started-loading" />;

  const state = getStartedState({
    hostedCapabilities,
    blockReason,
    sticks,
    onboardingStatus: persona.onboardingStatus,
  });
  if (state.hidden) return null;

  const canTalk = state.next !== "subscribe";
  const copy: Record<
    GetStartedStepKey,
    { title: MessageKey; body: MessageKey; note?: MessageKey; actions: ReactNode }
  > = {
    subscribe: salesClosed
      ? {
          title: "getStarted.subscribe.waitlistTitle",
          body: "getStarted.subscribe.waitlistBody",
          actions: (
            <Link href="/#waitlist" className="btn-primary">
              {t("nav.joinWaitlist")}
            </Link>
          ),
        }
      : {
          title: "getStarted.subscribe.title",
          body: "getStarted.subscribe.body",
          actions: (
            <button type="button" className="btn-primary" onClick={onSubscribe}>
              {t("account.subscribe")}
            </button>
          ),
        },
    talk: {
      title: "getStarted.talk.title",
      body: "getStarted.talk.body",
      actions: (
        <Link href="/talk" className="btn-primary">
          {t("getStarted.talk.browser")}
        </Link>
      ),
    },
    device: {
      title: "getStarted.device.title",
      body: "getStarted.device.body",
      note: state.deviceOffline ? "getStarted.device.offline" : "getStarted.device.optional",
      actions: (
        <>
          <Link href="/devices?tab=pair" className="btn-secondary">
            {t("getStarted.device.pair")}
          </Link>
          <Link href="/setup/flash" className="btn-secondary">
            {t("getStarted.device.flash")}
          </Link>
        </>
      ),
    },
  };
  const steps = state.steps.map((s) => ({ ...s, ...copy[s.key] }));
  const nextKey = state.next;

  return (
    <section className="card get-started" aria-labelledby="get-started-title">
      <h2 id="get-started-title" className="product-panel-title">
        {t("getStarted.title")}
      </h2>
      <p className="muted">{t("getStarted.lede")}</p>
      <ol className="get-started-steps">
        {steps.map((s, i) => {
          const showActions =
            !s.done && (s.key === nextKey || (s.key === "talk" && canTalk) || s.key === "device");
          return (
            <li
              key={s.key}
              className={s.done ? "is-done" : s.key === nextKey ? "is-next" : undefined}
              aria-current={s.key === nextKey ? "step" : undefined}
            >
              <span className="get-started-mark" aria-hidden="true">
                {s.done ? "✓" : i + 1}
              </span>
              <div className="get-started-body">
                <strong>{t(s.title)}</strong>
                {s.done ? (
                  <span className="muted"> · {t("getStarted.done")}</span>
                ) : (
                  <>
                    <p className="muted">{t(s.body)}</p>
                    {showActions ? <div className="account-actions">{s.actions}</div> : null}
                  </>
                )}
                {s.note && !s.done ? <p className="admin-status">{t(s.note)}</p> : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
