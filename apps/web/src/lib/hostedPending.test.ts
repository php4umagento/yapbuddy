import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearHostedPending, readHostedPending, storeHostedPending } from "./hostedPending";

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  });
});

afterEach(() => {
  clearHostedPending();
});

describe("hosted pending consents", () => {
  it("returns ticks only for the email that stored them", () => {
    storeHostedPending({ email: "a@example.com", age: true, legal: true, cloud: true });
    expect(readHostedPending("a@example.com").age).toBe(true);
    expect(readHostedPending("b@example.com")).toEqual({});
  });
});
