import { expect, type Page, type Route } from "@playwright/test";

import englishMessages from "../messages/en.json";
import {
  approvalTags,
  openApprovalDialog,
  submitApproval,
} from "./candidate-decision";
import { test } from "./authenticated-test";
import { describeOutreachRscRequest } from "./outreach-request";
import {
  approveAndNextButton,
  candidateDetail,
  candidateItem,
  openAllowanceEditor,
  openReviewStep,
  openSetupStep,
} from "./sourcing-review-locators";
import {
  createSourcingFixture,
  seedSourcingChatTurn,
  seedSourcingStrategy,
  settleQueuedSourcingRun,
  settleSourcingRescore,
  settleSourcingRunEvaluation,
  type SourcingRunResultFixtureRow,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;

/**
 * PRO-431. The Sourcing tab polls one small status route while work is in
 * flight and refreshes the route only when that status changes. These stories
 * run on the production lane, where no worker runs: each settlement is written
 * through the real worker-only doors, and the page's clock is faked so a tick
 * is a `runFor` rather than a wait.
 */

const statusPollIntervalMilliseconds = 2_000;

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

/** One signal and one judgement criterion, so a settled run stays
 * "evaluating" until its judgement pass is settled. */
const judgedSpec = Object.freeze({
  filters: oneFilterSpec.filters,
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

const accountExecutiveFilters = Object.freeze([
  Object.freeze({
    companyIds: null,
    field: "current_title",
    max: null,
    min: null,
    mode: "include",
    radiusKm: null,
    values: Object.freeze(["Account Executive"]),
  }),
]);

/** "At least 5 years of experience": 8 years matches, 3 years is hidden until
 * the tolerance below the floor is raised to 5. */
const yearsSpec = Object.freeze({
  kind: "checklist" as const,
  schemaVersion: 1 as const,
  filters: accountExecutiveFilters,
  ranking: Object.freeze([]),
  sort: "stable" as const,
  requirements: Object.freeze([
    Object.freeze({
      id: "years-experience",
      label: "At least 5 years of experience",
      rule: Object.freeze({
        kind: "years_of_experience" as const,
        min: 5,
        max: null,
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

function monthsAgo(months: number): Readonly<{
  precision: "day";
  value: string;
}> {
  const date = new Date();
  date.setUTCMonth(date.getUTCMonth() - months);
  return { precision: "day", value: date.toISOString().slice(0, 10) };
}

function yearsRow(
  name: string,
  rank: number,
  months: number,
): SourcingRunResultFixtureRow {
  return {
    currentCompanyName: "Ramp",
    currentTitle: "Account Executive",
    employment: {
      current: [
        {
          employerName: "Ramp",
          startDate: monthsAgo(months),
          title: "Account Executive",
        },
      ],
    },
    fullName: name,
    linkedinUrl: `https://www.linkedin.com/in/${name.toLowerCase().replaceAll(" ", "-")}`,
    providerRank: rank,
  };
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

async function seedAndApprove(
  page: Page,
  roleId: string,
  memberId: string,
  spec: unknown,
  approveLabel: string,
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
  await page.getByRole("button", { name: approveLabel }).click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
}

async function requestRun(page: Page, label: string): Promise<void> {
  const actionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/sourcing"),
  );
  await page.getByRole("button", { name: label }).click();
  expect((await actionResponse).ok()).toBe(true);
}

type StatusRequests = Readonly<{
  finished: () => number;
  started: () => number;
}>;

/** The status route's own requests, counted as they start and as they end,
 * whether they finish or are aborted. */
function watchStatusRequests(page: Page, roleId: string): StatusRequests {
  let started = 0;
  let finished = 0;
  const isStatus = (url: string) =>
    new URL(url).pathname === `/api/roles/${roleId}/sourcing/status`;
  page.on("request", (request) => {
    if (isStatus(request.url())) started += 1;
  });
  page.on("requestfinished", (request) => {
    if (isStatus(request.url())) finished += 1;
  });
  // A request the poller aborts ends too.
  page.on("requestfailed", (request) => {
    if (isStatus(request.url())) finished += 1;
  });
  return { finished: () => finished, started: () => started };
}

/** The route refreshes the page made: Next's own RSC reads of the Sourcing
 * pathname, not its prefetches and not the status route. */
function countRefreshes(page: Page, roleId: string): () => number {
  let refreshes = 0;
  page.on("request", (request) => {
    const described = describeOutreachRscRequest(
      {
        headers: request.headers(),
        method: request.method(),
        url: request.url(),
      },
      `/roles/${roleId}/sourcing`,
    );
    if (described?.kind === "refresh" && described.method === "GET") {
      refreshes += 1;
    }
  });
  return () => refreshes;
}

/**
 * Lets ten seconds of the page's clock pass and proves the poll asked at most
 * once per interval of that clock. The page clock keeps flowing in real time
 * after `install`, so the bound is taken from the time that really passed on it
 * rather than from the ten seconds asked for.
 */
async function expectAtMostOnePollPerInterval(
  page: Page,
  requests: StatusRequests,
): Promise<void> {
  const before = await page.evaluate(() => Date.now());
  const startedBefore = requests.started();
  await page.clock.runFor(10_000);
  await expect.poll(() => requests.finished()).toBeGreaterThan(0);
  const elapsed = (await page.evaluate(() => Date.now())) - before;
  const asked = requests.started() - startedBefore;
  expect(asked).toBeGreaterThan(0);
  expect(asked).toBeLessThanOrEqual(
    Math.ceil(elapsed / statusPollIntervalMilliseconds),
  );
}

/**
 * Freezes the page clock, then waits for any status request already out to
 * finish. A settlement is several writes; with the clock running, a tick
 * between them would read a half-settled state and refresh the route twice.
 * `runFor` still advances a frozen clock, so one interval can be run after the
 * settlement.
 */
async function freezeClock(
  page: Page,
  requests: StatusRequests,
): Promise<void> {
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(new Date(now + 1));
  await expect.poll(() => requests.started() - requests.finished()).toBe(0);
}

test.describe("the Sourcing tab's status poll", () => {
  test("one status request per two seconds and no refresh until the status changes, for a queued search", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAndApprove(
      page,
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      sourcing.approval.approve,
    );
    await page.clock.install();
    await requestRun(page, sourcing.footer.runSearch);
    const refreshes = countRefreshes(page, fixture.roleId);
    const statusRequests = watchStatusRequests(page, fixture.roleId);

    await expectAtMostOnePollPerInterval(page, statusRequests);
    expect(refreshes()).toBe(0);

    await settleQueuedSourcingRun(fixture.roleId, [fixtureRow(1)]);
    await page.clock.runFor(statusPollIntervalMilliseconds + 100);
    await expect(
      page.getByText("Found 1 new out of 1 returned.", { exact: true }),
    ).toBeVisible();
    expect(refreshes()).toBe(1);

    // Settled, the page asks for nothing more and refreshes nothing more.
    const requestsAtSettlement = statusRequests.started();
    await page.clock.runFor(60_000);
    expect(statusRequests.started()).toBe(requestsAtSettlement);
    expect(refreshes()).toBe(1);
  });

  test("one status request per two seconds and no refresh until the status changes, for an evaluating run", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAndApprove(
      page,
      fixture.roleId,
      fixture.memberId,
      judgedSpec,
      sourcing.approval.approve,
      "Company set: Notion (high); Sold to finance teams (medium)",
    );
    await requestRun(page, sourcing.footer.runSearch);
    await settleQueuedSourcingRun(fixture.roleId, [
      fixtureRow(1),
      fixtureRow(2),
    ]);
    await page.clock.install();
    await page.reload();
    await openReviewStep(page);
    await expect(candidateDetail(page)).toContainText("Scoring…");
    const refreshes = countRefreshes(page, fixture.roleId);
    const statusRequests = watchStatusRequests(page, fixture.roleId);

    await expectAtMostOnePollPerInterval(page, statusRequests);
    expect(refreshes()).toBe(0);

    await freezeClock(page, statusRequests);
    await settleSourcingRunEvaluation(fixture.roleId);
    await page.clock.runFor(statusPollIntervalMilliseconds + 100);
    await expect(candidateDetail(page)).not.toContainText("Scoring…");
    await expect(candidateDetail(page)).toContainText(/Tier \d/u);
    expect(refreshes()).toBe(1);

    const requestsAtSettlement = statusRequests.started();
    await page.clock.runFor(60_000);
    expect(statusRequests.started()).toBe(requestsAtSettlement);
    expect(refreshes()).toBe(1);
  });

  test("one status request per two seconds and no refresh until the status changes, for a queued rescore", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAndApprove(
      page,
      fixture.roleId,
      fixture.memberId,
      yearsSpec,
      sourcing.footer.approveChecklist,
      "Requirements: one",
    );
    await requestRun(page, sourcing.footer.runSearch);
    await settleQueuedSourcingRun(fixture.roleId, [
      yearsRow("Eli Eightyears", 1, 96),
      yearsRow("Tess Threeyears", 2, 36),
    ]);
    await page.clock.install();
    await page.reload();
    await openReviewStep(page);
    await expect(page.getByRole("tab", { name: "Matches (1)" })).toBeVisible();

    // Raising the tolerance re-checks the scanned people: a rescore is queued.
    await openSetupStep(page);
    const label = "At least 5 years of experience";
    const editor = await openAllowanceEditor(page, label);
    for (let step = 0; step < 4; step += 1) {
      await editor.getByRole("button", { name: "Increase" }).click();
    }
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/sourcing"),
    );
    await page
      .getByRole("button", { name: `Save allowance: ${label}` })
      .click();
    expect((await saved).ok()).toBe(true);
    await expect(
      page.getByText("Version 2 saved · re-checking scanned people.", {
        exact: true,
      }),
    ).toBeVisible();
    await openReviewStep(page);
    const refreshes = countRefreshes(page, fixture.roleId);
    const statusRequests = watchStatusRequests(page, fixture.roleId);

    await expectAtMostOnePollPerInterval(page, statusRequests);
    expect(refreshes()).toBe(0);

    await freezeClock(page, statusRequests);
    await settleSourcingRescore(fixture.roleId);
    await page.clock.runFor(statusPollIntervalMilliseconds + 100);
    await expect(
      page.getByRole("tab", { name: "Near misses (1)" }),
    ).toBeVisible();
    expect(refreshes()).toBe(1);

    const requestsAtSettlement = statusRequests.started();
    await page.clock.runFor(60_000);
    expect(statusRequests.started()).toBe(requestsAtSettlement);
    expect(refreshes()).toBe(1);
  });

  test("an Approve clicked during polling sends its POST immediately", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAndApprove(
      page,
      fixture.roleId,
      fixture.memberId,
      oneFilterSpec,
      sourcing.approval.approve,
    );
    await requestRun(page, sourcing.footer.runSearch);
    await settleQueuedSourcingRun(fixture.roleId, [
      fixtureRow(1),
      fixtureRow(2),
    ]);
    // A turn still waiting in the viewed chat keeps the poll running over a
    // completed run that can be decided.
    await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find more founding account executives",
    );
    await page.clock.install();
    await page.reload();
    await openReviewStep(page);
    await expect(candidateItem(page, "Candidate 1")).toBeVisible();

    // The poll's request is out and stays out while the Member decides.
    const heldStatusRequests: Route[] = [];
    await page.route(
      `**/api/roles/${fixture.roleId}/sourcing/status**`,
      (route) => {
        heldStatusRequests.push(route);
      },
    );
    const requests: { at: number; refresh: boolean; action: boolean }[] = [];
    page.on("request", (request) => {
      const described = describeOutreachRscRequest(
        {
          headers: request.headers(),
          method: request.method(),
          url: request.url(),
        },
        `/roles/${fixture.roleId}/sourcing`,
      );
      requests.push({
        action:
          request.method() === "POST" &&
          request.headers()["next-action"] !== undefined,
        at: Date.now(),
        refresh: described?.kind === "refresh" && described.method === "GET",
      });
    });
    await page.clock.runFor(statusPollIntervalMilliseconds + 100);
    await expect.poll(() => heldStatusRequests.length).toBe(1);

    const clickedAt = Date.now();
    const dialog = await openApprovalDialog(page, approveAndNextButton(page));
    await submitApproval(dialog, { tags: [approvalTags.strong_trajectory] });
    await expect(dialog).toBeHidden();

    // The dialog closes at once; the action follows it a moment later.
    await expect
      .poll(() =>
        requests.some((request) => request.action && request.at >= clickedAt),
      )
      .toBe(true);
    const post = requests.find(
      (request) => request.action && request.at >= clickedAt,
    );
    expect(post).toBeDefined();
    expect(post!.at - clickedAt).toBeLessThan(2_500);
    // Nothing the poll started stood between the click and its POST.
    expect(
      requests.filter(
        (request) =>
          request.refresh && request.at >= clickedAt && request.at <= post!.at,
      ),
    ).toEqual([]);
    expect(heldStatusRequests).toHaveLength(1);

    await heldStatusRequests[0]!.continue();
  });

  test("choosing a candidate while a poll refresh is in flight still lands the refreshed rows", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedAndApprove(
      page,
      fixture.roleId,
      fixture.memberId,
      judgedSpec,
      sourcing.approval.approve,
      "Company set: Notion (high); Sold to finance teams (medium)",
    );
    await requestRun(page, sourcing.footer.runSearch);
    await settleQueuedSourcingRun(fixture.roleId, [
      fixtureRow(1),
      fixtureRow(2),
    ]);
    await page.clock.install();
    await page.reload();
    await openReviewStep(page);
    await expect(candidateDetail(page)).toContainText("Scoring…");
    const statusRequests = watchStatusRequests(page, fixture.roleId);

    // Hold the refresh the poll starts once the judgement pass settles.
    const heldRefreshes: Route[] = [];
    await page.route(`**/roles/${fixture.roleId}/sourcing**`, async (route) => {
      const request = route.request();
      const described = describeOutreachRscRequest(
        {
          headers: request.headers(),
          method: request.method(),
          url: request.url(),
        },
        `/roles/${fixture.roleId}/sourcing`,
      );
      if (described?.kind === "refresh" && described.method === "GET") {
        heldRefreshes.push(route);
        return;
      }
      await route.continue();
    });
    await freezeClock(page, statusRequests);
    await settleSourcingRunEvaluation(fixture.roleId);
    await page.clock.runFor(statusPollIntervalMilliseconds + 100);
    await expect.poll(() => heldRefreshes.length).toBe(1);

    // Choosing a candidate now must not make Next drop the refresh in flight:
    // the selection shows at once and the address waits for the page.
    await candidateItem(page, "Candidate 2").click();
    await expect(
      candidateDetail(page).getByRole("heading", {
        level: 3,
        name: /^Candidate 2/u,
      }),
    ).toBeVisible();
    expect(new URL(page.url()).searchParams.has("candidate")).toBe(false);

    await heldRefreshes[0]!.continue();
    await expect(candidateDetail(page)).not.toContainText("Scoring…");
    await expect(candidateDetail(page)).toContainText(/Tier \d/u);
    await expect(page).toHaveURL(/[?&]candidate=/u);
    await expect(
      candidateDetail(page).getByRole("heading", {
        level: 3,
        name: /^Candidate 2/u,
      }),
    ).toBeVisible();
  });
});
