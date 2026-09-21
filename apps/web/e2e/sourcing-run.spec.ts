import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { describeOutreachRscRequest } from "./outreach-request";
import {
  createSourcingFixture,
  failQueuedSourcingRun,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  settleSourcingRunEvaluation,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;

const oneFilterSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Founding Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

/** Seeds an approved strategy and lands on the Sourcing tab through the real
 * F5 approval control, so Run starts enabled. */
async function seedApprovedRole(
  page: Page,
  roleId: string,
  memberId: string,
  spec: unknown = oneFilterSpec,
  criteriaDisplayText = "No ranking criteria yet.",
): Promise<void> {
  await seedSourcingStrategy(
    roleId,
    memberId,
    spec,
    "Current title includes Founding Account Executive",
    criteriaDisplayText,
  );
  await page.goto(`/roles/${roleId}/sourcing`);
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

async function requestRun(page: Page): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: sourcing.run.run }).click();
  expect((await actionResponse).ok()).toBe(true);
}

function fixtureRow(rank: number): SourcingRunResultFixtureRow {
  return {
    currentCompanyName: "Ramp",
    currentTitle: "Founding AE",
    fullName: `Candidate ${rank}`,
    linkedinUrl: `https://www.linkedin.com/in/candidate-${rank}`,
    providerRank: rank,
  };
}

/** F7 (PRO-257): a company_set signal on "Notion" plus one judgement
 * criterion -- used to prove stored ordering reorders away from provider
 * rank and that the Ranking tab's "scored in a later pass" note appears. */
const rankedSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Founding Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "signal",
      max: null,
      min: null,
      signal: "company_set",
      text: null,
      values: Object.freeze(["Notion"]),
      weight: "high",
    }),
    Object.freeze({
      companyIds: null,
      kind: "judgement",
      max: null,
      min: null,
      signal: null,
      text: "Sold to finance teams",
      values: null,
      weight: "medium",
    }),
  ]),
  sort: "stable",
});

/**
 * PRO-256 (F6). Running the search, driven against the production Playwright
 * lane: `next start` with no worker running, so a requested run is asserted
 * immediately and any settlement is produced by claiming and completing (or
 * failing) the seeded job directly through the real worker-only doors.
 */
test.describe("the Sourcing tab's Run", () => {
  test("queues a run, disables Run and survives reload", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);

    await requestRun(page);

    await expect(
      page
        .getByRole("status")
        .getByText(sourcing.run.queuedFeedback, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.run.queued, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.run.run }),
    ).toBeDisabled();

    await page.reload();
    await expect(
      page.getByText(sourcing.run.queued, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.run.run }),
    ).toBeDisabled();
  });

  test("settling a queued run brings its count and rows through the poll, without a reload", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);

    await page.clock.install();
    await requestRun(page);
    await expect(
      page.getByText(sourcing.run.queued, { exact: true }),
    ).toBeVisible();

    await settleQueuedSourcingRun(fixture.roleId, [fixtureRow(1)]);

    // The Run card polls every two seconds while a search is active; advance
    // past one tick and the completed count and the results table should
    // both appear with no reload.
    await page.clock.runFor(2_100);
    await expect(
      page.getByText("Found 1 new out of 1 returned.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Candidate 1", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("link", { name: "LinkedIn profile for Candidate 1" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.run.runAgain }),
    ).toBeEnabled();

    await page.reload();
    await expect(
      page.getByText("Found 1 new out of 1 returned.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Candidate 1", { exact: true })).toBeVisible();
  });

  test("F7/F13: a lower-scored provider-rank-1 row renders after a higher-scored provider-rank-2 row, with derived trajectory/tenure, and the judgement pass re-orders the table once it finishes", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(
      page,
      fixture.roleId,
      fixture.memberId,
      rankedSpec,
      "Company set: Notion (high); Sold to finance teams (medium)",
    );
    await requestRun(page);

    await settleQueuedSourcingRun(fixture.roleId, [
      {
        currentCompanyName: "Acme",
        currentTitle: "Founding AE",
        employment: {
          current: [
            {
              companyId: 7_001,
              employerName: "Acme",
              endDate: null,
              startDate: { precision: "month", value: "2024-01" },
              title: "Founding AE",
            },
          ],
        },
        fullName: "No Match Nadia",
        linkedinUrl: "https://www.linkedin.com/in/no-match-nadia",
        providerRank: 1,
      },
      {
        currentCompanyName: "Notion",
        currentTitle: "Founding AE",
        employment: {
          current: [
            {
              companyId: 7_002,
              employerName: "Notion",
              endDate: null,
              startDate: { precision: "month", value: "2021-01" },
              title: "Founding AE",
            },
          ],
          past: [
            {
              companyId: 7_003,
              employerName: "Earlier Co",
              endDate: { precision: "month", value: "2021-01" },
              startDate: { precision: "month", value: "2018-01" },
              title: "AE",
            },
          ],
        },
        fullName: "Notion Match Priya",
        linkedinUrl: "https://www.linkedin.com/in/notion-match-priya",
        providerRank: 2,
      },
    ]);
    await page.reload();

    // The Notion match (provider rank 2) outscores the no-match row
    // (provider rank 1) against the "company_set: Notion" criterion, so it
    // renders first even though it arrived second.
    const rows = page
      .getByRole("row")
      .filter({ hasText: "LinkedIn profile for" });
    await expect(rows.first()).toContainText("Notion Match Priya");
    await expect(rows.last()).toContainText("No Match Nadia");

    const matchedRow = page.getByRole("row", {
      name: /Notion Match Priya/,
    });
    await expect(matchedRow).toContainText("100");
    await expect(matchedRow).not.toContainText("Not enough history");
    await expect(matchedRow).toContainText("avg");

    // The run is still evaluating: the table already shows on its F7 code
    // scores, and the card names the still-running judgement pass.
    await expect(
      page.getByText("Scoring candidates…", { exact: true }),
    ).toBeVisible();
    await expect(matchedRow).toContainText("Scoring…");
    await expect(page.getByText("Not fully scored")).toHaveCount(0);

    // F13: settle the judgement pass (the fake judge reads the batch's
    // first ref "not" and every other "met" -- Nadia is p1, Priya is p2,
    // matching the signal criterion's own preference, so the order this
    // test already asserted does not change) and reload once.
    await settleSourcingRunEvaluation(fixture.roleId);
    await page.reload();

    await expect(rows.first()).toContainText("Notion Match Priya");
    await expect(rows.last()).toContainText("No Match Nadia");
    await expect(
      page.getByText("Scoring candidates…", { exact: true }),
    ).toHaveCount(0);
    await expect(matchedRow).toContainText("Tier 1");
    await expect(matchedRow).toContainText("Synthetic reason for p2.");
    const unmatchedRow = page.getByRole("row", { name: /No Match Nadia/ });
    await expect(unmatchedRow).toContainText("Tier 3");
    await expect(unmatchedRow).toContainText("Synthetic reason for p1.");
    await expect(page.getByText("Not fully scored")).toHaveCount(0);
  });

  test("stops polling once the run reaches a terminal state", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);

    await page.clock.install();
    await requestRun(page);

    let refreshes = 0;
    page.on("request", (request) => {
      const described = describeOutreachRscRequest(
        {
          headers: request.headers(),
          method: request.method(),
          url: request.url(),
        },
        `/roles/${fixture.roleId}/sourcing`,
      );
      if (described?.kind === "refresh") refreshes += 1;
    });

    await settleQueuedSourcingRun(fixture.roleId, [fixtureRow(1)]);
    await page.clock.runFor(2_100);
    await expect(
      page.getByText("Found 1 new out of 1 returned.", { exact: true }),
    ).toBeVisible();

    const refreshesAtSettlement = refreshes;
    await page.clock.runFor(60_000);
    expect(refreshes).toBe(refreshesAtSettlement);
  });

  test("pages 120 results 50 at a time and survives reload on the second page", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);

    const rows = Array.from({ length: 120 }, (_, index) =>
      fixtureRow(index + 1),
    );
    await settleQueuedSourcingRun(fixture.roleId, rows);
    await page.reload();

    await expect(page.getByText("Candidate 1", { exact: true })).toBeVisible();
    await expect(page.getByText("Candidate 50", { exact: true })).toBeVisible();
    await expect(page.getByText("Candidate 51")).not.toBeVisible();
    const previousLink = page.getByRole("link", {
      name: sourcing.results.pagination.previous,
    });
    await expect(previousLink).toHaveAttribute("aria-disabled", "true");

    await page
      .getByRole("link", { name: sourcing.results.pagination.next })
      .click();
    await expect(page.getByText("Candidate 51", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Candidate 100", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Candidate 1", { exact: true }),
    ).not.toBeVisible();

    await page.reload();
    await expect(page.getByText("Candidate 51", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Candidate 100", { exact: true }),
    ).toBeVisible();

    await page
      .getByRole("link", { name: sourcing.results.pagination.previous })
      .click();
    await expect(page.getByText("Candidate 1", { exact: true })).toBeVisible();
    await expect(page.getByText("Candidate 50", { exact: true })).toBeVisible();
  });
});

