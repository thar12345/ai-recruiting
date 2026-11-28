import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const v2 = englishMessages.V2;
const chat = v2.Chat.screen;
const funnel = v2.Chat.parts.pipelineFunnel;
const foundingEngineerHeading = "Founding Engineer · String, last 90 days";
const productEngineerHeading = "Product Engineer · String, last 90 days";

async function openChat(page: Page) {
  const response = await page.goto("/v2/chat");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 2, name: chat.empty.heading }),
  ).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

function latestFunnel(page: Page) {
  return latestAssistantMessage(page).locator(
    '[data-part-kind="pipeline-funnel"]',
  );
}

function rolePicker(page: Page) {
  return page.getByRole("button", { name: /^Role /u });
}

test.describe("v2 chat pipeline funnel on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat shows the Founding Engineer funnel with rates and a link to Metrics", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show the pipeline");

    const part = latestFunnel(page);

    await expect(
      part.getByRole("heading", {
        level: 3,
        name: foundingEngineerHeading,
        exact: true,
      }),
    ).toBeVisible();
    const rows = part
      .getByRole("list", { name: funnel.label, exact: true })
      .getByRole("listitem");

    await expect(rows).toHaveCount(6);
    await expect(rows.first()).toContainText(funnel.stage.approved);
    await expect(rows.first()).toContainText("88");
    await expect(rows.nth(1)).toContainText(
      funnel.conversion.replace("{rate}", "80%"),
    );
    await expect(rows.last()).toContainText(funnel.stage.interviewing);
    await expect(rows.last()).toContainText(funnel.tooFew);
    await expect(
      latestAssistantMessage(page)
        .getByRole("link", { name: v2.Shell.nav.metrics, exact: true })
        .last(),
    ).toHaveAttribute("href", "/v2/metrics?company=string&role=fe");
    await expectNoHorizontalOverflow(page);
  });

  test("v2 chat answers a conversion question with the same funnel", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "What's our conversion?");

    await expect(
      latestFunnel(page).getByRole("heading", {
        level: 3,
        name: foundingEngineerHeading,
        exact: true,
      }),
    ).toBeVisible();
  });

  test("v2 chat shows too few for a rate on a role that has just started", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Show the pipeline for Product Engineer");

    const part = latestFunnel(page);

    await expect(
      part.getByRole("heading", {
        level: 3,
        name: productEngineerHeading,
        exact: true,
      }),
    ).toBeVisible();
    await expect(part.getByText(funnel.tooFew, { exact: true })).toHaveCount(5);
    await expect(rolePicker(page)).toHaveText(/Product Engineer/u);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat pipeline funnel at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat pipeline funnel has no axe violations or overflow at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        await openChat(page);
        await askV2Chat(page, "Show the pipeline");
        await expect(
          latestFunnel(page).getByRole("heading", {
            name: foundingEngineerHeading,
            exact: true,
          }),
        ).toBeVisible();
        if (scheme === "dark") {
          await expect(page.locator("html")).toHaveClass(/dark/u);
        }

        await expectNoHorizontalOverflow(page);
        await expectNoAccessibilityViolations({
          attachmentName: `v2-chat-pipeline-funnel-${viewport.label}-${scheme}-axe-results`,
          page,
          testInfo,
        });
        await testInfo.attach(
          `v2-chat-pipeline-funnel-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );
      });
    });
  }
}
