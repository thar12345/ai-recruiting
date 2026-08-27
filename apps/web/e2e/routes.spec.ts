import { expect, test } from "@playwright/test";

import englishMessages from "../messages/en.json";
import spanishMessages from "../messages/es.json";
import { localeCookieName } from "../src/i18n/config";
import { expectNoAccessibilityViolations } from "./accessibility";
import { requireProjectBaseUrl } from "./project";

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

test("unknown routes render the accessible localized not-found page", async ({
  page,
}, testInfo) => {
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

  await expect(page).toHaveURL("/");
});

test("unknown routes preserve the Spanish locale on the return journey", async ({
  context,
  page,
}, testInfo) => {
  await context.addCookies([
    {
      name: localeCookieName,
      value: "es",
      url: requireProjectBaseUrl(testInfo),
    },
  ]);

  const response = await page.goto("/does-not-exist-in-spanish");

  expect(response?.status()).toBe(404);
  await expect(page).toHaveTitle(
    spanishMessages.AppState.notFound.documentTitle,
  );
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: spanishMessages.AppState.notFound.title,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(spanishMessages.AppState.notFound.description),
  ).toBeVisible();
  await expectNoAccessibilityViolations({
    attachmentName: "not-found-spanish-axe-results",
    page,
    testInfo,
  });

  await page
    .getByRole("link", { name: spanishMessages.AppState.notFound.home })
    .click();

  await expect(page).toHaveURL("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.getByText(spanishMessages.HomePage.status)).toBeVisible();
});

for (const path of ["/dev/design-system", "/dev/design-system/internal"]) {
  test(`${path} is unavailable in production`, async ({ request }) => {
    const response = await request.get(path);

    expect(response.status()).toBe(404);
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(await response.text()).toBe("");
  });
}
