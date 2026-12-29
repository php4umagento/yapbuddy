import type { UiLocale } from "@yapbuddy/protocol";
import type { Db } from "../db/client.js";
import type { DbWaitlistSignup } from "../db/schema.js";

export const WAITLIST_INTERESTS = ["selfhost", "hosted", "stick"] as const;
export type WaitlistInterest = (typeof WAITLIST_INTERESTS)[number];

export const WAITLIST_SOURCES = [
  "friend",
  "twitter",
  "reddit",
  "youtube",
  "tiktok",
  "search",
  "other",
  "unknown",
] as const;
export type WaitlistSource = (typeof WAITLIST_SOURCES)[number];

export type WaitlistInput = {
  email: string;
  interests: string[];
  source: string;
  sourceOther?: string;
  locale?: string;
  consented: boolean;
  ageAttested: boolean;
};

/** Public self-host tree: hosted waitlist is not shipped. */
export function normalizeWaitlistInput(_raw: WaitlistInput):
  | {
      ok: true;
      email: string;
      interests: WaitlistInterest[];
      source: WaitlistSource;
      sourceOther: string;
      locale: UiLocale;
      ageAttested: true;
    }
  | { ok: false; error: string } {
  return { ok: false, error: "waitlist_disabled" };
}

export function interestsFromDb(_raw: string): string[] {
  return [];
}

export async function upsertWaitlist(
  _db: Db,
  _input: {
    email: string;
    interests: WaitlistInterest[];
    source: WaitlistSource;
    sourceOther: string;
    locale: UiLocale;
    ageAttested: boolean;
  },
): Promise<{ row: DbWaitlistSignup; created: boolean }> {
  throw new Error("waitlist_disabled");
}

export async function unsubscribeWaitlist(_db: Db, _token: string): Promise<DbWaitlistSignup | null> {
  return null;
}

export async function resubscribeWaitlist(_db: Db, _token: string): Promise<DbWaitlistSignup | null> {
  return null;
}

export async function ensureWaitlistToken(_db: Db, row: DbWaitlistSignup): Promise<DbWaitlistSignup> {
  return row;
}

export async function listWaitlist(_db: Db, _limit = 500): Promise<DbWaitlistSignup[]> {
  return [];
}

export function waitlistRateOk(_ip: string, _max = 8, _windowMs = 60 * 60 * 1000): boolean {
  return false;
}
