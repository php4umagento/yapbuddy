"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";

export default function PublicHome() {
  const [error, setError] = useState(false);
  useEffect(() => {
    void api<{ready: boolean; paused: boolean}>("/api/owner/server")
      .then(s => location.replace(s.ready && !s.paused ? "/talk" : "/server"))
      .catch(e => /^401 /.test(String(e.message)) ? location.replace("/account") : setError(true));
  }, []);
  return <p role="status">{error ? "Cannot reach Core. Run ./yapbuddy doctor and reload." : "Opening YapBuddy…"}</p>;
}
