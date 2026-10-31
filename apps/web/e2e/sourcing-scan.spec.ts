import { expect } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  hasHorizontalOverflow,
  sourcingWorkspace,
} from "./sourcing-chat-locators";
import {
  attachScreenshot,
  runProgress,
  submitAction,
} from "./sourcing-component-locators";
import {
  approveCurrentSourcingVersion,
  countEvaluationJobs,
  countSourcingRuns,
  createSourcingFixture,
  exaProposalSpec,
  finishSeededExaSourcingRun,
  readNewestSourcingRunFacts,
  readSourcingRunAuditActions,
  seedExaSourcingRun,
  seedSourcingProposal,
  seedSourcingSystemTurn,
  type SourcingFixture,
} from "./sourcing-fixture";

const runStatus = englishMessages.Product.Role.sourcing.components.runStatus;

const promptText = "Find SDRs in New York.";

/** A plan with several variants, so a continuation has one left to issue. */
const threeVariantSpec = Object.freeze({
  ...exaProposalSpec,
  queryPlan: Object.freeze({
    schemaVersion: 1,
    variants: Object.freeze(
      ["SDRs in New York", "sales development reps in NYC", "SDR NYC"].map(
        (query) => Object.freeze({ numResults: 10, query }),
      ),
    ),
  }),
});

/** A plan with a judgement criterion, so a repair has the judge to enqueue. */
const judgedSpec = Object.freeze({
  ...exaProposalSpec,
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "judgement",
      max: null,
      min: null,
      signal: null,
      text: "Has sold to insurance companies",
      values: null,
      weight: "medium",
    }),
  ]),
});

type Seeded = Readonly<{
  fixture: SourcingFixture;
  runId: string;
  strategyId: string;
}>;

/** A chat with an approved proposal and one search in the state given. */
async function seedSearch(
  memberId: string,
  run: Parameters<typeof seedExaSourcingRun>[2],
  steps: readonly Readonly<{ code: string; detailCount: number | null }>[],
  options: { approved?: boolean; spec?: unknown } = {},
): Promise<Seeded> {
  const fixture = await createSourcingFixture(memberId);
  const saved = await seedSourcingProposal(fixture, {
    additions: [],
    promptText,
    spec: options.spec ?? threeVariantSpec,
  });
  if (options.approved ?? true) {
    await approveCurrentSourcingVersion(saved.strategyId);
  }
  const runId = await seedExaSourcingRun(fixture.roleId, fixture.memberId, run);
  for (const step of steps) await seedSourcingSystemTurn(runId, [step]);
  return { fixture, runId, strategyId: saved.strategyId };
}

/**
 * PRO-488. A search's progress in the transcript: its rows, how it ended in
 * words, what it spent, and the buttons that ask for the next step. Each state
 * is seeded as the worker leaves it, because the production lane runs no worker.
 */
