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
const copy = chat.parts.contactDetails;
const confirmation = chat.parts.confirmation;

const prompts = {
  ben: "What contact details do we have for Ben?",
  marcus: "What contact details do we have for Marcus?",
  oliver: "What contact details do we have for Oliver?",
} as const;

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

/** Page-level, so it keeps pointing at the card after a confirmation is added below it. */
function contactCard(page: Page) {
  return page.locator('[data-part-kind="contact-details"]').last();
}

test.describe("v2 chat contact details on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat shows Ben's four channels, no button and an Open in Candidates link", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, prompts.ben);

    const card = contactCard(page);
    const rows = card.getByRole("list", {
      name: "Contact details for Ben Carter",
      exact: true,
    });

    await expect(
      card.getByRole("heading", { level: 3, name: copy.label, exact: true }),
    ).toBeVisible();
    await expect(rows.getByRole("listitem")).toHaveCount(4);
    await expect(rows).toContainText("ben.carter@example.com");
    await expect(rows).toContainText(copy.status.risky);
    await expect(rows).toContainText(copy.status.notFound);
    await expect(card).toContainText(
      `${copy.doNotContact.label} ${copy.doNotContact.clear}`,
    );
    await expect(
      card.getByRole("button", { name: copy.enrichNow, exact: true }),
    ).toHaveCount(0);
    await expect(
      latestAssistantMessage(page)
        .getByRole("link", { name: "Candidates", exact: true })
        .last(),
    ).toHaveAttribute("href", /\/v2\/candidates\?.*company=string&role=fe/u);
  });

  test("v2 chat asks before enriching Oliver and only reports it after Confirm", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, prompts.oliver);

    const card = contactCard(page);

    await expect(card).toContainText(copy.value.notLookedUp);
    await card
      .getByRole("button", { name: copy.enrichNow, exact: true })
      .click();

    await expect(card.getByRole("status")).toContainText(copy.enrichRequested);
    await expect(card.getByRole("status")).toBeFocused();
    await expect(
      card.getByRole("button", { name: copy.enrichNow, exact: true }),
    ).toHaveCount(0);

    const toast = page
      .locator('div[role="status"]')
      .filter({ hasText: "Enrichment finished for Oliver Grant" });
    const confirm = latestAssistantMessage(page).getByRole("button", {
      name: confirmation.confirm,
      exact: true,
    });

    await expect(confirm).toBeVisible();
    await expect(toast).toHaveCount(0);

    await confirm.click();

    await expect(toast).toBeVisible();
    await expect(
      latestAssistantMessage(page)
        .getByRole("status")
        .filter({ hasText: /Enrichment finished for Oliver Grant\./u }),
    ).toBeVisible();
  });

  test("v2 chat hides every value for Marcus, who is on the do-not-contact list", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, prompts.marcus);

    const card = contactCard(page);

    await expect(
      card.getByText(copy.value.hidden, { exact: true }),
    ).toHaveCount(4);
    await expect(card).toContainText("On the list since");
    await expect(card.getByRole("button")).toHaveCount(0);
    await expect(page.getByText("marcus.hill@example.com")).toHaveCount(0);
    await expect(page.getByText("+1 555 0198")).toHaveCount(0);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat contact details at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat contact details has no axe violations or horizontal overflow at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);

        for (const [state, prompt] of Object.entries(prompts)) {
          await askV2Chat(page, prompt);
          await expect(contactCard(page)).toBeVisible();
          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-chat-contact-details-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
        }

        await testInfo.attach(
          `v2-chat-contact-details-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );
      });
    });
  }
}
