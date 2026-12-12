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
const chat = v2.Chat.screen;
const card = v2.Chat.parts.confirmation;
const suggestions = Object.values(chat.empty.suggestions);

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));

  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

async function openChat(page: Page, query = "") {
  const response = await page.goto(`/v2/chat${query}`);

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 2, name: v2ChatGreeting }),
  ).toBeVisible();
}

function composer(page: Page) {
  return page.getByRole("textbox", { name: chat.composer.label, exact: true });
}

function send(page: Page) {
  return page.getByRole("button", { name: chat.composer.send, exact: true });
}

function companyPicker(page: Page) {
  return page.getByRole("button", { name: /^Company /u });
}

function rolePicker(page: Page) {
  return page.getByRole("button", { name: /^Role /u });
}

function historyTrigger(page: Page) {
  return page.getByRole("button", { name: chat.history.trigger, exact: true });
}

function resultNote(page: Page, text: string | RegExp) {
  return latestAssistantMessage(page)
    .getByRole("status")
    .filter({ hasText: text });
}

test.describe("v2 chat on desktop", () => {
  test.use({ viewport: { height: 900, width: 1_440 } });

  test("v2 chat opens on the question and six suggestions with Chat current in the nav", async ({
    page,
  }) => {
    await openChat(page);

    await expect(page).toHaveTitle(chat.documentTitle);
    await expect(
      page.getByRole("heading", { level: 1, name: chat.title, exact: true }),
    ).toBeAttached();
    await expect(
      page
        .getByRole("navigation", { name: v2.Shell.navLabel })
        .getByRole("link", { name: v2.Shell.nav.chat, exact: true }),
    ).toHaveAttribute("aria-current", "page");

    const group = page.getByRole("group", {
      name: chat.empty.suggestionsLabel,
    });

    await expect(group.getByRole("button")).toHaveText(suggestions);
    await expect(companyPicker(page)).toHaveText(/String/u);
    await expect(rolePicker(page)).toHaveText(/Founding Engineer/u);
  });

  test("v2 chat answers a suggestion with Working first, then Checked and Open in links", async ({
    page,
  }) => {
    await openChat(page);

    await page
      .getByRole("button", { name: chat.empty.suggestions.review, exact: true })
      .click();

    const log = page.getByRole("log", { name: chat.log.label });

    await composer(page).fill("And then?");
    await expect(
      log
        .getByRole("article", { name: chat.log.you, exact: true })
        .getByText(chat.empty.suggestions.review),
    ).toBeVisible();
    await expect(
      log.getByText(chat.log.working, { exact: true }),
    ).toBeVisible();
    await expect(send(page)).toHaveAttribute("aria-disabled", "true");
    await expect(composer(page)).toBeFocused();

    const answer = latestAssistantMessage(page);

    await expect(answer.getByText(v2.Chat.message.checked)).toBeVisible();
    await expect(answer.getByText(v2.Chat.message.openIn)).toBeVisible();
    await expect(log.getByText(chat.log.working, { exact: true })).toHaveCount(
      0,
    );
    await expect(send(page)).not.toHaveAttribute("aria-disabled");

    await answer
      .getByRole("link", { name: "Sourcing", exact: true })
      .last()
      .click();
    await expect(page).toHaveURL(
      /\/v2\/sourcing\?company=string&role=fe&view=queue$/u,
    );
  });

  test("v2 chat sends a follow-up chip as the next question", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Who's waiting for review?");

    await latestAssistantMessage(page)
      .getByRole("button", { name: "Approve the strong candidates" })
      .click();

    await expect(
      page.getByRole("article", { name: chat.log.assistant, exact: true }),
    ).toHaveCount(2);
    await expect(
      latestAssistantMessage(page).getByRole("button", { name: card.confirm }),
    ).toBeVisible();
    await expect(composer(page)).toBeFocused();
  });

  test("v2 chat confirms once on a double click and announces the result", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Approve the strong candidates");

    const answer = latestAssistantMessage(page);

    await answer.getByRole("button", { name: card.confirm }).dblclick();

    const note = resultNote(page, "Approved 2 candidates.");

    await expect(note).toHaveCount(1);
    await expect(note).toContainText(card.done);
    await expect(note).toBeFocused();
    await expect(
      answer.getByRole("link", {
        name: v2.Chat.message.openInScreen.replace(
          "{screen}",
          v2.Shell.nav.candidates,
        ),
      }),
    ).toHaveAttribute("href", "/v2/candidates?company=string&role=fe");
    await expect(
      answer.getByRole("button", { name: card.confirm }),
    ).toHaveCount(0);
  });

  test("v2 chat cancels a confirmation and changes nothing", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Pause sourcing for this role");

    await latestAssistantMessage(page)
      .getByRole("button", { name: card.cancel })
      .click();

    const note = resultNote(page, card.cancelled);

    await expect(note).toBeVisible();
    await expect(note).toBeFocused();
  });

  test("v2 chat fails the stale proposal and succeeds on Try again", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Approve Rahul Mehta");

    const answer = latestAssistantMessage(page);

    await answer.getByRole("button", { name: card.confirm }).click();
    await expect(resultNote(page, card.failed)).toBeFocused();
    await expect(resultNote(page, "review state changed")).toBeVisible();

    await answer.getByRole("button", { name: card.tryAgain }).click();
    await expect(resultNote(page, "Approved Rahul Mehta.")).toBeFocused();
  });

  test("v2 chat creates a draft role with a toast and moves the pickers to Harbor", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "Create a role called Founding Designer at Harbor");

    await expect(companyPicker(page)).toHaveText(/Harbor/u);
    await expect(rolePicker(page)).toBeDisabled();

    await latestAssistantMessage(page)
      .getByRole("button", { name: card.confirm })
      .click();

    await expect(
      page.getByRole("status").filter({ hasText: "Draft role created" }),
    ).toBeVisible();
    await expect(
      latestAssistantMessage(page).getByRole("link", {
        name: "Open in Clients",
      }),
    ).toHaveAttribute("href", "/v2/clients?company=harbor&view=draft");
  });

  test("v2 chat answers a question it does not know with things to try", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "hello");

    const answer = latestAssistantMessage(page);

    await expect(answer.getByText("Things to try")).toBeVisible();
    await answer.getByRole("button", { name: "Ask this" }).first().click();

    await expect(
      page.getByRole("article", { name: chat.log.assistant, exact: true }),
    ).toHaveCount(2);
    await expect(
      latestAssistantMessage(page).getByText(v2.Chat.message.checked),
    ).toBeVisible();
  });

  test("v2 chat sends with Enter and keeps Shift+Enter for a new line", async ({
    page,
  }) => {
    await openChat(page);

    await composer(page).fill("first line");
    await composer(page).press("Shift+Enter");
    await composer(page).pressSequentially("second line");
    await expect(composer(page)).toHaveValue("first line\nsecond line");

    await composer(page).press("Enter");
    await expect(
      page
        .getByRole("article", { name: chat.log.you, exact: true })
        .getByText(/first line/u),
    ).toBeVisible();
    await expect(composer(page)).toHaveValue("");
  });

  test("v2 chat picks a company and role with the keyboard and closes a row with Escape", async ({
    page,
  }) => {
    await openChat(page);

    await companyPicker(page).focus();
    await page.keyboard.press("Enter");
    await expect(companyPicker(page)).toHaveAttribute("aria-expanded", "true");

    await rolePicker(page).click();
    await expect(companyPicker(page)).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Escape");
    await expect(rolePicker(page)).toHaveAttribute("aria-expanded", "false");
    await expect(rolePicker(page)).toBeFocused();

    await companyPicker(page).click();
    await page
      .getByRole("group", { name: chat.composer.companyOptions })
      .getByRole("button", { name: "Northwind", exact: true })
      .click();
    await expect(companyPicker(page)).toHaveText(/Northwind/u);
    await expect(rolePicker(page)).toHaveText(/Senior Account Executive/u);
    await expect(companyPicker(page)).toBeFocused();
  });

  test("v2 chat builds links from the focus the answer landed under", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "What needs my attention today?");
    const answer = latestAssistantMessage(page);

    await companyPicker(page).click();
    await page
      .getByRole("group", { name: chat.composer.companyOptions })
      .getByRole("button", { name: "Lumen", exact: true })
      .click();

    await expect(
      answer.getByRole("link", { name: "Home", exact: true }).last(),
    ).toHaveAttribute("href", "/v2?company=string&role=fe");
  });

  test("v2 chat searches the history, opens a chat with its focus and starts a New chat on the same focus", async ({
    page,
  }) => {
    await openChat(page);
    await historyTrigger(page).click();

    const popup = page.getByRole("dialog");

    await expect(popup.getByText(chat.history.heading)).toBeVisible();
    await expect(popup.getByRole("listitem")).toHaveCount(3);

    await popup.getByRole("button", { name: chat.history.search }).click();
    const search = popup.getByRole("searchbox", {
      name: chat.history.searchLabel,
    });

    await search.fill("north");
    await expect(popup.getByRole("listitem")).toHaveCount(1);
    await search.fill("zzz");
    await expect(popup.getByText(chat.history.noMatch)).toBeVisible();

    await popup.getByRole("button", { name: chat.history.clear }).click();
    await expect(
      popup.getByRole("button", { name: chat.history.search }),
    ).toBeFocused();

    await popup
      .getByRole("button", { name: /Northwind outreach template/u })
      .click();
    await expect(popup).toBeHidden();
    await expect(companyPicker(page)).toHaveText(/Northwind/u);
    await expect(rolePicker(page)).toHaveText(/Senior Account Executive/u);
    await expect(composer(page)).toBeFocused();
    await expect(
      latestAssistantMessage(page).getByRole("button", { name: card.confirm }),
    ).toBeVisible();

    await page.getByRole("button", { name: chat.newChat, exact: true }).click();
    await expect(
      page.getByRole("heading", { level: 2, name: v2ChatGreeting }),
    ).toBeVisible();
    await expect(companyPicker(page)).toHaveText(/Northwind/u);
    await expect(composer(page)).toBeFocused();
  });

  test("v2 chat keeps this session's chat in the history until a reload", async ({
    page,
  }) => {
    await openChat(page);
    await askV2Chat(page, "How is this role doing?");

    await historyTrigger(page).click();
    const popup = page.getByRole("dialog");

    await expect(popup.getByRole("listitem")).toHaveCount(4);
    await expect(
      popup.getByRole("button", { name: /How is this role doing/u }),
    ).toHaveAttribute("aria-current", "true");
    await expect(popup.getByText(chat.history.justNow)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(popup).toBeHidden();
    await expect(historyTrigger(page)).toBeFocused();

    await openChat(page);
    await historyTrigger(page).click();
    await expect(page.getByRole("dialog").getByRole("listitem")).toHaveCount(3);
  });

  test("v2 chat opens on a focus from the address", async ({ page }) => {
    await openChat(page, "?company=lumen");

    await expect(companyPicker(page)).toHaveText(/Lumen/u);
    await expect(rolePicker(page)).toHaveText(/Head of Design/u);
  });
});

