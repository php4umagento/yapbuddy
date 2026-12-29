import { describe, expect, it } from "vitest";
import {
  bootstrapTokenOk,
  selfHostLocked,
  validateOwnerEmail,
  validateOwnerPassword,
} from "./selfhost.js";

describe("selfHostLocked", () => {
  it("locks real self-host, not desk or hosted", () => {
    expect(selfHostLocked({ DEPLOY_MODE: "selfhosted", ALLOW_DEV_LOGIN: "0" })).toBe(true);
    expect(selfHostLocked({ DEPLOY_MODE: "selfhosted", ALLOW_DEV_LOGIN: "1" })).toBe(false);
    expect(selfHostLocked({ DEPLOY_MODE: "hosted", ALLOW_DEV_LOGIN: "0" })).toBe(false);
  });
});

describe("bootstrapTokenOk", () => {
  it("accepts matching token", () => {
    expect(bootstrapTokenOk({ OWNER_BOOTSTRAP_TOKEN: "sixteen-chars-ok" }, "sixteen-chars-ok")).toBe(
      true,
    );
  });
  it("rejects missing or wrong token", () => {
    expect(bootstrapTokenOk({ OWNER_BOOTSTRAP_TOKEN: undefined }, "sixteen-chars-ok")).toBe(false);
    expect(bootstrapTokenOk({ OWNER_BOOTSTRAP_TOKEN: "sixteen-chars-ok" }, "wrong")).toBe(false);
    expect(bootstrapTokenOk({ OWNER_BOOTSTRAP_TOKEN: "sixteen-chars-ok" }, "")).toBe(false);
  });
});

describe("validateOwnerEmail / password", () => {
  it("normalizes email", () => {
    expect(validateOwnerEmail("  You@Example.COM ")).toBe("you@example.com");
    expect(validateOwnerEmail("nope")).toBeNull();
  });
  it("enforces password length", () => {
    expect(validateOwnerPassword("short")).toBe("too_short");
    expect(validateOwnerPassword("longenough")).toBe("ok");
    expect(validateOwnerPassword("x".repeat(129))).toBe("too_long");
  });
});
