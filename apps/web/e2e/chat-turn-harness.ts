import type { Page } from "@playwright/test";
import type { FakeAgentStep } from "@provena/testkit";

import type { ChatFixture } from "./chat-fixture";

/**
 * Answers `POST /api/chat/turns` from the test process. The route's own model
 * is a real provider, which the browser suite never reaches, so the request is
 * run by the fixture's worker with the same application runner, the same
 * toolbox and the same database doors, with a scripted model. Only the model
 * and the HTTP hop are stood in for: every row a turn leaves is the one the app
 * would write.
 */

export type ChatTurnHarness = Readonly<{
  /** The retry targets the page sent, in order; null for a new message. */
  retries: readonly (string | null)[];
  /** Queues the scripted answer to the next turn the page sends. */
  enqueue: (script: readonly FakeAgentStep[]) => void;
}>;

export async function installChatTurnHarness(
  page: Page,
  fixture: Pick<ChatFixture, "actor" | "worker">,
): Promise<ChatTurnHarness> {
  const scripts: (readonly FakeAgentStep[])[] = [];
  const retries: (string | null)[] = [];

  await page.route("**/api/chat/turns", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      await route.continue();
      return;
    }
    const answer = await fixture.worker.routeTurn({
      actor: fixture.actor,
      body: request.postData() ?? "",
      script: scripts.shift() ?? [{ text: ["Done."] }],
    });
    retries.push(answer.retryOfTurnId);
    await route.fulfill({
      body: answer.body,
      contentType: answer.contentType,
      headers: { "cache-control": "private, no-store" },
      status: answer.status,
    });
  });

  return Object.freeze({
    enqueue: (script) => {
      scripts.push(script);
    },
    retries,
  });
}
