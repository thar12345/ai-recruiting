import { randomUUID } from "node:crypto";

import { expect } from "@playwright/test";

import { test } from "./authenticated-test";
import {
  candidateCard,
  cardsRegion,
  matchesHeading,
} from "./sourcing-cards-locators";
import { exaCardRows, seedExaCardsChat } from "./sourcing-cards-fixture";
import { sourcingWorkspace } from "./sourcing-chat-locators";
import {
  createSourcingChatThread,
  createSourcingFixture,
} from "./sourcing-fixture";

/** The old review route, which now only redirects (D19). */
function legacyReviewRoute(roleId: string, query: URLSearchParams): string {
  return `/roles/${roleId}/review` + `?${query.toString()}`;
}

test("redirects an old review bookmark onto the Sourcing tab with no run", async ({
  page,
  syntheticSession,
}) => {
  const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
  const thread = await createSourcingChatThread(fixture.roleId, "Fintech ICs");
  const sourcingTab = new RegExp(`/roles/${fixture.roleId}/sourcing$`, "u");

  for (const query of [
    new URLSearchParams({
      run: randomUUID().toUpperCase(),
      pass: "skipped",
      candidate: randomUUID(),
      after: randomUUID(),
    }),
    new URLSearchParams({ run: randomUUID(), thread: thread.id }),
    new URLSearchParams({ run: "not-a-run" }),
    new URLSearchParams(),
  ]) {
    await page.goto(legacyReviewRoute(fixture.roleId, query));
    // The bare Sourcing tab: no step, run or chat is carried over.
    await expect(page).toHaveURL(sourcingTab);
    expect(new URL(page.url()).search).toBe("");
    await sourcingWorkspace(page);
  }
});

test("a bare Sourcing tab lands on the chat whose cards hold the undecided candidates", async ({
  page,
  syntheticSession,
}) => {
  const fixture = await createSourcingFixture(syntheticSession.ids.memberId);
  const chat = await seedExaCardsChat(
    fixture.roleId,
    fixture.memberId,
    exaCardRows("Match Person", "match", 2),
  );

  // The old run picker is gone: a review bookmark that names the run lands on
  // the bare tab, whose chat shows the people it left undecided as cards.
  await page.goto(
    legacyReviewRoute(fixture.roleId, new URLSearchParams({ run: chat.runId })),
  );
  await expect(page).toHaveURL(
    new RegExp(`/roles/${fixture.roleId}/sourcing$`, "u"),
  );
  await sourcingWorkspace(page);
  await expect(cardsRegion(page, matchesHeading(2))).toBeVisible();
  await expect(candidateCard(page, "Match Person 1")).toBeVisible();
  await expect(candidateCard(page, "Match Person 2")).toBeVisible();
});
