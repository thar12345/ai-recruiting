import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import englishMessages from "../messages/en.json";
import { approveCandidate } from "./candidate-decision";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { reviewCountsLine } from "./sourcing-review-locators";
import {
  createSourcingFixture,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const reviewRuns = sourcing.reviewRuns;
const decision = sourcing.results.decision;
const filters = sourcing.results.filters;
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

/** The old review route, which now only redirects (D19). */
function legacyReviewRoute(roleId: string, query: URLSearchParams): string {
  return `/roles/${roleId}/review` + `?${query.toString()}`;
}

function candidateRows(count: number): SourcingRunResultFixtureRow[] {
  return Array.from({ length: count }, (_, index) => ({
    currentCompanyName: "Acme",
    currentTitle: "Engineer",
    fullName: `Candidate ${index + 1}`,
    headline: "Saved provider headline",
    linkedinUrl: `https://www.linkedin.com/in/pro-332-${index + 1}`,
    providerRank: index + 1,
  }));
}

async function completedRun(page: Page, memberId: string, rowCount: number) {
  const fixture = await createSourcingFixture(memberId);
  const strategy = await seedSourcingStrategy(
    fixture.roleId,
    memberId,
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
  const run = await settleQueuedSourcingRun(
    fixture.roleId,
    candidateRows(rowCount),
  );
  return {
    roleId: fixture.roleId,
    runId: run.runId,
    strategyId: strategy.strategyId,
  };
}

test("lists an unfinished run as undecided and opens it on Decision = Undecided", async ({
  page,
  syntheticSession,
}, testInfo) => {
  test.setTimeout(120_000);
  const { roleId, runId, strategyId } = await completedRun(
    page,
    syntheticSession.ids.memberId,
    3,
  );
  await page.goto(`/roles/${roleId}/sourcing`);
  const card = page
    .locator('[data-slot="card"]')
    .filter({ hasText: reviewRuns.title });
  const reviewHref = `/roles/${roleId}/sourcing?thread=${strategyId}&run=${runId}&resultsReview=undecided`;
  await expect(card.getByText("3 undecided")).toBeVisible();
  await expect(
    card.getByRole("link", { name: "Review undecided · 3" }),
  ).toHaveAttribute("href", reviewHref);
  await expect(
    card.getByRole("link", { name: reviewRuns.results }),
  ).toHaveAttribute(
    "href",
    `/roles/${roleId}/sourcing?thread=${strategyId}&run=${runId}`,
  );
  await expect(
    page.getByRole("link", { name: /Resume review|Review skipped/u }),
  ).toHaveCount(0);

  await card.getByRole("link", { name: "Review undecided · 3" }).click();
  await expect(page).toHaveURL(reviewHref);
  await expect(page.locator("#sourcing-results-review")).toContainText(
    filters.decisionUndecided,
  );
  await expect(page.getByText(reviewCountsLine(3, 0, 0))).toBeVisible();
  await expect(
    page.getByRole("button", { name: decision.approve }),
  ).toHaveCount(3);

  await approveCandidate(
    page,
    page.getByRole("button", { name: decision.approve }).first(),
  );
  // The decided row leaves an Undecided page with its confirmation.
  await expect(page.getByText(reviewCountsLine(2, 1, 0))).toBeVisible();
  await expect(
    page.getByRole("button", { name: decision.approve }),
  ).toHaveCount(2);

  // The list reads stored truth, not the page's own counts.
  await page.reload();
  await expect(card.getByText("2 undecided")).toBeVisible();
  await expect(
    card.getByRole("link", { name: "Review undecided · 2" }),
  ).toBeVisible();

  await page.setViewportSize({ width: 320, height: 800 });
  await expect(
    card.getByRole("link", { name: "Review undecided · 2" }),
  ).toBeVisible();
  await expectNoAccessibilityViolations({
    attachmentName: "sourcing-unfinished-reviews-mobile-axe-results",
    page,
    testInfo,
  });
});

test("redirects an old review bookmark onto the run's results", async ({
  page,
  syntheticSession,
}) => {
  test.setTimeout(120_000);
  const { roleId, runId, strategyId } = await completedRun(
    page,
    syntheticSession.ids.memberId,
    1,
  );

  await page.goto(
    legacyReviewRoute(
      roleId,
      new URLSearchParams({
        run: runId.toUpperCase(),
        pass: "skipped",
        candidate: randomUUID(),
        after: randomUUID(),
      }),
    ),
  );
  await expect(page).toHaveURL(`/roles/${roleId}/sourcing?run=${runId}`);
  await expect(page.getByText(reviewCountsLine(1, 0, 0))).toBeVisible();

  await page.goto(
    legacyReviewRoute(
      roleId,
      new URLSearchParams({ run: runId, thread: strategyId }),
    ),
  );
  await expect(page).toHaveURL(
    `/roles/${roleId}/sourcing?thread=${strategyId}&run=${runId}`,
  );

  await page.goto(
    legacyReviewRoute(
      roleId,
      new URLSearchParams({ run: runId, thread: "not-a-chat" }),
    ),
  );
  await expect(page).toHaveURL(`/roles/${roleId}/sourcing?run=${runId}`);

  await page.goto(
    legacyReviewRoute(roleId, new URLSearchParams({ run: "not-a-run" })),
  );
  // No run names the results here, so the tab opens on the step its data
  // picks, Review for a run with candidates left, and pins it in the URL.
  await expect(page).toHaveURL(`/roles/${roleId}/sourcing?step=review`);

  await page.goto(`/roles/${roleId}/review`);
  await expect(page).toHaveURL(`/roles/${roleId}/sourcing?step=review`);
});
