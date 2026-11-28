import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const chat = englishMessages.V2.Chat.screen;
const message = englishMessages.V2.Chat.message;
const copy = englishMessages.V2.Chat.parts.notice;

const deleteHarbor = "Delete the company Harbor";
const contactMarcus = "Can we contact Marcus?";
const acrossCompanies = "What's happening across all companies?";
const loadReviewQueue = "Load the review queue";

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

function notice(page: Page) {
  return latestAssistantMessage(page).locator('[data-part-kind="notice"]');
}

function companyPicker(page: Page) {
  return page.getByRole("button", { name: /^Company /u });
}

function rolePicker(page: Page) {
  return page.getByRole("button", { name: /^Role /u });
}

test.describe("v2 chat notice on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat tells the member a company can't be deleted from chat, and links to Settings", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, deleteHarbor);

    await expect(
      notice(page).getByRole("heading", {
        name: "Not available from chat",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      notice(page).getByText(`${copy.tone.unavailable}:`, { exact: true }),
    ).toBeAttached();

    const link = notice(page).getByRole("link", {
      name: "Open Settings",
      exact: true,
    });

    await expect(link).toHaveAttribute("href", /^\/v2\/settings/u);
    await link.click();
    await expect(page).toHaveURL(/\/v2\/settings/u);
  });

  test("v2 chat explains why Marcus can't be contacted without showing his contact details", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, contactMarcus);

    await expect(
      notice(page).getByRole("heading", {
        name: "Suppressed for Northwind",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      notice(page).getByText(`${copy.tone.warning}:`, { exact: true }),
    ).toBeAttached();
    await expect(
      latestAssistantMessage(page).getByText(message.checked, { exact: true }),
    ).toBeVisible();
    await expect(
      latestAssistantMessage(page).getByText("Do-not-contact list", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(notice(page).getByRole("button")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(
      "marcus.hill@example.com",
    );
    await expect(page.locator("body")).not.toContainText("555 0198");
  });

  test("v2 chat says it only answers for the current focus", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Is the Northwind outreach template ready to go?");
    await expect(companyPicker(page)).toHaveText(/Northwind/u);

    await askV2Chat(page, acrossCompanies);

    await expect(
      notice(page).getByRole("heading", {
        name: "Showing String only",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      notice(page).getByText(`${copy.tone.info}:`, { exact: true }),
    ).toBeAttached();
    await expect(companyPicker(page)).toHaveText(/String/u);
    await expect(rolePicker(page)).toHaveText(/Founding Engineer/u);
  });

  test("v2 chat shows a failed load as an alert and tries again on request", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, loadReviewQueue);

    const alert = notice(page).getByRole("alert");

    await expect(alert).toBeVisible();
    await expect(
      alert.getByRole("heading", {
        name: "Couldn't load the review queue",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      notice(page).getByText(`${copy.tone.error}:`, { exact: true }),
    ).toBeAttached();

    await alert
      .getByRole("button", { name: copy.tryAgain, exact: true })
      .click();

    await expect(
      latestAssistantMessage(page).locator('[data-part-kind="review-batch"]'),
    ).toBeVisible();
  });
});

test.describe("v2 chat notice on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 chat notices stack their action under the text without overflowing", async ({
    page,
  }) => {
    await openChat(page);

    for (const prompt of [
      deleteHarbor,
      contactMarcus,
      acrossCompanies,
      loadReviewQueue,
    ]) {
      await askV2Chat(page, prompt);
      await expect(notice(page)).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat notice at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat notice has no axe violations in four states at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);

        for (const [state, prompt] of [
          ["unavailable", deleteHarbor],
          ["warning", contactMarcus],
          ["info", acrossCompanies],
          ["error", loadReviewQueue],
        ] as const) {
          await askV2Chat(page, prompt);
          await expect(notice(page)).toBeVisible();
          await expectNoAccessibilityViolations({
            attachmentName: `v2-chat-notice-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await testInfo.attach(
            `v2-chat-notice-${state}-${viewport.label}-${scheme}`,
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
