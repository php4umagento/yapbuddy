import { describe, expect, it } from "vitest";
import {
  inferLedgerBook,
  normalizeLedgerBook,
  normalizeLedgerKind,
  parseLedgerRange,
  rangeBounds,
} from "./ledger.js";

describe("parseLedgerRange", () => {
  it("maps yesterday and aliases", () => {
    expect(parseLedgerRange("yesterday")).toBe("yesterday");
    expect(parseLedgerRange("YDAY")).toBe("yesterday");
    expect(parseLedgerRange("week")).toBe("week");
    expect(parseLedgerRange("month")).toBe("month");
    expect(parseLedgerRange("today")).toBe("today");
    expect(parseLedgerRange("nope")).toBe("today");
  });
});

describe("rangeBounds", () => {
  it("gives exclusive end for yesterday", () => {
    const now = new Date("2026-12-03T10:00:00.000Z");
    const { from, to } = rangeBounds("yesterday", now);
    expect(from.toISOString()).toBe("2026-12-02T00:00:00.000Z");
    expect(to?.toISOString()).toBe("2026-12-03T00:00:00.000Z");
  });

  it("leaves today open-ended", () => {
    const now = new Date("2026-12-03T10:00:00.000Z");
    const { from, to } = rangeBounds("today", now);
    expect(from.toISOString()).toBe("2026-12-03T00:00:00.000Z");
    expect(to).toBeUndefined();
  });
});

describe("normalizeLedgerKind", () => {
  it("maps aliases to stable buckets", () => {
    expect(normalizeLedgerKind("Calories")).toBe("calories");
    expect(normalizeLedgerKind("kcal")).toBe("calories");
    expect(normalizeLedgerKind("water intake")).toBe("water");
    expect(normalizeLedgerKind("hydration")).toBe("water");
    expect(normalizeLedgerKind("spent")).toBe("spend");
    expect(normalizeLedgerKind("expense")).toBe("spend");
    expect(normalizeLedgerKind("GBP")).toBe("spend");
  });

  it("keeps custom kinds", () => {
    expect(normalizeLedgerKind("pushups")).toBe("pushups");
    expect(normalizeLedgerKind("  Tea Cups ")).toBe("tea_cups");
  });
});

describe("normalizeLedgerBook", () => {
  it("slugifies named ledgers", () => {
    expect(normalizeLedgerBook("Holiday Fund")).toBe("holiday_fund");
    expect(normalizeLedgerBook("Water")).toBe("water");
    expect(normalizeLedgerBook("  spend!! ")).toBe("spend");
  });

  it("returns empty when blank", () => {
    expect(normalizeLedgerBook("")).toBe("");
    expect(normalizeLedgerBook("   ")).toBe("");
  });
});

describe("inferLedgerBook", () => {
  it("picks a book that already stores this kind", () => {
    expect(
      inferLedgerBook(["hydration", "spend"], {
        kind: "water",
        unit: "ml",
        booksWithKind: ["hydration"],
      }),
    ).toBe("hydration");
  });

  it("matches book names from water tokens", () => {
    expect(
      inferLedgerBook(["hydration", "holiday_fund"], {
        kind: "water",
        unit: "ml",
      }),
    ).toBe("hydration");
  });

  it("returns null when nothing fits (caller uses default)", () => {
    expect(
      inferLedgerBook(["holiday_fund"], {
        kind: "water",
        unit: "ml",
      }),
    ).toBeNull();
  });
});
