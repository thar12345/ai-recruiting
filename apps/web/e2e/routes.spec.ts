import { expect, test } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";

test("health endpoint exposes the shallow liveness contract", async ({
  request,
}) => {
  const response = await request.get("/api/health");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/json");
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(await response.json()).toEqual({ status: "ok" });

  const unsupportedMethod = await request.post("/api/health");

  expect(unsupportedMethod.status()).toBe(405);
});

authenticatedTest(
  "unknown routes render the accessible localized not-found page",
  async ({ page }, testInfo) => {
    const response = await page.goto("/does-not-exist");

    expect(response?.status()).toBe(404);
    await expect(page).toHaveTitle(
      englishMessages.AppState.notFound.documentTitle,
    );
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: englishMessages.AppState.notFound.title,
      }),
    ).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex",
    );
    await expectNoAccessibilityViolations({
      attachmentName: "not-found-axe-results",
      page,
      testInfo,
    });

    await page
      .getByRole("link", { name: englishMessages.AppState.notFound.home })
      .click();

    await expect(page).toHaveURL("/roles");
  },
);

for (const path of [
  "/dev/design-system",
  "/dev/design-system/chat",
  "/dev/design-system/internal",
]) {
  test(`${path} is unavailable in production`, async ({ request }) => {
    const response = await request.get(path);

    expect(response.status()).toBe(404);
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(await response.text()).toBe("");
  });
}
