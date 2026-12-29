import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { normalizeDeviceModel } from "@yapbuddy/protocol";
import type { Db } from "../db/client.js";
import { accounts, clients, pairingChallenges, type DbClient } from "../db/schema.js";
import { deviceToken, id, sha256Hex } from "../util/id.js";

const CLAIM_WINDOW_MS = 10 * 60 * 1000;
const MAX_CLAIMS_PER_WINDOW = 5;

/** Self-host: one active Stick per account (SaaS may allow more later). */
export class StickLimitError extends Error {
  readonly code = "stick_limit" as const;
  constructor(message = "selfhost_single_stick") {
    super(message);
    this.name = "StickLimitError";
  }
}

export class ClientRegistry {
  constructor(
    private db: Db,
    private opts: { maxActiveSticks?: number; hosted?: boolean } = {},
  ) {}

  async list(accountId: string): Promise<DbClient[]> {
    return this.db.select().from(clients).where(eq(clients.accountId, accountId));
  }

  async get(accountId: string, clientId: string): Promise<DbClient | null> {
    const rows = await this.db
      .select()
      .from(clients)
      .where(and(eq(clients.id, clientId), eq(clients.accountId, accountId)))
      .limit(1);
    return rows[0] ?? null;
  }

  async rename(accountId: string, clientId: string, name: string): Promise<void> {
    await this.db
      .update(clients)
      .set({ name })
      .where(and(eq(clients.id, clientId), eq(clients.accountId, accountId)));
  }

  /**
   * Stick speaker loudness 0–100. false = no such Stick on this account.
   * Clamped; web clients are refused by the HTTP layer.
   */
  async setSpeakerVolume(
    accountId: string,
    clientId: string,
    volume: number,
  ): Promise<boolean> {
    const v = Math.max(0, Math.min(100, Math.round(volume)));
    const rows = await this.db
      .update(clients)
      .set({ speakerVolume: v })
      .where(
        and(
          eq(clients.id, clientId),
          eq(clients.accountId, accountId),
          eq(clients.kind, "stick"),
        ),
      )
      .returning({ id: clients.id });
    return rows.length > 0;
  }

  async countActiveSticks(accountId: string): Promise<number> {
    const rows = await this.db
      .select({ id: clients.id })
      .from(clients)
      .where(
        and(
          eq(clients.accountId, accountId),
          eq(clients.kind, "stick"),
          eq(clients.status, "active"),
        ),
      );
    return rows.length;
  }

  /** Soft-revoke every Stick on the account (fraud close / ops). */
  async revokeAllSticks(accountId: string): Promise<number> {
    const rows = await this.db
      .select()
      .from(clients)
      .where(
        and(
          eq(clients.accountId, accountId),
          eq(clients.kind, "stick"),
          inArray(clients.status, ["active", "inactive"]),
        ),
      );
    for (const row of rows) {
      await this.revoke(accountId, row.id);
    }
    return rows.length;
  }

  /** Soft-revoke + free the (account, name) unique slot so a reflash can re-pair. */
  async revoke(accountId: string, clientId: string): Promise<void> {
    const rows = await this.db
      .select()
      .from(clients)
      .where(and(eq(clients.id, clientId), eq(clients.accountId, accountId)))
      .limit(1);
    const row = rows[0];
    if (!row) return;
    await this.db
      .update(clients)
      .set({
        status: "revoked",
        deviceTokenHash: null,
        // unique (accountId, name) — rename so a new "Stick" can insert / revive.
        name: `${row.name}-revoked-${row.id.slice(-6)}`,
      })
      .where(eq(clients.id, clientId));
  }

  /** Hard-remove from Devices list (after revoke or instead of). */
  async remove(accountId: string, clientId: string): Promise<void> {
    await this.db
      .delete(clients)
      .where(and(eq(clients.id, clientId), eq(clients.accountId, accountId)));
  }

