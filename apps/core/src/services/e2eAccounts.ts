import { inArray, not } from "drizzle-orm";
import { DEVICE_MODELS } from "@yapbuddy/protocol";
import type { Db } from "../db/client.js";
import { accounts, firmwareReleases } from "../db/schema.js";
import type { AccountService } from "./accounts.js";

/**
 * Gateway / vitest leftovers to hide from admin and purge automatically.
 * Keep real local ops accounts (e.g. dev@localhost, dev@localhost).
 */
export function isE2eAccountEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const e = email.trim().toLowerCase();
  if (e.endsWith("@test.local")) return true;
  if (
    e.endsWith("@localhost") &&
    (e.includes("stick-e2e") ||
      e.includes("stick-ota-https") ||
      e.includes("ota-md-") ||
      e.includes("ota-owner-") ||
      e.includes("ota-other-") ||
      e.includes("appr-owner-") ||
      e.includes("appr-other-"))
  ) {
    return true;
  }
  return false;
}

/** Delete every account whose email matches {@link isE2eAccountEmail}. */
export async function purgeE2eAccounts(
  db: Db,
  accountSvc: AccountService,
): Promise<{ deleted: string[] }> {
  const rows = await db.select({ email: accounts.email }).from(accounts);
  const deleted: string[] = [];
  for (const email of rows.map((r) => r.email).filter(isE2eAccountEmail)) {
    if (await accountSvc.deleteByEmail(email)) deleted.push(email);
  }
  return { deleted };
}

/**
 * Drop firmware_releases for synthetic test models (db-*, e2e-*, sql-*, …).
 * Never touches catalog models (stick-s3 today).
 */
export async function purgeSyntheticFirmwareReleases(db: Db): Promise<number> {
  const known = Object.keys(DEVICE_MODELS);
  const before = await db
    .select({ id: firmwareReleases.id })
    .from(firmwareReleases)
    .where(not(inArray(firmwareReleases.deviceModel, known)));
  if (!before.length) return 0;
  await db.delete(firmwareReleases).where(not(inArray(firmwareReleases.deviceModel, known)));
  return before.length;
}
