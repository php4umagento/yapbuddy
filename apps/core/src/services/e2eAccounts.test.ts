import { describe, expect, it } from "vitest";
import { isE2eAccountEmail } from "./e2eAccounts.js";

describe("isE2eAccountEmail", () => {
  it("keeps real local ops accounts", () => {
    expect(isE2eAccountEmail("dev@localhost")).toBe(false);
    expect(isE2eAccountEmail("dev@localhost")).toBe(false);
    expect(isE2eAccountEmail("you@yapbuddy.com")).toBe(false);
  });

  it("flags vitest + gateway harness leftovers", () => {
    expect(isE2eAccountEmail("uuid@test.local")).toBe(true);
    expect(isE2eAccountEmail("agent-a-1@test.local")).toBe(true);
    expect(isE2eAccountEmail("stick-e2e-1@localhost")).toBe(true);
    expect(isE2eAccountEmail("battery-stick-e2e-1@localhost")).toBe(true);
    expect(isE2eAccountEmail("stick-ota-https-1@localhost")).toBe(true);
    expect(isE2eAccountEmail("ota-md-s3-1@localhost")).toBe(true);
    expect(isE2eAccountEmail("ota-owner-stick-e2e-1@localhost")).toBe(true);
  });
});
