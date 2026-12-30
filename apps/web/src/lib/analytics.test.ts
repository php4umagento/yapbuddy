import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const analytics = /googletagmanager|google-analytics|plausible\.io|posthog|umami|hotjar|segment\.com|cloudflareinsights/i;

it("does not load third-party analytics in the web app", () => {
  const hits: string[] = [];
  for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!/\.(tsx?|css|html)$/.test(name) || name.endsWith(".test.ts")) continue;
    const text = readFileSync(resolve(root, name), "utf8");
    if (analytics.test(text)) hits.push(name);
  }
  expect(hits).toEqual([]);
});
