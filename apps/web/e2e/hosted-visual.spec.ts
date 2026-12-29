import { expect, test } from "@playwright/test";

test.skip(!process.env.PLAYWRIGHT_BASE_URL, "Set PLAYWRIGHT_BASE_URL to run e2e");

const hosted = { deployMode: "hosted", hostedCapabilities: true };

test("signup feedback is readable at 320px for validation, success and server errors", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.route("**/api/config/public", route =>
    route.fulfill({ json: { ...hosted, waitlistMode: true, auth: { magicLink: true } } }));
  await page.route("**/api/auth/get-session", route => route.fulfill({ json: null }));
  await page.route(/\/api\/(?:persona|billing\/usage)$/, route =>
    route.fulfill({ status: 401, json: { error: "auth_required" } }));

  let attempts = 0;
  await page.route("**/api/auth/sign-in/magic-link", route => {
    attempts += 1;
    if (attempts === 1) return route.fulfill({ json: { status: true } });
    return route.fulfill({
      status: attempts === 2 ? 429 : 503,
      json: { error: "private_server_detail".repeat(30) },
    });
  });

  await page.goto("/account?mode=create&buddy=cat");
  const card = page.locator(".account-signin");
  const send = card.getByRole("button", { name: "Send magic link" });
  await card.getByRole("textbox", { name: "Email" }).fill("hosted-visual@example.test");
  await send.click();
  await expect(card.getByRole("alert")).toContainText("Confirm your age");
  expect(attempts).toBe(0);
  for (const consent of await card.getByRole("checkbox").all()) await consent.check();

  await send.click();
  await expect(card.getByRole("status")).toHaveText("Check your inbox for the sign-in link.");
  await expect(card.getByRole("status")).toHaveClass(/\bis-ok\b/);
  await send.click();
  await expect(card.getByRole("alert")).toHaveText("Too many tries from this network. Try again later.");
  await send.click();
  await expect(card.getByRole("alert")).toContainText("Couldn’t send the sign-in link.");
  await expect(card.getByRole("alert")).toHaveClass(/\bis-error\b/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("the hosted signup action follows Core across sales and waitlist modes", async ({ page }) => {
  let waitlistMode = true;
  const plans = [
    { key: "standard-month", amounts: { usd: 1500 } },
    { key: "standard-year", amounts: { usd: 15000 } },
    { key: "plus-month", amounts: { usd: 2500 } },
    { key: "plus-year", amounts: { usd: 25000 } },
  ];
  await page.route("**/api/config/public", route =>
    route.fulfill({ json: { ...hosted, waitlistMode, plans: waitlistMode ? [] : plans } }));
  await page.addInitScript(() => sessionStorage.setItem("yapbuddy_waitlist_mode", "0"));

  await page.goto("/");
  const sales = page.locator(".spot-order button");
  await expect(page.locator(".spot-order a[href='#waitlist']")).toBeVisible();
  await expect(page.locator("#waitlist")).toBeVisible();
  await expect(sales).toHaveCount(0);
  await page.goto("/pricing");
  await expect(page.locator("a[href='/#waitlist']").first()).toBeVisible();

  waitlistMode = false;
  await page.goto("/");
  await expect(page.locator("#waitlist")).toHaveCount(0);
  await sales.click();
  await expect(page.locator("dialog[open] a")).toHaveAttribute("href", "/account?mode=create&buddy=cat");
  await page.goto("/pricing");
  await expect(page.locator('a[href^="/account?mode=create&tier=standard"]')).toBeVisible();
  await expect(page.locator('a[href^="/account?mode=create&tier=plus"]')).toBeVisible();
  await expect(page.locator("a[href='/#waitlist']")).toHaveCount(0);
});

test("device tabs only fade while more tabs are offscreen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.route("**/api/config/public", route =>
    route.fulfill({ json: hosted }));
  await page.route("**/api/persona", route =>
    route.fulfill({ json: { persona: { animal: "cat", gender: "male", speakingLanguage: "en-GB" } } }));
  await page.route("**/api/auth/get-session", route => route.fulfill({ json: null }));
  await page.route("**/api/clients", route => route.fulfill({ json: { clients: [] } }));

  await page.goto("/devices");
  const tabs = page.getByRole("tablist");
  await expect(tabs.getByRole("tab", { name: "Sessions" })).toBeAttached();
  await expect(tabs).toHaveAttribute("data-can-scroll-forward", "");
  await tabs.getByRole("tab", { name: "Pair" }).press("End");
  await expect(tabs.getByRole("tab", { name: "Sessions" })).toBeFocused();
  await expect(tabs.getByRole("tab", { name: "Sessions" })).toHaveAttribute("aria-selected", "true");
  await expect(tabs).toHaveCSS("mask-image", "none");
  await tabs.getByRole("tab", { name: "Sessions" }).press("Home");
  await expect(tabs).toHaveAttribute("data-can-scroll-forward", "");
  await page.setViewportSize({ width: 620, height: 700 });
  await expect(tabs).toHaveCSS("mask-image", "none");
});

