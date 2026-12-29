import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { ledgerEntries, type DbLedgerEntry } from "../db/schema.js";
import { id } from "../util/id.js";

/** Architectural hard cap — entries older than this are deleted permanently. */
export const LEDGER_RETENTION_DAYS = 30;

/** Used when the user does not name a ledger. */
export const LEDGER_DEFAULT_BOOK = "default";

export type LedgerAddInput = {
  /** Named ledger book — defaults to `default` when omitted. */
  book?: string;
  kind: string;
  amount?: number | null;
  unit?: string;
  label?: string;
  note?: string;
  at?: Date;
};

export type LedgerRange = "today" | "yesterday" | "week" | "month";

export type LedgerTotals = Record<string, { sum: number; count: number; unit: string }>;

function retentionCutoff(now = new Date()): Date {
  return new Date(now.getTime() - LEDGER_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

function utcDayStart(d = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** Inclusive `from`; optional exclusive `to` (needed for yesterday so today is excluded). */
export function rangeBounds(range: LedgerRange, now = new Date()): { from: Date; to?: Date } {
  const day = utcDayStart(now);
  if (range === "today") return { from: day };
  if (range === "yesterday") {
    return { from: new Date(day.getTime() - 24 * 60 * 60 * 1000), to: day };
  }
  if (range === "week") return { from: new Date(day.getTime() - 6 * 24 * 60 * 60 * 1000) };
  return { from: retentionCutoff(now) };
}

export function parseLedgerRange(raw: unknown): LedgerRange {
  const r = String(raw ?? "today")
    .trim()
    .toLowerCase();
  if (r === "yesterday" || r === "yday") return "yesterday";
  if (r === "week" || r === "7d" || r === "last_7_days") return "week";
  if (r === "month" || r === "30d" || r === "retention") return "month";
  return "today";
}

/** Normalize named ledger book (e.g. "Holiday Fund" → "holiday_fund"). */
export function normalizeLedgerBook(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 40);
}

/** Normalize kind aliases into stable buckets; custom kinds stay as lowercase tokens. */
export function normalizeLedgerKind(raw: string): string {
  const k = raw.trim().toLowerCase().replace(/\s+/g, "_").slice(0, 40);
  if (!k) return "custom";
  if (/^(calor|kcal)/.test(k) || k === "calories" || k === "calorie" || k === "cal") {
    return "calories";
  }
  if (/^(water|hydrat|liter|litre|fluid)/.test(k) || k === "water" || k === "ml") {
    return "water";
  }
  if (
    /^(spend|spent|cost|money|expense|budget)/.test(k) ||
    k === "spend" ||
    k === "gbp" ||
    k === "usd" ||
    k === "eur" ||
    k === "pln"
  ) {
    return "spend";
  }
  return k;
}

/** Topic tokens used to match an utterance/kind to an existing book name. */
export function ledgerTopicTokens(opts: {
  kind?: string;
  unit?: string;
  label?: string;
  note?: string;
}): string[] {
  const kind = normalizeLedgerKind(opts.kind ?? "");
  const unit = String(opts.unit ?? "")
    .trim()
    .toLowerCase();
  const bits = [
    kind,
    unit,
    ...String(opts.label ?? "")
      .toLowerCase()
      .split(/[\s,_-]+/),
    ...String(opts.note ?? "")
      .toLowerCase()
      .split(/[\s,_-]+/),
  ].filter((t) => t && t.length > 1);

  const extras: string[] = [];
  if (kind === "water" || unit === "ml" || unit === "l" || /\b(water|hydrat|drank|drink)\b/.test(bits.join(" "))) {
    extras.push("water", "hydration", "hydrate", "fluid", "fluids", "drink", "drinks");
  }
  if (kind === "calories" || unit === "kcal" || /\b(calor|food|meal|lunch|dinner|breakfast)\b/.test(bits.join(" "))) {
    extras.push("calories", "calorie", "food", "diet", "meals", "nutrition", "eating");
  }
  if (
    kind === "spend" ||
    /^(£|\$|€|gbp|usd|eur|pln)$/i.test(unit) ||
    /\b(spend|spent|expense|budget|money|cost)\b/.test(bits.join(" "))
  ) {
    extras.push("spend", "spending", "expense", "expenses", "budget", "money", "costs", "finance");
  }
  return [...new Set([...bits, ...extras, ...bits.flatMap((t) => t.split("_"))])];
}

/**
 * Pick the best existing book for a log/query when the user did not name one.
 * Prefers books that already store this kind; then name/token overlap; else null (→ default).
 */
export function inferLedgerBook(
  books: string[],
  opts: {
    kind?: string;
    unit?: string;
    label?: string;
    note?: string;
    /** Books that already have rows of this kind (strongest signal). */
    booksWithKind?: string[];
  },
): string | null {
  const known = books.map(normalizeLedgerBook).filter((b) => b && b !== LEDGER_DEFAULT_BOOK);
  if (!known.length && !(opts.booksWithKind?.length)) return null;

  const kindHits = (opts.booksWithKind ?? [])
    .map(normalizeLedgerBook)
    .filter((b) => b && b !== LEDGER_DEFAULT_BOOK);
  if (kindHits.length === 1) return kindHits[0]!;
  if (kindHits.length > 1) {
    // Prefer the kind-hit that also matches the book name tokens.
    const tokens = ledgerTopicTokens(opts);
    let best = kindHits[0]!;
    let bestScore = -1;
    for (const b of kindHits) {
      const score = scoreBookName(b, tokens) + 10;
      if (score > bestScore) {
        bestScore = score;
        best = b;
      }
    }
    return best;
  }

  const tokens = ledgerTopicTokens(opts);
  if (!tokens.length) return null;

  let best: string | null = null;
  let bestScore = 0;
  for (const b of known) {
    const score = scoreBookName(b, tokens);
    if (score > bestScore) {
      bestScore = score;
      best = b;
    }
  }
  // Require a real overlap (exact token or substring), not a weak partial.
  return bestScore >= 2 ? best : null;
}

function scoreBookName(book: string, tokens: string[]): number {
  const parts = book.split(/[_-]/).filter(Boolean);
  let score = 0;
  for (const t of tokens) {
    if (book === t) score += 5;
    else if (book.includes(t) || t.includes(book)) score += 3;
    else if (parts.some((p) => p === t || p.includes(t) || t.includes(p))) score += 2;
  }
  return score;
}

function clampLabel(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .slice(0, 80);
}

function clampUnit(raw: unknown, kind: string): string {
  const u = String(raw ?? "")
    .trim()
    .slice(0, 16);
  if (u) return u;
  if (kind === "calories") return "kcal";
  if (kind === "water") return "ml";
  return "";
}

function parseAmount(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(String(raw).replace(",", "."));
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 1000) / 1000;
}

function trimNum(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return String(Math.round(n * 100) / 100);
}

function fmtTotals(t: LedgerTotals): string {
  return (
    Object.entries(t)
      .map(([k, v]) => {
        if (v.count === 0) return null;
        if (v.sum === 0 && !v.unit) return `${k}×${v.count}`;
        const unit = v.unit ? ` ${v.unit}` : "";
        return `${k} ${trimNum(v.sum)}${unit} (n=${v.count})`;
      })
      .filter(Boolean)
      .join(", ") || "empty"
  );
}

export class LedgerService {
  constructor(private db: Db) {}

  async pruneExpired(now = new Date()): Promise<number> {
    const cutoff = retentionCutoff(now);
    const deleted = await this.db
      .delete(ledgerEntries)
      .where(lt(ledgerEntries.at, cutoff))
      .returning({ id: ledgerEntries.id });
    return deleted.length;
  }

  async pruneAccount(accountId: string, now = new Date()): Promise<number> {
    const cutoff = retentionCutoff(now);
    const deleted = await this.db
      .delete(ledgerEntries)
      .where(and(eq(ledgerEntries.accountId, accountId), lt(ledgerEntries.at, cutoff)))
      .returning({ id: ledgerEntries.id });
    return deleted.length;
  }

  /** Distinct book names still in the retention window. */
  async listBooks(accountId: string): Promise<string[]> {
    await this.pruneAccount(accountId);
    const cutoff = retentionCutoff();
    const rows = await this.db
      .selectDistinct({ book: ledgerEntries.book })
      .from(ledgerEntries)
      .where(and(eq(ledgerEntries.accountId, accountId), gte(ledgerEntries.at, cutoff)))
      .orderBy(ledgerEntries.book);
    return rows.map((r) => r.book).filter(Boolean);
  }

  /** Books that already contain this kind (within retention). */
  async booksWithKind(accountId: string, kind: string): Promise<string[]> {
    await this.pruneAccount(accountId);
    const k = normalizeLedgerKind(kind);
    const cutoff = retentionCutoff();
    const rows = await this.db
      .selectDistinct({ book: ledgerEntries.book })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.accountId, accountId),
          eq(ledgerEntries.kind, k),
          gte(ledgerEntries.at, cutoff),
        ),
      );
    return rows.map((r) => r.book).filter(Boolean);
  }

  /**
   * Explicit book wins; else infer from existing ledgers + kind/units; else `default`.
   */
  async resolveBook(
    accountId: string,
    opts: { book?: string; kind?: string; unit?: string; label?: string; note?: string },
  ): Promise<{ book: string; inferred: boolean }> {
    const explicit = normalizeLedgerBook(opts.book ?? "");
    if (explicit) return { book: explicit, inferred: false };

    const kind = opts.kind ? normalizeLedgerKind(opts.kind) : "";
    const [books, kindBooks] = await Promise.all([
      this.listBooks(accountId),
      kind ? this.booksWithKind(accountId, kind) : Promise.resolve([] as string[]),
    ]);
    const inferred = inferLedgerBook(books, {
      kind,
      unit: opts.unit,
      label: opts.label,
      note: opts.note,
      booksWithKind: kindBooks,
    });
    if (inferred) return { book: inferred, inferred: true };
    return { book: LEDGER_DEFAULT_BOOK, inferred: false };
  }

  async add(accountId: string, input: LedgerAddInput): Promise<DbLedgerEntry> {
    await this.pruneAccount(accountId);
    const book = normalizeLedgerBook(input.book ?? "") || LEDGER_DEFAULT_BOOK;
    const kind = normalizeLedgerKind(input.kind);
    const at = input.at && !Number.isNaN(input.at.getTime()) ? input.at : new Date();
    const cutoff = retentionCutoff();
    if (at < cutoff) {
      throw new Error("ledger_too_old");
    }
    const row: DbLedgerEntry = {
      id: id("led"),
      accountId,
      book,
      kind,
      label: clampLabel(input.label),
      amount: parseAmount(input.amount),
      unit: clampUnit(input.unit, kind),
      note: clampLabel(input.note),
      at,
    };
    await this.db.insert(ledgerEntries).values(row);
    return row;
  }

  async removeById(accountId: string, entryId: string): Promise<boolean> {
    const deleted = await this.db
      .delete(ledgerEntries)
      .where(and(eq(ledgerEntries.accountId, accountId), eq(ledgerEntries.id, entryId)))
      .returning({ id: ledgerEntries.id });
    return deleted.length > 0;
  }

  /** Remove the most recent matching entry (optionally by book / kind / label). */
  async removeLast(
    accountId: string,
    opts: { book?: string; kind?: string; label?: string } = {},
  ): Promise<DbLedgerEntry | null> {
    await this.pruneAccount(accountId);
    const book = opts.book ? normalizeLedgerBook(opts.book) : undefined;
    const kind = opts.kind ? normalizeLedgerKind(opts.kind) : undefined;
    const label = opts.label ? clampLabel(opts.label).toLowerCase() : "";
    const rows = await this.list(accountId, { book, kind, limit: 40 });
    const hit = rows.find((r) => {
      if (label && !r.label.toLowerCase().includes(label) && !r.note.toLowerCase().includes(label)) {
        return false;
      }
      return true;
    });
    if (!hit) return null;
    await this.removeById(accountId, hit.id);
    return hit;
  }

  async list(
    accountId: string,
    opts: { book?: string; kind?: string; limit?: number } = {},
  ): Promise<DbLedgerEntry[]> {
    await this.pruneAccount(accountId);
    const cutoff = retentionCutoff();
    const book = opts.book ? normalizeLedgerBook(opts.book) : undefined;
    const kind = opts.kind ? normalizeLedgerKind(opts.kind) : undefined;
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 10_000);
    const conds = [eq(ledgerEntries.accountId, accountId), gte(ledgerEntries.at, cutoff)];
    if (book) conds.push(eq(ledgerEntries.book, book));
    if (kind) conds.push(eq(ledgerEntries.kind, kind));
    return this.db
      .select()
      .from(ledgerEntries)
      .where(and(...conds))
      .orderBy(desc(ledgerEntries.at))
      .limit(limit);
  }

  async sum(
    accountId: string,
    opts: { book: string; kind?: string; range?: LedgerRange; now?: Date },
  ): Promise<{ sum: number; count: number; unit: string }> {
    await this.pruneAccount(accountId);
    const book = normalizeLedgerBook(opts.book) || LEDGER_DEFAULT_BOOK;
    const kind = opts.kind ? normalizeLedgerKind(opts.kind) : undefined;
    const { from, to } = rangeBounds(opts.range ?? "today", opts.now ?? new Date());
    const conds = [
      eq(ledgerEntries.accountId, accountId),
      eq(ledgerEntries.book, book),
      gte(ledgerEntries.at, from),
    ];
    if (to) conds.push(lt(ledgerEntries.at, to));
    if (kind) conds.push(eq(ledgerEntries.kind, kind));
    const rows = await this.db
      .select({
        sum: sql<number>`coalesce(sum(${ledgerEntries.amount}), 0)`,
        count: sql<number>`count(*)::int`,
        unit: sql<string>`coalesce(max(${ledgerEntries.unit}), '')`,
      })
      .from(ledgerEntries)
      .where(and(...conds));
    const row = rows[0];
    return {
      sum: Number(row?.sum ?? 0),
      count: Number(row?.count ?? 0),
      unit: String(row?.unit ?? ""),
    };
  }

  /** Totals by kind within one book (or across all books when book omitted). */
  async totals(
    accountId: string,
    range: LedgerRange = "today",
    opts: { book?: string; now?: Date } = {},
  ): Promise<LedgerTotals> {
    await this.pruneAccount(accountId);
    const { from, to } = rangeBounds(range, opts.now ?? new Date());
    const book = opts.book ? normalizeLedgerBook(opts.book) : undefined;
    const conds = [eq(ledgerEntries.accountId, accountId), gte(ledgerEntries.at, from)];
    if (to) conds.push(lt(ledgerEntries.at, to));
    if (book) conds.push(eq(ledgerEntries.book, book));
    const rows = await this.db
      .select({
        kind: ledgerEntries.kind,
        sum: sql<number>`coalesce(sum(${ledgerEntries.amount}), 0)`,
        count: sql<number>`count(*)::int`,
        unit: sql<string>`coalesce(max(${ledgerEntries.unit}), '')`,
      })
      .from(ledgerEntries)
      .where(and(...conds))
      .groupBy(ledgerEntries.kind);
    const out: LedgerTotals = {};
    for (const r of rows) {
      out[r.kind] = { sum: Number(r.sum), count: Number(r.count), unit: String(r.unit ?? "") };
    }
    return out;
  }

  /** Totals keyed by book → kind for a range. */
  async totalsByBook(
    accountId: string,
    range: LedgerRange = "today",
    now = new Date(),
  ): Promise<Record<string, LedgerTotals>> {
    await this.pruneAccount(accountId);
    const { from, to } = rangeBounds(range, now);
    const conds = [eq(ledgerEntries.accountId, accountId), gte(ledgerEntries.at, from)];
    if (to) conds.push(lt(ledgerEntries.at, to));
    const rows = await this.db
      .select({
        book: ledgerEntries.book,
        kind: ledgerEntries.kind,
        sum: sql<number>`coalesce(sum(${ledgerEntries.amount}), 0)`,
        count: sql<number>`count(*)::int`,
        unit: sql<string>`coalesce(max(${ledgerEntries.unit}), '')`,
      })
      .from(ledgerEntries)
      .where(and(...conds))
      .groupBy(ledgerEntries.book, ledgerEntries.kind);
    const out: Record<string, LedgerTotals> = {};
    for (const r of rows) {
      out[r.book] ??= {};
      out[r.book]![r.kind] = {
        sum: Number(r.sum),
        count: Number(r.count),
        unit: String(r.unit ?? ""),
      };
    }
    return out;
  }

  async clear(accountId: string, book?: string): Promise<number> {
    const b = book ? normalizeLedgerBook(book) : undefined;
    const conds = [eq(ledgerEntries.accountId, accountId)];
    if (b) conds.push(eq(ledgerEntries.book, b));
    const deleted = await this.db
      .delete(ledgerEntries)
      .where(and(...conds))
      .returning({ id: ledgerEntries.id });
    return deleted.length;
  }

  /** Compact line for the buddy system prompt (books + today/yesterday/week). */
  async promptSummary(accountId: string): Promise<string> {
    const [books, todayByBook, yesterdayByBook, weekByBook] = await Promise.all([
      this.listBooks(accountId),
      this.totalsByBook(accountId, "today"),
      this.totalsByBook(accountId, "yesterday"),
      this.totalsByBook(accountId, "week"),
    ]);
    const booksLine = books.length ? books.join(", ") : `(none yet — new logs go to "${LEDGER_DEFAULT_BOOK}")`;
    const fmtByBook = (m: Record<string, LedgerTotals>) =>
      Object.entries(m)
        .map(([b, t]) => `${b}: ${fmtTotals(t)}`)
        .join(" · ") || "empty";
    return [
      `Personal ledgers (named books; kept ≤${LEDGER_RETENTION_DAYS} days, then wiped; not long-term memory).`,
      `Known books: ${booksLine}.`,
      `If the user names a book, pass it. Otherwise omit book — Core infers from existing ledgers (e.g. water → hydration book) or uses "${LEDGER_DEFAULT_BOOK}".`,
      `Today: ${fmtByBook(todayByBook)}. Yesterday: ${fmtByBook(yesterdayByBook)}. Last 7 days: ${fmtByBook(weekByBook)}.`,
      `For queries about yesterday use range=yesterday (not today).`,
    ].join(" ");
  }
}

