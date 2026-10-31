import { expect, type Page, type Route } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { test } from "./authenticated-test";
import { expectHydrated } from "./hydration";
import {
  approvalTags,
  approveCandidate,
  holdDecisionPosts,
  openApprovalDialog,
  submitApproval,
} from "./candidate-decision";
import {
  cardsRegion,
  candidateCard,
  approvedText,
  cardsCopy,
  matchesHeading,
  matchesList,
  nearMissToggle,
  openSourcingChat,
} from "./sourcing-cards-locators";
import {
  cardsRequirementLabel,
  exaCardRows,
  seedExaCardsChat,
  seedExaContinuation,
  seedExaRefinedSearch,
  seedExaRepeatSearch,
  suppressRunResultPerson,
} from "./sourcing-cards-fixture";
import {
  createSourcingFixture,
  readCandidateApprovalFootprint,
  readCandidateDecisionContexts,
  failSourcingChatTurn,
  seedExaSourcingRun,
  seedSourcingChatTurn,
  seedSourcingSystemTurn,
} from "./sourcing-fixture";

const sourcing = englishMessages.Product.Role.sourcing;
const decision = sourcing.results.decision;

const refinedLabel = "Held the current role for three years";

const earlierName = /undecided from an earlier search$/u;

/** The disclosure of an earlier search's undecided candidates; with a count,
 * the one that names it. */
function earlierToggle(page: Page, count?: number) {
  return page.getByRole("button", {
    exact: count !== undefined,
    name:
      count === undefined
        ? earlierName
        : count === 1
          ? "1 undecided from an earlier search"
          : `${String(count)} undecided from an earlier search`,
  });
}

function approveButton(page: Page, name: string) {
  return candidateCard(page, name).getByRole("button", {
    exact: true,
    name: decision.approve,
  });
}

