import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const chat = englishMessages.V2.Chat.screen;
const copy = englishMessages.V2.Chat.parts.emailThread;
const partSelector = '[data-part-kind="email-thread"]';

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
    page.getByRole("heading", { level: 2, name: chat.empty.heading }),
  ).toBeVisible();
}

function thread(page: Page) {
  return latestAssistantMessage(page).locator(partSelector);
}

test.describe("v2 chat email thread on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("the held thread shows both messages, the hold and the next step", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show the thread with Priya Raman");

    const card = thread(page);

    await expect(
      card.getByRole("heading", {
        level: 3,
        name: /Founding Engineer at String/u,
      }),
    ).toBeVisible();
    await expect(
      card.getByText(copy.labels.interested, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByRole("list", { name: "Conversation with Priya Raman" }),
    ).toBeVisible();
    await expect(card.getByText("Today, 09:14", { exact: true })).toBeVisible();
    await expect(card.getByText(copy.held.tag, { exact: true })).toBeVisible();
    await expect(
      card.getByRole("list", { name: copy.held.missing, exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText("Visa sponsorship for family", { exact: true }),
    ).toBeVisible();

    await latestAssistantMessage(page)
      .getByRole("button", { name: "Reply to the held message", exact: true })
      .click();
    await expect(
      page.locator('[data-part-kind="reply-draft"]').last(),
    ).toBeVisible();
  });

  test("the answered thread names the Brain items the AI used", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show Nina's thread");

    const card = thread(page);

    await expect(
      card.getByText(copy.labels.question, { exact: true }),
    ).toBeVisible();
    await expect(card.getByText(copy.sender.ai, { exact: true })).toBeVisible();
    await expect(
      card.getByRole("list", { name: copy.answered.used, exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText("Company Brain › Location", { exact: true }),
    ).toBeVisible();
    await expect(card.getByText(copy.held.tag, { exact: true })).toHaveCount(0);
  });

  test("the suppressed thread shows the notice and no next step", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show Marcus's thread");

    const card = thread(page);

    await expect(
      card.getByText(copy.suppressed.tag, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(/is on the do-not-contact list/u),
    ).toBeVisible();
    await expect(
      latestAssistantMessage(page).getByRole("group", {
        name: englishMessages.V2.Chat.parts.followUpSuggestions.label,
      }),
    ).toHaveCount(0);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat email thread at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat email thread has no overflow or axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const scan = async (state: string) => {
          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-chat-email-thread-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
        };

        await openChat(page);
        await askV2Chat(page, "Show Priya's thread");
        await expect(thread(page)).toBeVisible();
        await scan("held");
        await testInfo.attach(
          `v2-chat-email-thread-held-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );

        if (viewport.width === 390) {
          await askV2Chat(page, "Show Marcus's thread");
          await expect(thread(page)).toBeVisible();
          await scan("suppressed");
        }
      });
    });
  }
}
