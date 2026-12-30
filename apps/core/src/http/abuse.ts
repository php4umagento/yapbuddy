import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { abuse } from "../util/abuse.js";

export function guardApi(key: (c: Context) => string): MiddlewareHandler {
  return async (c, next) => {
    const path = c.req.path;
    if (path === "/api/ota/bin" || path === "/api/billing/stripe-webhook") return next();
    const ip = key(c);
    const retry = abuse.retryAfter(ip);
    if (retry) {
      c.header("Retry-After", String(retry));
      c.header("Cache-Control", "no-store");
      return c.json({ error: "temporarily_blocked" }, 429);
    }

    // Map only request JSON syntax failures to 400. Leave server-side parsing errors alone.
    const json = c.req.json.bind(c.req);
    c.req.json = async <T>() => {
      try {
        return await json<T>();
      } catch (error) {
        if (error instanceof SyntaxError) {
          throw new HTTPException(400, { res: c.json({ error: "invalid_json" }, 400) });
        }
        throw error;
      }
    };
    await next();
    const status = c.res.status;
    if (status === 400 || status === 413 || status === 422) {
      abuse.record(ip, "malformed", "http");
    } else if (status === 401) {
      // Session probes and background allowance polling may continue after sign-out.
      if (path !== "/api/auth/get-session" && !(path === "/api/billing/usage" && c.req.method === "GET")) {
        abuse.record(ip, "unauthorized", "http");
      }
    } else if (status === 403 && /^\/api\/(admin|owner|auth)\//.test(path)) {
      abuse.record(ip, "unauthorized", "http");
    }
  };
}
