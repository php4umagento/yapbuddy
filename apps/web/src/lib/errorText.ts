import type { MessageKey } from "@yapbuddy/i18n";

const BY_CODE = new Map<string, MessageKey>([
  ["device_offer_unavailable", "error.stickNotFound"],
  ["invalid_code", "error.invalidCode"],
  ["too_many_claims", "error.tooMany"],
  ["rate_limited", "error.tooMany"],
  ["auth_required", "error.signIn"],
  ["login_required", "error.signIn"],
  ["age_required", "billing.age_required"],
  ["legal_required", "billing.legal_required"],
  ["cloud_ai_required", "billing.cloud_ai_required"],
  ["geo_restricted", "billing.geo_restricted"],
  ["account_closed", "billing.account_closed"],
  ["already_subscribed", "billing.alreadySubscribed"],
  ["waitlist_only", "billing.closed"],
  ["confirm_email_mismatch", "error.emailMismatch"],
  ["password_too_short", "error.passwordShort"],
  ["password_too_long", "error.passwordLong"],
  ["bad_token", "error.bootstrapToken"],
  ["bootstrap_token_required", "error.bootstrapToken"],
  ["already_bootstrapped", "error.ownerExists"],
]);

/** Turns an API, network or USB failure into a sentence the user can act on. */
export function errorText(err: unknown, t: (key: MessageKey) => string): string {
  const name = err instanceof Error || err instanceof DOMException ? err.name : "";
  const message = err instanceof Error || err instanceof DOMException ? err.message : String(err);
  // api() throws `409 {"error":"code"}`; a few callers throw the bare code.
  const code = message.match(/"error":\s*"([a-z0-9_]+)"/)?.[1] ?? message;
  const known = BY_CODE.get(code);
  if (known) return t(known);
  if (/^401\b/.test(message)) return t("error.signIn");
  if (/^429\b/.test(message)) return t("error.tooMany");
  if (/failed to fetch|load failed|networkerror when/i.test(message)) return t("error.network");
  if (message.includes("Web Serial")) return t("flash.webSerialUnsupported");
  if (name === "NotFoundError") return t("error.noPort");
  if (name === "NetworkError" || name === "InvalidStateError" || name === "SecurityError") return t("error.portBusy");
  if (/timeout waiting for|no ybwifi reply|no (readable|writable)/i.test(message)) return t("error.noReply");
  console.warn(err);
  return code === message ? t("error.generic") : `${t("error.generic")} (${code})`;
}
