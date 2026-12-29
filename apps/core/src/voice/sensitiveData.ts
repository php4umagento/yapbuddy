/**
 * Strip payment / secret / high-risk PII before storage or LLM context.
 * We still keep buddy-useful profile (name, city, likes) — not PANs, IBANs, keys, gov IDs.
 */

const REDACTED = "[redacted]";

/** Luhn check — reduces false positives on long digit runs. */
export function luhnOk(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (n < 0 || n > 9) return false;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function onlyDigits(s: string): string {
  return s.replace(/\D/g, "");
}

/**
 * True if the string looks like payment data, secrets, or high-risk identifiers.
 * Used to drop fact extraction values entirely.
 */
export function containsSensitiveData(text: string): boolean {
  return redactSensitiveText(text) !== text;
}

/**
 * Replace sensitive spans with `[redacted]`. Idempotent-ish for already-redacted text.
 */
export function redactSensitiveText(input: string): string {
  let text = input;
  if (!text) return text;

  // PEM / PKCS private keys (multi-line).
  text = text.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi, REDACTED);

  // Common cloud / SaaS secret prefixes.
  text = text.replace(
    /\b(?:sk-(?:proj-|live-|test-)?|sk_live_|sk_test_|rk_live_|rk_test_|pk_live_|pk_test_|AIza|AKIA|ASIA|ghp_|gho_|github_pat_|xox[baprs]-|xapp-|whsec_|sg\.|SG\.|ya29\.|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,})[A-Za-z0-9_\-./+=]{8,}\b/g,
    REDACTED,
  );

  // password / secret / api_key / token assignments.
  text = text.replace(
    /\b(password|passwd|pwd|passphrase|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|bearer)\s*[:=]\s*\S+/gi,
    `$1=${REDACTED}`,
  );

  // CVV / CVC next to short codes.
  text = text.replace(/\b(?:cvv|cvc|cid|security\s*code)\s*[:=]?\s*\d{3,4}\b/gi, `cvv ${REDACTED}`);

  // US SSN.
  text = text.replace(/\b\d{3}-\d{2}-\d{4}\b/g, REDACTED);

  // IBAN (country + check + BBAN).
  text = text.replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/gi, REDACTED);

  // Routing + account phrasing (US).
  text = text.replace(
    /\b(?:routing|account)\s*(?:number|#|no\.?)?\s*[:=]?\s*\d{6,17}\b/gi,
    REDACTED,
  );

  // Passport / national ID phrasing + alnum.
  text = text.replace(
    /\b(?:passport|pesel|nip|regon|ssn|tax\s*id|national\s*id|drivers?\s*licen[cs]e)\s*(?:number|#|no\.?)?\s*[:=]?\s*[A-Z0-9-]{5,20}\b/gi,
    REDACTED,
  );

  // Crypto seed / mnemonic dumps (12+ dictionary-ish words is hard; catch "seed phrase:" + trailing).
  text = text.replace(
    /\b(?:seed\s*phrase|recovery\s*phrase|mnemonic)\s*[:=]?\s*[\p{L}\s,]{20,200}/giu,
    REDACTED,
  );

  // Payment card numbers (13–19 digits, optional spaces/dashes) — Luhn when possible.
  text = text.replace(/\b(?:\d[ -]*?){13,19}\b/g, (m) => {
    const d = onlyDigits(m);
    if (d.length < 13 || d.length > 19) return m;
    // Skip obvious non-cards (e.g. pure years runs) — require Luhn.
    if (!luhnOk(d)) return m;
    return REDACTED;
  });

  return text;
}
