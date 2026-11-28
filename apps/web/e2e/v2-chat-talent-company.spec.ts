import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const v2 = englishMessages.V2;
const copy = v2.Chat.parts.talentCompany;
const quillpayPrompt = "What do we know about Quillpay?";
const tessellatePrompt = "What do we know about Tessellate?";
const otterlyPrompt = "What do we know about Otterly?";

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
      name: v2.Chat.screen.empty.heading,
    }),
  ).toBeVisible();
}

function card(page: Page): Locator {
  return latestAssistantMessage(page).locator(
    '[data-part-kind="talent-company"]',
  );
}

test.describe("v2 chat talent company on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("a company with live signals shows its facts, signals and a Database link", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, quillpayPrompt);

    const part = card(page);

    await expect(
      part.getByRole("heading", { level: 3, name: "Quillpay", exact: true }),
    ).toBeVisible();
    await expect(part.getByText("Openness 60", { exact: true })).toBeVisible();
    await expect(
      part.getByText("Fintech · quillpay.example · checked today", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(part.getByText("-14%", { exact: true })).toBeVisible();
    await expect(
      part.getByText("Layoffs · high", { exact: true }),
    ).toBeVisible();
    await expect(
      part.getByText("Headcount shrinking · high", { exact: true }),
    ).toBeVisible();
    await expect(
      part
        .getByRole("table", { name: copy.chart.tableCaption })
        .getByRole("row"),
    ).toHaveCount(13);
    await expect(
      latestAssistantMessage(page)
        .getByRole("link", {
          name: v2.Chat.message.openInScreen.replace(
            "{screen}",
            v2.Shell.nav.database,
          ),
          exact: true,
        })
        .last(),
    ).toHaveAttribute("href", /^\/v2\/database/u);
  });

  test("a signal that has faded is not listed", async ({ page }) => {
    await openChat(page);
    await askV2Chat(page, tessellatePrompt);

    const part = card(page);

    await expect(
      part.getByText("Leadership exits · medium", { exact: true }),
    ).toBeVisible();
    await expect(
      part.getByText("Hiring freeze · low", { exact: true }),
    ).toHaveCount(0);
  });

  test("a dormant company says so and lists no signals", async ({ page }) => {
    await openChat(page);
    await askV2Chat(page, otterlyPrompt);

    const part = card(page);

    await expect(part.getByText(copy.dormant, { exact: true })).toBeVisible();
    await expect(part.getByText(/^Dormant since /u)).toBeVisible();
    await expect(part.getByText(/^Openness/u)).toHaveCount(0);
    await expect(part.getByRole("list").filter({ hasText: "·" })).toHaveCount(
      0,
    );
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat talent company at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat talent company has no overflow or axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);

        for (const [state, prompt, heading] of [
          ["quillpay", quillpayPrompt, "Quillpay"],
          ["otterly", otterlyPrompt, "Otterly"],
        ] as const) {
          await askV2Chat(page, prompt);
          await expect(
            card(page).getByRole("heading", {
              level: 3,
              name: heading,
              exact: true,
            }),
          ).toBeVisible();
          await card(page).scrollIntoViewIfNeeded();
          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-chat-talent-company-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await testInfo.attach(
            `v2-chat-talent-company-${state}-${viewport.label}-${scheme}`,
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
