import type { Env } from "@yapbuddy/config";
import { openClawNodeDescriptor } from "./openclaw.js";
import { blockedTargetReason } from "./outboundSpeech.js";

/**
 * Best-effort push registration to an account's OpenClaw gateway (`{gatewayUrl}/v1/nodes`),
 * fired when the account saves an OpenClaw URL. OpenClaw can also pull
 * `GET /api/agents/openclaw/node` (preferred pull model). Soft-fails on any error.
 */
export async function registerOpenClawNode(
  env: Env,
  gateway: { url: string; token?: string | null; accountId: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{
  ok: boolean;
  configured: boolean;
  status?: number;
  error?: string;
}> {
  if (!gateway.url) {
    return { ok: false, configured: false, error: "not_configured" };
  }
  const base = gateway.url.replace(/\/$/, "");
  const body = openClawNodeDescriptor(env);
  try {
    const url = new URL(`${base}/v1/nodes`);
    const blocked = env.WEBHOOK_ALLOW_PRIVATE === "1" ? null : await blockedTargetReason(url);
    if (blocked) return { ok: false, configured: true, error: blocked };
    const res = await fetchImpl(url.toString(), {
      method: "POST",
      redirect: "manual",
      headers: {
        "Content-Type": "application/json",
        ...(gateway.token ? { Authorization: `Bearer ${gateway.token}` } : {}),
      },
      body: JSON.stringify({
        ...body,
        accountId: gateway.accountId,
        // Voice node (invoke) + optional PTT brain via POST {gateway}/v1/runs when the account picks openclaw two_way.
        role: "voice_node",
        pttBrain: "openclaw_runs_when_selected",
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      const err = await res.text().catch(() => "");
      console.warn(
        JSON.stringify({
          msg: "openclaw_register_failed",
          accountId: gateway.accountId,
          status: res.status,
          body: err.slice(0, 200),
        }),
      );
      return { ok: false, configured: true, status: res.status, error: `http_${res.status}` };
    }
    console.log(JSON.stringify({ msg: "openclaw_registered", accountId: gateway.accountId }));
    return { ok: true, configured: true, status: res.status };
  } catch (err) {
    console.warn(JSON.stringify({ msg: "openclaw_register_error", accountId: gateway.accountId, error: String(err) }));
    return { ok: false, configured: true, error: String(err) };
  }
}
