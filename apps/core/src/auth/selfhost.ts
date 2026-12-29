import { timingSafeEqual } from "node:crypto";
import type { Env } from "@yapbuddy/config";
import { count } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { accounts } from "../db/schema.js";

/** Desk bypass stays open; internet-facing self-host is owner-only. */
export function selfHostLocked(env: Pick<Env, "DEPLOY_MODE" | "ALLOW_DEV_LOGIN">): boolean {
  return env.DEPLOY_MODE === "selfhosted" && env.ALLOW_DEV_LOGIN !== "1";
}

export async function accountCount(db: Db): Promise<number> {
  const rows = await db.select({ n: count() }).from(accounts);
  return Number(rows[0]?.n ?? 0);
}

/** True when self-host is locked and nobody has created an owner yet. */
export async function bootstrapRequired(
  db: Db,
  env: Pick<Env, "DEPLOY_MODE" | "ALLOW_DEV_LOGIN">,
): Promise<boolean> {
  if (!selfHostLocked(env)) return false;
  return (await accountCount(db)) === 0;
}

export function bootstrapTokenOk(env: Pick<Env, "OWNER_BOOTSTRAP_TOKEN">, given: string): boolean {
  const want = env.OWNER_BOOTSTRAP_TOKEN?.trim() ?? "";
  const got = given.trim();
  if (!want || !got) return false;
  const a = Buffer.from(want);
  const b = Buffer.from(got);
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

/** Password rules for owner bootstrap / self-host sign-in. */
export function validateOwnerPassword(password: string): "ok" | "too_short" | "too_long" {
  if (password.length < 8) return "too_short";
  if (password.length > 128) return "too_long";
  return "ok";
}

export function validateOwnerEmail(email: string): string | null {
  const e = email.trim().toLowerCase();
  if (!e || e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return null;
  return e;
}
