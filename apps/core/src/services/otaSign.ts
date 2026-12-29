import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * HMAC payload. With `deviceModel` the signature binds model+version so a URL for one
 * board can never fetch another board's bin. Without it: legacy (pre multi-device) URLs.
 */
function otaPayload(version: string, exp: number, deviceModel?: string): string {
  return deviceModel ? `${deviceModel}.${version}.${exp}` : `${version}.${exp}`;
}

/** Short-lived HMAC for Stick OTA downloads (Core streams the bin). */
export function signOtaDownload(opts: {
  secret: string;
  version: string;
  /** Unix seconds. */
  exp: number;
  deviceModel?: string;
}): string {
  return createHmac("sha256", opts.secret)
    .update(otaPayload(opts.version, opts.exp, opts.deviceModel))
    .digest("hex");
}

export function verifyOtaDownload(opts: {
  secret: string;
  version: string;
  exp: number;
  sig: string;
  deviceModel?: string;
  nowSec?: number;
}): boolean {
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (!opts.version || !opts.sig || opts.exp < now) return false;
  const expect = signOtaDownload({
    secret: opts.secret,
    version: opts.version,
    exp: opts.exp,
    deviceModel: opts.deviceModel,
  });
  try {
    const a = Buffer.from(expect, "hex");
    const b = Buffer.from(opts.sig, "hex");
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** Stick-facing origin: strip trailing /files from S3_PUBLIC_URL. */
export function otaPublicOrigin(s3PublicUrl: string): string {
  return s3PublicUrl.replace(/\/files\/?$/, "").replace(/\/$/, "");
}
