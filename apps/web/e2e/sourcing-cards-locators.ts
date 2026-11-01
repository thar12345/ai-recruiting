import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { composer, sourcingWorkspace } from "./sourcing-chat-locators";

const sourcing = englishMessages.Product.Role.sourcing;
const cards = sourcing.components.cards;
const status = sourcing.results.candidateStatus;

/** The heading of a run's cards as an ICU plural reads it for `count` matches. */
export function matchesHeading(count: number): string {
  return count === 1
    ? "1 person matches. Approve the ones you want to reach out to."
    : `${String(count)} people match. Approve the ones you want to reach out to.`;
}

/** The cards' own region, named by its heading. */
export function cardsRegion(page: Page, heading: string): Locator {
  return page.getByRole("region", { exact: true, name: heading });
}

/** One candidate's card. */
export function candidateCard(page: Page, name: string): Locator {
  return page.getByRole("article", { exact: true, name });
}

/** The list of the matches' cards. */
export function matchesList(page: Page): Locator {
  return page.getByRole("list", { exact: true, name: cards.matchesLabel });
}

/** The list of the near misses' cards, once the group is open. */
export function nearMissesList(page: Page): Locator {
  return page.getByRole("list", { exact: true, name: cards.nearMissesLabel });
}

/** The disclosure that opens the near-miss group. */
export function nearMissToggle(page: Page, count: number): Locator {
  return page.getByRole("button", {
    exact: true,
    name: cards.nearMisses.replace("{count, number}", String(count)),
  });
}

/** The decision words a card reads once approved with `reason`. */
export function approvedText(reason: string): string {
  return status.approvedWithReason.replace("{reason}", reason);
}

/** The decision words a card reads once rejected with `reason`. */
export function rejectedText(reason: string): string {
  return status.rejected.replace("{reason}", reason);
}

/** Opens the Sourcing tab and waits for the chat. */
export async function openSourcingChat(
  page: Page,
  roleId: string,
  query = "",
): Promise<Locator> {
  await page.goto(`/roles/${roleId}/sourcing${query}`);
  return sourcingWorkspace(page);
}

/** Waits for the composer to take its state. */
export async function expectComposerClosed(page: Page): Promise<void> {
  await expect(composer(page)).toBeDisabled();
}

export { cards as cardsCopy };
