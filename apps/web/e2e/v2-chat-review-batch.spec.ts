import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const v2 = englishMessages.V2;
const chat = v2.Chat.screen;
const copy = v2.Chat.parts.reviewBatch;
const card = v2.Chat.parts.confirmation;
const waitingPrompt = "Who's waiting for review?";
const emptyPrompt = "Who's waiting for review on Product Engineer?";
const roleLabel = "Founding Engineer · String";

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

function batchPart(page: Page): Locator {
  return latestAssistantMessage(page).locator(
    '[data-part-kind="review-batch"]',
  );
}

function checkbox(batch: Locator, name: string): Locator {
  return batch.getByRole("checkbox", { name, exact: true });
}

/** Clicks the candidate's name, which is the label that spans the row. */
async function pick(batch: Locator, name: string) {
  await batch.getByText(name, { exact: true }).click();
}

function approve(batch: Locator): Locator {
  return batch.getByRole("button", {
    name: copy.approveSelected,
    exact: true,
  });
}

function reject(batch: Locator): Locator {
  return batch.getByRole("button", { name: copy.rejectSelected, exact: true });
}

test.describe("v2 chat review batch on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat shows who is waiting for review, strongest first, with nothing selected", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, waitingPrompt);

    const answer = latestAssistantMessage(page);
    const batch = batchPart(page);

    await expect(batch.getByRole("heading", { level: 3 })).toHaveText(
      roleLabel,
    );
    await expect(batch.getByText("4 waiting", { exact: true })).toBeVisible();
    await expect(
      batch
        .getByRole("list", { name: copy.label, exact: true })
        .getByRole("checkbox"),
    ).toHaveCount(4);
    for (const name of [
      "Tom Okafor",
      "Aiko Tanaka",
      "Rahul Mehta",
      "Grace Liu",
    ]) {
      await expect(checkbox(batch, name)).not.toBeChecked();
    }
    await expect(
      batch.getByText("3 of 3 must-haves met", { exact: true }),
    ).toHaveCount(2);
    await expect(
      batch.getByText("2 of 3 must-haves met", { exact: true }),
    ).toHaveCount(2);
    await expect(batch.getByText(copy.hint, { exact: true })).toBeVisible();
    await expect(approve(batch)).toHaveAttribute("aria-disabled", "true");
    await expect(reject(batch)).toHaveAttribute("aria-disabled", "true");
    await expect(
      answer.getByRole("link", { name: v2.Shell.nav.sourcing, exact: true }),
    ).toHaveAttribute("href", /\/v2\/sourcing/u);
  });

  test("v2 chat selects with the keyboard and counts the selection", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, waitingPrompt);
    const batch = batchPart(page);

    await checkbox(batch, "Tom Okafor").press("Space");
    await checkbox(batch, "Aiko Tanaka").press("Space");

    await expect(checkbox(batch, "Tom Okafor")).toBeChecked();
    await expect(checkbox(batch, "Aiko Tanaka")).toBeChecked();
    await expect(batch.getByText("2 selected", { exact: true })).toBeVisible();
    await expect(approve(batch)).not.toHaveAttribute("aria-disabled", "true");

    await checkbox(batch, "Tom Okafor").press("Space");
    await checkbox(batch, "Aiko Tanaka").press("Space");

    await expect(batch.getByText(copy.hint, { exact: true })).toBeVisible();
    await expect(approve(batch)).toHaveAttribute("aria-disabled", "true");
  });

  test("v2 chat opens one confirmation for the selection and confirms it once", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, waitingPrompt);
    const batch = batchPart(page);

    await pick(batch, "Tom Okafor");
    await pick(batch, "Aiko Tanaka");
    await approve(batch).dblclick();

    const confirmation = page.locator('[data-part-kind="confirmation"]');

    await expect(confirmation).toHaveCount(1);
    await expect(confirmation.getByRole("heading", { level: 3 })).toHaveText(
      "Approve 2 candidates for Founding Engineer · String",
    );
    await expect(confirmation).toContainText("Tom Okafor, Product Engineer");
    await expect(confirmation).toContainText("Aiko Tanaka, Full-stack");

    await confirmation
      .getByRole("button", { name: card.confirm, exact: true })
      .dblclick();

    const note = latestAssistantMessage(page)
      .getByRole("status")
      .filter({ hasText: "Approved Tom Okafor and Aiko Tanaka." });

    await expect(note).toBeVisible();
    await expect(note).toContainText(card.done);
    await expect(confirmation).toHaveCount(1);
  });

  test("v2 chat proposes rejecting one candidate", async ({ page }) => {
    await openChat(page);
    await askV2Chat(page, waitingPrompt);
    const batch = batchPart(page);

    await pick(batch, "Grace Liu");
    await reject(batch).click();

    const confirmation = page.locator('[data-part-kind="confirmation"]');

    await expect(confirmation.getByRole("heading", { level: 3 })).toHaveText(
      "Reject 1 candidate for Founding Engineer · String",
    );
    await expect(confirmation).toContainText("Grace Liu, Senior Engineer");
  });

  test("v2 chat says so when nobody is waiting on Product Engineer", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, emptyPrompt);
    const batch = batchPart(page);

    await expect(batch.getByRole("heading", { level: 3 })).toHaveText(
      "Product Engineer · String",
    );
    await expect(batch.getByText(copy.empty, { exact: true })).toBeVisible();
    await expect(batch.getByText("0 waiting", { exact: true })).toBeVisible();
    await expect(batch.getByRole("checkbox")).toHaveCount(0);
    await expect(batch.getByRole("button")).toHaveCount(0);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat review batch at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat review batch fits and has no axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const scan = (state: string) =>
          expectNoAccessibilityViolations({
            attachmentName: `v2-chat-review-batch-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });

        await openChat(page);
        await askV2Chat(page, waitingPrompt);
        const batch = batchPart(page);

        await expect(batch).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await scan("none-selected");
        await testInfo.attach(
          `v2-chat-review-batch-none-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );

        await pick(batch, "Tom Okafor");
        await pick(batch, "Aiko Tanaka");
        await expect(
          batch.getByText("2 selected", { exact: true }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await scan("two-selected");
        await testInfo.attach(
          `v2-chat-review-batch-two-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );
      });
    });
  }
}
