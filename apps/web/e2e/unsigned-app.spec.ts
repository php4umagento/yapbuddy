import { expect, test } from "@playwright/test";

async function mockSelfHostRepo(page: import("@playwright/test").Page, size: number) {
  await page.route("https://api.github.com/repos/php4umagento/yapbuddy", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ size }),
    });
  });
}

test("unsigned Talk, Devices and Flash ask for Account instead of leaking API errors", async ({ page }) => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, "Set PLAYWRIGHT_BASE_URL to run e2e");
  await page.route("**/api/persona", async (route) => {
    await route.fulfill({ status: 401, contentType: "application/json", body: '{"error":"auth_required"}' });
  });

  for (const path of ["/talk", "/devices", "/setup/flash"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Sign in to continue" })).toBeVisible();
    await expect(page.getByText('401 {"error":"auth_required"}')).toHaveCount(0);
    await expect(page.getByText("Could not check hosted consents")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Go to Account" })).toHaveAttribute(
      "href",
      `/account?mode=create&next=${encodeURIComponent(path)}`,
    );
  }
});

test("self-host page does not send customers to an empty public repository", async ({ page }) => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, "Set PLAYWRIGHT_BASE_URL to run e2e");
  await mockSelfHostRepo(page, 0);
  await page.goto("/self-host");
  await expect(page.getByRole("heading", { name: "The public files are not up yet" })).toBeVisible();
  await expect(page.getByText("git clone ...")).toHaveCount(0);
  await expect(page.locator("code").filter({ hasText: "git clone https://github.com/php4umagento/yapbuddy.git" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Get the files" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "App" })).toHaveCount(0);
});

test("published self-host files offer clone, ZIP and docs on the visitor's own server", async ({ page }) => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, "Set PLAYWRIGHT_BASE_URL to run e2e");
  await mockSelfHostRepo(page, 42);
  await page.goto("/self-host");
  await expect(page.getByRole("link", { name: "Get the files" }).first()).toHaveAttribute(
    "href",
    "https://github.com/php4umagento/yapbuddy",
  );
  await expect(page.locator("code").filter({ hasText: "git clone https://github.com/php4umagento/yapbuddy.git" })).toBeVisible();
  await expect(page.getByText("These pages live on your own YapBuddy server")).toBeVisible();
});
