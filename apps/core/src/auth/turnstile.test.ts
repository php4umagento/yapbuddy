import { describe, expect, it, vi } from "vitest";
import { verifyTurnstileToken } from "./turnstile.js";

describe("verifyTurnstileToken", () => {
  it("accepts a token Cloudflare marks successful", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    await expect(
      verifyTurnstileToken({
        secret: "secret",
        token: "tok",
        ip: "203.0.113.9",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [, init] = fetchImpl.mock.calls[0]!;
    expect(String(init?.body)).toContain("secret=secret");
    expect(String(init?.body)).toContain("response=tok");
    expect(String(init?.body)).toContain("remoteip=203.0.113.9");
  });

  it("rejects a token Cloudflare marks unsuccessful", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ success: false }), { status: 200 }),
    );
    await expect(
      verifyTurnstileToken({
        secret: "secret",
        token: "bad",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toBe(false);
  });
});