test.describe("the Sourcing chat's earlier searches", () => {
  test("a refined persona keeps the earlier search's people decidable, in the words they were judged against", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await seedExaCardsChat(fixture.roleId, fixture.memberId, [
      ...exaCardRows("Old Person", "match", 2),
      ...exaCardRows("Old Near", "near_miss", 2),
    ]);
    const refined = await seedExaRefinedSearch(
      fixture.roleId,
      fixture.memberId,
      first.strategyId,
      refinedLabel,
      [
        ...exaCardRows("New Person", "match", 2),
        ...exaCardRows("New Near", "near_miss", 1),
      ],
    );
    await openSourcingChat(page, fixture.roleId);

    // The newest search draws as it always did, in the refined words.
    await expect(cardsRegion(page, matchesHeading(2))).toBeVisible();
    await expect(
      page
        .locator(`[data-turn-id="${refined.turnId}"]`)
        .getByRole("region", { name: matchesHeading(2) }),
    ).toHaveCount(1);
    await expectHydrated(nearMissToggle(page, 1));
    await nearMissToggle(page, 1).click();
    await expect(
      page.getByText(
        cardsCopy.shortfall.replace(
          "{items}",
          `${refinedLabel} · ${sourcing.results.why.near}`,
        ),
      ),
    ).toBeVisible();

    // The earlier search is a collapsed group on its own status entry, above
    // the newer one in the transcript, and loads nothing until it is opened.
    const toggle = earlierToggle(page);
    await expect(
      page
        .locator(`[data-turn-id="${first.turnId}"]`)
        .getByRole("button", { name: earlierName }),
    ).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(candidateCard(page, "Old Person 1")).toHaveCount(0);
    const order = await page
      .locator("[data-turn-id]")
      .evaluateAll((entries) =>
        entries.map((entry) => entry.getAttribute("data-turn-id")),
      );
    expect(order.indexOf(first.turnId)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(first.turnId)).toBeLessThan(
      order.indexOf(refined.turnId),
    );

    // Opened, its people are decidable and name the requirement as the version
    // they were found under worded it, not as the refined persona does.
    await expectHydrated(toggle);
    await toggle.click();
    const group = page.locator('[data-slot="earlier-cards"]');
    await expect(candidateCard(page, "Old Person 1")).toBeVisible();
    const groupNearMisses = group.getByRole("button", {
      name: /^Near misses/u,
    });
    await expectHydrated(groupNearMisses);
    await groupNearMisses.click();
    await expect(
      group.getByText(
        cardsCopy.shortfall.replace(
          "{items}",
          `${cardsRequirementLabel} · ${sourcing.results.why.near}`,
        ),
      ),
    ).toHaveCount(2);
    await expect(group.getByText(refinedLabel)).toHaveCount(0);

    await approveCandidate(page, approveButton(page, "Old Person 1"));
    expect(await readCandidateDecisionContexts(fixture.roleId)).toEqual([
      expect.objectContaining({
        band: "match",
        promptVersionId: first.versionId,
        schemaVersion: 3,
        turnId: first.turnId,
        view: "chat",
      }),
    ]);
    expect(first.versionId).not.toBe(refined.versionId);
  });

  test("a repeat search on the same persona leaves the earlier one decidable and stores where its card sat", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Old Person", "match", 3),
    );
    await seedExaRepeatSearch(
      fixture.roleId,
      fixture.memberId,
      first.strategyId,
      exaCardRows("New Person", "match", 2),
    );
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(2))).toBeVisible();

    await expectHydrated(earlierToggle(page, 3));
    await earlierToggle(page, 3).click();
    await expect(candidateCard(page, "Old Person 2")).toBeVisible();
    await expect(candidateCard(page, "Old Person 3")).toBeVisible();

    await approveCandidate(page, approveButton(page, "Old Person 2"));
    await expect(
      candidateCard(page, "Old Person 2").getByText(
        approvedText(approvalTags.strong_trajectory),
        { exact: true },
      ),
    ).toBeVisible();

    // The context names the earlier search's own status entry and strategy
    // version, and the card's place in that search's list.
    expect(await readCandidateDecisionContexts(fixture.roleId)).toEqual([
      expect.objectContaining({
        band: "match",
        cardOrdinal: 2,
        cardsShown: 3,
        promptVersionId: first.versionId,
        schemaVersion: 3,
        turnId: first.turnId,
        view: "chat",
      }),
    ]);
    await expect(earlierToggle(page, 2)).toBeVisible();
  });

  test("a failed newer search leaves the earlier search's people reachable", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const first = await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Old Person", "match", 3),
    );
    const failedRunId = await seedExaSourcingRun(
      fixture.roleId,
      fixture.memberId,
      {
        failureCode: "provider_timeout",
        status: "failed",
        strategyId: first.strategyId,
      },
    );
    await seedSourcingSystemTurn(failedRunId, [
      { code: "failed", detailCount: null },
    ]);
    await openSourcingChat(page, fixture.roleId);

    // The failed search holds no decidable rows, so it draws no cards; the
    // completed one before it is what is left to decide.
    await expect(cardsRegion(page, matchesHeading(3))).toHaveCount(0);
    await expectHydrated(earlierToggle(page, 3));
    await earlierToggle(page, 3).click();
    await expect(candidateCard(page, "Old Person 1")).toBeVisible();

    await approveCandidate(page, approveButton(page, "Old Person 1"));
    expect(await readCandidateDecisionContexts(fixture.roleId)).toEqual([
      expect.objectContaining({
        schemaVersion: 3,
        turnId: first.turnId,
        view: "chat",
      }),
    ]);
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      approvalFeedback: 1,
      ready: 1,
      reviewActions: 1,
    });
  });
});

