import { describe, expect, it } from "vitest";
import {
  PRODUCT_NAME,
  clearProductKnowledgeCache,
  isProductNewsAsk,
  productIdentityLine,
  productNewsBlock,
  recentChangesBrief,
} from "./productKnowledge.js";

describe("productKnowledge", () => {
  it("names the product Yap Buddy", () => {
    expect(PRODUCT_NAME).toBe("Yap Buddy");
    expect(productIdentityLine()).toMatch(/Yap Buddy/);
  });

  it("detects changelog / product asks", () => {
    expect(isProductNewsAsk("What's new?")).toBe(true);
    expect(isProductNewsAsk("Any recent changes?")).toBe(true);
    expect(isProductNewsAsk("What's the changelog?")).toBe(true);
    expect(isProductNewsAsk("What is Yap Buddy?")).toBe(true);
    expect(isProductNewsAsk("Co nowego?")).toBe(true);
    expect(isProductNewsAsk("Tell me a joke")).toBe(false);
  });

  it("builds a brief from CHANGELOG.md when present", () => {
    clearProductKnowledgeCache();
    const brief = recentChangesBrief();
    expect(brief).toMatch(/Yap Buddy/);
    expect(brief.length).toBeGreaterThan(40);
    expect(productNewsBlock()).toMatch(/PRODUCT NEWS/);
  });
});
