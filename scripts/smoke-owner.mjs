// Only run on a disposable, newly created CI project. No paid provider calls.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";

const WebSocket = createRequire(new URL("../apps/core/package.json", import.meta.url))("ws");
const config = readFileSync("deploy/.env", "utf8");
const origin = config.match(/^APP_URL=(.*)$/m)?.[1];
assert.match(origin, /^http:\/\/localhost:\d+$/);
assert.equal(process.env.YB_DISPOSABLE, "1");
assert.match(config, /^VOICE_MOCK=0$/m);
assert.match(config, /^COMPOSE_PROJECT_NAME=yb-[0-9a-f]{12}$/m);
const token = config.match(/^OWNER_BOOTSTRAP_TOKEN=(.*)$/m)?.[1];
const credentials = { email: "owner@example.org", password: randomBytes(24).toString("hex") };
let cookie = "";
async function call(path, status, data, method = data ? "POST" : "GET") {
  const response = await fetch(origin + path, {
    method, headers: { "Content-Type": "application/json", origin, cookie },
    body: data && JSON.stringify(data),
  });
  assert.equal(response.status, status, path + " returned " + response.status);
  const session = response.headers.getSetCookie().map(v => v.split(";")[0]).join("; ");
  if (session) cookie = session;
  return response.json();
}
assert.equal((await call("/api/config/public", 200)).auth.bootstrapRequired, true);
await call("/api/owner/server", 401);
await call("/api/auth/sign-up/email", 403, credentials);
await call("/api/auth/selfhost/bootstrap", 401, { ...credentials, token: "invalid" });
await call("/api/auth/selfhost/bootstrap", 200, { ...credentials, token });
assert.ok(cookie);
assert.equal((await call("/api/owner/server", 200)).ready, false);
await call("/api/auth/selfhost/bootstrap", 409, { ...credentials, token });
cookie = "";
await call("/api/auth/sign-in/email", 200, credentials);
await call("/api/admin/accounts/delete", 403, { email: credentials.email });
const key = randomBytes(24).toString("hex");
const updated = await call("/api/owner/server", 200, {
  keys: { OPENAI_API_KEY: key }, daily: 3, monthly: 30, paused: true,
}, "PATCH");
assert.equal(updated.ready, true);
assert.equal(updated.daily, 3);
assert.equal(JSON.stringify(updated).includes(key), false);
await call("/api/owner/test", 409, {});
await call("/api/owner/server", 200, { keys: { OPENAI_API_KEY: "" } }, "PATCH");
console.log("Owner onboarding, access controls and settings passed.");

function exchange(initial, web = false) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(origin.replace("http:", "ws:") + "/ws",
      web ? { origin, headers: { cookie } } : {});
    const timeout = setTimeout(() => {
      ws.terminate();
      reject(new Error("No gateway response"));
    }, 15000);
    function send(message) { ws.send(JSON.stringify({ v: 1, ...message })); }
    function done(message) { clearTimeout(timeout); ws.close(); resolve(message); }
    ws.on("error", reject);
    ws.on("open", () => send(initial));
    ws.on("message", (data, binary) => {
      if (binary) {
        if (web && data.length > 44) done({ type: "audio" });
        return;
      }
      const message = JSON.parse(data);
      if (message.type === "session.welcome" && web) send({ type: "ask.text", text: "Hello" });
      else if (["session.welcome", "error", "pair.success"].includes(message.type)) done(message);
    });
  });
}

const hello = { type: "session.hello", protocolVersion: 1, locale: "en" };
const paired = [];
// Like a real board: announce the on-screen code, let the owner claim it, then confirm on the same socket.
function pair(deviceModel, code) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(origin.replace("http:", "ws:") + "/ws");
    const timeout = setTimeout(() => {
      ws.terminate();
      reject(new Error("No pairing response"));
    }, 15000);
    const send = message => ws.send(JSON.stringify({ v: 1, ...message }));
    ws.on("error", reject);
    ws.on("open", () => send({ type: "pair.offer", code }));
    ws.on("message", async data => {
      const message = JSON.parse(data);
      if (message.type === "pair.offer.ready") {
        await call("/api/clients/claim-code", 200, { code }).catch(reject);
        send({ type: "pair.start", code, deviceModel, hardwareId: randomBytes(6).toString("hex") });
      } else if (["pair.success", "error"].includes(message.type)) {
        clearTimeout(timeout);
        ws.close();
        resolve(message);
      }
    });
  });
}
for (const [deviceModel, code] of [["stick-s3", "ABCDE12345"], ["amoled-216", "FGHJK67890"]]) {
  const result = await pair(deviceModel, code);
  assert.equal(result.type, "pair.success");
  paired.push(result);
}
const sticks = async () => (await call("/api/clients", 200)).clients.filter(c => c.kind === "stick");
assert.equal((await sticks()).length, 2);
const second = { ...hello, kind: "stick", authToken: paired[1].deviceToken };
assert.equal((await exchange(second)).type, "session.welcome");
await call("/api/clients/" + paired[1].clientId + "/revoke", 200, {});
assert.equal((await exchange(second)).code, "auth_invalid");
assert.equal((await sticks()).length, 1);
console.log("Both boards paired. Revocation invalidated the second credential.");

function restart(contents) {
  writeFileSync("deploy/.env", contents, { mode: 0o600 });
  execFileSync("docker", ["compose", "-f", "deploy/compose.yml", "up", "-d", "--wait", "core"], { stdio: "inherit" });
}

restart(config.replace(/^VOICE_MOCK=0$/m, "VOICE_MOCK=1"));
const demo = await call("/api/owner/server", 200, { daily: 1, paused: false }, "PATCH");
assert.equal(demo.demo, true);
const turn = () => exchange({ ...hello, kind: "web" }, true);
const results = await Promise.all([turn(), turn()]);
assert.deepEqual(results.map(r => r.code ?? r.type).sort(), ["audio", "quota_exhausted"]);
assert.equal((await call("/api/owner/server", 200)).dayUsed, 1);
console.log("Concurrent turns respected the owner limit.");

await call("/api/account/delete", 200, { confirmEmail: credentials.email });
await call("/api/owner/server", 401);
cookie = "";
await call("/api/auth/selfhost/bootstrap", 409, { ...credentials, token });
const next = randomBytes(32).toString("hex");
restart(config.replace(token, next));
await call("/api/auth/selfhost/bootstrap", 200, { ...credentials, token: next });
const clean = await call("/api/owner/server", 200);
assert.equal(clean.ready, false);
assert.equal(clean.daily, 0);
assert.equal(clean.monthUsed, 0);
assert.equal((await sticks()).length, 0);
console.log("Owner deletion cleared settings and required a fresh setup token.");
