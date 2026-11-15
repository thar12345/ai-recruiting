import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { sourcingStatusResponseSchema } from "../src/features/roles/sourcing-status-contract";
import { test } from "./authenticated-test";
import {
  approvalTags,
  approveCandidate,
  openApprovalDialog,
} from "./candidate-decision";
import {
  approvedText,
  candidateCard,
  cardsCopy,
  cardsRegion,
  matchesHeading,
  matchesList,
  openSourcingChat,
} from "./sourcing-cards-locators";
import {
  exaCardRows,
  queueExaScanRun,
  seedExaCardsChat,
  seedExaStrategy,
  settleExaScanRun,
} from "./sourcing-cards-fixture";
import { sourcingWorkspace } from "./sourcing-chat-locators";
import { runProgress, submitAction } from "./sourcing-component-locators";
import {
  countSourcingRuns,
  createSourcingFixture,
  decideSourcingResultAsAnotherMember,
  markSourcingChatTurnProgress,
  readCandidateApprovalFootprint,
  readNewestSourcingRunFacts,
  recordSourcingChatTurnProgress,
  seedSourcingChatTurn,
  seedSourcingSystemTurn,
  setExaRunSpend,
} from "./sourcing-fixture";

const decision = englishMessages.Product.Role.sourcing.results.decision;
const runStatus = englishMessages.Product.Role.sourcing.components.runStatus;
const chatThinking = englishMessages.Product.Role.sourcing.chat.thinking;
const statusPollIntervalMilliseconds = 2_000;

/** Counts the route renders the page asks the server for from now on. A
 * `router.refresh()` fetches the route's RSC payload; a link's prefetch does
 * too, and says so in a header. */
function countRouteRenders(page: Page) {
  let renders = 0;
  page.on("request", (request) => {
    if (
      new URL(request.url()).searchParams.has("_rsc") &&
      request.headers()["next-router-prefetch"] === undefined
    ) {
      renders += 1;
    }
  });
  return () => renders;
}

/**
 * PRO-489. A finished search's candidates in the chat, end to end: they arrive
 * through the status poll, the decisions persist and meet another Member's, and
 * Outreach is offered once someone is approved. The production lane runs no
 * worker, so each settlement is written through the worker-only doors.
 */
test.describe("the Sourcing chat's finished search", () => {
  test("a completed run's cards appear through the poll without a reload", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const strategy = await seedExaStrategy(fixture.roleId);
    const runId = await queueExaScanRun(
      fixture.roleId,
      fixture.memberId,
      strategy.strategyId,
      null,
    );
    await openSourcingChat(page, fixture.roleId);
    await expect(
      page.getByRole("region", { name: /people match/u }),
    ).toHaveCount(0);

    // The settlement is atomic; wait for the browser to observe its completion
    // before checking the cards refreshed by that poll.
    await Promise.all([
      page.waitForResponse(async (response) => {
        if (
          new URL(response.url()).pathname !==
            `/api/roles/${fixture.roleId}/sourcing/status` ||
          !response.ok()
        ) {
          return false;
        }
        const status = sourcingStatusResponseSchema.parse(
          await response.json(),
        );
        return (
          status.viewedThreadRun?.id === runId &&
          status.viewedThreadRun.status === "completed"
        );
      }),
      settleExaScanRun(runId, exaCardRows("Match Person", "match", 3)),
    ]);

    await expect(cardsRegion(page, matchesHeading(3))).toBeVisible();
    await expect(
      candidateCard(page, "Match Person 1").getByRole("button", {
        exact: true,
        name: decision.approve,
      }),
    ).toBeEnabled();
  });

  test("decisions persist across reload and a second Member's decision shows as a conflict", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Match Person", "match", 3),
    );
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(3))).toBeVisible();

    await approveCandidate(
      page,
      candidateCard(page, "Match Person 1").getByRole("button", {
        exact: true,
        name: decision.approve,
      }),
    );
    await page.reload();
    await expect(
      candidateCard(page, "Match Person 1").getByText(
        approvedText(approvalTags.strong_trajectory),
        { exact: true },
      ),
    ).toBeVisible();

    // Another Member approves the second candidate while this page still shows
    // its controls: the page's own decision is refused, not duplicated.
    await decideSourcingResultAsAnotherMember(
      fixture.roleId,
      "Match Person 2",
      "approve",
    );
    const second = candidateCard(page, "Match Person 2");
    const dialog = await openApprovalDialog(
      page,
      second.getByRole("button", { exact: true, name: decision.approve }),
    );
    await dialog
      .getByRole("button", {
        exact: true,
        name: approvalTags.strong_trajectory,
      })
      .click();
    await dialog
      .getByRole("button", { exact: true, name: decision.approveDialog.save })
      .click();

    await expect(second.getByRole("alert")).toContainText(
      decision.errors.existingApproved,
    );
  });

  test("Find more renders a new cards component and the earlier decision is carried forward", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Match Person", "match", 4),
      { moreAvailable: true },
    );
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(4))).toBeVisible();
    await approveCandidate(
      page,
      candidateCard(page, "Match Person 1").getByRole("button", {
        exact: true,
        name: decision.approve,
      }),
    );

    await submitAction(
      page,
      runProgress(page).getByRole("button", { name: runStatus.findMore }),
    );
    expect(await countSourcingRuns(fixture.roleId)).toBe(2);
    const second = await readNewestSourcingRunFacts(fixture.roleId);
    expect(second.id).not.toBe(first.runId);

    // The worker finds two more people in the next query variant.
    await settleExaScanRun(
      second.id,
      exaCardRows("Match Person", "match", 2, 5),
    );
    await seedSourcingSystemTurn(second.id, [{ code: "done", detailCount: 2 }]);

    // The continuation's cards arrive through the poll, as one new component
    // holding what the first search found and what this one added.
    await expect(cardsRegion(page, matchesHeading(6))).toBeVisible({
      timeout: 20_000,
    });
    await expect(cardsRegion(page, matchesHeading(4))).toHaveCount(0);
    await expect(matchesList(page).getByRole("article")).toHaveCount(6);
    await expect(
      candidateCard(page, "Match Person 1").getByText(
        approvedText(approvalTags.strong_trajectory),
        { exact: true },
      ),
    ).toBeVisible();
    // Nobody decided twice: the earlier approval is the only one stored.
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      approvalFeedback: 1,
      reviewActions: 1,
    });
    await expect(
      candidateCard(page, "Match Person 5").getByRole("button", {
        exact: true,
        name: decision.approve,
      }),
    ).toBeEnabled();
  });

  test("the Ready for Outreach link appears once a candidate is approved", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Match Person", "match", 2),
    );
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(2))).toBeVisible();
    const outreach = cardsCopy.readyForOutreach.replace("{count, number}", "1");
    await expect(
      page.getByRole("link", { exact: true, name: outreach }),
    ).toHaveCount(0);

    await approveCandidate(
      page,
      candidateCard(page, "Match Person 1").getByRole("button", {
        exact: true,
        name: decision.approve,
      }),
    );
    await page.reload();

    await expect(
      page.getByRole("link", { exact: true, name: outreach }),
    ).toHaveAttribute("href", `/roles/${fixture.roleId}/outreach`);
  });
});