test.describe("the Sourcing chat's candidate cards under load and refusal", () => {
  test("a decision after Show more stores where the row sat and updates Outreach", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const chat = await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Match Person", "match", 120),
    );
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(120))).toBeVisible();

    const more = page.getByRole("button", {
      exact: true,
      name: cardsCopy.showMoreMatches,
    });
    await more.scrollIntoViewIfNeeded();
    await expectHydrated(more);
    await more.click();
    await expect(matchesList(page).getByRole("article")).toHaveCount(120);

    await approveCandidate(page, approveButton(page, "Match Person 105"));
    await expect(
      candidateCard(page, "Match Person 105").getByText(
        approvedText(approvalTags.strong_trajectory),
        { exact: true },
      ),
    ).toBeVisible();

    // The row the Member decided had come from Show more: its ordinal is its
    // place in the whole list and the count is everything then on the page.
    expect(await readCandidateDecisionContexts(fixture.roleId)).toEqual([
      expect.objectContaining({
        band: "match",
        cardOrdinal: 105,
        cardsShown: 120,
        promptVersionId: chat.versionId,
        schemaVersion: 3,
        turnId: chat.turnId,
        view: "chat",
      }),
    ]);
    // What the server rendered after the decision replaced what Show more
    // brought, so the Outreach link counts the approval.
    await expect(
      page.getByRole("link", {
        name: cardsCopy.readyForOutreach.replace("{count, number}", "1"),
      }),
    ).toBeVisible();
  });

  test("a near miss stores its ordinal after the matches and its band", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const chat = await seedExaCardsChat(fixture.roleId, fixture.memberId, [
      ...exaCardRows("Match Person", "match", 6),
      ...exaCardRows("Near Person", "near_miss", 2),
    ]);
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(6))).toBeVisible();
    await expectHydrated(nearMissToggle(page, 2));
    await nearMissToggle(page, 2).click();

    await approveCandidate(page, approveButton(page, "Near Person 2"));

    expect(await readCandidateDecisionContexts(fixture.roleId)).toEqual([
      expect.objectContaining({
        band: "near_miss",
        cardOrdinal: 8,
        cardsShown: 8,
        promptVersionId: chat.versionId,
        schemaVersion: 3,
        turnId: chat.turnId,
        view: "chat",
      }),
    ]);
  });

  test("a decision made while the chat is polling survives the refresh the poll brings", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const chat = await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Match Person", "match", 2),
    );
    // A message is in flight, so the page polls and refreshes when it settles.
    const turn = await seedSourcingChatTurn(
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
      "Find me more",
      chat.strategyId,
    );
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(2))).toBeVisible();

    const posts = await holdDecisionPosts(page);
    const dialog = await openApprovalDialog(
      page,
      approveButton(page, "Match Person 1"),
    );
    await submitApproval(dialog);
    await expect(dialog).toBeHidden();
    await expect.poll(() => posts.held()).toBe(1);

    // The message fails while the save is out. The poller waits for the queue,
    // so the card keeps the decision and nothing is replaced under it.
    await failSourcingChatTurn(turn.jobId, "provider_timeout");
    const approved = candidateCard(page, "Match Person 1").getByText(
      approvedText(approvalTags.strong_trajectory),
      { exact: true },
    );
    await expect(approved).toBeVisible();

    await posts.release();
    await posts.stop();
    // The refresh then arrives, and the decision is still there beside it.
    await expect(
      page.getByText(sourcing.chat.errors.providerTimeout),
    ).toBeVisible({ timeout: 30_000 });
    await expect(approved).toBeVisible();
    await expect(candidateCard(page, "Match Person 2")).toBeVisible();
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      approvalFeedback: 1,
      ready: 1,
      reviewActions: 1,
    });
  });

  test("a refused decision shows first and is put back, with nothing stored", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    const chat = await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Match Person", "match", 3),
    );
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(3))).toBeVisible();
    await seedExaContinuation(
      fixture.roleId,
      fixture.memberId,
      chat.strategyId,
      chat.runId,
      exaCardRows("Newer Person", "match", 1),
    );

    const posts = await holdDecisionPosts(page);
    const dialog = await openApprovalDialog(
      page,
      approveButton(page, "Match Person 2"),
    );
    await submitApproval(dialog);
    await expect(dialog).toBeHidden();
    const approved = candidateCard(page, "Match Person 2").getByText(
      approvedText(approvalTags.strong_trajectory),
      { exact: true },
    );
    await expect(approved).toBeVisible();

    await expect.poll(() => posts.held()).toBe(1);
    await posts.release();
    await posts.stop();

    // The server refused the superseded run: the card is undecided again, says
    // why, and no Outreach link counts it.
    await expect(approved).toHaveCount(0);
    await expect(
      candidateCard(page, "Match Person 2").getByRole("alert"),
    ).toContainText(decision.errors.superseded);
    await expect(approveButton(page, "Match Person 2")).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: cardsCopy.readyForOutreach.replace("{count, number}", "1"),
      }),
    ).toHaveCount(0);
    expect(await readCandidateDecisionContexts(fixture.roleId)).toEqual([]);
  });

  test("decisions queued behind a slow save are sent one at a time, in the order they were made", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Match Person", "match", 4),
    );
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(4))).toBeVisible();

    const posts = await holdDecisionPosts(page);
    for (const name of ["Match Person 1", "Match Person 2", "Match Person 3"]) {
      const dialog = await openApprovalDialog(page, approveButton(page, name));
      await submitApproval(dialog);
      await expect(dialog).toBeHidden();
      await expect(
        candidateCard(page, name).getByText(
          approvedText(approvalTags.strong_trajectory),
          { exact: true },
        ),
      ).toBeVisible();
    }

    // Three are confirmed and showing; the server has been sent only the first.
    await expect.poll(() => posts.held()).toBe(1);
    expect(await readCandidateDecisionContexts(fixture.roleId)).toEqual([]);
    for (let sent = 1; sent <= 3; sent += 1) {
      await expect.poll(() => posts.held()).toBe(1);
      await posts.release();
      await expect
        .poll(
          async () =>
            (await readCandidateDecisionContexts(fixture.roleId)).length,
        )
        .toBe(sent);
    }
    await posts.stop();

    const contexts = await readCandidateDecisionContexts(fixture.roleId);
    expect(
      contexts.map(
        (context) => (context as { cardOrdinal: number }).cardOrdinal,
      ),
    ).toEqual([1, 2, 3]);
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      ready: 3,
      reviewActions: 3,
    });
  });

  test("a person suppressed after the search is refused on the card", async ({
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

    await suppressRunResultPerson(
      fixture.roleId,
      fixture.memberId,
      "Match Person 2",
    );
    const dialog = await openApprovalDialog(
      page,
      approveButton(page, "Match Person 2"),
    );
    await submitApproval(dialog);
    await expect(dialog).toBeHidden();

    const card = candidateCard(page, "Match Person 2");
    await expect(card.getByRole("alert")).toContainText(
      decision.errors.suppressed,
    );
    // Deciding again cannot change it, so no retry is offered.
    await expect(
      card.getByRole("button", { name: decision.retry }),
    ).toHaveCount(0);
    await expect(
      card.getByText(approvedText(approvalTags.strong_trajectory), {
        exact: true,
      }),
    ).toHaveCount(0);
    expect(await readCandidateDecisionContexts(fixture.roleId)).toEqual([]);
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      approvalFeedback: 0,
      ready: 0,
      reviewActions: 0,
    });
    // The person beside them is unaffected.
    await approveCandidate(page, approveButton(page, "Match Person 3"));
    expect(await readCandidateApprovalFootprint(fixture.roleId)).toMatchObject({
      ready: 1,
      reviewActions: 1,
    });
  });

  test("Show more answers the click within 100 ms, before the page has been read", async ({
    page,
    syntheticSession,
  }) => {
    const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
    await seedExaCardsChat(
      fixture.roleId,
      fixture.memberId,
      exaCardRows("Match Person", "match", 120),
    );
    await openSourcingChat(page, fixture.roleId);
    await expect(cardsRegion(page, matchesHeading(120))).toBeVisible();

    const held: Route[] = [];
    await page.route(
      `**/api/roles/${fixture.roleId}/sourcing/cards**`,
      (route) => {
        held.push(route);
      },
    );
    const more = page.getByRole("button", {
      exact: true,
      name: cardsCopy.showMoreMatches,
    });
    await more.scrollIntoViewIfNeeded();
    // Time the page itself, from the click event to the button taking its busy
    // state, so the harness's own latency is not part of the figure.
    await page.evaluate(() => {
      const root = document.documentElement;
      document.addEventListener(
        "click",
        () => {
          root.dataset.showMoreClicked = String(performance.now());
        },
        { capture: true, once: true },
      );
      const observer = new MutationObserver(() => {
        if (
          root.dataset.showMoreBusy === undefined &&
          root.dataset.showMoreClicked !== undefined &&
          document.querySelector('button[aria-busy="true"]') !== null
        ) {
          root.dataset.showMoreBusy = String(performance.now());
          observer.disconnect();
        }
      });
      observer.observe(document.body, {
        attributeFilter: ["aria-busy"],
        attributes: true,
        subtree: true,
      });
    });
    await expectHydrated(more);
    await more.click();

    await expect.poll(() => held.length).toBe(1);
    await expect(more).toHaveAttribute("aria-busy", "true");
    await expect(more).toBeDisabled();
    const marks = await page.evaluate(() => ({
      busy: Number(document.documentElement.dataset.showMoreBusy),
      clicked: Number(document.documentElement.dataset.showMoreClicked),
    }));
    expect(marks.clicked).toBeGreaterThanOrEqual(0);
    expect(marks.busy).toBeGreaterThanOrEqual(marks.clicked);
    expect(marks.busy - marks.clicked).toBeLessThan(100);

    await held[0]?.continue();
    await expect(matchesList(page).getByRole("article")).toHaveCount(120);
  });
});
