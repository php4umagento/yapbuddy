/**
 * Stick hardware tips for voice — power off, mute, wake, etc.
 */

const STICK_POWER_ASK =
  /(?<!\p{L})(how (?:do i |to )?(?:turn|switch|shut|power) (?:you|the stick|stick|it) off|how (?:do i |to )?put you (?:to sleep|away)|turn(?:ing)? (?:you|the stick|stick) off|switch(?:ing)? (?:you|the stick) off|wyłącz(?:yć|anie)? (?:cię|stick|sticka|urządzenie)|jak (?:cię |go )?wyłączyć|éteindre|comment (?:t[' ])?éteindre|cómo (?:apagarte|apagar (?:el )?stick)|बंद कैसे)/iu;

export function isStickPowerAsk(text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < 3) return false;
  return STICK_POWER_ASK.test(t);
}

/** Inject when they ask how to turn the Stick / buddy off. */
export function stickPowerHint(): string {
  return [
    "STICK POWER OFF (user asked how to switch you / the Stick off — answer this clearly, in character, short):",
    "Double-press the button on the left side of the Stick (side button). That powers it off (deep sleep).",
    "Wake: press the front button (the big one used for talk).",
    "Also true: single left-click mutes; hold left button starts a new topic; face-down on battery also sleeps after a few seconds.",
    "Do not invent other power gestures.",
  ].join(" ");
}
