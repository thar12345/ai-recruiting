import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import {
  answerRequiredQuestions,
  pickRole,
  startFromHome,
  type Journey,
} from "./chat-sourcing-journey-steps";
import { installChatTurnHarness } from "./chat-turn-harness";
import { createSourcingFixture } from "./sourcing-fixture";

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

test.describe("the chat sourcing journey", () => {
  for (const viewport of viewports) {
    test(`builds a ready search brief from home at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const role = await createSourcingFixture(syntheticSession.ids.memberId);
      const journey: Journey = {
        chat,
        harness: await installChatTurnHarness(page, chat),
        page,
        role,
        testInfo,
        viewportName: viewport.name,
      };

      const chatId = await startFromHome(journey);
      await pickRole(journey);
      await answerRequiredQuestions(journey, chatId);
    });
  }
});