test.describe("the Sourcing tab's search progress", () => {
  test("shows each step as it was written, with the profiles read and the cost so far, and Stop search stops it", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const { fixture } = await seedSearch(
      syntheticSession.ids.memberId,
      { costMicroUsd: 97_000, status: "running" },
      [
        { code: "searching", detailCount: null },
        { code: "reading_profiles", detailCount: 12 },
      ],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    const progress = runProgress(page);
    // One row says both that the search runs and how far it has read.
    await expect(progress.getByRole("listitem")).toHaveText([
      "Searching with Exa, 12 profiles returned so far",
    ]);
    await expect(
      progress.getByText("Spent $0.10 of $2.50 on Exa searches", {
        exact: true,
      }),
    ).toBeVisible();
    await attachScreenshot(page, testInfo, "sourcing-search-progress-running");

    await submitAction(
      page,
      progress.getByRole("button", { name: runStatus.stop }),
    );

    await expect(
      runProgress(page).getByText(runStatus.stopped, { exact: true }),
    ).toBeVisible();
    await expect(
      runProgress(page).getByRole("button", { name: runStatus.stop }),
    ).toHaveCount(0);
    expect(await readNewestSourcingRunFacts(fixture.roleId)).toMatchObject({
      status: "cancelled",
    });
    await page.reload();
    await expect(
      runProgress(page).getByText(runStatus.stopped, { exact: true }),
    ).toBeVisible();
  });

  test("says in words that a search stopped at its cost cap, and still offers Find more with its spend stated", async ({
    page,
    syntheticSession,
  }) => {
    const { fixture } = await seedSearch(
      syntheticSession.ids.memberId,
      {
        costCapMicroUsd: 2_500_000,
        costMicroUsd: 2_500_000,
        providerCursor: { cursor: "1", state: "more_available" },
        status: "completed",
        stopReason: "credit_cap",
      },
      [{ code: "reading_profiles", detailCount: 87 }],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    const progress = runProgress(page);
    await expect(
      progress.getByText("Searched with Exa, which returned 87 profiles", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      progress.getByText(runStatus.stopReasons.creditCap, { exact: true }),
    ).toBeVisible();
    await expect(
      progress.getByText("Spent $2.50 of $2.50 on Exa searches", {
        exact: true,
      }),
    ).toBeVisible();
    // The cap is per search: a continuation is a new search with its own, and
    // the button says what it can cost.
    await expect(
      progress.getByRole("button", { name: runStatus.findMore }),
    ).toBeEnabled();
    await expect(
      progress.getByText(
        "Starts a new search with Exa for more people, costing up to $2.50.",
        { exact: true },
      ),
    ).toBeVisible();
  });

  test.describe("a search with nothing left to continue", () => {
    for (const [name, providerCursor] of [
      [
        "its cursor is past the last variant of the plan",
        { cursor: "3", state: "more_available" },
      ],
      [
        "its provider has nothing more",
        { cursor: "1", state: "provider_exhausted" },
      ],
    ] as const) {
      test(`offers no Find more when ${name}`, async ({
        page,
        syntheticSession,
      }) => {
        const { fixture } = await seedSearch(
          syntheticSession.ids.memberId,
          {
            providerCursor,
            status: "completed",
            stopReason: "target_reached",
          },
          [{ code: "reading_profiles", detailCount: 50 }],
        );
        await page.goto(`/roles/${fixture.roleId}/sourcing`);
        await sourcingWorkspace(page);

        await expect(
          runProgress(page).getByText(
            "Searched with Exa, which returned 50 profiles",
            {
              exact: true,
            },
          ),
        ).toBeVisible();
        await expect(
          runProgress(page).getByRole("button", { name: runStatus.findMore }),
        ).toHaveCount(0);
      });
    }
  });

  test("reads cost 210,000 micro-dollars against a 2,500,000 cap as $0.21 of $2.50", async ({
    page,
    syntheticSession,
  }) => {
    const { fixture } = await seedSearch(
      syntheticSession.ids.memberId,
      {
        costMicroUsd: 210_000,
        status: "completed",
        stopReason: "pool_exhausted",
      },
      [{ code: "reading_profiles", detailCount: 40 }],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    await expect(
      runProgress(page).getByText("Spent $0.21 of $2.50 on Exa searches", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      runProgress(page).getByText(runStatus.stopReasons.poolExhausted, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      runProgress(page).getByRole("button", { name: runStatus.findMore }),
    ).toHaveCount(0);
  });

  test("continues a search that stopped with variants left through Find more", async ({
    page,
    syntheticSession,
  }) => {
    const { fixture } = await seedSearch(
      syntheticSession.ids.memberId,
      {
        costMicroUsd: 400_000,
        providerCursor: { cursor: "1", state: "more_available" },
        status: "completed",
        stopReason: "target_reached",
      },
      [{ code: "reading_profiles", detailCount: 50 }],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    expect(await countSourcingRuns(fixture.roleId)).toBe(1);

    await submitAction(
      page,
      runProgress(page).getByRole("button", { name: runStatus.findMore }),
    );

    expect(await countSourcingRuns(fixture.roleId)).toBe(2);
    expect(await readNewestSourcingRunFacts(fixture.roleId)).toMatchObject({
      costCapMicroUsd: "2500000",
      source: "exa_search",
      status: "queued",
    });
    // The continuation is under way, and the page shows it beside the first,
    // which stays the search it was: finished and read, never "stopped".
    await expect(
      page.getByText(runStatus.steps.searching.active, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Searched with Exa, which returned 50 profiles", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(runStatus.stopped, { exact: true }),
    ).toHaveCount(0);
    // The button was spent: the first search can no longer be continued.
    await expect(
      page.getByRole("button", { name: runStatus.findMore }),
    ).toHaveCount(0);
  });

  test("a stale tab continues nothing and starts nothing when the search has moved on", async ({
    page,
    syntheticSession,
  }) => {
    const { fixture, strategyId } = await seedSearch(
      syntheticSession.ids.memberId,
      {
        providerCursor: { cursor: "1", state: "more_available" },
        status: "completed",
        stopReason: "target_reached",
      },
      [{ code: "reading_profiles", detailCount: 50 }],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    // Another tab continued it already: a newer search is now the newest.
    await seedExaSourcingRun(fixture.roleId, fixture.memberId, {
      status: "completed",
      stopReason: "target_reached",
      strategyId,
    });
    expect(await countSourcingRuns(fixture.roleId)).toBe(2);

    await submitAction(
      page,
      runProgress(page).getByRole("button", { name: runStatus.findMore }),
    );

    // The refusal refreshes the page to the search that is newest now, so
    // nothing was continued and the newest search is the one already there.
    expect(await countSourcingRuns(fixture.roleId)).toBe(2);
    expect(await readNewestSourcingRunFacts(fixture.roleId)).toMatchObject({
      status: "completed",
    });
  });

  test("Try again in a stale tab starts nothing when a newer search exists", async ({
    page,
    syntheticSession,
  }) => {
    const { fixture, strategyId } = await seedSearch(
      syntheticSession.ids.memberId,
      { failureCode: "provider_timeout", status: "failed" },
      [{ code: "searching", detailCount: null }],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    await seedExaSourcingRun(fixture.roleId, fixture.memberId, {
      failureCode: "provider_timeout",
      status: "failed",
      strategyId,
    });

    await submitAction(
      page,
      runProgress(page).getByRole("button", { name: runStatus.tryAgain }),
    );

    // Refused as a stale press: no third search, and the newest is still the
    // failed one another tab left.
    expect(await countSourcingRuns(fixture.roleId)).toBe(2);
    expect(await readNewestSourcingRunFacts(fixture.roleId)).toMatchObject({
      status: "failed",
    });
  });

  test("draws a search that failed before the worker ever wrote a row, with Try again", async ({
    page,
    syntheticSession,
  }) => {
    const { fixture } = await seedSearch(
      syntheticSession.ids.memberId,
      { failureCode: "workflow_retries_exhausted", status: "failed" },
      [],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    await expect(
      runProgress(page).getByText(runStatus.failures.workflowRetriesExhausted, {
        exact: true,
      }),
    ).toBeVisible();
    await submitAction(
      page,
      runProgress(page).getByRole("button", { name: runStatus.tryAgain }),
    );
    expect(await countSourcingRuns(fixture.roleId)).toBe(2);
  });

  test("returns to the previous search when a later one is stopped, and shows each as it was", async ({
    page,
    syntheticSession,
  }) => {
    const { fixture, strategyId } = await seedSearch(
      syntheticSession.ids.memberId,
      {
        costMicroUsd: 300_000,
        status: "completed",
        stopReason: "pool_exhausted",
      },
      [{ code: "reading_profiles", detailCount: 40 }],
    );
    // A second search starts and is then stopped, so it never counts.
    const second = await seedExaSourcingRun(fixture.roleId, fixture.memberId, {
      costMicroUsd: 50_000,
      status: "running",
      strategyId,
    });
    await seedSourcingSystemTurn(second, [
      { code: "reading_profiles", detailCount: 9 },
    ]);
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    await submitAction(
      page,
      runProgress(page).getByRole("button", { name: runStatus.stop }),
    );

    // The earlier search is as it ended; the stopped one reads as stopped.
    await expect(
      page.getByText("Searched with Exa, which returned 40 profiles", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(runStatus.stopped, { exact: true }),
    ).toHaveCount(1);
    await expect(
      page.getByText("Spent $0.30 of $2.50 on Exa searches", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await sourcingWorkspace(page);
    await expect(
      page.getByText(runStatus.stopped, { exact: true }),
    ).toHaveCount(1);
    await expect(
      page.getByText("Searched with Exa, which returned 40 profiles", {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("brings a settled search in through the poll, without a reload", async ({
    page,
    syntheticSession,
  }) => {
    const { fixture, runId } = await seedSearch(
      syntheticSession.ids.memberId,
      { costMicroUsd: 90_000, status: "running" },
      [{ code: "searching", detailCount: null }],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    await expect(
      runProgress(page).getByText(runStatus.steps.searching.active, {
        exact: true,
      }),
    ).toBeVisible();

    await seedSourcingSystemTurn(runId, [
      { code: "reading_profiles", detailCount: 64 },
    ]);
    await finishSeededExaSourcingRun(runId, {
      costMicroUsd: 410_000,
      stopReason: "target_reached",
    });

    await expect(
      runProgress(page).getByText(
        "Searched with Exa, which returned 64 profiles",
        {
          exact: true,
        },
      ),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      runProgress(page).getByText("Spent $0.41 of $2.50 on Exa searches", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      runProgress(page).getByRole("button", { name: runStatus.stop }),
    ).toHaveCount(0);
  });

  test("names an Exa rate limit in plain words, and Try again requests the search again", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const { fixture } = await seedSearch(
      syntheticSession.ids.memberId,
      { failureCode: "provider_rate_limited", status: "failed" },
      [
        { code: "searching", detailCount: null },
        { code: "failed", detailCount: null },
      ],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    const progress = runProgress(page);
    await expect(
      progress.getByText(runStatus.failed, { exact: true }),
    ).toBeVisible();
    await expect(
      progress.getByText(runStatus.failures.providerRateLimited, {
        exact: true,
      }),
    ).toBeVisible();
    await attachScreenshot(page, testInfo, "sourcing-search-progress-failed");
    expect(await countSourcingRuns(fixture.roleId)).toBe(1);

    await submitAction(
      page,
      progress.getByRole("button", { name: runStatus.tryAgain }),
    );

    expect(await countSourcingRuns(fixture.roleId)).toBe(2);
    expect(await readNewestSourcingRunFacts(fixture.roleId)).toMatchObject({
      source: "exa_search",
      status: "queued",
    });
  });

  test("repairs a search whose judging failed through the rescore door, without searching again", async ({
    page,
    syntheticSession,
  }) => {
    const { fixture, runId } = await seedSearch(
      syntheticSession.ids.memberId,
      {
        failureCode: "sourcing_scoring_incomplete",
        status: "failed",
        unevaluatedResults: 2,
      },
      [{ code: "judging", detailCount: 2 }],
      { spec: judgedSpec },
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);

    await expect(
      runProgress(page).getByText(
        runStatus.failures.sourcingScoringIncomplete,
        {
          exact: true,
        },
      ),
    ).toBeVisible();
    expect(await readSourcingRunAuditActions(runId)).toEqual([]);
    await submitAction(
      page,
      runProgress(page).getByRole("button", { name: runStatus.tryAgain }),
    );

    // The real door accepted the Exa run it was named and enqueued the judge:
    // the run is evaluating again, a repair was recorded, and no search ran.
    await expect(runProgress(page).getByRole("alert")).toHaveCount(0);
    expect(await readSourcingRunAuditActions(runId)).toEqual([
      "sourcing.rescore_requested",
    ]);
    expect(await countSourcingRuns(fixture.roleId)).toBe(1);
    expect(await countEvaluationJobs(runId)).toBe(1);
    expect(await readNewestSourcingRunFacts(fixture.roleId)).toMatchObject({
      id: runId,
      status: "evaluating",
    });
    await expect(
      runProgress(page).getByText(runStatus.failed, { exact: true }),
    ).toHaveCount(0);
    await expect(
      runProgress(page).getByText("Judging 2 profiles", { exact: true }),
    ).toBeVisible();
  });
});

test.describe("the Sourcing tab's search progress at phone width", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("renders a failed and a completed search without horizontal overflow and passes an accessibility scan", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const { fixture } = await seedSearch(
      syntheticSession.ids.memberId,
      { failureCode: "provider_timeout", status: "failed" },
      [
        { code: "reading_profiles", detailCount: 31 },
        { code: "failed", detailCount: null },
      ],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    await expect(
      runProgress(page).getByRole("button", { name: runStatus.tryAgain }),
    ).toBeVisible();

    expect(await hasHorizontalOverflow(page)).toBe(false);
    const tryAgain = await runProgress(page)
      .getByRole("button", { name: runStatus.tryAgain })
      .boundingBox();
    expect(tryAgain!.height).toBeGreaterThanOrEqual(44);
    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-search-progress-phone-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-search-progress-phone");
  });
});

test.describe("the Sourcing tab's search progress in dark mode", () => {
  test.use({ colorScheme: "dark" });

  test("renders a completed search with Find more without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const { fixture } = await seedSearch(
      syntheticSession.ids.memberId,
      {
        providerCursor: { cursor: "1", state: "more_available" },
        status: "completed",
        stopReason: "target_reached",
      },
      [{ code: "reading_profiles", detailCount: 50 }],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    await expect(
      runProgress(page).getByRole("button", { name: runStatus.findMore }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-find-more-dark-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-find-more-dark");
  });

  test("renders a running and a failed search without contrast violations", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const { fixture } = await seedSearch(
      syntheticSession.ids.memberId,
      { failureCode: "provider_rate_limited", status: "failed" },
      [
        { code: "searching", detailCount: null },
        { code: "failed", detailCount: null },
      ],
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await sourcingWorkspace(page);
    await expect(
      runProgress(page).getByText(runStatus.failed, { exact: true }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-search-progress-dark-axe",
      page,
      testInfo,
    });
    await attachScreenshot(page, testInfo, "sourcing-search-progress-dark");
  });
});
