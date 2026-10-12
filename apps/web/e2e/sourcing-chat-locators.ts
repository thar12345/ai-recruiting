import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";

const threads = englishMessages.Product.Role.sourcing.threads;

/** The trigger's accessible name for a chat (PRO-366). The viewed chat's
 * title, or its title with the work in flight added, fills `chat`. */
export function chatSelectorLabel(chat: string): string {
  return threads.selectorLabel.replace("{chat}", chat);
}

/** The Sourcing tab's chat selector: the chat menu trigger, the options
 * button and New chat. */
export function chatSelector(page: Page): Locator {
  return page.locator('[data-slot="sourcing-chat-selector"]');
}

/** The button that opens the chat menu, whichever chat is viewed. */
export function chatMenuTrigger(page: Page): Locator {
  return chatSelector(page).getByRole("button", { name: /^Chat: /u });
}

/** Waits until `chat` is the chat on the trigger. Chats with the same title
 * are told apart by the URL, so a spec that has two of them checks that too. */
export async function expectViewedChat(
  page: Page,
  chat: string,
): Promise<void> {
  await expect(
    chatSelector(page).getByRole("button", {
      name: chatSelectorLabel(chat),
      exact: true,
    }),
  ).toBeVisible();
}

/** An item of the open chat menu, by the chat's accessible name. */
export function chatMenuItem(page: Page, name: string): Locator {
  return page.getByRole("menuitem", { name, exact: true });
}

export async function openChatMenu(page: Page): Promise<void> {
  await chatMenuTrigger(page).click();
  await expect(page.getByRole("menu")).toBeVisible();
}

export async function closeChatMenu(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** Opens the chat menu and chooses the open chat `title`. */
export async function openChat(page: Page, title: string): Promise<void> {
  await openChatMenu(page);
  await chatMenuItem(page, title).click();
}

/** Opens the chat menu, asserts that only `title` is marked as the current
 * page, and closes it again. */
export async function expectMenuMarksViewed(
  page: Page,
  title: string,
): Promise<void> {
  await openChatMenu(page);
  await expect(
    page.locator('[role="menuitem"][aria-current="page"]'),
  ).toHaveCount(1);
  await expect(chatMenuItem(page, title)).toHaveAttribute(
    "aria-current",
    "page",
  );
  await closeChatMenu(page);
}
