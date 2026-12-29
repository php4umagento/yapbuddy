import { describe, expect, it } from "vitest";
import { inboundGate } from "./providerGate.js";

describe("inboundGate", () => {
  it("allows the selected two-way backend", () => {
    expect(inboundGate({ backend: "hermes", direction: "two_way" }, ["hermes"])).toBeNull();
    expect(inboundGate({ backend: "openclaw", direction: "two_way" }, ["hermes", "openclaw"])).toBeNull();
    expect(inboundGate({ backend: "pipedream", direction: "two_way" }, ["pipedream"])).toBeNull();
    expect(inboundGate({ backend: "webhook", direction: "two_way" }, ["webhook"])).toBeNull();
  });

  it("rejects a provider the account did not select", () => {
    expect(inboundGate({ backend: "hermes", direction: "two_way" }, ["openclaw"])).toBe("provider_mismatch");
    expect(inboundGate({ backend: "buddy", direction: "two_way" }, ["hermes"])).toBe("provider_mismatch");
    expect(inboundGate({ backend: "pipedream", direction: "two_way" }, [])).toBe("provider_mismatch");
  });

  it("rejects inbound speak when the account is one_way", () => {
    expect(inboundGate({ backend: "hermes", direction: "one_way" }, ["hermes"])).toBe("one_way");
    expect(inboundGate({ backend: "webhook", direction: "one_way" }, ["webhook"])).toBe("one_way");
  });
});
