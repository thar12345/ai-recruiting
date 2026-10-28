import { expect, type Page, type Route } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import {
  approvalTags,
  approveCandidate,
  nextDecisionResponse,
  openApprovalDialog,
  rejectCandidate,
  submitApproval,
} from "./candidate-decision";
import { test } from "./authenticated-test";
import { describeOutreachRscRequest } from "./outreach-request";
import { markSequenceClientReviewed } from "./outreach-fixture";
import { readSendingIntentFootprint } from "./outreach-members-fixture";
import {
  runSourcingScoringRepairBridge,
  runSourcingWorkerBridge,
} from "./sourcing-worker-bridge";
import { readSourcingScoringFootprint } from "./sourcing-scoring-fixture";
import {
  actionFooter,
  approveAndNextButton,
  approvedStatus,
  candidateDetail,
  candidateItem,
  footerStatus,
  openCandidate,
  openReviewStep,
  openSetupStep,
  expectReviewProgress,
  rejectedStatus,
  reviewCandidateList,
  reviewCandidatesLink,
  sourcingWorkspace,
  undecidedEligibleStatus,
} from "./sourcing-review-locators";
import {
  createSourcingFixture,
  decideSourcingResultAsAnotherMember,
  failQueuedSourcingRun,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  settleSourcingRunEvaluation,
  readCandidateApprovalFootprint,
  readCandidateRejectionFootprint,
  readNewestSourcingRunIdentity,
  readReviewPublicationFootprint,
  saveCandidateReviewPublicationSequence,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const decision = sourcing.results.decision;
const approveDialog = decision.approveDialog;
const rejection = englishMessages.Product.rejection;
const members = englishMessages.Product.Outreach.members;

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
  // The label is Run search until a run exists in this chat, Run again after.
  await page
    .getByRole("button", { name: sourcing.footer.runSearch })
    .or(page.getByRole("button", { name: sourcing.run.runAgain }))
    .click();
  expect((await actionResponse).ok()).toBe(true);
}

