import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const chat = englishMessages.V2.Chat.screen;
const copy = englishMessages.V2.Chat.parts.roleSummary;

const prompts = {
  draft: "Status of the Growth Marketer role",
  fe: "Give me a summary of this role",
  hod: "Status of the Head of Design role",
  pe: "Status of the Product Engineer role",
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
    page.getByRole("heading", { level: 2, name: chat.empty.heading }),
  ).toBeVisible();
}

function summary(page: Page): Locator {
  return latestAssistantMessage(page).locator(
    '[data-part-kind="role-summary"]',
  );
}

function heading(part: Locator, name: string): Locator {
  return part.getByRole("heading", { level: 3, name, exact: true });
}

test.describe("v2 chat role summary on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat shows the focused role with its counts, approvals and next step", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, prompts.fe);

    const part = summary(page);

    await expect(heading(part, "Founding Engineer")).toBeVisible();
    await expect(
      part.getByText(copy.status.active, { exact: true }),
    ).toBeVisible();
    await expect(
      part.getByText("String · Cycle 3 · reviewing", { exact: true }),
    ).toBeVisible();
    await expect(part.getByText("6 of 10", { exact: true })).toBeVisible();
    await expect(
      part.getByRole("progressbar", {
        name: copy.approvals.label,
        exact: true,
      }),
    ).toHaveAttribute("aria-valuenow", "6");
    await expect(
      part.getByText("When 80% of cycle 3 is reviewed", { exact: true }),
    ).toBeVisible();
    await expect(
      part.getByText(copy.counts.contacted, { exact: true }),
    ).toBeVisible();
  });

  test("v2 chat opens the role from Open role", async ({ page }) => {
    await openChat(page);
    await askV2Chat(page, prompts.fe);

    await summary(page)
      .getByRole("link", { name: copy.openRole, exact: true })
      .click();

    await expect(page).toHaveURL(/\/v2\/roles\?company=string&role=fe$/u);
  });

  test("v2 chat shows a paused role with the reason sourcing stopped", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, prompts.pe);

    const part = summary(page);

    await expect(heading(part, "Product Engineer")).toBeVisible();
    await expect(
      part.getByText(copy.status.paused, { exact: true }),
    ).toBeVisible();
    await expect(
      part.getByText("Paused: approvals stayed low for 2 cycles", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      part.getByText(copy.next.checkBrief, { exact: true }),
    ).toBeVisible();
  });

  test("v2 chat shows an active role whose sourcing paused, and a draft", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, prompts.hod);

    const designPart = summary(page);

    await expect(heading(designPart, "Head of Design")).toBeVisible();
    await expect(
      designPart.getByText(copy.status.active, { exact: true }),
    ).toBeVisible();
    await expect(
      designPart.getByText(copy.sourcing.paused.targets_exhausted, {
        exact: true,
      }),
    ).toBeVisible();

    await askV2Chat(page, prompts.draft);

    const draftPart = summary(page);

    await expect(heading(draftPart, "Growth Marketer")).toBeVisible();
    await expect(
      draftPart.getByText(copy.status.draft, { exact: true }),
    ).toBeVisible();
    await expect(
      draftPart.getByText("Add the salary band and hiring manager", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(draftPart.getByRole("progressbar")).toHaveCount(0);
    await draftPart
      .getByRole("link", { name: copy.openRole, exact: true })
      .click();
    await expect(page).toHaveURL(/\/v2\/roles\?.*view=draft/u);
  });
});

test.describe("v2 chat role summary at 390px", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 chat role summaries do not overflow the page at 390px", async ({
    page,
  }) => {
    await openChat(page);

    for (const prompt of Object.values(prompts)) {
      await askV2Chat(page, prompt);
      await expect(summary(page)).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat role summary at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat role summary has no axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);

        for (const [state, prompt] of [
          ["active", prompts.fe],
          ["paused", prompts.pe],
        ] as const) {
          await askV2Chat(page, prompt);
          await expect(summary(page)).toBeVisible();
          await expectNoAccessibilityViolations({
            attachmentName: `v2-chat-role-summary-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await testInfo.attach(
            `v2-chat-role-summary-${state}-${viewport.label}-${scheme}`,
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