/**
 * PRO-506. While a search runs, what it spends and what the agent is doing
 * move on every poll. Those figures update in place; the route is not rendered
 * again for them.
 */
test.describe("figures that move while work is in flight", () => {
  test("the spend line follows the run's spend without rendering the route again", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const strategy = await seedExaStrategy(fixture.roleId);
    const runId = await queueExaScanRun(
      fixture.roleId,
      fixture.memberId,
      strategy.strategyId,
      null,
    );
    await seedSourcingSystemTurn(runId, [
      { code: "searching", detailCount: null },
    ]);
    await page.clock.install();
    await openSourcingChat(page, fixture.roleId);
    const spend = (text: string) =>
      runProgress(page).getByText(text, { exact: true });
    await expect(spend("Spent $0.00 of $2.50 on Exa searches")).toBeVisible();
    // Let the first answer in, so what follows is a change the poll sees.
    await page.clock.runFor(statusPollIntervalMilliseconds + 100);
    const renders = countRouteRenders(page);

    await setExaRunSpend(runId, 480_000);
    await page.clock.runFor(statusPollIntervalMilliseconds + 100);
    await expect(spend("Spent $0.48 of $2.50 on Exa searches")).toBeVisible();
    await setExaRunSpend(runId, 910_000);
    await page.clock.runFor(statusPollIntervalMilliseconds + 100);

    await expect(spend("Spent $0.91 of $2.50 on Exa searches")).toBeVisible();
    expect(renders()).toBe(0);

    // The run finishing is a transition: that one does render the route.
    await settleExaScanRun(runId, exaCardRows("Match Person", "match", 3));
    await page.clock.runFor(statusPollIntervalMilliseconds + 100);
    await expect(cardsRegion(page, matchesHeading(3))).toBeVisible();
    expect(renders()).toBeGreaterThan(0);
  });

  test("the thinking row follows the turn's progress without rendering the route again", async ({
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
    const claim = await markSourcingChatTurnProgress(
      turn.jobId,
      "reading_context",
    );
    await page.clock.install();
    await page.goto(`/roles/${fixture.roleId}/sourcing`);
    const workspace = await sourcingWorkspace(page);
    await expect(
      workspace.getByText(chatThinking.readingContext, { exact: true }),
    ).toBeVisible();
    await page.clock.runFor(statusPollIntervalMilliseconds + 100);
    const renders = countRouteRenders(page);

    await recordSourcingChatTurnProgress(turn.jobId, claim, "searching_web");
    await page.clock.runFor(statusPollIntervalMilliseconds + 100);

    await expect(
      workspace.getByText(chatThinking.searchingWeb, { exact: true }),
    ).toBeVisible();
    await expect(
      workspace.getByText(chatThinking.readingContext, { exact: true }),
    ).toHaveCount(0);
    expect(renders()).toBe(0);
  });
});