test.describe("v2 chat on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("v2 chat fits a phone without sideways scroll in each state", async ({
    page,
  }) => {
    await openChat(page);
    await expectNoHorizontalOverflow(page);

    await companyPicker(page).click();
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press("Escape");

    await historyTrigger(page).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press("Escape");

    await askV2Chat(page, "Approve the strong candidates");
    await expectNoHorizontalOverflow(page);

    await askV2Chat(page, "Who's waiting for review?");
    await expectNoHorizontalOverflow(page);
  });
});

for (const viewport of [
  { height: 900, label: "1440px", width: 1_440 },
  { height: 844, label: "390px", width: 390 },
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`v2 chat at ${viewport.label} in ${scheme}`, () => {
      test.use({ colorScheme: scheme, viewport });

      test(`v2 chat has no axe violations in four states at ${viewport.label} in ${scheme}`, async ({
        page,
      }, testInfo) => {
        const scan = (state: string) =>
          expectNoAccessibilityViolations({
            attachmentName: `v2-chat-${state}-${viewport.label}-${scheme}-axe-results`,
            page,
            testInfo,
          });

        await openChat(page);
        await scan("empty");
        await testInfo.attach(`v2-chat-empty-${viewport.label}-${scheme}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });

        await askV2Chat(page, "Approve the strong candidates");
        await scan("pending");

        await historyTrigger(page).click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await scan("history");
        await page.keyboard.press("Escape");

        await latestAssistantMessage(page)
          .getByRole("button", { name: card.confirm })
          .click();
        await expect(resultNote(page, card.done)).toBeVisible();
        await scan("done");
      });
    });
  }
}
