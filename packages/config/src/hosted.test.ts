import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseHostedLicense, resolveHostedCapabilities } from "./hosted.js";

describe("resolveHostedCapabilities", () => {
  it("false when selfhosted", () => {
    expect(
      resolveHostedCapabilities({
        DEPLOY_MODE: "selfhosted",
        NODE_ENV: "development",
        APP_URL: "http://localhost:3010",
      }),
    ).toBe(false);
  });

  it("true with ALLOW_HOSTED_DEV in development", () => {
    expect(
      resolveHostedCapabilities({
        DEPLOY_MODE: "hosted",
        NODE_ENV: "development",
        ALLOW_HOSTED_DEV: "1",
        APP_URL: "http://localhost:3010",
      }),
    ).toBe(true);
  });

  it("false with ALLOW_HOSTED_DEV in production", () => {
    expect(
      resolveHostedCapabilities({
        DEPLOY_MODE: "hosted",
        NODE_ENV: "production",
        ALLOW_HOSTED_DEV: "1",
        APP_URL: "https://app.yapbuddy.com",
      }),
    ).toBe(false);
  });
});

describe("parseHostedLicense", () => {
  it("rejects garbage", () => {
    expect(parseHostedLicense("nope")).toBeNull();
  });

  it("accepts a signature matching the embedded pubkey", async () => {
    // Integration: only valid if minted with the repo keypair; smoke the parser path.
    const { createPrivateKey } = await import("node:crypto");
    const pkcs8 = process.env.YAPBUDDY_LICENSE_PRIVATE_KEY_B64;
    if (!pkcs8) {
      // Without private key, mint an unrelated key — must fail verify against embedded pub.
      const { privateKey } = generateKeyPairSync("ed25519");
      const payload = Buffer.from(
        JSON.stringify({ aud: "yapbuddy-hosted", exp: Math.floor(Date.now() / 1000) + 3600 }),
      );
      const sig = sign(null, payload, privateKey).toString("base64url");
      expect(parseHostedLicense(`${payload.toString("base64url")}.${sig}`)).toBeNull();
      return;
    }
    const privateKey = createPrivateKey({
      key: Buffer.from(pkcs8, "base64"),
      format: "der",
      type: "pkcs8",
    });
    const payload = Buffer.from(
      JSON.stringify({ aud: "yapbuddy-hosted", exp: Math.floor(Date.now() / 1000) + 3600 }),
    );
    const sig = sign(null, payload, privateKey).toString("base64url");
    const parsed = parseHostedLicense(`${payload.toString("base64url")}.${sig}`);
    expect(parsed?.aud).toBe("yapbuddy-hosted");
  });
});
