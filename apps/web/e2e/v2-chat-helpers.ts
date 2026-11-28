import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";

const screen = englishMessages.V2.Chat.screen;

/** The new-chat heading for the sample account, whose name is "Your Name". */
export const v2ChatGreeting = screen.empty.heading.replace(
  "{name}",
  "Your Name",
);

/** The newest answer in the open chat: the last `<article>` named Provena. */
export function latestAssistantMessage(page: Page): Locator {
  return page
    .getByRole("article", { name: screen.log.assistant, exact: true })
    .last();
}

/**
 * Types a question in the composer, sends it, and waits for the answer to
 * land: one more answer in the log and no "Working" row.
 */
export async function askV2Chat(page: Page, prompt: string): Promise<void> {
  const answers = page.getByRole("article", {
    name: screen.log.assistant,
    exact: true,
  });
  const before = await answers.count();

  await page
    .getByRole("textbox", { name: screen.composer.label, exact: true })
    .fill(prompt);
  await page
    .getByRole("button", { name: screen.composer.send, exact: true })
    .click();

  await expect(answers).toHaveCount(before + 1);
  await expect(
    page.getByRole("log").getByText(screen.log.working, { exact: true }),
  ).toHaveCount(0);
}
