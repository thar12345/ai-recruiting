import { mkdirSync } from "node:fs";
import path from "node:path";

import { expect, type Page, type TestInfo } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test as authenticatedTest } from "./authenticated-test";
import { createChatFixture, type ChatFixture } from "./chat-fixture";
import {
  readRunLineage,
  rejectAsTooSenior,
  seedSearchedChat,
  seniorityChange,
} from "./chat-proposal-fixture";
import { expectHydrated } from "./hydration";
import { waitForLandmark } from "./landmarks";

const chatCopy = englishMessages.Product.Chat;
const copy = chatCopy.proposal;
const feedback = chatCopy.toolResult.feedback;
const change = chatCopy.toolResult.briefChange;
const brief = chatCopy.sourcingBrief;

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

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ chat }) => {
  await chat.enroll();
});

const viewports = [
  { height: 844, name: "phone", width: 390 },
  { height: 900, name: "desktop", width: 1440 },
] as const;

async function shoot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  // The repository's evidence folder, two levels above the web app.
  const evidenceDirectory = path.resolve(
    testInfo.config.rootDir,
    "../../../.provena-agent/evidence",
  );
  mkdirSync(evidenceDirectory, { recursive: true });
  await page.screenshot({
    fullPage: true,
    path: path.join(evidenceDirectory, name),
  });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("revising a search from the Member's rejections", () => {
  for (const viewport of viewports) {
    test(`reads the rejections, lowers the seniority, shows what changed and spends nothing until Confirm at ${String(viewport.width)} px`, async ({
      chat,
      page,
      syntheticSession,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const searched = await seedSearchedChat(
        chat,
        syntheticSession.ids.memberId,
      );
      await rejectAsTooSenior(chat, searched, 3);
      await chat.worker.scriptedTurn({
        actor: chat.actor,
        conversationId: searched.chatId,
        focus: { companyId: searched.companyId, roleId: searched.roleId },
        message: "Use my rejections to refine the search.",
        openGates: ["exa_search"],
        script: [
          {
            toolCalls: [
              {
                input: { packId: null, roleId: searched.roleId },
                toolName: "sourcing_get_feedback",
              },
            ],
          },
          {
            toolCalls: [
              {
                input: {
                  changes: [seniorityChange("lowered")],
                  expectedVersion: 1,
                  roleId: searched.roleId,
                },
                toolName: "sourcing_update_brief",
              },
            ],
          },
          {
            toolCalls: [
              {
                input: {
                  preferences: [],
                  prompt: [
                    {
                      source: "member",
                      text: "Mid-level and senior synthetic account executives.",
                    },
                  ],
                  roleId: searched.roleId,
                  variants: [
                    {
                      numResults: 40,
                      query:
                        "mid-level account executives who sell analytics software",
                    },
                  ],
                },
                toolName: "sourcing_propose_search",
              },
            ],
          },
          {
            text: [
              "You rejected three people as too senior, so I lowered the seniority and proposed a revised search. Nothing runs until you confirm the card.",
            ],
          },
        ],
      });

      await page.goto(`/chat/${searched.chatId}`);
      const conversation = await waitForLandmark(
        page.getByRole("log", { name: chatCopy.shell.conversation.logLabel }),
      );
      const revisedSearch = conversation.getByRole("group", {
        name: copy.sourcingSearch.heading,
      });
      const confirm = revisedSearch.getByRole("button", {
        exact: true,
        name: copy.sourcingSearch.approve,
      });
      await expect(confirm).toBeVisible();
      await expectHydrated(confirm);

      // The feedback card: counts as text, the reason and where it points.
      const reasons = conversation.getByRole("list", {
        name: feedback.reasonsLabel,
      });
      await expect(
        conversation.getByText("You approved 0 and rejected 3."),
      ).toBeVisible();
      await expect(reasons).toContainText(feedback.standard.too_senior);
      await expect(reasons).toContainText(
        feedback.pointsDirection
          .replace("{item}", brief.item.seniority)
          .replace("{direction}", feedback.direction.lower),
      );

      // The brief card: what changed, as Before and After, and which way.
      const changed = conversation.getByRole("region", {
        name: change.heading,
      });
      await expect(changed).toBeVisible();
      await expect(changed).toContainText(
        change.beforeLine.replace("{answer}", "Senior and Lead"),
      );
      await expect(changed).toContainText(
        change.afterLine.replace("{answer}", "Mid-level and Senior"),
      );
      await expect(changed).toContainText(change.direction.lower);

      // The revised search waits on a card; nothing was requested.
      expect(await readRunLineage(chat, searched.roleId)).toHaveLength(1);
      await expect(revisedSearch.getByText("Spend cap $2.50")).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoAccessibilityViolations({
        attachmentName: `chat-sourcing-revision-${viewport.name}-axe`,
        page,
        testInfo,
      });
      await shoot(
        page,
        testInfo,
        `pro588-revision-${String(viewport.width)}.png`,
      );
      await conversation
        .getByText(feedback.label, { exact: true })
        .scrollIntoViewIfNeeded();
      await shoot(
        page,
        testInfo,
        `pro588-feedback-card-${String(viewport.width)}.png`,
      );
    });
  }
});
