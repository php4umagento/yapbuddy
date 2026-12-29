/** Hosted consent timestamps — ToS/Privacy and first-talk cloud AI. */

export function hasLegalAcceptance(account: {
  legalAcceptedAt?: Date | string | null;
}): boolean {
  return Boolean(account.legalAcceptedAt);
}

export function hasCloudAiConsent(account: {
  cloudAiConsentedAt?: Date | string | null;
}): boolean {
  return Boolean(account.cloudAiConsentedAt);
}
