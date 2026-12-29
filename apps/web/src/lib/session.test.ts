import { describe, expect, it } from "vitest";
import { accountSignInHref, isAuthRequiredError, safeAppNext } from "./session";

describe("unsigned app session helpers", () => {
  it("treats Core 401 auth_required as signed out", () => {
    expect(isAuthRequiredError(new Error('401 {"error":"auth_required"}'))).toBe(true);
    expect(isAuthRequiredError(new Error('403 {"error":"waitlist_only"}'))).toBe(false);
    expect(isAuthRequiredError("network")).toBe(false);
  });

  it("only returns visitors to in-app paths", () => {
    expect(safeAppNext("/devices")).toBe("/devices");
    expect(safeAppNext("/talk")).toBe("/talk");
    expect(safeAppNext("/setup/flash?model=amoled-216")).toBe("/setup/flash?model=amoled-216");
    expect(safeAppNext("/server")).toBe("/server");
    expect(safeAppNext("https://evil.example/talk")).toBeNull();
    expect(safeAppNext("//evil.example")).toBeNull();
    expect(safeAppNext("/account")).toBeNull();
    expect(safeAppNext("/pricing")).toBeNull();
  });

  it("builds an Account sign-in URL that remembers the blocked page", () => {
    expect(accountSignInHref("/devices")).toBe("/account?mode=create&next=%2Fdevices");
    expect(accountSignInHref("/pricing")).toBe("/account?mode=create");
  });
});
