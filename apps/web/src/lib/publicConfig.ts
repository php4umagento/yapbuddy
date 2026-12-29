"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { api } from "@/lib/api";

export type PricePlan = { key: string; amounts: Record<string, number> };
/** What the server knew when it rendered the page, so crawlers see the real launch state. */
export type PublicConfig = { waitlist: boolean | null; plans: PricePlan[] };
export const PublicConfigContext = createContext<PublicConfig>({ waitlist: null, plans: [] });

let pending: Promise<boolean> | null = null;

/** Waitlist pre-launch mode comes from Core (`WAITLIST_MODE`). Unknown/failed = waitlist, the safe default. */
function load(): Promise<boolean> {
  pending ??= api<{ waitlistMode?: boolean }>("/api/config/public")
    .then((c) => c.waitlistMode !== false)
    .catch(() => {
      pending = null;
      return true;
    });
  return pending;
}

/** true = waitlist, false = open sales, null = not known yet (render nothing mode-specific). */
export function useWaitlistMode(): boolean | null {
  const [on, setOn] = useState<boolean | null>(useContext(PublicConfigContext).waitlist);
  useEffect(() => {
    let live = true;
    void load().then((v) => live && setOn(v));
    return () => {
      live = false;
    };
  }, []);
  return on;
}
