import { timingSafeEqual } from "node:crypto";
import type { Env } from "@yapbuddy/config";
import type { AccountService } from "../services/accounts.js";
import type { YapBuddyAuth } from "../auth/better-auth.js";

type ReqCtx = {
  req: {
    raw: Request;
    header: (k: string) => string | undefined;
  };
};

function secretsEqual(want: string, got: string | undefined): boolean {
  if (!want || !got) return false;
  const a = Buffer.from(want);
  const b = Buffer.from(got);
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

/**
 * Ops auth: Better Auth admin session first, then optional ADMIN_API_SECRET break-glass.
 */
export function createAdminGate(deps: {
  env: Env;
  accounts: AccountService;
  auth?: YapBuddyAuth;
}) {
  async function requestEmail(c: ReqCtx): Promise<string | null> {
    if (deps.auth) {
      const session = await deps.auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
      if (session?.user?.email) return session.user.email.toLowerCase();
    }
    if (deps.env.ALLOW_DEV_LOGIN === "1") {
      return c.req.header("x-yapbuddy-token") || "dev@localhost";
    }
    return null;
  }

  function breakGlassOk(c: { req: { header: (k: string) => string | undefined } }): boolean {
    return secretsEqual(deps.env.ADMIN_API_SECRET ?? "", c.req.header("x-yapbuddy-admin-secret"));
  }

  /** null = authorized; otherwise a Response to return. */
  async function requireAdmin(c: ReqCtx): Promise<Response | null> {
    if (breakGlassOk(c)) return null;
    const email = await requestEmail(c);
    if (!email) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
    const { account } = await deps.accounts.ensureAccount(email);
    if (account.role !== "admin") {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    return null;
  }

  return { requireAdmin, breakGlassOk, requestEmail };
}