  /**
   * Web typed Stick code. Several accounts may claim the same code; the Stick then refuses
   * to pair (see consumePairCode), so a squatter can block one code but never win it.
   * Returns false if the account has reached its recent claim limit.
   */
  async claimStickCode(accountId: string, code: string, offerId: string): Promise<boolean> {
    // One transaction per account (advisory lock) so parallel requests can't overrun the limit.
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${accountId}))`);
      const recent = await tx
        .select({ offerId: pairingChallenges.offerId, consumedAt: pairingChallenges.consumedAt })
        .from(pairingChallenges)
        .where(
          and(
            eq(pairingChallenges.accountId, accountId),
            gt(pairingChallenges.createdAt, new Date(Date.now() - CLAIM_WINDOW_MS)),
          ),
        );
      if (recent.some(claim => claim.offerId === offerId && !claim.consumedAt)) return true;
      if (recent.length >= MAX_CLAIMS_PER_WINDOW) return false;
      await tx.insert(pairingChallenges).values({
        id: id("pair"),
        accountId,
        code,
        offerId,
        expiresAt: new Date(Date.now() + CLAIM_WINDOW_MS),
      });
      return true;
    });
  }

  /**
   * Stick pressed pair with the code it shows. One live claim = that account.
   * Claims from two accounts = conflict: all are burned and the Stick shows a new code.
   * Consumed in one UPDATE … RETURNING, so a claim can be used only once.
   */
  async consumePairCode(
    code: string,
    offerId: string,
  ): Promise<{ accountId: string; challengeId: string } | "conflict" | null> {
    const rows = await this.db
      .update(pairingChallenges)
      .set({ consumedAt: new Date() })
      .where(
        and(
          eq(pairingChallenges.code, code),
          eq(pairingChallenges.offerId, offerId),
          isNull(pairingChallenges.consumedAt),
          gt(pairingChallenges.expiresAt, new Date()),
        ),
      )
      .returning({ id: pairingChallenges.id, accountId: pairingChallenges.accountId });
    if (!rows.length) return null;
    if (new Set(rows.map((r) => r.accountId)).size > 1) return "conflict";
    return { accountId: rows[0]!.accountId, challengeId: rows[0]!.id };
  }

  async completeStickPair(
    accountId: string,
    opts: { hardwareId?: string; name?: string; deviceModel?: string } = {},
  ): Promise<{ clientId: string; token: string }> {
    return this.db.transaction(async tx => {
      const [account] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
      if (!account || account.closedAt) throw new Error("account_unavailable");
      const max = this.opts.hosted ? account.billingTier === "plus" ? 3 : 1 : this.opts.maxActiveSticks;
      return new ClientRegistry(tx, { maxActiveSticks: max, hosted: this.opts.hosted }).pairLocked(accountId, opts);
    });
  }

  private async pairLocked(accountId: string, opts: { hardwareId?: string; name?: string; deviceModel?: string }) {
    const max = this.opts.maxActiveSticks;
    const checkLimit = async () => {
      if (max != null && await this.countActiveSticks(accountId) >= max) {
        throw new StickLimitError(this.opts.hosted ? `stick_limit_${max}` : "selfhost_single_stick");
      }
    };
    const token = deviceToken();
    const hash = sha256Hex(token);
    const hw = opts.hardwareId?.trim() || undefined;
    const name = opts.name?.trim() || (hw ? `Stick ${hw}` : "Stick");
    const deviceModel = opts.deviceModel?.trim()
      ? normalizeDeviceModel(opts.deviceModel)
      : undefined;

    // Same physical Stick (by hardware id) — revive or rotate token.
    if (hw) {
      const byHw = await this.db
        .select()
        .from(clients)
        .where(
          and(
            eq(clients.accountId, accountId),
            eq(clients.kind, "stick"),
            eq(clients.hardwareId, hw),
          ),
        )
        .orderBy(desc(clients.createdAt))
        .limit(1);
      if (byHw[0]) {
        if (byHw[0].status === "active") throw new StickLimitError("revoke_existing_stick_first");
        await checkLimit();
        await this.db
          .update(clients)
          .set({
            status: "active",
            inactiveSince: null,
            deviceTokenHash: hash,
            name,
            hardwareId: hw,
            ...(deviceModel ? { deviceModel } : {}),
          })
          .where(eq(clients.id, byHw[0].id));
        return { clientId: byHw[0].id, token };
      }
    }

    await checkLimit();

    // Revive latest revoked stick (legacy rows without hardwareId).
    const revoked = await this.db
      .select()
      .from(clients)
      .where(
        and(eq(clients.accountId, accountId), eq(clients.kind, "stick"), eq(clients.status, "revoked")),
      )
      .orderBy(desc(clients.createdAt))
      .limit(1);
    if (revoked[0]) {
      await this.db
        .update(clients)
        .set({
          status: "active",
          deviceTokenHash: hash,
          name,
          ...(hw ? { hardwareId: hw } : {}),
          ...(deviceModel ? { deviceModel } : {}),
        })
        .where(eq(clients.id, revoked[0].id));
      return { clientId: revoked[0].id, token };
    }

    const clientId = id("client");
    await this.db.insert(clients).values({
      id: clientId,
      accountId,
      kind: "stick",
      name,
      status: "active",
      deviceTokenHash: hash,
      hardwareId: hw,
      ...(deviceModel ? { deviceModel } : {}),
    });
    return { clientId, token };
  }

  async findByDeviceToken(token: string): Promise<DbClient | null> {
    const hash = sha256Hex(token);
    const rows = await this.db
      .select()
      .from(clients)
      .where(and(eq(clients.deviceTokenHash, hash), eq(clients.status, "active")))
      .limit(1);
    return rows[0] ?? null;
  }

  async touchHeartbeat(
    clientId: string,
    data: {
      batteryPct?: number;
      rssi?: number;
      firmwareVersion?: string;
      hardwareId?: string;
      /** Only stored when the Stick reports it; legacy rows stay null (= stick-s3). */
      deviceModel?: string;
    },
  ): Promise<boolean> {
    const hw = data.hardwareId?.trim();
    const hwOk = Boolean(hw && !/^0+$/i.test(hw));
    const [heartbeat] = await this.db
      .update(clients)
      .set({
        lastSeenAt: new Date(),
        lastBatteryPct: data.batteryPct,
        lastRssi: data.rssi,
        firmwareVersion: data.firmwareVersion,
        ...(data.deviceModel ? { deviceModel: normalizeDeviceModel(data.deviceModel) } : {}),
        ...(hwOk
          ? {
              hardwareId: hw,
              // Fix placeholder names from early all-zero MAC reads.
              name: `Stick ${hw}`,
            }
          : {}),
      })
      .where(eq(clients.id, clientId))
      .returning({ pendingOta: clients.pendingOta });
    return Boolean(heartbeat?.pendingOta);
  }

  /** Heartbeat omitted batteryPct (no pack / unknown). Clear a stale 0% so OTA is not deferred. */
  async clearBatteryPct(clientId: string): Promise<void> {
    await this.db.update(clients).set({ lastBatteryPct: null }).where(eq(clients.id, clientId));
  }

  /**
   * false = no such client on this account (nothing changed).
   * When `pending` is true, `version` is stored for upgrade/downgrade redelivery.
   * When clearing, version is wiped.
   */
  async setPendingOta(
    accountId: string,
    clientId: string,
    pending: boolean,
    version?: string | null,
  ): Promise<boolean> {
    const rows = await this.db
      .update(clients)
      .set({
        pendingOta: pending,
        pendingOtaVersion: pending ? (version ?? null) : null,
      })
      .where(and(eq(clients.id, clientId), eq(clients.accountId, accountId)))
      .returning({ id: clients.id });
    return rows.length > 0;
  }

  async setOtaSuccessPending(
    accountId: string,
    clientId: string,
    pending: boolean,
  ): Promise<boolean> {
    const rows = await this.db
      .update(clients)
      .set({ otaSuccessPending: pending })
      .where(and(eq(clients.id, clientId), eq(clients.accountId, accountId)))
      .returning({ id: clients.id });
    return rows.length > 0;
  }

  /** Mark OTA applied: clear queue badge, remember to speak success on next welcome. */
  async markOtaApplied(
    accountId: string,
    clientId: string,
    version?: string,
  ): Promise<void> {
    await this.db
      .update(clients)
      .set({
        pendingOta: false,
        pendingOtaVersion: null,
        otaSuccessPending: true,
        ...(version ? { firmwareVersion: version } : {}),
        lastSeenAt: new Date(),
      })
      .where(and(eq(clients.id, clientId), eq(clients.accountId, accountId)));
  }

  async ensureWebClient(accountId: string, name: string): Promise<DbClient> {
    const existing = await this.db
      .select()
      .from(clients)
      .where(and(eq(clients.accountId, accountId), eq(clients.kind, "web")))
      .limit(1);
    if (existing[0]) return existing[0];
    const clientId = id("client");
    await this.db.insert(clients).values({
      id: clientId,
      accountId,
      kind: "web",
      name,
      status: "active",
    });
    const rows = await this.db.select().from(clients).where(eq(clients.id, clientId)).limit(1);
    return rows[0]!;
  }
}
