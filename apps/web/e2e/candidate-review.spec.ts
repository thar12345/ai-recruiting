import { expect, type Page } from "@playwright/test";
import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";
import { expectNoAccessibilityViolations } from "./accessibility";
import {
  createSourcingFixture,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const review = englishMessages.Product.Role.review;
const spec = Object.freeze({
  filters: Object.freeze([
    {
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Engineer"]),
    },
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

async function requestRun(page: Page, buttonName: string): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: buttonName, exact: true }).click();
  expect((await actionResponse).ok()).toBe(true);
}

test("opens a completed run as pinned saved profiles across the whole run", async ({
  page,
  syntheticSession,
}, testInfo) => {
  test.setTimeout(120_000);
  const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
  await seedSourcingStrategy(
    fixture.roleId,
    syntheticSession.ids.memberId,
    spec,
    "Engineer",
    "No ranking criteria yet.",
  );
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
  await requestRun(page, sourcing.run.run);
  const rows: SourcingRunResultFixtureRow[] = Array.from(
    { length: 55 },
    (_, index) => ({
      currentCompanyName:
        index === 0
          ? "A Company With A Deliberately Long Name For Narrow Reflow"
          : "Acme",
      currentTitle: index === 0 ? "Principal Engineer" : "Engineer",
      employment: {
        current: [
          {
            employerName: "Acme",
            title: "Engineer",
            startDate: { precision: "month", value: "2023-03" },
          },
        ],
        past: [
          {
            employerName: "Previous",
            title: "Engineer II",
            startDate: { precision: "year", value: "2020" },
            endDate: { precision: "month", value: "2023-02" },
          },
        ],
      },
      fullName:
        index === 0
          ? "Alexandra A Very Long Candidate Name"
          : `Candidate ${index + 1}`,
      headline: "Saved provider headline",
      linkedinUrl: `https://www.linkedin.com/in/pro-265-${index + 1}`,
      location: "Toronto, Canada",
      photoUrl:
        index === 0
          ? "https://images.example.test/alexandra.jpg"
          : index === 2
            ? "https://images.example.test/broken.jpg"
            : null,
      providerRank: index + 1,
      schools:
        index === 0
          ? [
              {
                name: "University of Toronto",
                startDate: { precision: "year", value: "2016" },
                endDate: { precision: "year", value: "2020" },
              },
            ]
          : [],
    }),
  );
  const completed = await settleQueuedSourcingRun(fixture.roleId, rows);
  await page.route("https://images.example.test/**", (route) => {
    if (route.request().url().endsWith("/broken.jpg")) return route.abort();
    return route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#96704f"/></svg>',
    });
  });
  await page.goto(`/roles/${fixture.roleId}/sourcing?run=${completed.runId}`);
  await page.getByRole("link", { name: /Review/u }).click();
  await expect(page).toHaveURL(new RegExp(`run=${completed.runId}&candidate=`));
  await expect(
    page.getByRole("heading", { name: rows[0]!.fullName }),
  ).toBeFocused();
  const pinnedProfileUrl = page.url();
  await expect(
    page.locator('img[src="https://images.example.test/alexandra.jpg"]'),
  ).toBeVisible();
  expect(
    await page
      .locator('img[src="https://images.example.test/alexandra.jpg"]')
      .evaluate(
        (image: HTMLImageElement) => image.complete && image.naturalWidth > 0,
      ),
  ).toBe(true);
  await page.screenshot({
    path: "/tmp/pro-265-candidate-review-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 320, height: 900 });
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await expectNoAccessibilityViolations({
    attachmentName: "candidate-review-mobile-axe-results",
    page,
    testInfo,
  });
  await page.screenshot({
    path: "/tmp/pro-265-candidate-review-320.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page
    .getByRole("link", { name: review.navigation.next, exact: true })
    .click();
  await expect(page.getByText("C2", { exact: true })).toBeVisible();
  await page
    .getByRole("link", { name: review.navigation.next, exact: true })
    .click();
  await expect(page.getByText("C3", { exact: true })).toBeVisible();
  for (let index = 3; index <= 50; index += 1) {
    await page
      .getByRole("link", { name: review.navigation.next, exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: `Candidate ${index + 1}`,
        exact: true,
      }),
    ).toBeFocused();
  }
  await expect(
    page.getByRole("heading", { name: "Candidate 51" }),
  ).toBeFocused();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Candidate 51" }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Candidate 50" }),
  ).toBeVisible();
  await page.goto(pinnedProfileUrl);
  const exit = page.getByRole("link", { name: /Exit Run/u });
  await expect(exit).toHaveAttribute(
    "href",
    `/roles/${fixture.roleId}/sourcing?run=${completed.runId}`,
  );
  await exit.click();
  await expect(
    page.getByRole("link", { name: sourcing.results.pagination.next }),
  ).toHaveAttribute("href", new RegExp(`run=${completed.runId}`));
  await requestRun(page, sourcing.run.runAgain);
  await settleQueuedSourcingRun(fixture.roleId, [
    {
      ...rows[0]!,
      fullName: "Newer mutable person name",
      headline: "Newer mutable headline",
    },
  ]);
  await page.goto(pinnedProfileUrl);
  await expect(
    page.getByRole("heading", { name: rows[0]!.fullName }),
  ).toBeVisible();
  await expect(page.getByText("Newer mutable headline")).toHaveCount(0);
});
