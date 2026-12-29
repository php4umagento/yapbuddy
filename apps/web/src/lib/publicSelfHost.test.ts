import { describe, expect, it, vi } from "vitest";
import { fetchPublicSelfHostPublished, isPublicSelfHostPublished } from "./publicSelfHost";

describe("public self-host files", () => {
  it("treats an empty GitHub repo as unpublished", () => {
    expect(isPublicSelfHostPublished({ size: 0 })).toBe(false);
    expect(isPublicSelfHostPublished({ size: 12 })).toBe(true);
    expect(isPublicSelfHostPublished(null)).toBe(false);
  });

  it("fails closed when GitHub is empty, missing, or unreachable", async () => {
    const empty = vi.fn(async () => new Response(JSON.stringify({ size: 0 }), { status: 200 }));
    const missing = vi.fn(async () => new Response("{}", { status: 404 }));
    const down = vi.fn(async () => {
      throw new Error("offline");
    });
    await expect(fetchPublicSelfHostPublished(empty as unknown as typeof fetch)).resolves.toBe(false);
    await expect(fetchPublicSelfHostPublished(missing as unknown as typeof fetch)).resolves.toBe(false);
    await expect(fetchPublicSelfHostPublished(down as unknown as typeof fetch)).resolves.toBe(false);
  });
});
