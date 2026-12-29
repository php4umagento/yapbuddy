import { createPublicKey, verify } from "node:crypto";
import type { Env } from "./index.js";

/**
 * Ed25519 SPKI (DER, base64) — private key never ships in the public tree.
 * Mint licenses with: `pnpm exec tsx scripts/mint-hosted-license.ts`
 */
export const YAPBUDDY_HOSTED_LICENSE_PUBKEY_B64 =
  "MCowBQYDK2VwAyEAw7Lvb7StDmdyuOgJSnAyR48OCuUin9YMn5xAfYUbZhk=";

export type HostedLicensePayload = {
  aud: string;
  exp: number;
  /** Optional deploy hostname bind (e.g. app.yapbuddy.com). */
  host?: string;
};

export function parseHostedLicense(license: string): HostedLicensePayload | null {
  const [payloadB64, sigB64] = license.trim().split(".");
  if (!payloadB64 || !sigB64) return null;
  try {
    const payloadBuf = Buffer.from(payloadB64, "base64url");
    const sigBuf = Buffer.from(sigB64, "base64url");
    const key = createPublicKey({
      key: Buffer.from(YAPBUDDY_HOSTED_LICENSE_PUBKEY_B64, "base64"),
      format: "der",
      type: "spki",
    });
    if (!verify(null, payloadBuf, key, sigBuf)) return null;
    const payload = JSON.parse(payloadBuf.toString("utf8")) as HostedLicensePayload;
    if (payload.aud !== "yapbuddy-hosted") return null;
    if (typeof payload.exp !== "number" || payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/** True when Stripe SaaS / hosted turn selling may run. */
export function resolveHostedCapabilities(
  env: Pick<Env, "DEPLOY_MODE" | "NODE_ENV" | "ALLOW_HOSTED_DEV" | "YAPBUDDY_HOSTED_LICENSE" | "APP_URL">,
): boolean {
  if (env.DEPLOY_MODE !== "hosted") return false;
  if (env.ALLOW_HOSTED_DEV === "1" && env.NODE_ENV === "development") return true;
  if (!env.YAPBUDDY_HOSTED_LICENSE) return false;
  const payload = parseHostedLicense(env.YAPBUDDY_HOSTED_LICENSE);
  if (!payload) return false;
  if (payload.host) {
    try {
      const appHost = new URL(env.APP_URL).hostname;
      if (appHost !== payload.host && !appHost.endsWith(`.${payload.host}`)) return false;
    } catch {
      return false;
    }
  }
  return true;
}
