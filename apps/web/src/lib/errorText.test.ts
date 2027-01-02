import { describe, expect, it } from "vitest";
import { errorText } from "./errorText";

const t = (key: string) => key;
const api = (status: number, code: string) => new Error(`${status} {"error":"${code}"}`);

describe("errorText", () => {
  it("explains API errors in plain words", () => {
    expect(errorText(api(409, "device_offer_unavailable"), t)).toBe("error.stickNotFound");
    expect(errorText(api(429, "too_many_claims"), t)).toBe("error.tooMany");
    expect(errorText(api(401, "auth_required"), t)).toBe("error.signIn");
    // Owner setup throws the bare code; the code wins over its 401.
    expect(errorText(new Error("bad_token"), t)).toBe("error.bootstrapToken");
    expect(errorText(new Error('429 {"oops":1}'), t)).toBe("error.tooMany");
  });

  it("explains browser network and USB errors", () => {
    expect(errorText(new TypeError("Failed to fetch"), t)).toBe("error.network");
    expect(errorText(new DOMException("No port selected by the user.", "NotFoundError"), t)).toBe("error.noPort");
    expect(errorText(new DOMException("Failed to open serial port.", "NetworkError"), t)).toBe("error.portBusy");
    expect(errorText(new Error("timeout waiting for YBWIFI. Close Improv first."), t)).toBe("error.noReply");
    expect(errorText(new Error("Need Chrome/Edge (Web Serial)."), t)).toBe("flash.webSerialUnsupported");
  });

  it("keeps an unknown API code for support and hides everything else", () => {
    expect(errorText(api(400, "invalid_url"), t)).toBe("error.generic (invalid_url)");
    expect(errorText(new Error("500 <html>boom</html>"), t)).toBe("error.generic");
    expect(errorText(api(400, "constructor"), t)).toBe("error.generic (constructor)");
  });
});