/** Execute the voice `ledger` tool; returns text for the tool message. */
export async function executeLedgerTool(
  ledger: LedgerService,
  accountId: string,
  args: Record<string, unknown>,
): Promise<string> {
  const action = String(args.action ?? "")
    .trim()
    .toLowerCase();
  const bookRaw = String(args.book ?? args.ledger ?? "").trim();
  const book = normalizeLedgerBook(bookRaw);
  const kind = normalizeLedgerKind(String(args.kind ?? "custom"));
  const range = parseLedgerRange(args.range);

  try {
    if (action === "books" || action === "list_books") {
      const books = await ledger.listBooks(accountId);
      return JSON.stringify({ ok: true, action: "books", books });
    }

    if (action === "add" || action === "log") {
      const unit = String(args.unit ?? "");
      const label = String(args.label ?? "");
      const note = String(args.note ?? "");
      const resolved = await ledger.resolveBook(accountId, {
        book,
        kind,
        unit,
        label,
        note,
      });
      const row = await ledger.add(accountId, {
        book: resolved.book,
        kind,
        amount: parseAmount(args.amount),
        unit,
        label,
        note,
      });
      const amt =
        row.amount == null ? "" : ` ${trimNum(row.amount)}${row.unit ? ` ${row.unit}` : ""}`;
      const labelBit = row.label ? ` (${row.label})` : "";
      return JSON.stringify({
        ok: true,
        action: "add",
        id: row.id,
        book: row.book,
        kind: row.kind,
        inferredBook: resolved.inferred,
        summary: `Logged to ${row.book}: ${row.kind}${amt}${labelBit}`,
        retentionDays: LEDGER_RETENTION_DAYS,
      });
    }

    if (action === "remove" || action === "undo" || action === "delete") {
      const entryId = String(args.entryId ?? args.id ?? "").trim();
      if (entryId) {
        const ok = await ledger.removeById(accountId, entryId);
        return JSON.stringify({ ok, action: "remove", entryId });
      }
      const label = String(args.label ?? "");
      const resolved = await ledger.resolveBook(accountId, {
        book,
        kind: args.kind ? kind : undefined,
        label,
      });
      const removed = await ledger.removeLast(accountId, {
        book: resolved.book,
        kind: args.kind ? kind : undefined,
        label,
      });
      if (!removed) {
        return JSON.stringify({
          ok: false,
          action: "remove",
          error: "not_found",
          book: resolved.book,
          inferredBook: resolved.inferred,
        });
      }
      return JSON.stringify({
        ok: true,
        action: "remove",
        id: removed.id,
        book: removed.book,
        kind: removed.kind,
        label: removed.label,
        amount: removed.amount,
        unit: removed.unit,
        inferredBook: resolved.inferred,
      });
    }

    if (action === "query" || action === "sum" || action === "total" || action === "list") {
      const books = await ledger.listBooks(accountId);
      const unit = String(args.unit ?? "");
      const label = String(args.label ?? "");
      const resolved = await ledger.resolveBook(accountId, {
        book,
        kind: args.kind ? kind : undefined,
        unit,
        label,
      });

      // No book + no kind cue + several ledgers → overview across books.
      if (!book && !args.kind && !resolved.inferred && books.length > 1 && action !== "list") {
        const byBook = await ledger.totalsByBook(accountId, range);
        return JSON.stringify({
          ok: true,
          action: "query",
          range,
          books,
          totalsByBook: byBook,
          retentionDays: LEDGER_RETENTION_DAYS,
          note: "Multiple ledgers — overview. Name a book or topic (e.g. water) for a focused total.",
        });
      }

      const resolvedBook = resolved.book;
      if (action === "list") {
        const entries = await ledger.list(accountId, {
          book: resolvedBook,
          kind: args.kind ? kind : undefined,
          limit: 10,
        });
        return JSON.stringify({
          ok: true,
          action: "list",
          book: resolvedBook,
          inferredBook: resolved.inferred,
          books,
          retentionDays: LEDGER_RETENTION_DAYS,
          entries: entries.map((e) => ({
            id: e.id,
            book: e.book,
            kind: e.kind,
            label: e.label,
            amount: e.amount,
            unit: e.unit,
            at: e.at.toISOString(),
          })),
        });
      }
      if (args.kind) {
        const t = await ledger.sum(accountId, { book: resolvedBook, kind, range });
        return JSON.stringify({
          ok: true,
          action: "query",
          book: resolvedBook,
          inferredBook: resolved.inferred,
          kind,
          range,
          ...t,
          retentionDays: LEDGER_RETENTION_DAYS,
          note: "Only the last ~30 days are kept; older rows are wiped.",
        });
      }
      const totals = await ledger.totals(accountId, range, { book: resolvedBook });
      return JSON.stringify({
        ok: true,
        action: "query",
        book: resolvedBook,
        inferredBook: resolved.inferred,
        range,
        totals,
        retentionDays: LEDGER_RETENTION_DAYS,
        note: "Only the last ~30 days are kept; older rows are wiped.",
      });
    }

    return JSON.stringify({
      ok: false,
      error: "unknown_action",
      hint: "action must be add, remove, query, or books",
    });
  } catch (err) {
    return JSON.stringify({ ok: false, error: String(err) });
  }
}

export const LEDGER_TOOL = {
  name: "ledger",
  description:
    "Personal short-term named ledgers (books). Kept ~30 days then wiped. Pass book= only when the user names a ledger. If omitted, Core infers from kind/units against existing books (e.g. drank water → hydration ledger) or uses default. Prefer omitting book and setting kind/unit correctly. action=books lists known names.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        description: "add | remove | query | books",
      },
      book: {
        type: "string",
        description: `Ledger name only if the user said it. Otherwise omit — Core infers or uses "${LEDGER_DEFAULT_BOOK}".`,
      },
      kind: {
        type: "string",
        description: "Entry type inside the book: calories | water | spend | or custom",
      },
      amount: { type: "number", description: "Numeric amount when logging" },
      unit: { type: "string", description: "ml, kcal, GBP, etc." },
      label: { type: "string", description: "Short label e.g. lunch, tap water" },
      note: { type: "string" },
      range: {
        type: "string",
        description:
          "For query: today | yesterday | week | month (month = full retention window). Use yesterday when they ask about yesterday.",
      },
      entryId: { type: "string", description: "Optional id when removing a specific row" },
    },
    required: ["action"],
  },
};
