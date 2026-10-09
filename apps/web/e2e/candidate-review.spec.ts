import { expect, type Page } from "@playwright/test";
import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";
import { expectNoAccessibilityViolations } from "./accessibility";
import {
  createSourcingFixture,
  readCandidateReviewReadFootprint,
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
      profileSchemaVersion: index < 2 ? 3 : index === 2 ? 1 : 2,
      schools:
        index === 0
          ? [
              {
                degree: "Master of Applied Science",
                degreeTruncated: false,
                description:
                  "Robotics research lab\n<a href='https://untrusted.example'>Engineering society</a>",
                descriptionTruncated: true,
                location: "Toronto, Ontario, Canada",
                locationTruncated: false,
                name: "University of Toronto",
                startDate: { precision: "year", value: "2016" },
                endDate: { precision: "year", value: "2020" },
              },
            ]
          : [],
    }),
  );
  const completed = await settleQueuedSourcingRun(fixture.roleId, rows);
  const readFootprintBefore = await readCandidateReviewReadFootprint(
    fixture.roleId,
  );
  await page.route("https://images.example.test/**", (route) => {
    if (route.request().url().endsWith("/broken.jpg")) return route.abort();
    return route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#96704f"/></svg>',
    });
  });
  await page.goto(`/roles/${fixture.roleId}/sourcing?run=${completed.runId}`);
  // The results footer no longer links into the review screen (PRO-329);
  // the unfinished-reviews list still does.
  await page
    .getByRole("link", { name: /Resume review/u })
    .first()
    .click();
  await expect(page).toHaveURL(
    new RegExp(`run=${completed.runId}&pass=pending&candidate=`),
  );
  await expect(
    page.getByRole("heading", { name: rows[0]!.fullName }),
  ).toBeFocused();
  await expect(
    page.getByText("Degree: Master of Applied Science"),
  ).toBeVisible();
  await expect(
    page.getByText("Location: Toronto, Ontario, Canada"),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Robotics research lab\n<a href='https://untrusted.example'>Engineering society</a>",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Engineering society" }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Saved source text was shortened by Provena."),
  ).toBeVisible();
  const pinnedProfileUrl = page.url();
  await expect(
    page.locator('img[src="https://images.example.test/alexandra.jpg"]'),
  ).toBeVisible();
  await expect(
    page.locator('img[src="https://images.example.test/alexandra.jpg"]'),
  ).toHaveAttribute("referrerpolicy", "no-referrer");
  expect(
    await page
      .locator('img[src="https://images.example.test/alexandra.jpg"]')
      .evaluate(
        (image: HTMLImageElement) => image.complete && image.naturalWidth > 0,
      ),
  ).toBe(true);
  await page.screenshot({
    path: "/tmp/pro-269-candidate-review-desktop.png",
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
    path: "/tmp/pro-269-candidate-review-320.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page
    .getByRole("link", { name: review.navigation.next, exact: true })
    .click();
  await expect(page.getByText("C2", { exact: true })).toBeVisible();
  await expect(
    page.getByText("No schools were present in this saved search profile."),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Degree, location, and school description details were not saved in this older profile.",
    ),
  ).toHaveCount(0);
  await page
    .getByRole("link", { name: review.navigation.next, exact: true })
    .click();
  await expect(page.getByText("C3", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "Degree, location, and school description details were not saved in this older profile.",
    ),
  ).toBeVisible();
  await page.screenshot({
    path: "/tmp/pro-269-candidate-review-legacy.png",
    fullPage: true,
  });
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
  expect(await readCandidateReviewReadFootprint(fixture.roleId)).toEqual(
    readFootprintBefore,
  );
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

test("finishes a pending pass, bounds re-Skip, and resumes an older 50-plus run", async ({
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
  const olderRows: SourcingRunResultFixtureRow[] = Array.from(
    { length: 52 },
    (_, index) => ({
      currentCompanyName: "Older Run Co",
      currentTitle: "Engineer",
      fullName: `Older Candidate ${index + 1}`,
      headline: "Older saved profile",
      linkedinUrl: `https://www.linkedin.com/in/pro-268-older-${index + 1}`,
      providerRank: index + 1,
    }),
  );
  const older = await settleQueuedSourcingRun(fixture.roleId, olderRows);
  await page.goto(`/roles/${fixture.roleId}/sourcing?run=${older.runId}`);
  await requestRun(page, sourcing.run.runAgain);
  const currentRows: SourcingRunResultFixtureRow[] = Array.from(
    { length: 3 },
    (_, index) => ({
      currentCompanyName: "Current Run Co",
      currentTitle: "Engineer",
      fullName: `Deferred Candidate ${index + 1}`,
      headline: "Current saved profile",
      linkedinUrl: `https://www.linkedin.com/in/pro-268-current-${index + 1}`,
      providerRank: index + 1,
    }),
  );
  const current = await settleQueuedSourcingRun(fixture.roleId, currentRows);
  await page.goto(`/roles/${fixture.roleId}/sourcing?run=${current.runId}`);
  await page
    .getByRole("link", { name: /Resume review/u })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Deferred Candidate 1" }),
  ).toBeFocused();
  await page.screenshot({
    path: "/tmp/pro-268-review-pending.png",
    fullPage: true,
  });

  for (let index = 1; index <= 3; index += 1) {
    await page.getByRole("button", { name: review.skip.action }).click();
    if (index < 3) {
      await expect(
        page.getByRole("heading", { name: `Deferred Candidate ${index + 1}` }),
      ).toBeFocused();
    }
  }
  await expect(
    page.getByRole("heading", { name: review.finish.pendingCompleteTitle }),
  ).toBeFocused();
  await expect(
    page.getByRole("link", { name: "Review skipped (3)" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Review skipped (3)" }).click();
  await expect(
    page.getByRole("heading", { name: "Deferred Candidate 1" }),
  ).toBeFocused();
  await page.getByRole("button", { name: review.skip.action }).click();
  await expect(
    page.getByRole("heading", { name: "Deferred Candidate 2" }),
  ).toBeFocused();
  await page.getByRole("button", { name: review.approval.approve }).click();
  await expect(
    page.getByRole("heading", { name: "Deferred Candidate 3" }),
  ).toBeFocused();
  await page.getByRole("button", { name: review.skip.action }).click();
  await expect(
    page.getByRole("heading", { name: review.finish.skippedPassTitle }),
  ).toBeFocused();
  await expect(
    page.getByRole("link", { name: "Review skipped (2)" }),
  ).toBeVisible();
  const skippedFinishUrl = page.url();
  await page.reload();
  await expect(page).toHaveURL(skippedFinishUrl);
  await expect(
    page.getByRole("heading", { name: review.finish.skippedPassTitle }),
  ).toBeFocused();
  await page.setViewportSize({ width: 320, height: 900 });
  const overflow = await page
    .locator('[data-slot="sidebar-inset"]')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await expectNoAccessibilityViolations({
    attachmentName: "skip-review-finish-mobile-axe-results",
    page,
    testInfo,
  });
  await page.screenshot({
    path: "/tmp/pro-268-review-skipped-pass-finished.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.getByRole("link", { name: review.finish.exit }).click();
  const olderItem = page
    .getByRole("listitem")
    .filter({ hasText: "Run 1" })
    .filter({ hasText: "52 pending · 0 skipped" });
  await expect(olderItem).toBeVisible();
  await olderItem
    .getByRole("link", { name: sourcing.reviewRuns.resume })
    .click();
  await expect(page).toHaveURL(new RegExp(`run=${older.runId}`));
  await expect(
    page.getByRole("heading", { name: "Older Candidate 1" }),
  ).toBeFocused();
});
