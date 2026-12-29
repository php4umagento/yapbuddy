import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { PROTOCOL_VERSION } from "@yapbuddy/protocol";
import { loadEnv } from "@yapbuddy/config";
import { createDb } from "../db/client.js";
import { approvals, buddies, deviceProfiles, firmwareReleases } from "../db/schema.js";
import { AccountService } from "../services/accounts.js";
import { ClientRegistry } from "../services/clients.js";
import { FirmwareService } from "../services/firmware.js";
import { integrationDbUrl, startTestCore, testPairingCode, type TestCore } from "../test/harness.js";
import { FakeWsClient, silencePcm } from "../test/wsClient.js";
import { pcm16MonoToWav } from "../voice/wav.js";

const hasDb = Boolean(integrationDbUrl());

/**
 * New accounts start the first-run onboarding quiz, which takes over the welcome opener
 * and the next turns. These tests exercise the plain voice path, so mark it skipped.
 */
async function skipOnboardingFor(httpBase: string, who: string) {
  const res = await fetch(`${httpBase}/api/auth/dev-login`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-yapbuddy-token": who },
    body: JSON.stringify({ email: who }),
  });
  const { accountId } = (await res.json()) as { accountId: string };
  const { db, sql } = createDb(integrationDbUrl()!);
  try {
    await db.update(buddies).set({ onboardingStatus: "skipped" }).where(eq(buddies.accountId, accountId));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

/**
 * Stick downlink contract: every spoken reply (PTT, nudge, battery, agent speak) is
 * `audio.stream` → raw PCM frames → `audio.stream.end`. A bare RIFF dump showed captions
 * with a silent speaker on real hardware. Pass a mark taken before the trigger.
 */
async function expectStickPcmReply(
  stick: FakeWsClient,
  mark: { msgs: number; bins: number },
): Promise<Buffer> {
  const after = (pred: (m: Record<string, unknown>) => boolean) =>
    stick.waitFor((m) => stick.messages.indexOf(m) >= mark.msgs && pred(m));
  await after((m) => m.type === "caption.line");
  const open = await after((m) => m.type === "audio.stream");
  expect(open.format).toBe("pcm_s16le");
  await after((m) => m.type === "audio.stream.end");
  const pcm = Buffer.concat(stick.binaries.slice(mark.bins));
  expect(pcm.length).toBeGreaterThan(0);
  expect(pcm.toString("ascii", 0, 4)).not.toBe("RIFF");
  return pcm;
}

const markOf = (stick: FakeWsClient) => ({
  msgs: stick.messages.length,
  bins: stick.binaries.length,
});

// Runs before the main suite: its last test trips the per-process pair.start limiter.
describe.runIf(hasDb)("gateway OTA https gate (fake Stick)", () => {
  let core: TestCore;
  const email = `stick-ota-https-${Date.now()}@localhost`;

  beforeAll(async () => {
    core = await startTestCore({ S3_PUBLIC_URL: "https://staging.example/files" });
  }, 60_000);

  afterAll(async () => {
    try {
      const db = createDb(integrationDbUrl()!);
      await new AccountService(db, new ClientRegistry(db)).deleteByEmail(email);
    } catch {
      /* best-effort */
    }
    await core?.stop();
  });

  it("push-ota returns needs_usb_flash for pre-0.3.96 Stick when OTA URLs are https", async () => {
    const { db, sql } = createDb(integrationDbUrl()!);
    const major = 82;
    const minor = Date.now() % 1000;
    const version = `${major}.${minor}.5`;
    // Own model slot: publishing under stick-s3 would deactivate the real desk release.
    const model = `https-gate-${Date.now() % 1_000_000}`;
    try {
      const fw = new FirmwareService(
        db,
        loadEnv({
          ...process.env,
          BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET || "test-only-secret-change-me-32chars!",
          S3_PUBLIC_URL: "https://staging.example/files",
          DATABASE_URL: integrationDbUrl()!,
        }),
      );
      await fw.publish({
        deviceModel: model,
        version,
        sha256: "f".repeat(64),
        size: 1234,
      });

      const who = email;
      const code = testPairingCode();
      const stick = new FakeWsClient(core.wsUrl);
      await stick.ready();
      stick.send({ type: "pair.offer", code });
      await stick.waitFor(m => m.type === "pair.offer.ready");
      await fetch(`${core.httpBase}/api/clients/claim-code`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-yapbuddy-token": who },
        body: JSON.stringify({ code }),
      });
      stick.send({ type: "pair.start", code });
    const success = await stick.waitFor((m) => m.type === "pair.success");
      stick.send({
        type: "session.hello",
        kind: "stick",
        protocolVersion: PROTOCOL_VERSION,
        locale: "en",
        firmwareVersion: "0.3.94",
        deviceModel: model,
        authToken: success.deviceToken,
      });
      await stick.waitFor((m) => m.type === "session.welcome");

      const res = await fetch(`${core.httpBase}/api/clients/${success.clientId}/push-ota`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-yapbuddy-token": who },
        body: JSON.stringify({ version }),
      });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error?: string };
      expect(body.error).toBe("needs_usb_flash");

      // Clear sticky UI path from deliver is N/A — API refuses before queue.
      const usbHint = stick.messages.find(
        (m) => m.type === "proactive.offer" && String(m.text).includes("USB"),
      );
      expect(usbHint).toBeUndefined();

      stick.close();
    } finally {
      await db.delete(firmwareReleases).where(eq(firmwareReleases.deviceModel, model));
      await sql.end({ timeout: 5 });
    }
  }, 30_000);
});

