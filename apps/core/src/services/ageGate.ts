/** Locked product floor — see docs/ADR/0011-age-gate-17.md */
export const MIN_USER_AGE = 17;

export function hasAgeAttestation(account: { ageAttestedAt?: Date | string | null }): boolean {
  return Boolean(account.ageAttestedAt);
}
