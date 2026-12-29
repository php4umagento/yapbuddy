import { betterAuth } from "better-auth";
import { magicLink } from "better-auth/plugins";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import type { Env } from "@yapbuddy/config";
import type { Db } from "../db/client.js";
import * as authSchema from "../db/auth-schema.js";
import { accounts } from "../db/schema.js";
import { sendMagicLinkEmail } from "./mail.js";
import type { AccountService } from "../services/accounts.js";
import { selfHostLocked } from "./selfhost.js";

function adminEmailSet(env: Env): Set<string> {
  return new Set(
    (env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function createBetterAuth(opts: {
  env: Env;
  db: Db;
  accounts: AccountService;
}) {
  const { env, db, accounts: accountService } = opts;
  const baseURL = env.APP_URL.replace(/\/$/, "");
  const locked = selfHostLocked(env);

  const auth = betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: `${baseURL}/api/auth`,
    trustedOrigins: env.NODE_ENV === "production" ? [baseURL] : [baseURL, "http://localhost:3010", "http://127.0.0.1:3010"],
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: authSchema.user,
        session: authSchema.session,
        account: authSchema.account,
        verification: authSchema.verification,
      },
    }),
    // Self-host: password login for the bootstrapped owner.
    // Public /sign-up/email is blocked in createApi when locked; bootstrap uses auth.api.signUpEmail.
    // Hosted: magic link remains the primary path; password stays off.
    emailAndPassword: {
      enabled: locked || env.DEPLOY_MODE === "selfhosted",
      disableSignUp: false,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    plugins: [
      magicLink({
        // Self-host owner-only: existing users only. Hosted may still create via magic link.
        disableSignUp: locked,
        sendMagicLink: async ({ email, url }) => {
          const known = await db
            .select({ id: authSchema.user.id })
            .from(authSchema.user)
            .where(eq(authSchema.user.email, email.trim().toLowerCase()))
            .limit(1);
          await sendMagicLinkEmail(env, { to: email, url, isNew: known.length === 0 });
        },
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            const email = user.email.toLowerCase();
            const { account } = await accountService.ensureAccount(email);
            // Self-host owner (only creatable via bootstrap) and ADMIN_EMAILS → admin.
            const want = locked || adminEmailSet(env).has(email) ? "admin" : "user";
            if (account.role !== want) {
              await db.update(accounts).set({ role: want }).where(eq(accounts.id, account.id));
            }
          },
        },
      },
    },
  });

  return auth;
}

export type YapBuddyAuth = ReturnType<typeof createBetterAuth>;
