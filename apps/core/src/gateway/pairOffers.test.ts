import { describe, expect, it, vi } from "vitest";
import { PairOfferHub } from "./pairOffers.js";

const code = "7K3MP8D4WX";

function fakeWs(open = true) {
  return {
    readyState: open ? 1 : 3,
    OPEN: 1,
    send: vi.fn(),
  } as unknown as import("ws").WebSocket & { send: ReturnType<typeof vi.fn> };
}

describe("PairOfferHub", () => {
  it("binds a claim and its notification to the offering socket", () => {
    const hub = new PairOfferHub();
    const device = fakeWs();
    const other = fakeWs();
    hub.advertise(device, code);
    const offer = hub.offerId(code)!;
    expect(hub.offerId(code, device)).toBe(offer);
    expect(hub.offerId(code, other)).toBeUndefined();
    expect(hub.notifyClaimed(code, offer, "Press the front button")).toBe(true);
    expect(device.send).toHaveBeenCalledOnce();
    expect(JSON.parse(device.send.mock.calls[0]![0]).type).toBe("pair.claimed");
    expect(other.send).not.toHaveBeenCalled();
  });

  it("refuses closed, expired, ambiguous and legacy offers", () => {
    const hub = new PairOfferHub();
    const device = fakeWs();
    const other = fakeWs();
    hub.advertise(fakeWs(false), code);
    expect(hub.offerId(code)).toBeUndefined();
    hub.advertise(device, "123456");
    expect(hub.offerId("123456")).toBeUndefined();
    const now = vi.spyOn(Date, "now").mockReturnValue(0);
    try {
      hub.advertise(device, code);
      hub.advertise(other, code);
      expect(hub.offerId(code)).toBeUndefined();
      hub.clear(other);
      expect(hub.offerId(code)).toBeDefined();
      now.mockReturnValue(600_000);
      expect(hub.offerId(code)).toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });

  it("does not move a claim to a replacement connection", () => {
    const hub = new PairOfferHub();
    const device = fakeWs();
    hub.advertise(device, code);
    const offer = hub.offerId(code)!;
    hub.clear(device);
    const replacement = fakeWs();
    hub.advertise(replacement, code);
    expect(hub.offerId(code)).not.toBe(offer);
    expect(hub.notifyClaimed(code, offer, "old")).toBe(false);
  });
});
