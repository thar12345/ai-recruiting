import { expect, type Page, type Request } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { describeOutreachRscRequest } from "./outreach-request";
import {
  candidateDetail,
  candidateItem,
  openAllowanceEditor,
  openReviewStep,
  sourcingWorkspace,
} from "./sourcing-review-locators";
import {
  appendConcurrentStrategyVersion,
  createSourcingFixture,
  seedSourcingChatTurn,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  settleSourcingChatTurn,
  settleSourcingRescore,
  settleSourcingRunEvaluation,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;

/** Lets sixty seconds of the page's own time pass and expects nothing to have
 * asked the server for anything. A production Link can prefetch this same
 * pathname at any moment, which is not the poll this forbids, so the shared
 * oracle classifies each RSC request instead of counting every one of them;
 * the broader fetch/XHR count additionally catches any surviving poller this
 * oracle would not recognise as a refresh (a Server Action POST, for
 * instance). The listener is attached for the window only, so a step switch
 * made between two windows is not counted. */
async function expectIdleForSixtySeconds(
  page: Page,
  roleId: string,
): Promise<void> {
  let refreshes = 0;
  const backgroundRequests: string[] = [];
  const onRequest = (request: Request) => {
    const described = describeOutreachRscRequest(
      {
        headers: request.headers(),
        method: request.method(),
        url: request.url(),
      },
      `/roles/${roleId}/sourcing`,
    );
    if (described?.kind === "refresh") {
      refreshes += 1;
    }
    const headers = request.headers();
    const isLinkPrefetch =
      headers["next-router-prefetch"] !== undefined ||
      headers["next-router-segment-prefetch"] !== undefined;
    const resourceType = request.resourceType();
    if (
      (resourceType === "fetch" || resourceType === "xhr") &&
      !isLinkPrefetch
    ) {
      backgroundRequests.push(
        `${request.method()} ${new URL(request.url()).pathname}`,
      );
    }
  };
  page.on("request", onRequest);
  try {
    await page.clock.runFor(60_000);
  } finally {
    page.off("request", onRequest);
  }
  expect(refreshes).toBe(0);
  expect(backgroundRequests).toEqual([]);
}

const twoTitlesSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze([
        "Founding Account Executive",
        "Account Executive",
      ]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

const concurrentSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Priya Raman"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

// PRO-306 (S7). A checklist version with a code requirement, an AI-judged
// requirement and an AI-judged preference: the one shape that puts a settled
// scan, a rescore and a judged run on the same page.
const judgedChecklistSpec = Object.freeze({
  kind: "checklist" as const,
  schemaVersion: 1 as const,
  filters: twoTitlesSpec.filters,
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "judgement" as const,
      max: null,
      min: null,
      signal: null,
      text: "mentors other engineers",
      values: null,
      weight: "low" as const,
    }),
  ]),
  sort: "stable" as const,
  requirements: Object.freeze([
    Object.freeze({
      id: "tenure-in-role",
      label: "12-24 months in current role",
      rule: Object.freeze({
        kind: "role_tenure_months" as const,
        min: 12,
        max: 24,
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
    Object.freeze({
      id: "payments-infra",
      label: "Has worked on payments infrastructure",
      rule: Object.freeze({
        kind: "judgement" as const,
        text: "has worked on payments infrastructure",
      }),
      allowance: Object.freeze({ min: null, max: null }),
      origin: "agent" as const,
    }),
  ]),
  definitions: Object.freeze([]),
  notes: Object.freeze({
    assumptions: Object.freeze([]),
    answers: Object.freeze([]),
  }),
});

function checklistFixtureRow(
  fullName: string,
  providerRank: number,
  tenureMonths: number,
): SourcingRunResultFixtureRow {
  const startedAt = new Date();
  startedAt.setUTCMonth(startedAt.getUTCMonth() - tenureMonths);
  return Object.freeze({
    currentCompanyName: "Ramp",
    currentTitle: "Account Executive",
    employment: Object.freeze({
      current: Object.freeze([
        Object.freeze({
          employerName: "Ramp",
          startDate: Object.freeze({
            precision: "day" as const,
            value: startedAt.toISOString().slice(0, 10),
          }),
          title: "Account Executive",
        }),
      ]),
    }),
    fullName,
    linkedinUrl: `https://www.linkedin.com/in/${fullName
      .toLowerCase()
      .replaceAll(" ", "-")}`,
    providerRank,
  });
}

// PRO-264 (F14). A signal criterion plus one judgement criterion, the same
// shape `sourcing-run.spec.ts`'s F7/F13 `rankedSpec` uses, so a settled run
// against it reaches "evaluating" and then a judged "completed" rather than
// completing outright.
const judgedRankingSpec = Object.freeze({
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
 * PRO-252 (F2). The Sourcing tab against real rows: the stored strategy, not a
 * fixture, and removing a chip appends an immutable version that survives
 * reload. The run stays disabled and honest; approval is exercised end to end
 * in `sourcing-approval.spec.ts` (F5).
 */
test.describe("the Sourcing tab's stored strategy", () => {
  test("shows an honest empty state for a Role with no strategy yet", async ({
    page,
    syntheticSession,
  }, testInfo) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const response = await page.goto(`/roles/${fixture.roleId}/sourcing`);
    expect(response?.status()).toBe(200);

    await expect(
      page.getByText(sourcing.strategy.filtersEmptyDescription, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /^Remove /u })).toHaveCount(
      0,
    );
    // The Role Brain is approved, so the composer is live even with no chat
    // history yet; there is nothing to approve until a strategy has a
    // filter, and running a search remains disabled, honest until F6 lands.
    await expect(
      page.getByText(sourcing.chat.emptyState, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByLabel(sourcing.chat.inputLabel, { exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByText(sourcing.approval.blocked.emptyStrategy, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.run.notApproved, { exact: true }),
    ).toBeVisible();

    await expectNoAccessibilityViolations({
      attachmentName: "sourcing-empty-state-axe-results",
      page,
      testInfo,
    });
  });

  test("renders the stored chips server-side", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      twoTitlesSpec,
      "Current title includes Founding Account Executive, Account Executive",
      "No ranking criteria yet.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText("Founding Account Executive", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Account Executive", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.strategy.groups.currentTitle, { exact: true }),
    ).toBeVisible();
  });

  test("S1 (PRO-300): a legacy version still shows Filters/Ranking tabs, not the checklist card, and still runs", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      twoTitlesSpec,
      "Current title includes Founding Account Executive, Account Executive",
      "No ranking criteria yet.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByRole("tab", { name: sourcing.strategy.filtersTab }),
    ).toBeVisible();
    await expect(
      page.getByRole("tab", { name: sourcing.strategy.rankingTab }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: sourcing.checklist.title }),
    ).toHaveCount(0);

    await page.getByRole("button", { name: sourcing.approval.approve }).click();
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();
    const actionResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await page.getByRole("button", { name: sourcing.footer.runSearch }).click();
    expect((await actionResponse).ok()).toBe(true);
    await expect(
      page.getByText(sourcing.run.queued, { exact: true }),
    ).toBeVisible();
  });

  test("removing a chip saves a version that survives reload", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      twoTitlesSpec,
      "Current title includes Founding Account Executive, Account Executive",
      "No ranking criteria yet.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page
      .getByRole("button", { name: "Remove Account Executive" })
      .click();

    await expect(
      page.getByRole("alert").getByText(/Version 2 saved/u),
    ).toBeVisible();
    await expect(
      page.getByText("Account Executive", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Founding Account Executive", { exact: true }),
    ).toBeVisible();

    await page.reload();
    await expect(
      (await sourcingWorkspace(page)).getByText("Account Executive", {
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Founding Account Executive", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/Version 2/u)).toBeVisible();
  });

  test("a concurrent save is refused and the tab shows fresh chips", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      twoTitlesSpec,
      "Current title includes Founding Account Executive, Account Executive",
      "No ranking criteria yet.",
    );

    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText("Account Executive", {
        exact: true,
      }),
    ).toBeVisible();

    // Another tab's save lands first, while this one still holds the stale
    // version and lock it loaded with.
    await appendConcurrentStrategyVersion(
      fixture.roleId,
      fixture.memberId,
      concurrentSpec,
      "Current title includes Priya Raman",
      "No ranking criteria yet.",
      "Replaced the search entirely",
    );

    await page
      .getByRole("button", { name: "Remove Founding Account Executive" })
      .click();

    await expect(
      page
        .getByRole("alert")
        .getByText(sourcing.actionFeedback.conflict, { exact: true }),
    ).toBeVisible();
    // The refresh the conflict triggers shows the version that actually won
    // the race, not the one this tab tried to save over it.
    await expect(page.getByText("Priya Raman", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Founding Account Executive", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Account Executive", { exact: true }),
    ).toHaveCount(0);
  });

  test("issues no network requests while idle", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      twoTitlesSpec,
      "Current title includes Founding Account Executive, Account Executive",
      "No ranking criteria yet.",
    );
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText("Founding Account Executive", {
        exact: true,
      }),
    ).toBeVisible();

    // A production Link can prefetch this same pathname at any moment, which is
    // not the poll this test forbids, so the shared oracle classifies each RSC
    // request instead of counting every one of them.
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
      if (described?.kind === "refresh") {
        refreshes += 1;
      }
    });
    await page.clock.runFor(60_000);
    expect(refreshes).toBe(0);
  });

  test("issues no background requests while idle with settled chat turns, consulted sources, a kept preview and a judged run already on the page", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      judgedRankingSpec,
      "Current title includes Founding Account Executive",
      "Company set: Notion (high); Sold to finance teams (medium)",
    );

    const plainTurn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await settleSourcingChatTurn(
      plainTurn.jobId,
      judgedRankingSpec,
      "Current title includes Founding Account Executive",
      "Company set: Notion (high); Sold to finance teams (medium)",
      "I set up a search for founding account executives who worked at Notion.",
    );

    // A second, later turn carries what F9 and F12 each proved separately: a
    // kept preview sample and the sources a web search consulted.
    const groundedTurn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Show me a sample, and where you confirmed Notion",
    );
    await settleSourcingChatTurn(
      groundedTurn.jobId,
      judgedRankingSpec,
      "Current title includes Founding Account Executive",
      "Company set: Notion (high); Sold to finance teams (medium)",
      "I checked Notion's own careers page and previewed the pool.",
      [],
      Object.freeze({
        matchCount: 42,
        matchCountRelation: null,
        samples: Object.freeze([
          Object.freeze({
            currentCompanyName: "Notion",
            currentTitle: "Founding Account Executive",
            fullName: "Preview Sample Priya",
            linkedinUrl: "https://www.linkedin.com/in/preview-sample-priya",
          }),
        ]),
      }),
      Object.freeze([
        Object.freeze({
          title: "Notion careers",
          url: "https://www.notion.so/careers",
        }),
      ]),
    );

    // F7/F13: a completed, judged run -- the same two rows and default judge
    // `sourcing-run.spec.ts` uses. The run is requested through the real
    // Approve and Run controls, because only `private.request_sourcing_run`
    // writes a job the worker doors can claim; the idle window is measured on
    // a fresh load afterwards.
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page.getByRole("button", { name: sourcing.approval.approve }).click();
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();
    const runRequested = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await page.getByRole("button", { name: sourcing.footer.runSearch }).click();
    expect((await runRequested).ok()).toBe(true);
    const judgedRows: readonly SourcingRunResultFixtureRow[] = [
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
        },
        fullName: "Notion Match Priya",
        linkedinUrl: "https://www.linkedin.com/in/notion-match-priya",
        providerRank: 2,
      },
    ];
    await settleQueuedSourcingRun(fixture.roleId, judgedRows);
    await settleSourcingRunEvaluation(fixture.roleId);

    // A bare visit would open Review, because the run has candidates left to
    // decide, so Set up is asked for by name. The idle window is measured on
    // each step in turn.
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing?step=setup`);

    // Every one of F14's four preconditions is already on the page before
    // the idle window starts: two settled turns, one carrying a kept preview
    // and consulted sources, and a completed, judged run. The turns and the
    // preview are on Set up; the run's rows are on Review.
    await expect(
      (await sourcingWorkspace(page)).getByText(
        "I set up a search for founding account executives who worked at Notion.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        "I checked Notion's own careers page and previewed the pool.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.chat.webSources.label, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        sourcing.chat.preview.matchCount.replace("{count}", "42"),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText(sourcing.run.scoring, { exact: true }),
    ).toHaveCount(0);
    await expectIdleForSixtySeconds(page, fixture.roleId);

    await openReviewStep(page);
    // The best-scored candidate is selected by default, so the pane is read
    // without a click that would add a request to an idle page.
    await expect(
      candidateDetail(page).getByRole("heading", {
        level: 3,
        name: /^Notion Match Priya/u,
      }),
    ).toBeVisible();
    await expect(candidateDetail(page)).toContainText("Tier 1");
    await expectIdleForSixtySeconds(page, fixture.roleId);
  });
  test("issues no background requests while idle with a settled checklist scan, a rescore and a judged run on the page", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      judgedChecklistSpec,
      "Current title includes Founding Account Executive, Account Executive",
      "Requirements: 12-24 months in current role; has worked on payments infrastructure (AI-judged); Preferences: mentors other engineers (AI-judged)",
    );
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await page
      .getByRole("button", { name: sourcing.footer.approveChecklist })
      .click();
    await expect(
      page.getByRole("button", { name: sourcing.approval.undo }),
    ).toBeVisible();
    const runRequested = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await page.getByRole("button", { name: sourcing.footer.runSearch }).click();
    expect((await runRequested).ok()).toBe(true);

    // The judge sees the three code survivors in provider-rank order (p1..p3);
    // the fourth person fails the code requirement and is never judged.
    await settleQueuedSourcingRun(fixture.roleId, [
      checklistFixtureRow("Judged Match Maya", 1, 18),
      checklistFixtureRow("Judged Partly Pat", 2, 18),
      checklistFixtureRow("Judged Rejected Riley", 3, 18),
      checklistFixtureRow("Code Hidden Harper", 4, 1),
    ]);
    const verdicts = Object.freeze({ p1: "met", p2: "partly", p3: "not" });
    await settleSourcingRunEvaluation(fixture.roleId, { verdicts });

    // A tuning edit through the real allowance stepper requests a rescore of
    // that judged run; the rescore's own survivors are judged again.
    await page.reload();
    const editor = await openAllowanceEditor(
      page,
      "12-24 months in current role",
    );
    await editor.getByRole("button", { name: "Increase" }).first().click();
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await editor
      .getByRole("button", {
        name: "Save allowance: 12-24 months in current role",
      })
      .click();
    expect((await saved).ok()).toBe(true);
    await settleSourcingRescore(fixture.roleId);
    await settleSourcingRunEvaluation(fixture.roleId, { verdicts });

    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(page.getByRole("tab", { name: "Matches (1)" })).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Near misses (1)" }),
    ).toBeVisible();
    await expect(candidateItem(page, "Judged Match Maya")).toBeVisible();
    // Let the initial checklist URL canonicalization and the step pin finish
    // before measuring idle requests; the default Matches tab is reflected in
    // the URL once alongside the step the server chose.
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === `/roles/${fixture.roleId}/sourcing` &&
        url.searchParams.get("step") === "review" &&
        url.searchParams.get("resultsBand") === "match",
    );
    await expect(
      page.getByText(sourcing.run.scoring, { exact: true }),
    ).toHaveCount(0);

    await expectIdleForSixtySeconds(page, fixture.roleId);
  });
});
