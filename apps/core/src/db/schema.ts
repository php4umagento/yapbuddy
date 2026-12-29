import {
  boolean,
  doublePrecision,
  integer,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const accounts = pgTable("accounts", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  /** user | admin — SaaS ops; self-host owner often admin via ADMIN_EMAILS. */
  role: text("role").default("user").notNull(),
  billingLocale: text("billing_locale").$type<import("@yapbuddy/protocol").UiLocale>(),
  failedPaymentCancellation: boolean("failed_payment_cancellation").default(false).notNull(),
  preferredDevice: text("preferred_device"),
  billingTier: text("billing_tier").default("standard").notNull(),
  subscriptionId: text("subscription_id"),
  paidFrom: timestamp("paid_from", { withTimezone: true }),
  paidUntil: timestamp("paid_until", { withTimezone: true }),
  allowanceUntil: timestamp("allowance_until", { withTimezone: true }),
  allowanceLimit: integer("allowance_limit"),
  deleteAfter: timestamp("delete_after", { withTimezone: true }),
  retainUntil: timestamp("retain_until", { withTimezone: true }),
  paymentFailedAt: timestamp("payment_failed_at", { withTimezone: true }),
  stripeCustomerId: text("stripe_customer_id"),
  entitlementActive: boolean("entitlement_active").default(false).notNull(),
  /** Hosted plan: trial (default) or subscriber after Stripe. Ignored when selfhosted. */
  plan: text("plan").default("trial").notNull(),
  turnsUsedPeriod: integer("turns_used_period").default(0).notNull(),
  /** UTC YYYY-MM-DD — trial start or first day of current sub month. */
  periodStart: text("period_start").default("").notNull(),
  turnsUsedDay: integer("turns_used_day").default(0).notNull(),
  /** UTC YYYY-MM-DD for daily cap window. */
  usageDay: text("usage_day").default("").notNull(),
  /** Top-up pack balance; spent after monthly/trial pool is empty. */
  bonusTurns: integer("bonus_turns").default(0).notNull(),
  /** ADR 0011: user attested they are 17+ (signup / purchase). Null = not attested. */
  ageAttestationVersion: text("age_attestation_version"),
  ageAttestedAt: timestamp("age_attested_at", { withTimezone: true }),
  /** Hosted: accepted Terms + Privacy. Null = not accepted. */
  legalAcceptedAt: timestamp("legal_accepted_at", { withTimezone: true }),
  /** Hosted: first-talk cloud AI / mic processing consent. Null = not consented. */
  cloudAiConsentedAt: timestamp("cloud_ai_consented_at", { withTimezone: true }),
  /**
   * Hosted: user opted into basic product telemetry (docs/TELEMETRY.md).
   * Null = no consent. Self-host ignores this (admin TELEMETRY_MODE).
   */
  telemetryConsentedAt: timestamp("telemetry_consented_at", { withTimezone: true }),
  /** Soft-close (fraud / ops). Talk + Checkout blocked while set. */
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closedReason: text("closed_reason").default("").notNull(),
  /** Active conversation buddy (one row per catalog character). */
  activeBuddyId: text("active_buddy_id"),
  /** ADR 0012: buddy | hermes | openclaw | pipedream | webhook — account-wide, source of truth. */
  brainBackend: text("brain_backend").default("buddy").notNull(),
  /** one_way | two_way (ignored for buddy). */
  brainDirection: text("brain_direction").default("two_way").notNull(),
  /** One-way speech JSON target (Account/web only, never on Stick protocol). */
  webhookUrl: text("webhook_url").default("").notNull(),
  /** Optional Bearer for outbound webhook POSTs; also accepted on inbound invoke. */
  webhookSecret: text("webhook_secret"),
  /** Per-account agent connections (Account UI, ADR 0012) — Core `.env` stays infra-only. */
  hermesBaseUrl: text("hermes_base_url").default("").notNull(),
  hermesApiToken: text("hermes_api_token"),
  openclawGatewayUrl: text("openclaw_gateway_url").default("").notNull(),
  openclawGatewayToken: text("openclaw_gateway_token"),
  pipedreamClientId: text("pipedream_client_id").default("").notNull(),
  pipedreamClientSecret: text("pipedream_client_secret"),
  pipedreamProjectId: text("pipedream_project_id").default("").notNull(),
  pipedreamEnvironment: text("pipedream_environment").default("development").notNull(),
  pipedreamWebhookSecret: text("pipedream_webhook_secret"),
  /**
   * Pair token for Hermes/OpenClaw plugins that dial Core outbound (Telegram-style).
   * Shown on Account; Bearer on plugin WS hello / invoke.
   */
  agentPairToken: text("agent_pair_token"),
});

