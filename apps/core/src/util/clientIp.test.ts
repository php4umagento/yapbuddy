import { describe, expect, it } from "vitest";
import { clientIp } from "./clientIp.js";

describe("clientIp", () => {
  it("uses a public peer as is and ignores forwarded headers", () => {
    expect(clientIp("203.0.113.5", "1.2.3.4")).toBe("203.0.113.5");
    expect(clientIp("::ffff:203.0.113.5", undefined)).toBe("203.0.113.5");
  });

  it("behind one private proxy, takes the forwarded client", () => {
    expect(clientIp("172.18.0.4", "198.51.100.7")).toBe("198.51.100.7");
  });

  it("skips private proxy hops appended on the right", () => {
    expect(clientIp("172.18.0.4", "198.51.100.7, 172.18.0.1")).toBe("198.51.100.7");
  });

  it("ignores hops a client forged on the left", () => {
    expect(clientIp("172.18.0.4", "6.6.6.6, 198.51.100.7, 172.18.0.1")).toBe("198.51.100.7");
  });

  it("falls back to the last hop, then the peer, when everything is private", () => {
    expect(clientIp("172.18.0.4", "192.168.1.9")).toBe("192.168.1.9");
    expect(clientIp("172.18.0.4", undefined)).toBe("172.18.0.4");
    expect(clientIp(undefined, undefined)).toBe("unknown");
  });
});
