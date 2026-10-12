import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";

const steps = englishMessages.Product.Role.sourcing.steps;

function stepLink(page: Page, label: string): Locator {
  return page
    .getByRole("navigation", { name: steps.navLabel })
    .getByRole("link", { name: new RegExp(label, "u") });
}

/** Opens a step of the Sourcing tab (PRO-358) and waits until it is the
 * current page. Idempotent: a step that is already open is not clicked, so a
 * test can call it after any load without knowing which step the server chose.
 * The Review label carries a count when there is something to review, so the
 * link is matched by its label alone. */
async function openStep(page: Page, label: string, url: RegExp): Promise<void> {
  const link = stepLink(page, label);
  if ((await link.getAttribute("aria-current")) !== "page") await link.click();
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(url);
}

/** Results render only on the Review step. A `?run=` also opens Review, so
 * the URL names either. */
export function openReviewStep(page: Page): Promise<void> {
  return openStep(page, steps.review, /[?&](?:step=review|run=)/u);
}

/** Chat, checklist and the search controls render only on the Set up step. */
export function openSetupStep(page: Page): Promise<void> {
  return openStep(page, steps.setup, /[?&]step=setup/u);
}

/** The Sourcing tab's whole-run counts line once review lives on the results
 * table (PRO-329). */
export function reviewCountsLine(
  undecided: number,
  approved: number,
  rejected: number,
): string {
  return `${undecided} undecided · ${approved} approved · ${rejected} rejected`;
}

/** One candidate's row in the results table. At phone width the rows stack but
 * keep their role, so the same locator reaches the same controls. A name
 * followed by a digit is another candidate ("Candidate 1" is not "Candidate
 * 10"). */
export function candidateRow(page: Page, name: string): Locator {
  return page.getByRole("row", { name: new RegExp(`${name}(?!\\d)`, "u") });
}