export const buddies = pgTable(
  "buddies",
  {
  id: text("id").primaryKey(),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id),
  /** Catalog id e.g. cat_en_us_female — unique per account. */
  characterId: text("character_id").notNull().default(""),
  displayName: text("display_name").notNull(),
  animal: text("animal").notNull(),
  gender: text("gender").notNull().default("male"),
  tone: text("tone").notNull(),
  speakingLanguage: text("speaking_language").notNull(),
  voiceProviderVoiceId: text("voice_provider_voice_id").notNull(),
  proactivePerDay: integer("proactive_per_day").notNull().default(2),
  quietHoursStart: text("quiet_hours_start").notNull().default("21:00"),
  quietHoursEnd: text("quiet_hours_end").notNull().default("07:00"),
  quietHoursTz: text("quiet_hours_tz").notNull().default("Europe/London"),
  /** UTC YYYY-MM-DD for proactive daily counter. */
  proactiveSentDay: text("proactive_sent_day").default("").notNull(),
  proactiveSentCount: integer("proactive_sent_count").default(0).notNull(),
  proactiveLastAt: timestamp("proactive_last_at", { withTimezone: true }),
  /** Tick wanted a brief but no Stick was online — flush on next Stick welcome. */
  pendingProactive: boolean("pending_proactive").default(false).notNull(),
  /**
   * Agent/plugin job-done speak queued while Stick/web offline — flush on next welcome
   * (chime + short summary). Empty = nothing pending.
   */
  pendingAgentSpeak: text("pending_agent_speak").default("").notNull(),
  memoryBrief: text("memory_brief").default("").notNull(),
  /** UTC YYYY-MM-DD when brief was last compacted (soft daily boundary). */
  memoryBriefDay: text("memory_brief_day").default("").notNull(),
  /** User preference — Serper still must be configured for search to work. */
  webSearchEnabled: boolean("web_search_enabled").default(true).notNull(),
  /**
   * Legacy per-buddy brain. Kept synced from accounts.brain_backend for old readers
   * (buddy | agent); accounts.brain_backend is the source of truth (ADR 0012).
   */
  brainMode: text("brain_mode").default("buddy").notNull(),
  /** Home city for daily Stick weather briefs (empty = no weather push). */
  homeCity: text("home_city").default("").notNull(),
  /**
   * First-run quiz: needed → asking_name → asking_city → asking_likes → done | skipped.
   * Existing rows backfilled to `done` in 0012_onboarding.sql.
   */
  onboardingStatus: text("onboarding_status").default("needed").notNull(),
  /** Stick layout: classic | captionHeavy */
  uiTheme: text("ui_theme").default("classic").notNull(),
  /** Stick face wallpaper: black | night | sunset | slate */
  uiBg: text("ui_bg").default("black").notNull(),
  /**
   * Soft household mode (ADR 0014): PG replies / captions; still 17+ (not child mode).
   */
  softMode: boolean("soft_mode").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("buddies_account_character_idx").on(t.accountId, t.characterId)],
);

