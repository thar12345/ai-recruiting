import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const v2 = englishMessages.V2;
const chat = v2.Chat.screen;
const copy = v2.Chat.parts.jobProgress;
const message = v2.Chat.message;

const prompts = {
  completed: "When was the last refresh?",
  running: "Is sourcing running?",
  failed: "Did Oliver Grant's enrichment work?",
  refresh: "Refresh the talent intelligence data",
} as const;

const refreshTitle = "Talent intelligence refresh";
const cycleTitle = "Sourcing cycle 4 · Founding Engineer";
const enrichmentTitle = "Contact enrichment · Oliver Grant";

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

function card(page: Page): Locator {
  return latestAssistantMessage(page).locator(
    '[data-part-kind="job-progress"]',
  );
}

function statusRegion(page: Page): Locator {
  return card(page).getByRole("status");
}

function step(page: Page, label: string): Locator {
  return card(page)
    .getByRole("list", { name: copy.stepsLabel, exact: true })
    .getByRole("listitem")
    .filter({ hasText: label });
}

function openInLink(page: Page, screen: string): Locator {
  return latestAssistantMessage(page)
    .getByRole("link", { name: screen, exact: true })
    .last();
}

async function expectStatus(page: Page, title: string, status: string) {
  await expect(statusRegion(page)).toContainText(
    copy.status.announcement
      .replace("{title}", title)
      .replace("{status}", status),
  );
}

test.describe("v2 chat job progress on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat shows this morning's refresh as completed, with what was checked and what to ask next", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, prompts.completed);

    const answer = latestAssistantMessage(page);

    await expect(
      card(page).getByRole("heading", {
        level: 3,
        name: refreshTitle,
        exact: true,
      }),
    ).toBeVisible();
    await expectStatus(page, refreshTitle, copy.status.completed);
    await expect(step(page, "Check tracked companies")).toContainText(
      "8 companies",
    );
    await expect(step(page, "Update signals")).toContainText(
      "4 gained, 2 lost",
    );
    await expect(card(page).getByText("Finished at 06:16")).toBeVisible();
    await expect(
      card(page).getByText("next refresh tomorrow at 06:00"),
    ).toBeVisible();
    await expect(
      answer.getByText("Database › Refresh runs", { exact: true }),
    ).toBeVisible();
    await expect(
      answer.getByRole("button", {
        name: "Which tracked companies picked up new signals?",
        exact: true,
      }),
    ).toBeVisible();
    await expect(answer.getByText(message.openIn, { exact: true })).toHaveCount(
      0,
    );
  });

  test("v2 chat shows a running sourcing cycle that finishes on its own and then stops polling", async ({
    page,
  }) => {
    await page.clock.install();
    await openChat(page);
    await askV2Chat(page, prompts.running);

    await expectStatus(page, cycleTitle, copy.status.running);
    await expect(step(page, "Judge profiles")).toHaveAttribute(
      "data-status",
      "inProgress",
    );
    await expect(step(page, "Judge profiles")).toContainText(
      copy.step.inProgress,
    );
    await expect(step(page, "Add to the review queue")).toHaveAttribute(
      "data-status",
      "pending",
    );
    await expect(card(page).getByText("Started 2 minutes ago")).toBeVisible();
    await expect(card(page).getByText("$12.40 spent so far")).toBeVisible();
    await expect(openInLink(page, v2.Shell.nav.sourcing)).toHaveAttribute(
      "href",
      "/v2/sourcing?company=string&role=fe&view=cycles",
    );

    await page.clock.runFor(10_000);
    await expect(step(page, "Add to the review queue")).toHaveAttribute(
      "data-status",
      "inProgress",
    );
    await expect(card(page).getByText("$16.10 spent so far")).toBeVisible();

    await expect(async () => {
      await page.clock.runFor(10_000);
      await expectStatus(page, cycleTitle, copy.status.completed);
    }).toPass();
    await expect(card(page).getByText("Finished just now")).toBeVisible();
    await expect(card(page).getByText("$18.20 spent")).toBeVisible();

    await page.clock.runFor(30_000);
    await expectStatus(page, cycleTitle, copy.status.completed);
    await expect(card(page).getByText("Finished just now")).toBeVisible();
  });

  test("v2 chat shows a refresh asked for in chat running, then finished", async ({
    page,
  }) => {
    await page.clock.install();
    await openChat(page);
    await askV2Chat(page, prompts.refresh);

    await expectStatus(page, refreshTitle, copy.status.running);
    await expect(step(page, "Research news")).toHaveAttribute(
      "data-status",
      "inProgress",
    );
    await page.clock.runFor(10_000);
    await expect(step(page, "Update signals")).toHaveAttribute(
      "data-status",
      "inProgress",
    );
    await expect(async () => {
      await page.clock.runFor(10_000);
      await expectStatus(page, refreshTitle, copy.status.completed);
    }).toPass();
    await expect(card(page).getByText("$31.40 spent")).toBeVisible();
  });

  test("v2 chat shows a failed enrichment with the reason and that nothing was charged", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, prompts.failed);

    await expect(
      card(page).getByRole("heading", {
        level: 3,
        name: enrichmentTitle,
        exact: true,
      }),
    ).toBeVisible();
    await expectStatus(page, enrichmentTitle, copy.status.failed);
    await expect(step(page, "Look up email")).toHaveAttribute(
      "data-status",
      "failed",
    );
    await expect(step(page, "Look up email")).toContainText(copy.step.failed);
    await expect(step(page, "Verify email")).toHaveAttribute(
      "data-status",
      "pending",
    );
    await expect(
      card(page).getByText(
        `The provider timed out. ${copy.footer.nothingCharged}`,
      ),
    ).toBeVisible();
    await expect(openInLink(page, v2.Shell.nav.candidates)).toHaveAttribute(
      "href",
      "/v2/candidates?company=string&role=fe",
    );
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat job progress at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat job progress has no axe violations or horizontal overflow in four states at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const scan = async (state: string) => {
          await expectNoAccessibilityViolations({
            attachmentName: `v2-chat-job-progress-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });
          await expectNoHorizontalOverflow(page);
        };

        await page.clock.install();
        await openChat(page);

        await askV2Chat(page, prompts.completed);
        await expectStatus(page, refreshTitle, copy.status.completed);
        await scan("completed");
        await testInfo.attach(
          `v2-chat-job-progress-completed-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );

        await askV2Chat(page, prompts.failed);
        await expectStatus(page, enrichmentTitle, copy.status.failed);
        await scan("failed");

        await askV2Chat(page, prompts.running);
        await expectStatus(page, cycleTitle, copy.status.running);
        await scan("running");
        await testInfo.attach(
          `v2-chat-job-progress-running-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );

        await page.clock.runFor(10_000);
        await expect(async () => {
          await page.clock.runFor(10_000);
          await expectStatus(page, cycleTitle, copy.status.completed);
        }).toPass();
        await scan("live-completed");
      });
    });
  }
}
