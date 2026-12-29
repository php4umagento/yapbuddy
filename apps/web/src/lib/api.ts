/** Empty = same-origin (Caddy `/api/*` → Core). Set for split dev (web :3010, core :8081). */
const CORE_HTTP = process.env.NEXT_PUBLIC_CORE_HTTP_URL || "";

export function getToken(): string {
  if (typeof window === "undefined") return "dev@localhost";
  return localStorage.getItem("yapbuddy_token") || "dev@localhost";
}

export function setToken(email: string) {
  localStorage.setItem("yapbuddy_token", email);
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${CORE_HTTP}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "x-yapbuddy-token": getToken(),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    throw new Error(`${res.status} ${await res.text()}`);
  }
  return res.json() as Promise<T>;
}

/** Prefer same-origin `/ws` via Caddy; override only for split local core (:8081). */
export function wsUrl(): string {
  if (process.env.NEXT_PUBLIC_CORE_WS_URL) return process.env.NEXT_PUBLIC_CORE_WS_URL;
  if (typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}/ws`;
  }
  return "ws://localhost:8080/ws";
}
