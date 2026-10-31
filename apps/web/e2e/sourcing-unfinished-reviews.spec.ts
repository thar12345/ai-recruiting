import { randomUUID } from "node:crypto";

import { expect } from "@playwright/test";

import { test } from "./authenticated-test";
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
