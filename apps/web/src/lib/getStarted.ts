/** Account → Get started checklist state. Pure so the rules are testable without React. */

export type GetStartedStepKey = "subscribe" | "device" | "talk";

export type GetStartedInput = {
  hostedCapabilities: boolean;
  blockReason?: string;
  sticks: Array<{ online: boolean }>;
  onboardingStatus?: string | null;
};

export type GetStartedState = {
  /** Hide the card: the user can talk and has met their buddy (device is optional for browser-only users). */
  hidden: boolean;
  steps: Array<{ key: GetStartedStepKey; done: boolean }>;
  next?: GetStartedStepKey;
  deviceOffline: boolean;
};

const ONBOARDING_ACTIVE = new Set(["needed", "asking_name", "asking_city", "asking_likes"]);

export function getStartedState(input: GetStartedInput): GetStartedState {
  // Quota blocks still mean "subscribed". Consent blocks are not a plan.
  const consentBlocked =
    input.blockReason === "age_required" ||
    input.blockReason === "legal_required" ||
    input.blockReason === "cloud_ai_required";
  const subscribed =
    !input.hostedCapabilities || (!consentBlocked && input.blockReason !== "billing_required");
  const paired = input.sticks.length > 0;
  const metBuddy = !ONBOARDING_ACTIVE.has(input.onboardingStatus ?? "needed");
  const steps: GetStartedState["steps"] = [
    ...(input.hostedCapabilities ? [{ key: "subscribe" as const, done: subscribed }] : []),
    { key: "talk", done: metBuddy },
    { key: "device", done: paired },
  ];
  return {
    hidden: subscribed && metBuddy,
    steps,
    // Device pairing is optional: browser talk is the next required step.
    next: steps.find((s) => !s.done && s.key !== "device")?.key,
    deviceOffline: paired && !input.sticks.some((s) => s.online),
  };
}