export const clients = pgTable(
  "clients",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull().default("active"),
    privacyEpoch: integer("privacy_epoch").default(0).notNull(),
    deviceTokenHash: text("device_token_hash"),
    /** Stick chip/MAC short id — distinguishes multiple units on Devices. */
    hardwareId: text("hardware_id"),
    /** Stick hardware SKU from session.hello (null = legacy, treat as stick-s3). */
    deviceModel: text("device_model"),
    firmwareVersion: text("firmware_version"),
    appVersion: text("app_version"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    lastBatteryPct: integer("last_battery_pct"),
    lastRssi: integer("last_rssi"),
    pushToken: text("push_token"),
    pendingOta: boolean("pending_ota").default(false).notNull(),
    /** Target OTA version when queued (upgrade or downgrade). Null = offer active stable if newer. */
    pendingOtaVersion: text("pending_ota_version"),
    /** Set on firmware.result ok; cleared after buddy speaks success on next welcome. */
    otaSuccessPending: boolean("ota_success_pending").default(false).notNull(),
    /** Stick speaker loudness 0–100 (Core scales Stick downlink; default max). */
    monthlyLimit: integer("monthly_limit"),
    usagePeriod: text("usage_period").default("").notNull(),
    monthlyUsed: integer("monthly_used").default(0).notNull(),
    inactiveSince: timestamp("inactive_since", { withTimezone: true }),
    speakerVolume: integer("speaker_volume").default(100).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("clients_account_name_idx").on(t.accountId, t.name)],
);

/** Stick heartbeat battery readings, for measuring drain. */
export const batterySamples = pgTable("battery_samples", {
  id: text("id").primaryKey(),
  clientId: text("client_id").notNull(),
  at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  pct: integer("pct"),
  mv: integer("mv"),
  usb: boolean("usb"),
  charging: boolean("charging"),
  uptimeS: integer("uptime_s"),
  screenOnS: integer("screen_on_s"),
  event: text("event"),
});

