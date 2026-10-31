import { expect, type Page, type Route } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";
import { describeOutreachRscRequest } from "./outreach-request";
import { approvalTags, openApprovalDialog } from "./candidate-decision";
import {
  candidateCard,
  cardsRegion,
  matchesHeading,
} from "./sourcing-cards-locators";
import { exaCardRows, seedExaCardsChat } from "./sourcing-cards-fixture";
import {
  composer,
  sourcingWorkspace,
  stopButton,
  transcript,
} from "./sourcing-chat-locators";
import { runProgress } from "./sourcing-component-locators";
import {
  approveCurrentSourcingVersion,
  createSourcingFixture,
  seedActiveSourcingRun,
  seedExaSourcingRun,
  seedSourcingChatTurn,
  seedSourcingProposal,
  seedSourcingStrategy,
  seedSourcingSystemTurn,
  settleSourcingChatTurnV6,
} from "./sourcing-fixture";

const chat = englishMessages.Product.Role.sourcing.chat;
const runStatus = englishMessages.Product.Role.sourcing.components.runStatus;

/**
 * PRO-431, PRO-486. The Sourcing tab polls one small status route while work is
 * in flight and refreshes the route only when that status changes. These
 * stories run on the production lane, where no worker runs: each settlement is
 * written through the real worker-only doors, and the page's clock is faked so
 * a tick is a `runFor` rather than a wait.
 */

const statusPollIntervalMilliseconds = 2_000;

