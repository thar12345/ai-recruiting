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
const copy = v2.Chat.parts.metricTiles;
/** The answer's "Open in" row names each link by its screen only. */
const openInMetrics = v2.Shell.nav.metrics;
const followUpRow = '[data-part-kind="follow-up-suggestions"]';
const roleHealthPrompt = "How is this role doing?";
const tooFewPrompt = "How is the Product Engineer role doing?";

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

function tiles(page: Page) {
  return latestAssistantMessage(page).locator(
    '[data-part-kind="metric-tiles"]',
  );
}

function tile(page: Page, label: string) {
  return tiles(page)
    .locator("dt")
    .filter({ hasText: label })
    .locator("xpath=..");
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll - overflow.client).toBeLessThanOrEqual(1);
}

test.describe("v2 chat metric tiles", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat answers how the role is doing with four tiles and a trend chart", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, roleHealthPrompt);

    const answer = latestAssistantMessage(page);

    await expect(
      tiles(page).getByRole("heading", {
        level: 3,
        name: "Role health for Founding Engineer · String, last 90 days",
        exact: true,
      }),
    ).toBeAttached();
    await expect(tile(page, copy.approval.label)).toContainText("54%");
    await expect(tile(page, copy.approval.label)).toContainText(
      "88 of 164 decided",
    );
    await expect(tile(page, copy.reply.label)).toContainText("27%");
    await expect(tile(page, copy.reply.label)).toContainText(
      "19 of 70 contacted",
    );
    await expect(tile(page, copy.cost.label)).toContainText("$8.90");
    await expect(tile(page, copy.cost.label)).toContainText("$800.59 spent");
    await expect(tile(page, copy.decisionTime.label)).toContainText("41s");
    await expect(tile(page, copy.decisionTime.label)).toContainText(
      "median · p90 2m 10s",
    );
    await expect(answer.locator('[data-part-kind="trend-chart"]')).toHaveCount(
      1,
    );
    await expect(
      answer.getByRole("link", { name: openInMetrics, exact: true }),
    ).toHaveAttribute("href", "/v2/metrics?company=string&role=fe");
    await expect(answer.locator(followUpRow).getByRole("button")).toHaveText([
      "Show approval and reply rate by week",
      "Show the pipeline",
    ]);
  });

  test("v2 chat shows counts, not rates, when too few people are counted", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, tooFewPrompt);

    await expect(tile(page, copy.approval.label)).toContainText("2 of 8");
    await expect(tile(page, copy.approval.label)).toContainText(
      "rates show from 10 decided",
    );
    await expect(tile(page, copy.reply.label)).toContainText("0 of 2");
    await expect(tile(page, copy.reply.label)).toContainText(
      "rates show from 10 contacted",
    );
    await expect(tiles(page)).not.toContainText("%");
    await expect(tiles(page).locator("dt")).toHaveCount(2);
    await expect(
      latestAssistantMessage(page).getByRole("link", {
        name: openInMetrics,
        exact: true,
      }),
    ).toHaveAttribute("href", "/v2/metrics?company=string&role=pe");
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat metric tiles at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat metric tiles have no axe violations or sideways scroll at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);

        for (const [state, prompt, label] of [
          ["rates", roleHealthPrompt, copy.cost.label],
          ["counts", tooFewPrompt, copy.approval.label],
        ] as const) {
          await askV2Chat(page, prompt);
          await expect(tile(page, label)).toBeVisible();
          await expectNoHorizontalOverflow(page);
          await expectNoAccessibilityViolations({
            attachmentName: `v2-chat-metric-tiles-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await testInfo.attach(
            `v2-chat-metric-tiles-${state}-${viewport.label}-${scheme}`,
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