function committedActionResponseDropper(): Readonly<{
  dropped: () => number;
  handler: (route: Route) => Promise<void>;
}> {
  let dropped = 0;
  return Object.freeze({
    dropped: () => dropped,
    handler: async (route: Route) => {
      if (dropped > 0 || route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      await route.fetch();
      dropped += 1;
      await route.abort("connectionfailed");
    },
  });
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

    // The footer's one status line reports the queued run; no "Search queued."
    // alert stacks beside it, and nothing in the footer is filled while the
    // search runs.
    await expect(footerStatus(page)).toHaveText(sourcing.run.queued);
    await expect(actionFooter(page).getByRole("alert")).toHaveCount(0);
    await expect(
      page.getByText(sourcing.run.queued, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.run.runAgain }),
    ).toBeDisabled();
    await expect(actionFooter(page).locator(".bg-primary")).toHaveCount(0);

    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText(sourcing.run.queued, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.run.runAgain }),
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

    // The workspace shell polls every two seconds while a search is active; advance
    // past one tick and the completed count and the results should both
    // appear with no reload.
    await page.clock.runFor(2_100);
    await expect(
      page.getByText("Found 1 new out of 1 returned.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: sourcing.run.runAgain }),
    ).toBeEnabled();
    // The footer's one filled action is the review the run left, and the step
    // label names it too; the rows are one step away.
    await expect(reviewCandidatesLink(page, 1)).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: /Review candidates · 1 to review/u,
      }),
    ).toBeVisible();
    await openReviewStep(page);
    await expect(candidateItem(page, "Candidate 1")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "LinkedIn profile for Candidate 1" }),
    ).toBeVisible();

    // A reload keeps the step in the URL, and the run summary is on Set up.
    await page.reload();
    await expect(candidateItem(page, "Candidate 1")).toBeVisible();
    await openSetupStep(page);
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "Found 1 new out of 1 returned.",
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("polls a queued run's rows in on the Review step too", async ({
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
    await openReviewStep(page);

    await settleQueuedSourcingRun(fixture.roleId, [fixtureRow(1)]);

    // The shell polls while a search is active, whichever step is open.
    await page.clock.runFor(2_100);
    await expect(candidateItem(page, "Candidate 1")).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: /Review candidates · 1 to review/u,
      }),
    ).toBeVisible();
  });

  test("a complete no-criteria evaluation is Not ranked, not missing scoring", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [fixtureRow(1)]);
    await page.reload();
    await openReviewStep(page);
    await expect(candidateItem(page, "Candidate 1")).toContainText(
      sourcing.results.match.notRanked,
    );
    await expect(
      candidateDetail(page).getByText(sourcing.results.match.notRanked).first(),
    ).toBeVisible();
    await expect(
      page.getByText("1 of 1 candidates fully scored"),
    ).toBeVisible();
    await expect(page.getByText("Not fully scored")).toHaveCount(0);
    await page
      .getByRole("combobox", { name: sourcing.results.filters.tier })
      .click();
    await page
      .getByRole("option", { name: sourcing.results.tier.notFullyScored })
      .click();
    await expect(
      page.getByText(sourcing.results.filters.noMatchesTitle),
    ).toBeVisible();
  });

  test("F7/F13: a lower-scored provider-rank-1 row renders after a higher-scored provider-rank-2 row, with derived trajectory/tenure, and the judgement pass settles the list once it finishes", async ({
    page,
    syntheticSession,
  }, testInfo) => {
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
        currentCompanyName: "Acme Corporation With A Long Saved Company Name",
        currentTitle: "Founding AE With A Long Current Role Description",
        employment: {
          current: [
            {
              companyId: 7_001,
              employerName: "Acme Corporation With A Long Saved Company Name",
              endDate: null,
              startDate: { precision: "month", value: "2024-01" },
              title: "Founding AE",
            },
          ],
        },
        fullName: "No Match Nadia With An Exceptionally Long Candidate Name",
        linkedinUrl: "https://www.linkedin.com/in/no-match-nadia",
        providerRank: 1,
      },
      {
        currentCompanyName: "Notion",
        currentTitle: "Founding AE With A Long Current Role Description",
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
        fullName:
          "Notion Match Priya With An Exceptionally Long Candidate Name",
        linkedinUrl: "https://www.linkedin.com/in/notion-match-priya",
        providerRank: 2,
      },
    ]);
    await page.reload();
    await openReviewStep(page);

    // The Notion match (provider rank 2) outscores the no-match row
    // (provider rank 1) against the "company_set: Notion" criterion, so it
    // renders first even though it arrived second.
    const items = reviewCandidateList(page).getByRole("button");
    await expect(items.first()).toContainText("Notion Match Priya");
    await expect(items.last()).toContainText("No Match Nadia");

    // The first candidate is selected by default, so the detail pane carries
    // its derived trajectory and tenure.
    const matched = await openCandidate(page, "Notion Match Priya");
    await expect(candidateItem(page, "Notion Match Priya")).toContainText(
      "100",
    );
    await expect(matched).not.toContainText("Not enough history");
    await expect(matched).toContainText("avg");

    // The run is still evaluating: the list already shows on its F7 code
    // scores, and the action footer on Set up names the still-running judgement
    // pass.
    await expect(matched).toContainText("Scoring…");
    await expect(page.getByText("Not fully scored")).toHaveCount(0);
    await openSetupStep(page);
    await expect(
      (await sourcingWorkspace(page)).getByText("Scoring candidates…", {
        exact: true,
      }),
    ).toBeVisible();
    await openReviewStep(page);

    // F13: settle the judgement pass (the fake judge reads the batch's
    // first ref "not" and every other "met" -- Nadia is p1, Priya is p2,
    // matching the signal criterion's own preference, so the order this
    // test already asserted does not change) and reload once.
    await settleSourcingRunEvaluation(fixture.roleId);
    await page.reload();

    await expect(items.first()).toContainText("Notion Match Priya");
    await expect(items.last()).toContainText("No Match Nadia");
    await openSetupStep(page);
    await expect(
      (await sourcingWorkspace(page)).getByText("Scoring candidates…", {
        exact: true,
      }),
    ).toHaveCount(0);
    await openReviewStep(page);
    const judgedMatch = await openCandidate(page, "Notion Match Priya");
    await expect(judgedMatch).toContainText("Tier 1");
    await expect(judgedMatch).toContainText("Synthetic reason for p2.");
    const judgedMiss = await openCandidate(page, "No Match Nadia");
    await expect(judgedMiss).toContainText("Tier 3");
    await expect(judgedMiss).toContainText("Synthetic reason for p1.");
    await expect(page.getByText("Not fully scored")).toHaveCount(0);
    await page
      .getByRole("combobox", { name: sourcing.results.filters.score })
      .click();
    await page
      .getByRole("option", { name: sourcing.results.filters.score80Plus })
      .click();
    await expect(
      page.getByRole("combobox", { name: sourcing.results.filters.score }),
    ).toContainText(sourcing.results.filters.score80Plus);
    const judgedScreenshot = testInfo.outputPath(
      "synthetic-sourcing-results-judged-focus.png",
    );
    await page.screenshot({ path: judgedScreenshot, fullPage: true });
    await testInfo.attach("sourcing-results-judged-focus", {
      path: judgedScreenshot,
      contentType: "image/png",
    });
  });

  test("recovers a partly invalid judgement batch by sending only the missing profile", async ({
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
    const queuedRun = await readNewestSourcingRunIdentity(fixture.roleId);

    const workerSettlement = await runSourcingWorkerBridge(
      fixture.roleId,
      queuedRun.runId,
      2,
      "partial_then_success",
    );

    expect(workerSettlement).toMatchObject({
      evaluationFunctionId: "evaluate-sourcing-run-v1",
      forbiddenNetworkAttempts: 0,
      judgeCalls: 2,
      judgeRequestSizes: [2, 1],
      judgementScenario: "partial_then_success",
      runId: queuedRun.runId,
      status: "completed",
    });
    const footprint = await readSourcingScoringFootprint(queuedRun.runId);
    expect(footprint.rows).toHaveLength(2);
    expect(footprint.rows.every((row) => row.evaluationId !== null)).toBe(true);
    await page.reload();
    await openReviewStep(page);
    await expect(
      (await sourcingWorkspace(page)).getByText("Not fully scored"),
    ).toHaveCount(0);

    await expectReviewProgress(page, { undecided: 2, ready: 0 });
    await expect(approveAndNextButton(page)).toBeEnabled();
  });

  test("exhausted scoring stays incomplete until a Member retries the same run", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.setTimeout(180_000);
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(
      page,
      fixture.roleId,
      fixture.memberId,
      rankedSpec,
      "Company set: Notion (high); Sold to finance teams (medium)",
    );
    await requestRun(page);
    const queuedRun = await readNewestSourcingRunIdentity(fixture.roleId);
    const exhausted = await runSourcingWorkerBridge(
      fixture.roleId,
      queuedRun.runId,
      2,
      "partial_exhausted",
    );
    expect(exhausted).toMatchObject({
      judgeCalls: 3,
      judgeRequestSizes: [2, 1, 1],
      searchCalls: 1,
      status: "failed",
    });
    const before = await readSourcingScoringFootprint(queuedRun.runId);
    expect(before.runStatus).toBe("failed");
    expect(before.rows).toHaveLength(2);
    expect(before.rows.every((row) => row.eligibility === "eligible")).toBe(
      true,
    );
    expect(before.rows.filter((row) => row.evaluationId !== null)).toHaveLength(
      1,
    );
    expect(before.searchOutboxIds).toHaveLength(1);
    expect(before.evaluationJobs).toHaveLength(1);
    expect(before.evaluationOutbox.map((row) => row.recordId)).toEqual([
      before.evaluationJobs[0]!.id,
    ]);
    const publicationBefore = await readReviewPublicationFootprint(
      fixture.roleId,
    );
    expect(publicationBefore.batches).toBe(0);
    expect(publicationBefore.memberships).toEqual([]);
    expect(publicationBefore.publicationOutbox).toEqual([]);

    await page.reload();
    await openReviewStep(page);
    await expect(
      page.getByRole("alert").getByText("Scoring incomplete", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("1 of 2 candidates fully scored", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Ready to publish", { exact: true }),
    ).toHaveCount(0);
    await expect(approveAndNextButton(page)).toHaveCount(0);
    const retry = page.getByRole("button", { name: "Retry scoring" });
    await expect(retry).toBeEnabled();
    const beforeScreenshot = testInfo.outputPath(
      "synthetic-sourcing-scoring-incomplete.png",
    );
    await page.screenshot({ path: beforeScreenshot, fullPage: true });
    await testInfo.attach("synthetic-sourcing-scoring-incomplete", {
      path: beforeScreenshot,
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 320, height: 900 });
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await expectNoAccessibilityViolations({
      attachmentName: "synthetic-sourcing-scoring-retry-320-axe",
      page,
      testInfo,
    });
    const phoneScreenshot = testInfo.outputPath(
      "synthetic-sourcing-scoring-incomplete-320.png",
    );
    await page.screenshot({ path: phoneScreenshot, fullPage: true });
    await testInfo.attach("synthetic-sourcing-scoring-incomplete-320", {
      path: phoneScreenshot,
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 1280, height: 900 });

    const response = page.waitForResponse(
      (item) =>
        item.request().method() === "POST" &&
        new URL(item.url()).pathname.endsWith("/sourcing"),
    );
    await retry.focus();
    await expect(retry).toBeFocused();
    await retry.press("Enter");
    expect((await response).ok()).toBe(true);
    await expect(retry).toHaveCount(0);
    // The action footer, on Set up, names the pass that is now running.
    await openSetupStep(page);
    await expect(
      (await sourcingWorkspace(page)).getByText("Scoring candidates…", {
        exact: true,
      }),
    ).toBeVisible();
    const scoringScreenshot = testInfo.outputPath(
      "synthetic-sourcing-scoring-repair-pending.png",
    );
    await page.screenshot({ path: scoringScreenshot, fullPage: true });
    await testInfo.attach("synthetic-sourcing-scoring-repair-pending", {
      path: scoringScreenshot,
      contentType: "image/png",
    });
    const queuedRepair = await readSourcingScoringFootprint(queuedRun.runId);
    expect(queuedRepair.evaluationJobs).toHaveLength(2);
    const repairJob = queuedRepair.evaluationJobs.at(-1);
    expect(repairJob?.id).toBeDefined();
    expect(queuedRepair.evaluationOutbox.map((row) => row.recordId)).toEqual([
      before.evaluationJobs[0]!.id,
      repairJob!.id,
    ]);
    expect(queuedRepair.rows).toEqual(before.rows);
    expect(queuedRepair.searchOutboxIds).toEqual(before.searchOutboxIds);
    const repaired = await runSourcingScoringRepairBridge(
      fixture.roleId,
      queuedRun.runId,
      repairJob!.id,
    );
    expect(repaired).toMatchObject({
      evaluationJobId: repairJob!.id,
      forbiddenNetworkAttempts: 0,
      judgeCalls: 1,
      judgeRequestSizes: [1],
      resultIds: before.rows.map((row) => row.resultId),
      profileSnapshotIds: before.rows.map((row) => row.profileSnapshotId),
      searchCalls: 0,
      status: "completed",
    });
    const after = await readSourcingScoringFootprint(queuedRun.runId);
    expect(after.runStatus).toBe("completed");
    expect(after.rows.map((row) => row.resultId)).toEqual(
      before.rows.map((row) => row.resultId),
    );
    expect(after.rows.map((row) => row.profileSnapshotId)).toEqual(
      before.rows.map((row) => row.profileSnapshotId),
    );
    expect(after.searchOutboxIds).toEqual(before.searchOutboxIds);
    for (const prior of before.rows.filter(
      (row) => row.evaluationId !== null,
    )) {
      expect(
        after.rows.find((row) => row.resultId === prior.resultId)?.evaluationId,
      ).toBe(prior.evaluationId);
    }
    expect(after.rows.every((row) => row.evaluationId !== null)).toBe(true);
    expect(await readReviewPublicationFootprint(fixture.roleId)).toEqual(
      publicationBefore,
    );
    await page.reload();
    await openReviewStep(page);
    await expect(approveAndNextButton(page)).toBeEnabled();
    await expect(
      page.getByText("2 of 2 candidates fully scored", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Retry scoring" }),
    ).toHaveCount(0);
    const repairedScreenshot = testInfo.outputPath(
      "synthetic-sourcing-scoring-repaired.png",
    );
    await page.screenshot({ path: repairedScreenshot, fullPage: true });
    await testInfo.attach("synthetic-sourcing-scoring-repaired", {
      path: repairedScreenshot,
      contentType: "image/png",
    });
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
    let statusRequests = 0;
    page.on("request", (request) => {
      if (
        new URL(request.url()).pathname ===
        `/api/roles/${fixture.roleId}/sourcing/status`
      ) {
        statusRequests += 1;
      }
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
    const statusRequestsAtSettlement = statusRequests;
    await page.clock.runFor(60_000);
    expect(refreshes).toBe(refreshesAtSettlement);
    expect(statusRequests).toBe(statusRequestsAtSettlement);
  });

  test("defaults to 25, pages 120 at 50 after selection, and survives reload", async ({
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
    await openReviewStep(page);

    await expect(candidateItem(page, "Candidate 1")).toBeVisible();
    await expect(candidateItem(page, "Candidate 25")).toBeVisible();
    await expect(candidateItem(page, "Candidate 26")).not.toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: "1–25 of 120 candidates" }),
    ).toBeVisible();
    const previousButton = page.getByRole("button", {
      exact: true,
      name: sourcing.results.pagination.previous,
    });
    await expect(previousButton).toBeDisabled();
    await page
      .getByRole("combobox", { name: sourcing.results.filters.pageSize })
      .click();
    await page.getByRole("option", { name: "50", exact: true }).click();
    await expect(candidateItem(page, "Candidate 50")).toBeVisible();
    await expect(candidateItem(page, "Candidate 51")).not.toBeVisible();

    await page
      .getByRole("link", { name: sourcing.results.pagination.next })
      .click();
    await expect(candidateItem(page, "Candidate 51")).toBeVisible();
    await expect(candidateItem(page, "Candidate 100")).toBeVisible();
    await expect(candidateItem(page, "Candidate 1")).not.toBeVisible();

    await page.reload();
    await expect(candidateItem(page, "Candidate 51")).toBeVisible();
    await expect(candidateItem(page, "Candidate 100")).toBeVisible();

    await page
      .getByRole("link", { name: sourcing.results.pagination.previous })
      .click();
    await expect(candidateItem(page, "Candidate 1")).toBeVisible();
    await expect(candidateItem(page, "Candidate 50")).toBeVisible();
  });

  test("approves a persisted result and reloads its stored Ready decision", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [
      fixtureRow(1),
      fixtureRow(2),
    ]);
    await page.reload();
    await openReviewStep(page);
    const footprintBefore = await readCandidateApprovalFootprint(
      fixture.roleId,
    );
    await expectReviewProgress(page, { undecided: 2, ready: 0 });
    const before = testInfo.outputPath("candidate-review-before.png");
    const sourcingUrl = page.url();
    await page.screenshot({ path: before, fullPage: true });
    await testInfo.attach("candidate-review-before-desktop", {
      path: before,
      contentType: "image/png",
    });
    const approvalNote = "Referred by a trusted peer";
    await openCandidate(page, "Candidate 1");
    const approval = await openApprovalDialog(page, approveAndNextButton(page));
    // Other has no meaning without its note, so the dialog will not save yet.
    await approval
      .getByRole("button", { name: approvalTags.other, exact: true })
      .click();
    await expect(
      approval.getByRole("button", { name: approveDialog.save, exact: true }),
    ).toBeDisabled();
    await submitApproval(approval, { tags: [], note: approvalNote });
    await expect(approval).toBeHidden();
    await expect(candidateItem(page, "Candidate 1")).toContainText(
      approvedStatus(approvalTags.other),
    );
    // The decision stays on the page: the Member moves on to the next
    // candidate, the address only gains the open candidate, and no control is
    // left on the candidate just decided.
    await expect(page).toHaveURL(/[?&]candidate=/u);
    expect(new URL(page.url()).pathname).toBe(new URL(sourcingUrl).pathname);
    const firstDetail = await openCandidate(page, "Candidate 1");
    await expect(
      firstDetail.getByText(/^by Synthetic Operator ·/u),
    ).toBeVisible();
    await expect(
      firstDetail.getByText(
        approvedStatus(`${approvalTags.other} — ${approvalNote}`),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      firstDetail.getByRole("button", { name: decision.approve }),
    ).toHaveCount(0);
    await expect(
      firstDetail.getByRole("button", { name: rejection.trigger }),
    ).toHaveCount(0);
    // The screen shows the decision first; the server records it after.
    const footprintAfter = {
      reviewActions: footprintBefore.reviewActions + 1,
      approvalFeedback: footprintBefore.approvalFeedback + 1,
      ready: footprintBefore.ready + 1,
      memberships: footprintBefore.memberships,
      enrichmentOutbox: footprintBefore.enrichmentOutbox,
    };
    await expect
      .poll(() => readCandidateApprovalFootprint(fixture.roleId))
      .toEqual(footprintAfter);
    // The page refreshes after the confirmed save, and a reload reads the same
    // stored decision from the database.
    await expectReviewProgress(page, { undecided: 1, ready: 1 });
    await page.reload();
    await expect(candidateItem(page, "Candidate 1")).toContainText(
      approvedStatus(approvalTags.other),
    );
    // The caption is read back from the stored feedback event, not remembered.
    await expect(
      (await openCandidate(page, "Candidate 1")).getByText(
        approvedStatus(`${approvalTags.other} — ${approvalNote}`),
        { exact: true },
      ),
    ).toBeVisible();
    await expectReviewProgress(page, { undecided: 1, ready: 1 });

    // Confirm the same persisted candidate reaches the real protected Ready
    // selector. Sequence setup opens its existing gate; no Publish is clicked.
    await saveCandidateReviewPublicationSequence(
      fixture.roleId,
      fixture.memberId,
    );
    await markSequenceClientReviewed(fixture.roleId, fixture.memberId);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/roles/${fixture.roleId}/outreach`);
    const members = englishMessages.Product.Outreach.members;
    await page
      .getByRole("region", { name: members.title, exact: true })
      .getByRole("button", { name: members.publish.open, exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: members.publish.title });
    await expect(
      dialog.getByRole("checkbox", { name: "Candidate 1", exact: true }),
    ).toBeEnabled();
    await expect(
      dialog.getByRole("checkbox", { name: "Candidate 2", exact: true }),
    ).toHaveCount(0);
    const ready = testInfo.outputPath("candidate-review-ready-selector.png");
    await page.screenshot({ path: ready, fullPage: true });
    await testInfo.attach("candidate-review-ready-selector", {
      path: ready,
      contentType: "image/png",
    });
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toEqual(
      footprintAfter,
    );

    // Approving the last undecided result leaves no control on the page.
    await page.goto(sourcingUrl);
    await openCandidate(page, "Candidate 2");
    await approveCandidate(page, approveAndNextButton(page), {
      tags: [
        approvalTags.exact_skill_match,
        approvalTags.near_miss_worth_a_look,
      ],
    });
    await expectReviewProgress(page, { undecided: 0, ready: 2 });
    await expect(
      candidateDetail(page).getByRole("button", { name: decision.approve }),
    ).toHaveCount(0);
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toEqual({
      ...footprintAfter,
      approvalFeedback: footprintAfter.approvalFeedback + 1,
      ready: footprintAfter.ready + 1,
      reviewActions: footprintAfter.reviewActions + 1,
    });
    await page.reload();
    await expectReviewProgress(page, { undecided: 0, ready: 2 });
    const after = testInfo.outputPath("candidate-review-after.png");
    await page.screenshot({ path: after, fullPage: true });
    await testInfo.attach("candidate-review-after-desktop", {
      path: after,
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      ),
    ).toBe(false);
    const phone = testInfo.outputPath("candidate-review-after-320.png");
    await page.screenshot({ path: phone, fullPage: true });
    await testInfo.attach("candidate-review-after-320", {
      path: phone,
      contentType: "image/png",
    });
    await expectNoAccessibilityViolations({
      attachmentName: "candidate-review-saved-320-axe",
      page,
      testInfo,
    });
  });

  test("hands reviewed candidates to an explicit subset publication without starting sending", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    test.setTimeout(240_000);
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await saveCandidateReviewPublicationSequence(
      fixture.roleId,
      fixture.memberId,
    );
    await markSequenceClientReviewed(fixture.roleId, fixture.memberId);

    await requestRun(page);
    const queuedRun = await readNewestSourcingRunIdentity(fixture.roleId);
    const workerSettlement = await runSourcingWorkerBridge(
      fixture.roleId,
      queuedRun.runId,
      55,
    );
    expect(workerSettlement).toMatchObject({
      dispatcherFunctionId: "dispatch-outbox-v1",
      forbiddenNetworkAttempts: 0,
      jobId: queuedRun.jobId,
      // S1 (PRO-300) bumped the persisted normalizer schema version 3 -> 4.
      profileSchemaVersions: [4],
      returnedCount: 55,
      runId: queuedRun.runId,
      searchCalls: 1,
      searchComposition: "injected_synthetic_fake",
      status: "completed",
      workerFunctionId: "execute-sourcing-run-v1",
    });
    await page.reload();
    const sendingBefore = await readSendingIntentFootprint(fixture.roleId);

    // Soft-navigate to the empty real Outreach route and back before any
    // decision. The later handoff crosses the client router cache that approval
    // must invalidate rather than starting from a fresh hard navigation.
    await page.getByRole("link", { name: "Outreach", exact: true }).click();
    const membersCard = page.getByRole("region", {
      name: members.title,
      exact: true,
    });
    await expect(membersCard.getByText(members.poolEmpty)).toBeVisible();
    await expect(
      membersCard.getByRole("button", { name: members.publish.open }),
    ).toHaveAttribute("aria-disabled", "true");
    await page.getByRole("link", { name: "Sourcing", exact: true }).click();
    await openReviewStep(page);
    await expectReviewProgress(page, { undecided: 55, ready: 0 });
    const sourcingUrl = page.url();

    // A response lost after the command committed leaves the row asking for the
    // exact same request; retrying it records nothing twice.
    const approvalDrop = committedActionResponseDropper();
    await page.route("**/roles/**/sourcing**", approvalDrop.handler);
    await openCandidate(page, "Worker Candidate 001");
    const lostResponse = await openApprovalDialog(
      page,
      approveAndNextButton(page),
    );
    await submitApproval(lostResponse);
    await expect(lostResponse).toBeHidden();
    // The decision showed at once; the lost answer takes it back, and the
    // candidate asks for the same request again.
    const lostDetail = await openCandidate(page, "Worker Candidate 001");
    await expect(
      lostDetail.getByText(decision.errors.unavailable),
    ).toBeVisible();
    await expect(candidateItem(page, "Worker Candidate 001")).toContainText(
      undecidedEligibleStatus,
    );
    expect(approvalDrop.dropped()).toBe(1);
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      ready: 1,
      reviewActions: 1,
    });
    await lostDetail.getByRole("button", { name: decision.retry }).click();
    await expect(lostDetail.getByRole("alert")).toHaveCount(0);
    await expect(candidateItem(page, "Worker Candidate 001")).toContainText(
      approvedStatus(),
    );
    // The action's own revalidation refreshes the counts.
    await expectReviewProgress(page, { undecided: 54, ready: 1 });
    await page.unroute("**/roles/**/sourcing**", approvalDrop.handler);
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      ready: 1,
      reviewActions: 1,
    });
    await openCandidate(page, "Worker Candidate 002");
    await approveCandidate(page, approveAndNextButton(page));
    await expect(candidateItem(page, "Worker Candidate 002")).toContainText(
      approvedStatus(),
    );
    await expectReviewProgress(page, { undecided: 53, ready: 2 });

    // Approval alone only creates Ready candidates; it does not publish,
    // enrich, launch, release, or contact a provider.
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      ready: 2,
      memberships: 0,
      enrichmentOutbox: 0,
    });
    expect(await readSendingIntentFootprint(fixture.roleId)).toEqual(
      sendingBefore,
    );
    expect(await readReviewPublicationFootprint(fixture.roleId)).toMatchObject({
      batches: 0,
      memberships: [],
      publicationOutbox: [],
    });

    const thirdWorker = await openCandidate(page, "Worker Candidate 003");
    await thirdWorker.getByRole("button", { name: rejection.trigger }).click();
    const rejectionDrop = committedActionResponseDropper();
    await page.route("**/roles/**/sourcing**", rejectionDrop.handler);
    const rejectionDialog = page.getByRole("dialog", { name: rejection.title });
    await rejectionDialog
      .getByRole("button", { name: rejection.standards.too_senior })
      .click();
    await expect(rejectionDialog).toHaveCount(0);
    const lostRejection = await openCandidate(page, "Worker Candidate 003");
    await expect(
      lostRejection.getByText(rejection.errors.unavailable),
    ).toBeVisible();
    await expect(candidateItem(page, "Worker Candidate 003")).toContainText(
      undecidedEligibleStatus,
    );
    expect(rejectionDrop.dropped()).toBe(1);
    expect(await readCandidateRejectionFootprint(fixture.roleId)).toMatchObject(
      {
        rejected: 1,
        rejectionFeedback: 1,
      },
    );
    await lostRejection.getByRole("button", { name: rejection.retry }).click();
    await expect(lostRejection.getByRole("alert")).toHaveCount(0);
    await expect(candidateItem(page, "Worker Candidate 003")).toContainText(
      rejectedStatus(rejection.standards.too_senior),
    );
    await page.unroute("**/roles/**/sourcing**", rejectionDrop.handler);

    // Nothing else was decided: the other fifty-two stay undecided, and the
    // run picker and the Outreach hand-off say so.
    await expectReviewProgress(page, { undecided: 52, ready: 2 });
    const handoff = page.getByRole("link", {
      name: sourcing.reviewRuns.viewInOutreach.replace("{count, number}", "2"),
    });
    await expect(handoff).toHaveAttribute(
      "href",
      `/roles/${fixture.roleId}/outreach`,
    );
    const finishScreenshot = testInfo.outputPath(
      "review-publication-handoff.png",
    );
    await page.screenshot({ path: finishScreenshot, fullPage: true });
    await testInfo.attach("review-publication-handoff", {
      path: finishScreenshot,
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 320, height: 900 });
    const handoffOverflow = await page
      .locator('[data-slot="sidebar-inset"]')
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(handoffOverflow).toBeLessThanOrEqual(1);
    const handoffPhone = testInfo.outputPath(
      "review-publication-handoff-320.png",
    );
    await page.screenshot({ path: handoffPhone, fullPage: true });
    await testInfo.attach("review-publication-handoff-320", {
      path: handoffPhone,
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await handoff.click();

    const publishEntry = membersCard.getByRole("button", {
      name: members.publish.open,
      exact: true,
    });
    await expect(publishEntry).toBeEnabled();
    await publishEntry.click();
    let dialog = page.getByRole("dialog", { name: members.publish.title });
    await expect(
      dialog.getByRole("checkbox", {
        name: "Worker Candidate 001",
        exact: true,
      }),
    ).toBeEnabled();
    await expect(
      dialog.getByRole("checkbox", {
        name: "Worker Candidate 002",
        exact: true,
      }),
    ).toBeEnabled();
    await expect(
      dialog.getByRole("checkbox", {
        name: "Worker Candidate 003",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      dialog.getByRole("checkbox", {
        name: "Worker Candidate 004",
        exact: true,
      }),
    ).toHaveCount(0);
    await dialog
      .getByRole("checkbox", {
        name: "Worker Candidate 001",
        exact: true,
      })
      .check();
    const dialogScreenshot = testInfo.outputPath(
      "review-publication-selection.png",
    );
    await page.screenshot({ path: dialogScreenshot, fullPage: true });
    await testInfo.attach("review-publication-selection", {
      path: dialogScreenshot,
      contentType: "image/png",
    });
    await dialog
      .getByRole("button", { name: members.publish.close, exact: true })
      .last()
      .click();
    await expect(dialog).toHaveCount(0);
    expect(await readReviewPublicationFootprint(fixture.roleId)).toMatchObject({
      batches: 0,
      memberships: [],
      publicationOutbox: [],
    });

    // Reopening fresh-reads the Role-wide pool. Lose the first response after
    // it commits, then use the dialog's exact frozen request to replay once.
    await publishEntry.click();
    dialog = page.getByRole("dialog", { name: members.publish.title });
    await dialog
      .getByRole("checkbox", {
        name: "Worker Candidate 001",
        exact: true,
      })
      .check();
    let droppedResponses = 0;
    await page.route("**/roles/**/outreach**", async (route) => {
      if (droppedResponses > 0 || route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      await route.fetch();
      droppedResponses += 1;
      await route.abort("connectionfailed");
    });
    await dialog
      .getByRole("button", { name: /^Publish 1 candidate$/u })
      .click();
    await expect(
      dialog.getByText(members.publish.refusals.outcome_unknown),
    ).toBeVisible();
    expect(droppedResponses).toBe(1);

    const committed = await readReviewPublicationFootprint(fixture.roleId);
    expect(committed.batches).toBe(1);
    expect(committed.candidacies).toHaveLength(55);
    expect(committed.reviewResults).toHaveLength(55);
    expect(committed.candidacies).toEqual(
      expect.arrayContaining([
        { fullName: "Worker Candidate 001", state: "published" },
        { fullName: "Worker Candidate 002", state: "cpl_approved" },
        { fullName: "Worker Candidate 003", state: "cpl_rejected" },
        { fullName: "Worker Candidate 004", state: "surfaced" },
        { fullName: "Worker Candidate 055", state: "surfaced" },
      ]),
    );
    expect(committed.reviewResults).toEqual(
      expect.arrayContaining([
        { fullName: "Worker Candidate 001", disposition: "approved" },
        { fullName: "Worker Candidate 002", disposition: "approved" },
        { fullName: "Worker Candidate 003", disposition: "rejected" },
        { fullName: "Worker Candidate 004", disposition: "pending" },
        { fullName: "Worker Candidate 055", disposition: "pending" },
      ]),
    );
    expect(
      committed.reviewResults.filter((row) => row.disposition === "pending"),
    ).toHaveLength(52);
    expect(
      committed.reviewResults
        .filter((row) => row.disposition === "pending")
        .map((row) => row.fullName),
    ).toEqual(
      Array.from(
        { length: 52 },
        (_, index) => `Worker Candidate ${String(index + 4).padStart(3, "0")}`,
      ),
    );
    expect(committed.memberships).toEqual([
      expect.objectContaining({
        fullName: "Worker Candidate 001",
        status: "pending_enrichment",
      }),
    ]);
    const membership = committed.memberships[0];
    expect(membership).toBeDefined();
    expect(membership!.campaignVersionId).toBe(
      membership!.batchCampaignVersionId,
    );
    expect(committed.transitions).toEqual([
      {
        fullName: "Worker Candidate 001",
        toState: "published",
        sourceType: "campaign_membership",
        sourceId: membership!.membershipId,
        membershipId: membership!.membershipId,
      },
    ]);
    expect(committed.publicationOutbox).toEqual([
      {
        aggregateId: membership!.batchId,
        recordId: membership!.batchId,
        candidacyId: null,
        payloadKeys: [
          "candidacyId",
          "causationId",
          "companyId",
          "correlationId",
          "outboxEventId",
          "recordId",
          "roleId",
          "schemaVersion",
        ],
      },
    ]);
    expect(await readSendingIntentFootprint(fixture.roleId)).toEqual(
      sendingBefore,
    );

    await dialog
      .getByRole("button", { name: members.publish.retryCheck })
      .click();
    await expect(dialog).toHaveCount(0);
    expect(await readReviewPublicationFootprint(fixture.roleId)).toEqual(
      committed,
    );

    // The back navigation returns to the Sourcing tab and reads the
    // publication-invalidated count: one approved candidate remains Ready.
    await page.goBack();
    // Focus writes the open candidate into the address, so only the tab and
    // the step are compared.
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === new URL(sourcingUrl).pathname &&
        url.searchParams.get("step") === "review",
    );
    await page.reload();
    await expect(
      page.getByRole("link", {
        name: sourcing.reviewRuns.viewInOutreach.replace(
          "{count, number}",
          "1",
        ),
      }),
    ).toBeVisible();
    await expectReviewProgress(page, { undecided: 52, ready: 1 });
  });

  test("rejects persisted results with quick-pick and custom reasons without side effects", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [
      fixtureRow(1),
      fixtureRow(2),
    ]);
    await page.reload();
    await openReviewStep(page);
    const before = await readCandidateRejectionFootprint(fixture.roleId);
    const firstDetail = await openCandidate(page, "Candidate 1");

    await firstDetail.getByRole("button", { name: rejection.trigger }).click();
    const dialog = page.getByRole("dialog", { name: rejection.title });
    await expect(dialog).toBeVisible();
    const picker = testInfo.outputPath("candidate-rejection-picker.png");
    await page.screenshot({ path: picker, fullPage: true });
    await testInfo.attach("candidate-rejection-picker", {
      path: picker,
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 320, height: 900 });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      ),
    ).toBe(false);
    await expectNoAccessibilityViolations({
      attachmentName: "candidate-rejection-picker-320-axe",
      page,
      testInfo,
    });
    const pickerPhone = testInfo.outputPath(
      "candidate-rejection-picker-320.png",
    );
    await page.screenshot({ path: pickerPhone, fullPage: true });
    await testInfo.attach("candidate-rejection-picker-320", {
      path: pickerPhone,
      contentType: "image/png",
    });
    await dialog.getByRole("button", { name: rejection.cancel }).last().click();
    await expect(dialog).toHaveCount(0);
    expect(await readCandidateRejectionFootprint(fixture.roleId)).toEqual(
      before,
    );

    await page.setViewportSize({ width: 1280, height: 900 });
    await rejectCandidate(
      page,
      firstDetail.getByRole("button", { name: rejection.trigger }),
      rejection.standards.too_senior,
    );
    await expect(candidateItem(page, "Candidate 1")).toContainText(
      rejectedStatus(rejection.standards.too_senior),
    );
    expect(await readCandidateRejectionFootprint(fixture.roleId)).toEqual({
      ...before,
      reviewActions: before.reviewActions + 1,
      rejectionFeedback: before.rejectionFeedback + 1,
      rejected: before.rejected + 1,
    });

    // The rejection moved the Member on to the next candidate.
    const secondDetail = await openCandidate(page, "Candidate 2");
    await secondDetail.getByRole("button", { name: rejection.trigger }).click();
    const customDialog = page.getByRole("dialog", { name: rejection.title });
    await customDialog
      .getByLabel(rejection.customLabel)
      .fill("Missing the required customer discovery experience");
    const customSaved = nextDecisionResponse(page);
    await customDialog.getByRole("button", { name: rejection.save }).click();
    await expect(candidateItem(page, "Candidate 2")).toContainText(
      "Missing the required customer discovery experience",
    );
    await customSaved;
    expect(await readCandidateRejectionFootprint(fixture.roleId)).toEqual({
      ...before,
      reviewActions: before.reviewActions + 2,
      rejectionFeedback: before.rejectionFeedback + 2,
      rejected: before.rejected + 2,
    });

    await page.reload();
    await expectReviewProgress(page, { undecided: 0, ready: 0 });
    await expect(candidateItem(page, "Candidate 1")).toContainText(
      rejectedStatus(rejection.standards.too_senior),
    );
    await expect(candidateItem(page, "Candidate 2")).toContainText(
      "Missing the required customer discovery experience",
    );
    await expect(
      candidateDetail(page).getByRole("button", { name: decision.approve }),
    ).toHaveCount(0);
    await expect(
      candidateDetail(page).getByRole("button", { name: rejection.trigger }),
    ).toHaveCount(0);
    const saved = testInfo.outputPath("candidate-rejection-saved.png");
    await page.screenshot({ path: saved, fullPage: true });
    await testInfo.attach("candidate-rejection-saved", {
      path: saved,
      contentType: "image/png",
    });
  });
});

test.describe("the Sourcing tab's inline review across Members", () => {
  test("shows the other Member's stored decision when two Members decide one row", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [
      fixtureRow(1),
      fixtureRow(2),
    ]);
    await page.reload();
    await openReviewStep(page);
    await openCandidate(page, "Candidate 1");
    await expect(approveAndNextButton(page)).toBeEnabled();

    // The first Member's page is still open on controls the second Member's
    // decision has just made stale.
    const other = await decideSourcingResultAsAnotherMember(
      fixture.roleId,
      "Candidate 1",
      "approve",
    );
    expect(other.displayName).toBe("Second Reviewer");
    const before = await readCandidateApprovalFootprint(fixture.roleId);

    const stale = await openApprovalDialog(page, approveAndNextButton(page));
    const refused = nextDecisionResponse(page);
    await submitApproval(stale);
    await expect(stale).toBeHidden();
    await refused;

    // The refused approval is not shown as this Member's. The candidate is
    // the other Member's now, and says so beside the existing copy.
    const staleDetail = await openCandidate(page, "Candidate 1");
    await expect(staleDetail.getByRole("alert")).toContainText(
      decision.errors.existingApproved,
    );
    await expect(staleDetail.getByText(/^by Second Reviewer ·/u)).toBeVisible();
    await expect(
      staleDetail.getByText(/^by Synthetic Operator ·/u),
    ).toHaveCount(0);
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toEqual(
      before,
    );

    await page.reload();
    await expect(candidateItem(page, "Candidate 1")).toContainText(
      approvedStatus(),
    );
    await expect(
      (await openCandidate(page, "Candidate 1")).getByText(
        /^by Second Reviewer ·/u,
      ),
    ).toBeVisible();
    await expectReviewProgress(page, { undecided: 1 });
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
    // Eleven persisted failures each reload the page; keep per-assertion waits bounded.
    test.setTimeout(90_000);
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
      await expect(footerStatus(page)).toHaveText(expectedText);
      await expect(
        page.getByRole("button", { name: sourcing.run.runAgain }),
      ).toBeEnabled();
      // Nothing was left to review, so the one filled action is to run again.
      await expect(actionFooter(page).locator(".bg-primary")).toHaveCount(1);
    }
  });
});

test.describe("the Sourcing tab's action footer at phone width", () => {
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
    await openReviewStep(page);
    await expect(candidateItem(page, "Candidate 1")).toBeVisible();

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

    // The step switch wraps rather than scrolling the page, on both steps.
    await openSetupStep(page);
    await expect(
      page.getByRole("button", { name: sourcing.run.runAgain }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      ),
    ).toBe(false);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-run-phone-setup-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's action footer at desktop width", () => {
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
    await openReviewStep(page);
    await expect(candidateItem(page, "Candidate 1")).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-run-desktop-axe-results",
      page,
      testInfo,
    });
  });
});

test.describe("the Sourcing tab's inline review in dark mode at phone width", () => {
  test.use({ colorScheme: "dark", viewport: { width: 320, height: 900 } });

  test("keeps the Decision controls, the stored decisions and the reason dialog readable", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedApprovedRole(page, fixture.roleId, fixture.memberId);
    await requestRun(page);
    await settleQueuedSourcingRun(fixture.roleId, [
      fixtureRow(1),
      fixtureRow(2),
      fixtureRow(3),
    ]);
    await page.reload();
    await openReviewStep(page);
    await expectReviewProgress(page, { undecided: 3, ready: 0 });

    // At phone width the list stands alone; choosing a candidate opens it, and
    // approving moves on to the next one.
    await candidateItem(page, "Candidate 1").click();
    await approveCandidate(page, approveAndNextButton(page));
    const nextDetail = candidateDetail(page);
    await expect(
      nextDetail.getByRole("heading", { level: 3, name: "Candidate 2" }),
    ).toBeFocused();
    await nextDetail.getByRole("button", { name: rejection.trigger }).click();
    const dialog = page.getByRole("dialog", { name: rejection.title });
    await expectNoAccessibilityViolations({
      attachmentName: "candidate-rejection-dialog-dark-320-axe",
      page,
      testInfo,
    });
    const dialogScreenshot = testInfo.outputPath(
      "candidate-rejection-dialog-dark-320.png",
    );
    await page.screenshot({ path: dialogScreenshot, fullPage: true });
    await testInfo.attach("candidate-rejection-dialog-dark-320", {
      path: dialogScreenshot,
      contentType: "image/png",
    });
    await dialog
      .getByRole("button", { name: rejection.standards.too_senior })
      .click();
    await expect(
      candidateDetail(page).getByRole("heading", {
        level: 3,
        name: "Candidate 3",
      }),
    ).toBeVisible();
    await candidateDetail(page)
      .getByRole("button", { name: sourcing.review.back })
      .click();
    await expect(candidateItem(page, "Candidate 1")).toContainText(
      approvedStatus(),
    );
    await expect(candidateItem(page, "Candidate 2")).toContainText(
      rejectedStatus(rejection.standards.too_senior),
    );

    const hasHorizontalOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);
    await expectNoAccessibilityViolations({
      attachmentName: "candidate-review-decisions-dark-320-axe",
      page,
      testInfo,
    });
    const screenshot = testInfo.outputPath("candidate-review-dark-320.png");
    await page.screenshot({ path: screenshot, fullPage: true });
    await testInfo.attach("candidate-review-dark-320", {
      path: screenshot,
      contentType: "image/png",
    });
  });
});
