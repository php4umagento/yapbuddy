import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Env } from "@yapbuddy/config";
import type { Db } from "../db/client.js";
import type { VoicePipeline } from "../voice/pipeline.js";
import { createVoicePipeline } from "../voice/factory.js";
import type { AgentRuntime } from "../agents/runtime.js";
import { createOpenAiLlm } from "../voice/adapters/openai.js";

const key = z.string().trim().max(512).regex(/^[!-~]*$/).optional();
const credentials = z.object({ OPENAI_API_KEY: key, ELEVENLABS_API_KEY: key, DEEPGRAM_API_KEY: key }).strict();
const limit = z.number().int().min(0).max(1000000);
export const changes = z.object({
  keys: credentials.optional(), paused: z.boolean().optional(),
  daily: limit.optional(), monthly: limit.optional(),
}).strict();
type Keys = z.infer<typeof credentials>;

function derive(secret: string) {
  return Buffer.from(hkdfSync("sha256", secret, "", "yapbuddy/selfhost/providers/v1", 32));
}

export function protect(keys: Keys, secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derive(secret), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(keys)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function unprotect(value: string, secret: string) {
  const data = Buffer.from(value, "base64");
  const cipher = createDecipheriv("aes-256-gcm", derive(secret), data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(12, 28));
  return credentials.parse(JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString()));
}

const day = sql`(now() AT TIME ZONE 'UTC')::date`;
const month = sql`date_trunc('month', now() AT TIME ZONE 'UTC')::date`;
const today = sql`CASE WHEN day_start = ${day} THEN day_used ELSE 0 END`;
const thisMonth = sql`CASE WHEN month_start = ${month} THEN month_used ELSE 0 END`;

export class OwnerSettings {
  private keys: Keys = {};
  private paused = false;
  private defaults: Keys;
  constructor(private db: Db, private env: Env, private voice: VoicePipeline, private agents: AgentRuntime) {
    this.defaults = { OPENAI_API_KEY: env.OPENAI_API_KEY, DEEPGRAM_API_KEY: env.DEEPGRAM_API_KEY,
      ELEVENLABS_API_KEY: env.ELEVENLABS_API_KEY };
  }

  async load() {
    await this.db.execute(sql`INSERT INTO selfhost_settings DEFAULT VALUES ON CONFLICT DO NOTHING`);
    const [row] = await this.db.execute(sql`SELECT encrypted_keys, paused FROM selfhost_settings`);
    this.keys = row?.encrypted_keys ? unprotect(String(row.encrypted_keys), this.env.BETTER_AUTH_SECRET!) : {};
    this.paused = Boolean(row?.paused);
    Object.assign(this.env, this.defaults);
    if (!this.env.LOCAL_AI_URL && this.env.VOICE_MOCK !== "1") Object.assign(this.env, this.keys);
    this.voice.replaceProviders(createVoicePipeline(this.env));
    this.agents.setLanguageModel(!this.paused && this.env.OPENAI_API_KEY && this.env.VOICE_MOCK !== "1"
      ? createOpenAiLlm(this.env.OPENAI_API_KEY) : null);
  }

  ready() { return Boolean(this.env.LOCAL_AI_URL || this.env.OPENAI_API_KEY || this.env.VOICE_MOCK === "1"); }
  enabled() { return !this.paused && this.ready(); }

  async status() {
    const [row] = await this.db.execute(sql`SELECT daily_limit AS daily, monthly_limit AS monthly,
      ${today} AS "dayUsed", ${thisMonth} AS "monthUsed" FROM selfhost_settings`);
    return { ...row, paused: this.paused, ready: this.ready(), providers: this.voice.providers(),
      local: Boolean(this.env.LOCAL_AI_URL), demo: this.env.VOICE_MOCK === "1",
      telemetry: this.env.TELEMETRY_MODE, search: Boolean(this.env.SERPER_API_KEY),
      setupToken: Boolean(this.env.OWNER_BOOTSTRAP_TOKEN), coreUrl: this.env.CORE_URL };
  }

  async clear(db: Db) {
    await db.execute(sql`UPDATE selfhost_settings SET encrypted_keys=NULL, paused=false,
      daily_limit=0, monthly_limit=0, day_used=0, month_used=0`);
  }

  async save(input: z.infer<typeof changes>) {
    if (input.keys && (this.env.LOCAL_AI_URL || this.env.VOICE_MOCK === "1")) throw new Error("env_managed");
    const keys = { ...this.keys, ...input.keys };
    for (const name of Object.keys(keys) as (keyof Keys)[]) if (!keys[name]) delete keys[name];
    const encoded = input.keys ? protect(keys, this.env.BETTER_AUTH_SECRET!) : null;
    await this.db.execute(sql`UPDATE selfhost_settings SET
      encrypted_keys=coalesce(${encoded}, encrypted_keys), paused=coalesce(${input.paused ?? null}, paused),
      daily_limit=coalesce(${input.daily ?? null}, daily_limit),
      monthly_limit=coalesce(${input.monthly ?? null}, monthly_limit)`);
    await this.load();
  }

  // One atomic admission per submitted Talk turn, including failed provider attempts.
  async admit(count: boolean) {
    if (!this.enabled()) return false;
    const where = sql`NOT paused AND (daily_limit=0 OR ${today}<daily_limit)
      AND (monthly_limit=0 OR ${thisMonth}<monthly_limit)`;
    const rows = await this.db.execute(count
      ? sql`UPDATE selfhost_settings SET day_used=${today}+1, day_start=${day},
          month_used=${thisMonth}+1, month_start=${month} WHERE ${where} RETURNING singleton`
      : sql`SELECT singleton FROM selfhost_settings WHERE ${where}`);
    return rows.length === 1;
  }
}
