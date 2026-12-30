"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

export default function PublicHome() {
  const { t } = useI18n();
  const [error, setError] = useState(false);
  useEffect(() => {
    void api<{ready: boolean; paused: boolean}>("/api/owner/server")
      .then(s => location.replace(s.ready && !s.paused ? "/talk" : "/server"))
      .catch(e => /^401 /.test(String(e.message)) ? location.replace("/account") : setError(true));
  }, []);
  return error ? (
    <div>
      <p role="status">{t("selfHost.cannotReachServer")} <code>./yapbuddy doctor</code></p>
      <Link href="/self-host">{t("selfHost.runningTitle")}</Link>
    </div>
  ) : <p role="status">Opening YapBuddy…</p>;
}
