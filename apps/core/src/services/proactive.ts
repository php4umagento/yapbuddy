import type { Persona } from "@yapbuddy/protocol";
import { desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { accounts, buddies, memoryTurns, type DbBuddy } from "../db/schema.js";
import type { LiveSession, SessionHub } from "../gateway/sessions.js";
import { buildDailyBrief } from "../jobs/dailyBrief.js";
import { PROACTIVE_MIN_GAP_MS, isQuietHours, shouldSendProactive, utcDay } from "../jobs/proactive.js";
import { buddyToPersona, getBuddyForAccount } from "./persona.js";
import { pushSpeakToStick } from "./stickPush.js";
import type { MemoryService } from "./memory.js";
import type { VoicePipeline } from "../voice/pipeline.js";

export type ProactiveCandidate = {
  buddy: DbBuddy;
  persona: Persona;
  sentToday: number;
  lastUserAt: Date | null;
  lastProactiveAt: Date | null;
};

export class ProactiveService {
  constructor(
    private db: Db,
    private hub: SessionHub,
    private voice: VoicePipeline,
    private memory: MemoryService,
    private serperApiKey?: string,
    private billing?: import("./billing.js").BillingService,
  ) {}

  // Retain historical counters on the character rows, but enforce one UTC
  // allowance and one check-in interval across every character on the account.
  private async totals(db: Db, buddy: DbBuddy, now: Date) {
    const day = utcDay(now);
    const rows = this.billing?.meteringEnabled()
      ? await db.select({ proactiveSentDay: buddies.proactiveSentDay, proactiveSentCount: buddies.proactiveSentCount,
          proactiveLastAt: buddies.proactiveLastAt }).from(buddies).where(eq(buddies.accountId, buddy.accountId))
      : [buddy];
    let sentToday = 0;
    let lastProactiveAt: Date | null = null;
    for (const row of rows) {
      if (row.proactiveSentDay === day) sentToday += row.proactiveSentCount;
      if (row.proactiveLastAt && (!lastProactiveAt || row.proactiveLastAt > lastProactiveAt)) {
        lastProactiveAt = row.proactiveLastAt;
      }
    }
    return { sentToday, lastProactiveAt };
  }

  async sentTodayFor(buddy: DbBuddy, now = new Date()) {
    return (await this.totals(this.db, buddy, now)).sentToday;
  }

  async lastUserTurnAt(buddyId: string): Promise<Date | null> {
    const rows = await this.db
      .select({ createdAt: memoryTurns.createdAt, role: memoryTurns.role })
      .from(memoryTurns)
      .where(eq(memoryTurns.buddyId, buddyId))
      .orderBy(desc(memoryTurns.createdAt))
      .limit(40);
    const hit = rows.find((r) => r.role === "user");
    return hit?.createdAt ?? null;
  }

  async setPendingProactive(buddyId: string, pending: boolean): Promise<void> {
    await this.db.update(buddies).set({ pendingProactive: pending }).where(eq(buddies.id, buddyId));
  }

  /** Eligible by persona/caps/idle — Stick presence is separate. Active buddy only. */
  async listEligibleCandidates(now = new Date()): Promise<ProactiveCandidate[]> {
    const accountRows = await this.db.select({ id: accounts.id }).from(accounts);
    const out: ProactiveCandidate[] = [];
    for (const { id: accountId } of accountRows) {
      const buddy = await getBuddyForAccount(this.db, accountId);
      if (!buddy) continue;
      const persona = buddyToPersona(buddy);
      const { sentToday, lastProactiveAt } = await this.totals(this.db, buddy, now);
      const lastUserAt = await this.lastUserTurnAt(buddy.id);
      if (
        !shouldSendProactive({
          persona,
          sentToday,
          now,
          lastUserAt,
          lastProactiveAt,
        })
      ) {
        continue;
      }
      out.push({ buddy, persona, sentToday, lastUserAt, lastProactiveAt });
    }
    return out;
  }

  async listOnlineCandidates(now = new Date()): Promise<ProactiveCandidate[]> {
    const all = await this.listEligibleCandidates(now);
    return all.filter((c) => this.hub.sessionsForAccount(c.buddy.accountId).some((s) => s.kind === "stick"));
  }

  /** Claim one unbilled send just before playback, after successful synthesis. */
  async claimSend(candidate: DbBuddy, kind: "brief" | "followup", now = new Date()) {
    return this.db.transaction(async tx => {
      const accountId = candidate.accountId;
      await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).for("update");
      const buddy = await getBuddyForAccount(tx, accountId);
      if (!buddy || candidate.id !== buddy.id) return false;
      const { sentToday, lastProactiveAt } = await this.totals(tx, buddy, now);
      if (this.billing?.meteringEnabled()) {
        const usage = await this.billing.withDb(tx).assertCanTalk(accountId);
        if (!usage.allowed || isQuietHours(buddyToPersona(buddy), now) ||
            sentToday >= Math.min(buddy.proactivePerDay, usage.tier === "plus" ? 6 : 3)) return false;
        if (kind === "brief" && lastProactiveAt && +now - +lastProactiveAt < PROACTIVE_MIN_GAP_MS) return false;
      }
      const day = utcDay(now);
      await tx.update(buddies).set({
        proactiveSentDay: day, proactiveSentCount: buddy.proactiveSentDay === day ? buddy.proactiveSentCount + 1 : 1,
        proactiveLastAt: now, pendingProactive: false,
      }).where(eq(buddies.id, buddy.id));
      return true;
    });
  }

  /** Daily Stick brief (weather / news / check-in). Not billed. */
  async deliverCheckIn(candidate: ProactiveCandidate): Promise<string> {
    const sticks = this.hub
      .sessionsForAccount(candidate.buddy.accountId)
      .filter((s) => s.kind === "stick" && !s.turnInProgress);
    if (!sticks.length) return "";

    if (this.billing?.meteringEnabled()) {
      const usage = await this.billing.assertCanTalk(candidate.buddy.accountId);
      if (!usage.allowed || candidate.sentToday >= (usage.tier === "plus" ? 6 : 3)) return "";
    }
    if (this.billing?.owner && !await this.billing.owner.admit(true)) return "";
    const brief = await buildDailyBrief({
      persona: candidate.persona,
      memoryBrief: candidate.buddy.memoryBrief ?? "",
      serperApiKey: this.serperApiKey,
    });
    const text = brief.text;

    const audio = await this.voice.speakLine(candidate.persona, text);
    const eligible: LiveSession[] = [];
    for (const live of sticks) {
      if (live.turnInProgress || live.ws.readyState !== live.ws.OPEN) continue;
      if (live.ensureCurrent && !await live.ensureCurrent()) continue;
      if (this.billing?.meteringEnabled() && !(await this.billing.assertCanTalk(live.accountId, live.clientId)).allowed) continue;
      eligible.push(live);
    }
    if (!eligible.length || !await this.claimSend(candidate.buddy, "brief")) return "";
    let delivered = 0;
    for (const live of eligible) {
      if (live.turnInProgress) continue;
      const { durationMs } = await pushSpeakToStick({
        hub: this.hub, voice: this.voice, live, persona: candidate.persona, text, audio,
      });
      if (durationMs) delivered++;
    }
    if (!delivered) return "";
    await this.memory.appendTurn(candidate.buddy.accountId, candidate.buddy.id, "assistant", text);

    console.log(
      JSON.stringify({
        msg: "proactive_brief",
        kind: brief.kind,
        accountId: candidate.buddy.accountId,
        buddyId: candidate.buddy.id,
        sticks: delivered,
      }),
    );
    return text;
  }

  /**
   * Stick just welcomed — if a tick queued a brief while offline, speak it now
   * (fresh weather/news). Quiet hours keep the flag for a later wake.
   */
  async flushPendingOnWelcome(accountId: string, _live: LiveSession): Promise<string> {
    const buddy = await getBuddyForAccount(this.db, accountId);
    if (!buddy?.pendingProactive) return "";

    const persona = buddyToPersona(buddy);
    if (isQuietHours(persona)) return "";

    const now = new Date();
    const { sentToday, lastProactiveAt } = await this.totals(this.db, buddy, now);
    const lastUserAt = await this.lastUserTurnAt(buddy.id);
    if (
      !shouldSendProactive({
        persona,
        sentToday,
        now,
        lastUserAt,
        lastProactiveAt,
        online: true,
      })
    ) {
      await this.setPendingProactive(buddy.id, false);
      return "";
    }

    return this.deliverCheckIn({
      buddy,
      persona,
      sentToday,
      lastUserAt,
      lastProactiveAt,
    });
  }

  async runTick(): Promise<number> {
    const candidates = await this.listEligibleCandidates();
    let sent = 0;
    let queued = 0;
    for (const c of candidates) {
      try {
        const stickOnline = this.hub
          .sessionsForAccount(c.buddy.accountId)
          .some((s) => s.kind === "stick");
        if (!stickOnline) {
          if (!c.buddy.pendingProactive) {
            await this.setPendingProactive(c.buddy.id, true);
            queued += 1;
            console.log(
              JSON.stringify({
                msg: "proactive_queued",
                accountId: c.buddy.accountId,
                buddyId: c.buddy.id,
              }),
            );
          }
          continue;
        }
        const text = await this.deliverCheckIn(c);
        if (text) sent += 1;
      } catch (err) {
        console.warn(
          JSON.stringify({
            msg: "proactive_deliver_failed",
            buddyId: c.buddy.id,
            error: String(err),
          }),
        );
      }
    }
    if (queued) {
      console.log(JSON.stringify({ msg: "proactive_tick", sent, queued }));
    }
    return sent;
  }
}
