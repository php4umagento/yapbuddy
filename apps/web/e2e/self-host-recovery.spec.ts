import { expect, test } from "@playwright/test";

test("self-host recovery links stay on this server", async ({ page }) => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, "Set PLAYWRIGHT_BASE_URL to run e2e");
  await page.goto("/self-host");
  await expect(page.getByRole("heading", { name: "Manage your YapBuddy server" })).toBeVisible();
  for (const path of ["/account", "/server", "/talk", "/setup/flash", "/devices"]) {
    await expect(page.locator(`article a[href="${path}"]`)).toBeVisible();
  }
  for (const command of ["./yapbuddy wizard", "./yapbuddy seal", "./yapbuddy flash", "./yapbuddy doctor"]) {
    await expect(page.getByText(command, { exact: true })).toBeVisible();
  }
});
