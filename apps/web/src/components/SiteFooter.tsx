"use client";

import Link from "next/link";
import { useI18n } from "@/lib/i18n";

export function SiteFooter() {
  const { t } = useI18n();

  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <span className="muted">{t("app.name")}</span>
        <span className="site-footer-links">
          <Link href="/self-host">{t("nav.selfHost")}</Link>
          <Link href="/terms">{t("nav.terms")}</Link>
          <Link href="/privacy">{t("nav.privacy")}</Link>
        </span>
      </div>
    </footer>
  );
}
