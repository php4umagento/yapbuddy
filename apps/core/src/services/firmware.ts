import { and, desc, eq } from "drizzle-orm";
import type { Env } from "@yapbuddy/config";
import { deviceModelSchema, firmwareObjectKey, normalizeDeviceModel } from "@yapbuddy/protocol";
import type { Db } from "../db/client.js";
import { firmwareReleases } from "../db/schema.js";
import { otaPublicOrigin, signOtaDownload } from "./otaSign.js";

/** True when `a` is a higher semver than `b` (leading `v` ignored). */
export function semverNewer(a: string, b: string): boolean {
  const pa = a.replace(/^v/, "").split(".").map(Number);
  const pb = b.replace(/^v/, "").split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (Number.isNaN(x) || Number.isNaN(y)) return false;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

/**
 * First Stick build with HTTPS OTA `setInsecure` (hosted Cloudflare).
 * Older builds fail the download as http_-1 and used to loop "updating…" forever
 * via firmware.check — never offer them an https:// bin URL.
 */
export const OTA_HTTPS_MIN_VERSION = "0.3.96";

/** False when the Stick cannot fetch this offer URL (pre-0.3.96 + https). */
export function stickCanFetchOtaUrl(currentVersion: string, url: string): boolean {
  if (!url.startsWith("https://")) return true;
  const cur = currentVersion.trim().replace(/^v/, "");
  if (!cur) return false;
  return !semverNewer(OTA_HTTPS_MIN_VERSION, cur);
}

export type FirmwareOffer =
  | { available: false }
  | {
      available: true;
      version: string;
      size: number;
      sha256: string;
      url: string;
      /** Ed25519 over raw SHA-256 digest (base64url). Required by release Stick builds. */
      sig?: string;
    };

type ReleaseRow = typeof firmwareReleases.$inferSelect;

/**
 * Firmware releases are scoped by hardware `deviceModel` (firmware/products.json).
 * Every lookup takes the model so one board is never offered another board's bin.
 */
export class FirmwareService {
  constructor(
    private db: Db,
    private env: Env,
  ) {}

  async getActiveStable(deviceModel: string): Promise<ReleaseRow | null> {
    const rows = await this.db
      .select()
      .from(firmwareReleases)
      .where(
        and(
          eq(firmwareReleases.deviceModel, normalizeDeviceModel(deviceModel)),
          eq(firmwareReleases.active, true),
          eq(firmwareReleases.channel, "stable"),
        ),
      )
      .orderBy(desc(firmwareReleases.createdAt))
      .limit(1);
    return rows[0] ?? null;
  }

  async getByVersion(deviceModel: string, version: string): Promise<ReleaseRow | null> {
    const rows = await this.db
      .select()
      .from(firmwareReleases)
      .where(
        and(
          eq(firmwareReleases.deviceModel, normalizeDeviceModel(deviceModel)),
          eq(firmwareReleases.version, version),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** HMAC secret for OTA download links (shared with GET /api/ota/bin). */
  otaSecret(): string {
    return this.env.BETTER_AUTH_SECRET || this.env.S3_SECRET_KEY || "dev-ota-secret";
  }

  signedDownloadUrl(deviceModel: string, version: string, ttlSec = 30 * 60): string {
    const model = normalizeDeviceModel(deviceModel);
    const exp = Math.floor(Date.now() / 1000) + ttlSec;
    const sig = signOtaDownload({ secret: this.otaSecret(), version, exp, deviceModel: model });
    const origin = otaPublicOrigin(this.env.S3_PUBLIC_URL);
    return `${origin}/api/ota/bin?deviceModel=${encodeURIComponent(model)}&version=${encodeURIComponent(version)}&exp=${exp}&sig=${sig}`;
  }

  /** Recent stable-channel releases for one model (newest first by createdAt). */
  async listStable(
    deviceModel: string,
    limit = 20,
  ): Promise<Array<{ version: string; size: number; active: boolean; createdAt: Date }>> {
    const rows = await this.db
      .select({
        version: firmwareReleases.version,
        size: firmwareReleases.size,
        active: firmwareReleases.active,
        createdAt: firmwareReleases.createdAt,
      })
      .from(firmwareReleases)
      .where(
        and(
          eq(firmwareReleases.deviceModel, normalizeDeviceModel(deviceModel)),
          eq(firmwareReleases.channel, "stable"),
        ),
      )
      .orderBy(desc(firmwareReleases.createdAt))
      .limit(limit);
    return rows;
  }

  private toOffer(release: ReleaseRow): FirmwareOffer {
    const offer: FirmwareOffer = {
      available: true,
      version: release.version,
      size: release.size,
      sha256: release.sha256,
      url: this.signedDownloadUrl(release.deviceModel, release.version),
    };
    if (release.ed25519Sig) offer.sig = release.ed25519Sig;
    return offer;
  }

  /** Offer a specific published version for this model (upgrade or downgrade). */
  async offerVersion(deviceModel: string, version: string): Promise<FirmwareOffer> {
    const release = await this.getByVersion(deviceModel, version);
    return release ? this.toOffer(release) : { available: false };
  }

  /**
   * Prefer queued `pendingVersion` (explicit push / downgrade) when it exists for this model.
   * Else offer the model's active stable only when newer than `currentVersion`.
   */
  async offerForClient(
    deviceModel: string,
    currentVersion: string,
    pendingVersion?: string | null,
  ): Promise<FirmwareOffer> {
    if (pendingVersion) {
      const targeted = await this.offerVersion(deviceModel, pendingVersion);
      if (targeted.available && targeted.version !== currentVersion) return targeted;
      if (targeted.available && targeted.version === currentVersion) {
        return { available: false };
      }
    }
    return this.check(deviceModel, currentVersion);
  }

  /** Offer the model's active stable if newer than `currentVersion`. */
  async check(deviceModel: string, currentVersion: string): Promise<FirmwareOffer> {
    const release = await this.getActiveStable(deviceModel);
    if (!release || !semverNewer(release.version, currentVersion)) {
      return { available: false };
    }
    return this.toOffer(release);
  }

  /** Register a release and make it the model's active one for `channel`. */
  async publish(input: {
    deviceModel: string;
    version: string;
    sha256: string;
    size: number;
    objectKey?: string;
    channel?: string;
    ed25519Sig?: string | null;
  }) {
    const { id } = await import("../util/id.js");
    const deviceModel = deviceModelSchema.parse(input.deviceModel);
    const channel = input.channel ?? "stable";
    const objectKey = input.objectKey ?? firmwareObjectKey(deviceModel, input.version);
    const ed25519Sig = input.ed25519Sig ?? null;
    await this.db.transaction(async (tx) => {
      await tx
        .update(firmwareReleases)
        .set({ active: false })
        .where(
          and(
            eq(firmwareReleases.deviceModel, deviceModel),
            eq(firmwareReleases.channel, channel),
            eq(firmwareReleases.active, true),
          ),
        );
      await tx
        .insert(firmwareReleases)
        .values({
          id: id("fw"),
          deviceModel,
          version: input.version,
          sha256: input.sha256,
          size: input.size,
          objectKey,
          ed25519Sig,
          channel,
          active: true,
        })
        .onConflictDoUpdate({
          target: [firmwareReleases.deviceModel, firmwareReleases.version],
          set: {
            sha256: input.sha256,
            size: input.size,
            objectKey,
            ed25519Sig,
            channel,
            active: true,
          },
        });
    });
  }
}
