import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { waitForLandmark } from "./landmarks";

const sourcing = englishMessages.Product.Role.sourcing;
const threads = sourcing.threads;

/** The Sourcing tab's own region, once it is in the live document. Scope every
 * page-wide text assertion that follows a load through it: the streaming
 * container that can still hold a second copy of the markup is outside this
 * landmark (see `waitForLandmark`). */
export function sourcingWorkspace(page: Page): Promise<Locator> {
  return waitForLandmark(
    page.getByRole("region", {
      exact: true,
      name: sourcing.chat.title,
    }),
  );
}

/** The chat list: the desktop column, or the drawer while it is open. The
 * column is hidden below the `lg` breakpoint and a role query leaves hidden
 * elements out, so exactly one list matches at any width. */
export function chatList(page: Page): Locator {
  return page.getByRole("navigation", { exact: true, name: threads.navLabel });
}

/** A chat's link in the list, by its title as the list shows it. */
export function chatLink(page: Page, title: string): Locator {
  return chatList(page).getByRole("link", { exact: true, name: title });
}

/** A chat's link while it has work in flight, which the list names as such. */
export function runningChatLink(page: Page, title: string): Locator {
  return chatList(page).getByRole("link", {
    exact: true,
    name: threads.running.replace("{title}", title),
  });
}

/** The New persona button of the list. */
export function newPersonaButton(page: Page): Locator {
  return chatList(page).getByRole("button", {
    exact: true,
    name: threads.new,
  });
}

/** A chat's options button, which opens its Rename and Close menu. */
export function chatOptionsButton(page: Page, title: string): Locator {
  return chatList(page).getByRole("button", {
    exact: true,
    name: threads.menuLabel.replace("{title}", title),
  });
}

/** Waits until `title` is the chat the list marks as current. Chats with the
 * same title are told apart by the URL, so a spec that has two of them checks
 * that too. */
export async function expectViewedChat(
  page: Page,
  title: string,
): Promise<void> {
  await expect(chatLink(page, title)).toHaveAttribute("aria-current", "page");
}

/** Opens the open chat `title` from the list and waits until it is current. */
export async function openChat(page: Page, title: string): Promise<void> {
  await chatLink(page, title).click();
  await expectViewedChat(page, title);
}

/** The strip that opens the chat list as a drawer below the `lg` breakpoint. */
export function drawerStrip(page: Page): Locator {
  return page.getByRole("button", { name: /^Open chat list: / });
}

/** The chat's transcript log. */
export function transcript(page: Page): Locator {
  return page.getByRole("log", { name: sourcing.chat.transcriptLabel });
}

/** The composer's textarea. */
export function composer(page: Page): Locator {
  return page.getByLabel(sourcing.chat.inputLabel, { exact: true });
}

/** The Send button of the composer. */
export function sendButton(page: Page): Locator {
  return page.getByRole("button", { exact: true, name: sourcing.chat.send });
}

/** The Stop button that replaces Send while a turn is in flight. */
export function stopButton(page: Page): Locator {
  return page.getByRole("button", { exact: true, name: sourcing.chat.stop });
}

/** Sends `message` through the composer and waits for the request door's own
 * answer, so a reload that follows reads a page that includes the turn. */
export async function sendMessage(
  page: Page,
  roleId: string,
  message: string,
): Promise<void> {
  await composer(page).fill(message);
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith(`/roles/${roleId}/sourcing`),
  );
  await sendButton(page).click();
  expect((await answered).ok()).toBe(true);
}

/** True when the page scrolls sideways. */
export function hasHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
}