test("Account highlights the current page and selected character and direction", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.route("**/api/**", route => {
    switch (new URL(route.request().url()).pathname) {
      case "/api/config/public":
        return route.fulfill({ json: hosted });
      case "/api/auth/get-session":
        return route.fulfill({ json: null });
      case "/api/persona":
        return route.fulfill({ json: { persona: {
          displayName: "Desk Buddy", animal: "cat", gender: "male", speakingLanguage: "en-GB",
          tone: "funny", quietHours: { start: "21:00", end: "07:00", tz: "UTC" },
          brainBackend: "webhook", brainDirection: "one_way", onboardingStatus: "skipped",
        } } });
      case "/api/billing/usage":
        return route.fulfill({ json: {
          ...hosted, ageAttested: true, legalAccepted: true, cloudAiConsented: true,
          usage: { allowed: true, plan: "subscriber", tier: "plus" },
        } });
      case "/api/account/agent":
        return route.fulfill({ json: {
          brainBackend: "webhook", brainDirection: "one_way", webhookUrl: "",
          configured: { pipedream: false }, pluginOnline: { openclaw: false, hermes: false },
          pipedreamClientId: "", pipedreamProjectId: "", pipedreamEnvironment: "development",
        } });
      default:
        return route.fulfill({ json: { clients: [], entries: [] } });
    }
  });

  await page.goto("/account");
  const current = page.locator(".nav-app").getByRole("link", { name: "Account" });
  await expect(current).toHaveAttribute("aria-current", "page");
  await expect(current).toHaveCSS("text-decoration-line", "underline");
  await page.getByRole("button", { name: "Change animal / language" }).click();
  const dialog = page.getByRole("dialog");
  const cat = dialog.getByRole("option", { name: "cat", exact: true });
  const fox = dialog.getByRole("option", { name: "fox", exact: true });
  await expect(cat).toHaveAttribute("aria-selected", "true");
  const selectedFill = await cat.evaluate(card => getComputedStyle(card).backgroundColor);
  const unselectedFill = await fox.evaluate(card => getComputedStyle(card).backgroundColor);
  expect(selectedFill).not.toBe(unselectedFill);
  await fox.click();
  await expect(fox).toHaveAttribute("aria-selected", "true");
  await expect(fox).toHaveCSS("background-color", selectedFill);
  await expect(cat).toHaveCSS("background-color", unselectedFill);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).last().click();
  await page.getByRole("tab", { name: "Brain" }).click();
  const oneWay = page.getByRole("radio", { name: /One-way/ });
  const twoWay = page.getByRole("radio", { name: /Two-way/ });
  await expect(oneWay).toBeChecked();
  await expect(oneWay.locator("..")).toHaveCSS("background-color", selectedFill);
  await twoWay.check();
  await expect(twoWay.locator("..")).toHaveCSS("background-color", selectedFill);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("the homepage sound control distinguishes on and off", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/");
  const sound = page.getByRole("button", { name: "Sound", exact: true });
  await expect(sound).toHaveAttribute("aria-pressed", "true");
  const onFill = await sound.evaluate(button => getComputedStyle(button).backgroundColor);
  await sound.click();
  await expect(sound).toHaveAttribute("aria-pressed", "false");
  await expect(sound).not.toHaveCSS("background-color", onFill);
  await page.reload();
  await expect(sound).toHaveAttribute("aria-pressed", "false");
  await sound.click();
  await expect(sound).toHaveCSS("background-color", onFill);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("Talk highlights the prompt while a reply is pending", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const usage = {
    allowed: true, plan: "subscriber", dayLimit: 120, dayRemaining: 90,
    periodLimit: 650, periodRemaining: 500,
  };
  await page.route("**/api/**", route => route.fulfill({ json: {
    ...hosted, ageAttested: true, legalAccepted: true, cloudAiConsented: true, usage,
    persona: { animal: "cat", gender: "male", speakingLanguage: "en-GB", onboardingStatus: "skipped" },
  } }));
  let sendIdle: (() => void) | undefined;
  await page.routeWebSocket(/.*/, socket => {
    socket.onMessage(message => {
      if (typeof message !== "string") return;
      const { type } = JSON.parse(message) as { type: string };
      if (type === "session.hello") socket.send(JSON.stringify({ type: "session.welcome", usage }));
      if (type === "ask.text") {
        sendIdle = () => socket.send(JSON.stringify({ type: "face.state", state: "idle" }));
      }
    });
  });
  await page.goto("/talk");
  await expect(page.locator(".talk-meta")).toContainText("500/650");
  const prompt = page.getByRole("button", { name: "Who are you?", exact: true });
  const idleFill = await prompt.evaluate(button => getComputedStyle(button).backgroundColor);
  await prompt.click();
  await expect(prompt).toHaveAttribute("aria-busy", "true");
  await expect(prompt).not.toHaveCSS("background-color", idleFill);
  await expect.poll(() => Boolean(sendIdle)).toBe(true);
  await prompt.hover();
  sendIdle?.();
  await expect(prompt).not.toHaveAttribute("aria-busy", "true");
  await expect(prompt).toHaveCSS("background-color", idleFill);
});