/** A strategy the previous release saved, which gives a chat a search to own. */
const crustEraSpec = Object.freeze({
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
  test("one status request per two seconds and no refresh until the status changes, for a turn in flight", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      (await sourcingWorkspace(page)).getByText(chat.thinking.queued, {
        exact: true,
      }),
    ).toBeVisible();
    const refreshes = countRefreshes(page, fixture.roleId);
    const statusRequests = watchStatusRequests(page, fixture.roleId);

    await expectAtMostOnePollPerInterval(page, statusRequests);
    expect(refreshes()).toBe(0);

    await freezeClock(page, statusRequests);
    await settleSourcingChatTurnV6(turn.jobId, {
      agentReply: "I found three firms that fit.",
      components: [],
    });
    await page.clock.runFor(statusPollIntervalMilliseconds + 100);
    await expect(
      transcript(page).getByText("I found three firms that fit.", {
        exact: true,
      }),
    ).toBeVisible();
    expect(refreshes()).toBe(1);

    // Settled, the page asks for nothing more and refreshes nothing more.
    const requestsAtSettlement = statusRequests.started();
    await page.clock.runFor(60_000);
    expect(statusRequests.started()).toBe(requestsAtSettlement);
    expect(refreshes()).toBe(1);
  });

  test("one status request per two seconds and no refresh while the viewed chat's search runs", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingStrategy(
      fixture.roleId,
      fixture.memberId,
      crustEraSpec,
      "Current title includes Founding Account Executive",
      "No ranking criteria yet.",
    );
    await seedActiveSourcingRun(fixture.roleId, fixture.memberId);
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(composer(page)).toBeVisible();
    const refreshes = countRefreshes(page, fixture.roleId);
    const statusRequests = watchStatusRequests(page, fixture.roleId);

    await expectAtMostOnePollPerInterval(page, statusRequests);
    await page.clock.runFor(30_000);
    expect(refreshes()).toBe(0);
  });

  test("one status request per two seconds and no refresh while an evaluating search is judged", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const saved = await seedSourcingProposal(fixture, {
      additions: [],
      promptText: "Find SDRs in New York.",
    });
    await approveCurrentSourcingVersion(saved.strategyId);
    const runId = await seedExaSourcingRun(fixture.roleId, fixture.memberId, {
      costMicroUsd: 120_000,
      status: "evaluating",
    });
    await seedSourcingSystemTurn(runId, [{ code: "judging", detailCount: 9 }]);
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      runProgress(page).getByText(
        runStatus.steps.judging.active.replace(
          "{count, plural, one {# profile} other {# profiles}}",
          "9 profiles",
        ),
        { exact: true },
      ),
    ).toBeVisible();
    const refreshes = countRefreshes(page, fixture.roleId);
    const statusRequests = watchStatusRequests(page, fixture.roleId);

    await expectAtMostOnePollPerInterval(page, statusRequests);
    await page.clock.runFor(30_000);
    expect(refreshes()).toBe(0);
  });

  test("a Stop clicked during polling sends its POST immediately", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(stopButton(page)).toBeEnabled();

    // The poll's request is out and stays out while the Member acts.
    const heldStatusRequests: Route[] = [];
    await page.route(
      `**/api/roles/${fixture.roleId}/sourcing/status**`,
      (route) => {
        heldStatusRequests.push(route);
      },
    );
    const requests: { action: boolean; at: number; refresh: boolean }[] = [];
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
    await stopButton(page).click();

    await expect
      .poll(() =>
        requests.some((request) => request.action && request.at >= clickedAt),
      )
      .toBe(true);
    const post = requests.find(
      (request) => request.action && request.at >= clickedAt,
    );
    expect(post!.at - clickedAt).toBeLessThan(2_500);
    // Nothing the poll started stood between the click and its POST.
    expect(
      requests.filter(
        (request) =>
          request.refresh && request.at >= clickedAt && request.at <= post!.at,
      ),
    ).toEqual([]);

    await heldStatusRequests[0]!.continue();
  });

  test("an Approve clicked during polling sends its POST immediately", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Match Person", "match", 3),
    );
    // A turn in flight keeps the poll running beside the finished search.
    await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(cardsRegion(page, matchesHeading(3))).toBeVisible();

    // The poll's request is out and stays out while the Member decides.
    const heldStatusRequests: Route[] = [];
    await page.route(
      `**/api/roles/${fixture.roleId}/sourcing/status**`,
      (route) => {
        heldStatusRequests.push(route);
      },
    );
    const requests: { action: boolean; at: number; refresh: boolean }[] = [];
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

    const card = candidateCard(page, "Match Person 1");
    const dialog = await openApprovalDialog(
      page,
      card.getByRole("button", {
        exact: true,
        name: englishMessages.Product.Role.sourcing.results.decision.approve,
      }),
    );
    await dialog
      .getByRole("button", {
        exact: true,
        name: approvalTags.strong_trajectory,
      })
      .click();
    const clickedAt = Date.now();
    await dialog
      .getByRole("button", {
        exact: true,
        name: englishMessages.Product.Role.sourcing.results.decision
          .approveDialog.save,
      })
      .click();

    await expect
      .poll(() =>
        requests.some((request) => request.action && request.at >= clickedAt),
      )
      .toBe(true);
    const post = requests.find(
      (request) => request.action && request.at >= clickedAt,
    );
    expect(post!.at - clickedAt).toBeLessThan(2_500);
    // Nothing the poll started stood between the click and its POST.
    expect(
      requests.filter(
        (request) =>
          request.refresh && request.at >= clickedAt && request.at <= post!.at,
      ),
    ).toEqual([]);

    await heldStatusRequests[0]!.continue();
  });

  test("stops polling and shows the connection-lost line once when the route answers 403", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    await page.route(
      `**/api/roles/${fixture.roleId}/sourcing/status**`,
      (route) => route.fulfill({ status: 403 }),
    );
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByText(chat.thinking.queued, { exact: true }),
    ).toBeVisible();
    const statusRequests = watchStatusRequests(page, fixture.roleId);
    await expect(page.getByText(chat.connectionLost)).toHaveCount(0);

    await page.clock.runFor(statusPollIntervalMilliseconds + 100);

    const line = page.getByText(chat.connectionLost, { exact: true });
    await expect(line).toHaveCount(1);
    await expect(line).toBeVisible();
    await expect(line).toHaveAttribute("role", "status");
    // The line is quiet: it does not take the transcript's place or the
    // composer's, and the poll never asks again.
    const asked = statusRequests.started();
    await page.clock.runFor(60_000);
    expect(statusRequests.started()).toBe(asked);
    await expect(page.getByText(chat.connectionLost)).toHaveCount(1);
  });

  test("keeps polling and shows nothing through a 503", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find founding account executives",
    );
    let refused = 0;
    await page.route(
      `**/api/roles/${fixture.roleId}/sourcing/status**`,
      (route) => {
        refused += 1;
        return route.fulfill({ status: 503 });
      },
    );
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    await expect(
      page.getByText(chat.thinking.queued, { exact: true }),
    ).toBeVisible();

    await page.clock.runFor(10_000);

    await expect.poll(() => refused).toBeGreaterThan(1);
    await expect(page.getByText(chat.connectionLost)).toHaveCount(0);
  });
});
