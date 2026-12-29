"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { signOut, useSignedIn } from "@/lib/session";

type Variant = "marketing" | "app" | "ops";

function navLinkState(active: boolean) {
  return {
    className: active ? "nav-link is-active" : "nav-link",
    "aria-current": active ? "page" as const : undefined,
  };
}

/** Same header on site and app pages; signed-in users also get the app row. */
export function Nav({ variant }: { variant: Variant }) {
  const { t, locale, setLocale } = useI18n();
  const pathname = usePathname();
  const signedIn = useSignedIn(pathname);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [pathname]);

  return (
    <nav className={`nav nav-${variant}`} data-variant={variant}>
      <div className="nav-inner">
        <div className="nav-row">
          <strong>
            <Link href="/" className="nav-brand">
              {t("app.name")}
            </Link>
          </strong>

          {variant === "ops" ? (
            <>
              <span className="nav-eyebrow">Ops</span>
              <Link href="/admin" {...navLinkState(pathname.startsWith("/admin"))}>
                {t("nav.admin")}
              </Link>
            </>
          ) : (
            <>
              <div id="nav-site" className={menuOpen ? "nav-site is-open" : "nav-site"}>
                <Link href="/self-host" {...navLinkState(pathname.startsWith("/self-host"))}>
                  {t("nav.selfHost")}
                </Link>
              </div>
              <select
                aria-label="Language"
                className="locale-select"
                value={locale}
                onChange={(e) => setLocale(e.target.value as typeof locale)}
              >
                {["en", "pl", "fr", "es", "hi"].map((code) => (
                  <option key={code} value={code}>
                    {code.toUpperCase()}
                  </option>
                ))}
              </select>
              {signedIn === false ? (
                <>
                  <Link href="/account" {...navLinkState(pathname.startsWith("/account"))}>
                    {t("nav.signIn")}
                  </Link>
                </>
              ) : null}
              {signedIn ? (
                <button type="button" className="nav-auth" onClick={() => void signOut()}>
                  {t("account.signOut")}
                </button>
              ) : null}
              <button
                type="button"
                className="nav-menu"
                aria-label={t("nav.menu")}
                aria-expanded={menuOpen}
                aria-controls="nav-site"
                onClick={() => setMenuOpen((v) => !v)}
              >
                ☰
              </button>
            </>
          )}
        </div>

        {variant !== "ops" ? (
          <div className="nav-links" role="navigation" aria-label={t("app.name")}>
            <Link href="/talk" {...navLinkState(pathname.startsWith("/talk"))}>
              {t("nav.talk")}
            </Link>
            <Link href="/server" {...navLinkState(pathname === "/server")}>Server</Link>
            <Link href="/devices" {...navLinkState(pathname.startsWith("/devices"))}>
              {t("nav.devices")}
            </Link>
            <Link href="/setup/flash" {...navLinkState(pathname.startsWith("/setup/flash"))}>
              {t("nav.flash")}
            </Link>
            <Link href="/account" {...navLinkState(pathname.startsWith("/account"))}>
              {t("nav.account")}
            </Link>
          </div>
        ) : null}
      </div>
    </nav>
  );
}
