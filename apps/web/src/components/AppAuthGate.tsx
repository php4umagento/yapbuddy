"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { accountSignInHref, isAuthRequiredError } from "@/lib/session";

function isPublicAppPath(pathname: string) {
  return pathname === "/account" || pathname.startsWith("/account/") || pathname === "/setup";
}

/** Talk, Devices, Flash and Server need a YapBuddy session. Account keeps the sign-in form. */
export function AppAuthGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [state, setState] = useState<"checking" | "in" | "out" | "error">(
    isPublicAppPath(pathname) ? "in" : "checking",
  );
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (isPublicAppPath(pathname)) {
      setState("in");
      return;
    }
    let live = true;
    setState("checking");
    void api("/api/persona")
      .then(() => {
        if (live) setState("in");
      })
      .catch((err) => {
        if (!live) return;
        setState(isAuthRequiredError(err) ? "out" : "error");
      });
    return () => {
      live = false;
    };
  }, [pathname, retry]);

  if (state === "checking") {
    return (
      <div className="product-skeleton" aria-busy="true">
        <div className="product-skeleton-bar" />
        <div className="product-skeleton-card" />
      </div>
    );
  }

  if (state === "error") {
    return (
      <div className="card account-signin">
        <p className="muted" role="alert">
          {t("app.sessionError")}
        </p>
        <div className="account-actions">
          <button type="button" className="btn-primary" onClick={() => setRetry((n) => n + 1)}>
            {t("app.sessionRetry")}
          </button>
        </div>
      </div>
    );
  }

  if (state === "out") {
    const next = `${pathname}${searchParams.size ? `?${searchParams.toString()}` : ""}`;
    return (
      <div className="card account-signin">
        <h1>{t("app.needSignIn")}</h1>
        <p className="muted">{t("app.needSignInBody")}</p>
        <div className="account-actions">
          <Link href={accountSignInHref(next)} className="btn-primary">
            {t("app.signInCta")}
          </Link>
        </div>
      </div>
    );
  }

  return children;
}
