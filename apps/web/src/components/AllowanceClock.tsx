"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

type Balance = {
  resetAt?: string;
  dayResetAt?: string;
  allowed: boolean;
  blockReason?: string;
  bonusTurns: number;
  nearLimit: boolean;
};

export function remainingTime(locale: string, ms: number) {
  const unit = (value: number, unit: string) =>
    new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "short" }).format(value);
  if (ms < 60_000) return unit(Math.ceil(ms / 1000), "second");
  const minutes = Math.ceil(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return [hours >= 24 && unit(Math.floor(hours / 24), "day"),
    hours % 24 > 0 && unit(hours % 24, "hour"),
    minutes % 60 > 0 && unit(minutes % 60, "minute")].filter(Boolean).join(" ");
}

export function AllowanceClock<T extends Balance>({ usage, onUsage, compact = false }: {
  usage: T;
  onUsage: (next: T) => void;
  compact?: boolean;
}) {
  const { t, locale } = useI18n();
  const [now, setNow] = useState(Date.now);
  const [failed, setFailed] = useState(false);
  // Ignore a poll overtaken by a socket update or a saved language preference.
  const latest = useRef(usage);
  useEffect(() => { latest.current = usage; }, [usage]);
  const daily = Date.parse(usage.dayResetAt ?? "");
  const monthly = Date.parse(usage.resetAt ?? "");
  const end = Math.min(...[daily, monthly].filter(Number.isFinite));
  const blocked = !usage.allowed;
  // A competing request may release a reserved turn before the next reset.
  // Refresh on return to the tab and retry stale deadlines at a bounded rate.
  useEffect(() => {
    let active = true;
    let pending = false;
    let last = Date.now();
    let checkedReset = false;
    const tick = (focus = false) => {
      if (document.hidden) return;
      const current = Date.now();
      setNow(current);
      if (pending) return;
      if (!focus && (current < end || checkedReset) && current - last < (blocked || current >= end ? 15000 : 60000)) return;
      pending = true;
      checkedReset = current >= end;
      last = current;
      const snapshot = latest.current;
      void api<{ usage: T }>("/api/billing/usage").then(r => {
        if (!active || snapshot !== latest.current) return;
        setFailed(false);
        onUsage(r.usage);
      }).catch(() => { if (active) setFailed(true); }).finally(() => { pending = false; });
    };
    const visible = () => tick(true);
    const timer = setInterval(() => tick(), 1000);
    document.addEventListener("visibilitychange", visible);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [end, blocked, onUsage]);

  const warning = usage.blockReason === "quota_daily" ? t("billing.quota_daily")
    : usage.blockReason === "quota_exhausted" ? t("billing.quota_exhausted")
    : usage.blockReason === "device_limit" ? t("billing.device_limit")
    : usage.nearLimit ? t("billing.near_limit") : null;
  const exact = (ms: number) => new Date(ms).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const countdown = (ms: number, key: "billing.dailyIn" | "billing.monthlyIn") =>
    Number.isFinite(ms) && ms > now && (
      <time dateTime={new Date(ms).toISOString()} title={exact(ms)}>
        {t(key, { time: remainingTime(locale, ms - now) })}
        {!compact && key === "billing.monthlyIn" && <span> · {exact(ms)}</span>}
      </time>
    );
  return (
    <div className="allowance-clock">
      {warning && <strong role="status">{warning}</strong>}
      {usage.bonusTurns > 0 && <span>{t("billing.bonus", { count: usage.bonusTurns })}</span>}
      {usage.blockReason !== "quota_exhausted" && countdown(daily, "billing.dailyIn")}
      {countdown(monthly, "billing.monthlyIn")}
      {failed ? <span>{t("billing.retry")}</span> : now >= end && <span>{t("billing.refreshing")}</span>}
      {compact && blocked && <a href="/account?tab=plan">{t("account.manageBilling")}</a>}
    </div>
  );
}
