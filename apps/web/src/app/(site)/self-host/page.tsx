"use client";

import Link from "next/link";
import { useI18n } from "@/lib/i18n";

export default function Setup() {
  const { t } = useI18n();

  return (
    <article className="product-shell">
      <h1>{t("selfHost.runningTitle")}</h1>
      <ol>
        <li>{t("selfHost.resumeSetup")} <code>./yapbuddy wizard</code></li>
        <li><Link href="/account">{t("selfHost.createOwner")}</Link> {t("selfHost.sealOwner")} <code>./yapbuddy seal</code></li>
        <li><Link href="/server">{t("selfHost.configureVoice")}</Link></li>
        <li><Link href="/talk">{t("selfHost.tryTalk")}</Link></li>
        <li>{t("selfHost.hardwareHttps")} <Link href="/setup/flash">{t("selfHost.flashStick")}</Link> · <Link href="/devices">{t("selfHost.pairStick")}</Link><br />{t("selfHost.flashFromTerminal")} <code>./yapbuddy flash</code></li>
      </ol>
      <p>{t("selfHost.recoverInstallation")} <code>./yapbuddy doctor</code></p>
    </article>
  );
}
