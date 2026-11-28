import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { expectNoAccessibilityViolations } from "./accessibility";
import { test } from "./authenticated-test";
import { askV2Chat, latestAssistantMessage } from "./v2-chat-helpers";

const v2 = englishMessages.V2;
const chat = v2.Chat.screen;
const copy = v2.Chat.parts.replyDraft;
const priyaPrompt = "Reply to the held message";
const danielPrompt = "Reply to the next held message";
const priyaSent =
  "Sent to Priya. It's under Triage › Answered by AI, marked as sent by you.";
const danielFailed = "The reply wasn't sent. Nothing was changed.";
const danielSent =
  "Sent to Daniel. It's under Triage › Answered by AI, marked as sent by you.";
const draftStart = /Thanks for the quick reply\. Good questions\./u;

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

function draftCard(page: Page): Locator {
  return latestAssistantMessage(page).locator('[data-part-kind="reply-draft"]');
}

function resultNote(card: Locator, text: string): Locator {
  return card.getByRole("status").filter({ hasText: text });
}

function button(card: Locator, name: string): Locator {
  return card.getByRole("button", { name, exact: true });
}

function editor(card: Locator): Locator {
  return card.getByRole("textbox", {
    name: copy.editLabel.replace("{name}", "Priya Raman"),
    exact: true,
  });
}

test.describe("v2 chat reply draft on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat shows the held thread with the draft, Send and Edit, and links to Triage", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, priyaPrompt);

    const answer = latestAssistantMessage(page);
    const card = draftCard(page);

    await expect(
      answer.locator('[data-part-kind="email-thread"]'),
    ).toBeVisible();
    await expect(card.getByText(copy.label, { exact: true })).toBeVisible();
    await expect(
      card.getByRole("heading", {
        level: 3,
        name: "To Priya Raman · Re: Founding Engineer at String",
        exact: true,
      }),
    ).toBeVisible();
    await expect(card).toContainText(draftStart);
    await expect(button(card, copy.send)).toBeVisible();
    await expect(button(card, copy.edit)).toBeVisible();
    await expect(
      answer
        .getByRole("link", {
          name: v2.Chat.message.openInScreen.replace(
            "{screen}",
            v2.Shell.nav.triage,
          ),
        })
        .last(),
    ).toHaveAttribute("href", "/v2/triage?company=string&role=fe&view=held");
  });

  test("v2 chat sends the draft once on a double click and moves focus to the result", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, priyaPrompt);

    const card = draftCard(page);

    await button(card, copy.send).dblclick();

    const note = resultNote(card, priyaSent);

    await expect(note).toHaveCount(1);
    await expect(note).toBeFocused();
    await expect(card).toContainText(draftStart);
    await expect(card.getByRole("button")).toHaveCount(0);
  });

  test("v2 chat keeps a second ask of the same reply independent of the first", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, priyaPrompt);
    await button(draftCard(page), copy.send).click();
    await expect(resultNote(draftCard(page), priyaSent)).toBeVisible();

    await askV2Chat(page, priyaPrompt);

    const second = draftCard(page);

    await expect(button(second, copy.send)).toBeVisible();
    await expect(resultNote(second, priyaSent)).toHaveCount(0);
  });

  test("v2 chat edits the reply, shows what was sent and the result", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, priyaPrompt);

    const card = draftCard(page);

    await button(card, copy.edit).click();
    await expect(editor(card)).toBeFocused();
    await editor(card).fill("Hi Priya, a short call on Thursday?");
    await button(card, copy.saveAndSend).click();

    await expect(resultNote(card, priyaSent)).toBeFocused();
    await expect(card).toContainText("Hi Priya, a short call on Thursday?");
    await expect(card).not.toContainText(draftStart);
    await expect(card.getByRole("textbox")).toHaveCount(0);
  });

  test("v2 chat restores the draft when editing is cancelled and refuses an empty reply", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, priyaPrompt);

    const card = draftCard(page);

    await button(card, copy.edit).click();
    await editor(card).fill("   ");
    await button(card, copy.saveAndSend).click();
    await expect(card.getByText(copy.empty, { exact: true })).toBeVisible();
    await expect(editor(card)).toBeFocused();
    await expect(editor(card)).toHaveAttribute("aria-invalid", "true");

    await editor(card).fill("Something else entirely");
    await button(card, copy.cancel).click();

    await expect(card.getByRole("textbox")).toHaveCount(0);
    await expect(card).toContainText(draftStart);
    await expect(card).not.toContainText("Something else entirely");
    await expect(button(card, copy.edit)).toBeFocused();
    await expect(card.getByRole("status")).toHaveCount(0);
  });

  test("v2 chat fails Daniel's first send, then sends on Try again", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, danielPrompt);

    const card = draftCard(page);

    await expect(card).toContainText("To Daniel Reyes");
    await button(card, copy.send).click();

    const failed = resultNote(card, danielFailed);

    await expect(failed).toBeFocused();
    await expect(button(card, copy.edit)).toBeVisible();

    await button(card, copy.tryAgain).click();

    await expect(resultNote(card, danielSent)).toBeFocused();
    await expect(card.getByRole("button")).toHaveCount(0);
  });
});

test.describe("v2 chat reply draft on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 chat fits a phone without sideways scroll while reviewing, editing and sent", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, priyaPrompt);
    await expectNoHorizontalOverflow(page);

    const card = draftCard(page);

    await button(card, copy.edit).click();
    await expectNoHorizontalOverflow(page);
    await button(card, copy.saveAndSend).click();
    await expect(resultNote(card, priyaSent)).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat reply draft at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat reply draft has no axe violations while reviewing, editing and sent at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const scan = (state: string) =>
          expectNoAccessibilityViolations({
            attachmentName: `v2-chat-reply-draft-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });

        await openChat(page);
        await askV2Chat(page, priyaPrompt);

        const card = draftCard(page);

        await scan("reviewing");
        await testInfo.attach(
          `v2-chat-reply-draft-reviewing-${viewport.label}-${scheme}`,
          {
            body: await page.screenshot({ fullPage: true }),
            contentType: "image/png",
          },
        );

        await button(card, copy.edit).click();
        await expect(editor(card)).toBeFocused();
        await scan("editing");

        await button(card, copy.saveAndSend).click();
        await expect(resultNote(card, priyaSent)).toBeVisible();
        await scan("sent");
      });
    });
  }
}