export const webhookDeliveries = pgTable("webhook_deliveries", {
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  eventId: text("event_id").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, t => [primaryKey({ columns: [t.accountId, t.eventId] })]);

export const pairingChallenges = pgTable("pairing_challenges", {
  id: text("id").primaryKey(),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id),
  code: text("code").notNull(),
  offerId: text("offer_id"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const memoryTurns = pgTable("memory_turns", {
  id: text("id").primaryKey(),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id),
  buddyId: text("buddy_id")
    .notNull()
    .references(() => buddies.id),
  role: text("role").notNull(),
  text: text("text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const firmwareReleases = pgTable(
  "firmware_releases",
  {
    id: text("id").primaryKey(),
    /** Hardware SKU slug (firmware/products.json). Versions are unique per model. */
    deviceModel: text("device_model").notNull().default("stick-s3"),
    version: text("version").notNull(),
    channel: text("channel").notNull().default("stable"),
    sha256: text("sha256").notNull(),
    size: integer("size").notNull(),
    objectKey: text("object_key").notNull(),
    /** Ed25519 over raw SHA-256 digest, base64url (Stick verifies before flash). */
    ed25519Sig: text("ed25519_sig"),
    minProtocolVersion: integer("min_protocol_version").notNull().default(1),
    active: boolean("active").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("firmware_releases_model_version_idx").on(t.deviceModel, t.version)],
);

export const vaultSecrets = pgTable("vault_secrets", {
  id: text("id").primaryKey(),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id),
  key: text("key").notNull(),
  ciphertext: text("ciphertext").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const approvals = pgTable("approvals", {
  id: text("id").primaryKey(),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id),
  pluginId: text("plugin_id").notNull(),
  summary: text("summary").notNull(),
  details: text("details"),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
});

/**
 * Personal ledger (water / calories / spend / custom).
 * Rolling ~30-day retention — wiped by prune; not part of memory_brief.
 */
export const ledgerEntries = pgTable("ledger_entries", {
  id: text("id").primaryKey(),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id),
  /** Named ledger book (e.g. water, spend, holiday). Not the entry kind. */
  book: text("book").notNull().default("default"),
  kind: text("kind").notNull(),
  label: text("label").notNull().default(""),
  amount: doublePrecision("amount"),
  unit: text("unit").notNull().default(""),
  note: text("note").notNull().default(""),
  at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
});
export type DbLedgerEntry = typeof ledgerEntries.$inferSelect;

/**
 * Install / flash wizard progress (survives browser changes).
 * Keyed by account + hardware id; Stick + Web both write fine-grained steps.
 */
export const deviceSetupProgress = pgTable(
  "device_setup_progress",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    /** Stick chip id (6 hex) or temporary `pending-<uuid>` until USB reports hw=. */
    hardwareId: text("hardware_id").notNull(),
    clientId: text("client_id").references(() => clients.id),
    /** Map of step → ISO timestamp, e.g. { flash_started: "…", paired: "…" }. */
    steps: jsonb("steps").$type<Record<string, string>>().notNull().default({}),
    done: boolean("done").default(false).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("device_setup_progress_account_hw_idx").on(t.accountId, t.hardwareId)],
);
export type DbDeviceSetupProgress = typeof deviceSetupProgress.$inferSelect;

/**
 * Offline Stick command queue (Phase C1). Latest pending row per (client_id, kind) wins.
 * Settings kinds retry on hello for 12h; ephemeral deliver once then drop.
 */
export const deviceIntents = pgTable("device_intents", {
  id: text("id").primaryKey(),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id),
  clientId: text("client_id")
    .notNull()
    .references(() => clients.id),
  kind: text("kind").notNull(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  attempts: integer("attempts").default(0).notNull(),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  doneAt: timestamp("done_at", { withTimezone: true }),
  ok: boolean("ok"),
  result: text("result").default("").notNull(),
});
export type DbDeviceIntent = typeof deviceIntents.$inferSelect;

/** Public GTM waitlist — upsert by email. */
export const waitlistSignups = pgTable("waitlist_signups", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  /** Comma-joined: selfhost, hosted, stick */
  interests: text("interests").notNull().default(""),
  /** friend | twitter | reddit | youtube | search | other */
  source: text("source").notNull().default(""),
  sourceOther: text("source_other").notNull().default(""),
  locale: text("locale").notNull().default("en"),
  consentedAt: timestamp("consented_at", { withTimezone: true }).notNull(),
  /** ADR 0011: waitlist signup attested 17+. */
  ageAttestedAt: timestamp("age_attested_at", { withTimezone: true }),
  unsubscribeToken: text("unsubscribe_token"),
  unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type DbAccount = typeof accounts.$inferSelect;
export type DbBuddy = typeof buddies.$inferSelect;
export type DbClient = typeof clients.$inferSelect;
export type DbWaitlistSignup = typeof waitlistSignups.$inferSelect;

// Never include private history in client metadata or account exports.
export const deviceProfiles = pgTable("device_profiles", {
  clientId: text("client_id").primaryKey().references(() => clients.id, { onDelete: "cascade" }),
  id: text("id").notNull().unique(),
  characterId: text("character_id").notNull(),
  tone: text("tone").notNull(),
  timeZone: text("time_zone").notNull().default("UTC"),
  consentedAt: timestamp("consented_at", { withTimezone: true }),
  history: jsonb("history").$type<Array<{ role: "assistant" | "user"; content: string }>>()
    .notNull().default([]),
});

// Scheduled content is never returned in owner settings, exports or shared history.
export const privateAlerts = pgTable("private_alerts", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => deviceProfiles.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"alarm" | "reminder">().notNull(),
  note: text("note").notNull().default(""),
  dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
  announcedAt: timestamp("announced_at", { withTimezone: true }),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull(),
});

export const turnReservations = pgTable("turn_reservations", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  deviceIds: text("device_ids").array().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const outageIncidents = pgTable("outage_incidents", {
  id: text("id").primaryKey(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }).notNull(),
  scope: text("scope").$type<"selected_accounts" | "all_paid_accounts">().notNull(),
});

export const outageCredits = pgTable("outage_credits", {
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  incidentId: text("incident_id").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }).notNull(),
  turns: integer("turns").notNull(),
}, table => [
  primaryKey({ columns: [table.accountId, table.incidentId] }),
  index("outage_credits_incident_idx").on(table.incidentId),
]);
