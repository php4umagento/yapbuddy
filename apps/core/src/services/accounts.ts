import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import {
  accounts,
  approvals,
  buddies,
  clients,
  deviceIntents,
  deviceSetupProgress,
  ledgerEntries,
  memoryTurns,
  pairingChallenges,
  vaultSecrets,
} from "../db/schema.js";
import { account as authAccount, session as authSession, user as authUser } from "../db/auth-schema.js";
import { id } from "../util/id.js";
import { characterFields, defaultCharacterId, getCharacter } from "./characters.js";
import { ClientRegistry } from "./clients.js";

export const AGE_ATTESTATION_VERSION = "all-users-17-v1";

export class AccountService {
  constructor(
    private db: Db,
    private clients: ClientRegistry,
    private adminEmails: Set<string> = new Set(),
    private defaultCharacterCatalogId = "cat_en_male",
  ) {}

  private roleFor(email: string): string {
    return this.adminEmails.has(email.toLowerCase()) ? "admin" : "user";
  }

  async ensureAccount(email: string) {
    const normalized = email.trim().toLowerCase();
    const existing = await this.db
      .select()
      .from(accounts)
      .where(eq(accounts.email, normalized))
      .limit(1);
    if (existing[0]) {
      const want = this.roleFor(normalized);
      if (existing[0].role !== want && want === "admin") {
        await this.db.update(accounts).set({ role: want }).where(eq(accounts.id, existing[0].id));
        existing[0] = { ...existing[0], role: want };
      }
      let buddy = existing[0].activeBuddyId
        ? (
            await this.db
              .select()
              .from(buddies)
              .where(eq(buddies.id, existing[0].activeBuddyId))
              .limit(1)
          )[0]
        : undefined;
      if (!buddy) {
        buddy = (
          await this.db
            .select()
            .from(buddies)
            .where(eq(buddies.accountId, existing[0].id))
            .limit(1)
        )[0];
        if (buddy && !existing[0].activeBuddyId) {
          await this.db
            .update(accounts)
            .set({ activeBuddyId: buddy.id })
            .where(eq(accounts.id, existing[0].id));
          existing[0] = { ...existing[0], activeBuddyId: buddy.id };
        }
      }
      return { account: existing[0], buddy: buddy! };
    }
    const accountId = id("acc");
    const buddyId = id("buddy");
    const character = getCharacter(defaultCharacterId(this.defaultCharacterCatalogId));
    const today = new Date().toISOString().slice(0, 10);
    await this.db.insert(accounts).values({
      id: accountId,
      email: normalized,
      role: this.roleFor(normalized),
      plan: "trial",
      periodStart: today,
      usageDay: today,
      activeBuddyId: buddyId,
    });
    await this.db.insert(buddies).values({
      id: buddyId,
      accountId,
      ...characterFields(character),
      proactivePerDay: 2,
    });
    await this.clients.ensureWebClient(accountId, "Browser");
    const account = (await this.db.select().from(accounts).where(eq(accounts.id, accountId)))[0]!;
    const buddy = (await this.db.select().from(buddies).where(eq(buddies.id, buddyId)))[0]!;
    return { account, buddy };
  }

  async getById(accountId: string) {
    const rows = await this.db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1);
    return rows[0] ?? null;
  }

  /** ADR 0011 — record 17+ attestation (idempotent). */
  async attestAge(accountId: string): Promise<Date> {
    const now = new Date();
    const rows = await this.db
      .update(accounts)
      .set({ ageAttestedAt: now, ageAttestationVersion: AGE_ATTESTATION_VERSION })
      .where(eq(accounts.id, accountId))
      .returning({ ageAttestedAt: accounts.ageAttestedAt });
    return rows[0]?.ageAttestedAt ?? now;
  }

  async acceptLegal(accountId: string): Promise<Date> {
    const now = new Date();
    const rows = await this.db
      .update(accounts)
      .set({ legalAcceptedAt: now })
      .where(eq(accounts.id, accountId))
      .returning({ legalAcceptedAt: accounts.legalAcceptedAt });
    return rows[0]?.legalAcceptedAt ?? now;
  }

  async consentCloudAi(accountId: string): Promise<Date> {
    const now = new Date();
    const rows = await this.db
      .update(accounts)
      .set({ cloudAiConsentedAt: now })
      .where(eq(accounts.id, accountId))
      .returning({ cloudAiConsentedAt: accounts.cloudAiConsentedAt });
    return rows[0]?.cloudAiConsentedAt ?? now;
  }

  /** Hosted basic telemetry opt-in / withdraw (docs/TELEMETRY.md). */
  async setTelemetryConsent(accountId: string, consented: boolean): Promise<Date | null> {
    const at = consented ? new Date() : null;
    const rows = await this.db
      .update(accounts)
      .set({ telemetryConsentedAt: at })
      .where(eq(accounts.id, accountId))
      .returning({ telemetryConsentedAt: accounts.telemetryConsentedAt });
    return rows[0]?.telemetryConsentedAt ?? null;
  }

  async getByStripeCustomerId(customerId: string) {
    const rows = await this.db
      .select()
      .from(accounts)
      .where(eq(accounts.stripeCustomerId, customerId))
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * Soft-close for fraud / ops. Talk + Checkout blocked; entitlement cleared.
   * Idempotent — keeps the first closedReason if already closed.
   */
  async closeForFraud(accountId: string, reason: string): Promise<void> {
    const existing = await this.getById(accountId);
    if (!existing) return;
    if (existing.closedAt) {
      await this.db
        .update(accounts)
        .set({ entitlementActive: false })
        .where(eq(accounts.id, accountId));
      return;
    }
    await this.db
      .update(accounts)
      .set({
        closedAt: new Date(),
        closedReason: reason.slice(0, 500),
        entitlementActive: false,
      })
      .where(eq(accounts.id, accountId));
  }

  /** Hard-delete account and related rows. Returns accountId if removed. */
  async deleteByEmail(email: string, db: Db = this.db): Promise<string | null> {
    const rows = await db.select().from(accounts).where(eq(accounts.email, email)).limit(1);
    const account = rows[0];
    if (!account) return null;
    const accountId = account.id;
    await db.delete(memoryTurns).where(eq(memoryTurns.accountId, accountId));
    await db.delete(ledgerEntries).where(eq(ledgerEntries.accountId, accountId));
    await db.delete(approvals).where(eq(approvals.accountId, accountId));
    await db.delete(vaultSecrets).where(eq(vaultSecrets.accountId, accountId));
    await db.delete(pairingChallenges).where(eq(pairingChallenges.accountId, accountId));
    await db.delete(deviceSetupProgress).where(eq(deviceSetupProgress.accountId, accountId));
    await db.delete(deviceIntents).where(eq(deviceIntents.accountId, accountId));
    await db.delete(clients).where(eq(clients.accountId, accountId));
    await db.delete(buddies).where(eq(buddies.accountId, accountId));
    await db.delete(accounts).where(eq(accounts.id, accountId));
    const authUsers = await db.select().from(authUser).where(eq(authUser.email, email)).limit(1);
    const auth = authUsers[0];
    if (auth) {
      await db.delete(authSession).where(eq(authSession.userId, auth.id));
      await db.delete(authAccount).where(eq(authAccount.userId, auth.id));
      await db.delete(authUser).where(eq(authUser.id, auth.id));
    }
    return accountId;
  }
}
