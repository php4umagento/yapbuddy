"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Setup folded into Account — keep URL for old bookmarks. */
export default function SetupRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/account");
  }, [router]);
  return (
    <p className="muted" style={{ padding: "1rem 0" }}>
      Redirecting…
    </p>
  );
}
