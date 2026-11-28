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
const copy = v2.Chat.parts.targetCompanies;
const prompt = "Which companies are we targeting?";
const heading = "Target companies for Founding Engineer · String";

async function openAnswer(page: Page) {
  const response = await page.goto("/v2/chat");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 2, name: v2ChatGreeting }),
  ).toBeVisible();
  await askV2Chat(page, prompt);

  const part = latestAssistantMessage(page).locator(
    '[data-part-kind="target-companies"]',
  );

  await expect(part).toBeVisible();

  return part;
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test.describe("v2 chat target companies on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat answers with the ranked target table and a dropped last row", async ({
    page,
  }) => {
    const part = await openAnswer(page);
    const message = latestAssistantMessage(page);

    await expect(message.getByText("Checked", { exact: true })).toBeVisible();
    await expect(
      message.getByText("Sourcing › Target companies", { exact: true }),
    ).toBeVisible();
    await expect(
      message.getByText(
        "Where sourcing is looking for Founding Engineer · String, in order:",
        { exact: true },
      ),
    ).toBeVisible();

    await expect(
      part.getByRole("heading", { level: 3, name: heading, exact: true }),
    ).toBeAttached();

    const headers = part.getByRole("columnheader");

    await expect(headers).toHaveCount(6);
    for (const [index, name] of [
      copy.columns.rank,
      copy.columns.company,
      copy.columns.source,
      copy.columns.why,
      copy.columns.status,
      copy.columns.openness,
    ].entries()) {
      await expect(headers.nth(index)).toHaveText(
        new RegExp(`^#?${name}$`, "u"),
      );
    }

    const rows = part.getByRole("row");

    await expect(rows).toHaveCount(8);
    await expect(rows.nth(1)).toHaveText(
      /^1\s*Corvid Labs\s*Mentioned\s*Named in the Role Brain\s*Searching\s*50$/u,
    );
    const last = rows.last();

    await expect(last).toHaveAttribute("data-state", "dropped");
    await expect(last).toContainText("Juniper Health");
    await expect(last).toContainText(copy.status.dropped);
    await expect(last).toContainText(copy.notRanked);

    const link = message.getByRole("link", {
      name: v2.Shell.nav.sourcing,
      exact: true,
    });

    await expect(link).toHaveAttribute(
      "href",
      "/v2/sourcing?company=string&role=fe&view=targets",
    );
    await expectNoHorizontalOverflow(page);
  });

  test("v2 chat answers for Product Engineer without a dropped row", async ({
    page,
  }) => {
    await openAnswer(page);
    await askV2Chat(
      page,
      "Which companies are we targeting for Product Engineer?",
    );

    const part = latestAssistantMessage(page).locator(
      '[data-part-kind="target-companies"]',
    );

    await expect(part.getByRole("row")).toHaveCount(3);
    await expect(part.getByRole("row").nth(2)).toContainText("Mosaic Data");
    await expect(part.locator('[data-state="dropped"]')).toHaveCount(0);
  });
});

test.describe("v2 chat target companies on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 chat scrolls the target table inside its card, not the page", async ({
    page,
  }) => {
    const part = await openAnswer(page);
    const region = part.getByRole("region", { name: heading, exact: true });

    await expect(region).toBeVisible();
    expect(
      await region.evaluate((element) => element.scrollWidth),
    ).toBeGreaterThan(await region.evaluate((element) => element.clientWidth));
    await expectNoHorizontalOverflow(page);

    await region.focus();
    await page.keyboard.press("ArrowRight");
    await expect
      .poll(() => region.evaluate((element) => element.scrollLeft))
      .toBeGreaterThan(0);
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat target companies at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat target companies has no axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openAnswer(page);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-chat-target-companies-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(
          `v2-chat-target-companies-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );
      });
    });
  }
}
