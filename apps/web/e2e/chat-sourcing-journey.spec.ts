import type { Page, TestInfo } from "@playwright/test";

import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import {
  answerRequiredQuestions,
  approveFirstMatch,
  confirmSearch,
  followSearchToDone,
  openPack,
  pickRole,
  startFromHome,
  type Journey,
} from "./chat-sourcing-journey-steps";
import { installChatTurnHarness } from "./chat-turn-harness";
import { createSourcingFixture } from "./sourcing-fixture";
import type { SyntheticSession } from "./synthetic-member-session";

const test = authenticatedTest.extend<{ chat: ChatFixture }>({
  chat: async ({ syntheticSession }, provide) => {
    const chat = await createChatFixture(syntheticSession);
    try {
      await provide(chat);
    } finally {
      await chat.dispose();
    }
  },
});

// One chat prompt is active at a time, and a fixture activates its own when the
// database has none, so these stories run one after another.
test.describe.configure({ mode: "serial" });

const viewports = [
  { height: 844, name: "phone", width: 390 },
  { height: 900, name: "desktop", width: 1440 },
] as const;

test.beforeEach(async ({ chat }) => {
  await chat.enroll();
});

/** A Member with an active Role and an approved Role Brain, on a page of the given size. */
async function beginJourney(
  chat: ChatFixture,
  page: Page,
  session: SyntheticSession,
  testInfo: TestInfo,
  viewport: (typeof viewports)[number],
): Promise<Journey> {
  await page.setViewportSize(viewport);
  const role = await createSourcingFixture(session.ids.memberId);
  return {
    chat,
    harness: await installChatTurnHarness(page, chat),
    page,
    role,
    testInfo,
    viewportName: viewport.name,
  };
}

test.describe("the chat sourcing journey", () => {
  // The blocking smoke: home to a confirmed search whose status card is queued.
  test("takes a Member from home to a confirmed search with a live status card", async ({
    chat,
    page,
    syntheticSession,
  }, testInfo) => {
    // It runs 17 to 19 s on a quiet machine, and CI runs it once with no retry:
    // the default 30 s would fail it on a slow runner, not on a regression.
    test.setTimeout(90_000);
    const journey = await beginJourney(
      chat,
      page,
      syntheticSession,
      testInfo,
      viewports[1],
    );

    const chatId = await startFromHome(journey);
    await pickRole(journey);
    await answerRequiredQuestions(journey, chatId);
    await confirmSearch(journey, chatId);
  });

  for (const viewport of viewports) {
    test(`finds, opens and approves a candidate from chat at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      // Four questions, a confirmed search and a decision in one story.
      test.setTimeout(240_000);
      const journey = await beginJourney(
        chat,
        page,
        syntheticSession,
        testInfo,
        viewport,
      );

      const chatId = await startFromHome(journey);
      await pickRole(journey);
      await answerRequiredQuestions(journey, chatId);
      const search = await confirmSearch(journey, chatId);
      await followSearchToDone(journey, search);
      await openPack(journey);
      await approveFirstMatch(journey, chatId);
    });
  }
});
