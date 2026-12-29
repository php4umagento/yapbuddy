import { describe, expect, it } from "vitest";
import { createEchoPlugin } from "./index.js";

describe("echo plugin", () => {
  it("echoes", async () => {
    const p = createEchoPlugin();
    const result = await p.execute(
      "echo",
      { message: "hi" },
      {
        accountId: "a",
        buddyId: "b",
        requestApproval: async () => true,
        getSecret: async () => null,
      },
    );
    expect(result).toEqual({ echo: "hi" });
  });
});