/**
 * The eleven named failure codes share one fixture path -- fail the same
 * queued run through the worker-only `fail_sourcing_run` door -- so they are
 * exercised as one parameterised test against a single running server,
 * following `sourcing-chat.spec.ts`'s six-failure test.
 */
test.describe("the Sourcing tab's Run failure states", () => {
  test("names each failure code and re-enables Run again", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);

    const errorCodes = [
      [
        "configuration_unavailable",
        sourcing.run.failed.configurationUnavailable,
      ],
      [
        "provider_authentication_failed",
        sourcing.run.failed.providerAuthenticationFailed,
      ],
      [
        "provider_credits_exhausted",
        sourcing.run.failed.providerCreditsExhausted,
      ],
      ["provider_not_entitled", sourcing.run.failed.providerNotEntitled],
      ["provider_rate_limited", sourcing.run.failed.providerRateLimited],
      ["provider_invalid_request", sourcing.run.failed.providerInvalidRequest],
      ["provider_unavailable", sourcing.run.failed.providerUnavailable],
      ["provider_timeout", sourcing.run.failed.providerTimeout],
      [
        "provider_response_invalid",
        sourcing.run.failed.providerResponseInvalid,
      ],
      [
        "sourcing_search_outcome_unknown",
        sourcing.run.failed.sourcingSearchOutcomeUnknown,
      ],
      ["sourcing_run_spec_invalid", sourcing.run.failed.sourcingRunSpecInvalid],
    ] as const;

    for (const [errorCode, expectedText] of errorCodes) {
      await requestRun(page);
      await failQueuedSourcingRun(fixture.roleId, errorCode);
      await page.reload();
      await expect(page.getByText(expectedText, { exact: true })).toBeVisible();
      await expect(
        page.getByRole("button", { name: sourcing.run.runAgain }),
      ).toBeEnabled();
    }
  });
});

test.describe("the Sourcing tab's Run card at phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("renders results without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [fixtureRow(1)]);
    await page.reload();
    await expect(page.getByText("Candidate 1", { exact: true })).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-run-phone-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's Run card at desktop width", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("passes an accessibility scan with results loaded", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [fixtureRow(1)]);
    await page.reload();
    await expect(page.getByText("Candidate 1", { exact: true })).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-run-desktop-axe-results",
      page,
      testInfo,
    });
  });
});
