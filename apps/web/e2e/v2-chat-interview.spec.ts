import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  askV2Chat,
  latestAssistantMessage,
  v2ChatGreeting,
} from "./v2-chat-helpers";

const chat = englishMessages.V2.Chat;
const copy = chat.parts.interview;
const prompt = "When are the interviews?";

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

async function askAboutInterviews(page: Page) {
  const response = await page.goto("/v2/chat");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: v2ChatGreeting,
    }),
  ).toBeVisible();
  await askV2Chat(page, prompt);

  return page
    .getByRole("article", { name: chat.screen.log.assistant, exact: true })
    .first()
    .locator('[data-part-kind="interview"]');
}

test.describe("v2 chat interview cards on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat shows a booked and a waiting interview", async ({ page }) => {
    const cards = await askAboutInterviews(page);
    const answer = latestAssistantMessage(page);

    await expect(cards).toHaveCount(2);
    await expect(answer.getByText("cal.com", { exact: true })).toBeVisible();

    const booked = cards.first();
    const waiting = cards.last();

    await expect(
      booked.getByRole("heading", { name: "Lena Vogt", exact: true }),
    ).toBeVisible();
    await expect(
      booked.getByText(copy.status.booked, { exact: true }),
    ).toBeVisible();
    await expect(
      booked.getByText(/Dec 2.*14:00.*14:45.*GMT\+1/u),
    ).toBeVisible();
    await expect(
      booked.getByRole("link", {
        name: "Booking link for Lena Vogt, opens in a new tab",
        exact: true,
      }),
    ).toHaveAttribute("target", "_blank");
    await expect(
      booked.getByRole("link", {
        name: "Booking link for Lena Vogt, opens in a new tab",
        exact: true,
      }),
    ).toHaveAttribute("rel", "noopener noreferrer");
    await expect(
      booked.getByRole("button", { name: copy.sendReminder, exact: true }),
    ).toHaveCount(0);

    await expect(
      waiting.getByRole("heading", { name: "Clara Jensen", exact: true }),
    ).toBeVisible();
    await expect(
      waiting.getByText(copy.status.waiting, { exact: true }),
    ).toBeVisible();
    await expect(waiting.getByText("Booking link sent Nov 25")).toBeVisible();
    await expect(
      waiting.getByRole("link", {
        name: "Booking link for Clara Jensen, opens in a new tab",
        exact: true,
      }),
    ).toHaveAttribute(
      "href",
      "https://cal.example/provena-sample/clara-jensen",
    );
  });

  test("v2 chat sends a booking reminder only after it is confirmed", async ({
    page,
  }) => {
    const cards = await askAboutInterviews(page);
    const reminder = cards
      .last()
      .getByRole("button", { name: copy.sendReminder, exact: true });

    await reminder.dblclick();

    await expect(
      page.getByRole("article", {
        name: chat.screen.log.assistant,
        exact: true,
      }),
    ).toHaveCount(2);
    await expect(reminder).toHaveCount(0);
    await expect(
      cards.last().getByText(copy.reminderRequested, { exact: true }),
    ).toBeFocused();

    const confirmation = latestAssistantMessage(page);
    const confirmLabel = chat.parts.confirmation.confirm;

    await expect(
      confirmation.getByRole("heading", {
        name: "Send Clara Jensen a booking reminder",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Reminder sent to Clara Jensen", { exact: true }),
    ).toHaveCount(0);

    await confirmation
      .getByRole("button", { name: confirmLabel, exact: true })
      .click();

    await expect(
      confirmation
        .getByRole("status")
        .filter({ hasText: "Reminder sent to Clara Jensen with her booking" }),
    ).toBeVisible();
    await expect(
      page.getByText("Reminder sent to Clara Jensen", { exact: true }),
    ).toHaveCount(1);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat interview at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat interview cards have no axe violations or sideways scroll at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const cards = await askAboutInterviews(page);

        await expect(cards).toHaveCount(2);
        await expectNoHorizontalOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-chat-interview-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(`v2-chat-interview-${viewport.label}-${scheme}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
      });
    });
  }
}
