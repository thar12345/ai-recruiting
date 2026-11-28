import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const chat = englishMessages.V2.Chat.screen;
const copy = englishMessages.V2.Chat.parts.followUpSuggestions;
const rowSelector = '[data-part-kind="follow-up-suggestions"]';
const firstPrompt = "What should I ask next?";
const chips = [
  "Show approval and reply rate by week",
  "Show the pipeline",
  "Who's waiting for review?",
];

async function openChat(page: Page) {
  const response = await page.goto("/v2/chat");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 2, name: chat.empty.heading }),
  ).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 chat follow-up suggestions on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat shows the Next label and three chips after an answer", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, firstPrompt);

    const row = latestAssistantMessage(page).locator(rowSelector);

    await expect(row.getByText(copy.next, { exact: true })).toBeVisible();
    await expect(row.getByRole("list", { name: copy.label })).toBeVisible();
    for (const chip of chips) {
      await expect(
        row.getByRole("button", { name: chip, exact: true }),
      ).toBeVisible();
    }
    await expect(row.getByRole("button")).toHaveCount(3);
  });

  test("v2 chat asks the chip's question from the keyboard", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, firstPrompt);

    const chip = latestAssistantMessage(page)
      .locator(rowSelector)
      .getByRole("button", { name: "Who's waiting for review?", exact: true });

    await chip.focus();
    await expect(chip).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(
      page
        .getByRole("log")
        .getByText("Who's waiting for review?", { exact: true })
        .first(),
    ).toBeVisible();
    await expect(
      latestAssistantMessage(page).locator('[data-part-kind="review-batch"]'),
    ).toBeVisible();
  });

  // Each kind's spec asserts its own turn's chips; this one uses a turn the screen ships.
  test("v2 chat offers follow-ups under another kind's answer", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Who's waiting for review?");

    await expect(
      latestAssistantMessage(page).locator(rowSelector).getByRole("button"),
    ).toHaveText(["Approve the strong candidates"]);
  });
});

test.describe("v2 chat follow-up suggestions on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 chat wraps the chips without sideways scroll", async ({ page }) => {
    await openChat(page);
    await askV2Chat(page, firstPrompt);

    await expect(
      latestAssistantMessage(page).locator(rowSelector).getByRole("button"),
    ).toHaveCount(3);
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat follow-up suggestions at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat follow-up suggestions have no axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);
        await askV2Chat(page, firstPrompt);
        await expect(
          latestAssistantMessage(page).locator(rowSelector),
        ).toBeVisible();

        await expectNoAccessibilityViolations({
          attachmentName: `v2-chat-follow-ups-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(
          `v2-chat-follow-ups-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );
      });
    });
  }
}
