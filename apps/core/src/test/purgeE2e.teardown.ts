/**
 * After the full Core suite, drop leftover harness accounts / synthetic firmware rows
 * so a timed-out afterAll cannot leave junk in the shared local Postgres.
 */
import { createDb } from "../db/client.js";
import { AccountService } from "../services/accounts.js";
import { ClientRegistry } from "../services/clients.js";
import { purgeE2eAccounts, purgeSyntheticFirmwareReleases } from "../services/e2eAccounts.js";
import { integrationDbUrl } from "./harness.js";

export default async function purgeE2eTeardown() {
  const url = integrationDbUrl();
  if (!url) return;
  const { db, sql } = createDb(url);
  try {
    const accounts = new AccountService(db, new ClientRegistry(db));
    const { deleted } = await purgeE2eAccounts(db, accounts);
    const fwDropped = await purgeSyntheticFirmwareReleases(db);
    if (deleted.length || fwDropped) {
      console.log(
        JSON.stringify({ msg: "vitest_purged_e2e_leftovers", accounts: deleted.length, firmwareRows: fwDropped }),
      );
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}
