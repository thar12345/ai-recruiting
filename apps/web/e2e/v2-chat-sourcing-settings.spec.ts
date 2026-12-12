import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import {
  askV2Chat,
  latestAssistantMessage,
  v2ChatGreeting,
} from "./v2-chat-helpers";

const chat = englishMessages.V2.Chat;
const copy = chat.parts.sourcingSettings;
const confirmation = chat.parts.confirmation;

async function openChat(page: Page) {
  const response = await page.goto("/v2/chat");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: v2ChatGreeting,
    }),
  ).toBeVisible();
}

function settingsCard(page: Page): Locator {
  return latestAssistantMessage(page).locator(
    '[data-part-kind="sourcing-settings"]',
  );
}

async function expectNoHorizontalOverflow(page: Page, locator: Locator) {
  const viewportSize = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  const box = await locator.evaluate((element) => ({
    client: element.clientWidth,
    scroll: element.scrollWidth,
  }));

  expect(viewportSize.scroll).toBeLessThanOrEqual(viewportSize.client);
  expect(box.scroll).toBeLessThanOrEqual(box.client);
}

test.describe("v2 chat sourcing settings", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat shows the sourcing settings with their values and an Open in link", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show the sourcing settings");

    const answer = latestAssistantMessage(page);
    const card = settingsCard(page);

    await expect(answer.getByText("Sourcing › Settings")).toBeVisible();
    await expect(card.getByText(copy.label, { exact: true })).toBeVisible();
    await expect(
      card.getByRole("heading", {
        level: 3,
        name: "Founding Engineer · String",
        exact: true,
      }),
    ).toBeVisible();
    await expect(card.getByText(copy.on, { exact: true })).toBeVisible();
    await expect(card.getByText("10", { exact: true })).toBeVisible();
    await expect(card.getByText("$60", { exact: true })).toBeVisible();
    await expect(
      card.getByText("When 80% of cycle 3 is reviewed", { exact: true }),
    ).toBeVisible();
    await expect(
      answer.getByRole("link", { name: "Sourcing", exact: true }).last(),
    ).toHaveAttribute(
      "href",
      "/v2/sourcing?company=string&role=fe&view=settings",
    );
  });

  test("v2 chat changes approvals per cycle through a question and a confirmation", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show the sourcing settings");

    await settingsCard(page)
      .getByRole("button", { name: copy.changeApprovalsLabel, exact: true })
      .click();

    const question = latestAssistantMessage(page);

    await expect(
      question.getByText("How many approvals should each cycle aim for?"),
    ).toBeVisible();
    await question.getByRole("button", { name: /16 approvals/u }).click();

    const proposal = latestAssistantMessage(page);

    await expect(
      proposal.getByText("Approvals per cycle: 10 → 16", { exact: true }),
    ).toBeVisible();
    await expect(
      proposal.getByText("Takes effect from the next cycle", { exact: true }),
    ).toBeVisible();

    await proposal
      .getByRole("button", { name: confirmation.confirm, exact: true })
      .click();

    await expect(
      proposal.getByRole("status").filter({ hasText: "from the next cycle" }),
    ).toBeVisible();
  });

  test("v2 chat cancels a pause and changes nothing", async ({ page }) => {
    await openChat(page);
    await askV2Chat(page, "Show the sourcing settings");

    await settingsCard(page)
      .getByRole("button", { name: copy.pauseLabel, exact: true })
      .click();

    const proposal = latestAssistantMessage(page);

    await expect(
      proposal.getByText("Autonomous sourcing: On → Paused", { exact: true }),
    ).toBeVisible();
    await proposal
      .getByRole("button", { name: confirmation.cancel, exact: true })
      .click();
    await expect(
      proposal.getByRole("status").filter({ hasText: confirmation.cancelled }),
    ).toBeVisible();
  });

  test("v2 chat shows the paused settings with Resume and no Change buttons", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show the sourcing settings for Product Engineer");

    const card = settingsCard(page);

    await expect(card.getByText(copy.paused, { exact: true })).toBeVisible();
    await expect(
      card.getByText("Approvals stayed low in cycle 2", { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText(copy.nextCyclePaused, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByRole("button", { name: copy.resumeLabel, exact: true }),
    ).toBeVisible();
    await expect(
      card.getByRole("button", { name: copy.changeApprovalsLabel }),
    ).toHaveCount(0);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat sourcing settings at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat sourcing settings has no axe violations or sideways scroll at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);
        await askV2Chat(page, "Show the sourcing settings");

        const card = settingsCard(page);

        await expect(card).toBeVisible();
        await expectNoHorizontalOverflow(page, card);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-chat-sourcing-settings-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });

        await card
          .getByRole("button", { name: copy.pauseLabel, exact: true })
          .click();

        const pending = latestAssistantMessage(page);

        await expect(
          pending.getByRole("button", {
            name: confirmation.confirm,
            exact: true,
          }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page, pending);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-chat-sourcing-settings-pending-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
      });
    });
  }
}
