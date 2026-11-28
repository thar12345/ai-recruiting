import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const v2 = englishMessages.V2;
const chat = v2.Chat.screen;
const copy = v2.Chat.parts.outreachSequence;
const card = v2.Chat.parts.confirmation;
const approvedPrompt = "Show the String outreach sequence";
const awaitingPrompt = "Show the Northwind outreach sequence";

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

function sequencePart(page: Page): Locator {
  return latestAssistantMessage(page).locator(
    '[data-part-kind="outreach-sequence"]',
  );
}

function stepButton(sequence: Locator, step: number): Locator {
  return sequence.getByRole("button", {
    name: copy.step.replace("{step, number}", String(step)),
    exact: true,
  });
}

test.describe("v2 chat outreach sequence on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat shows the approved String sequence on step 1 with an Open in link", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, approvedPrompt);

    const answer = latestAssistantMessage(page);
    const sequence = sequencePart(page);

    await expect(sequence.getByRole("heading", { level: 3 })).toHaveText(
      "Founding Engineer · String · Version 2",
    );
    await expect(
      sequence.getByText(copy.status.approved, { exact: true }),
    ).toBeVisible();
    await expect(stepButton(sequence, 1)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      sequence.getByText(copy.sentFirst, { exact: true }),
    ).toBeVisible();
    await expect(
      sequence.getByText("Founding engineer at String", { exact: true }),
    ).toBeVisible();
    await expect(
      sequence.getByText("Hi {first_name},", { exact: true }),
    ).toBeVisible();
    await expect(
      answer
        .getByRole("link", { name: v2.Shell.nav.outreach, exact: true })
        .last(),
    ).toHaveAttribute(
      "href",
      /\/v2\/outreach\?(?=.*company=string)(?=.*role=fe)/u,
    );
  });

  test("v2 chat moves to step 2 and says how long it waits", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, approvedPrompt);
    const sequence = sequencePart(page);

    await stepButton(sequence, 2).click();

    await expect(stepButton(sequence, 2)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(stepButton(sequence, 1)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(
      sequence.getByText("Sent 4 days after step 1 if there's no reply", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      sequence.getByText("Re: Founding engineer at String", { exact: true }),
    ).toBeVisible();
  });

  test("v2 chat picks a step with the keyboard", async ({ page }) => {
    await openChat(page);
    await askV2Chat(page, approvedPrompt);
    const sequence = sequencePart(page);

    await stepButton(sequence, 3).focus();
    await page.keyboard.press("Space");

    await expect(stepButton(sequence, 3)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(stepButton(sequence, 3)).toBeFocused();
    await expect(
      sequence.getByText("Sent 6 days after step 2 if there's no reply", {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("v2 chat shows the Northwind sequence awaiting approval, then approved once confirmed", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, awaitingPrompt);

    const answer = latestAssistantMessage(page);
    const sequence = sequencePart(page);
    const confirmation = answer.locator('[data-part-kind="confirmation"]');

    await expect(sequence.getByRole("heading", { level: 3 })).toHaveText(
      "Senior Account Executive · Northwind · Version 1",
    );
    await expect(
      sequence.getByText(copy.status.awaitingApproval, { exact: true }),
    ).toBeVisible();
    await expect(confirmation).toHaveCount(1);

    await confirmation
      .getByRole("button", { name: card.confirm, exact: true })
      .dblclick();

    await expect(
      answer.getByRole("status").filter({
        hasText: "Approved. Version 1 is frozen and sending has started.",
      }),
    ).toBeVisible();
    await expect(
      sequence.getByText(copy.status.approved, { exact: true }),
    ).toBeVisible();
    await expect(
      sequence.getByText(copy.status.awaitingApproval, { exact: true }),
    ).toHaveCount(0);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat outreach sequence at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat outreach sequence fits and has no axe violations at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const scan = (state: string) =>
          expectNoAccessibilityViolations({
            attachmentName: `v2-chat-outreach-sequence-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });

        await openChat(page);
        await askV2Chat(page, approvedPrompt);
        const sequence = sequencePart(page);

        await stepButton(sequence, 2).click();
        await expect(
          sequence.getByText("Re: Founding engineer at String", {
            exact: true,
          }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await scan("approved-step-2");
        await testInfo.attach(
          `v2-chat-outreach-sequence-approved-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );

        await askV2Chat(page, awaitingPrompt);
        await expect(
          sequencePart(page).getByText(copy.status.awaitingApproval, {
            exact: true,
          }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await scan("awaiting");
        await testInfo.attach(
          `v2-chat-outreach-sequence-awaiting-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );
      });
    });
  }
}
