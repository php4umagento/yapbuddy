import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PLUGIN_PROTOCOL_V, parsePluginFrame } from "./pluginProtocol.js";

const fixturesPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../integrations/protocol-fixtures/v1-frames.json",
);

describe("plugin protocol fixtures", () => {
  const fixtures = JSON.parse(readFileSync(fixturesPath, "utf8")) as Record<string, unknown>;

  it("shared fixture file uses protocol v1", () => {
    expect(fixtures.v).toBe(PLUGIN_PROTOCOL_V);
  });

  for (const key of ["hello", "hello_ok", "turn", "speak_reply", "speak_proactive", "ping", "pong"]) {
    it(`parses fixture ${key}`, () => {
      const frame = fixtures[key];
      expect(frame).toBeTruthy();
      const parsed = parsePluginFrame(JSON.stringify(frame));
      expect(parsed?.v).toBe(PLUGIN_PROTOCOL_V);
      expect(parsed?.type).toBeTruthy();
    });
  }
});
