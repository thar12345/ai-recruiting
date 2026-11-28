import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const v2 = englishMessages.V2;
const copy = v2.Chat.parts.trendChart;

const weeklyPrompt = "Show approval and reply rate by week";
const weeklyTitle = "Approval and reply rate to date, by week";
const cyclePrompt = "Approval rate by cycle";
const cycleTitle = "Approval rate by cycle";
const openInMetrics = v2.Chat.message.openInScreen.replace(
  "{screen}",
  v2.Shell.nav.metrics,
);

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

function chartPart(page: Page): Locator {
  return latestAssistantMessage(page).locator('[data-part-kind="trend-chart"]');
}

test.describe("v2 chat trend chart on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat answers with the weekly line chart, its legend and a link to Metrics", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, weeklyPrompt);

    const answer = latestAssistantMessage(page);
    const part = chartPart(page);

    await expect(answer.getByText(v2.Chat.message.checked)).toBeVisible();
    await expect(
      answer.getByText(v2.Shell.nav.metrics, { exact: true }).first(),
    ).toBeVisible();
    await expect(
      part.getByRole("heading", { level: 3, name: weeklyTitle, exact: true }),
    ).toBeVisible();
    const legend = part.getByRole("list", { name: copy.legend, exact: true });
    await expect(legend.getByRole("listitem")).toHaveText([
      "Approval rate",
      "Reply rate",
    ]);
    await expect(part.locator("path")).toHaveCount(2);
    await expect(part.locator('[data-slot="trend-marker"]')).toHaveCount(15);
    await expect(
      part.getByText(copy.gapNote.replace("{minimum, number}", "10")),
    ).toBeVisible();
    await expect(
      answer.getByRole("link", { name: openInMetrics, exact: true }),
    ).toHaveAttribute("href", "/v2/metrics?company=string&role=fe");
    await expect(
      answer.getByText(v2.Chat.parts.followUpSuggestions.next, { exact: true }),
    ).toHaveCount(0);
  });

  test("v2 chat reveals every value behind the weekly chart with Show values", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, weeklyPrompt);

    const part = chartPart(page);
    const toggle = part.getByRole("button", {
      name: copy.showValues,
      exact: true,
    });
    const table = part.getByRole("table", { name: weeklyTitle, exact: true });

    await expect(table.getByRole("row")).toHaveCount(9);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(table).not.toBeInViewport();

    await toggle.click();

    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(table).toBeVisible();
    await expect(
      table.getByRole("cell", { name: copy.tooFew, exact: true }),
    ).toHaveCount(1);
    await expect(
      table.getByRole("rowheader", { name: "23 Nov", exact: true }),
    ).toBeVisible();
    await expect(
      table.getByRole("cell", { name: "56%", exact: true }),
    ).toHaveCount(2);
  });

  test("v2 chat answers an approval rate by cycle with three bars and offers the weekly chart", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, cyclePrompt);

    const answer = latestAssistantMessage(page);
    const part = chartPart(page);

    await expect(
      part.getByRole("heading", { level: 3, name: cycleTitle, exact: true }),
    ).toBeVisible();
    await expect(part.locator('[data-slot="trend-bar"]')).toHaveCount(3);
    await expect(part.locator("path")).toHaveCount(0);
    await expect(
      part.getByRole("list", { name: copy.legend, exact: true }),
    ).toHaveCount(0);
    for (const cycle of ["Cycle 1", "Cycle 2", "Cycle 3"]) {
      await expect(
        part
          .getByRole("table", { name: cycleTitle, exact: true })
          .getByRole("rowheader", { name: cycle, exact: true }),
      ).toHaveCount(1);
    }
    await expect(
      answer.getByRole("link", { name: openInMetrics, exact: true }),
    ).toHaveAttribute("href", "/v2/metrics?company=string&role=fe");
    await expect(
      answer.getByRole("button", { name: weeklyPrompt, exact: true }),
    ).toBeVisible();
  });
});

for (const viewport of [
  { height: 900, label: "desktop", width: 1_440 },
  { height: 844, label: "phone", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat trend chart at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat trend chart has no axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);
        if (scheme === "dark") {
          await expect(page.locator("html")).toHaveClass(/dark/u);
        }

        await askV2Chat(page, weeklyPrompt);
        await expect(chartPart(page)).toBeVisible();
        await expectNoAccessibilityViolations({
          attachmentName: `v2-chat-trend-chart-weekly-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });

        await chartPart(page)
          .getByRole("button", { name: copy.showValues, exact: true })
          .click();
        await expect(
          chartPart(page).getByRole("table", { name: weeklyTitle }),
        ).toBeVisible();
        await expectNoAccessibilityViolations({
          attachmentName: `v2-chat-trend-chart-values-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(
          `v2-chat-trend-chart-weekly-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );

        await askV2Chat(page, cyclePrompt);
        await expect(
          chartPart(page).locator('[data-slot="trend-bar"]'),
        ).toHaveCount(3);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-chat-trend-chart-cycle-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
      });
    });
  }
}

test.describe("v2 chat trend chart on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 chat trend chart has no horizontal overflow, with the values table open or closed", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, weeklyPrompt);
    await expect(chartPart(page)).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await chartPart(page)
      .getByRole("button", { name: copy.showValues, exact: true })
      .click();
    await expect(
      chartPart(page).getByRole("table", { name: weeklyTitle }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await askV2Chat(page, cyclePrompt);
    await expect(
      chartPart(page).locator('[data-slot="trend-bar"]'),
    ).toHaveCount(3);
    await expectNoHorizontalOverflow(page);
  });
});
