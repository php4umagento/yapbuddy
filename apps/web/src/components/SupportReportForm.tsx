"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { MessageKey } from "@yapbuddy/i18n";
import { useI18n } from "@/lib/i18n";
import { api } from "@/lib/api";

export type SupportStickOption = {
  id: string;
  name: string;
  hardwareId?: string | null;
  firmwareVersion?: string | null;
  deviceModel?: string | null;
};

const TOPICS = ["pairing", "wifi", "talk", "battery", "other"] as const;
type Topic = (typeof TOPICS)[number];

const TOPIC_KEYS: Record<Topic, MessageKey> = {
  pairing: "devices.supportTopic.pairing",
  wifi: "devices.supportTopic.wifi",
  talk: "devices.supportTopic.talk",
  battery: "devices.supportTopic.battery",
  other: "devices.supportTopic.other",
};

function coarseBrowser(): string {
  if (typeof navigator === "undefined") return "";
  const ua = navigator.userAgent.slice(0, 180);
  const platform = navigator.platform || "";
  return [platform, ua].filter(Boolean).join(" · ").slice(0, 240);
}

export function SupportReportForm({ sticks }: { sticks: SupportStickOption[] }) {
  const { t } = useI18n();
  const [topic, setTopic] = useState<Topic>("pairing");
  const [description, setDescription] = useState("");
  const [replyEmail, setReplyEmail] = useState("");
  const [clientId, setClientId] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!clientId && sticks.length === 1) setClientId(sticks[0]!.id);
  }, [sticks, clientId]);

  const selected = useMemo(
    () => sticks.find((s) => s.id === clientId) ?? null,
    [sticks, clientId],
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(false);
    if (description.trim().length < 8) {
      setError(t("devices.supportNeedDesc"));
      return;
    }
    setBusy(true);
    try {
      await api("/api/support/report", {
        method: "POST",
        body: JSON.stringify({
          topic,
          description: description.trim(),
          replyEmail: replyEmail.trim() || undefined,
          clientId: clientId || undefined,
          browser: coarseBrowser(),
          website,
        }),
      });
      setDone(true);
      setDescription("");
    } catch (err) {
      const msg = String(err);
      if (msg.includes("rate_limited")) setError(t("devices.supportRateLimited"));
      else setError(t("devices.supportFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card devices-support">
      <h3 className="product-panel-title">{t("devices.supportTitle")}</h3>
      <p className="muted devices-support-hint">{t("devices.supportHint")}</p>
      <form className="devices-support-form" onSubmit={(e) => void submit(e)}>
        <label className="devices-support-field">
          <span>{t("devices.supportTopic")}</span>
          <select value={topic} onChange={(e) => setTopic(e.target.value as Topic)} disabled={busy}>
            {TOPICS.map((id) => (
              <option key={id} value={id}>
                {t(TOPIC_KEYS[id])}
              </option>
            ))}
          </select>
        </label>

        {sticks.length > 0 ? (
          <label className="devices-support-field">
            <span>{t("devices.supportStick")}</span>
            <select
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              disabled={busy}
            >
              <option value="">{t("devices.supportStickNone")}</option>
              {sticks.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.hardwareId ? ` · ${s.hardwareId}` : ""}
                  {s.firmwareVersion ? ` · ${s.firmwareVersion}` : ""}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {selected ? (
          <p className="muted devices-support-context">
            {t("devices.supportContext", {
              hardware: selected.hardwareId || "-",
              firmware: selected.firmwareVersion || t("devices.fwUnknown"),
            })}
          </p>
        ) : null}

        <label className="devices-support-field">
          <span>{t("devices.supportDesc")}</span>
          <textarea
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("devices.supportDescPlaceholder")}
            disabled={busy}
            maxLength={4000}
          />
        </label>

        <label className="devices-support-field">
          <span>{t("devices.supportReplyEmail")}</span>
          <input
            type="email"
            value={replyEmail}
            onChange={(e) => setReplyEmail(e.target.value)}
            placeholder={t("devices.supportReplyPlaceholder")}
            disabled={busy}
            autoComplete="email"
          />
        </label>

        {/* Honeypot — leave empty */}
        <label className="devices-support-hp" aria-hidden="true">
          <span>Website</span>
          <input
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </label>

        {error ? <p className="error">{error}</p> : null}
        {done ? <p className="devices-support-ok">{t("devices.supportSent")}</p> : null}

        <button type="submit" className="btn-secondary" disabled={busy}>
          {busy ? t("devices.supportSending") : t("devices.supportSubmit")}
        </button>
      </form>
    </div>
  );
}
