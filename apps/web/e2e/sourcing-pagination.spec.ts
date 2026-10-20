import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { approveCandidate } from "./candidate-decision";
import { test } from "./authenticated-test";
import {
  approveAndNextButton,
  candidateItem,
  openCandidate,
  openReviewStep,
  openSetupStep,
  expectReviewProgress,
  reviewCandidateList,
  sourcingWorkspace,
} from "./sourcing-review-locators";
import {
  createSourcingFixture,
  scoreSourcingFixtureRows,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const targetCompany =
  "Long Company Name for Candidate Table Layout and Pagination";
const signalSpec = Object.freeze({
  filters: [
    {
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: ["Founding Account Executive"],
    },
  ],
  ranking: [
    {
      companyIds: null,
      kind: "signal",
      max: null,
      min: null,
      signal: "company_set",
      text: null,
      values: ["Notion"],
      weight: "high",
    },
    {
      companyIds: null,
      kind: "signal",
      max: null,
      min: null,
      signal: "title_match",
      text: null,
      values: ["Founding AE"],
      weight: "high",
    },
  ],
  sort: "stable",
});

function fixtureRows(): readonly SourcingRunResultFixtureRow[] {
  return Array.from({ length: 124 }, (_, index) => {
    const rank = index + 1;
    const company = rank <= 31 ? "Notion" : rank <= 71 ? "Ramp" : targetCompany;
    const title = rank <= 71 ? "Founding AE" : "Account Manager";
    return {
      currentCompanyName: company,
      currentTitle: title,
      employment: {
        current: [
          {
            employerName: company,
            companyId: null,
            startDate: { precision: "month" as const, value: "2022-01" },
            endDate: null,
            title,
          },
        ],
      },
      fullName: `Persisted Candidate ${String(rank).padStart(3, "0")} With A Readable Long Name`,
      linkedinUrl: `https://www.linkedin.com/in/pro297-candidate-${rank}`,
      providerRank: rank,
    };
  });
}

async function choose(page: Page, label: string, option: string) {
  // "Page" is a substring of "Candidates per page"; match the control's whole
  // name.
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function seedApprovedRole(page: Page, roleId: string, memberId: string) {
  await seedSourcingStrategy(
    roleId,
    memberId,
    signalSpec,
    "Current title includes Founding Account Executive",
    "Notion company and Founding AE title signals",
  );
  await page.goto(`/roles/${roleId}/sourcing`);
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

async function requestRun(
  page: Page,
  buttonLabel: string = sourcing.footer.runSearch,
) {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: buttonLabel }).click();
  expect((await actionResponse).ok()).toBe(true);
}

test("124 persisted candidates page, filter, restore URL state and retain whole-run review", async ({
  page,
  syntheticSession,
}, testInfo) => {
  // Two protected settlements and repeated real RSC navigations share one
  // isolated fixture; the ordinary 30-second UI test budget is too small.
  test.setTimeout(180_000);
  const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
  await seedApprovedRole(page, fixture.roleId, fixture.memberId);
  const rows = fixtureRows();
  // S1 (PRO-300) widened `scoreSourcingFixtureRows`' shared return shape to
  // cover a checklist run's nullable (Hidden-row) rank too; `signalSpec` is a
  // legacy spec, whose rows always carry a rank.
  const scored = [...scoreSourcingFixtureRows(signalSpec, rows)].sort(
    (left, right) => left.matchRank! - right.matchRank!,
  );
  const high = scored.filter(
    (item) => item.matchScore !== null && item.matchScore >= 80,
  );
  const middle = scored.filter(
    (item) =>
      item.matchScore !== null && item.matchScore >= 50 && item.matchScore < 80,
  );
  const low = scored.filter(
    (item) => item.matchScore !== null && item.matchScore < 50,
  );
  expect([high.length, middle.length, low.length]).toEqual([31, 40, 53]);
  await choose(page, sourcing.run.batchSizeLabel, "200");
  await requestRun(page);
  const settled = await settleQueuedSourcingRun(fixture.roleId, rows);
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
  await openReviewStep(page);

  const visible = reviewCandidateList(page).getByRole("listitem");
  await expect(visible).toHaveCount(25);
  await expect(visible.first()).toContainText(
    rows[scored[0]!.providerRank - 1]!.fullName,
  );
  await expect(
    page.getByRole("status").filter({ hasText: "1–25 of 124 candidates" }),
  ).toBeVisible();
  await expect(
    (await sourcingWorkspace(page)).getByText(
      "124 of 124 candidates fully scored",
    ),
  ).toBeVisible();
  await expectReviewProgress(page, { undecided: 124, ready: 0 });
  await expect(
    page.getByRole("link", { name: sourcing.results.pagination.previous }),
  ).toHaveCount(0);

  await page
    .getByRole("link", { name: sourcing.results.pagination.next })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`run=${settled.runId}.*resultsPage=2`, "u"),
  );
  await expect(
    page.getByRole("status").filter({ hasText: "26–50 of 124 candidates" }),
  ).toBeVisible();
  await expect(visible).toHaveCount(25);
  await page
    .getByRole("link", { name: sourcing.results.pagination.previous })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "1–25 of 124 candidates" }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: sourcing.results.pagination.next })
    .click();
  await choose(page, sourcing.results.pagination.pageLabel, "5");
  await expect(
    page.getByRole("status").filter({ hasText: "101–124 of 124 candidates" }),
  ).toBeVisible();
  await expect(visible).toHaveCount(24);
  await expect(visible.last()).toContainText(
    rows[scored[123]!.providerRank - 1]!.fullName,
  );
  const finalScreenshot = testInfo.outputPath(
    "synthetic-sourcing-results-final-page.png",
  );
  await page.screenshot({ path: finalScreenshot, fullPage: true });
  await testInfo.attach("sourcing-results-final-page", {
    path: finalScreenshot,
    contentType: "image/png",
  });

  await choose(page, sourcing.results.filters.pageSize, "50");
  await expect(page).not.toHaveURL(/resultsPage=/u);
  await expect(
    page.getByRole("status").filter({ hasText: "1–50 of 124 candidates" }),
  ).toBeVisible();
  await expect(visible).toHaveCount(50);
  await choose(page, sourcing.results.filters.pageSize, "100");
  await expect(visible).toHaveCount(100);
  await expect(
    page.getByRole("status").filter({ hasText: "1–100 of 124 candidates" }),
  ).toBeVisible();

  await choose(page, sourcing.results.filters.company, targetCompany);
  await expect(
    page.getByRole("status").filter({ hasText: "1–53 of 53 candidates" }),
  ).toBeVisible();
  await expect(visible).toHaveCount(53);
  await expect(
    (await sourcingWorkspace(page)).getByText(
      "124 of 124 candidates fully scored",
    ),
  ).toBeVisible();
  await choose(page, sourcing.results.filters.tier, "Tier 3");
  await choose(
    page,
    sourcing.results.filters.score,
    sourcing.results.filters.scoreBelow50,
  );
  await expect(visible).toHaveCount(53);
  // The controls answer before the page does, so the choices are waited for
  // in the address before the page is reloaded from it.
  await expect(page).toHaveURL(/resultsTier=3/u);
  await expect(page).toHaveURL(/resultsScore=below_50/u);
  const filteredScreenshot = testInfo.outputPath(
    "synthetic-sourcing-results-filtered-signal-columns.png",
  );
  await page.screenshot({ path: filteredScreenshot, fullPage: true });
  await testInfo.attach("sourcing-results-filtered-signal-columns", {
    path: filteredScreenshot,
    contentType: "image/png",
  });
  await page.reload();
  await expect(
    page.getByRole("combobox", { name: sourcing.results.filters.company }),
  ).toContainText(targetCompany);
  await expect(
    page.getByRole("combobox", { name: sourcing.results.filters.tier }),
  ).toContainText("Tier 3");

  await choose(page, sourcing.results.filters.tier, "Tier 1");
  await expect(
    page.getByText(sourcing.results.filters.noMatchesTitle),
  ).toBeVisible();
  await choose(
    page,
    sourcing.results.filters.score,
    sourcing.results.filters.all,
  );
  await choose(
    page,
    sourcing.results.filters.company,
    sourcing.results.filters.all,
  );
  await expect(
    page.getByRole("status").filter({ hasText: "1–31 of 31 candidates" }),
  ).toBeVisible();
  await choose(page, sourcing.results.filters.tier, "Tier 2");
  await expect(
    page.getByRole("status").filter({ hasText: "1–40 of 40 candidates" }),
  ).toBeVisible();
  await choose(
    page,
    sourcing.results.filters.tier,
    sourcing.results.tier.notFullyScored,
  );
  await expect(
    page.getByText(sourcing.results.filters.noMatchesTitle),
  ).toBeVisible();
  // Tier 3 is "below 50", so intersecting it with the "80 and above" band is
  // empty by construction. The explicit empty state and its Clear filters
  // escape are reached through composed filters, not a single one.
  await choose(page, sourcing.results.filters.tier, "Tier 3");

  await choose(
    page,
    sourcing.results.filters.score,
    sourcing.results.filters.score80Plus,
  );
  await expect(
    page.getByText(sourcing.results.filters.noMatchesTitle),
  ).toBeVisible();
  await expectReviewProgress(page, { undecided: 124, ready: 0 });
  await expect(
    page.getByRole("button", { name: sourcing.results.filters.clear }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: sourcing.results.filters.clear })
    .click();
  await expect(visible).toHaveCount(100);
  await expect(
    page.getByRole("combobox", { name: sourcing.results.filters.company }),
  ).toContainText(sourcing.results.filters.all);

  await choose(
    page,
    sourcing.results.filters.score,
    sourcing.results.filters.score80Plus,
  );
  await expect(
    page.getByRole("status").filter({ hasText: "1–31 of 31 candidates" }),
  ).toBeVisible();
  await choose(
    page,
    sourcing.results.filters.score,
    sourcing.results.filters.score50To80,
  );
  await expect(
    page.getByRole("status").filter({ hasText: "1–40 of 40 candidates" }),
  ).toBeVisible();
  await choose(
    page,
    sourcing.results.filters.score,
    sourcing.results.filters.scoreBelow50,
  );
  await expect(
    page.getByRole("status").filter({ hasText: "1–53 of 53 candidates" }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("combobox", { name: sourcing.results.filters.score }),
  ).toContainText(sourcing.results.filters.score50To80);
  await page.goForward();
  await expect(
    page.getByRole("combobox", { name: sourcing.results.filters.score }),
  ).toContainText(sourcing.results.filters.scoreBelow50);

  await page.goto(
    `/roles/${fixture.roleId}/sourcing?run=${settled.runId}&resultsPage=9999&resultsPageSize=25`,
  );
  await expect(page).toHaveURL(/resultsPage=5/u);
  await expect(
    page.getByRole("status").filter({ hasText: "101–124 of 124 candidates" }),
  ).toBeVisible();
  await page.goto(
    `/roles/${fixture.roleId}/sourcing?run=${settled.runId}&resultsCompany=name%3Aabsent`,
  );
  await expect(
    (await sourcingWorkspace(page)).getByText(
      sourcing.results.filters.noMatchesTitle,
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: sourcing.results.filters.company }),
  ).toContainText(sourcing.results.filters.unknownSelectedCompany);

  // A newly completed search must not steal an explicitly pinned old run.
  await page.goto(`/roles/${fixture.roleId}/sourcing?run=${settled.runId}`);
  await openSetupStep(page);
  await requestRun(page, sourcing.run.runAgain);
  const successor = await settleQueuedSourcingRun(fixture.roleId, [
    {
      currentCompanyName: "Successor Company",
      currentTitle: "Founding AE",
      employment: {
        current: [
          {
            companyId: null,
            employerName: "Successor Company",
            endDate: null,
            startDate: { precision: "month", value: "2022-01" },
            title: "Founding AE",
          },
        ],
      },
      fullName: "Successor Candidate",
      linkedinUrl: "https://www.linkedin.com/in/pro297-successor",
      providerRank: 1,
    },
  ]);
  expect(successor.runId).not.toBe(settled.runId);
  await page.goto(`/roles/${fixture.roleId}/sourcing?run=${settled.runId}`);
  await expect(
    page.getByRole("status").filter({ hasText: "1–25 of 124 candidates" }),
  ).toBeVisible();
  await expect(page.getByText("Successor Candidate")).toHaveCount(0);

  // PRO-329: the Decision filter narrows in SQL, survives page links, and
  // Clear removes it. A decided row leaves an Undecided page only once its
  // decision is confirmed, never mid-click.
  await choose(
    page,
    sourcing.results.filters.decision,
    sourcing.results.filters.decisionUndecided,
  );
  await expect(page).toHaveURL(/resultsReview=undecided/u);
  await expect(
    page.getByRole("status").filter({ hasText: "1–25 of 124 candidates" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: sourcing.results.pagination.next }),
  ).toHaveAttribute("href", /resultsReview=undecided/u);

  const firstName = rows[scored[0]!.providerRank - 1]!.fullName;
  await openCandidate(page, firstName);
  await approveCandidate(page, approveAndNextButton(page));
  // The confirmed save returns the refreshed page with it, so the decided row
  // is gone and the counts have moved by the time the Member sees either; the
  // pane has already moved on to another candidate.
  await expectReviewProgress(page, { undecided: 123, ready: 1 });
  // The saved-decision announcement names the candidate, so look in the list.
  await expect(reviewCandidateList(page).getByText(firstName)).toHaveCount(0);
  await expect(visible).toHaveCount(25);

  await page
    .getByRole("button", { name: sourcing.results.filters.clear })
    .click();
  await expect(page).not.toHaveURL(/resultsReview=/u);
  await expect(
    page.getByRole("status").filter({ hasText: "1–25 of 124 candidates" }),
  ).toBeVisible();
  await expect(candidateItem(page, firstName)).toBeVisible();
});
