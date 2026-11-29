import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  askV2Chat,
  latestAssistantMessage,
  v2ChatGreeting,
} from "./v2-chat-helpers";

const copy = englishMessages.V2.Chat.parts.companyCard;
const stringPrompt = "Tell me about String";
const harborPrompt = "What do we know about Harbor?";

async function openChat(page: Page) {
  const response = await page.goto("/v2/chat");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 2, name: v2ChatGreeting }),
  ).toBeVisible();
}

function companyCard(page: Page): Locator {
  return latestAssistantMessage(page).locator(
    '[data-part-kind="company-card"]',
  );
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 chat company card on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat company card shows what the Company Brain holds for String, with sources", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, stringPrompt);

    const card = companyCard(page).getByRole("article", {
      name: "String",
      exact: true,
    });

    await expect(card).toHaveAttribute("data-state", "ready");
    await expect(
      card.getByRole("heading", { level: 3, name: "String", exact: true }),
    ).toBeVisible();
    await expect(card.getByText("2 roles", { exact: true })).toBeVisible();
    await expect(
      card.getByText(copy.facts.headcount, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByRole("heading", {
        level: 4,
        name: copy.brain.heading,
        exact: true,
      }),
    ).toBeVisible();

    const items = card
      .getByRole("list", { name: copy.brain.heading, exact: true })
      .getByRole("listitem");

    await expect(items).toHaveCount(3);
    await expect(items.first()).toContainText("Pitch:");
    await expect(items.first()).toContainText("Source: Kickoff call, Sep 2");
    await expect(items.nth(1)).toContainText("Source: Client deck");
  });

  test("v2 chat company card says Harbor is still being set up in words", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, harborPrompt);

    const card = companyCard(page).getByRole("article", {
      name: "Harbor",
      exact: true,
    });

    await expect(card).toHaveAttribute("data-state", "settingUp");
    await expect(card.getByText("No roles yet", { exact: true })).toBeVisible();
    await expect(
      card.getByText(copy.brain.settingUp, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByRole("heading", { level: 4, name: copy.brain.heading }),
    ).toHaveCount(0);
  });

  test("v2 chat company card opens the Clients screen on that company", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, stringPrompt);
    await companyCard(page)
      .getByRole("link", { name: copy.open, exact: true })
      .click();

    await expect(page).toHaveURL(/\/v2\/clients\?company=string$/u);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat company card at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat company card has no overflow or axe violations in both states at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);

        for (const [state, prompt] of [
          ["ready", stringPrompt],
          ["setting-up", harborPrompt],
        ] as const) {
          await askV2Chat(page, prompt);
          await expect(companyCard(page)).toBeVisible();
          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-chat-company-card-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await testInfo.attach(
            `v2-chat-company-card-${state}-${viewport.label}-${scheme}`,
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
