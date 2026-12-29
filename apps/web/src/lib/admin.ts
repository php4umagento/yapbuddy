import { getToken } from "./api";

const CORE_HTTP = process.env.NEXT_PUBLIC_CORE_HTTP_URL || "";

const SECRET_KEY = "yapbuddy_admin_secret";

export function getAdminSecret(): string {
  if (typeof window === "undefined") return "";
  return sessionStorage.getItem(SECRET_KEY) || "";
}

export function setAdminSecret(secret: string) {
  sessionStorage.setItem(SECRET_KEY, secret);
}

export function clearAdminSecret() {
  sessionStorage.removeItem(SECRET_KEY);
}

/** Session cookies first; optional break-glass secret header when set. */
export async function adminApi<T>(path: string, init?: RequestInit): Promise<T> {
  const secret = getAdminSecret();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-yapbuddy-token": getToken(),
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (secret) headers["x-yapbuddy-admin-secret"] = secret;

  const res = await fetch(`${CORE_HTTP}${path}`, {
    ...init,
    credentials: "include",
    headers,
  });
  if (!res.ok) {
    throw new Error(`${res.status} ${await res.text()}`);
  }
  return res.json() as Promise<T>;
}
