import { randomUUID } from "node:crypto";
import { toneSchema, type Tone } from "@yapbuddy/protocol";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { accounts, clients, deviceProfiles, type DbClient } from "../db/schema.js";
import { disconnectStale } from "../gateway/stickPrivacy.js";
import type { SessionHub } from "../gateway/sessions.js";
import { sha256Hex } from "../util/id.js";
import { AGE_ATTESTATION_VERSION } from "./accounts.js";
import { CHARACTER_CATALOG } from "./characters.js";

type Settings =
  | { mode: "independent"; characterId: string; tone: Tone; timeZone?: string }
  | { mode: "shared"; confirmErase: boolean };

// Explicit projection for owner controls. Consent and conversations are device-only.
export async function profileSettings(db: Db, accountId: string, clientId: string) {
  const [settings] = await db.select({
    characterId: deviceProfiles.characterId,
    tone: deviceProfiles.tone,
  }).from(deviceProfiles).innerJoin(clients, eq(clients.id, deviceProfiles.clientId))
    .where(and(eq(clients.accountId, accountId), eq(clients.id, clientId)));
  return settings ?? null;
}

const timeZoneSchema = z.string().max(80).refine(zone => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch { return false; }
});
const revision = z.string().length(64);
export const deviceSettingsSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("shared"), revision, confirmErase: z.literal(true) }).strict(),
  z.object({ mode: z.literal("independent"), revision, tone: toneSchema, timeZone: timeZoneSchema.optional(),
    characterId: z.string().refine(id => Object.hasOwn(CHARACTER_CATALOG, id)) }).strict(),
]);

// Never project private history or consent into the owner API. Normal speech
// should not invalidate an open editor or reveal when the Stick was used.
const fieldsForOwner = {
  clientId: deviceProfiles.clientId, id: deviceProfiles.id,
  characterId: deviceProfiles.characterId, tone: deviceProfiles.tone, timeZone: deviceProfiles.timeZone,
};

export async function ownerProfiles(db: Db, accountId: string) {
  const rows = await db.select(fieldsForOwner).from(deviceProfiles)
    .innerJoin(clients, eq(clients.id, deviceProfiles.clientId))
    .where(eq(clients.accountId, accountId));
  return new Map(rows.map(row => [row.clientId, row]));
}

type Projection = Pick<typeof deviceProfiles.$inferSelect, "id" | "characterId" | "tone" | "timeZone">;
export function ownerSettings(client: DbClient, profile?: Projection) {
  const revision = sha256Hex(JSON.stringify([client.id, client.privacyEpoch, client.deviceTokenHash, profile?.id,
    profile?.characterId, profile?.tone, profile?.timeZone]));
  if (!profile) return { mode: "shared" as const, revision };
  const { animal, gender, speakingLanguage } = CHARACTER_CATALOG[profile.characterId];
  return { mode: "independent" as const, revision, animal, gender, speakingLanguage, tone: profile.tone, timeZone: profile.timeZone };
}

export async function configureDevice(db: Db, hub: SessionHub, accountId: string,
  clientId: string, settings: Settings & { revision?: string }) {
  const epoch = await db.transaction(async tx => {
    const [owner] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for("update");
    const [client] = await tx.select().from(clients).where(and(
      eq(clients.accountId, accountId), eq(clients.id, clientId), eq(clients.kind, "stick"),
      eq(clients.status, "active"),
    )).for("update");
    if (!owner || owner.closedAt || !client) throw new Error("device_unavailable");
    const [existing] = await tx.select(fieldsForOwner).from(deviceProfiles)
      .where(eq(deviceProfiles.clientId, clientId)).for("update");
    if (settings.revision !== undefined && settings.revision !== ownerSettings(client, existing).revision)
      throw new Error("settings_changed");
    if (settings.mode === "shared") {
      if (!existing) return;
      if (settings.confirmErase !== true) throw new Error("confirm_private_erasure");
      await tx.delete(deviceProfiles).where(eq(deviceProfiles.clientId, clientId));
    } else {
      if (!owner.entitlementActive || !owner.paidUntil || owner.paidUntil <= new Date() ||
          (!existing && owner.billingTier !== "plus")) throw new Error("subscription_required");
      if (!owner.ageAttestedAt || owner.ageAttestationVersion !== AGE_ATTESTATION_VERSION)
        throw new Error("age_attestation_required");
      if (!Object.hasOwn(CHARACTER_CATALOG, settings.characterId)) throw new Error("unknown_character");
      const fields = { characterId: settings.characterId, tone: toneSchema.parse(settings.tone),
        timeZone: timeZoneSchema.parse(settings.timeZone ?? existing?.timeZone ?? "UTC") };
      await tx.insert(deviceProfiles).values({ clientId, id: randomUUID(), ...fields })
        .onConflictDoUpdate({ target: deviceProfiles.clientId, set: fields });
    }
    const next = client.privacyEpoch + 1;
    // The database also clears pending intents and notifies other servers.
    await tx.update(clients).set({ privacyEpoch: next, otaSuccessPending: false }).where(eq(clients.id, clientId));
    return next;
  });
  if (epoch !== undefined) disconnectStale(hub, clientId, epoch);
}
