import { expect, test } from "@playwright/test";

test.skip(!process.env.PLAYWRIGHT_BASE_URL, "Set PLAYWRIGHT_BASE_URL to run e2e");

for (const [locale, width] of [["en", 1200], ["pl", 360], ["es", 360], ["fr", 360], ["hi", 360]] as const) {
  test(`per-Stick memory and erasure confirmation in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(lang => localStorage.setItem("yapbuddy_locale", lang), locale);
    const original = { mode: "shared", revision: "a".repeat(64) };
    const profile = {
      mode: "independent", revision: "b".repeat(64), animal: "fox",
      gender: "female", speakingLanguage: "pl", tone: "kind", timeZone: "Europe/Warsaw",
    };
    const writes: unknown[] = [];
    let independent = false;
    await page.route("**/api/**", route => {
      const request = route.request();
      switch (new URL(request.url()).pathname) {
        case "/api/config/public":
          return route.fulfill({ json: { waitlistMode: false, hostedCapabilities: true } });
        case "/api/persona":
          return route.fulfill({ json: { persona: {
            animal: "cat", gender: "male", speakingLanguage: "en-GB", tone: "funny",
          } } });
        case "/api/clients":
          return route.fulfill({ json: { clients: [{
            id: "stick1", kind: "stick", name: "Desk Buddy", status: "active", online: true,
            hostedLimits: true, plus: true, monthlyUsed: 2, independent,
            memorySettings: independent ? profile : original,
          }] } });
        case "/api/clients/stick1/memory":
          writes.push(request.postDataJSON());
          independent = request.postDataJSON().mode === "independent";
          return route.fulfill({ json: { ok: true } });
        default:
          return route.fulfill({ json: {} });
      }
    });

    await page.goto("/devices?tab=sticks");
    const form = page.locator("form").filter({ has: page.locator('input[value="independent"]') });
    await form.locator('input[value="independent"]').check();
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    const selectedFill = await form.locator('label:has(input[value="independent"])').evaluate(
      label => getComputedStyle(label).backgroundColor,
    );
    await expect(form.locator('label:has(input[value="shared"])')).not.toHaveCSS("background-color", selectedFill);
    const fox = form.locator('label:has(input[value="fox"])');
    await fox.click();
    await expect(fox).toHaveCSS("background-color", selectedFill);
    for (const [index, value] of ["pl", "female", "Europe/Warsaw", "kind"].entries()) {
      await form.getByRole("combobox").nth(index).selectOption(value);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const save = form.locator('button[type="submit"]');
    await save.click();
    await expect(form.getByRole("status")).toBeVisible();
    expect(writes).toEqual([{
      mode: "independent", revision: original.revision, characterId: "fox_pl_female", tone: "kind", timeZone: "Europe/Warsaw",
    }]);
    await form.locator('input[value="shared"]').check();
    await expect(save).toBeDisabled();
    await form.locator('button[type="button"]').click();
    await expect(form.locator('input[value="independent"]')).toBeChecked();
    expect(writes).toHaveLength(1);
    await form.locator('input[value="shared"]').check();
    await form.getByRole("checkbox").check();
    await save.click();
    await expect(form.getByRole("status")).toBeVisible();
    expect(writes[1]).toEqual({ mode: "shared", revision: profile.revision, confirmErase: true });
  });
}
