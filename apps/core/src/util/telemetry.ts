import { basicTelemetryAllowed, type Env } from "@yapbuddy/config";

export type TelemetryAccount = {
  telemetryConsentedAt?: Date | string | null;
};

/** Account-linked basic telemetry (battery samples, ids on turn metrics). Admin turn ring is ops. */
export function allowBasicTelemetry(env: Env, account?: TelemetryAccount | null): boolean {
  return basicTelemetryAllowed(env, {
    telemetryConsentedAt: account?.telemetryConsentedAt ?? null,
  });
}
