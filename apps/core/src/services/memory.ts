import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { buddies, memoryTurns } from "../db/schema.js";
import { id } from "../util/id.js";
import { redactSensitiveText } from "../voice/sensitiveData.js";
import {
  FACT_KEYS,
  type FactKey,
  briefFromFacts,
  briefResidue,
  extractFacts,
  foldTurnsIntoBrief,
  mergeFactsIntoBrief,
  parseBriefFacts,
} from "./memoryFacts.js";

/** Turns kept verbatim in the LLM window after compaction. */
const KEEP_RECENT = 16;
/** Compact when stored turns exceed this (leaves headroom beyond KEEP_RECENT). */
const COMPACT_AT = 28;
const BRIEF_MAX = 1200;

function utcDay(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

export class MemoryService {
  constructor(private db: Db) {}

  async appendTurn(
    accountId: string,
    buddyId: string,
    role: "user" | "assistant",
    text: string,
  ): Promise<void> {
    // Never persist PANs / secrets / gov IDs even if a caller skipped sanitizeUserText.
    const safe = redactSensitiveText(text);
    await this.db.insert(memoryTurns).values({
      id: id("turn"),
      accountId,
      buddyId,
      role,
      text: safe,
    });
    if (role === "user") {
      await this.absorbUserFacts(buddyId, safe).catch((err) => {
        console.warn(JSON.stringify({ msg: "memory_facts_failed", buddyId, error: String(err) }));
      });
    }
  }

  /** Pull durable facts from user speech into memory_brief. */
  async absorbUserFacts(buddyId: string, userText: string): Promise<void> {
    const facts = extractFacts(userText);
    if (!facts.length) return;
    const buddyRows = await this.db.select().from(buddies).where(eq(buddies.id, buddyId)).limit(1);
    const buddy = buddyRows[0];
    if (!buddy) return;
    const next = mergeFactsIntoBrief(buddy.memoryBrief ?? "", facts, BRIEF_MAX);
    if (next === buddy.memoryBrief) return;
    await this.updateBrief(buddyId, next);
  }

  async getContext(accountId: string, buddyId: string) {
    const buddyRows = await this.db.select().from(buddies).where(eq(buddies.id, buddyId)).limit(1);
    const buddy = buddyRows[0];
    let brief = buddy?.memoryBrief ?? "";
    const city = (buddy?.homeCity ?? "").trim();
    if (city && !new RegExp(`lives:\\s*${city}`, "i").test(brief)) {
      brief = mergeFactsIntoBrief(brief, [{ key: "lives", value: city }], BRIEF_MAX);
    }
    const recent = await this.db
      .select()
      .from(memoryTurns)
      .where(eq(memoryTurns.buddyId, buddyId))
      .orderBy(desc(memoryTurns.createdAt))
      .limit(24);
    return {
      accountId,
      brief,
      memoryBriefDay: buddy?.memoryBriefDay ?? "",
      recentTurns: recent.reverse().map((t) => ({ role: t.role, text: t.text })),
    };
  }

  async updateBrief(buddyId: string, brief: string, day = utcDay()): Promise<void> {
    await this.db
      .update(buddies)
      .set({
        memoryBrief: redactSensitiveText(brief).slice(0, BRIEF_MAX),
        memoryBriefDay: day,
      })
      .where(eq(buddies.id, buddyId));
  }

  /** Turns the product still stores for this buddy (rolling window, not a full archive). */
  async listStoredTurns(
    buddyId: string,
  ): Promise<Array<{ role: string; text: string; createdAt: string }>> {
    const rows = await this.db
      .select({
        role: memoryTurns.role,
        text: memoryTurns.text,
        createdAt: memoryTurns.createdAt,
      })
      .from(memoryTurns)
      .where(eq(memoryTurns.buddyId, buddyId))
      .orderBy(asc(memoryTurns.createdAt));
    return rows.map((t) => ({
      role: t.role,
      text: t.text,
      createdAt: t.createdAt.toISOString(),
    }));
  }

  /** Account Memory panel: structured facts (+ optional free-text residue). */
  async getEditableMemory(buddyId: string): Promise<{
    facts: Partial<Record<FactKey, string>>;
    residue: string;
    keys: readonly FactKey[];
  }> {
    const buddyRows = await this.db.select().from(buddies).where(eq(buddies.id, buddyId)).limit(1);
    const brief = buddyRows[0]?.memoryBrief ?? "";
    const facts = parseBriefFacts(brief);
    const city = (buddyRows[0]?.homeCity ?? "").trim();
    if (city && !facts.lives) facts.lives = city;
    return { facts, residue: briefResidue(brief), keys: FACT_KEYS };
  }

  /**
   * Patch fact keys. `null` / empty string forgets that key.
   * Syncs `homeCity` when `lives` is set or cleared.
   */
  async patchEditableMemory(
    buddyId: string,
    patch: Partial<Record<FactKey, string | null>>,
  ): Promise<{ facts: Partial<Record<FactKey, string>>; residue: string }> {
    const buddyRows = await this.db.select().from(buddies).where(eq(buddies.id, buddyId)).limit(1);
    const buddy = buddyRows[0];
    if (!buddy) return { facts: {}, residue: "" };

    const facts = parseBriefFacts(buddy.memoryBrief ?? "");
    const residue = briefResidue(buddy.memoryBrief ?? "");
    for (const key of FACT_KEYS) {
      if (!(key in patch)) continue;
      const raw = patch[key];
      if (raw === null || raw === undefined || !String(raw).trim()) {
        delete facts[key];
      } else {
        facts[key] = redactSensitiveText(String(raw).trim()).slice(0, 80);
      }
    }
    const next = briefFromFacts(facts, residue, BRIEF_MAX);
    const updates: { memoryBrief: string; memoryBriefDay: string; homeCity?: string } = {
      memoryBrief: next,
      memoryBriefDay: utcDay(),
    };
    if ("lives" in patch) {
      updates.homeCity = facts.lives?.trim() ?? "";
    }
    await this.db.update(buddies).set(updates).where(eq(buddies.id, buddyId));
    return { facts: parseBriefFacts(next), residue: briefResidue(next) };
  }

  /** Forget all facts + turns for this buddy (Account “clear memory”). */
  async clearMemory(buddyId: string): Promise<void> {
    await this.db.delete(memoryTurns).where(eq(memoryTurns.buddyId, buddyId));
    await this.db
      .update(buddies)
      .set({ memoryBrief: "", memoryBriefDay: utcDay(), homeCity: "" })
      .where(eq(buddies.id, buddyId));
  }

  /** Drop chat turns + dialogue residue; keep structured facts and home city. */
  async clearChatHistoryForAccount(accountId: string): Promise<void> {
    await this.db.delete(memoryTurns).where(eq(memoryTurns.accountId, accountId));
    const rows = await this.db.select().from(buddies).where(eq(buddies.accountId, accountId));
    const day = utcDay();
    for (const buddy of rows) {
      const facts = parseBriefFacts(buddy.memoryBrief ?? "");
      const next = briefFromFacts(facts, "", BRIEF_MAX);
      await this.db
        .update(buddies)
        .set({ memoryBrief: next, memoryBriefDay: day })
        .where(eq(buddies.id, buddy.id));
    }
  }

  /**
   * Rolling context: never wipe the whole day.
   * When we have too many turns (or the UTC day rolled), fold older turns into
   * memory_brief and delete them so the LLM stays on a short recent window.
   */
  async maybeCompact(buddyId: string): Promise<{ compacted: boolean; kept: number }> {
    const countRows = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(memoryTurns)
      .where(eq(memoryTurns.buddyId, buddyId));
    const count = Number(countRows[0]?.n ?? 0);

    const buddyRows = await this.db.select().from(buddies).where(eq(buddies.id, buddyId)).limit(1);
    const buddy = buddyRows[0];
    if (!buddy) return { compacted: false, kept: count };

    const today = utcDay();
    const dayRolled = Boolean(buddy.memoryBriefDay) && buddy.memoryBriefDay !== today;
    if (count <= COMPACT_AT && !dayRolled) {
      return { compacted: false, kept: count };
    }
    if (count <= KEEP_RECENT) {
      if (dayRolled) {
        await this.db
          .update(buddies)
          .set({ memoryBriefDay: today })
          .where(eq(buddies.id, buddyId));
      }
      return { compacted: false, kept: count };
    }

    const all = await this.db
      .select()
      .from(memoryTurns)
      .where(eq(memoryTurns.buddyId, buddyId))
      .orderBy(asc(memoryTurns.createdAt));

    const dropCount = Math.max(0, all.length - KEEP_RECENT);
    const older = all.slice(0, dropCount);
    const brief = foldTurnsIntoBrief(
      buddy.memoryBrief,
      older.map((t) => ({ role: t.role, text: t.text })),
      BRIEF_MAX,
    );
    const ids = older.map((t) => t.id);
    if (ids.length) {
      await this.db.delete(memoryTurns).where(inArray(memoryTurns.id, ids));
    }
    await this.updateBrief(buddyId, brief, today);
    console.log(
      JSON.stringify({
        msg: "memory_compact",
        buddyId,
        dropped: ids.length,
        kept: all.length - ids.length,
        dayRolled,
      }),
    );
    return { compacted: true, kept: all.length - ids.length };
  }
}
