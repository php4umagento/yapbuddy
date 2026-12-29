import { afterEach, describe, expect, it, vi } from "vitest";
import {
  configureLogging,
  resetLoggingForTests,
  scrubSpeechFields,
} from "./log.js";

describe("scrubSpeechFields", () => {
  it("strips known speech keys", () => {
    expect(
      scrubSpeechFields({
        msg: "joke_pool",
        transcript: "secret hello",
        query: "where is paris",
        ms: 12,
      }),
    ).toEqual({ msg: "joke_pool", ms: 12 });
  });
});

describe("configureLogging", () => {
  afterEach(() => {
    resetLoggingForTests();
    vi.restoreAllMocks();
  });

  it("drops info when LOG_LEVEL=error", () => {
    const spy = vi.fn();
    vi.spyOn(console, "log").mockImplementation(spy);
    configureLogging({ level: "error", speech: false });
    console.log(JSON.stringify({ msg: "turn_complete" }));
    expect(spy).not.toHaveBeenCalled();
  });

  it("scrubs transcript from JSON strings when speech off", () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      lines.push(String(args[0]));
    });
    configureLogging({ level: "info", speech: false });
    console.log(JSON.stringify({ msg: "tool_ok", query: "secret", ms: 1 }));
    expect(lines[0]).toContain('"msg":"tool_ok"');
    expect(lines[0]).not.toContain("secret");
    expect(lines[0]).toContain('"ms":1');
  });
});
