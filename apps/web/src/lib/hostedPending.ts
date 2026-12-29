const PENDING_KEY = "yapbuddy_hosted_pending";

export type HostedPending = {
  email?: string;
  age?: boolean;
  legal?: boolean;
  cloud?: boolean;
  at?: number;
};

export function storeHostedPending(flags: {
  email: string;
  age?: boolean;
  legal?: boolean;
  cloud?: boolean;
}) {
  const email = flags.email.trim().toLowerCase();
  if (!email) return;
  try {
    localStorage.setItem(
      PENDING_KEY,
      JSON.stringify({ ...flags, email, at: Date.now() }),
    );
  } catch {
    /* ignore */
  }
}

export function readHostedPending(email: string): HostedPending {
  const want = email.trim().toLowerCase();
  if (!want) return {};
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    const p = raw ? (JSON.parse(raw) as HostedPending) : {};
    if (!p.at || Date.now() - p.at >= 60 * 60 * 1000) return {};
    if ((p.email ?? "").trim().toLowerCase() !== want) return {};
    return p;
  } catch {
    return {};
  }
}

export function clearHostedPending() {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
}
