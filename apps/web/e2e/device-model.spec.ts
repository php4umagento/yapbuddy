import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "@playwright/test";

// Playwright loads specs as CJS; @yapbuddy/protocol is ESM-only, so read the source catalog directly.
type Model = { displayName: string; chipFamily: string; default?: boolean };
const catalog = JSON.parse(
  readFileSync(join(__dirname, "../../../firmware/products.json"), "utf8"),
) as Record<string, Model>;
const DEFAULT_DEVICE_MODEL = Object.keys(catalog).find((k) => catalog[k]!.default)!;
const def = catalog[DEFAULT_DEVICE_MODEL]!;
const webFlashManifestPath = (model: string) => `/firmware/${model}/manifest.json`;

test.beforeEach(async ({ page }) => {
  await page.route("**/api/persona", route => route.fulfill({ json: {} }));
});

async function pickDefaultBoard(page: import("@playwright/test").Page) {
  const pick = page.getByTestId("flash-device-pick");
  await expect(pick).toBeVisible();
  await pick.getByRole("radio", { name: new RegExp(def.displayName) }).click();
}

test.describe("device model on /setup/flash", () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, "Set PLAYWRIGHT_BASE_URL to run e2e");

  test("shows an unsupported-browser warning before USB setup", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "serial", { value: undefined });
    });
    await page.goto("/setup/flash");
    await expect(page.getByTestId("flash-browser-warning")).toContainText("desktop Chrome or Edge");
    await expect(page.getByRole("button", { name: /Check device on USB/i })).toBeDisabled();
    await pickDefaultBoard(page);
    await expect(page.getByTestId("flash-model")).toContainText(def.displayName);
    await expect(page.locator("esp-web-install-button")).toHaveCount(0);
  });

  test("explains that USB setup needs HTTPS in an insecure context", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "isSecureContext", { value: false });
    });
    await page.goto("/setup/flash");
    await expect(page.getByTestId("flash-browser-warning")).toContainText("HTTPS");
  });

  test("names the board it flashes and loads that model's manifest", async ({ page }) => {
    const manifestReq = page.waitForRequest((r) => r.url().includes(webFlashManifestPath(DEFAULT_DEVICE_MODEL)));
    await page.goto("/setup/flash");
    await manifestReq;
    await pickDefaultBoard(page);
    await expect(page.getByTestId("flash-model")).toContainText(def.displayName);
    await expect(page.getByTestId("flash-model")).toContainText(def.chipFamily);
  });

  test("picking the default board shows Install firmware", async ({ page }) => {
    await page.goto("/setup/flash");
    await pickDefaultBoard(page);
    await expect(page.getByTestId("flash-model")).toContainText(def.displayName);
    await expect(page.locator(".flash-install button").first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("flash-browser-warning")).toHaveCount(0);
  });

  test("an unknown ?model= falls back to the default board, never a bogus manifest path", async ({ page }) => {
    const bogus: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/firmware/not-a-board/")) bogus.push(r.url());
    });
    const manifestReq = page.waitForRequest((r) => r.url().includes(webFlashManifestPath(DEFAULT_DEVICE_MODEL)));
    await page.goto("/setup/flash?model=not-a-board");
    await manifestReq;
    await pickDefaultBoard(page);
    await expect(page.getByTestId("flash-model")).toContainText(def.displayName);
    expect(bogus).toEqual([]);
  });

  test("the published manifest declares the model and its chip family", async ({ request }) => {
    const res = await request.get(webFlashManifestPath(DEFAULT_DEVICE_MODEL));
    test.skip(res.status() === 404, "No web-flash build on this host (run scripts/prepare-web-flash.sh)");
    const manifest = (await res.json()) as { deviceModel?: string; builds?: Array<{ chipFamily: string }> };
    expect(manifest.deviceModel).toBe(DEFAULT_DEVICE_MODEL);
    expect(manifest.builds?.map((b) => b.chipFamily)).toEqual([def.chipFamily]);
  });
});

/**
 * Fake Web Serial port: replies like Stick firmware on open (YBREADY…) and to YBINFO.
 * `info: null` = legacy firmware that ignores YBINFO.
 */
async function fakeSerial(page: import("@playwright/test").Page, cfg: { ready: string; info: string | null }) {
  await page.addInitScript((c) => {
    const enc = new TextEncoder();
    let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
    const port = {
      readable: new ReadableStream<Uint8Array>({ start: (k) => void (ctrl = k) }),
      writable: new WritableStream<Uint8Array>({
        write(chunk) {
          const line = new TextDecoder().decode(chunk).trim();
          if (line === "YBINFO" && c.info) ctrl?.enqueue(enc.encode(`${c.info}\n`));
        },
      }),
      open: async () => void ctrl?.enqueue(enc.encode(`[boot] log line\n${c.ready}\n`)),
      close: async () => undefined,
      setSignals: async () => undefined,
    };
    Object.defineProperty(navigator, "serial", {
      configurable: true,
      value: { requestPort: async () => port },
    });
  }, cfg);
}

test.describe("USB device check on /setup/flash", () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, "Set PLAYWRIGHT_BASE_URL to run e2e");

  const checkUsb = async (page: import("@playwright/test").Page) => {
    await page.goto("/setup/flash");
    await pickDefaultBoard(page);
    await page.getByRole("button", { name: /USB/ }).first().click();
  };

  test("matching board (model on YBREADY) keeps Install available", async ({ page }) => {
    await fakeSerial(page, { ready: `YBREADY model=${DEFAULT_DEVICE_MODEL} fw=0.3.101`, info: null });
    await checkUsb(page);
    await expect(page.getByTestId("flash-usb-ok")).toContainText(def.displayName, { timeout: 10_000 });
    await expect(page.getByTestId("flash-usb-mismatch")).toHaveCount(0);
    await expect(page.locator(".flash-install").first()).toBeVisible();
  });

  test("legacy firmware (bare YBREADY, no YBINFO reply) counts as the default board", async ({ page }) => {
    await fakeSerial(page, { ready: "YBREADY", info: null });
    await checkUsb(page);
    await expect(page.getByTestId("flash-usb-ok")).toContainText(def.displayName, { timeout: 10_000 });
  });

  test("a board this app doesn't know blocks Install", async ({ page }) => {
    await fakeSerial(page, { ready: "YBREADY", info: "YBINFO model=future-board fw=9.0.0" });
    await checkUsb(page);
    const banner = page.getByTestId("flash-usb-mismatch");
    await expect(banner).toContainText("future-board", { timeout: 10_000 });
    await expect(page.locator(".flash-install").first()).toBeHidden();
  });
});
