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
const copy = v2.Chat.parts.needsYouDigest;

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

function digest(page: Page) {
  return latestAssistantMessage(page).locator(
    '[data-part-kind="needs-you-digest"]',
  );
}

test.describe("v2 chat needs-you digest on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat lists what needs the person on Founding Engineer and opens the held reply", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "What needs my attention today?");

    const part = digest(page);

    await expect(
      part.getByRole("heading", {
        level: 3,
        name: "Founding Engineer · String",
        exact: true,
      }),
    ).toBeVisible();
    await expect(part.getByText(copy.label, { exact: true })).toBeVisible();
    await expect(part.getByRole("listitem")).toHaveCount(4);
    await expect(part.getByRole("listitem").nth(0)).toContainText(
      "4 candidates to review",
    );
    await expect(part.getByRole("listitem").nth(1)).toContainText(
      "Reply held: Priya Raman",
    );
    await expect(part.getByRole("listitem").nth(1)).toContainText(copy.urgent);
    await expect(part.getByRole("listitem").nth(2)).toContainText(
      "Brief change suggested",
    );
    await expect(part.getByRole("listitem").nth(3)).toContainText(
      "Client decision overdue: Aiko Tanaka",
    );
    await expect(part.getByRole("link", { name: /^Review /u })).toHaveCount(1);

    await part
      .getByRole("listitem")
      .filter({ hasText: "Reply held: Priya Raman" })
      .getByRole("link", { name: /^Open /u })
      .click();

    await expect(page).toHaveURL(
      /\/v2\/triage\?company=string&role=fe&view=held$/u,
    );
  });

  test("v2 chat says sourcing is paused when nothing needs the person on Product Engineer", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Anything I should look at on Product Engineer?");

    const part = digest(page);

    await expect(
      part.getByRole("heading", {
        level: 3,
        name: "Product Engineer · String",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      part.getByText(copy.empty.paused, { exact: true }),
    ).toBeVisible();
    await expect(part.getByRole("listitem")).toHaveCount(0);
  });

  test("v2 chat shows the template row on Senior Account Executive", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(
      page,
      "Anything I should look at on Senior Account Executive?",
    );

    const part = digest(page);

    await expect(part.getByRole("listitem")).toHaveCount(3);
    await part
      .getByRole("listitem")
      .filter({ hasText: "Outreach template awaiting approval" })
      .getByRole("link", { name: /^Open /u })
      .click();

    await expect(page).toHaveURL(/\/v2\/outreach\?company=northwind&role=ae$/u);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat needs-you digest at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat needs-you digest fits and has no axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);
        await askV2Chat(page, "What needs my attention today?");

        await expect(digest(page).getByRole("listitem")).toHaveCount(4);
        await expectNoHorizontalOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-chat-needs-you-digest-items-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(
          `v2-chat-needs-you-digest-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );

        await askV2Chat(page, "Anything I should look at on Product Engineer?");
        await expect(
          digest(page).getByText(copy.empty.paused, { exact: true }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);
      });
    });
  }
}
