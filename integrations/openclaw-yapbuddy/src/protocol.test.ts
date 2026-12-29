import { describe, expect, it } from "node:test";
import assert from "node:assert/strict";
import { PLUGIN_PROTOCOL_V, toPluginWsUrl } from "./protocol.js";

describe("toPluginWsUrl", () => {
  it("maps https core to wss plugin path", () => {
    assert.equal(toPluginWsUrl("https://core.example"), "wss://core.example/ws/agents/plugin");
  });
  it("maps http core to ws plugin path", () => {
    assert.equal(toPluginWsUrl("http://localhost:8787/"), "ws://localhost:8787/ws/agents/plugin");
  });
  it("honors override", () => {
    assert.equal(toPluginWsUrl("https://x", "wss://custom/ws"), "wss://custom/ws");
  });
  it("keeps protocol version constant", () => {
    assert.equal(PLUGIN_PROTOCOL_V, 1);
  });
});
