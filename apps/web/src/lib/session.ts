"use client";

import { useEffect, useState } from "react";
import { api } from "./api";
import { SIGNED_IN_KEY } from "./signedInKey";

export const SESSION_EVENT = "yapbuddy:session";

function rememberSignedIn(on: boolean) {
  document.documentElement.classList.toggle(SIGNED_IN_KEY, on);
  if (on) localStorage.setItem(SIGNED_IN_KEY, "1");
  else localStorage.removeItem(SIGNED_IN_KEY);
}

/** null = not known yet (or Core unreachable): show neither Sign in nor Sign out. */
export function useSignedIn(pathname: string): boolean | null {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const check = () =>
      void api("/api/persona")
        .then(() => {
          if (!live) return;
          rememberSignedIn(true);
          setSignedIn(true);
        })
        .catch((err) => {
          if (!live) return;
          const out = isAuthRequiredError(err);
          if (out) rememberSignedIn(false);
          setSignedIn(out ? false : null);
        });
    check();
    window.addEventListener(SESSION_EVENT, check);
    return () => {
      live = false;
      window.removeEventListener(SESSION_EVENT, check);
    };
  }, [pathname]);
  return signedIn;
}

export async function signOut() {
  await api("/api/auth/sign-out", { method: "POST", body: "{}" }).catch(() => undefined);
  localStorage.removeItem("yapbuddy_token");
  rememberSignedIn(false);
  window.location.href = "/account";
}

const APP_NEXT = ["/talk", "/devices", "/setup/flash", "/server", "/admin"] as const;

export function isAuthRequiredError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /^401\b/.test(msg) || msg.includes('"error":"auth_required"');
}

/** In-app path only. Rejects protocol-relative and off-site URLs. */
export function safeAppNext(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  try {
    value = decodeURIComponent(value);
  } catch {
    return null;
  }
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("://")) return null;
  const path = value.split("#")[0] ?? "";
  const pathname = path.split("?")[0] ?? "";
  if (pathname === "/account" || pathname.startsWith("/account/")) return null;
  const ok = APP_NEXT.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  return ok ? path : null;
}

export function accountSignInHref(fromPath: string): string {
  const next = safeAppNext(fromPath);
  const q = new URLSearchParams({ mode: "create" });
  if (next) q.set("next", next);
  return `/account?${q.toString()}`;
}