describe.runIf(hasDb)("gateway client e2e (Stick, web, and mobile)", () => {
  let core: TestCore;
  const email = `stick-e2e-${Date.now()}@localhost`;
  const webEmail = `web-${email.split("@")[0]}@example.test`;

  beforeAll(async () => {
    core = await startTestCore();
    await skipOnboardingFor(core.httpBase, email);
  }, 60_000);

  afterAll(async () => {
    // Drop the throwaway account so admin Devices/Accounts stay clean.
    try {
      const { db, sql } = createDb(integrationDbUrl()!);
      const svc = new AccountService(db, new ClientRegistry(db));
      const prefixes = ["", "a-", "b-", "c-", "battery-", "nudge-", "revoke-", "ota-owner-", "ota-other-", "appr-owner-", "appr-other-", "burn-"];
      for (const p of prefixes) await svc.deleteByEmail(`${p}${email}`).catch(() => undefined);
      await svc.deleteByEmail(webEmail).catch(() => undefined);
      await sql.end({ timeout: 5 });
    } catch {
      /* best-effort */
    }
    await core?.stop();
  });

  it("disconnects an open web socket when its Better Auth session signs out", async () => {
    const origin = "http://localhost:3010";
    const headers = { "content-type": "application/json", origin };
    const signup = await fetch(`${core.httpBase}/api/auth/sign-up/email`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Web Session Test", email: webEmail, password: "integration-test-password" }),
    });
    expect(signup.ok, signup.ok ? undefined : await signup.text()).toBe(true);
    const cookie = signup.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    expect(cookie).toContain("session_token=");
    const web = new FakeWsClient(core.wsUrl, { origin, cookie });
    try {
      await web.ready();
      web.send({ type: "session.hello", kind: "web", protocolVersion: PROTOCOL_VERSION, locale: "en" });
      await web.waitFor(m => m.type === "session.welcome");
      const logout = await fetch(`${core.httpBase}/api/auth/sign-out`, {
        method: "POST", headers: { ...headers, cookie }, body: "{}",
      });
      expect(logout.ok, logout.ok ? undefined : await logout.text()).toBe(true);
      web.send({ type: "client.heartbeat" });
      await web.closed;
    } finally {
      web.close();
    }
  }, 15_000);

  it("drops audio outside a hold and bounds the aggregate recording", async () => {
    const web = new FakeWsClient(core.wsUrl);
    try {
      await web.ready();
      web.send({ type: "session.hello", kind: "web", protocolVersion: PROTOCOL_VERSION, locale: "en", authToken: email });
      const welcome = await web.waitFor(m => m.type === "session.welcome");
      const live = core.hub.allSessions().find(session => session.clientId === welcome.clientId);
      expect(live).toBeDefined();
      web.sendBin(Buffer.alloc(32_000));
      web.send({ type: "ptt.start" });
      web.sendBin(Buffer.alloc(32_000));
      await vi.waitFor(() => expect(live?.audioChunks.map(chunk => chunk.length)).toEqual([32_000]));
      web.sendBin(Buffer.alloc(950_000));
      await web.closed;
      expect(live?.audioChunks).toHaveLength(0);
    } finally {
      web.close();
    }
  });

  it("pairs a fake Stick, welcomes session, and completes a streamed PTT turn", async () => {
    const code = testPairingCode();
    const stick = new FakeWsClient(core.wsUrl);
    await stick.ready();
    stick.send({ type: "pair.offer", code });
    await stick.waitFor(m => m.type === "pair.offer.ready");

    // Web claims the Stick-displayed code under an account.
    const claim = await fetch(`${core.httpBase}/api/clients/claim-code`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-yapbuddy-token": email,
      },
      body: JSON.stringify({ code }),
    });
    expect(claim.ok).toBe(true);

    const unrelated = new FakeWsClient(core.wsUrl);
    await unrelated.ready();
    unrelated.send({ type: "pair.start", code });
    expect((await unrelated.waitFor(m => m.type === "error")).code).toBe("pair_invalid");
    unrelated.close();


    stick.send({ v: 1, type: "pair.start", code });
    const success = await stick.waitFor((m) => m.type === "pair.success");
    const deviceToken = success.deviceToken as string;
    expect(deviceToken).toBeTruthy();

    // Pin v1 wire values and omit the optional uplink offer for legacy firmware.
    stick.send({
      v: 1,
      type: "session.hello",
      kind: "stick",
      protocolVersion: 1,
      locale: "en",
      firmwareVersion: "0.1.0-test",
      authToken: deviceToken,
    });
    const welcome = await stick.waitFor((m) => m.type === "session.welcome");
    expect(welcome).toMatchObject({ v: 1, capabilities: { audioUplink: "pcm_s16le" } });
    expect((welcome.buddy as { animal?: string }).animal).toBeTruthy();

    // Stream raw PCM during "hold", then ptt.end (matches new Stick firmware).
    // Core does not echo face.state=listening (Stick shows it locally on press).
    const mark = markOf(stick);
    stick.send({ v: 1, type: "ptt.start" });

    const pcm = silencePcm(250);
    const frame = 2048;
    for (let off = 0; off < pcm.length; off += frame) {
      stick.sendBin(pcm.subarray(off, off + frame));
    }
    stick.send({ v: 1, type: "ptt.end" });

    await stick.waitFor((m) => m.type === "face.state" && m.state === "thinking");
    await stick.waitFor((m) => m.type === "transcript.final");
    await stick.waitFor((m) => m.type === "face.state" && m.state === "talking");
    await expectStickPcmReply(stick, mark);
    stick.close();
  }, 30_000);

  it("refuses to pair a code two accounts claimed, and rate-limits claims", async () => {
    const code = testPairingCode();
    const stick = new FakeWsClient(core.wsUrl);
    await stick.ready();
    stick.send({ type: "pair.offer", code });
    await stick.waitFor(m => m.type === "pair.offer.ready");
    const claim = (who: string, c = code) =>
      fetch(`${core.httpBase}/api/clients/claim-code`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-yapbuddy-token": who },
        body: JSON.stringify({ code: c }),
      });
    expect((await claim(`a-${email}`)).status).toBe(200);
    expect((await claim(`b-${email}`)).status).toBe(200);
    stick.send({ type: "pair.start", code });
    const err = await stick.waitFor((m) => m.type === "error");
    expect(err.code).toBe("pair_conflict");
    stick.close();

    const spammer = `c-${email}`;
    const statuses = [];
    const other = new FakeWsClient(core.wsUrl);
    await other.ready();
    for (let i = 0; i < 6; i++) {
      const offered = testPairingCode();
      other.send({ type: "pair.offer", code: offered });
      await other.waitFor(() => other.messages.filter(m => m.type === "pair.offer.ready").length > i);
      statuses.push((await claim(spammer, offered)).status);
    }
    other.close();
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it("speaks a battery alert once when a Stick heartbeat crosses a level", async () => {
    const code = testPairingCode();
    const stick = new FakeWsClient(core.wsUrl);
    await stick.ready();
    stick.send({ type: "pair.offer", code });
    await stick.waitFor(m => m.type === "pair.offer.ready");
    await fetch(`${core.httpBase}/api/clients/claim-code`, {
      method: "POST",
      // own account: one account can't pair a second Stick here
      headers: { "content-type": "application/json", "x-yapbuddy-token": `battery-${email}` },
      body: JSON.stringify({ code }),
    });
    await skipOnboardingFor(core.httpBase, `battery-${email}`);
    stick.send({ type: "pair.start", code });
    const success = await stick.waitFor((m) => m.type === "pair.success");
    stick.send({
      type: "session.hello",
      kind: "stick",
      protocolVersion: PROTOCOL_VERSION,
      locale: "en",
      firmwareVersion: "0.1.0-test",
      authToken: success.deviceToken,
    });
    await stick.waitFor((m) => m.type === "session.welcome");
    // start == end → never quiet, whatever time the test runs
    stick.send({ type: "persona.set", persona: { quietHours: { start: "00:00", end: "00:00", tz: "UTC" } } });
    await stick.waitFor((m) => m.type === "persona.updated");

    const mark = markOf(stick);
    stick.send({ type: "client.heartbeat", batteryPct: 24, rssi: -50 });
    const offer = await stick.waitFor((m) => m.type === "proactive.offer");
    expect(offer.text).toContain("24%");
    await expectStickPcmReply(stick, mark);

    stick.send({ type: "client.heartbeat", batteryPct: 23, rssi: -50 });
    await new Promise((r) => setTimeout(r, 500));
    expect(stick.messages.filter((m) => m.type === "proactive.offer")).toHaveLength(1);
    stick.close();
  }, 20_000);

  it("web client: hello + ask.text returns a single-frame WAV", async () => {
    const web = new FakeWsClient(core.wsUrl);
    await web.ready();

    web.send({
      type: "session.hello",
      kind: "web",
      protocolVersion: PROTOCOL_VERSION,
      locale: "en",
      authToken: email,
    });
    await web.waitFor((m) => m.type === "session.welcome");

    web.send({ type: "ask.text", text: "ping from web" });
    await web.waitFor((m) => m.type === "transcript.final");
    await web.waitFor((m) => m.type === "face.state" && m.state === "talking");
    const wav = await web.waitBinary(44);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    // Web must get one unchunked frame (TalkClient plays each message as a full WAV).
    expect(web.binaries.length).toBe(1);

    await web.waitFor((m) => m.type === "face.state" && m.state === "idle", 12_000);
    web.close();
  }, 20_000);

  it.each([
    { kind: "web", input: "PCM", offer: undefined },
    { kind: "ios", input: "PCM", offer: { formats: ["pcm_s16le"], sampleRate: 16_000 } },
    { kind: "android", input: "PCM", offer: undefined },
    { kind: "web", input: "WAV", offer: undefined },
  ])("$kind client v1: $input PTT returns a single-frame WAV", async ({ kind, input, offer }) => {
    const client = new FakeWsClient(core.wsUrl);
    // Mock STT accepts any bytes, so assert the actual batch STT input as well as the reply.
    const transcribe = vi.spyOn(core.voice, "transcribe");
    try {
      await client.ready();
      client.send({
        v: 1,
        type: "session.hello",
        kind,
        protocolVersion: 1,
        locale: "en",
        authToken: email,
        ...(offer ? { audioUplink: offer } : {}),
      });
      const welcome = await client.waitFor((m) => m.type === "session.welcome");
      expect(welcome).toMatchObject({ v: 1, capabilities: { audioUplink: "pcm_s16le" } });

      const pcm = silencePcm(250);
      const wavInput = pcm16MonoToWav(pcm);
      const uplink = input === "WAV" ? wavInput : pcm;
      client.send({ v: 1, type: "ptt.start" });
      const frame = 2048;
      for (let off = 0; off < uplink.length; off += frame) {
        client.sendBin(uplink.subarray(off, off + frame));
      }
      client.send({ v: 1, type: "ptt.end" });

      await client.waitFor((m) => m.type === "transcript.final");
      expect(transcribe).toHaveBeenCalledTimes(1);
      expect(transcribe.mock.calls[0]?.[0]).toEqual(wavInput);
      await client.waitFor((m) => m.type === "face.state" && m.state === "talking");
      const reply = await client.waitBinary(44);
      expect(reply.toString("ascii", 0, 4)).toBe("RIFF");
      await client.waitFor((m) => m.type === "face.state" && m.state === "idle", 12_000);
      expect(client.binaries).toHaveLength(1);
    } finally {
      transcribe.mockRestore();
      client.close();
    }
  }, 20_000);

  // --- helpers for the revoke / ownership / pairing tests below ---
  const post = (who: string, path: string, body?: object) =>
    fetch(`${core.httpBase}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-yapbuddy-token": who },
      body: JSON.stringify(body ?? {}),
    });
  const accountIdOf = async (who: string) =>
    ((await (await post(who, "/api/auth/dev-login", { email: who })).json()) as { accountId: string }).accountId;

  /** Pairs a fake Stick to `who`'s account and opens its session. */
  async function onlineStick(who: string) {
    const code = testPairingCode();
    const stick = new FakeWsClient(core.wsUrl);
    await stick.ready();
    stick.send({ type: "pair.offer", code });
    await stick.waitFor(m => m.type === "pair.offer.ready");
    await post(who, "/api/clients/claim-code", { code });
    stick.send({ type: "pair.start", code });
    const success = await stick.waitFor((m) => m.type === "pair.success");
    stick.send({
      type: "session.hello",
      kind: "stick",
      protocolVersion: PROTOCOL_VERSION,
      locale: "en",
      firmwareVersion: "0.1.0-test",
      authToken: success.deviceToken,
    });
    await stick.waitFor((m) => m.type === "session.welcome");
    return { stick, clientId: success.clientId as string };
  }

  it("keeps private history out of owner APIs and refuses a shared welcome", async () => {
    const who = `private-${email}`;
    const accountId = await accountIdOf(who);
    const { db, sql } = createDb(integrationDbUrl()!);
    const stick = new FakeWsClient(core.wsUrl);
    try {
      const { clientId, token } = await new ClientRegistry(db).completeStickPair(accountId, { hardwareId: "family" });
      const secret = `private-conversation-${clientId}`;
      await db.insert(deviceProfiles).values({
        clientId, id: `profile-${clientId}`, characterId: "cat_en_gb_male", tone: "kind",
        history: [{ role: "user", content: secret }],
      });
      for (const path of ["/api/account/export", "/api/clients"]) {
        const response = await fetch(core.httpBase + path, { headers: { "x-yapbuddy-token": who } });
        expect(response.status).toBe(200);
        const body = await response.text();
        expect(body).toContain(clientId);
        expect(body).not.toContain(secret);
      }
      await stick.ready();
      stick.send({ type: "session.hello", kind: "stick", protocolVersion: PROTOCOL_VERSION, locale: "en", authToken: token });
      await stick.waitFor(m => m.code === "independent_unavailable");
      await stick.closed;
      expect(stick.messages.some(m => m.type === "session.welcome")).toBe(false);
      expect(core.hub.sessionsForAccount(accountId)).toHaveLength(0);
    } finally {
      stick.close();
      await sql.end({ timeout: 5 });
    }
  });

  it("revoking a device closes its socket and drops its hub session", async () => {
    const who = `revoke-${email}`;
    const { stick, clientId } = await onlineStick(who);
    const accountId = await accountIdOf(who);
    expect(core.hub.sessionsForAccount(accountId)).toHaveLength(1);

    expect((await post(who, `/api/clients/${clientId}/revoke`)).status).toBe(200);
    expect(core.hub.sessionsForAccount(accountId)).toHaveLength(0);
    await stick.waitFor((m) => m.type === "client.revoke");
    await stick.closed;
  });

  it("Devices nudge speaks on the Stick as a PCM stream, not a WAV dump", async () => {
    const who = `nudge-${email}`;
    await skipOnboardingFor(core.httpBase, who);
    const { stick, clientId } = await onlineStick(who);
    // Let the welcome settle so its traffic isn't mistaken for the nudge.
    await new Promise((r) => setTimeout(r, 300));

    const mark = markOf(stick);
    const res = await post(who, `/api/clients/${clientId}/nudge`, { kind: "hi" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok?: boolean; text?: string };
    expect(body.ok).toBe(true);
    expect(body.text).toBeTruthy();

    const offer = await stick.waitFor(
      (m) => stick.messages.indexOf(m) >= mark.msgs && m.type === "proactive.offer",
    );
    expect(offer.text).toBe(body.text);
    await expectStickPcmReply(stick, mark);
    stick.close();
  }, 20_000);

  it("push-ota only works on the caller's own device", async () => {
    const { stick, clientId } = await onlineStick(`ota-owner-${email}`);
    expect((await post(`ota-other-${email}`, `/api/clients/${clientId}/push-ota`)).status).toBe(404);
    // 200 = newer release offered; 409 = no_update (nothing published newer than Stick).
    const owner = await post(`ota-owner-${email}`, `/api/clients/${clientId}/push-ota`);
    expect([200, 409]).toContain(owner.status);
    stick.close();
  });

  it("approval.respond needs a session and only resolves the caller's approvals", async () => {
    const { db, sql } = createDb(integrationDbUrl()!);
    // Own firmware slot so firmware.check always answers (sequencing marker) without the desk release.
    const fwModel = `appr-${Date.now() % 1_000_000}`;
    try {
      const [owner, other] = [`appr-owner-${email}`, `appr-other-${email}`];
      const [ownerId, otherId] = [await accountIdOf(owner), await accountIdOf(other)];
      const approvalId = `appr_${Date.now()}`;
      await core.firmware.publish({ deviceModel: fwModel, version: "9.9.9", sha256: "a".repeat(64), size: 1 });
      await db.insert(approvals).values({
        id: approvalId,
        accountId: ownerId,
        pluginId: "test",
        summary: "send mail",
      });
      const status = async () =>
        (await db.select().from(approvals).where(eq(approvals.id, approvalId)))[0]!.status;
      // firmware.check is answered in order, so its reply means approval.respond was handled.
      const respond = async (client: FakeWsClient, token?: string) => {
        if (token) {
          client.send({ type: "session.hello", kind: "web", protocolVersion: PROTOCOL_VERSION, locale: "en", authToken: token });
          await client.waitFor((m) => m.type === "session.welcome");
        }
        client.send({ type: "approval.respond", approvalId, accept: true });
        client.send({ type: "firmware.check", currentVersion: "0.0.0", deviceModel: fwModel });
        await client.waitFor((m) => m.type === "firmware.offer");
        client.close();
      };

      const anon = new FakeWsClient(core.wsUrl);
      await anon.ready();
      await respond(anon);
      expect(await status()).toBe("pending");

      const stranger = new FakeWsClient(core.wsUrl);
      await stranger.ready();
      await respond(stranger, other);
      expect(await status()).toBe("pending");

      const mine = new FakeWsClient(core.wsUrl);
      await mine.ready();
      await respond(mine, owner);
      expect(await status()).toBe("accepted");
      expect(otherId).not.toBe(ownerId);
    } finally {
      await db.delete(firmwareReleases).where(eq(firmwareReleases.deviceModel, fwModel));
      await sql.end({ timeout: 5 });
    }
  }, 20_000);

  // Keep last: the per-IP counter is per process, so it would block later pair.start calls.
  it("pressing the button before the code is entered keeps the code and is not counted as a wrong try", async () => {
    const stick = new FakeWsClient(core.wsUrl);
    await stick.ready();
    const code = testPairingCode();
    stick.send({ type: "pair.offer", code });
    await stick.waitFor((m) => m.type === "pair.offer.ready");
    for (let i = 0; i < 15; i++) {
      stick.messages.length = 0;
      stick.send({ type: "pair.start", code });
      expect((await stick.waitFor((m) => m.type === "error")).code).toBe("pair_unclaimed");
    }
    stick.close();
  }, 20_000);

  it("pair.start is rate-limited per IP: wrong codes, then pair_rate_limited and a closed socket", async () => {
    const stick = new FakeWsClient(core.wsUrl);
    await stick.ready();
    const codes: unknown[] = [];
    for (let i = 0; i < 15 && codes.at(-1) !== "pair_rate_limited"; i++) {
      stick.send({ type: "pair.start", code: "0000000000" });
      await stick.waitFor(() => stick.messages.filter((m) => m.type === "error").length > i);
      codes.push(stick.messages.filter((m) => m.type === "error")[i]!.code);
    }
    expect(codes.at(-1)).toBe("pair_rate_limited");
    expect(codes.slice(0, -1).every((c) => c === "pair_invalid")).toBe(true);
    await stick.closed;
  }, 20_000);
});

describe.runIf(!hasDb)("gateway client e2e (skipped)", () => {
  it("skips without DATABASE_URL", () => {
    expect(hasDb).toBe(false);
  });
});
