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
const brainCopy = v2.Chat.parts.roleBrain;
const confirmationCopy = v2.Chat.parts.confirmation;

const brainQuestion = "What's in the Role Brain?";
const mustHavesQuestion = "What are the must-haves?";
const suggestedChange = "Show the suggested brief change";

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
    page.getByRole("heading", {
      level: 2,
      name: v2ChatGreeting,
    }),
  ).toBeVisible();
}

function brainCard(page: Page) {
  return latestAssistantMessage(page).locator('[data-part-kind="role-brain"]');
}

function toggle(page: Page) {
  return brainCard(page).getByRole("button", { name: /^Show /u });
}

async function openBrain(page: Page) {
  await openChat(page);
  await askV2Chat(page, brainQuestion);
  await expect(
    brainCard(page).getByRole("heading", {
      level: 3,
      name: "Founding Engineer · String",
      exact: true,
    }),
  ).toBeVisible();
}

test.describe("v2 chat role brain on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat role brain starts collapsed and opens to all five sections", async ({
    page,
  }) => {
    await openBrain(page);

    const card = brainCard(page);

    await expect(
      card.getByText(brainCopy.label, { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText("Version 3 · Updated Nov 18 from the kickoff call", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(card.getByRole("heading", { level: 4 })).toHaveText([
      "Must-haves",
      "Nice-to-haves",
      "Dealbreakers",
    ]);
    await expect(
      card.getByText("Shipped production TypeScript in a product team", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(toggle(page)).toHaveText("Show all 5 sections");
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");

    await toggle(page).click();

    await expect(card.getByRole("heading", { level: 4 })).toHaveText([
      "Must-haves",
      "Nice-to-haves",
      "Dealbreakers",
      "Compensation",
      "Location",
    ]);
    await expect(toggle(page)).toHaveText(brainCopy.showLess);
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
    await expect(toggle(page)).toBeFocused();
    await expect(
      card.getByText("£90k–£110k base plus EMI options", { exact: true }),
    ).toBeVisible();

    await toggle(page).click();

    await expect(card.getByRole("heading", { level: 4 })).toHaveCount(3);
    await expect(toggle(page)).toHaveText("Show all 5 sections");
  });

  test("v2 chat role brain answers with Checked, Open in Clients and a Next chip", async ({
    page,
  }) => {
    await openBrain(page);

    const answer = latestAssistantMessage(page);

    await expect(answer.getByText(v2.Chat.message.checked)).toBeVisible();
    await expect(
      answer.getByText(v2.Chat.message.openIn, { exact: true }),
    ).toBeVisible();
    await expect(
      answer
        .getByRole("link", { name: v2.Shell.nav.clients, exact: true })
        .last(),
    ).toBeVisible();
    await expect(
      answer.getByRole("button", { name: suggestedChange, exact: true }),
    ).toBeVisible();
  });

  test("v2 chat role brain with only the must-haves has no toggle", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, mustHavesQuestion);

    const card = brainCard(page);

    await expect(
      card.getByRole("heading", { level: 4, name: "Must-haves", exact: true }),
    ).toBeVisible();
    await expect(card.getByRole("heading", { level: 4 })).toHaveCount(1);
    await expect(card.getByRole("button")).toHaveCount(0);
  });

  test("v2 chat role brain offers the suggested change as a confirmation", async ({
    page,
  }) => {
    await openBrain(page);

    await latestAssistantMessage(page)
      .getByRole("button", { name: suggestedChange, exact: true })
      .click();

    const confirmation = page
      .getByRole("article", {
        name: v2.Chat.screen.log.assistant,
        exact: true,
      })
      .last()
      .locator('[data-part-kind="confirmation"]');

    await expect(
      confirmation.getByRole("heading", {
        level: 3,
        name: "Change a must-have in the Role Brain",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      confirmation.getByRole("button", {
        name: confirmationCopy.confirm,
        exact: true,
      }),
    ).toBeVisible();
  });
});

test.describe("v2 chat role brain on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 chat role brain fits a phone without sideways scroll when collapsed and open", async ({
    page,
  }) => {
    await openBrain(page);
    await expectNoHorizontalOverflow(page);

    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat role brain at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat role brain has no axe violations collapsed and open at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const scan = (state: string) =>
          expectNoAccessibilityViolations({
            attachmentName: `v2-chat-role-brain-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });

        await openBrain(page);
        await scan("collapsed");
        await testInfo.attach(
          `v2-chat-role-brain-collapsed-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );

        await toggle(page).click();
        await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
        await scan("expanded");
        await testInfo.attach(
          `v2-chat-role-brain-expanded-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );
      });
    });
  }
}
