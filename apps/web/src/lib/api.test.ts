import { describe, expect, it } from "vitest";
import { getToken, wsUrl } from "./api";

describe("web API helpers", () => {
  it("uses the desk token when window is unavailable", () => {
    expect(getToken()).toBe("dev@localhost");
  });

  it("falls back to the local Caddy websocket URL on the server", () => {
    expect(wsUrl()).toBe("ws://localhost:8080/ws");
  });
});
