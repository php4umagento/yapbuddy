import type { Env } from "@yapbuddy/config";

export const ALREADY_SUBSCRIBED = "already_subscribed";
export function createStripe(env: Env): null {
  if (env.DEPLOY_MODE !== "selfhosted" && env.NODE_ENV === "production") {
    throw new Error("This distribution only supports self-hosting");
  }
  return null;
}

// Never silently acknowledge a payment action if a caller forgets the capability check.
export async function unavailable(..._args: unknown[]): Promise<never> {
  throw new Error("hosted_saas_locked");
}
export { unavailable as createCheckoutSession, unavailable as createPortalSession,
  unavailable as handleStripeWebhook };
