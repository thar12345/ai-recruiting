import { expect, type Locator, type Page } from "@playwright/test";

import englishMessages from "../messages/en.json";
import { waitForLandmark } from "./landmarks";

const sourcing = englishMessages.Product.Role.sourcing;
const steps = sourcing.steps;

/** The Sourcing tab's own region, once it is in the live document. Scope every
 * page-wide text assertion that follows a load or a step switch through it:
 * the streaming container that can still hold a second copy of the markup is
 * outside this landmark (see `waitForLandmark`). */
export function sourcingWorkspace(page: Page): Promise<Locator> {
  return waitForLandmark(
    page.getByRole("region", { exact: true, name: sourcing.chat.title }),
  );
}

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

/** Opens the Edit popover of the checklist requirement `label` (PRO-368) and
 * returns the dialog. The popover is portalled out of the row, so its fields
 * are reached through the returned locator, not through the row. */
export async function openAllowanceEditor(
  page: Page,
  label: string,
): Promise<Locator> {
  await page.getByRole("button", { name: `Edit allowance: ${label}` }).click();
  const dialog = page.getByRole("dialog", {
    name: englishMessages.Product.Role.sourcing.checklist.allowanceEditor.title,
  });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The Set up card's pinned action footer (PRO-369), where a Member approves,
 * activates, runs, finds more and moves on to review. */
export function actionFooter(page: Page): Locator {
  return page.locator('[data-slot="sourcing-action-footer"]');
}

/** The footer's one status line. Scoped to the footer because other regions
 * of the tab carry their own `role="status"` notices. */
export function footerStatus(page: Page): Locator {
  return actionFooter(page).getByRole("status");
}

/** The Set up footer's primary action when `count` candidates await a decision
 * (PRO-369): a link to the Review step, not a button. */
export function reviewCandidatesLink(page: Page, count: number): Locator {
  return page.getByRole("link", {
    name: new RegExp(`^Review ${count} candidates?$`, "u"),
  });
}

/** The Review step's run picker (PRO-365). While a completed run is on screen
 * its trigger names the run, the date and the undecided count. */
export function reviewRunPicker(page: Page): Locator {
  return page.getByRole("button", { name: /^Run \d+ · / });
}

/** The whole-run review state: the picker's undecided count and, when `ready`
 * is given, the "Send N to Outreach" link, which is absent for none. The
 * count is asserted first because it waits for the refreshed page, which
 * carries the ready count with it. */
export async function expectReviewProgress(
  page: Page,
  progress: Readonly<{ undecided: number; ready?: number }>,
): Promise<void> {
  await expect(reviewRunPicker(page)).toHaveText(
    new RegExp(` · ${progress.undecided} undecided$`, "u"),
  );
  if (progress.ready === undefined) return;
  const send = page.getByRole("link", { name: /^Send \d+ to Outreach$/u });
  if (progress.ready === 0) {
    await expect(send).toHaveCount(0);
  } else {
    await expect(send).toHaveText(`Send ${progress.ready} to Outreach`);
  }
}

/** One candidate's row in the results table. At phone width the rows stack but
 * keep their role, so the same locator reaches the same controls. A name
 * followed by a digit is another candidate ("Candidate 1" is not "Candidate
 * 10"). */
export function candidateRow(page: Page, name: string): Locator {
  return page.getByRole("row", { name: new RegExp(`${name}(?!\\d)`, "u") });
}
