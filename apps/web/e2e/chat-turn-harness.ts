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
  /**
   * Queues the scripted answer to the next turn the page sends. A held answer
   * waits for the returned `release` before the turn runs, so the page shows
   * its pending state for as long as the test likes; releasing a turn that is
   * not held does nothing.
   */
  enqueue: (
    script: readonly FakeAgentStep[],
    options?: Readonly<{ held?: boolean }>,
  ) => () => void;
}>;

type QueuedTurn = Readonly<{
  /** Resolves when a held turn is released; null when it is not held. */
  gate: Promise<void> | null;
  script: readonly FakeAgentStep[];
}>;

export async function installChatTurnHarness(
  page: Page,
  fixture: Pick<ChatFixture, "actor" | "worker">,
): Promise<ChatTurnHarness> {
  const queue: QueuedTurn[] = [];
  const retries: (string | null)[] = [];

  await page.route("**/api/chat/turns", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      await route.continue();
      return;
    }
    const next = queue.shift();
    await next?.gate;
    const answer = await fixture.worker.routeTurn({
      actor: fixture.actor,
      body: request.postData() ?? "",
      script: next?.script ?? [{ text: ["Done."] }],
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
    enqueue: (script, options) => {
      let release: () => void = () => undefined;
      const gate =
        options?.held === true
          ? new Promise<void>((resolve) => {
              release = resolve;
            })
          : null;
      queue.push({ gate, script });
      return release;
    },
    retries,
  });
}
