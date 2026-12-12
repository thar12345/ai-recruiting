import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  askV2Chat,
  latestAssistantMessage,
  v2ChatGreeting,
} from "./v2-chat-helpers";

const v2 = englishMessages.V2;
const chat = v2.Chat.screen;
const copy = v2.Chat.parts.resultList;

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

async function openChat(page: Page) {
  const response = await page.goto("/v2/chat");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 2, name: v2ChatGreeting }),
  ).toBeVisible();
}

function resultList(page: Page) {
  return latestAssistantMessage(page).locator('[data-part-kind="result-list"]');
}

test.describe("v2 chat result list", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat lists the tracked companies with Open links to the database", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Which tracked companies picked up new signals?");

    const list = resultList(page);

    await expect(
      list.getByRole("heading", {
        level: 3,
        name: "Tracked companies with new signals",
        exact: true,
      }),
    ).toBeVisible();
    await expect(list.getByRole("listitem")).toHaveCount(3);
    await expect(list.getByRole("button", { name: copy.ask })).toHaveCount(0);

    const open = list.getByRole("link", { name: copy.open, exact: true });

    await expect(open).toHaveCount(3);
    await expect(open.first()).toHaveAttribute(
      "href",
      "/v2/database?company=string&role=fe&view=signals",
    );
    await expect(open.nth(1)).toHaveAttribute(
      "href",
      "/v2/database?company=string&role=fe&view=companies",
    );

    await open.first().click();
    await expect(page).toHaveURL(
      /\/v2\/database\?company=string&role=fe&view=signals/u,
    );
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: v2.Database.title,
        exact: true,
      }),
    ).toBeVisible();
  });

  test("v2 chat answers an unknown question with prompts that each ask the chat", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "hello there");

    const list = resultList(page);

    await expect(
      list.getByRole("button", { name: copy.ask, exact: true }),
    ).toHaveCount(8);
    await expect(list.getByRole("link")).toHaveCount(0);

    await list
      .getByRole("listitem")
      .filter({ hasText: "Who's waiting for review?" })
      .getByRole("button", { name: copy.ask, exact: true })
      .click();

    await expect(
      page
        .getByRole("article", { name: chat.log.you, exact: true })
        .getByText("Who's waiting for review?", { exact: true }),
    ).toBeVisible();
    await expect(
      latestAssistantMessage(page).locator('[data-part-kind="review-batch"]'),
    ).toBeVisible();
  });

  test("v2 chat shows suggested prompts as an untitled list", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show me suggested prompts");

    const list = resultList(page);

    await expect(list.getByRole("heading")).toHaveCount(0);
    await expect(
      list.getByRole("list", { name: copy.suggestedLabel, exact: true }),
    ).toBeVisible();
    await expect(list.getByRole("listitem")).toHaveCount(3);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat result list at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat result list has no overflow and no axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);

        const states = [
          ["fallback", "hello there"],
          ["talent", "Which tracked companies picked up new signals?"],
        ] as const;

        for (const [state, prompt] of states) {
          await askV2Chat(page, prompt);
          await expect(resultList(page)).toBeVisible();
          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-chat-result-list-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await testInfo.attach(
            `v2-chat-result-list-${state}-${viewport.label}-${scheme}`,
            {
              body: await page.screenshot({ fullPage: true }),
              contentType: "image/png",
            },
          );
        }
      });
    });
  }
}
