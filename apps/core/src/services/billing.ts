import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { resolveHostedCapabilities, type Env } from "@yapbuddy/config";
import type { Db } from "../db/client.js";
import { accounts, clients, turnReservations, type DbAccount } from "../db/schema.js";
import { allowanceWindow } from "../hosted/plans.js";
import { hasAgeAttestation } from "./ageGate.js";
import { hasCloudAiConsent, hasLegalAcceptance } from "./hostedConsent.js";

export type HostedPlan = "trial" | "subscriber";

export type QuotaBlock =
  | "billing_required"
  | "quota_exhausted"
  | "quota_daily"
  | "device_limit"
  | "age_required"
  | "legal_required"
  | "cloud_ai_required"
  | "account_closed";

export type UsageSnapshot = {
  plan: HostedPlan;
  tier?: string;
  resetAt?: string;
  dayResetAt?: string;
  deletionAt?: string;
  periodUsed: number;
  periodLimit: number;
  periodRemaining: number;
  dayUsed: number;
  dayLimit: number;
  dayRemaining: number;
  bonusTurns: number;
  nearLimit: boolean;
  allowed: boolean;
  blockReason?: QuotaBlock;
};

export function utcDay(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

export function utcMonthStart(d = new Date()): string {
  return `${d.toISOString().slice(0, 7)}-01`;
}

export function asPlan(raw: string): HostedPlan {
  return raw === "subscriber" ? "subscriber" : "trial";
}

/** Pure quota decision — used by BillingService and unit tests. */
export function computeUsage(
  account: Pick<
    DbAccount,
    | "plan"
    | "entitlementActive"
    | "turnsUsedPeriod"
    | "turnsUsedDay"
    | "bonusTurns"
    | "ageAttestedAt"
  > & {
    billingTier?: string;
    paidUntil?: Date | null;
    allowanceLimit?: number | null;
    allowanceUntil?: Date | null;
    deleteAfter?: Date | null;
    closedAt?: Date | null;
    legalAcceptedAt?: Date | string | null;
    cloudAiConsentedAt?: Date | string | null;
  },
  env: Pick<
    Env,
    | "DEPLOY_MODE"
    | "NODE_ENV"
    | "APP_URL"
    | "ALLOW_HOSTED_DEV"
    | "YAPBUDDY_HOSTED_LICENSE"
    | "HOSTED_TRIAL_TURNS"
    | "HOSTED_SUB_TURNS_MONTH"
    | "HOSTED_DAILY_CAP"
    | "HOSTED_NEAR_LIMIT_RATIO"
  >,
): UsageSnapshot {
  // Self-host, or hosted without a valid SaaS license: unlimited BYOK (no sellable quotas).
  if (!resolveHostedCapabilities(env)) {
    return {
      plan: "subscriber",
      periodUsed: 0,
      periodLimit: Number.MAX_SAFE_INTEGER,
      periodRemaining: Number.MAX_SAFE_INTEGER,
      dayUsed: 0,
      dayLimit: Number.MAX_SAFE_INTEGER,
      dayRemaining: Number.MAX_SAFE_INTEGER,
      bonusTurns: 0,
      nearLimit: false,
      allowed: true,
    };
  }

  const plan = asPlan(account.plan);
  const plus = account.billingTier === "plus";
  const dayLimit = plus ? 120 : env.HOSTED_DAILY_CAP;
  const periodLimit =
    plan === "subscriber" ? account.allowanceLimit ?? (plus ? 650 : env.HOSTED_SUB_TURNS_MONTH) : env.HOSTED_TRIAL_TURNS;
  const periodRemaining = Math.max(0, periodLimit - account.turnsUsedPeriod);
  const dayRemaining = Math.max(0, dayLimit - account.turnsUsedDay);
  const bonus = account.bonusTurns;
  const poolLeft = periodRemaining + bonus;

  let blockReason: QuotaBlock | undefined;
  if (account.closedAt) {
    blockReason = "account_closed";
  } else if (!hasAgeAttestation(account)) {
    // ADR 0011: hosted talk needs 17+ attestation before any turns.
    blockReason = "age_required";
  } else if (!hasLegalAcceptance(account)) {
    blockReason = "legal_required";
  } else if (!hasCloudAiConsent(account)) {
    blockReason = "cloud_ai_required";
  } else if (!account.entitlementActive || (account.paidUntil && account.paidUntil.getTime() <= Date.now())) {
    // Hosted talk is subscription-only — no free trial turns (burns operator voice keys).
    blockReason = "billing_required";
  } else if (poolLeft <= 0) {
    blockReason = "quota_exhausted";
  } else if (dayRemaining <= 0 && bonus <= 0) {
    blockReason = "quota_daily";
  }

  const nearLimit =
    !blockReason &&
    periodLimit > 0 &&
    account.turnsUsedPeriod >= Math.ceil(periodLimit * env.HOSTED_NEAR_LIMIT_RATIO) &&
    bonus === 0;

  return {
    plan,
    tier: account.billingTier ?? "standard",
    resetAt: account.allowanceUntil?.toISOString(),
    dayResetAt: new Date((Math.floor(Date.now() / 86400000) + 1) * 86400000).toISOString(),
    deletionAt: account.deleteAfter?.toISOString(),
    periodUsed: account.turnsUsedPeriod,
    periodLimit,
    periodRemaining,
    dayUsed: account.turnsUsedDay,
    dayLimit,
    dayRemaining,
    bonusTurns: bonus,
    nearLimit,
    allowed: !blockReason,
    blockReason,
  };
}

type Target = { clientId: string; privacyEpoch?: number };
export type TurnReservation = {
  usage: UsageSnapshot;
  deviceIds: string[];
  finish: (delivered?: string[]) => Promise<UsageSnapshot>;
  release: () => Promise<void>;
};

export class BillingService {
  constructor(
    private db: Db,
    private env: Env,
  ) {}

  owner?: import("./selfhost.js").OwnerSettings;

  withDb(db: Db) { return new BillingService(db, this.env); }

  meteringEnabled(): boolean {
    return resolveHostedCapabilities(this.env);
  }

  async evaluate(account: DbAccount): Promise<UsageSnapshot> {
    if (!this.meteringEnabled()) return computeUsage(account, this.env);
    const refreshed = await this.refreshWindows(account);
    return computeUsage(refreshed, this.env);
  }

  async assertCanTalk(accountId: string, deviceId?: string): Promise<UsageSnapshot> {
    const account = await this.getAccount(accountId);
    if (!account) {
      if (this.owner) throw new Error("owner_missing");
      return computeUsage(
        {
          plan: "trial",
          entitlementActive: false,
          turnsUsedPeriod: 0,
          turnsUsedDay: 0,
          bonusTurns: 0,
          ageAttestedAt: null,
          legalAcceptedAt: null,
          cloudAiConsentedAt: null,
        },
        this.env,
      );
    }
    if (!this.meteringEnabled()) {
      const usage = await this.evaluate(account);
      if (this.owner && !await this.owner.admit(false)) return { ...usage, allowed: false, blockReason: "quota_exhausted" };
      return usage;
    }
    const fresh = await this.refreshWindows(account);
    const usage = computeUsage(fresh, this.env);
    if (!usage.allowed) return usage;
    const holds = await this.db.select({ ids: turnReservations.deviceIds }).from(turnReservations)
      .where(and(eq(turnReservations.accountId, accountId), gt(turnReservations.expiresAt, new Date())));
    const available = Math.min(usage.periodRemaining, usage.dayRemaining) + usage.bonusTurns;
    if (holds.length >= available) {
      return { ...usage, allowed: false, blockReason: usage.dayRemaining < usage.periodRemaining ? "quota_daily" : "quota_exhausted" };
    }
    if (!deviceId) return usage;
    const [device] = await this.db.select().from(clients).where(and(
      eq(clients.accountId, accountId), eq(clients.id, deviceId), eq(clients.status, "active")));
    const spent = device?.usagePeriod === fresh.periodStart ? device.monthlyUsed : 0;
    if (!device || (device.monthlyLimit !== null && spent + holds.filter(h => h.ids.includes(deviceId)).length >= device.monthlyLimit)) {
      return { ...usage, allowed: false, blockReason: "device_limit" };
    }
    return usage;
  }

  // Serialize admission, not playback. Concurrent servers see the same holds.
  // Orphaned holds expire after a crash and are removed on the next admission.
  async reserveTurn(accountId: string, targets: Target[]): Promise<TurnReservation> {
    const unique = [...new Map(targets.map(t => [t.clientId, t])).values()];
    const all = unique.map(t => t.clientId);
    const noop = async () => {};
    if (!this.meteringEnabled()) {
      const usage = await this.assertCanTalk(accountId);
      if (this.owner && usage.allowed && !await this.owner.admit(true)) {
        usage.allowed = false;
        usage.blockReason = "quota_exhausted";
      }
      return { usage, deviceIds: usage.allowed ? all : [], release: noop, finish: async () => usage };
    }
    const id = randomUUID();
    const { usage, deviceIds } = await this.db.transaction(async tx => {
      await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for("update");
      await tx.delete(turnReservations).where(and(eq(turnReservations.accountId, accountId),
        lte(turnReservations.expiresAt, new Date())));
      const meter = this.withDb(tx);
      const usage = await meter.assertCanTalk(accountId);
      const deviceIds: string[] = [];
      if (!usage.allowed) return { usage, deviceIds };
      const rows = await tx.select().from(clients).where(and(eq(clients.accountId, accountId),
        inArray(clients.id, all), eq(clients.status, "active"))).for("update");
      for (const row of rows) {
        const target = unique.find(t => t.clientId === row.id)!;
        if (target.privacyEpoch !== undefined && target.privacyEpoch !== row.privacyEpoch) continue;
        if (row.monthlyLimit !== null && !(await meter.assertCanTalk(accountId, row.id)).allowed) continue;
        deviceIds.push(row.id);
      }
      if (!deviceIds.length) return { usage: { ...usage, allowed: false, blockReason: "device_limit" as const }, deviceIds };
      await tx.insert(turnReservations).values({ id, accountId, deviceIds, expiresAt: new Date(Date.now() + 300_000) });
      return { usage, deviceIds };
    });
    let done = !usage.allowed;
    const release = async () => {
      if (!done) await this.db.delete(turnReservations).where(eq(turnReservations.id, id));
      done = true;
    };
    const finish = async (delivered = deviceIds) => {
      if (done) return usage;
      const result = await this.db.transaction(async tx => {
        await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for("update");
        const [hold] = await tx.delete(turnReservations).where(eq(turnReservations.id, id)).returning();
        const meter = this.withDb(tx);
        const current = await meter.assertCanTalk(accountId);
        if (!hold || !current.allowed) return current;
        const ids = deviceIds.filter(d => delivered.includes(d));
        if (!ids.length) return current;
        const active = await tx.select().from(clients).where(and(eq(clients.accountId, accountId),
          inArray(clients.id, ids), eq(clients.status, "active"))).for("update");
        const recipients = active.filter(row => {
          const target = unique.find(t => t.clientId === row.id)!;
          return target.privacyEpoch === undefined || target.privacyEpoch === row.privacyEpoch;
        });
        if (!recipients.length) return current;
        const charged = await meter.spendAccountTurn(accountId);
        const period = (await meter.getAccount(accountId))!.periodStart;
        const devices = await tx.update(clients).set({
          usagePeriod: period,
          monthlyUsed: sql`CASE WHEN ${clients.usagePeriod} = ${period} THEN ${clients.monthlyUsed} + 1 ELSE 1 END`,
        }).where(inArray(clients.id, recipients.map(r => r.id))).returning();
        if (devices.length === 1 && devices[0].monthlyLimit !== null && devices[0].monthlyUsed >= devices[0].monthlyLimit) {
          return { ...charged, allowed: false, blockReason: "device_limit" as const };
        }
        return charged;
      });
      done = true;
      return result;
    };
    return { usage, deviceIds, release, finish };
  }

  /** Immediate operations such as alert edits already run under the account lock. */
  async consumeTurn(accountId: string, deviceId?: string, privacyEpoch?: number): Promise<UsageSnapshot> {
    if (!this.meteringEnabled()) return this.assertCanTalk(accountId);
    if (deviceId) {
      const reservation = await this.reserveTurn(accountId, [{ clientId: deviceId, privacyEpoch }]);
      try { return await reservation.finish(); } finally { await reservation.release(); }
    }
    return this.db.transaction(async tx => {
      await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for("update");
      const meter = this.withDb(tx);
      const usage = await meter.assertCanTalk(accountId);
      if (!usage.allowed) return usage;
      return meter.spendAccountTurn(accountId);
    });
  }

  private async spendAccountTurn(accountId: string): Promise<UsageSnapshot> {
    const account = await this.getAccount(accountId);
    if (!account) throw new Error("account_missing");
    const fresh = await this.refreshWindows(account);
    const { periodLimit, dayLimit } = computeUsage(fresh, this.env);
    const inPeriod = sql`(${accounts.turnsUsedPeriod} < ${periodLimit} AND ${accounts.turnsUsedDay} < ${dayLimit})`;
    const [row] = await this.db
      .update(accounts)
      .set({
        turnsUsedPeriod: sql`CASE WHEN ${inPeriod} THEN ${accounts.turnsUsedPeriod} + 1 ELSE ${accounts.turnsUsedPeriod} END`,
        bonusTurns: sql`CASE WHEN ${inPeriod} THEN ${accounts.bonusTurns} ELSE ${accounts.bonusTurns} - 1 END`,
        turnsUsedDay: sql`${accounts.turnsUsedDay} + 1`,
      })
      .where(
        and(
          eq(accounts.id, accountId),
          sql`(${inPeriod} OR ${accounts.bonusTurns} > 0)`,
          sql`${accounts.closedAt} IS NULL`,
        ),
      )
      .returning();

    // No row: pool or daily cap already spent (e.g. a parallel turn took the last one).
    return computeUsage(row ?? fresh, this.env);
  }

  async addBonusTurns(accountId: string, amount: number): Promise<UsageSnapshot> {
    const current = await this.getAccount(accountId);
    if (!current) throw new Error("account_missing");
    await this.refreshWindows(current);
    const [row] = await this.db
      .update(accounts)
      .set({ bonusTurns: sql`GREATEST(0, ${accounts.bonusTurns} + ${Math.floor(amount)})` })
      .where(eq(accounts.id, accountId))
      .returning();
    if (!row) throw new Error("account_missing");
    return this.evaluate(row);
  }

  /** Manual grants never reset existing counters. */
  async activateSubscription(accountId: string, stripeCustomerId?: string): Promise<UsageSnapshot> {
    const patch: Partial<DbAccount> = { plan: "subscriber", entitlementActive: true };
    if (stripeCustomerId) patch.stripeCustomerId = stripeCustomerId;
    await this.db.update(accounts).set(patch).where(eq(accounts.id, accountId));
    const account = await this.getAccount(accountId);
    if (!account) throw new Error("account_missing");
    return this.evaluate(account);
  }

  async deactivateSubscription(accountId: string): Promise<void> {
    await this.db
      .update(accounts)
      .set({ entitlementActive: false })
      .where(eq(accounts.id, accountId));
  }

  private async getAccount(accountId: string) {
    const rows = await this.db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1);
    return rows[0] ?? null;
  }

  private async refreshWindows(account: DbAccount): Promise<DbAccount> {
    const today = utcDay();
    const { paidFrom, paidUntil, allowanceUntil } = account;
    const now = new Date();
    const reset = paidFrom && paidUntil && allowanceUntil && now >= allowanceUntil && now < paidUntil;
    if (!reset && account.usageDay === today) return account;
    const patch: Partial<DbAccount> = {};
    if (reset) {
      const window = allowanceWindow(paidFrom, paidUntil, now);
      Object.assign(patch, { turnsUsedPeriod: 0, bonusTurns: 0, allowanceLimit: null,
        periodStart: utcDay(window.start), allowanceUntil: window.end });
    }
    if (account.usageDay !== today) Object.assign(patch, { usageDay: today, turnsUsedDay: 0 });
    // Compare both windows so parallel requests cannot reset an already spent turn.
    const [row] = await this.db.update(accounts).set(patch).where(and(
      eq(accounts.id, account.id), eq(accounts.usageDay, account.usageDay),
      sql`${accounts.allowanceUntil} IS NOT DISTINCT FROM ${allowanceUntil?.toISOString() ?? null}::timestamptz`
    )).returning();
    if (row) return row;
    const latest = await this.getAccount(account.id);
    if (!latest) throw new Error("account_missing");
    return this.refreshWindows(latest);
  }
}

/** Sync pre-check used before full evaluate (e.g. session.hello smoke). */
export function canTalk(env: Env, account: DbAccount): boolean {
  return computeUsage(account, env).allowed;
}
