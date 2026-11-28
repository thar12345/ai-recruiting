import { expect, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, v2ChatGreeting } from "./v2-chat-helpers";

const chat = englishMessages.V2.Chat.screen;
const question =
  "Why are you rejecting Grace? The reason feeds the learning loop.";
const reasons = [
  "Wrong level",
  "Wrong background",
  "Wrong company type",
  "Company too strong",
  "Job hopper",
  "Location",
  "Other",
] as const;

async function openChat(page: Page) {
  const response = await page.goto("/v2/chat");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 2, name: v2ChatGreeting }),
  ).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

function questionPart(page: Page) {
  return assistantMessages(page)
    .filter({ has: page.locator('[data-part-kind="clarifying-question"]') })
    .last()
    .locator('[data-part-kind="clarifying-question"]');
}

function option(page: Page, name: string) {
  return questionPart(page).getByRole("button", { name, exact: true });
}

function userBubbles(page: Page) {
  return page.getByRole("article", { name: chat.log.you, exact: true });
}

function assistantMessages(page: Page) {
  return page.getByRole("article", { name: chat.log.assistant, exact: true });
}

test.describe("v2 chat clarifying question on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat asks why Grace is rejected and sends the chosen reason once", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Reject Grace");

    await expect(
      questionPart(page).getByRole("heading", {
        level: 3,
        name: question,
        exact: true,
      }),
    ).toBeVisible();

    const group = questionPart(page).getByRole("group", {
      name: question,
      exact: true,
    });

    await expect(group.getByRole("button")).toHaveCount(reasons.length);
    for (const reason of reasons) {
      await expect(option(page, reason)).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    }
    await expect(option(page, "Other")).toHaveAccessibleDescription(
      "Record it without a reason",
    );

    await option(page, "Wrong background").dblclick();

    await expect(
      userBubbles(page).last().getByText("Reject Grace, wrong background"),
    ).toBeVisible();
    await expect(assistantMessages(page)).toHaveCount(2);
    await expect(
      assistantMessages(page).last().locator('[data-part-kind="confirmation"]'),
    ).toBeVisible();

    await expect(userBubbles(page)).toHaveCount(2);
    await expect(option(page, "Wrong background")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    for (const reason of reasons.filter(
      (name) => name !== "Wrong background",
    )) {
      await expect(option(page, reason)).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    }
    for (const reason of reasons) {
      await expect(option(page, reason)).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    }
  });

  test("v2 chat ignores another reason once one is chosen", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Reject Grace Liu");
    await option(page, "Job hopper").click();

    await expect(assistantMessages(page)).toHaveCount(2);
    await expect(
      assistantMessages(page).last().getByText("reason: job hopper"),
    ).toBeVisible();

    await option(page, "Wrong level").click({ force: true });

    await expect(userBubbles(page)).toHaveCount(2);
    await expect(assistantMessages(page)).toHaveCount(2);
    await expect(option(page, "Job hopper")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("v2 chat takes the numbers question by keyboard and shows the choice with more than colour", async ({
    page,
  }, testInfo) => {
    await openChat(page);
    await askV2Chat(page, "Show me the numbers");

    await expect(option(page, "Pipeline")).toHaveAccessibleDescription(
      "How many people are at each stage",
    );
    await option(page, "Approval rate trend").focus();
    await page.keyboard.press("Enter");

    await expect(assistantMessages(page)).toHaveCount(2);
    await expect(
      userBubbles(page).last().getByText("Show the approval rate trend"),
    ).toBeVisible();
    await expect(
      assistantMessages(page).last().locator('[data-part-kind="trend-chart"]'),
    ).toBeVisible();

    const chosen = option(page, "Approval rate trend");

    await expect(chosen).toHaveAttribute("aria-pressed", "true");
    await expect(chosen.locator("svg")).toHaveAttribute("aria-hidden", "true");
    await expect(option(page, "Pipeline")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expectNoAccessibilityViolations({
      attachmentName: "v2-chat-clarifying-question-keyboard-axe-results",
      page,
      testInfo,
    });
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat clarifying question at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat clarifying question has no axe violations or overflow before and after the answer at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const scan = (state: string) =>
          expectNoAccessibilityViolations({
            attachmentName: `v2-chat-clarifying-question-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });

        await openChat(page);
        await askV2Chat(page, "Reject Grace");
        await expect(questionPart(page).getByRole("button")).toHaveCount(
          reasons.length,
        );
        await expectNoHorizontalOverflow(page);
        await scan("unanswered");
        await testInfo.attach(
          `v2-chat-clarifying-question-unanswered-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );

        await option(page, "Wrong background").click();
        await expect(
          assistantMessages(page)
            .last()
            .locator('[data-part-kind="confirmation"]'),
        ).toBeVisible();
        await expect(option(page, "Wrong background")).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        await expectNoHorizontalOverflow(page);
        await scan("answered");
        await testInfo.attach(
          `v2-chat-clarifying-question-answered-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );
      });
    });
  }
}
