import { describe, expect, it } from "vitest";
import { drainRuns, inferPowerMode } from "./battery.js";

const at = (min: number) => new Date(Date.UTC(2026, 0, 1, 0, min));

describe("inferPowerMode", () => {
  it("tags panel_off when screen-on seconds do not advance", () => {
    expect(
      inferPowerMode({ uptimeS: 100, screenOnS: 40, event: "tick" }, { uptimeS: 220, screenOnS: 40, event: "tick" }, 120),
    ).toBe("panel_off");
  });
  it("tags screen_on when screen tracks wall time", () => {
    expect(
      inferPowerMode({ uptimeS: 100, screenOnS: 40, event: "tick" }, { uptimeS: 130, screenOnS: 70, event: "tick" }, 30),
    ).toBe("screen_on");
  });
  it("tags deep_sleep on sleep→wake", () => {
    expect(
      inferPowerMode({ uptimeS: 400, screenOnS: 60, event: "sleep" }, { uptimeS: 4, screenOnS: 4, event: "wake" }, 600),
    ).toBe("deep_sleep");
  });
  it("tags reboot on boot with reset uptime", () => {
    expect(
      inferPowerMode({ uptimeS: 800, screenOnS: 100, event: "tick" }, { uptimeS: 4, screenOnS: 3, event: "boot" }, 40),
    ).toBe("reboot");
  });
});

describe("drainRuns", () => {
  it("measures each unplugged stretch and skips USB time", () => {
    const runs = drainRuns([
      { at: at(0), pct: 100, mv: 4150, usb: false },
      { at: at(30), pct: 95, mv: 4100, usb: false },
      { at: at(60), pct: 90, mv: 4050, usb: false },
      { at: at(70), pct: 91, mv: 4200, usb: true },
      { at: at(80), pct: 92, mv: 4120, usb: false },
      { at: at(140), pct: 89, mv: 4090, usb: false },
    ]);
    expect(runs.map((r) => [r.hours, r.pctPerHour, r.mvPerHour])).toEqual([
      [1, 10, 100],
      [1, 3, 30],
    ]);
  });
});
