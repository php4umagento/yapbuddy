const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Verify a Cloudflare Turnstile token. Fail closed on network or parse errors. */
export async function verifyTurnstileToken(opts: {
  secret: string;
  token: string;
  ip?: string;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  const body = new URLSearchParams({
    secret: opts.secret,
    response: opts.token,
  });
  if (opts.ip) body.set("remoteip", opts.ip);
  try {
    const res = await (opts.fetchImpl ?? fetch)(SITEVERIFY, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}
